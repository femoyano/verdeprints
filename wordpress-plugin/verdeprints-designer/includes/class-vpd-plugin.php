<?php
/**
 * verdeprints Sticker Designer: WordPress/WooCommerce side.
 *
 * Brief references: F14A (repeat the low-DPI warning before payment), F14B/F23 (email it after
 * payment if still active), F20/P01 (start the print-file process after the order is final),
 * F22 (payment, handled by WooCommerce).
 */

defined( 'ABSPATH' ) || exit;

class VPD_Plugin {

	const OPTION   = 'vpd_settings';
	const CART_KEY = 'vpd_design';
	const NONCE    = 'vpd_add_to_cart';

	/** @var VPD_Plugin|null */
	private static $instance = null;

	public static function instance() {
		if ( null === self::$instance ) {
			self::$instance = new self();
		}
		return self::$instance;
	}

	private function __construct() {
		// settings
		add_action( 'admin_menu', array( $this, 'admin_menu' ) );
		add_action( 'admin_init', array( $this, 'register_settings' ) );
		add_filter( 'plugin_action_links_' . plugin_basename( VPD_FILE ), array( $this, 'action_links' ) );

		// configurator on the product page
		add_shortcode( 'verdeprints_designer', array( $this, 'shortcode' ) );
		add_action( 'woocommerce_before_single_product', array( $this, 'maybe_replace_product_form' ) );
		add_action( 'wc_ajax_vpd_add_to_cart', array( $this, 'ajax_add_to_cart' ) );

		// cart and checkout
		add_action( 'woocommerce_before_calculate_totals', array( $this, 'set_cart_prices' ), 20 );
		add_filter( 'woocommerce_get_item_data', array( $this, 'cart_item_data' ), 10, 2 );
		add_filter( 'woocommerce_cart_item_thumbnail', array( $this, 'cart_item_thumbnail' ), 10, 2 );
		add_filter( 'woocommerce_cart_item_quantity', array( $this, 'cart_item_quantity' ), 10, 3 );
		add_filter( 'woocommerce_add_to_cart_validation', array( $this, 'block_plain_add_to_cart' ), 10, 2 );
		add_action( 'woocommerce_review_order_before_payment', array( $this, 'checkout_low_dpi_notice' ) );
		add_action( 'woocommerce_before_cart', array( $this, 'checkout_low_dpi_notice' ) );

		// order
		add_action( 'woocommerce_checkout_create_order_line_item', array( $this, 'save_order_item' ), 10, 4 );
		add_action( 'woocommerce_payment_complete', array( $this, 'notify_order' ) );
		add_action( 'woocommerce_order_status_processing', array( $this, 'notify_order' ) );
		add_action( 'woocommerce_order_status_completed', array( $this, 'notify_order' ) );
		add_action( 'vpd_retry_notify', array( $this, 'retry_pending' ) );
		add_action( 'woocommerce_after_order_itemmeta', array( $this, 'admin_item_links' ), 10, 3 );
		add_action( 'admin_post_vpd_notify', array( $this, 'admin_notify_now' ) );
		add_action( 'woocommerce_email_after_order_table', array( $this, 'email_low_dpi_warning' ), 10, 4 );

		if ( ! wp_next_scheduled( 'vpd_retry_notify' ) ) {
			wp_schedule_event( time() + 300, 'hourly', 'vpd_retry_notify' );
		}
	}

	/* ------------------------------------------------------------------ settings */

	public static function settings() {
		$s = get_option( self::OPTION, array() );
		return wp_parse_args( is_array( $s ) ? $s : array(), array(
			'service_url'       => '',
			'api_url'           => '',
			'api_key'           => '',
			'product_id'        => 0,
			'embed_product_ids' => '',
			'iframe_height'     => 1400,
		) );
	}

	public function admin_menu() {
		add_submenu_page( 'woocommerce', 'Sticker Designer', 'Sticker Designer', 'manage_woocommerce', 'vpd-settings', array( $this, 'settings_page' ) );
	}

	public function action_links( $links ) {
		array_unshift( $links, '<a href="' . esc_url( admin_url( 'admin.php?page=vpd-settings' ) ) . '">Settings</a>' );
		return $links;
	}

	public function register_settings() {
		register_setting( 'vpd', self::OPTION, array(
			'type'              => 'array',
			'sanitize_callback' => array( $this, 'sanitize_settings' ),
		) );
	}

