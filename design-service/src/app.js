/**
 * HTTP routes of the design service.
 *
 * Customer (browser, inside the shop page):
 *   GET  /configurator/            the sticker configurator
 *   GET  /api/config               sizes, packs, prices, rules for the configurator
 *   POST /api/designs              save a design (artwork + options), returns id, token, proof, price
 *   GET  /api/designs/:id/proof.png?token=...
 *
 * Shop (WordPress plugin, server to server, header X-VP-Key):
 *   GET  /api/designs/:id?token=...        design details and the authoritative price
 *   POST /api/designs/:id/order            the order is paid: build the print PDF
 *
 * Team:
 *   GET  /files/:id/:kind?exp&sig          signed download links: artwork | proof | pdf | report
 *   GET  /admin                            list of designs (password)
 */
import express from "express";
import multer from "multer";
import fs from "node:fs";
import path from "node:path";
import { ROOT, priceFor } from "./config.js";
import { openDb } from "./db.js";
import { sniffImageType, makeMaster, loadArtwork, ACCEPTED_TEXT } from "./images.js";
import { renderProof } from "./proof.js";
import { buildPrintPdf } from "./print.js";
import { normaliseOptions } from "../shared/geometry.js";
import { randomId, safeEqual, signedPath, verifySigned, requireApiKey, requireAdmin, rateLimit } from "./security.js";

const EXT = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

