// Runs a test matrix (scenes x sticker options) through the deterministic engine and,
// with --gemini, through Gemini too. Writes out/report.html with the two side by side.
//
//   node scripts/compare.mjs [--gemini] [--art path/to/artwork.png]
import fs from "node:fs/promises";
import sharp from "sharp";
import path from "node:path";
import { makeSticker } from "../src/sticker.mjs";
import { addWear } from "../src/wear.mjs";
import { composeMockup, loadScenes, resolveScene } from "../src/composite.mjs";
import { geminiMockup, geminiConfigured, MODEL, IMAGE_SIZE } from "../src/gemini.mjs";

const args = process.argv.slice(2);
const useGemini = args.includes("--gemini");
const clean = args.includes("--clean"); // no wear, grain or contact shadow
const artPath = args.includes("--art") ? args[args.indexOf("--art") + 1] : new URL("../samples/artwork2.png", import.meta.url).pathname;
const outDir = new URL("../out/", import.meta.url).pathname;
await fs.mkdir(path.join(outDir, "composite"), { recursive: true });
await fs.mkdir(path.join(outDir, "gemini"), { recursive: true });

const SIZES = { laptop: 8, bottle: 5, "car-window": 14 }; // default width (cm) per scene for the test
const OPTION_SETS = [
  { name: "round-border", shape: "circle", border: true },
  { name: "square-plain", shape: "square", border: false },
  { name: "square-border", shape: "square", border: true },
  { name: "diecut-border", shape: "diecut", border: true },
];

// Rough output-only price per image (Gemini API standard, Nano Banana 2.1, 1K). Input images are billed extra.
const PRICE_PER_IMAGE = { "1K": 0.0336, "2K": 0.0504, "4K": 0.0756 }[IMAGE_SIZE] ?? 0.0336;

if (useGemini && !geminiConfigured()) {
  console.error("--gemini needs GEMINI_API_KEY or GOOGLE_CLOUD_PROJECT. Running composite only.");
}
const runGemini = useGemini && geminiConfigured();

const art = await fs.readFile(artPath);
// circle uses the transparent round badge; diecut uses artwork3-diecut.png (irregular outline); square/rounded use the square badge (artwork3.png); both are frame-stripped by prepare-artwork.mjs.
const artDiecut = args.includes("--art") ? art : await fs.readFile(new URL("../samples/artwork3-diecut.png", import.meta.url).pathname);
const artOpaque = args.includes("--art") ? art : await fs.readFile(new URL("../samples/artwork3.png", import.meta.url).pathname);
const scenes = await loadScenes();
const rows = [];
let geminiCalls = 0;

for (const base of scenes) {
  for (const set of OPTION_SETS) {
    const widthCm = SIZES[base.id] ?? 8;
    const opts = { widthCm, heightCm: widthCm, shape: set.shape, border: set.border };
    const scene = resolveScene(base, opts);
    const sticker = await makeSticker(set.shape === "diecut" ? artDiecut : ["square", "rounded"].includes(set.shape) ? artOpaque : art, opts);
    const id = `${base.id}__${set.name}`;

    const t0 = performance.now();
    let seed = 0; for (const ch of id) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
    const worn = clean ? sticker : await addWear(sticker, { seed });
    const png = await composeMockup(scene, worn, { grain: !clean, shadow: !clean });
    const cMs = Math.round(performance.now() - t0);
    await fs.writeFile(path.join(outDir, "composite", `${id}.jpg`), await sharp(png).jpeg({ quality: 90 }).toBuffer());
    const row = { id, scene: base.label, set: set.name, widthCm, cMs, gemini: null };

    if (runGemini) {
      try {
        const t1 = performance.now();
        const g = await geminiMockup(scene, new URL(`../scenes/${scene.file}`, import.meta.url).pathname, sticker, { ...opts, widthCm: sticker.widthCm, heightCm: sticker.heightCm });
        row.gMs = Math.round(performance.now() - t1);
        await fs.writeFile(path.join(outDir, "gemini", `${id}.png`), g.png);
        await fs.writeFile(path.join(outDir, "gemini", `${id}.json`), JSON.stringify(g.meta, null, 2));
        row.gemini = true;
        geminiCalls++;
      } catch (e) {
        row.gemini = false;
        row.gErr = String(e.message ?? e);
        console.error(`Gemini failed for ${id}: ${row.gErr}`);
      }
    }
    rows.push(row);
    console.log(`${id}: composite ${cMs} ms${row.gMs ? `, gemini ${row.gMs} ms` : ""}`);
  }
}

const cell = (src, cap) => `<figure><img src="${src}" loading="lazy"><figcaption>${cap}</figcaption></figure>`;
const html = `<!doctype html><meta charset="utf-8"><title>Sticker mockups: composite vs Gemini</title>
<style>body{font:15px system-ui;margin:24px;background:#f6f5f0;color:#1d2b22}h1{font-size:20px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:28px}figure{margin:0}
img{width:100%;border-radius:8px;display:block}figcaption{font-size:13px;color:#566;padding:4px 2px}
.na{display:grid;place-items:center;min-height:200px;background:#e8e6dd;border-radius:8px;color:#778;padding:12px;text-align:center}</style>
<h1>Sticker mockups: deterministic composite vs Gemini</h1>
<p>Gemini model: <code>${MODEL}</code> at ${IMAGE_SIZE}. Estimated output cost: ~$${PRICE_PER_IMAGE.toFixed(4)} per image (${geminiCalls} calls this run ≈ $${(geminiCalls * PRICE_PER_IMAGE).toFixed(2)}, plus input-image tokens).</p>
${rows
  .map(
    (r) => `<h3>${r.scene}: ${r.set}, ${r.widthCm} cm</h3><div class="grid">
${cell(`composite/${r.id}.jpg`, `Composite, ${r.cMs} ms, $0`)}
${r.gemini ? cell(`gemini/${r.id}.png`, `Gemini, ${r.gMs} ms, ~$${PRICE_PER_IMAGE.toFixed(4)}`) : `<div class="na">${r.gemini === false ? "Gemini failed: " + r.gErr : "Gemini not run (use --gemini)"}</div>`}
</div>`
  )
  .join("\n")}`;
await fs.writeFile(path.join(outDir, "report.html"), html);
console.log(`\nReport: ${path.join(outDir, "report.html")}`);
