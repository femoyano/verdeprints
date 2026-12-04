// Artwork that already has its own die-cut outline (white rim) on a flat background:
// flood the background from the image edges (stops at the white rim), make it transparent, crop to the outline.
// usage: node scripts/prepare-cutout.mjs samples/artwork4.jpg  -> samples/artwork4-diecut.png
// Low-contrast case (dark artwork frame on a slightly lighter dark background): add `--dark`; the background is then
// told apart by its slightly higher red+green sum (measured on a lightly blurred copy to ignore JPEG noise).
import sharp from "sharp";
const inp = process.argv[2];
const dark = process.argv.includes("--dark");
const tolArg = process.argv.indexOf("--tol"); // colour distance (sum of |dR|+|dG|+|dB|) still counted as background; raise for textured backgrounds
const tol = tolArg > 0 ? Number(process.argv[tolArg + 1]) : 38;
const { data, info } = await sharp(inp).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const smooth = await sharp(inp).removeAlpha().blur(2).raw().toBuffer(); // ignore paper texture and JPEG noise
const { width: W, height: H } = info;
const bg = [0, 1, 2].map((c) => { let s = 0; for (let i = 0; i < 40; i++) s += data[i * 3 + c] + data[((H - 1) * W + i) * 3 + c]; return s / 80; });
const isBg = dark
  ? (i) => { const t = smooth[i * 3] + smooth[i * 3 + 1]; return t >= 33 && t <= 62; } // bg ~41-47, frame ~24
  : (i) => Math.abs(smooth[i * 3] - bg[0]) + Math.abs(smooth[i * 3 + 1] - bg[1]) + Math.abs(smooth[i * 3 + 2] - bg[2]) < tol;
const out = new Uint8Array(W * H), st = [];
const push = (x, y) => { const i = y * W + x; if (!out[i] && isBg(i)) { out[i] = 1; st.push(i); } };
for (let x = 0; x < W; x++) { push(x, 0); push(x, H - 1); }
for (let y = 0; y < H; y++) { push(0, y); push(W - 1, y); }
while (st.length) { const i = st.pop(), x = i % W, y = (i - x) / W; if (x > 0) push(x - 1, y); if (x < W - 1) push(x + 1, y); if (y > 0) push(x, y - 1); if (y < H - 1) push(x, y + 1); }
// keep only the largest piece (drops texture specks left in the background)
{
  const lab = new Int32Array(W * H).fill(-1); let best = -1, bestN = 0, id = 0;
  for (let s0 = 0; s0 < W * H; s0++) {
    if (out[s0] || lab[s0] >= 0) continue;
    const q = [s0]; lab[s0] = id; let n = 0;
    while (q.length) { const i = q.pop(), x = i % W; n++;
      for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < W * H && !out[j] && lab[j] < 0) { lab[j] = id; q.push(j); } }
    if (n > bestN) { bestN = n; best = id; } id++;
  }
  for (let i = 0; i < W * H; i++) if (!out[i] && lab[i] !== best) out[i] = 1;
}
// soften: alpha = 0 outside, 255 inside, then erode 1px and blur 0.8 for a clean edge
const rgba = Buffer.alloc(W * H * 4);
let x0 = W, y0 = H, x1 = 0, y1 = 0;
for (let i = 0; i < W * H; i++) {
  rgba[i * 4] = data[i * 3]; rgba[i * 4 + 1] = data[i * 3 + 1]; rgba[i * 4 + 2] = data[i * 3 + 2];
  rgba[i * 4 + 3] = out[i] ? 0 : 255;
  if (!out[i]) { const x = i % W, y = (i - x) / W; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
}
let a = await sharp(Buffer.from(rgba.filter((_, k) => k % 4 === 3)), { raw: { width: W, height: H, channels: 1 } }).blur(1.2).threshold(140).blur(0.8).extractChannel(0).raw().toBuffer();
// threshold() after blur in the same pipeline is unreliable (see sticker.mjs): do it in steps
// --erode N trims N px off the outline (removes a fringe of background colour); default 0
const erArg = process.argv.indexOf("--erode"), erode = erArg > 0 ? Number(process.argv[erArg + 1]) : 0;
const s1 = await sharp(Buffer.from(rgba.filter((_, k) => k % 4 === 3)), { raw: { width: W, height: H, channels: 1 } }).blur(1.5).png().toBuffer();
// a straight edge blurred with sigma 1.5 is at 255 * Phi(d / 1.5) a distance d inside: thresholding there trims d px
const Phi = (z) => { const t = 1 / (1 + 0.2316419 * Math.abs(z)), p = 0.3989423 * Math.exp(-z * z / 2) * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - p : p; };
const s2 = await sharp(s1).threshold(erode ? Math.min(250, Math.round(255 * Phi(erode / 1.5))) : 128).png().toBuffer();
a = await sharp(s2).blur(0.8).extractChannel(0).raw().toBuffer();
for (let i = 0; i < W * H; i++) rgba[i * 4 + 3] = a[i];
const dst = inp.replace(/\.\w+$/, "-diecut.png");
await sharp(rgba, { raw: { width: W, height: H, channels: 4 } }).extract({ left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 }).png().toFile(dst);
console.log("bg", bg.map(Math.round), "->", dst, x1 - x0 + 1, "x", y1 - y0 + 1);
