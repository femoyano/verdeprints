<?php
/**
 * Plugin Name:       verdeprints Sticker Designer
 * Description:       Puts the verdeprints sticker configurator on a WooCommerce product page, adds each confirmed design to the cart at its pack price, and links the print PDF to the order once it is paid.
 * Version:           0.1.0
 * Requires at least: 6.0
 * Requires PHP:      7.4
 * Author:            verdeprints
 * License:           Proprietary
 * Text Domain:       verdeprints-designer
 * WC requires at least: 8.0
 *
 * How it fits together (see README.md next to this file):
 *   1. The product page shows the configurator (served by the design service) in an iframe.
 *   2. When the customer confirms the proof, the iframe sends the design id + token to this page.
 *   3. This plugin asks the design service (server to server, with the API key) for the design
 *      and its price, then adds it to the WooCommerce cart. The price never comes from the browser.
 *   4. When the order is paid, the plugin tells the design service, which builds the print PDF.
 *      Links to the PDF, the original artwork and the preflight report appear on the order.
 */

defined( 'ABSPATH' ) || exit;

define( 'VPD_VERSION', '0.1.0' );
define( 'VPD_FILE', __FILE__ );
define( 'VPD_DIR', plugin_dir_path( __FILE__ ) );

require_once VPD_DIR . 'includes/class-vpd-plugin.php';

// Works with WooCommerce's order storage (HPOS) and the classic one.
add_action( 'before_woocommerce_init', function () {
	if ( class_exists( \Automattic\WooCommerce\Utilities\FeaturesUtil::class ) ) {
		\Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility( 'custom_order_tables', VPD_FILE, true );
	}
} );

add_action( 'plugins_loaded', function () {
	if ( ! class_exists( 'WooCommerce' ) ) {
		add_action( 'admin_notices', function () {
			echo '<div class="notice notice-error"><p>verdeprints Sticker Designer needs WooCommerce to be installed and active.</p></div>';
		} );
		return;
	}
	VPD_Plugin::instance();
} );
