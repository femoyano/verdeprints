// Crops scene photos so the sticker appears larger. Originals stay untouched: the crop is written to <name>-crop.jpg,
// and scenes.json is switched to it (pixel coordinates are shifted by the crop origin; `originalFile` + `crop` record it).
// usage: node scripts/crop-scenes.mjs   (edit BOXES = [left, top, width, height] in original pixels; skips scenes already cropped)
import fs from "node:fs/promises";
import sharp from "sharp";
const dir = new URL("../scenes/", import.meta.url).pathname;
const BOXES = {
  laptop: [195, 465, 1060, 1900],
  bottle: [292, 697, 952, 1706],
  "car-window": [85, 263, 545, 977],
};
const j = JSON.parse(await fs.readFile(dir + "scenes.json", "utf8"));
for (const sc of j.scenes) {
  const box = BOXES[sc.id];
  if (!box || sc.crop) continue;
  const [x, y, w, h] = box;
  const out = sc.file.replace(/\.(\w+)$/, "-crop.jpg");
  await sharp(dir + sc.file).extract({ left: x, top: y, width: w, height: h }).jpeg({ quality: 95 }).toFile(dir + out);
  const sh = ([a, b]) => [a - x, b - y];
  if (sc.surface) sc.surface.quad = sc.surface.quad.map(sh);
  if (sc.refQuad) sc.refQuad = sc.refQuad.map(sh);
  if (sc.shadeOpts?.region) { const r = sc.shadeOpts.region; sc.shadeOpts.region = [Math.max(0, r[0] - x), Math.max(0, r[1] - y), Math.min(r[2], w), Math.min(r[3], h)]; }
  sc.originalFile = sc.file; sc.crop = box; sc.file = out;
  console.log(sc.id, "->", out, `${w}x${h}`);
}
await fs.writeFile(dir + "scenes.json", JSON.stringify(j, null, 2));
