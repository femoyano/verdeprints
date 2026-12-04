// Runs one transparent, already die-cut artwork on every scene (die-cut shape, with and without an extra white border).
// usage: node scripts/run-artwork.mjs samples/artwork4-diecut.png out/artwork4 [--clean]
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { makeSticker } from "../src/sticker.mjs";
import { addWear } from "../src/wear.mjs";
import { composeMockup, loadScenes, resolveScene } from "../src/composite.mjs";
const [artPath, outDir, ...flags] = process.argv.slice(2);
const clean = flags.includes("--clean");
const SIZES = { laptop: 8, bottle: 5, "car-window": 14 };
const art = await fs.readFile(artPath);
await fs.mkdir(outDir, { recursive: true });
for (const base of await loadScenes()) {
  for (const border of [false, true]) {
    const opts = { widthCm: SIZES[base.id] ?? 8, shape: "diecut", border };
    const scene = resolveScene(base, opts);
    const sticker = await makeSticker(art, opts);
    const id = `${base.id}__diecut-${border ? "extra-border" : "as-is"}`;
    let seed = 0; for (const ch of id) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
    const png = await composeMockup(scene, clean ? sticker : await addWear(sticker, { seed }), { grain: !clean, shadow: !clean });
    await fs.writeFile(path.join(outDir, `${id}.jpg`), await sharp(png).jpeg({ quality: 90 }).toBuffer());
    console.log(id);
  }
}
