// Cleans a badge sample (artwork inside a light cream frame, on a near-white background with a soft shadow):
// removes the background AND the cream frame, so only the artwork remains. Then the configurator's white
// border is the only border and stands out.
//
//   node scripts/prepare-artwork.mjs samples/artwork2.jpg circle   -> samples/artwork2.png (transparent circle)
//   node scripts/prepare-artwork.mjs samples/artwork3.jpg square   -> samples/artwork3.png (opaque rectangle)
import sharp from "sharp";

const [input, mode = "circle"] = process.argv.slice(2);
if (!input) throw new Error("usage: node scripts/prepare-artwork.mjs <image> [circle|square]");
const base = input.replace(/\.[^.]+$/, "");

const { data, info } = await sharp(input).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const { width: W, height: H } = info;
const px = (x, y) => { const o = (Math.round(y) * W + Math.round(x)) * 3; return [data[o], data[o + 1], data[o + 2]]; };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

// 1) outer bounds of the badge: coloured/dark pixels (the background and its shadow are neutral and light)
const rowCount = new Uint32Array(H), colCount = new Uint32Array(W);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const [r, g, b] = px(x, y);
  if (Math.max(r, g, b) - Math.min(r, g, b) > 14 || Math.min(r, g, b) < 200) { rowCount[y]++; colCount[x]++; }
}
let minX = W, minY = H, maxX = 0, maxY = 0;
for (let y = 0; y < H; y++) if (rowCount[y] > 8) { minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
for (let x = 0; x < W; x++) if (colCount[x] > 8) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); }
const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
const halfW = (maxX - minX) / 2, halfH = (maxY - minY) / 2;

// 2) frame colour, sampled just inside the outer edge (the frame is 3-4% of the badge width)
const frameDepth = Math.round(halfW * 0.04);
const cream = mode === "circle" ? px(cx, minY + frameDepth) : px(cx, minY + frameDepth);
console.log("badge bounds", { minX, minY, maxX, maxY }, "frame colour", cream);
const isCream = (p) => dist(p, cream) < 28;

// 3) where does the artwork start? scan inward from the outside along many lines; first non-cream run
const inset = 3; // px safety margin inside the artwork edge
if (mode === "circle") {
  const R = Math.max(halfW, halfH), radii = [];
  for (let k = 0; k < 120; k++) {
    const a = (k / 120) * Math.PI * 2, dx = Math.cos(a), dy = Math.sin(a);
    let r = R - 6, run = 0;
    for (; r > R * 0.6; r--) { if (!isCream(px(cx + dx * r, cy + dy * r))) { if (++run >= 6) break; } else run = 0; }
    radii.push(r + 6); // the first non-cream pixel (artwork edge), compensating the 6px run
  }
  const ri = median(radii) - inset;
  console.log(`outer R ${R.toFixed(0)}, artwork R ${ri.toFixed(0)}`);
  const side = Math.round(2 * ri);
  const mask = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}"><circle cx="${side / 2}" cy="${side / 2}" r="${side / 2}" fill="#fff"/></svg>`);
  await sharp(input)
    .extract({ left: Math.round(cx - ri), top: Math.round(cy - ri), width: side, height: side })
    .ensureAlpha()
    .composite([{ input: mask, blend: "dest-in" }])
    .png().toFile(`${base}.png`);
  console.log(`wrote ${base}.png (${side}x${side}, transparent circle)`);
} else {
  // scan along 40 lines per side, from the outer edge inward
  const edges = { left: [], right: [], top: [], bottom: [] };
  for (let k = 0; k < 40; k++) {
    const fy = cy + (k / 39 - 0.5) * halfH * 1.2, fx = cx + (k / 39 - 0.5) * halfW * 1.2;
    const scan = (x0, y0, dx, dy, max) => { let run = 0, i = 8; for (; i < max; i++) { if (!isCream(px(x0 + dx * i, y0 + dy * i))) { if (++run >= 6) break; } else run = 0; } return i - 5; };
    edges.left.push(minX + scan(minX, fy, 1, 0, halfW * 0.3));
    edges.right.push(maxX - scan(maxX, fy, -1, 0, halfW * 0.3));
    edges.top.push(minY + scan(fx, minY, 0, 1, halfH * 0.3));
    edges.bottom.push(maxY - scan(fx, maxY, 0, -1, halfH * 0.3));
  }
  const l = median(edges.left) + inset, r = median(edges.right) - inset, t = median(edges.top) + inset, b = median(edges.bottom) - inset;
  console.log("artwork rect", { l, t, r, b });
  await sharp(input).extract({ left: l, top: t, width: r - l, height: b - t }).png().toFile(`${base}.png`);
  console.log(`wrote ${base}.png (${r - l}x${b - t}, opaque)`);
}
