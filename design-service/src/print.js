/**
 * Print-ready PDF (P01-P09), made after payment (correction 2.1).
 *
 *   Page 1: the artwork at 100 % scale, white border and bleed included (P05).
 *   Page 2: the cut line only, as a vector path, on an identical page (P06).
 * Both pages: same size = sticker + bleed on every side (P04), with TrimBox set
 * to the sticker and BleedBox to the whole page.
 *
 * Then an automatic preflight (P09) checks page count, sizes, scale, resolution
 * and the cut line, and lists what still needs the print partner's confirmation.
 */
import { createCanvas } from "@napi-rs/canvas";
import { PDFDocument, cmyk } from "pdf-lib";
import { renderSticker } from "../shared/render.js";
import { transformPath, svgPathData, pathBounds } from "../shared/contour.js";
import { MM_PER_IN, clamp, sizeLabel } from "../shared/geometry.js";

const PT_PER_MM = 72 / MM_PER_IN;

/** Picks the raster resolution of page 1: the artwork's own resolution, kept between minPpi and maxPpi. */
export function choosePpi(dpi, wMm, hMm, bleedMm, print) {
  let ppi = clamp(dpi, print.minPpi, print.maxPpi);
  const px = (v) => ((v + 2 * bleedMm) / MM_PER_IN) * ppi;
  while (ppi > print.minPpi && px(wMm) * px(hMm) > print.maxPagePixels) ppi = Math.max(print.minPpi, ppi * 0.9);
  return Math.round(ppi);
}

/**
 * artwork: loadArtwork() result. design: db row (options, id, wc order). settings: config.
 * Returns { pdf: Buffer, report }.
 */
export async function buildPrintPdf(artwork, design, settings) {
  const print = settings.print;
  const bleed = print.bleedMm;
  // first pass at low resolution only to learn the layout (size and DPI)
  const probe = renderSticker({ makeCanvas: createCanvas, image: artwork.image, imgW: artwork.width, imgH: artwork.height, cut: artwork.cut, opts: design.options, settings, pxPerMm: 1, bleedMm: 0 });
  const ppi = choosePpi(probe.lay.dpi, probe.lay.wMm, probe.lay.hMm, bleed, print);
  const r = renderSticker({ makeCanvas: createCanvas, image: artwork.image, imgW: artwork.width, imgH: artwork.height, cut: artwork.cut, opts: design.options, settings, pxPerMm: ppi / MM_PER_IN, bleedMm: bleed, smoothing: "high" });
  const lay = r.lay;
  const pageWmm = lay.wMm + 2 * bleed, pageHmm = lay.hMm + 2 * bleed;
  const pageW = pageWmm * PT_PER_MM, pageH = pageHmm * PT_PER_MM;

  const doc = await PDFDocument.create();
  doc.setTitle(`verdeprints ${design.wc_order_number ? `order ${design.wc_order_number}, ` : ""}design ${design.id}`);
  doc.setSubject(`${lay.shape}, ${sizeLabel(lay.wMm, lay.hMm)}, border ${lay.borderMm ? lay.borderMm.toFixed(2) + " mm" : "none"}, bleed ${bleed} mm`);
  doc.setCreator("verdeprints design service");
  doc.setProducer("verdeprints design service (pdf-lib)");

  const png = r.canvas.toBuffer("image/png");
  const embedded = await doc.embedPng(png);
  const boxes = (page) => {
    page.setBleedBox(0, 0, pageW, pageH);
    page.setTrimBox(bleed * PT_PER_MM, bleed * PT_PER_MM, lay.wMm * PT_PER_MM, lay.hMm * PT_PER_MM);
  };
  const p1 = doc.addPage([pageW, pageH]);
  boxes(p1);
  p1.drawImage(embedded, { x: 0, y: 0, width: pageW, height: pageH });

  const p2 = doc.addPage([pageW, pageH]);
  boxes(p2);
  const cutPt = transformPath(r.cutPath, PT_PER_MM, bleed * PT_PER_MM, bleed * PT_PER_MM);
  const [c, m, y, k] = print.cutLineColorCmyk;
  // drawSvgPath measures y downward from the given origin: put the origin at the top-left
  p2.drawSvgPath(svgPathData(cutPt), { x: 0, y: pageH, borderColor: cmyk(c, m, y, k), borderWidth: print.cutLineWidthPt });

  const pdf = Buffer.from(await doc.save());
  const report = await preflight(pdf, { lay, r, bleed, ppi, design, settings, png });
  return { pdf, report };
}

