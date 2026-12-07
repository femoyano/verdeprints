#!/bin/sh
# Sets up the local test shop. Safe to run again: it skips what already exists.
set -e
cd /var/www/html
# WooCommerce needs more memory than PHP's default 128 MB when run from the command line
wp() { php -d memory_limit=1024M /usr/local/bin/wp "$@"; }
echo "setup: waiting for WordPress files and the database..."
until [ -f wp-config.php ]; do sleep 2; done
until wp db query "SELECT 1" >/dev/null 2>&1; do sleep 2; done

if ! wp core is-installed 2>/dev/null; then
  wp core install --url=http://localhost:8080 --title="verdeprints (local test)" \
    --admin_user=admin --admin_password=admin --admin_email=admin@example.com --skip-email
fi

wp plugin is-installed woocommerce || wp plugin install woocommerce
wp plugin activate woocommerce
wp plugin activate verdeprints-designer

# shop basics: no setup wizard, shop visible, USD like the price list, test payment, free shipping
wp option update woocommerce_onboarding_profile '{"skipped":true}' --format=json
wp option update woocommerce_coming_soon no
wp option update woocommerce_store_address "Teststrasse 1"
wp option update woocommerce_store_city "Berlin"
wp option update woocommerce_default_country "DE"
wp option update woocommerce_store_postcode "10115"
wp option update woocommerce_currency "USD"
wp option update woocommerce_cod_settings '{"enabled":"yes","title":"Test payment (cash on delivery)","description":"Local test only.","instructions":"","enable_for_methods":[],"enable_for_virtual":"yes"}' --format=json
wp wc tool run install_pages --user=admin >/dev/null 2>&1 || true
if [ "$(wp wc shipping_zone_method list 0 --user=admin --format=count 2>/dev/null || echo 0)" = "0" ]; then
  wp wc shipping_zone_method create 0 --method_id=free_shipping --user=admin >/dev/null
fi

# products: the page that shows the configurator, and the hidden product designs are sold as
if ! wp option get vpd_settings >/dev/null 2>&1; then
  PAGE_ID=$(wp wc product create --name="BioStickers" --type=simple --regular_price=10 \
    --short_description="Compostable stickers in your design." --user=admin --porcelain)
  CART_ID=$(wp wc product create --name="Custom BioStickers" --type=simple --regular_price=0 \
    --catalog_visibility=hidden --user=admin --porcelain)
  wp option update vpd_settings "{\"service_url\":\"http://localhost:3000\",\"api_url\":\"http://design:3000\",\"api_key\":\"local-test-key-0123456789\",\"product_id\":$CART_ID,\"embed_product_ids\":\"$PAGE_ID\",\"iframe_height\":1400}" --format=json
fi

# a plain page with the configurator: works with every theme (block themes skip the classic product-page hooks)
DESIGN_PAGE=$(wp post list --post_type=page --name=design-your-stickers --field=ID)
if [ -z "$DESIGN_PAGE" ]; then
  DESIGN_PAGE=$(wp post create --post_type=page --post_title="Design your stickers" --post_name=design-your-stickers \
    --post_content='[verdeprints_designer]' --post_status=publish --porcelain)
fi

echo ""
echo "=============================================================="
echo " Local test shop is ready."
echo " Configurator in the shop:  $(wp eval "echo get_permalink($DESIGN_PAGE);")"
echo " Shop admin:    http://localhost:8080/wp-admin   (admin / admin)"
echo " Design admin:  http://localhost:3000/admin      (password: admin)"
echo "=============================================================="
