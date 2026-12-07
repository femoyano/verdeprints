/**
 * Pixel helpers shared by the browser configurator and the server (print PDF).
 * Plain JavaScript on typed arrays: no canvas, no DOM, no Node APIs.
 *
 * Brief references: F05 (clean background, generate shape), F05A/F05B (is the
 * background simple enough?).
 */

/** Marks everything reachable from the image border through pixels where pass(i) is true. */
export function floodFromBorder(w, h, pass) {
  const out = new Uint8Array(w * h);
  const st = [];
  const push = (i) => { if (!out[i] && pass(i)) { out[i] = 1; st.push(i); } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (st.length) {
    const i = st.pop(), x = i % w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (i >= w) push(i - w);
    if (i < w * (h - 1)) push(i + w);
  }
  return out;
}

/** Separable box blur, three passes (close to a gaussian). In place on a Float32Array. */
export function blurF(a, w, h, r) {
  r = Math.max(1, Math.round(r));
  const tmp = new Float32Array(a.length), k = 1 / (2 * r + 1);
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < h; y++) {
      let s = 0; const o = y * w;
      for (let x = -r; x <= r; x++) s += a[o + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) { tmp[o + x] = s * k; s += a[o + Math.min(w - 1, x + r + 1)] - a[o + Math.max(0, x - r)]; }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let y = -r; y <= r; y++) s += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) { a[y * w + x] = s * k; s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x]; }
    }
  }
  return a;
}

/**
 * Exact Euclidean distance transform (Felzenszwalb & Huttenlocher).
 * Returns, for every pixel, the distance in px to the nearest pixel where src[i] is set
 * (0 on those pixels). With wantNearest, also returns the index of that nearest pixel.
 */
export function edt(src, w, h, wantNearest = false) {
  const INF = 1e20, n = w * h;
  const d2 = new Float32Array(n);
  const nearY = wantNearest ? new Int32Array(n) : null;
  // pass 1: columns
  const f = new Float64Array(Math.max(w, h)), v = new Int32Array(Math.max(w, h)), z = new Float64Array(Math.max(w, h) + 1);
  const dOut = new Float64Array(Math.max(w, h)), argOut = new Int32Array(Math.max(w, h));
  const dt1 = (len) => {
    let k = 0; v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
    for (let q = 1; q < len; q++) {
      let p = v[k];
      let s = ((f[q] + q * q) - (f[p] + p * p)) / (2 * q - 2 * p);
      while (s <= z[k]) {
        k--; p = v[k];
        s = ((f[q] + q * q) - (f[p] + p * p)) / (2 * q - 2 * p);
      }
      k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < len; q++) {
      while (z[k + 1] < q) k++;
      const p = v[k];
      dOut[q] = (q - p) * (q - p) + f[p];
      argOut[q] = p;
    }
  };
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = src[y * w + x] ? 0 : INF;
    dt1(h);
    for (let y = 0; y < h; y++) { d2[y * w + x] = dOut[y]; if (nearY) nearY[y * w + x] = argOut[y]; }
  }
  const dist = new Float32Array(n);
  const nearest = wantNearest ? new Int32Array(n) : null;
  for (let y = 0; y < h; y++) {
    const o = y * w;
    for (let x = 0; x < w; x++) f[x] = d2[o + x];
    dt1(w);
    for (let x = 0; x < w; x++) {
      dist[o + x] = Math.sqrt(dOut[x]);
      if (nearest) { const sx = argOut[x]; nearest[o + x] = nearY[o + sx] * w + sx; }
    }
  }
  return wantNearest ? { dist, nearest } : dist;
}

/** Fills enclosed holes: true for everything not reachable from the border through non-inside pixels. */
export function fillHoles(inside, w, h) {
  const outside = floodFromBorder(w, h, (i) => !inside[i]);
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = outside[i] ? 0 : 1;
  return out;
}

