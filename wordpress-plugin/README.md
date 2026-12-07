# verdeprints Sticker Designer (WordPress plugin)

Connects the configurator from the design service to WooCommerce:

* shows the configurator on chosen product pages (or anywhere with `[verdeprints_designer]`),
* adds each confirmed design to the cart as one line, at the pack price fetched from the design service (never from the browser),
* shows the proof image and options in cart, checkout, order and emails,
* repeats the low-resolution warning in the cart, before payment and in the customer's emails,
* when the order is paid, tells the design service to build the print PDF and puts **Print PDF / Original artwork / Preflight report** buttons on the order screen (retries hourly if the service can't be reached).

Requires WordPress 6+, WooCommerce 8+, PHP 7.4+. Compatible with WooCommerce's new order storage (HPOS).

Install and configure: see [`../docs/DEPLOY.md`](../docs/DEPLOY.md), steps 9–15.

To make the installable zip: zip the `verdeprints-designer` folder itself (the zip must contain the folder).

`tests/harness.php` runs the cart and order flow against a running design service with WordPress functions stubbed out:

```bash
php tests/harness.php http://localhost:3000 dev-api-key-change-me <design-id> <token>
```

It checks the plugin's logic and the API contract, not the real WordPress/WooCommerce screens; test those on a staging shop.
