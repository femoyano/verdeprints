/**
 * Cut lines as vector paths (P04, P06).
 *
 * A path is a list of commands in millimetres:
 *   ["M", x, y]  ["L", x, y]  ["C", x1, y1, x2, y2, x, y]  ["Z"]
 * The same path is drawn on the customer's proof (canvas) and written to the
 * print PDF (SVG path data), so both show the identical cut.
 */

const K = 0.5522847498; // bezier constant for quarter circles

export function rectPath(x, y, w, h, r = 0) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  if (r <= 0) return [["M", x, y], ["L", x + w, y], ["L", x + w, y + h], ["L", x, y + h], ["Z"]];
  const k = r * K;
  return [
    ["M", x + r, y],
    ["L", x + w - r, y], ["C", x + w - r + k, y, x + w, y + r - k, x + w, y + r],
    ["L", x + w, y + h - r], ["C", x + w, y + h - r + k, x + w - r + k, y + h, x + w - r, y + h],
    ["L", x + r, y + h], ["C", x + r - k, y + h, x, y + h - r + k, x, y + h - r],
    ["L", x, y + r], ["C", x, y + r - k, x + r - k, y, x + r, y],
    ["Z"],
  ];
}

export function ellipsePath(cx, cy, rx, ry) {
  const kx = rx * K, ky = ry * K;
  return [
    ["M", cx + rx, cy],
    ["C", cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry],
    ["C", cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy],
    ["C", cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry],
    ["C", cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy],
    ["Z"],
  ];
}

/** Closed polygons [[x, y], ...] -> path. */
export function polygonsPath(polys) {
  const out = [];
  for (const p of polys) {
    if (p.length < 3) continue;
    out.push(["M", p[0][0], p[0][1]]);
    for (let i = 1; i < p.length; i++) out.push(["L", p[i][0], p[i][1]]);
    out.push(["Z"]);
  }
  return out;
}

/** Applies x' = x * s + dx, y' = y * s + dy to a path. */
export function transformPath(path, s, dx = 0, dy = 0) {
  return path.map((c) => {
    if (c[0] === "Z") return c;
    const o = [c[0]];
    for (let i = 1; i < c.length; i += 2) o.push(c[i] * s + dx, c[i + 1] * s + dy);
    return o;
  });
}

/** Traces a path on a 2D canvas context (browser canvas or @napi-rs/canvas). */
export function tracePath(ctx, path, s = 1, dx = 0, dy = 0) {
  ctx.beginPath();
  for (const c of path) {
    if (c[0] === "M") ctx.moveTo(c[1] * s + dx, c[2] * s + dy);
    else if (c[0] === "L") ctx.lineTo(c[1] * s + dx, c[2] * s + dy);
    else if (c[0] === "C") ctx.bezierCurveTo(c[1] * s + dx, c[2] * s + dy, c[3] * s + dx, c[4] * s + dy, c[5] * s + dx, c[6] * s + dy);
    else if (c[0] === "Z") ctx.closePath();
  }
}

/** SVG path data, with a scale factor (e.g. mm -> PDF points). */
export function svgPathData(path, s = 1, digits = 3) {
  const f = (v) => (Math.round(v * s * 10 ** digits) / 10 ** digits).toString();
  return path.map((c) => c[0] + (c.length > 1 ? " " + c.slice(1).map(f).join(" ") : "")).join(" ");
}

/** Bounding box of a path: { x0, y0, x1, y1 }. */
export function pathBounds(path) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const c of path) for (let i = 1; i < c.length; i += 2) {
    x0 = Math.min(x0, c[i]); x1 = Math.max(x1, c[i]); y0 = Math.min(y0, c[i + 1]); y1 = Math.max(y1, c[i + 1]);
  }
  return { x0, y0, x1, y1 };
}

export function polygonArea(p) {
  let a = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += (p[j][0] + p[i][0]) * (p[j][1] - p[i][1]);
  return a / 2;
}

/**
 * Marching squares: closed contour lines where field crosses level.
 * "Inside" is value > level. The grid is padded, so every line is closed.
 * Returns polygons in pixel coordinates (pixel centres at x + 0.5, y + 0.5).
 */
