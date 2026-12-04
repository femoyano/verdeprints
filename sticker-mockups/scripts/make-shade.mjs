// Builds, per scene:
//   scenes/<id>-shade.png      light/shadow multiplier (128 = neutral) from the photo's own low-frequency lighting
//   scenes/<id>-highlight.png  optional soft gloss reflections (0 = none), added with a "screen" blend
//
// shadeOpts:     { sigma, strength, gain, region:[x,y,w,h] }   strength = contrast, gain = overall darkening (<1) / brightening
// highlightOpts: { y:[top,bottom], fade, topBias, streaks:[{ at, sigma, peak }] }   (cylinder scenes: `at` and `sigma`
//                are fractions of the cylinder radius in pixels, `at` measured from the cylinder axis, + = right)
import sharp from "sharp";
import { loadScenes } from "../src/composite.mjs";

const dir = new URL("../scenes/", import.meta.url).pathname;
const smooth = (t) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };

for (const sc of await loadScenes()) {
  const { sigma = 60, strength = 0.8, gain = 1, region } = sc.shadeOpts ?? {};
  const grey = await sharp(dir + sc.file).rotate().greyscale().blur(sigma).toBuffer();
  const meta = await sharp(grey).metadata();
  const [x, y, w, h] = region ?? [0, 0, meta.width, meta.height];
  const { channels } = await sharp(grey).extract({ left: x, top: y, width: w, height: h }).stats();
  const mean = channels[0].mean;
  await sharp(grey)
    .linear((128 / mean) * strength * gain, 128 * (1 - strength) * gain)
    .png().toFile(dir + sc.shade);
  console.log(sc.id, "shade: mean", mean.toFixed(1), "->", sc.shade);

  if (sc.highlight && sc.highlightOpts) {
    const o = sc.highlightOpts, W = meta.width, H = meta.height;
    // cylinder axis and radius in pixels, from the reference quad
    const xs = sc.refQuad.map((p) => p[0]);
    const cx = xs.reduce((a, b) => a + b, 0) / 4;
    const pxPerCm = (Math.max(...xs) - Math.min(...xs)) / sc.refCm;
    const Rpx = sc.cylinderRadiusCm * pxPerCm;
    const [y0, y1] = o.y, fade = o.fade ?? 200, topBias = o.topBias ?? 0.4;
    const buf = Buffer.alloc(W * H);
    for (let py = Math.max(0, y0 - 1); py < Math.min(H, y1 + 1); py++) {
      const t = (py - y0) / (y1 - y0);
      const env = smooth((py - y0) / fade) * smooth((y1 - py) / fade) * (1 - topBias * t);
      if (env <= 0) continue;
      for (let px = Math.round(cx - Rpx); px <= Math.round(cx + Rpx); px++) {
        let v = 0;
        for (const s of o.streaks) {
          const d = (px - (cx + s.at * Rpx)) / (s.sigma * Rpx);
          v += s.peak * Math.exp(-0.5 * d * d);
        }
        buf[py * W + px] = Math.min(255, Math.round(255 * Math.min(1, v) * env));
      }
    }
    await sharp(buf, { raw: { width: W, height: H, channels: 1 } }).blur(1.2).png().toFile(dir + sc.highlight);
    console.log(sc.id, "highlight ->", sc.highlight, `(axis x=${cx.toFixed(0)}, R=${Rpx.toFixed(0)} px)`);
  }
}
