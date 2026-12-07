/**
 * Draws a sticker (artwork, white border, bleed) and computes its cut path.
 * Runs in the browser (customer preview and proof) and on the server (print
 * PDF, page 1 and page 2), so both are built from the same code.
 *
 * Brief references: F05 (shape), F18 (white border, cut follows the outside of
 * the border), P04 (page = sticker + bleed), P05 (artwork at scale), P06 (cut lines).
 */
import { layout } from "./geometry.js";
import { edt, fillHoles } from "./imageops.js";
import { rectPath, ellipsePath, polygonsPath, tracePath, cutContours } from "./contour.js";

/**
 * params:
 *   makeCanvas(w, h)  -> canvas with getContext("2d")
 *   image             drawable (canvas / image) of the artwork, any resolution
 *   imgW, imgH        pixel size of the full-resolution artwork (for layout/DPI)
 *   cut               findCut() result for the artwork, or null
 *   opts, settings    normalised options and config
 *   pxPerMm           output resolution
 *   bleedMm           extra artwork beyond the cut line (0 for the preview)
 *   smoothing         "low" | "high"
 *
 * Returns { canvas, lay, cutPath (mm, sticker coordinates), pieces, bleedMm, pxPerMm }.
 * The canvas covers (-bleed, -bleed) to (W + bleed, H + bleed).
 */
export function renderSticker(params) {
  const { makeCanvas, image, imgW, imgH, cut, opts, settings, pxPerMm: p, bleedMm: bl = 0, smoothing = "high" } = params;
  const art = { w: imgW, h: imgH, cut: cut ? cut.box : null };
  const lay = layout(opts, art, settings);
  const W = lay.wMm, H = lay.hMm;
  const cw = Math.max(1, Math.round((W + 2 * bl) * p)), ch = Math.max(1, Math.round((H + 2 * bl) * p));
  const canvas = makeCanvas(cw, ch);
  const x = canvas.getContext("2d");
  x.imageSmoothingEnabled = true;
  x.imageSmoothingQuality = smoothing;
  // sticker mm -> canvas px
  const S = (v) => (v + bl) * p;
  const drawArt = (ctx) => ctx.drawImage(image, S(lay.art.x), S(lay.art.y), lay.art.w * p, lay.art.h * p);

  if (lay.shape !== "diecut") {
    const b = lay.borderMm;
    const outer = lay.shape === "round" ? ellipsePath(W / 2, H / 2, W / 2, H / 2) : rectPath(0, 0, W, H, lay.cornerMm);
    const outerBleed = lay.shape === "round"
      ? ellipsePath(W / 2, H / 2, W / 2 + bl, H / 2 + bl)
      : rectPath(-bl, -bl, W + 2 * bl, H + 2 * bl, lay.cornerMm > 0 ? lay.cornerMm + bl : 0);
    const inner = lay.shape === "round"
      ? ellipsePath(W / 2, H / 2, W / 2 - b, H / 2 - b)
      : rectPath(b, b, W - 2 * b, H - 2 * b, lay.innerCornerMm);
    // white base: the border, the letterbox around a rectangle design, and the bleed
    x.save();
    tracePath(x, outerBleed, p, bl * p, bl * p);
    x.fillStyle = "#ffffff";
    x.fill();
    x.clip();
    // artwork: inside the border, or out to the bleed edge when there is no border
    x.save();
    tracePath(x, b > 0 ? inner : outerBleed, p, bl * p, bl * p);
    x.clip();
    drawArt(x);
    x.restore();
    x.restore();
    return { canvas, lay, cutPath: outer, pieces: 1, bleedMm: bl, pxPerMm: p };
  }

  // ---- die-cut: the cut follows the artwork's outline, plus the white border ----
  drawArt(x);
  if (cut) {
    // keep only what the outline (mask) keeps: removes a plain background, drops specks
    const m = makeCanvas(cut.w, cut.h), mx = m.getContext("2d");
    const md = mx.createImageData(cut.w, cut.h);
    for (let i = 0; i < cut.w * cut.h; i++) { md.data[i * 4] = md.data[i * 4 + 1] = md.data[i * 4 + 2] = 255; md.data[i * 4 + 3] = cut.mask[i]; }
    mx.putImageData(md, 0, 0);
    x.save();
    x.globalCompositeOperation = "destination-in";
    x.drawImage(m, S(lay.art.x), S(lay.art.y), lay.art.w * p, lay.art.h * p);
    x.restore();
  }
  const id = x.getImageData(0, 0, cw, ch), d = id.data, n = cw * ch;
  const inside = new Uint8Array(n);
  for (let i = 0; i < n; i++) inside[i] = d[i * 4 + 3] >= 128 ? 1 : 0;
  const filled = fillHoles(inside, cw, ch);
  const bPx = lay.borderMm * p, blPx = bl * p;
  const field = new Float32Array(n);
  if (bPx > 0) {
    const dist = edt(filled, cw, ch);
    for (let i = 0; i < n; i++) {
      field[i] = bPx + 0.5 - dist[i];                              // > 0 inside the cut
      const wa = Math.max(0, Math.min(1, bPx + blPx + 0.5 - dist[i])); // white: border + bleed
      if (wa <= 0) continue;
      const aa = d[i * 4 + 3] / 255, A = aa + wa * (1 - aa);
      for (let k = 0; k < 3; k++) d[i * 4 + k] = (d[i * 4 + k] * aa + 255 * wa * (1 - aa)) / A;
      d[i * 4 + 3] = A * 255;
    }
  } else {
    for (let i = 0; i < n; i++) field[i] = filled[i] && !inside[i] ? 127.5 : d[i * 4 + 3] - 127.5;
    if (blPx > 0) {
      // bleed without a border: repeat the edge colours outward (nearest artwork pixel)
      const { dist, nearest } = edt(inside, cw, ch, true);
      for (let i = 0; i < n; i++) {
        if (inside[i] && d[i * 4 + 3] === 255) continue;
        const wa = Math.max(0, Math.min(1, blPx + 0.5 - dist[i]));
        if (wa <= 0 || (filled[i] && !inside[i] && d[i * 4 + 3] === 0 && dist[i] > 2)) continue;
        const j = nearest[i], aa = d[i * 4 + 3] / 255, A = aa + wa * (1 - aa);
        for (let k = 0; k < 3; k++) d[i * 4 + k] = (d[i * 4 + k] * aa + d[j * 4 + k] * wa * (1 - aa)) / A;
        d[i * 4 + 3] = A * 255;
      }
    }
  }
  x.putImageData(id, 0, 0);
  const { polys, pieces } = cutContours(field, cw, ch, { pxPerMm: p, offsetMm: bl, tolMm: Math.max(0.02, 0.25 / p) });
  return { canvas, lay, cutPath: polygonsPath(polys), pieces, bleedMm: bl, pxPerMm: p };
}
