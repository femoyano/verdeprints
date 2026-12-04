// Subtle realism as a SEPARATE overlay layer (sticker.wear), warped with the sticker but never baked into the artwork:
//  - edge wear: the outer rim gets slightly darker and a bit warmer, irregularly along the edge
//  - a few light scratches / scuffs (mostly in one direction) and a couple of dust specks
// Deterministic: the same seed gives the same sticker.
import sharp from "sharp";
import { PX_PER_CM } from "./sticker.mjs";

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Smooth value noise in [0,1], one random value per `cell` pixels, bilinearly interpolated. */
function valueNoise(w, h, cell, rand) {
  const gw = Math.ceil(w / cell) + 2, gh = Math.ceil(h / cell) + 2;
  const g = Float32Array.from({ length: gw * gh }, () => rand());
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = y / cell, iy = Math.floor(fy), ty = fy - iy, sy = ty * ty * (3 - 2 * ty);
    for (let x = 0; x < w; x++) {
      const fx = x / cell, ix = Math.floor(fx), tx = fx - ix, sx = tx * tx * (3 - 2 * tx);
      const a = g[iy * gw + ix], b = g[iy * gw + ix + 1], c = g[(iy + 1) * gw + ix], d = g[(iy + 1) * gw + ix + 1];
      out[y * w + x] = (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
    }
  }
  return out;
}

/**
 * @param {{png:Buffer,widthCm:number,heightCm:number}} sticker  from makeSticker()
 * @param {{seed?:number, strength?:number}} [o]  strength 0..1 scales everything (default 1)
 */
