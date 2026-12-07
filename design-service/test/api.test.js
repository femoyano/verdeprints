import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/app.js";
import { sniffImageType } from "../src/images.js";

let server, base, app, cfg;
const KEY = "test-key-0123456789";
before(async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "vp-test-"));
  cfg = loadConfig({ DATA_DIR: dataDir, API_KEY: KEY, SIGNING_SECRET: "sign-0123456789abcdef", ADMIN_PASSWORD: "admin-0123456789", PUBLIC_URL: "http://127.0.0.1:0" });
  app = createApp(cfg, { log: { info() {}, error() {} } });
  await new Promise((r) => { server = app.listen(0, "127.0.0.1", r); });
  base = `http://127.0.0.1:${server.address().port}`;
  cfg.publicUrl = base;
});
after(() => { server.close(); app.locals.close(); });

const sample = fs.readFileSync(new URL("../public/samples/explore-more.jpg", import.meta.url));
async function save(options, file = sample, name = "art.jpg") {
  const fd = new FormData();
  fd.append("options", JSON.stringify(options));
  fd.append("artwork", new Blob([file]), name);
  const res = await fetch(`${base}/api/designs`, { method: "POST", body: fd });
  return { res, body: await res.json() };
}

test("file type is read from the content (F02)", () => {
  assert.equal(sniffImageType(sample), "image/jpeg");
  assert.equal(sniffImageType(Buffer.from("%PDF-1.7 not an image at all")), null);
});

test("rejects files that aren't PNG, JPG or WebP (F03)", async () => {
  const { res, body } = await save({ shape: "rect", size: "2x2", pack: 100 }, Buffer.from("%PDF-1.4 fake pdf content here"), "art.png");
  assert.equal(res.status, 415);
  assert.match(body.error, /PNG, JPG or WebP/);
});

test("saves a die-cut design, prices it, and builds a print-ready PDF after the order", async () => {
  const { res, body } = await save({ shape: "diecut", size: "3x3", border: true, pack: 200 });
  assert.equal(res.status, 201, JSON.stringify(body));
  assert.equal(body.summary.shape, "diecut");
  assert.equal(body.price, cfg.pricing.prices["3x3"]["200"]);
  const proof = await fetch(body.proofUrl);
  assert.equal(proof.status, 200);
  assert.equal((await fetch(body.proofUrl.replace(/token=\w+/, "token=wrong"))).status, 404);

  // the shop needs the API key
  assert.equal((await fetch(`${base}/api/designs/${body.id}`)).status, 401);
  const info = await (await fetch(`${base}/api/designs/${body.id}?token=${body.token}`, { headers: { "x-vp-key": KEY } })).json();
  assert.equal(info.price, body.price);
  assert.equal(info.status, "saved");

  const ord = await fetch(`${base}/api/designs/${body.id}/order`, { method: "POST", headers: { "x-vp-key": KEY, "content-type": "application/json" }, body: JSON.stringify({ orderId: 55, orderNumber: "55", itemId: 7 }) });
  const od = await ord.json();
  assert.equal(od.status, "ordered");
  const pdfRes = await fetch(od.links.pdf);
  assert.equal(pdfRes.status, 200);
  const doc = await PDFDocument.load(await pdfRes.arrayBuffer());
  assert.equal(doc.getPageCount(), 2);
  const [a, b] = doc.getPages().map((p) => p.getSize());
  assert.deepEqual(a, b);
  const report = await (await fetch(od.links.report)).json();
  assert.equal(report.printReady, true, JSON.stringify(report.checks));
  assert.ok(Math.abs(a.width / (72 / 25.4) - (report.sticker.wMm + 4)) < 0.01);
  // a tampered link is refused
  assert.equal((await fetch(od.links.pdf.replace(/sig=\w/, "sig=0"))).status, 403);
});

test("low resolution is warned, not blocked (correction 2.2)", async () => {
  const small = await sharp(sample).resize(200, 200).png().toBuffer();
  const { res, body } = await save({ shape: "rect", size: "5x5", pack: 100 }, small, "small.png");
  assert.equal(res.status, 201);
  assert.equal(body.summary.lowDpi, true);
  assert.ok(body.summary.flags.includes("low-dpi"));
});

test("admin page needs the password", async () => {
  assert.equal((await fetch(`${base}/admin`)).status, 401);
  const ok = await fetch(`${base}/admin`, { headers: { authorization: "Basic " + Buffer.from("x:admin-0123456789").toString("base64") } });
  assert.equal(ok.status, 200);
});
