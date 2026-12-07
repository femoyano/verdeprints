<?php
/**
 * Smoke test for the plugin without a real WordPress: stubs the WordPress and WooCommerce
 * functions the plugin uses, then runs the add-to-cart and paid-order flows against a running
 * design service. Not a replacement for testing on a staging shop.
 *
 * Usage: php tests/harness.php http://localhost:3000 <api-key> <design-id> <token>
 */

define( 'ABSPATH', __DIR__ );
define( 'VPD_FILE', dirname( __DIR__ ) . '/verdeprints-designer/verdeprints-designer.php' );
define( 'VPD_VERSION', 'test' );
[$_, $SERVICE, $KEY, $DESIGN, $TOKEN] = $argv + array( null, 'http://localhost:3000', 'dev-api-key-change-me', '', '' );

$GLOBALS['hooks']   = array();
$GLOBALS['options'] = array( 'vpd_settings' => array( 'service_url' => $SERVICE, 'api_key' => $KEY, 'product_id' => 42, 'embed_product_ids' => '7', 'iframe_height' => 1400 ) );
$GLOBALS['out']     = null;

class WP_Error { public $m; public $d; function __construct( $c, $m = '', $d = null ) { $this->m = $m; $this->d = $d; } function get_error_message() { return $this->m; } }
function is_wp_error( $x ) { return $x instanceof WP_Error; }
function add_action( $h, $cb, $p = 10, $n = 1 ) { $GLOBALS['hooks'][ $h ][] = $cb; }
function add_filter( $h, $cb, $p = 10, $n = 1 ) { $GLOBALS['hooks'][ $h ][] = $cb; }
function do_hook( $h, ...$args ) { foreach ( $GLOBALS['hooks'][ $h ] ?? array() as $cb ) { $r = $cb( ...$args ); if ( $r !== null ) { $args[0] = $r; } } return $args[0] ?? null; }
function add_shortcode() {}
function plugin_basename( $f ) { return basename( $f ); }
function plugin_dir_path( $f ) { return dirname( $f ) . '/'; }
function wp_next_scheduled() { return true; }
function get_option( $k, $d = false ) { return $GLOBALS['options'][ $k ] ?? $d; }
function wp_parse_args( $a, $d ) { return array_merge( $d, $a ); }
function wp_json_encode( $x ) { return json_encode( $x ); }
function check_ajax_referer() { return true; }
function wp_unslash( $x ) { return $x; }
function esc_html( $x ) { return htmlspecialchars( (string) $x ); }
function esc_url( $x ) { return (string) $x; }
function esc_attr( $x ) { return htmlspecialchars( (string) $x ); }
function wc_get_cart_url() { return 'https://shop.test/cart/'; }
function wc_get_notices() { return array(); }
function wc_clear_notices() {}
function doing_action() { return false; }
function is_admin() { return false; }
class StopJson extends Exception {}
function wp_send_json_success( $d ) { $GLOBALS['out'] = array( 'success' => true, 'data' => $d ); throw new StopJson(); }
function wp_send_json_error( $d, $c = 400 ) { $GLOBALS['out'] = array( 'success' => false, 'data' => $d, 'code' => $c ); throw new StopJson(); }
function wp_remote_request( $url, $args ) {
	$ch = curl_init( $url );
	$h  = array();
	foreach ( $args['headers'] as $k => $v ) { $h[] = "$k: $v"; }
	curl_setopt_array( $ch, array( CURLOPT_CUSTOMREQUEST => $args['method'], CURLOPT_HTTPHEADER => $h, CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 60 ) );
	if ( isset( $args['body'] ) ) { curl_setopt( $ch, CURLOPT_POSTFIELDS, $args['body'] ); }
	$body = curl_exec( $ch );
	$code = curl_getinfo( $ch, CURLINFO_HTTP_CODE );
	return array( 'code' => $code, 'body' => $body );
}
function wp_remote_retrieve_response_code( $r ) { return $r['code']; }
function wp_remote_retrieve_body( $r ) { return $r['body']; }