	public function sanitize_settings( $in ) {
		$in  = is_array( $in ) ? $in : array();
		$ids = array_filter( array_map( 'absint', preg_split( '/[\s,]+/', (string) ( $in['embed_product_ids'] ?? '' ) ) ) );
		return array(
			'service_url'       => untrailingslashit( esc_url_raw( trim( (string) ( $in['service_url'] ?? '' ) ) ) ),
			'api_url'           => untrailingslashit( esc_url_raw( trim( (string) ( $in['api_url'] ?? '' ) ) ) ),
			'api_key'           => sanitize_text_field( (string) ( $in['api_key'] ?? '' ) ),
			'product_id'        => absint( $in['product_id'] ?? 0 ),
			'embed_product_ids' => implode( ',', $ids ),
			'iframe_height'     => max( 600, absint( $in['iframe_height'] ?? 1400 ) ),
		);
	}

	public function settings_page() {
		$s       = self::settings();
		$product = $s['product_id'] ? wc_get_product( $s['product_id'] ) : null;
		$check   = null;
		if ( $s['service_url'] ) {
			$r     = wp_remote_get( self::api_base() . '/healthz', array( 'timeout' => 8 ) );
			$check = ! is_wp_error( $r ) && 200 === wp_remote_retrieve_response_code( $r );
		}
		?>
		<div class="wrap">
			<h1>verdeprints Sticker Designer</h1>
			<?php if ( null !== $check ) : ?>
				<div class="notice <?php echo $check ? 'notice-success' : 'notice-error'; ?>"><p>
					<?php echo $check ? 'The design service is reachable.' : 'The design service could not be reached at this address.'; ?>
				</p></div>
			<?php endif; ?>
			<?php if ( $s['product_id'] && ( ! $product || ! $product->is_type( 'simple' ) ) ) : ?>
				<div class="notice notice-error"><p>The cart product must be an existing <strong>simple</strong> product.</p></div>
			<?php endif; ?>
			<form method="post" action="options.php">
				<?php settings_fields( 'vpd' ); ?>
				<table class="form-table" role="presentation">
					<tr><th scope="row"><label for="vpd_url">Design service address</label></th>
						<td><input id="vpd_url" class="regular-text" type="url" name="<?php echo esc_attr( self::OPTION ); ?>[service_url]" value="<?php echo esc_attr( $s['service_url'] ); ?>" placeholder="https://design.verdeprints.com">
						<p class="description">The PUBLIC_URL of the design service.</p></td></tr>
					<tr><th scope="row"><label for="vpd_api">Server-to-server address (optional)</label></th>
						<td><input id="vpd_api" class="regular-text" type="url" name="<?php echo esc_attr( self::OPTION ); ?>[api_url]" value="<?php echo esc_attr( $s['api_url'] ); ?>" placeholder="leave empty">
						<p class="description">Only if WordPress must reach the service at a different address than browsers do (for example <code>http://design:3000</code> in the local Docker test). Leave empty on the live site.</p></td></tr>
					<tr><th scope="row"><label for="vpd_key">API key</label></th>
						<td><input id="vpd_key" class="regular-text" type="password" autocomplete="new-password" name="<?php echo esc_attr( self::OPTION ); ?>[api_key]" value="<?php echo esc_attr( $s['api_key'] ); ?>">
						<p class="description">The same value as API_KEY on the design service.</p></td></tr>
					<tr><th scope="row"><label for="vpd_product">Cart product ID</label></th>
						<td><input id="vpd_product" type="number" min="0" name="<?php echo esc_attr( self::OPTION ); ?>[product_id]" value="<?php echo esc_attr( $s['product_id'] ); ?>">
						<?php if ( $product ) : ?><span> = <?php echo esc_html( $product->get_name() ); ?></span><?php endif; ?>
						<p class="description">A simple product (for example "Custom BioStickers") that each design is added to the cart as. Its own price is ignored: the design's pack price is used.</p></td></tr>
					<tr><th scope="row"><label for="vpd_embed">Show the configurator on product IDs</label></th>
						<td><input id="vpd_embed" class="regular-text" type="text" name="<?php echo esc_attr( self::OPTION ); ?>[embed_product_ids]" value="<?php echo esc_attr( $s['embed_product_ids'] ); ?>" placeholder="e.g. 123, 456">
						<p class="description">On these product pages the normal "Add to cart" form is replaced by the configurator. You can also place it anywhere with the shortcode <code>[verdeprints_designer]</code> (for example in an Elementor Shortcode widget).</p></td></tr>
					<tr><th scope="row"><label for="vpd_h">Starting height (px)</label></th>
						<td><input id="vpd_h" type="number" min="600" name="<?php echo esc_attr( self::OPTION ); ?>[iframe_height]" value="<?php echo esc_attr( $s['iframe_height'] ); ?>">
						<p class="description">The configurator then resizes itself to fit.</p></td></tr>
				</table>
				<?php submit_button(); ?>
			</form>
		</div>
		<?php
	}

	/* ------------------------------------------------------------------ service API */

	/**
	 * Calls the design service. Returns the decoded JSON array, or WP_Error.
	 */
	/** Address WordPress uses to call the service (may differ from the browser's address in local setups). */
	public static function api_base() {
		$s = self::settings();
		return $s['api_url'] ? $s['api_url'] : $s['service_url'];
	}

	public static function api( $method, $path, $body = null ) {
		$s = self::settings();
		if ( ! $s['service_url'] || ! $s['api_key'] ) {
			return new WP_Error( 'vpd_config', 'The Sticker Designer is not configured yet.' );
		}
		$args = array(
			'method'  => $method,
			'timeout' => 'POST' === $method ? 30 : 15,
			'headers' => array( 'X-VP-Key' => $s['api_key'], 'Accept' => 'application/json' ),
		);
		if ( null !== $body ) {
			$args['headers']['Content-Type'] = 'application/json';
			$args['body']                    = wp_json_encode( $body );
		}
		$res = wp_remote_request( self::api_base() . $path, $args );
		if ( is_wp_error( $res ) ) {
			return $res;
		}
		$code = wp_remote_retrieve_response_code( $res );
		$data = json_decode( wp_remote_retrieve_body( $res ), true );
		if ( $code < 200 || $code >= 300 || ! is_array( $data ) ) {
			$msg = is_array( $data ) && ! empty( $data['error'] ) ? $data['error'] : 'The design service answered with status ' . $code . '.';
			return new WP_Error( 'vpd_http', $msg, array( 'status' => $code ) );
		}
		return $data;
	}

	/* ------------------------------------------------------------------ product page */

	private function embed_ids() {
		return array_filter( array_map( 'absint', explode( ',', self::settings()['embed_product_ids'] ) ) );
	}

	public function maybe_replace_product_form() {
		global $product;
		$id = $product ? $product->get_id() : get_the_ID();
		if ( ! in_array( (int) $id, $this->embed_ids(), true ) ) {
			return;
		}
		remove_action( 'woocommerce_single_product_summary', 'woocommerce_template_single_add_to_cart', 30 );
		add_action( 'woocommerce_single_product_summary', function () {
			echo '<p class="vpd-intro">Design your stickers below: upload your image, pick the options and check the proof.</p>';
		}, 30 );
		add_action( 'woocommerce_after_single_product_summary', function () {
			echo $this->shortcode(); // phpcs:ignore WordPress.Security.EscapeOutput -- built from escaped parts
		}, 1 );
	}

	public function shortcode( $atts = array() ) {
		$s = self::settings();
		if ( ! $s['service_url'] ) {
			return current_user_can( 'manage_woocommerce' ) ? '<p><em>Sticker Designer: set the design service address in WooCommerce → Sticker Designer.</em></p>' : '';
		}
		wp_enqueue_script( 'vpd-designer', plugins_url( 'assets/designer.js', VPD_FILE ), array(), VPD_VERSION, true );
		wp_localize_script( 'vpd-designer', 'vpdConfig', array(
			'serviceOrigin' => wp_parse_url( $s['service_url'], PHP_URL_SCHEME ) . '://' . wp_parse_url( $s['service_url'], PHP_URL_HOST ) . ( wp_parse_url( $s['service_url'], PHP_URL_PORT ) ? ':' . wp_parse_url( $s['service_url'], PHP_URL_PORT ) : '' ),
			'addUrl'        => WC_AJAX::get_endpoint( 'vpd_add_to_cart' ),
			'nonce'         => wp_create_nonce( self::NONCE ),
			'cartUrl'       => wc_get_cart_url(),
		) );
		$src = $s['service_url'] . '/configurator/';
		return '<div class="vpd-designer" style="width:100%;clear:both">'
			. '<iframe class="vpd-frame" src="' . esc_url( $src ) . '" title="Sticker designer" loading="lazy" allow="clipboard-write"'
			. ' style="width:100%;border:0;display:block;min-height:600px;height:' . (int) $s['iframe_height'] . 'px"></iframe></div>';
	}

	/** The customer confirmed a proof: fetch the design from the service and add it to the cart. */
	public function ajax_add_to_cart() {
		if ( ! check_ajax_referer( self::NONCE, 'nonce', false ) ) {
			wp_send_json_error( array( 'message' => 'Your session expired. Please reload the page and try again.' ), 403 );
		}
		$id    = preg_replace( '/[^a-z0-9]/', '', strtolower( (string) wp_unslash( $_POST['designId'] ?? '' ) ) );
		$token = preg_replace( '/[^a-z0-9]/', '', strtolower( (string) wp_unslash( $_POST['token'] ?? '' ) ) );
		if ( ! $id || ! $token ) {
			wp_send_json_error( array( 'message' => 'Missing design.' ), 400 );
		}
		$design = self::api( 'GET', '/api/designs/' . rawurlencode( $id ) . '?token=' . rawurlencode( $token ) );
		if ( is_wp_error( $design ) ) {
			wp_send_json_error( array( 'message' => 'Your design could not be added to the cart: ' . $design->get_error_message() ), 502 );
		}
		if ( 'saved' !== ( $design['status'] ?? '' ) ) {
			wp_send_json_error( array( 'message' => 'This design has already been ordered. Please create it again.' ), 409 );
		}
		foreach ( WC()->cart->get_cart() as $existing ) {
			if ( ( $existing[ self::CART_KEY ]['id'] ?? '' ) === $design['id'] ) {
				wp_send_json_success( array( 'cartUrl' => wc_get_cart_url(), 'count' => WC()->cart->get_cart_contents_count(), 'already' => true ) );
			}
		}
		$product_id = (int) self::settings()['product_id'];
		$product    = $product_id ? wc_get_product( $product_id ) : null;
		if ( ! $product || ! $product->is_type( 'simple' ) ) {
			wp_send_json_error( array( 'message' => 'The shop is not set up for custom stickers yet. Please contact us.' ), 500 );
		}
		$item = array(
			'id'       => $design['id'],
			'token'    => $token,
			'price'    => (float) $design['price'],
			'pack'     => (int) $design['pack'],
			'options'  => $design['options'],
			'summary'  => $design['summary'],
			'proofUrl' => $design['proofUrl'],
			'lowDpi'   => ! empty( $design['lowDpi'] ),
		);
		$key = WC()->cart->add_to_cart( $product_id, 1, 0, array(), array( self::CART_KEY => $item ) );
		if ( ! $key ) {
			$notices = wc_get_notices( 'error' );
			wc_clear_notices();
			$msg = $notices ? wp_strip_all_tags( is_array( $notices[0] ) ? $notices[0]['notice'] : $notices[0] ) : 'The design could not be added to the cart.';
			wp_send_json_error( array( 'message' => $msg ), 400 );
		}
		wp_send_json_success( array( 'cartUrl' => wc_get_cart_url(), 'count' => WC()->cart->get_cart_contents_count() ) );
	}

	/** The cart product can only be added through the configurator. */
	public function block_plain_add_to_cart( $passed, $product_id ) {
		if ( (int) $product_id === (int) self::settings()['product_id'] && ! doing_action( 'wc_ajax_vpd_add_to_cart' ) ) {
			wc_add_notice( 'Please design your stickers in the configurator first.', 'error' );
			return false;
		}
		return $passed;
	}

	/* ------------------------------------------------------------------ cart */

	public function set_cart_prices( $cart ) {
		if ( is_admin() && ! defined( 'DOING_AJAX' ) ) {
			return;
		}
		foreach ( $cart->get_cart() as $item ) {
			if ( ! empty( $item[ self::CART_KEY ]['price'] ) ) {
				$item['data']->set_price( (float) $item[ self::CART_KEY ]['price'] );
			}
		}
	}

	/** Human-readable lines shared by cart, checkout, order and emails. */
	public static function describe( array $d ) {
		$o      = $d['options'] ?? array();
		$s      = $d['summary'] ?? array();
		$shapes = array( 'round' => 'Round / oval', 'rect' => 'Square / rectangle', 'diecut' => 'Die-cut' );
		$shape  = $shapes[ $s['shape'] ?? '' ] ?? ( $s['shape'] ?? '' );
		if ( 'rect' === ( $s['shape'] ?? '' ) && ! empty( $o['corners'] ) ) {
			$shape .= ', ' . $o['corners'] . ' corners';
		}
		$lines = array(
			'Shape'        => $shape,
			'Size'         => $s['sizeLabel'] ?? '',
			'White border' => ! empty( $s['borderMm'] ) ? number_format( (float) $s['borderMm'], 1 ) . ' mm' : 'none',
			'Stickers'     => (string) ( $d['pack'] ?? ( $o['pack'] ?? '' ) ),
			'Design ref.'  => $d['id'] ?? '',
		);
		if ( ! empty( $d['lowDpi'] ) ) {
			$lines['Print quality'] = sprintf( 'may be at risk (%d DPI)', (int) ( $s['dpi'] ?? 0 ) );
		}
		return $lines;
	}

	public function cart_item_data( $data, $item ) {
		if ( empty( $item[ self::CART_KEY ] ) ) {
			return $data;
		}
		foreach ( self::describe( $item[ self::CART_KEY ] ) as $k => $v ) {
			$data[] = array( 'key' => $k, 'value' => esc_html( $v ) );
		}
		return $data;
	}

	public function cart_item_thumbnail( $html, $item ) {
		if ( empty( $item[ self::CART_KEY ]['proofUrl'] ) ) {
			return $html;
		}
		return '<img src="' . esc_url( $item[ self::CART_KEY ]['proofUrl'] ) . '" alt="Your sticker" width="96" style="max-width:96px;height:auto">';
	}

	/** One design = one line; the pack size is the quantity of stickers. */
	public function cart_item_quantity( $html, $key, $item ) {
		return empty( $item[ self::CART_KEY ] ) ? $html : '1 pack';
	}

	private function cart_has_low_dpi() {
		if ( ! WC()->cart ) {
			return false;
		}
		foreach ( WC()->cart->get_cart() as $item ) {
			if ( ! empty( $item[ self::CART_KEY ]['lowDpi'] ) ) {
				return true;
			}
		}
		return false;
	}

	/** F14A: repeat the warning immediately before payment. */
	public function checkout_low_dpi_notice() {
		if ( $this->cart_has_low_dpi() ) {
			echo '<div class="woocommerce-info vpd-quality-warning">' . esc_html( self::low_dpi_text() ) . '</div>';
		}
	}

	public static function low_dpi_text() {
		return 'Print quality may be at risk for one of your designs: its image resolution is below 300 DPI at the chosen size. If you go ahead, we print the file as supplied. For a sharper result, go back and upload a larger image or choose a smaller size.';
	}

	/* ------------------------------------------------------------------ order */

	public function save_order_item( $item, $cart_key, $values, $order ) {
		if ( empty( $values[ self::CART_KEY ] ) ) {
			return;
		}
		$d = $values[ self::CART_KEY ];
		foreach ( self::describe( $d ) as $k => $v ) {
			$item->add_meta_data( $k, $v, true );
		}
		$item->add_meta_data( '_vpd_design_id', $d['id'], true );
		$item->add_meta_data( '_vpd_token', $d['token'], true );
		$item->add_meta_data( '_vpd_proof_url', $d['proofUrl'], true );
		$item->add_meta_data( '_vpd_low_dpi', $d['lowDpi'] ? 'yes' : 'no', true );
	}

	/** F20/P01: the order is paid, so the design is final. Ask the service to build the print PDF. */
	public function notify_order( $order_id ) {
		$order = wc_get_order( $order_id );
		if ( ! $order || ! $order->is_paid() ) {
			return;
		}
		$pending = false;
		foreach ( $order->get_items() as $item_id => $item ) {
			$design_id = $item->get_meta( '_vpd_design_id' );
			if ( ! $design_id || $item->get_meta( '_vpd_links' ) ) {
				continue;
			}
			$res = self::api( 'POST', '/api/designs/' . rawurlencode( $design_id ) . '/order', array(
				'orderId'     => $order->get_id(),
				'orderNumber' => $order->get_order_number(),
				'itemId'      => $item_id,
			) );
			if ( is_wp_error( $res ) ) {
				$pending = true;
				$order->add_order_note( sprintf( 'Sticker design %s: could not reach the design service (%s). Will retry every hour.', $design_id, $res->get_error_message() ) );
				continue;
			}
			$item->update_meta_data( '_vpd_links', wp_json_encode( $res['links'] ) );
			$item->save();
			$order->add_order_note( sprintf( 'Sticker design %s sent to production. Print PDF: %s', $design_id, $res['links']['pdf'] ) );
		}
		$order->update_meta_data( '_vpd_pending', $pending ? 'yes' : 'no' );
		$order->save();
	}

	public function retry_pending() {
		$orders = wc_get_orders( array( 'limit' => 50, 'meta_key' => '_vpd_pending', 'meta_value' => 'yes', 'return' => 'ids' ) ); // phpcs:ignore WordPress.DB.SlowDBQuery
		foreach ( $orders as $id ) {
			$this->notify_order( $id );
		}
	}

	public function admin_notify_now() {
		$order_id = absint( $_GET['order'] ?? 0 );
		if ( ! current_user_can( 'edit_shop_orders' ) || ! wp_verify_nonce( (string) wp_unslash( $_GET['_wpnonce'] ?? '' ), 'vpd_notify_' . $order_id ) ) {
			wp_die( 'Not allowed.' );
		}
		$this->notify_order( $order_id );
		wp_safe_redirect( wp_get_referer() ? wp_get_referer() : admin_url() );
		exit;
	}

	/** Order screen: proof thumbnail and the team's download links. */
	public function admin_item_links( $item_id, $item, $product ) {
		if ( ! is_a( $item, 'WC_Order_Item_Product' ) || ! $item->get_meta( '_vpd_design_id' ) ) {
			return;
		}
		$links = json_decode( (string) $item->get_meta( '_vpd_links' ), true );
		echo '<div class="vpd-admin" style="margin-top:8px;display:flex;gap:12px;align-items:flex-start">';
		echo '<img src="' . esc_url( $item->get_meta( '_vpd_proof_url' ) ) . '" alt="" style="width:90px;height:auto;border:1px solid #ddd">';
		echo '<div>';
		if ( is_array( $links ) ) {
			printf(
				'<a class="button" href="%s">Print PDF</a> <a class="button" href="%s">Original artwork</a> <a href="%s" target="_blank" rel="noopener">Preflight report</a>',
				esc_url( $links['pdf'] ),
				esc_url( $links['artwork'] ),
				esc_url( $links['report'] )
			);
		} else {
			$order = $item->get_order();
			$url   = wp_nonce_url( admin_url( 'admin-post.php?action=vpd_notify&order=' . $order->get_id() ), 'vpd_notify_' . $order->get_id() );
			echo '<p>Not sent to the design service yet (the order may not be paid). <a href="' . esc_url( $url ) . '">Send now</a></p>';
		}
		if ( 'yes' === $item->get_meta( '_vpd_low_dpi' ) ) {
			echo '<p style="color:#8a5a12">Customer was warned about low resolution and ordered anyway.</p>';
		}
		echo '</div></div>';
	}

	/** F14B/F23: if the warning was active at payment, the customer's emails repeat it. */
	public function email_low_dpi_warning( $order, $sent_to_admin, $plain_text, $email ) {
		if ( $sent_to_admin || ! $order ) {
			return;
		}
		$low = false;
		foreach ( $order->get_items() as $item ) {
			if ( 'yes' === $item->get_meta( '_vpd_low_dpi' ) ) {
				$low = true;
				break;
			}
		}
		if ( ! $low ) {
			return;
		}
		$text = 'About print quality: the image for one of your designs is below 300 DPI at the size you chose, so the print may look less sharp. We will print it as supplied. If you would like to send a larger image instead, reply to this email before your order is printed.';
		if ( $plain_text ) {
			echo "\n" . esc_html( $text ) . "\n";
		} else {
			echo '<p style="padding:12px;background:#fbf1df;color:#8a5a12;border-radius:6px">' . esc_html( $text ) . '</p>';
		}
	}
}
