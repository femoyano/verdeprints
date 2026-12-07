/**
 * SQLite storage (one file in DATA_DIR). One row per saved design; a design
 * becomes "ordered" when WooCommerce reports the order as paid.
 */
import Database from "better-sqlite3";
import path from "node:path";
import fs from "node:fs";

export function openDb(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new Database(path.join(dataDir, "designs.sqlite"));
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS designs (
      id TEXT PRIMARY KEY,
      token TEXT NOT NULL,
      created_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'saved',          -- saved | ordered
      options TEXT NOT NULL,                         -- JSON: shape, size, rotate, border, corners, pack, zoom, tx, ty
      summary TEXT NOT NULL,                         -- JSON: finished size, border, dpi, flags (computed by the server)
      price REAL,
      art_name TEXT,
      art_mime TEXT,
      art_file TEXT NOT NULL,                        -- original upload, as received
      master_file TEXT NOT NULL,                     -- orientation-corrected sRGB PNG used for printing
      art_w INTEGER NOT NULL,
      art_h INTEGER NOT NULL,
      proof_file TEXT NOT NULL,
      low_dpi INTEGER NOT NULL DEFAULT 0,
      wc_order_id TEXT,
      wc_order_number TEXT,
      wc_item_id TEXT,
      ordered_at TEXT,
      pdf_file TEXT,
      pdf_report TEXT,                               -- JSON preflight report
      pdf_at TEXT
    );
    CREATE INDEX IF NOT EXISTS designs_status ON designs(status, created_at);
  `);
  const q = {
    insert: db.prepare(`INSERT INTO designs (id, token, created_at, options, summary, price, art_name, art_mime, art_file, master_file, art_w, art_h, proof_file, low_dpi)
      VALUES (@id, @token, @created_at, @options, @summary, @price, @art_name, @art_mime, @art_file, @master_file, @art_w, @art_h, @proof_file, @low_dpi)`),
    get: db.prepare("SELECT * FROM designs WHERE id = ?"),
    markOrdered: db.prepare(`UPDATE designs SET status = 'ordered', wc_order_id = @orderId, wc_order_number = @orderNumber, wc_item_id = @itemId,
      ordered_at = COALESCE(ordered_at, @now) WHERE id = @id`),
    setPdf: db.prepare("UPDATE designs SET pdf_file = @file, pdf_report = @report, pdf_at = @now WHERE id = @id"),
    list: db.prepare("SELECT * FROM designs WHERE (@status IS NULL OR status = @status) ORDER BY created_at DESC LIMIT @limit"),
    stale: db.prepare("SELECT * FROM designs WHERE status = 'saved' AND created_at < ?"),
    remove: db.prepare("DELETE FROM designs WHERE id = ?"),
  };
  const parse = (row) => row && { ...row, options: JSON.parse(row.options), summary: JSON.parse(row.summary), pdf_report: row.pdf_report ? JSON.parse(row.pdf_report) : null, low_dpi: !!row.low_dpi };
  return {
    raw: db,
    insert: (r) => q.insert.run({ ...r, options: JSON.stringify(r.options), summary: JSON.stringify(r.summary), low_dpi: r.low_dpi ? 1 : 0 }),
    get: (id) => parse(q.get.get(id)),
    markOrdered: (id, o) => q.markOrdered.run({ id, orderId: String(o.orderId ?? ""), orderNumber: String(o.orderNumber ?? ""), itemId: String(o.itemId ?? ""), now: new Date().toISOString() }),
    setPdf: (id, file, report) => q.setPdf.run({ id, file, report: JSON.stringify(report), now: new Date().toISOString() }),
    list: (status = null, limit = 200) => q.list.all({ status, limit }).map(parse),
    stale: (beforeIso) => q.stale.all(beforeIso).map(parse),
    remove: (id) => q.remove.run(id),
    close: () => db.close(),
  };
}
