// Makes a die-cut test artwork with an irregular outline from a cleaned square badge:
// removes the sky (and the moon/stars floating in it), so the outline follows the ridge line and tree tops.
//
//   node scripts/make-diecut-sample.mjs samples/artwork3.png   -> samples/artwork3-diecut.png
import sharp from "sharp";

const input = process.argv[2];
if (!input) throw new Error("usage: node scripts/make-diecut-sample.mjs <clean-square-badge.png>");
const out = input.replace(/\.[^.]+$/, "-diecut.png");

const { data, info } = await sharp(input).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const { width: W, height: H } = info;
const idx = (x, y) => (y * W + x) * 3;
const sky = [data[idx(8, 8)], data[idx(8, 8) + 1], data[idx(8, 8) + 2]]; // top-left corner is sky
const isSky = (o) => Math.hypot(data[o] - sky[0], data[o + 1] - sky[1], data[o + 2] - sky[2]) < 34;

// 1) flood-fill the sky from the top edge (4-connected)
const skyMask = new Uint8Array(W * H);
const stack = [];
for (let x = 0; x < W; x++) if (isSky(idx(x, 0))) { skyMask[x] = 1; stack.push(x); }
while (stack.length) {
  const p = stack.pop(), x = p % W, y = (p / W) | 0;
  for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
    if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
    const q = ny * W + nx;
    if (!skyMask[q] && isSky(q * 3)) { skyMask[q] = 1; stack.push(q); }
  }
}
// 2) keep only the largest non-sky component (drops the moon and stars, which float inside the sky)
const label = new Int32Array(W * H);
let best = 0, bestSize = 0, next = 1;
for (let s = 0; s < W * H; s++) {
  if (skyMask[s] || label[s]) continue;
  let size = 0; label[s] = next; stack.push(s);
  while (stack.length) {
    const p = stack.pop(); size++;
    const x = p % W, y = (p / W) | 0;
    for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const q = ny * W + nx;
      if (!skyMask[q] && !label[q]) { label[q] = next; stack.push(q); }
    }
  }
  if (size > bestSize) { bestSize = size; best = next; }
  next++;
}
const alpha = Buffer.alloc(W * H);
for (let i = 0; i < W * H; i++) alpha[i] = label[i] === best ? 255 : 0;

// 3) shave ~2 px off the contour (removes the sky-coloured anti-alias fringe), then soften the edge.
//    (blur and threshold must be separate sharp steps)
const blurred = await sharp(alpha, { raw: { width: W, height: H, channels: 1 } }).blur(1.6).png().toBuffer();
const hard = await sharp(blurred).threshold(200).png().toBuffer();
const soft = await sharp(hard).blur(0.7).png().toBuffer();
const a8 = await sharp(soft).greyscale().raw().toBuffer(); // 1 channel, W*H
// build RGBA ourselves, then crop to the outline's bounding box
const rgba = Buffer.alloc(W * H * 4);
let x0 = W, y0 = H, x1 = 0, y1 = 0;
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const i = y * W + x, o = i * 4;
  rgba[o] = data[i * 3]; rgba[o + 1] = data[i * 3 + 1]; rgba[o + 2] = data[i * 3 + 2]; rgba[o + 3] = a8[i];
  if (a8[i] > 8) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
}
await sharp(rgba, { raw: { width: W, height: H, channels: 4 } })
  .extract({ left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 })
  .png().toFile(out);
const m = await sharp(out).metadata();
console.log(`wrote ${out} (${m.width}x${m.height}, alpha ${m.hasAlpha}, aspect h/w ${(m.height / m.width).toFixed(2)})`);