export async function addWear(sticker, o = {}) {
  const seed = o.seed ?? 1, k = o.strength ?? 1;
  const rand = rng(seed);
  const { data, info } = await sharp(sticker.png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: W, height: H } = info;

  // 1) edge band: blurred alpha is ~0.5 at the cut line and ~1 deep inside
  const edgePx = 0.025 * PX_PER_CM;
  const alpha = Buffer.alloc(W * H);
  // solid silhouette: flood the outside from the image border so holes inside the artwork never count as edge
  const outside = new Uint8Array(W * H), stack = [];
  const push = (x, y) => { const i = y * W + x; if (!outside[i] && data[i * 4 + 3] <= 128) { outside[i] = 1; stack.push(i); } };
  for (let x = 0; x < W; x++) { push(x, 0); push(x, H - 1); }
  for (let y = 0; y < H; y++) { push(0, y); push(W - 1, y); }
  while (stack.length) { const i = stack.pop(), x = i % W, y = (i - x) / W; if (x > 0) push(x - 1, y); if (x < W - 1) push(x + 1, y); if (y > 0) push(x, y - 1); if (y < H - 1) push(x, y + 1); }
  for (let i = 0; i < W * H; i++) alpha[i] = outside[i] ? 0 : 255;
  const blurred = await sharp(alpha, { raw: { width: W, height: H, channels: 1 } }).blur(Math.max(2.6, edgePx)).extractChannel(0).raw().toBuffer();
  const noise = valueNoise(W, H, Math.round(0.35 * PX_PER_CM), rand);
  const smooth = (t) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
  // The overlay is a separate RGBA layer: the customer's artwork pixels are never modified.
  const edgeLayer = Buffer.alloc(W * H * 4);
  const noise2 = valueNoise(W, H, Math.round(0.12 * PX_PER_CM), rand);
  for (let i = 0; i < W * H; i++) {
    if (outside[i]) continue;
    const edge = 1 - smooth((blurred[i] / 255 - 0.5) / 0.38); // 1 at the cut line, 0 a hair inside
    if (edge <= 0) continue;
    const w = edge * Math.max(0, (noise[i] - 0.12) / 0.6) * k; // patchy: some stretches stay clean
    // abraded rim: pale where the print has rubbed off, grey where it is scuffed (no brown stain)
    const pale = noise2[i] > 0.45;
    edgeLayer[i * 4] = pale ? 238 : 120; edgeLayer[i * 4 + 1] = pale ? 236 : 118; edgeLayer[i * 4 + 2] = pale ? 230 : 114;
    edgeLayer[i * 4 + 3] = Math.round(255 * Math.min(1, 1.1 * w));
  }

  // tiny rips: 2 small nicks in the cut line (shape only, the artwork inside is untouched)
  const cutouts = [];
  const edgePts = [];
  for (let y = 2; y < H - 2; y += 3) for (let x = 2; x < W - 2; x += 3) {
    const i = y * W + x;
    if (data[i * 4 + 3] > 200 && blurred[i] < 200) edgePts.push([x, y]);
  }
  for (let n = 0; n < 2 && edgePts.length && k > 0; n++) {
    const [cx, cy] = edgePts[Math.floor(rand() * edgePts.length)];
    const r = (0.025 + rand() * 0.015) * PX_PER_CM, pts = [];
    for (let a2 = 0; a2 < 6; a2++) { const ang = rand() * 0.6 + a2 * 1.05, rr = r * (0.6 + rand() * 0.6); pts.push(`${(cx + Math.cos(ang) * rr).toFixed(1)},${(cy + Math.sin(ang) * rr).toFixed(1)}`); }
    cutouts.push(`<polygon points="${pts.join(" ")}" fill="#000"/>`);
  }

  // 2) scratches and specks, drawn as an SVG layer
  const cm = PX_PER_CM;
  const theta0 = rand() * Math.PI;
  let svg = "";
  const nScratch = Math.round((4 + (W * H) / (cm * cm) / 12) * k);
  for (let s = 0; s < nScratch; s++) {
    const x = rand() * W, y = rand() * H;
    const L = (0.35 + rand() ** 2 * 2.2) * cm;
    const th = theta0 + (rand() - 0.5) * (rand() < 0.75 ? 0.5 : 3);
    const dx = Math.cos(th) * L, dy = Math.sin(th) * L;
    const bend = (rand() - 0.5) * 0.18 * L;
    const cxp = x + dx / 2 - Math.sin(th) * bend, cyp = y + dy / 2 + Math.cos(th) * bend;
    const width = (0.022 + rand() * 0.035) * cm;
    const op = (0.03 + rand() * 0.06) * k;
    svg += `<path d="M${x.toFixed(1)} ${y.toFixed(1)} Q${cxp.toFixed(1)} ${cyp.toFixed(1)} ${(x + dx).toFixed(1)} ${(y + dy).toFixed(1)}" stroke="#fff" stroke-opacity="${op.toFixed(3)}" stroke-width="${width.toFixed(2)}" stroke-linecap="round" fill="none"/>`;
  }
  const nSpeck = Math.round(16 * k);
  for (let s = 0; s < nSpeck; s++) {
    const r = (0.01 + rand() * 0.022) * cm, light = rand() < 0.6;
    svg += `<circle cx="${(rand() * W).toFixed(1)}" cy="${(rand() * H).toFixed(1)}" r="${r.toFixed(2)}" fill="${light ? "#fff" : "#5a5248"}" fill-opacity="${((0.2 + rand() * 0.25) * k).toFixed(3)}"/>`;
  }
  const layer = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${svg}</svg>`)).blur(0.7).png().toBuffer();

  const wear = await sharp(edgeLayer, { raw: { width: W, height: H, channels: 4 } })
    .composite([{ input: layer }]).png().toBuffer()
    .then((b) => sharp(b).composite([{ input: sticker.png, blend: "dest-in" }]).png().toBuffer());
  if (!cutouts.length) return { ...sticker, wear };
  const mask = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${cutouts.join("")}</svg>`);
  const cut = (img) => sharp(img).composite([{ input: mask, blend: "dest-out" }]).png().toBuffer();
  return { ...sticker, png: await cut(sticker.png), wear: await cut(wear) }; // artwork pixels unchanged; only the outline gets nicks
}
