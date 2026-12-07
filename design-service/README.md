# verdeprints design service

Serves the sticker configurator, stores designs, prices them, makes the customer proof and, once an order is paid, the print-ready PDF with a preflight report. Built to sit behind the verdeprints.com WooCommerce shop (see `../wordpress-plugin`).

* How it works and all settings: [`../docs/HOW-IT-WORKS.md`](../docs/HOW-IT-WORKS.md)
* Putting it online: [`../docs/DEPLOY.md`](../docs/DEPLOY.md)

## Run locally

```bash
npm install
npm start          # http://localhost:3000  (configurator at /configurator/, team list at /admin, password "admin" in dev)
npm test           # unit + API tests
```

Copy `.env.example` to `.env` to change settings. In development, default keys are used; with `NODE_ENV=production` the service refuses to start without real `API_KEY`, `SIGNING_SECRET` and `ADMIN_PASSWORD`.

## Code map

| Path | What |
|---|---|
| `shared/geometry.js` | sizes, white border, corner radius, artwork placement, effective DPI (used by browser **and** server) |
| `shared/imageops.js` | die-cut outline detection, distance transform, hole filling |
| `shared/contour.js` | cut-line paths: rectangles, ellipses, traced outlines; SVG/canvas output |
| `shared/render.js` | draws the sticker (artwork, border, bleed) and returns its cut path |
| `public/` | the configurator page (mockups, proof dialog, iframe messaging) and scene photos |
| `src/app.js` | HTTP routes (list at the top of the file) |
| `src/print.js` | two-page print PDF and preflight |
| `src/proof.js` | proof image and design summary |
| `src/images.js` | upload type check, orientation/sRGB normalisation |
| `src/db.js` | SQLite storage |
| `config/settings.json`, `config/pricing.json` | production rules and prices (prices are placeholders) |

Flowchart IDs from the production brief (F01…, P01…) are noted in comments where each rule is implemented.

## API (for the WordPress plugin)

All shop calls send the header `X-VP-Key: <API_KEY>`.

| Call | Purpose |
|---|---|
| `GET /api/designs/:id?token=…` | design, options, summary and the authoritative pack price |
| `POST /api/designs/:id/order` `{orderId, orderNumber, itemId}` | order is paid: starts the print PDF; returns signed links `pdf`, `artwork`, `proof`, `report` |

Customer calls (no key): `GET /api/config`, `POST /api/designs` (multipart: `artwork`, `options` JSON), `GET /api/designs/:id/proof.png?token=…`.
