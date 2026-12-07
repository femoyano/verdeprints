# Putting sticker ordering online, step by step

Written for someone without web-development experience. Each step says where to click. Budget about two hours, plus waiting time for the domain. If a developer does this, the same steps apply and they can skip the explanations.

You need: access to the GitHub repository `femoyano/verdeprints`, an administrator login for the verdeprints.com WordPress, and access to wherever the verdeprints.com domain is managed (for one DNS record).

---

## 1. Put the design service online (Render)

The design service is a small program that has to run all the time. Render runs it for you. With the settings in `render.yaml` (1 CPU / 2 GB memory, needed to build print files for large stickers, plus a 5 GB disk) Render's price list on 7 December 2026 gives about 26 USD a month: 25 USD for the instance and 0.25 USD per GB of disk. Check <https://render.com/pricing> for current prices.

1. Go to <https://render.com>, sign up, and choose **Sign in with GitHub**. Allow Render to see the `verdeprints` repository.
2. In the Render dashboard click **New +** → **Blueprint**. Pick `femoyano/verdeprints`. Pick the branch the code is on (`main` once it's merged). Render reads `render.yaml` and shows one service, **verdeprints-design**, with a disk. Click **Apply**.
3. Render asks for **PUBLIC_URL**. For now enter the address Render shows for the service (like `https://verdeprints-design.onrender.com`). You'll change it in step 6.
4. Wait until the service shows **Live** (a few minutes). Open `https://<your-service>.onrender.com/configurator/`. You should see the configurator with the sample sticker on the three mockups.
5. Open the service's **Environment** tab. Render made three secrets: **API_KEY**, **SIGNING_SECRET** and **ADMIN_PASSWORD**. Keep this tab open; you need API_KEY in step 9.

**Own address (recommended):** customers will see this address inside the product page.

6. In Render, service → **Settings** → **Custom Domains** → add `design.verdeprints.com`. Render shows a **CNAME** record.
7. Where the domain is managed (the company you pay for verdeprints.com, or your hosting panel), add that CNAME record: name `design`, value as Render says. It can take from minutes to a few hours.
8. When Render shows the domain as verified, change **PUBLIC_URL** to `https://design.verdeprints.com` in the Environment tab and save (Render restarts the service).

## 2. Prepare WooCommerce

9. Log in to WordPress. Check **WooCommerce** is in the left menu (it should be: the shop uses it).
10. **Products → Add New**. Name: `Custom BioStickers`. Product data: **Simple product**, regular price `0` (the real price comes from the configurator), not virtual (it ships). Set the tax class and shipping class like your other stickers. Under **Catalog visibility** (right side, "Publish" box) choose **Hidden**. Publish.
11. Note the product's **ID**: hover over it in the product list, the ID shows under the name. Do the same for the existing **BioStickers** product.

## 3. Install the plugin

12. Get `verdeprints-designer.zip` (attached in the project, or zip the folder `wordpress-plugin/verdeprints-designer`).
13. WordPress → **Plugins → Add New Plugin → Upload Plugin** → choose the zip → **Install Now** → **Activate**.
14. **WooCommerce → Sticker Designer** and fill in:
    * **Design service address**: `https://design.verdeprints.com` (or the onrender.com address).
    * **API key**: the API_KEY value from Render.
    * **Cart product ID**: the ID of "Custom BioStickers" (step 11).
    * **Show the configurator on product IDs**: the ID of the BioStickers product.
    * Save. A green message says the service is reachable.
15. In Render's Environment tab, check that **SHOP_ORIGINS** lists the exact shop address, e.g. `https://verdeprints.com,https://www.verdeprints.com`. Otherwise browsers refuse to show the configurator inside the shop.

**If the BioStickers page doesn't show the configurator:** the page is probably built with an Elementor template that doesn't use WooCommerce's usual layout. Edit the page with Elementor, remove the old options/upload form and the Add to cart widget, and add a **Shortcode** widget containing `[verdeprints_designer]`.

## 4. Test before customers see it

Do this with WooCommerce's payment provider in **test mode** (for example Stripe test mode, or "Cash on delivery" temporarily enabled for administrators only). Ideally on a staging copy of the site; most hosts offer one-click staging.

- [ ] Upload a transparent PNG, choose Die-cut. The dashed cut line hugs the design.
- [ ] Upload a photo (JPG). Die-cut says it can't find an outline; Square and Round work.
- [ ] Zoom a small image until the quality warning appears; it says you can still order.
- [ ] Review proof → tick the box → Add to cart. The cart shows the proof image, the options, and the right price.
- [ ] With a low-DPI design in the cart, the warning appears in the cart and before payment.
- [ ] Pay (test mode). The order screen shows the proof and **Print PDF / Original artwork / Preflight report** buttons.
- [ ] Open the Print PDF: page 1 artwork, page 2 the cut line, same size. Show it to the print partner.
- [ ] The customer email repeats the quality warning for a low-DPI order.
- [ ] `https://design.verdeprints.com/admin` asks for a password (ADMIN_PASSWORD, any user name) and lists the order.

## 5. Go live

16. Put the real prices in `design-service/config/pricing.json` (or ask a developer / Claude to do it). Render redeploys automatically when the change is pushed to the branch it follows.
17. Switch the payment provider back to live mode.
18. Tell the print partner what the PDF looks like and adjust the settings they ask for (see `docs/HOW-IT-WORKS.md`, "Settings you may want to change").

## Daily use

* New orders appear in WooCommerce as usual. In each order, the sticker line has **Print PDF**, **Original artwork** and **Preflight report**.
* If an order says "Not sent to the design service yet" after payment, click **Send now**. The plugin also retries every hour.
* `https://design.verdeprints.com/admin` lists all ordered designs, with a **rebuild PDF** button after you change a print setting.
* Designs that were never ordered are deleted after 30 days. Ordered designs are kept.
* Backups: Render takes daily snapshots of the disk (service → Disks). WooCommerce orders are backed up with your WordPress backups.

## Running it on your own computer (optional, for trying changes)

1. Install Node.js 22 from <https://nodejs.org>.
2. In a terminal: `cd verdeprints/design-service`, then `npm install`, then `npm start`.
3. Open <http://localhost:3000>. `npm test` runs the automatic checks.