/** P09: automatic checks on the finished PDF. */
export async function preflight(pdf, { lay, r, bleed, ppi, design, settings }) {
  const checks = [];
  const add = (id, ok, detail, level = ok ? "ok" : "error") => checks.push({ id, ok, level, detail });
  const doc = await PDFDocument.load(pdf);
  const pages = doc.getPages();
  add("page-count", pages.length === 2, `${pages.length} pages (artwork + cut line)`);
  const sizes = pages.map((p) => p.getSize());
  const same = sizes.every((s) => Math.abs(s.width - sizes[0].width) < 0.01 && Math.abs(s.height - sizes[0].height) < 0.01);
  add("page-sizes-match", same, "all pages have the same size and orientation");
  const expW = (lay.wMm + 2 * bleed) * PT_PER_MM, expH = (lay.hMm + 2 * bleed) * PT_PER_MM;
  const scaleOk = Math.abs(sizes[0].width - expW) < 0.05 && Math.abs(sizes[0].height - expH) < 0.05;
  add("physical-scale", scaleOk, `page ${(sizes[0].width / PT_PER_MM).toFixed(2)} × ${(sizes[0].height / PT_PER_MM).toFixed(2)} mm = sticker ${lay.wMm.toFixed(2)} × ${lay.hMm.toFixed(2)} mm + ${bleed} mm bleed each side`);
  const b = pathBounds(r.cutPath);
  const inside = b.x0 >= -0.05 && b.y0 >= -0.05 && b.x1 <= lay.wMm + 0.05 && b.y1 <= lay.hMm + 0.05;
  add("cut-within-trim", inside, `cut line spans ${(b.x1 - b.x0).toFixed(2)} × ${(b.y1 - b.y0).toFixed(2)} mm inside the ${lay.wMm.toFixed(2)} × ${lay.hMm.toFixed(2)} mm sticker`);
  const closed = r.cutPath.length > 0 && r.cutPath[r.cutPath.length - 1][0] === "Z";
  add("cut-closed", closed, "cut line is a closed vector path");
  add("cut-single-piece", r.pieces === 1, r.pieces === 1 ? "one sticker outline" : `${r.pieces} separate outlines: the design falls apart into pieces; consider a white border`, r.pieces === 1 ? "ok" : "warning");
  const dpi = Math.round(lay.dpi);
  add("artwork-resolution", dpi >= settings.minDpi, `artwork ${dpi} effective DPI at this size (minimum ${settings.minDpi}); page 1 rendered at ${ppi} ppi`, dpi >= settings.minDpi ? "ok" : "warning");
  if (lay.fallback) add("diecut-fallback", false, "die-cut was requested but no outline was found; produced as a rectangle", "warning");
  if (lay.borderMm > 0) add("white-border", true, `white border ${lay.borderMm.toFixed(2)} mm; cut follows its outside edge`);
  if (lay.cornerMm > 0) add("corners", true, `rounded corners, radius ${lay.cornerMm.toFixed(2)} mm`);
  checks.push({ id: "printer-requirements", ok: null, level: "info", detail: "Confirm with the print partner: cut-line colour/name, bleed size, white ink on clear film, colour profile." });
  const errors = checks.filter((c) => c.level === "error").length, warnings = checks.filter((c) => c.level === "warning").length;
  return {
    designId: design.id,
    createdAt: new Date().toISOString(),
    printReady: errors === 0,
    errors, warnings,
    sticker: { shape: lay.shape, wMm: +lay.wMm.toFixed(2), hMm: +lay.hMm.toFixed(2), borderMm: +lay.borderMm.toFixed(2), cornerMm: +lay.cornerMm.toFixed(2), bleedMm: bleed, dpi, ppi, pack: design.options.pack },
    checks,
  };
}
