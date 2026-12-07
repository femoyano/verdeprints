import { test } from "node:test";
import assert from "node:assert/strict";
import { findCut } from "../shared/imageops.js";

/** RGBA test image: white background, then paint(x, y) returns [r,g,b] or null for background. */
function image(w, h, paint) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = paint(x, y) || [255, 255, 255], i = (y * w + x) * 4;
    data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255;
  }
  return { width: w, height: h, data };
}

test("die-cut: a design on a plain background", () => {
  const r = findCut(image(200, 200, (x, y) => ((x - 100) ** 2 + (y - 100) ** 2 < 60 ** 2 ? [20, 120, 40] : null)));
  assert.ok(r);
  assert.equal(r.how, "background");
  assert.ok(Math.abs(r.box.w - 0.6) < 0.05);
});

test("die-cut: a design that runs off the bottom and right edges", () => {
  // a figure filling the lower right part of the picture, cut off by the edge
  const r = findCut(image(300, 200, (x, y) => (x > 110 && y > 40 ? [0, 0, 0] : null)));
  assert.ok(r, "should still find the outline");
  assert.ok(r.box.x > 0.33 && r.box.x < 0.4);
  assert.ok(r.box.y + r.box.h > 0.99);
});

test("die-cut: a busy background gives no outline", () => {
  const r = findCut(image(200, 200, (x, y) => [(x * 37 + y * 11) % 256, (x * 7 + y * 53) % 256, (x * y) % 256]));
  assert.equal(r, null);
});
