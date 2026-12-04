// Deterministic engine: perspective (+ optional cylinder) warp of a sticker onto a stock scene.
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const SCENES_DIR = new URL("../scenes/", import.meta.url).pathname;

export async function loadScenes() {
  const raw = JSON.parse(await fs.readFile(path.join(SCENES_DIR, "scenes.json"), "utf8"));
  return raw.scenes;
}

/** Variants let one scene use a different photo for a specific size/shape/border combination. */
export function resolveScene(scene, opts = {}) {
  let out = { ...scene };
  for (const v of scene.variants ?? []) {
    const m = v.match ?? {};
    const ok =
      (m.shape === undefined || m.shape === opts.shape) &&
      (m.border === undefined || m.border === !!opts.border) &&
      (m.minWidthCm === undefined || opts.widthCm >= m.minWidthCm) &&
      (m.maxWidthCm === undefined || opts.widthCm <= m.maxWidthCm);
    if (ok) out = { ...out, ...v.override };
  }
  return out;
}

export function solveHomography(src, dst) {
  const A = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i];
    const [X, Y] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -X * x, -X * y, X]);
    A.push([0, 0, 0, x, y, 1, -Y * x, -Y * y, Y]);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k];
    }
  }
  const h = A.map((row, i) => row[8] / row[i]);
  return [...h, 1];
}
export const apply = (H, x, y) => {
  const d = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / d, (H[3] * x + H[4] * y + H[5]) / d];
};
export function invert(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map((v) => v / det);
}

/**
 * @param {object} scene  scene entry from scenes.json (already variant-resolved)
 * @param {{png:Buffer,widthCm:number,heightCm:number}} sticker  from makeSticker()
 * @returns {Promise<Buffer>} PNG of the scene with the sticker on it
 */
