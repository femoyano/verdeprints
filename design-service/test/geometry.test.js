import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { scaledLength, layout, normaliseOptions, boxMm, dpiStatus } from "../shared/geometry.js";
import { marchingSquares, polygonArea, cutContours } from "../shared/contour.js";
import { edt } from "../shared/imageops.js";

const settings = JSON.parse(fs.readFileSync(new URL("../config/settings.json", import.meta.url)));

test("white border: 3% of W+H, between 3 and 6 mm (F18, correction 2.7)", () => {
  const rule = settings.whiteBorder;
  assert.equal(scaledLength(25.4, 25.4, rule), 3);                       // 1x1 in -> min 3 mm
  assert.ok(Math.abs(scaledLength(76.2, 76.2, rule) - 4.572) < 1e-9);   // 3x3 in
  assert.equal(scaledLength(203.2, 127, rule), 6);                       // 8x5 in -> capped
});

test("size includes the border: rectangle keeps the chosen size", () => {
  const o = normaliseOptions({ shape: "rect", size: "3x2", border: true, corners: "rounded", pack: 100 }, settings);
  const l = layout(o, { w: 3000, h: 2000, cut: null }, settings);
  assert.ok(Math.abs(l.wMm - 76.2) < 1e-9 && Math.abs(l.hMm - 50.8) < 1e-9);
  assert.ok(Math.abs(l.inner.w - (76.2 - 2 * l.borderMm)) < 1e-9);
  assert.ok(l.cornerMm >= 2.5 && Math.abs(l.innerCornerMm - Math.max(0, l.cornerMm - l.borderMm)) < 1e-9);
});

test("rotate swaps width and height", () => {
  const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-9);
  assert.ok(near(boxMm("4x3", true), [76.2, 101.6]));
  assert.ok(near(boxMm("4x4", true), [101.6, 101.6]));
});

test("effective DPI: pixels over printed inches, zoom lowers it (F07, F12)", () => {
  const base = { shape: "rect", size: "2x2", border: false, pack: 100 };
  const l1 = layout(normaliseOptions(base, settings), { w: 600, h: 600, cut: null }, settings);
  assert.ok(Math.abs(l1.dpi - 300) < 1e-6);
  const l2 = layout(normaliseOptions({ ...base, zoom: 2 }, settings), { w: 600, h: 600, cut: null }, settings);
  assert.ok(Math.abs(l2.dpi - 150) < 1e-6);
  assert.equal(dpiStatus(l2.dpi, settings).low, true);
});

test("die-cut keeps proportions inside the chosen box, border included", () => {
  const o = normaliseOptions({ shape: "diecut", size: "4x4", border: true, pack: 100 }, settings);
  const l = layout(o, { w: 2000, h: 1000, cut: { x: 0, y: 0, w: 1, h: 1 } }, settings);
  assert.ok(Math.abs(l.wMm - 101.6) < 1e-9);
  assert.ok(Math.abs((l.wMm - 2 * l.borderMm) / (l.hMm - 2 * l.borderMm) - 2) < 1e-9);
});

test("die-cut without an outline falls back to a rectangle", () => {
  const o = normaliseOptions({ shape: "diecut", size: "2x2", pack: 100 }, settings);
  const l = layout(o, { w: 500, h: 500, cut: null }, settings);
  assert.equal(l.shape, "rect"); assert.equal(l.fallback, true);
});

test("bad options are rejected", () => {
  assert.throws(() => normaliseOptions({ shape: "star", size: "2x2", pack: 100 }, settings));
  assert.throws(() => normaliseOptions({ shape: "rect", size: "9x9", pack: 100 }, settings));
  assert.throws(() => normaliseOptions({ shape: "rect", size: "2x2", pack: 7 }, settings));
});

test("distance transform is exact", () => {
  const w = 51, h = 51, src = new Uint8Array(w * h); src[25 * w + 25] = 1;
  const d = edt(src, w, h);
  assert.ok(Math.abs(d[25 * w + 25 + 20] - 20) < 1e-6);
  assert.ok(Math.abs(d[(25 + 12) * w + 25 + 16] - 20) < 1e-6);
});

test("marching squares traces a closed circle with the right area", () => {
  const w = 200, h = 200, r = 60, f = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) f[y * w + x] = r - Math.hypot(x + 0.5 - 100, y + 0.5 - 100);
  const polys = marchingSquares(f, w, h, 0);
  assert.equal(polys.length, 1);
  assert.ok(Math.abs(Math.abs(polygonArea(polys[0])) - Math.PI * r * r) / (Math.PI * r * r) < 0.005);
  const { polys: mm, pieces } = cutContours(f, w, h, { pxPerMm: 10 });
  assert.equal(pieces, 1);
  assert.ok(Math.abs(Math.abs(polygonArea(mm[0])) - Math.PI * 36) < 0.5);
});