class FakeProduct { public $price; function get_id() { return 42; } function is_type( $t ) { return $t === 'simple'; } function set_price( $p ) { $this->price = $p; } function get_name() { return 'Custom BioStickers'; } }
class FakeCart {
	public $items = array();
	function get_cart() { return $this->items; }
	function get_cart_contents_count() { return array_sum( array_column( $this->items, 'quantity' ) ); }
	function add_to_cart( $pid, $qty, $vid, $var, $data ) { $k = md5( json_encode( $data ) ); $this->items[ $k ] = $data + array( 'data' => new FakeProduct(), 'quantity' => $qty ); return $k; }
}
$GLOBALS['cart'] = new FakeCart();
function WC() { return (object) array( 'cart' => $GLOBALS['cart'] ); }
function wc_get_product( $id ) { return $id == 42 ? new FakeProduct() : null; }

class FakeItem {
	public $meta = array();
	function add_meta_data( $k, $v ) { $this->meta[ $k ] = $v; }
	function update_meta_data( $k, $v ) { $this->meta[ $k ] = $v; }
	function get_meta( $k ) { return $this->meta[ $k ] ?? ''; }
	function save() {}
}
class FakeOrder {
	public $items = array(); public $notes = array(); public $meta = array();
	function is_paid() { return true; }
	function get_items() { return $this->items; }
	function get_id() { return 1001; }
	function get_order_number() { return '1001'; }
	function add_order_note( $n ) { $this->notes[] = $n; }
	function update_meta_data( $k, $v ) { $this->meta[ $k ] = $v; }
	function save() {}
}
$GLOBALS['order'] = new FakeOrder();
function wc_get_order( $id ) { return $GLOBALS['order']; }

require dirname( __DIR__ ) . '/verdeprints-designer/includes/class-vpd-plugin.php';
$plugin = VPD_Plugin::instance();

$fail = 0;
function check( $label, $ok ) { global $fail; echo ( $ok ? "ok   " : "FAIL " ) . $label . "\n"; if ( ! $ok ) { $fail++; } }

// 1. add to cart with a wrong token is refused
$_POST = array( 'designId' => $DESIGN, 'token' => 'wrongtoken' );
try { $plugin->ajax_add_to_cart(); } catch ( StopJson $e ) {}
check( 'wrong token refused', $GLOBALS['out']['success'] === false );

// 2. add to cart with the right token
$_POST = array( 'designId' => $DESIGN, 'token' => $TOKEN );
try { $plugin->ajax_add_to_cart(); } catch ( StopJson $e ) {}
check( 'design added to cart (cart count returned, no redirect)', $GLOBALS['out']['success'] === true && count( $GLOBALS['cart']->items ) === 1 && 1 === $GLOBALS['out']['data']['count'] );
$item = array_values( $GLOBALS['cart']->items )[0];

// 3. adding the same design again doesn't duplicate it
try { $plugin->ajax_add_to_cart(); } catch ( StopJson $e ) {}
check( 'no duplicate line', count( $GLOBALS['cart']->items ) === 1 );

// 4. price comes from the service
$plugin->set_cart_prices( $GLOBALS['cart'] );
check( 'cart price = service price (' . $item['vpd_design']['price'] . ')', $item['data']->price === (float) $item['vpd_design']['price'] );
$lines = $plugin->cart_item_data( array(), $item );
check( 'cart shows the options', count( $lines ) >= 5 );
echo '     ' . implode( ' | ', array_map( function ( $l ) { return $l['key'] . ': ' . $l['value']; }, $lines ) ) . "\n";

// 5. checkout: order line item gets the design meta
$oi = new FakeItem();
$plugin->save_order_item( $oi, 'k', $item, $GLOBALS['order'] );
check( 'order item keeps design id', $oi->get_meta( '_vpd_design_id' ) === $DESIGN );
$GLOBALS['order']->items = array( 7 => $oi );

// 6. paid: service is told, links stored
$plugin->notify_order( 1001 );
$links = json_decode( $oi->get_meta( '_vpd_links' ), true );
check( 'print PDF link stored on the order', is_array( $links ) && strpos( $links['pdf'], '/files/' . $DESIGN . '/pdf' ) !== false );
check( 'order note added', count( $GLOBALS['order']->notes ) === 1 );
echo '     ' . ( $GLOBALS['order']->notes[0] ?? '' ) . "\n";

// 7. the PDF link works
$pdf = file_get_contents( $links['pdf'] );
check( 'PDF downloads (' . strlen( (string) $pdf ) . ' bytes)', substr( (string) $pdf, 0, 5 ) === '%PDF-' );

exit( $fail ? 1 : 0 );
