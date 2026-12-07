# How sticker ordering works

## The pieces

```
 Customer's browser                     verdeprints.com (WordPress + WooCommerce)        Design service (Node.js)
 ─────────────────                      ──────────────────────────────────────────       ────────────────────────
 BioStickers product page  ───────────▶ plugin shows the configurator in an iframe ────▶ /configurator/
   upload, shape, size, border,                                                          live preview, cut line,
   zoom/move, quantity, mockups                                                          DPI, mockups (in browser)
   "Review proof"  ─────────────────────────────────────────────────────────────────────▶ POST /api/designs
                                                                                          stores artwork, makes proof,
                                                                                          computes price
   "Add to cart"   ───────────────────▶ plugin asks the service for the design + price ─▶ GET /api/designs/:id (API key)
                                        adds it to the WooCommerce cart
   Checkout + payment (WooCommerce, unchanged)
                                        order paid → plugin tells the service ──────────▶ POST /api/designs/:id/order
                                                                                          builds the print PDF + preflight
 Team: WooCommerce order screen         shows proof + links: Print PDF, original, report ◀ signed download links
```

* Prices live in `design-service/config/pricing.json`. The browser never sets the price: the plugin always fetches it from the service.
* WooCommerce keeps doing payment, taxes, shipping, customer accounts and order emails.

## What the customer sees (brief IDs in brackets)

1. **Upload** a PNG, JPG or WebP, up to 25 MB [F01]. The real file type is checked on the server [F02]; anything else gets a clear message [F03].
2. **Shape**: round/oval, square/rectangle (sharp or rounded corners), die-cut [F04, F04A].
3. **Size**: the nine sizes from the current shop. The size is the finished sticker, white border included [F06]. A die-cut keeps the design's proportions; each size button shows what it really gets.
4. **White border** yes/no [F18]. Thickness = 3 % of (width + height), at least 3 mm, at most 6 mm.
5. **Position**: zoom and move for square/round [F11, F12]. The preview shows the dashed cut line.
6. **Print quality** is recalculated live [F07, F08, F13]. Below 300 DPI a warning appears, but ordering stays possible [F10, F14].
7. **Quantity** (packs of 100 to 2500) and price.
8. **Proof**: the server-made proof with cut line, size, border, quantity, price; the low-DPI warning is repeated [F14A]. The customer ticks "print it like this" and adds it to the cart. They stay on the page and choose "Design more stickers" (image and options are kept) or "Go to cart".
9. The warning is shown again in the cart and right before payment [F14A], and in the order emails if it still applied [F14B, F23].

Die-cut needs a clear outline: a transparent PNG, or a plain single-colour background that can be removed. If neither works, the page says so and asks for square/round instead (the brief left this open [F05B]).

## The print file (made after payment)

* **Page 1**: artwork at 100 % scale, including white border and 2 mm bleed on every side [P05].
* **Page 2**: the cut line only, as a vector path in 100 % magenta, 0.25 pt [P06].
* Both pages are the same size: sticker + bleed [P04]. TrimBox = sticker, BleedBox = page.
* Raster resolution follows the artwork (between 300 and 600 ppi).
* **Preflight report** [P09]: page count, matching sizes, physical scale, cut line closed and inside the sticker, one outline (not several pieces), effective DPI, border and corner values, plus a reminder of what to confirm with the print partner.

## Settings you may want to change

All in `design-service/config/settings.json` (restart the service after a change):

| Setting | Meaning | Now |
|---|---|---|
| `sizesInches` | sizes offered | the shop's nine sizes |
| `packs` | pack quantities | 100, 200, 400, 800, 1200, 2500 |
| `whiteBorder` | border = percent of (W + H), with min/max (mm) | 3 %, 3–6 mm |
| `cornerRadius` | rounded-corner radius, same rule | 3 %, 2.5–10 mm |
| `minDpi` | below this, the quality warning shows | 300 |
| `hardMinDpi` | below this, ordering is blocked (`null` = never) | null |
| `upload.maxMegabytes` | largest upload | 25 |
| `print.bleedMm` | bleed around the cut line | 2 |
| `print.minPpi` / `maxPpi` | resolution range of page 1 | 300 / 600 |
| `print.cutLineColorCmyk`, `cutLineWidthPt` | cut line look | magenta, 0.25 pt |

Prices: `design-service/config/pricing.json`, one row per size, one price per pack. **The current prices are placeholders.**

## Not in this first version

Sticker sheets (kiss-cut), custom sizes, vector PDF/SVG uploads, beveled corners, a team screen to fine-tune the cut line, customer re-approval when the team changes something, compostability text on the print file. See the requirements document for the reasons and the order of the next steps.

## Still to confirm with the print partner

Cut-line colour/name (many use a spot colour named "CutContour"), bleed size, whether the film is clear (then the white border needs a white-ink layer), colour profile, and whether they want the cut line on a separate page (now) or on the same page.