export function marchingSquares(field, w, h, level = 0) {
  const W = w + 2, H = h + 2, low = level - 1;
  const val = (i, j) => (i <= 0 || j <= 0 || i > w || j > h ? low : field[(j - 1) * w + (i - 1)]);
  const nH = W * H;                         // horizontal edge ids: j * W + i, vertical: nH + j * W + i
  const pts = new Map();                    // edge id -> [x, y]
  const next = new Map();                   // start edge id -> end edge id
  const edgePoint = (id) => {
    let p = pts.get(id);
    if (p) return p;
    let ax, ay, bx, by;
    if (id < nH) { const j = Math.floor(id / W), i = id % W; ax = i; ay = j; bx = i + 1; by = j; }
    else { const k = id - nH, j = Math.floor(k / W), i = k % W; ax = i; ay = j; bx = i; by = j + 1; }
    const va = val(ax, ay), vb = val(bx, by);
    const t = va === vb ? 0.5 : Math.max(0, Math.min(1, (level - va) / (vb - va)));
    p = [ax + (bx - ax) * t - 0.5, ay + (by - ay) * t - 0.5];   // grid i -> pixel centre i - 1 + 0.5
    pts.set(id, p);
    return p;
  };
  const add = (e1, e2, cx, cy) => {
    // orient so the inside reference point (cx, cy) is on the right (y down)
    const p = edgePoint(e1), q = edgePoint(e2);
    const cross = (q[0] - p[0]) * (cy - p[1]) - (q[1] - p[1]) * (cx - p[0]);
    if (cross > 0) next.set(e1, e2); else next.set(e2, e1);
  };
  for (let j = 0; j < H - 1; j++) {
    for (let i = 0; i < W - 1; i++) {
      const tl = val(i, j), tr = val(i + 1, j), br = val(i + 1, j + 1), bl = val(i, j + 1);
      const c = (tl > level ? 8 : 0) | (tr > level ? 4 : 0) | (br > level ? 2 : 0) | (bl > level ? 1 : 0);
      if (c === 0 || c === 15) continue;
      const T = j * W + i, B = (j + 1) * W + i, L = nH + j * W + i, R = nH + j * W + i + 1;
      // reference points in pixel coordinates of the corners
      const P = { tl: [i - 0.5, j - 0.5], tr: [i + 0.5, j - 0.5], br: [i + 0.5, j + 0.5], bl: [i - 0.5, j + 0.5] };
      const ins = c & 8 ? P.tl : c & 4 ? P.tr : c & 2 ? P.br : P.bl;
      switch (c) {
        case 1: case 14: add(L, B, ...(c === 1 ? P.bl : P.tl)); break;
        case 2: case 13: add(B, R, ...(c === 2 ? P.br : P.tl)); break;
        case 4: case 11: add(T, R, ...(c === 4 ? P.tr : P.tl)); break;
        case 8: case 7: add(L, T, ...(c === 8 ? P.tl : P.br)); break;
        case 3: case 12: add(L, R, ...ins); break;
        case 6: case 9: add(T, B, ...ins); break;
        case 5: case 10: {
          const centre = (tl + tr + br + bl) / 4 > level;
          const mid = [i, j];
          if (c === 5) { // tr and bl inside
            if (centre) { add(L, T, ...mid); add(R, B, ...mid); } else { add(T, R, ...P.tr); add(B, L, ...P.bl); }
          } else {        // tl and br inside
            if (centre) { add(T, R, ...mid); add(B, L, ...mid); } else { add(L, T, ...P.tl); add(R, B, ...P.br); }
          }
          break;
        }
      }
    }
  }
  const polys = [];
  const seen = new Set();
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const poly = [];
    let e = start, guard = 0;
    while (!seen.has(e) && guard++ < 1e8) {
      seen.add(e);
      poly.push(edgePoint(e));
      const n = next.get(e);
      if (n === undefined) break;
      e = n;
    }
    if (poly.length >= 3) polys.push(poly);
  }
  return polys;
}

/** Douglas-Peucker simplification of a closed polygon (tolerance in the polygon's units). */
export function simplifyClosed(poly, tol) {
  if (poly.length < 8) return poly;
  // split at the two most distant points so both halves are open polylines
  let a = 0, b = 0, best = -1;
  for (let i = 0; i < poly.length; i++) {
    const d = (poly[i][0] - poly[0][0]) ** 2 + (poly[i][1] - poly[0][1]) ** 2;
    if (d > best) { best = d; b = i; }
  }
  const half1 = poly.slice(a, b + 1), half2 = poly.slice(b).concat([poly[0]]);
  const s1 = dp(half1, tol), s2 = dp(half2, tol);
  return s1.slice(0, -1).concat(s2.slice(0, -1));
}

function dp(pts, tol) {
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    const [x1, y1] = pts[s], [x2, y2] = pts[e];
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1e-12;
    let idx = -1, md = tol;
    for (let i = s + 1; i < e; i++) {
      const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + x2 * y1 - y2 * x1) / len;
      if (d > md) { md = d; idx = i; }
    }
    if (idx >= 0) { keep[idx] = 1; stack.push([s, idx], [idx, e]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/**
 * Outer cut contours of a field: polygons converted to mm, tiny loops dropped,
 * simplified. Returns { polys (mm), pieces: number of separate parts }.
 */
export function cutContours(field, w, h, { pxPerMm, offsetMm = 0, tolMm = 0.02, minAreaMm2 = 1 }) {
  const raw = marchingSquares(field, w, h, 0);
  let polys = raw.map((p) => p.map(([x, y]) => [x / pxPerMm - offsetMm, y / pxPerMm - offsetMm]));
  polys = polys.filter((p) => Math.abs(polygonArea(p)) >= minAreaMm2);
  polys = polys.map((p) => simplifyClosed(p, tolMm));
  return { polys, pieces: polys.length };
}