/**
 * Finds the die-cut outline of an artwork (F05A/F05).
 * img: { width, height, data } RGBA (an ImageData or the same shape).
 * Uses the image's transparency when it has some; otherwise removes a plain,
 * single-colour background. Returns null when neither works (busy background):
 * the configurator then offers square or round instead (correction 2.10).
 *
 * Returns { mask (Float32Array 0..255, w*h), w, h, how: "alpha"|"background",
 *           box: { x, y, w, h } as fractions of the image }.
 */
export function findCut(img) {
  const { width: w, height: h, data: d } = img, n = w * h;
  let tr = 0;
  for (let i = 0; i < n; i++) if (d[i * 4 + 3] < 250) tr++;
  const mask = new Float32Array(n);
  let how;
  if (tr > n * 0.01) {
    for (let i = 0; i < n; i++) mask[i] = d[i * 4 + 3];
    how = "alpha";
  } else {
    // plain background? compare a lightly blurred copy with the median border colour
    const ch = [0, 1, 2].map((c) => { const a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = d[i * 4 + c]; return blurF(a, w, h, 1); });
    const border = [];
    for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x);
    for (let y = 1; y < h - 1; y++) border.push(y * w, y * w + w - 1);
    const bg = ch.map((a) => { const vals = border.map((i) => a[i]).sort((p, q) => p - q); return vals[vals.length >> 1]; });
    const dist = (i) => Math.abs(ch[0][i] - bg[0]) + Math.abs(ch[1][i] - bg[1]) + Math.abs(ch[2][i] - bg[2]);
    // The design may touch the image edge (a figure cut off at the bottom, say), so
    // only part of the border has to be background. Noise is measured on that part.
    const bd = border.map(dist), bgPx = bd.filter((v) => v < 30);
    const plain = bgPx.length / bd.length;
    if (plain < 0.5) return null;
    const mean = bgPx.reduce((s, v) => s + v, 0) / bgPx.length;
    const sd = Math.sqrt(bgPx.reduce((s, v) => s + (v - mean) ** 2, 0) / bgPx.length);
    const thr = Math.min(60, Math.max(8, mean + 3 * sd + 4));
    const outside = floodFromBorder(w, h, (i) => dist(i) < thr);
    for (let i = 0; i < n; i++) mask[i] = outside[i] ? 0 : 255;
    blurF(mask, w, h, 1);
    how = "background";
  }
  // drop specks: keep connected parts that are at least 0.3 % of the largest
  const lab = new Int32Array(n).fill(-1), sizes = [];
  for (let s = 0; s < n; s++) {
    if (lab[s] >= 0 || mask[s] < 128) continue;
    const id = sizes.length, st = [s]; lab[s] = id; let cnt = 0;
    while (st.length) {
      const i = st.pop(), x = i % w; cnt++;
      const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w];
      for (const j of nb) if (j >= 0 && j < n && lab[j] < 0 && mask[j] >= 128) { lab[j] = id; st.push(j); }
    }
    sizes.push(cnt);
  }
  if (!sizes.length) return null;
  const big = Math.max(...sizes);
  let x0 = w, y0 = h, x1 = -1, y1 = -1, area = 0;
  for (let i = 0; i < n; i++) {
    if (lab[i] >= 0 && sizes[lab[i]] < big * 0.003) mask[i] = 0;
    if (mask[i] > 16) {
      const x = i % w, y = (i / w) | 0;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      area++;
    }
  }
  if (area < n * 0.04 || area > n * 0.995) return null;
  return { mask, w, h, how, box: { x: x0 / w, y: y0 / h, w: (x1 - x0 + 1) / w, h: (y1 - y0 + 1) / h } };
}

/** Scales an image so its long side is at most maxSide; returns the target [w, h]. */
export function workingSize(w, h, maxSide = 1400) {
  const s = Math.min(1, maxSide / Math.max(w, h));
  return [Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))];
}