export function createApp(cfg, { log = console } = {}) {
  const db = openDb(cfg.dataDir);
  const filesDir = path.join(cfg.dataDir, "files");
  fs.mkdirSync(filesDir, { recursive: true });
  const dirOf = (id) => path.join(filesDir, id);
  const s = cfg.settings;

  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  // The configurator may be shown inside the shop's pages (iframe) and nowhere else.
  const frameAncestors = ["'self'", ...cfg.shopOrigins].join(" ");
  app.use((req, res, next) => {
    res.set("Content-Security-Policy", `frame-ancestors ${frameAncestors}`);
    res.set("X-Content-Type-Options", "nosniff");
    res.set("Referrer-Policy", "strict-origin-when-cross-origin");
    next();
  });

  app.get("/", (req, res) => res.redirect("/configurator/"));
  app.get("/healthz", (req, res) => res.json({ ok: true }));
  app.use("/configurator", express.static(path.join(ROOT, "public"), { maxAge: cfg.devMode ? 0 : "1h" }));
  app.use("/shared", express.static(path.join(ROOT, "shared"), { maxAge: cfg.devMode ? 0 : "1h" }));

  // ---------- configurator data ----------
  app.get("/api/config", (req, res) => {
    res.json({
      sizesInches: s.sizesInches, packs: s.packs, shapes: s.shapes, corners: s.corners,
      whiteBorder: s.whiteBorder, cornerRadius: s.cornerRadius, minDpi: s.minDpi, hardMinDpi: s.hardMinDpi,
      upload: { maxMegabytes: s.upload.maxMegabytes, accepted: ["image/png", "image/jpeg", "image/webp"] },
      currencySymbol: cfg.pricing.currencySymbol, prices: cfg.pricing.prices,
    });
  });

  // ---------- save a design ----------
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: s.upload.maxMegabytes * 1024 * 1024, files: 1, fields: 5 } });
  const uploadLimit = rateLimit({ max: cfg.devMode ? 1000 : 40, windowMs: 60 * 60 * 1000 });
  app.post("/api/designs", uploadLimit, (req, res, next) => {
    upload.single("artwork")(req, res, (err) => {
      if (err && err.code === "LIMIT_FILE_SIZE") return res.status(413).json({ error: `The file is larger than ${s.upload.maxMegabytes} MB.` });
      if (err) return res.status(400).json({ error: "The upload could not be read. Please try again." });
      next();
    });
  }, async (req, res) => {
    try {
      const file = req.file;
      if (!file) return res.status(400).json({ error: "Please choose an image to upload." });
      const mime = sniffImageType(file.buffer);                      // F02: real file type
      if (!mime) return res.status(415).json({ error: `This file type isn't accepted. Please upload a ${ACCEPTED_TEXT} file.` }); // F03
      let opts;
      try { opts = normaliseOptions(JSON.parse(req.body.options || "{}"), s); }
      catch (e) { return res.status(400).json({ error: `Invalid options: ${e.message}` }); }
      const master = await makeMaster(file.buffer, { maxPixels: s.upload.maxPixels });
      const artwork = await loadArtwork(master.png);
      const { png: proofPng, summary } = renderProof(artwork, opts, s);
      if (summary.blocked) return res.status(422).json({ error: `The image resolution is too low for this size (${summary.dpi} DPI). Please choose a smaller size or upload a larger image.`, summary });
      const price = priceFor(cfg.pricing, opts.size, opts.pack);
      if (price == null) return res.status(500).json({ error: "No price is set for this size and quantity. Please contact us." });

      const id = randomId(12), token = randomId(24), dir = dirOf(id);
      fs.mkdirSync(dir, { recursive: true });
      const artFile = `original.${EXT[mime]}`;
      fs.writeFileSync(path.join(dir, artFile), file.buffer);
      fs.writeFileSync(path.join(dir, "master.png"), master.png);
      fs.writeFileSync(path.join(dir, "proof.png"), proofPng);
      db.insert({
        id, token, created_at: new Date().toISOString(), options: opts, summary, price,
        art_name: String(file.originalname || "").slice(0, 200), art_mime: mime, art_file: artFile, master_file: "master.png",
        art_w: master.width, art_h: master.height, proof_file: "proof.png", low_dpi: summary.lowDpi,
      });
      log.info?.(`design ${id} saved: ${opts.shape} ${opts.size} x${opts.pack}, ${summary.dpi} dpi`);
      res.status(201).json({
        id, token, price, currencySymbol: cfg.pricing.currencySymbol, options: opts, summary,
        proofUrl: `${cfg.publicUrl}/api/designs/${id}/proof.png?token=${token}`,
      });
    } catch (e) {
      const msg = e && e.message && /image|pixels/i.test(e.message) ? e.message : "Something went wrong while saving your design. Please try again.";
      log.error?.("save failed", e);
      res.status(400).json({ error: msg });
    }
  });

  app.get("/api/designs/:id/proof.png", (req, res) => {
    const d = db.get(req.params.id);
    if (!d || !safeEqual(req.query.token || "", d.token)) return res.status(404).send("Not found");
    res.set("Cache-Control", "private, max-age=86400");
    res.sendFile(path.join(dirOf(d.id), d.proof_file));
  });

  // ---------- shop (server to server) ----------
  const apiAuth = requireApiKey(cfg.apiKey);
  const links = (d) => Object.fromEntries(["artwork", "proof", "pdf", "report"].map((k) => [k, cfg.publicUrl + signedPath(cfg.signingSecret, d.id, k)]));
  const describe = (d) => ({
    id: d.id, status: d.status, createdAt: d.created_at, options: d.options, summary: d.summary,
    price: d.price, pack: d.options.pack, lowDpi: d.low_dpi, currencySymbol: cfg.pricing.currencySymbol,
    proofUrl: `${cfg.publicUrl}/api/designs/${d.id}/proof.png?token=${d.token}`,
    order: d.wc_order_id ? { id: d.wc_order_id, number: d.wc_order_number, itemId: d.wc_item_id, orderedAt: d.ordered_at } : null,
    pdf: d.pdf_report ? { createdAt: d.pdf_at, printReady: d.pdf_report.printReady, errors: d.pdf_report.errors, warnings: d.pdf_report.warnings } : null,
    links: links(d),
  });

  app.get("/api/designs/:id", apiAuth, (req, res) => {
    const d = db.get(req.params.id);
    if (!d || (req.query.token !== undefined && !safeEqual(req.query.token, d.token))) return res.status(404).json({ error: "Design not found." });
    res.json(describe(d));
  });

  app.post("/api/designs/:id/order", apiAuth, express.json({ limit: "20kb" }), (req, res) => {
    const d = db.get(req.params.id);
    if (!d) return res.status(404).json({ error: "Design not found." });
    if (d.wc_order_id && req.body.orderId && String(req.body.orderId) !== d.wc_order_id) {
      return res.status(409).json({ error: `Design already belongs to order ${d.wc_order_number || d.wc_order_id}.` });
    }
    db.markOrdered(d.id, req.body || {});
    queuePdf(d.id).catch((e) => log.error?.(`pdf for ${d.id} failed`, e));
    res.json(describe(db.get(d.id)));
  });

  // ---------- print PDF (P01-P09), one at a time ----------
  let chain = Promise.resolve();
  const pending = new Map();
  function queuePdf(id, { force = false } = {}) {
    if (pending.has(id)) return pending.get(id);
    const job = chain.then(async () => {
      const d = db.get(id);
      if (!d) throw new Error("design gone");
      if (d.pdf_file && !force && fs.existsSync(path.join(dirOf(id), d.pdf_file))) return d;
      const t = Date.now();
      const artwork = await loadArtwork(fs.readFileSync(path.join(dirOf(id), d.master_file)));
      const { pdf, report } = await buildPrintPdf(artwork, d, s);
      fs.writeFileSync(path.join(dirOf(id), "print.pdf"), pdf);
      fs.writeFileSync(path.join(dirOf(id), "report.json"), JSON.stringify(report, null, 2));
      db.setPdf(id, "print.pdf", report);
      log.info?.(`pdf ${id}: ${report.printReady ? "print-ready" : "NOT print-ready"}, ${report.warnings} warnings, ${Date.now() - t} ms`);
      return db.get(id);
    });
    const done = job.finally(() => pending.delete(id));
    pending.set(id, done);
    chain = done.catch(() => {});
    return done;
  }

  app.get("/files/:id/:kind", async (req, res) => {
    const { id, kind } = req.params;
    if (!verifySigned(cfg.signingSecret, id, kind, req.query.exp, req.query.sig)) return res.status(403).send("This link is invalid or has expired.");
    let d = db.get(id);
    if (!d) return res.status(404).send("Not found");
    const base = `verdeprints-${d.wc_order_number ? "order" + d.wc_order_number + "-" : ""}${d.id}`;
    try {
      if (kind === "artwork") return res.download(path.join(dirOf(id), d.art_file), `${base}-original.${d.art_file.split(".").pop()}`);
      if (kind === "proof") return res.sendFile(path.join(dirOf(id), d.proof_file));
      if (kind === "pdf" || kind === "report") {
        d = await queuePdf(id);
        if (kind === "pdf") return res.download(path.join(dirOf(id), d.pdf_file), `${base}-print.pdf`);
        return res.json(d.pdf_report);
      }
      res.status(404).send("Not found");
    } catch (e) {
      log.error?.("file failed", e);
      res.status(500).send("The file could not be produced. Check the service log.");
    }
  });

  // ---------- admin ----------
  const admin = requireAdmin(cfg.adminPassword);
  app.get("/admin", admin, (req, res) => {
    const status = ["saved", "ordered"].includes(req.query.status) ? req.query.status : "ordered";
    const rows = db.list(status, 300);
    const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const tr = rows.map((d) => {
      const l = links(d), rep = d.pdf_report;
      const pf = rep ? (rep.printReady ? (rep.warnings ? `ready, ${rep.warnings} warning(s)` : "ready") : `<b>not ready</b> (${rep.errors} error(s))`) : "not built yet";
      return `<tr><td>${esc(d.created_at.slice(0, 16).replace("T", " "))}</td><td>${esc(d.wc_order_number || "")}</td><td><code>${esc(d.id)}</code></td>
        <td><img src="${esc(l.proof)}" alt="" height="60"></td>
        <td>${esc(d.summary.shape)} ${esc(d.summary.sizeLabel)}<br>border ${d.summary.borderMm ? esc(d.summary.borderMm) + " mm" : "none"}, pack ${esc(d.options.pack)}</td>
        <td>${esc(d.summary.dpi)} DPI ${d.summary.flags.length ? "<br><b>" + esc(d.summary.flags.join(", ")) + "</b>" : ""}</td>
        <td>${pf}</td>
        <td><a href="${esc(l.pdf)}">print PDF</a> · <a href="${esc(l.artwork)}">original</a> · <a href="${esc(l.report)}">preflight</a>
          <form method="post" action="/admin/designs/${esc(d.id)}/regenerate" style="display:inline"><button>rebuild PDF</button></form></td></tr>`;
    }).join("");
    res.set("Content-Security-Policy", "frame-ancestors 'none'");
    res.send(`<!doctype html><meta charset="utf-8"><title>verdeprints designs</title>
      <style>body{font:14px system-ui,sans-serif;margin:24px}table{border-collapse:collapse}td,th{border-bottom:1px solid #ddd;padding:6px 10px;text-align:left;vertical-align:top}</style>
      <h1>verdeprints designs</h1><p><a href="?status=ordered">Ordered</a> · <a href="?status=saved">Saved, not ordered</a></p>
      <table><tr><th>Created (UTC)</th><th>Order</th><th>Design</th><th>Proof</th><th>Sticker</th><th>Quality</th><th>Print PDF</th><th>Files</th></tr>${tr || '<tr><td colspan="8">Nothing here yet.</td></tr>'}</table>`);
  });
  app.post("/admin/designs/:id/regenerate", admin, async (req, res) => {
    if (!db.get(req.params.id)) return res.status(404).send("Not found");
    try { await queuePdf(req.params.id, { force: true }); } catch (e) { log.error?.(e); }
    res.redirect(303, "/admin?status=ordered");
  });

  // ---------- housekeeping: delete designs that were never ordered ----------
  function cleanup() {
    const before = new Date(Date.now() - cfg.retentionDays * 86400000).toISOString();
    for (const d of db.stale(before)) {
      fs.rmSync(dirOf(d.id), { recursive: true, force: true });
      db.remove(d.id);
    }
  }
  const timer = setInterval(cleanup, 6 * 3600 * 1000);
  timer.unref();

  app.locals.db = db;
  app.locals.queuePdf = queuePdf;
  app.locals.cleanup = cleanup;
  app.locals.close = () => { clearInterval(timer); db.close(); };
  return app;
}
