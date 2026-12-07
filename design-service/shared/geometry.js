/**
 * Sticker geometry: sizes, white border, corner radius, artwork placement and
 * effective DPI. Shared by the browser configurator and the server, so the
 * customer's preview and the print PDF are computed by the same code.
 *
 * All lengths are millimetres, measured from the sticker's top-left corner.
 * The chosen size is the finished sticker INCLUDING the white border
 * (decision 2.4 in the requirements doc).
 *
 * Brief references: F04A (corner treatment), F06 (size and resulting
 * dimensions), F07/F08/F12 (effective DPI), F18 (white border).
 */

export const MM_PER_IN = 25.4;

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/**
 * Length that scales with the sticker: percent of (W + H), kept between min and max.
 * Used for the white border (F18) and the corner radius (F04A), with the caps from
 * correction 2.7. rule = { percentOfWPlusH, minMm, maxMm }.
 */
export function scaledLength(wMm, hMm, rule) {
  const v = (rule.percentOfWPlusH / 100) * (wMm + hMm);
  return clamp(v, rule.minMm, rule.maxMm ?? Infinity);
}

/** "4x3" + rotate -> [width, height] in mm. */
export function boxMm(size, rotate) {
  let [w, h] = String(size).split("x").map(Number);
  if (rotate && w !== h) [w, h] = [h, w];
  return [w * MM_PER_IN, h * MM_PER_IN];
}

/** Normalises and validates customer options. Throws an Error with a readable message. */
export function normaliseOptions(raw, settings) {
  const o = raw || {};
  const sizes = settings.sizesInches.map(([w, h]) => `${w}x${h}`);
  const shape = String(o.shape || "");
  if (!settings.shapes.includes(shape)) throw new Error(`Unknown shape "${shape}".`);
  const size = String(o.size || "");
  if (!sizes.includes(size)) throw new Error(`Unknown size "${size}".`);
  const corners = shape === "rect" ? String(o.corners || "sharp") : "sharp";
  if (!settings.corners.includes(corners)) throw new Error(`Unknown corner type "${corners}".`);
  const pack = Number(o.pack);
  if (!settings.packs.includes(pack)) throw new Error(`Unknown pack quantity "${o.pack}".`);
  const num = (v, d, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? clamp(n, lo, hi) : d; };
  return {
    shape,
    size,
    rotate: Boolean(o.rotate),
    border: Boolean(o.border),
    corners,
    pack,
    zoom: num(o.zoom, 1, 1, 4),
    tx: num(o.tx, 0, -1, 1),
    ty: num(o.ty, 0, -1, 1),
  };
}

/**
 * Where everything goes on the sticker.
 *
 * opts:  normalised options (normaliseOptions).
 * art:   { w, h } pixel size of the artwork (the full-resolution file, orientation applied),
 *        cut: { x, y, w, h } outline box as fractions of the image, or null when no
 *        die-cut outline could be found.
 * settings: config/settings.json.
 *
 * Returns {
 *   shape:        the shape actually produced ("rect" when a die-cut was asked for but no outline exists),
 *   fallback:     true in that case,
 *   wMm, hMm:     finished sticker size (die-cut: the outline's box, border included),
 *   boxWMm, boxHMm: the size the customer chose,
 *   borderMm:     white border thickness (0 without border),
 *   cornerMm:     outer corner radius of the cut (rounded rectangles only, else 0),
 *   innerCornerMm: corner radius of the artwork area inside the border,
 *   inner:        { x, y, w, h } artwork area inside the border,
 *   art:          { x, y, w, h } where the WHOLE image is drawn (it is clipped to the shape),
 *   dpi:          effective resolution of the artwork at this size (F07),
 *   panX, panY:   free play (mm) the design can move each way, for the zoom/move controls
 * }
 */
export function layout(opts, art, settings) {
  const [boxW, boxH] = boxMm(opts.size, opts.rotate);
  let shape = opts.shape, fallback = false;
  if (shape === "diecut" && !art.cut) { shape = "rect"; fallback = true; }
  const borderMm = opts.border ? scaledLength(boxW, boxH, settings.whiteBorder) : 0;
  const b = borderMm;

  if (shape === "diecut") {
    const cw = art.cut.w * art.w, ch = art.cut.h * art.h;             // outline box in image px
    const s = Math.min((boxW - 2 * b) / cw, (boxH - 2 * b) / ch);      // mm per image px
    const aw = cw * s, ah = ch * s;
    return {
      shape, fallback, boxWMm: boxW, boxHMm: boxH, borderMm, cornerMm: 0, innerCornerMm: 0,
      wMm: aw + 2 * b, hMm: ah + 2 * b,
      inner: { x: b, y: b, w: aw, h: ah },
      art: { x: b - art.cut.x * art.w * s, y: b - art.cut.y * art.h * s, w: art.w * s, h: art.h * s },
      dpi: MM_PER_IN / s,
      panX: 0, panY: 0,
    };
  }

  const W = boxW, H = boxH;
  const cornerMm = shape === "rect" && opts.corners === "rounded" ? scaledLength(W, H, settings.cornerRadius) : 0;
  const iw = W - 2 * b, ih = H - 2 * b;
  // rectangle: the whole design fits inside (rest is white); round/oval: the design fills the shape
  const fit = shape === "rect" ? Math.min : Math.max;
  const s = fit(iw / art.w, ih / art.h) * (opts.zoom || 1);
  const dw = art.w * s, dh = art.h * s;
  const panX = Math.abs(dw - iw) / 2, panY = Math.abs(dh - ih) / 2;
  return {
    shape, fallback, boxWMm: W, boxHMm: H, borderMm, cornerMm,
    innerCornerMm: Math.max(0, cornerMm - b),
    wMm: W, hMm: H,
    inner: { x: b, y: b, w: iw, h: ih },
    art: { x: b + (iw - dw) / 2 + (opts.tx || 0) * panX, y: b + (ih - dh) / 2 + (opts.ty || 0) * panY, w: dw, h: dh },
    dpi: MM_PER_IN / s,
    panX, panY,
  };
}

/** Quality status for the effective DPI (F08, F10, F13, F14). */
export function dpiStatus(dpi, settings) {
  const low = dpi < settings.minDpi;
  const blocked = settings.hardMinDpi != null && dpi < settings.hardMinDpi;
  return { dpi: Math.round(dpi), low, blocked };
}

/** Customer-facing size text, e.g. "3 × 2 in (7.6 × 5.1 cm)". */
export function sizeLabel(wMm, hMm) {
  const f = (v) => (Math.round(v * 10) / 10).toString();
  return `${f(wMm / MM_PER_IN)} × ${f(hMm / MM_PER_IN)} in (${f(wMm / 10)} × ${f(hMm / 10)} cm)`;
}
