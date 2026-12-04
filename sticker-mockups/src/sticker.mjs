// Turns customer artwork into a die-cut sticker image: shape + optional white border.
import sharp from "sharp";

export const SHAPES = ["square", "rounded", "circle", "diecut"];
export const PX_PER_CM = 150; // working resolution of the sticker image

/** Crops a PNG with transparency to the bounding box of its visible pixels. */
async function trimToAlpha(buf) {
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: W, height: H } = info;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (data[(y * W + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) throw new Error("Artwork has no visible pixels");
  return sharp(buf).ensureAlpha().extract({ left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 }).png().toBuffer();
}

function shapeSvg(shape, w, h) {
  const fill = `fill="#fff"`;
  if (shape === "circle") {
    const r = Math.min(w, h) / 2;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><circle cx="${w / 2}" cy="${h / 2}" r="${r}" ${fill}/></svg>`;
  }
  const rx = shape === "rounded" ? Math.min(w, h) * 0.12 : 0;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="${rx}" ${fill}/></svg>`;
}

/**
 * @param {Buffer} artwork        customer image (PNG/JPG/WebP/SVG); PNG with alpha for "diecut"
 * @param {object} o
 * @param {number} o.widthCm      artwork width in cm (without the border)
 * @param {number} [o.heightCm]   defaults to widthCm (ignored for diecut: height follows the outline)
 * @param {"square"|"rounded"|"circle"|"diecut"} o.shape
 * @param {boolean} [o.border]    white border around the cut line
 * @param {number} [o.borderCm]   border thickness, default 0.3
 * @returns {{png: Buffer, widthCm: number, heightCm: number}} sticker incl. border; sizes in cm
 */
export async function makeSticker(artwork, o) {
  const shape = o.shape ?? "square";
  if (!SHAPES.includes(shape)) throw new Error(`Unknown shape: ${shape}`);
  let widthCm = o.widthCm;
  let heightCm = o.heightCm ?? o.widthCm;
  if (shape === "circle") widthCm = heightCm = Math.min(widthCm, heightCm);
  const w = Math.round(widthCm * PX_PER_CM);
  let h = Math.round(heightCm * PX_PER_CM);
  const b = o.border ? Math.round((o.borderCm ?? 0.3) * PX_PER_CM) : 0;

  let art;
  if (shape === "diecut") {
    // Contour follows the artwork's own transparency. Trim empty margins; height follows the outline's aspect ratio.
    const trimmed = await trimToAlpha(artwork);
    const meta = await sharp(trimmed).metadata();
    heightCm = widthCm * (meta.height / meta.width);
    h = Math.round(heightCm * PX_PER_CM);
    art = await sharp(trimmed).resize(w, h, { fit: "fill" }).png().toBuffer();
  } else {
    const resized = await sharp(artwork).ensureAlpha().resize(w, h, { fit: "cover" }).png().toBuffer();
    art = await sharp(resized)
      .composite([{ input: Buffer.from(shapeSvg(shape, w, h)), blend: "dest-in" }])
      .png()
      .toBuffer();
  }

  const W = w + 2 * b;
  const H = h + 2 * b;
  const artPadded = await sharp(art)
    .extend({ top: b, bottom: b, left: b, right: b, background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();

  if (!b) return { png: artPadded, widthCm, heightCm };

  // Border = silhouette grown by ~b px (blur + low threshold is a cheap, shape-agnostic dilation).
  const alpha = await sharp(artPadded).extractChannel("alpha").toBuffer();
  // NB: sharp runs threshold() before blur() inside one pipeline, so these must be separate steps.
  const blurred = await sharp(alpha).blur(Math.max(0.5, b / 2.5)).png().toBuffer();
  const hard = await sharp(blurred).threshold(2).png().toBuffer();
  const grown = await sharp(hard).blur(0.8).png().toBuffer();
  const whiteLayer = await sharp({
    create: { width: W, height: H, channels: 3, background: { r: 255, g: 255, b: 255 } },
  })
    .joinChannel(grown)
    .png()
    .toBuffer();
  const png = await sharp(whiteLayer).composite([{ input: artPadded }]).png().toBuffer();
  const bCm = b / PX_PER_CM;
  return { png, widthCm: widthCm + 2 * bCm, heightCm: heightCm + 2 * bCm };
}