export async function composeMockup(scene, sticker, opts = {}) {
  const useGrain = opts.grain !== false, useShadow = opts.shadow !== false;
  const base = sharp(path.join(SCENES_DIR, scene.file)).ensureAlpha();
  const { data: bg, info } = await base.raw().toBuffer({ resolveWithObject: true });
  const { width: IW, height: IH } = info;
  const { data: st, info: sInfo } = await sharp(sticker.png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: sw, height: sh } = sInfo;
  const wr = sticker.wear ? (await sharp(sticker.wear).ensureAlpha().raw().toBuffer()) : null; // same size as sticker.png

  let shade = null;
  if (scene.shade) {
    shade = await sharp(path.join(SCENES_DIR, scene.shade)).resize(IW, IH).greyscale().raw().toBuffer();
  }
  // Optional gloss reflections (0 = none), added to the sticker with a "screen" blend after shading.
  let gloss = null;
  const glossK = (scene.highlightStrength ?? 0.5) / 255;
  if (scene.highlight) {
    gloss = await sharp(path.join(SCENES_DIR, scene.highlight)).resize(IW, IH).greyscale().raw().toBuffer();
  }

  // Plane definition: either a measured `surface` (quad + real size) or a `refQuad` square.
  let H;
  if (scene.surface) {
    const { quad, widthCm: sW, heightCm: sH } = scene.surface;
    H = solveHomography([[-sW / 2, -sH / 2], [sW / 2, -sH / 2], [sW / 2, sH / 2], [-sW / 2, sH / 2]], quad);
  } else {
    const r = scene.refCm / 2;
    H = solveHomography([[-r, -r], [r, -r], [r, r], [-r, r]], scene.refQuad);
  }
  const Hi = invert(H);
  const R = scene.cylinderRadiusCm ?? null;
  let [ox, oy] = scene.offsetCm ?? [0, 0];
  if (scene.lowerLeft && scene.surface) {
    // frontal glass: sit in the lower-left corner, `marginCm` from the bottom edge and from a leaning left edge
    const q = scene.surface.quad, k = (q[1][0] - q[0][0]) / scene.surface.widthCm, p = scene.lowerLeft;
    const cx = (q[0][0] + q[1][0]) / 2, cy = (q[0][1] + q[3][1]) / 2;
    const bottom = p.bottomPx - p.marginCm * k, top = bottom - sticker.heightCm * k;
    const left = Math.max(p.leftX0 + p.leftSlope * top, p.leftX0 + p.leftSlope * bottom) + p.marginCm * k;
    ox = (left + (sticker.widthCm * k) / 2 - cx) / k; oy = (bottom - (sticker.heightCm * k) / 2 - cy) / k;
  }
  const W = sticker.widthCm, Hh = sticker.heightCm;

  // bounding box of the sticker in the image
  const flat = (u) => (R ? R * Math.sin(Math.max(-Math.PI / 2, Math.min(Math.PI / 2, u / R))) : u);
  // Camera looking down on a cylinder (bottle): horizontal lines on the surface bow downward in the middle
  // (they are the front arc of an ellipse). tilt = camera elevation in degrees; 0 = straight-on.
  // The tilt can vary with height v (cm, down from the reference centre): lines nearer the horizon are straighter,
  // lines further below it bow more. e(v) = cylinderTiltDeg + cylinderTiltPerCmDeg * v, never below 0.
  const D2R = Math.PI / 180;
  const tiltC = ((R && scene.cylinderTiltDeg) || 0) * D2R, tiltS = ((R && scene.cylinderTiltPerCmDeg) || 0) * D2R;
  const tilt = tiltC || tiltS;
  const eAt = (v) => Math.max(0, tiltC + tiltS * v);
  const tiltV = (u, v) => (R && tilt ? v - R * Math.sin(eAt(v)) * (1 - Math.cos(Math.max(-Math.PI / 2, Math.min(Math.PI / 2, u / R)))) : v);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i <= 8; i++) {
    for (const [u, v] of [[-W / 2 + (W * i) / 8, -Hh / 2], [-W / 2 + (W * i) / 8, Hh / 2], [-W / 2, -Hh / 2 + (Hh * i) / 8], [W / 2, -Hh / 2 + (Hh * i) / 8]]) {
      const [x, y] = apply(H, flat(u + ox), tiltV(u + ox, v + oy));
      minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
  }
  const x0 = Math.max(0, Math.floor(minX) - 1), x1 = Math.min(IW - 1, Math.ceil(maxX) + 1);
  const y0 = Math.max(0, Math.floor(minY) - 1), y1 = Math.min(IH - 1, Math.ceil(maxY) + 1);

  const out = Buffer.from(bg);
  // sticker colour + coverage are collected first so a contact shadow can be put on the photo underneath
  const sCol = new Float32Array(IW * IH * 3), cover = new Float32Array(IW * IH);
  const hash = (x, y) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296 - 0.5; };
  const SS = 2;
  const tone = scene.tone ?? [1, 1, 1];
  const mCell = 7, mHash = (x, y) => hash(x * 7919 + 13, y * 104729 + 7) + 0.5;
  const mottle = (x, y) => { // value noise on a 7 px grid
    const fx = x / mCell, fy = y / mCell, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    const a = mHash(ix, iy), b = mHash(ix + 1, iy), c = mHash(ix, iy + 1), d = mHash(ix + 1, iy + 1);
    return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
  }; // supersampling per axis for clean edges
  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      let rr = 0, gg = 0, bb = 0, aa = 0, ur = 0, ug = 0, ub = 0, ua = 0;
      for (let j = 0; j < SS; j++) {
        for (let i = 0; i < SS; i++) {
          const [fx, vp] = apply(Hi, px + (i + 0.5) / SS, py + (j + 0.5) / SS);
          let u = fx, v = vp;
          if (R) {
            if (Math.abs(fx) >= R) continue;
            u = R * Math.asin(fx / R);
            if (tilt) { // undo the downward bow; e depends on v, so iterate (converges in a few steps)
              const bow = 1 - Math.sqrt(1 - (fx / R) ** 2);
              for (let k = 0; k < 4; k++) v = vp + R * Math.sin(eAt(v)) * bow;
            }
          }
          const sx = ((u - ox + W / 2) / W) * sw - 0.5;
          const sy = ((v - oy + Hh / 2) / Hh) * sh - 0.5;
          if (sx < -0.5 || sy < -0.5 || sx > sw - 0.5 || sy > sh - 0.5) continue;
          const ix = Math.floor(sx), iy = Math.floor(sy), fxw = sx - ix, fyw = sy - iy;
          for (const [dx, dy, wgt] of [[0, 0, (1 - fxw) * (1 - fyw)], [1, 0, fxw * (1 - fyw)], [0, 1, (1 - fxw) * fyw], [1, 1, fxw * fyw]]) {
            const cx = Math.min(sw - 1, Math.max(0, ix + dx)), cy = Math.min(sh - 1, Math.max(0, iy + dy));
            const o = (cy * sw + cx) * 4;
            const a = (st[o + 3] / 255) * wgt;
            rr += st[o] * a; gg += st[o + 1] * a; bb += st[o + 2] * a; aa += a;
            if (wr) { const wa = (wr[o + 3] / 255) * wgt; ur += wr[o] * wa; ug += wr[o + 1] * wa; ub += wr[o + 2] * wa; ua += wa; }
          }
        }
      }
      if (aa <= 0) continue;
      const n = SS * SS;
      const a = aa / n;
      let cr = rr / aa, cg = gg / aa, cb = bb / aa;
      const o = (py * IW + px) * 4;
      if (ua > 0) { // wear overlay on top of the artwork (artwork itself untouched)
        const wa = Math.min(1, ua / aa), k = 1 - wa;
        cr = cr * k + (ur / ua) * wa; cg = cg * k + (ug / ua) * wa; cb = cb * k + (ub / ua) * wa;
      }
      if (shade) {
        const s = shade[py * IW + px] / 128; // 128 = neutral
        cr = Math.min(255, cr * s); cg = Math.min(255, cg * s); cb = Math.min(255, cb * s);
      }
      if (gloss) {
        const k = Math.min(1, gloss[py * IW + px] * glossK); // screen blend: 255 - (255 - c) * (1 - k)
        cr = 255 - (255 - cr) * (1 - k); cg = 255 - (255 - cg) * (1 - k); cb = 255 - (255 - cb) * (1 - k);
      }
      if (useGrain) { // fine surface texture, ~±3 %
        // fine grain + soft mottling (~1-2 mm patches); the scene `tone` keeps whites from glowing
        const m = mottle(px, py), g = (1 + 0.08 * hash(px, py)) * (1 + 0.05 * (m - 0.5));
        cr = Math.min(255, cr * g * tone[0]); cg = Math.min(255, cg * g * tone[1]); cb = Math.min(255, cb * g * tone[2]);
      }
      const q = py * IW + px;
      sCol[q * 3] = cr; sCol[q * 3 + 1] = cg; sCol[q * 3 + 2] = cb; cover[q] = a;
    }
  }

  // contact shadow: blurred, offset coverage darkens the photo around the sticker's edge
  const sh0 = { offsetCm: [0, 0.05], blurCm: 0.07, strength: 0.3, ...(scene.shadow ?? {}) };
  if (useShadow && sh0.strength > 0) {
    const p0 = apply(H, 0, 0), p1 = apply(H, 1, 0);
    const pxPerCm = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    const sigma = Math.max(0.8, sh0.blurCm * pxPerCm);
    const dx = Math.round(sh0.offsetCm[0] * pxPerCm), dy = Math.round(sh0.offsetCm[1] * pxPerCm);
    const c8 = Buffer.alloc(IW * IH);
    for (let i = 0; i < c8.length; i++) c8[i] = Math.round(cover[i] * 255);
    const blur = await sharp(c8, { raw: { width: IW, height: IH, channels: 1 } }).blur(sigma).raw().toBuffer();
    for (let py = Math.max(0, y0 - 40); py <= Math.min(IH - 1, y1 + 40); py++) {
      for (let px = Math.max(0, x0 - 40); px <= Math.min(IW - 1, x1 + 40); px++) {
        const sx = px - dx, sy = py - dy;
        if (sx < 0 || sy < 0 || sx >= IW || sy >= IH) continue;
        const k = 1 - sh0.strength * (blur[sy * IW + sx] / 255);
        const o = (py * IW + px) * 4;
        out[o] *= k; out[o + 1] *= k; out[o + 2] *= k;
      }
    }
  }
  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      const q = py * IW + px, a = cover[q];
      if (a <= 0) continue;
      const o = q * 4;
      out[o] = sCol[q * 3] * a + out[o] * (1 - a);
      out[o + 1] = sCol[q * 3 + 1] * a + out[o + 1] * (1 - a);
      out[o + 2] = sCol[q * 3 + 2] * a + out[o + 2] * (1 - a);
    }
  }
  return sharp(out, { raw: { width: IW, height: IH, channels: 4 } }).png().toBuffer();
}
