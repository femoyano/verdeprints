# verdeprints code

| Folder | What it is |
|---|---|
| `design-service/` | The sticker configurator customers use, plus the service that stores designs and makes the print-ready PDFs. Node.js. [README](design-service/README.md) |
| `wordpress-plugin/` | WordPress plugin that puts the configurator on the verdeprints.com product page and connects it to the WooCommerce cart and orders. [README](wordpress-plugin/README.md) |
| `sticker-mockups/` | The original mockup prototype (command-line renders, Gemini comparison). Kept for reference; the live mockups now run inside the configurator. |
| `docs/` | [How it works](docs/HOW-IT-WORKS.md), [testing on your computer](docs/LOCAL-TEST.md) and [step-by-step deployment](docs/DEPLOY.md). |
| `local-test/` | One-command test shop (WordPress + WooCommerce + plugin + design service) with Docker. |
| `render.yaml` | One-click setup of the design service on Render. |

Requirements and the corrections to the production brief: see the "Sticker ordering: reviewed requirements and MVP scope" document.
