/**
 * The proof the customer confirms before adding to the cart (correction 2.12):
 * the flat sticker with its cut line, plus the numbers the shop and the team need.
 */
import { createCanvas } from "@napi-rs/canvas";
import { renderSticker } from "../shared/render.js";
import { tracePath } from "../shared/contour.js";
import { dpiStatus, sizeLabel } from "../shared/geometry.js";

export function renderProof(artwork, opts, settings, maxSidePx = 900) {
  const probe = renderSticker({ makeCanvas: createCanvas, image: artwork.image, imgW: artwork.width, imgH: artwork.height, cut: artwork.cut, opts, settings, pxPerMm: 1 });
  const p = Math.min(12, maxSidePx / Math.max(probe.lay.wMm, probe.lay.hMm));
  const r = renderSticker({ makeCanvas: createCanvas, image: artwork.image, imgW: artwork.width, imgH: artwork.height, cut: artwork.cut, opts, settings, pxPerMm: p });
  const pad = Math.round(4 * p);
  const c = createCanvas(r.canvas.width + 2 * pad, r.canvas.height + 2 * pad);
  const x = c.getContext("2d");
  x.drawImage(r.canvas, pad, pad);
  x.strokeStyle = "#d4148c";
  x.lineWidth = Math.max(1.5, p * 0.25);
  x.setLineDash([Math.max(4, p * 1.2), Math.max(3, p * 0.8)]);
  tracePath(x, r.cutPath, p, pad, pad);
  x.stroke();
  return { png: c.toBuffer("image/png"), summary: summarise(r, settings) };
}

export function summarise(r, settings) {
  const lay = r.lay, q = dpiStatus(lay.dpi, settings);
  const flags = [];
  if (q.low) flags.push("low-dpi");
  if (lay.fallback) flags.push("diecut-fallback");
  if (r.pieces > 1) flags.push("multiple-pieces");
  return {
    shape: lay.shape,
    requestedShape: lay.fallback ? "diecut" : lay.shape,
    wMm: +lay.wMm.toFixed(2), hMm: +lay.hMm.toFixed(2),
    sizeLabel: sizeLabel(lay.wMm, lay.hMm),
    borderMm: +lay.borderMm.toFixed(2), cornerMm: +lay.cornerMm.toFixed(2),
    dpi: q.dpi, lowDpi: q.low, blocked: q.blocked,
    pieces: r.pieces,
    flags,
  };
}
