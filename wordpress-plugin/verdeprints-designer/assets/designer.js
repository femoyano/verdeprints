/**
 * verdeprints Sticker Designer: connects the configurator (iframe) with the WooCommerce cart.
 * Messages from the iframe:
 *   { type: "vp:height", height }               resize the iframe to fit its content
 *   { type: "vp:add-to-cart", designId, token } add the confirmed design to the cart
 *   { type: "vp:go-to-cart" }                   open the cart page
 * Messages to the iframe:
 *   { type: "vp:cart-added", count }            the design is in the cart (the shopper stays on the page)
 *   { type: "vp:cart-error", message }
 */
(function () {
  "use strict";
  var cfg = window.vpdConfig;
  if (!cfg) return;
  /** Updates the cart icon/count in the theme header without reloading the page. */
  function refreshMiniCart() {
    try {
      if (window.jQuery) window.jQuery(document.body).trigger("wc_fragment_refresh"); // classic themes
      document.body.dispatchEvent(new CustomEvent("wc-blocks_added_to_cart", { bubbles: true })); // block themes
    } catch (err) { /* the count updates on the next page load */ }
  }
  function frames() { return Array.prototype.slice.call(document.querySelectorAll("iframe.vpd-frame")); }
  window.addEventListener("message", function (e) {
    if (e.origin !== cfg.serviceOrigin || !e.data || typeof e.data !== "object") return;
    var frame = frames().filter(function (f) { return f.contentWindow === e.source; })[0];
    if (!frame) return;
    if (e.data.type === "vp:height" && e.data.height > 0) {
      frame.style.height = Math.ceil(e.data.height) + 20 + "px";
    } else if (e.data.type === "vp:go-to-cart") {
      window.location.href = cfg.cartUrl;
    } else if (e.data.type === "vp:add-to-cart") {
      var body = new URLSearchParams();
      body.set("nonce", cfg.nonce);
      body.set("designId", String(e.data.designId || ""));
      body.set("token", String(e.data.token || ""));
      fetch(cfg.addUrl, { method: "POST", credentials: "same-origin", body: body })
        .then(function (r) { return r.json(); })
        .then(function (res) {
          if (res && res.success) {
            refreshMiniCart();
            frame.contentWindow.postMessage({ type: "vp:cart-added", count: res.data.count }, cfg.serviceOrigin);
            return;
          }
          throw new Error(res && res.data && res.data.message ? res.data.message : "The design could not be added to the cart.");
        })
        .catch(function (err) {
          frame.contentWindow.postMessage({ type: "vp:cart-error", message: err.message }, cfg.serviceOrigin);
        });
    }
  });
})();
