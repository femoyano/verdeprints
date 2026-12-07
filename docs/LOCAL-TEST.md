# Testing everything on your own computer (Linux)

This starts, on your computer only, a small test shop (WordPress + WooCommerce + the plugin) and the design service, already connected. Nothing goes online and no real payments are possible.

## 1. Install Docker (once)

Docker runs the shop and the service in self-contained boxes, so you don't have to install WordPress, a database or Node.js yourself.

On Arch-based systems (CachyOS, EndeavourOS, Manjaro, Arch), open a terminal and run:

```bash
sudo pacman -S docker docker-compose docker-buildx
sudo systemctl enable --now docker
sudo usermod -aG docker $USER
```

On Ubuntu, Debian or Linux Mint instead:

```bash
sudo apt update
sudo apt install docker.io docker-compose-v2
sudo usermod -aG docker $USER
```

Ubuntu/Debian start Docker automatically. Then **log out and log back in** (so the `usermod` line takes effect). Check it works:

```bash
docker run --rm hello-world
```

You should see "Hello from Docker!". On other distributions, follow <https://docs.docker.com/engine/install/> and make sure `docker compose version` works.

## 2. Get the code

If you already have the repository in `~/Work/verdeprints/code`:

```bash
cd ~/Work/verdeprints/code
git fetch
git checkout ordering-mvp
git pull
```

## 3. Start the test shop

```bash
cd ~/Work/verdeprints/code/local-test
docker compose up
```

The first start downloads WordPress, WooCommerce and the service's components, so it takes a few minutes. Leave this terminal open. When you see a box like this, it's ready:

```
==============================================================
 Local test shop is ready.
 Configurator in the shop:  http://localhost:8080/?page_id=...
 ...
==============================================================
```

## 4. Try it

Open these in your browser:

| What | Address | Login |
|---|---|---|
| The configurator inside the shop | the "Configurator in the shop" address from the box | none |
| Shop admin (orders, plugin settings) | <http://localhost:8080/wp-admin> | `admin` / `admin` |
| Design service alone | <http://localhost:3000> | none |
| Team list of designs | <http://localhost:3000/admin> | any user name, password `admin` |

Things to try:

1. On the "Design your stickers" page of the shop (not on localhost:3000, which is the service alone and has no cart), upload your own image (the sample can't be ordered), choose options, click **Review proof**, tick the box and **Add to cart**.
2. In the cart you should see the proof picture, the options and the price. Go to checkout and pay with **Test payment (cash on delivery)**. Any name and address will do.
3. In the shop admin, **WooCommerce → Orders**, open the order. Under the sticker line: **Print PDF**, **Original artwork**, **Preflight report**.
4. Try a small image at a big size to see the print-quality warning, and a photo with a busy background as die-cut.
5. To change prices or settings, edit `design-service/config/pricing.json` or `settings.json`, then in the terminal press Ctrl+C and run `docker compose up` again.

## 5. Stop, restart, reset

* Stop: press **Ctrl+C** in the terminal (or run `docker compose down` in the `local-test` folder).
* Start again later: `docker compose up`. Your test orders are kept.
* Start completely fresh (deletes the test shop and its orders): `docker compose down -v`, then `docker compose up`.

## If something goes wrong

* **"port is already allocated"**: something else on your computer uses port 8080 or 3000. Stop that program, or change `"8080:80"` / `"3000:3000"` in `docker-compose.yml`.
* **"permission denied … docker.sock"**: you didn't log out and in after step 1.
* **The product page has no configurator**: wait until the "ready" box appears, then reload. Check **WooCommerce → Sticker Designer** shows "The design service is reachable".
* Anything else: copy the last 30 or so lines from the terminal and send them to me.

## Notes

* The test shop uses plain-text passwords (`admin`) and test keys. That's fine on your own computer, never on a real site.
* New WooCommerce installs use the "block" cart and checkout. The plugin's extra quality-warning box before payment shows only on the classic checkout; with the block checkout the warning appears on the sticker line itself ("Print quality: may be at risk"). Check which checkout verdeprints.com uses when you test on the real site.
