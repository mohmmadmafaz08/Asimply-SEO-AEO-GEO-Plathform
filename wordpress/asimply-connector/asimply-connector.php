<?php
/**
 * Plugin Name:       Asimply Connector
 * Plugin URI:        https://asimply.ai/
 * Description:       Lets Asimply read and, after an approval in Asimply, change the SEO title and meta description of posts and pages through Yoast SEO or Rank Math. Nothing else.
 * Version:           1.0.0
 * Requires at least: 6.0
 * Requires PHP:      7.4
 * Author:            Asimply
 * License:           GPL-2.0-or-later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       asimply-connector
 *
 * What this plugin can do, and nothing more:
 * - four REST routes under /wp-json/asimply/v1/, for signed-in users only (Asimply signs in with an Application
 *   Password of a dedicated Editor user);
 * - read and write two fields (SEO title, meta description) of published posts and pages the user may edit, through
 *   the active SEO plugin's own post meta keys (never an arbitrary key);
 * - every write is a compare-and-swap under a per-post, per-field database lock, and is recorded under the caller's
 *   operation key so a repeated request returns the first result instead of writing again.
 * It makes no outbound requests, reads no files, runs no SQL built from input and evaluates no code.
 */

defined( 'ABSPATH' ) || exit;

final class Asimply_Connector {
	const VERSION        = '1.0.0';
	const REST_NAMESPACE = 'asimply/v1';
	const POST_TYPES     = array( 'post', 'page' );
	const MAX_LENGTH     = array( 'title' => 300, 'description' => 1000 );
	const META_KEYS      = array(
		'yoast'     => array( 'title' => '_yoast_wpseo_title', 'description' => '_yoast_wpseo_metadesc' ),
		'rank_math' => array( 'title' => 'rank_math_title', 'description' => 'rank_math_description' ),
	);
	const OPERATION_META = '_asimply_operation_';
	const LOCK_SECONDS   = 5;

	public static function init() {
		add_action( 'rest_api_init', array( __CLASS__, 'register_routes' ) );
	}

	public static function register_routes() {
		$field = array(
			'required'          => true,
			'type'              => 'string',
			'enum'              => array( 'title', 'description' ),
		);
		$post  = array(
			'required'          => true,
			'type'              => 'integer',
			'minimum'           => 1,
			'sanitize_callback' => 'absint',
		);
		register_rest_route( self::REST_NAMESPACE, '/status', array(
			'methods'             => 'GET',
			'callback'            => array( __CLASS__, 'status' ),
			'permission_callback' => array( __CLASS__, 'signed_in_editor' ),
		) );
		register_rest_route( self::REST_NAMESPACE, '/resolve', array(
			'methods'             => 'GET',
			'callback'            => array( __CLASS__, 'resolve' ),
			'permission_callback' => array( __CLASS__, 'signed_in_editor' ),
			'args'                => array( 'url' => array( 'required' => true, 'type' => 'string', 'maxLength' => 2048 ) ),
		) );
		register_rest_route( self::REST_NAMESPACE, '/seo', array(
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'read_seo' ),
				'permission_callback' => array( __CLASS__, 'signed_in_editor' ),
				'args'                => array( 'post' => $post, 'field' => $field ),
			),
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'write_seo' ),
				'permission_callback' => array( __CLASS__, 'signed_in_editor' ),
				'args'                => array(
					'post'          => $post,
					'post_type'     => array( 'required' => false, 'type' => 'string', 'enum' => self::POST_TYPES ),
					'field'         => $field,
					'expected_hash' => array( 'required' => true, 'type' => 'string', 'pattern' => '^[0-9a-f]{64}$' ),
					'new_value'     => array( 'required' => true, 'type' => 'string', 'maxLength' => 4000 ),
					'operation_key' => array( 'required' => true, 'type' => 'string', 'pattern' => '^[a-z0-9:_-]{8,120}$' ),
				),
			),
		) );
	}

	/** Every route: a signed-in user who can edit posts. Object-level checks follow in each route. */
	public static function signed_in_editor() {
		if ( ! is_user_logged_in() ) {
			return new WP_Error( 'asimply_unauthenticated', 'Sign-in required.', array( 'status' => rest_authorization_required_code() ) );
		}
		if ( ! current_user_can( 'edit_posts' ) ) {
			return new WP_Error( 'asimply_forbidden', 'This user cannot edit posts.', array( 'status' => 403 ) );
		}
		return true;
	}

	/** The active SEO plugin: array( 'yoast' | 'rank_math' | 'none' | 'both', version or null ). */
	private static function seo_plugin() {
		$yoast     = defined( 'WPSEO_VERSION' );
		$rank_math = defined( 'RANK_MATH_VERSION' );
		if ( $yoast && $rank_math ) {
			return array( 'both', null );
		}
		if ( $yoast ) {
			return array( 'yoast', (string) WPSEO_VERSION );
		}
		if ( $rank_math ) {
			return array( 'rank_math', (string) RANK_MATH_VERSION );
		}
		return array( 'none', null );
	}

	private static function seo_plugin_supported( $plugin, $version ) {
		if ( 'yoast' === $plugin ) {
			return version_compare( $version, '20.0', '>=' ) && version_compare( $version, '100.0', '<' );
		}
		if ( 'rank_math' === $plugin ) {
			return version_compare( $version, '1.0.100', '>=' ) && version_compare( $version, '2.0', '<' );
		}
		return false;
	}

	/**
	 * Whether the SEO plugin prints its tags on public pages. Rank Math prints nothing until its setup wizard is
	 * completed or skipped (an "invalid registration"); a saved value would then never reach the page.
	 */
	private static function seo_plugin_output( $plugin ) {
		if ( 'rank_math' === $plugin ) {
			return ! ( is_callable( array( '\RankMath\Helper', 'is_invalid_registration' ) ) && \RankMath\Helper::is_invalid_registration() );
		}
		return 'yoast' === $plugin ? true : null;
	}

	/** The fixed meta key of a field for the active, supported SEO plugin, or a WP_Error. */
	private static function meta_key( $field ) {
		list( $plugin, $version ) = self::seo_plugin();
		if ( ! isset( self::META_KEYS[ $plugin ] ) || ! self::seo_plugin_supported( $plugin, $version ) ) {
			return new WP_Error( 'asimply_unsupported_seo_plugin', 'No single supported SEO plugin (Yoast SEO or Rank Math) is active.', array( 'status' => 422 ) );
		}
		return self::META_KEYS[ $plugin ][ $field ];
	}

	public static function status() {
		list( $plugin, $version ) = self::seo_plugin();
		$user = wp_get_current_user();
		$caps = array();
		foreach ( array( 'edit_posts', 'edit_pages', 'edit_others_posts', 'edit_others_pages', 'edit_published_posts', 'edit_published_pages', 'manage_options' ) as $cap ) {
			$caps[ $cap ] = current_user_can( $cap );
		}
		return self::no_cache( rest_ensure_response( array(
			'connector_version'  => self::VERSION,
			'wp_version'         => (string) get_bloginfo( 'version' ),
			'home_url'           => home_url( '/' ),
			'seo_plugin'         => $plugin,
			'seo_plugin_version' => $version,
			'seo_plugin_output'  => self::seo_plugin_output( $plugin ),
			'user'             => array(
				'id'           => (int) $user->ID,
				'roles'        => array_values( array_map( 'strval', (array) $user->roles ) ),
				'capabilities' => $caps,
			),
		) ) );
	}

	private static function host_key( $url ) {
		$host = strtolower( (string) wp_parse_url( $url, PHP_URL_HOST ) );
		$port = (string) wp_parse_url( $url, PHP_URL_PORT );
		return preg_replace( '/^www\./', '', rtrim( $host, '.' ) ) . ':' . $port;
	}

	/** A public URL of this site to the post or page it shows. Parsed locally; the URL is never fetched. */
	public static function resolve( WP_REST_Request $request ) {
		$url = (string) $request->get_param( 'url' );
		if ( ! wp_http_validate_url( $url ) && ! preg_match( '#^https?://#', $url ) ) {
			return self::unresolved( 'The address is not a valid URL.' );
		}
		if ( self::host_key( $url ) !== self::host_key( home_url( '/' ) ) ) {
			return self::unresolved( 'The address is not on this WordPress site.' );
		}
		$id = url_to_postid( $url );
		if ( 0 === $id ) {
			$path      = trailingslashit( (string) wp_parse_url( $url, PHP_URL_PATH ) );
			$home_path = trailingslashit( (string) wp_parse_url( home_url( '/' ), PHP_URL_PATH ) );
			if ( $path !== $home_path ) {
				return self::unresolved( 'WordPress does not show a single post or page at this address (for example an archive, category or search page).' );
			}
			if ( 'page' !== get_option( 'show_on_front' ) || ! get_option( 'page_on_front' ) ) {
				return self::unresolved( 'The home page lists the latest posts; its SEO title is a site setting, not a single page.' );
			}
			$id = (int) get_option( 'page_on_front' );
		}
		if ( (int) get_option( 'page_for_posts' ) === $id ) {
			return self::unresolved( 'This is the blog index; its SEO title is managed as an archive, not a single page.' );
		}
		$post = self::editable_post( $id );
		if ( is_wp_error( $post ) ) {
			return self::unresolved( $post->get_error_message() );
		}
		return self::no_cache( rest_ensure_response( array( 'object' => array( 'type' => $post->post_type, 'id' => (int) $post->ID ), 'reason' => null ) ) );
	}

	private static function unresolved( $reason ) {
		return self::no_cache( rest_ensure_response( array( 'object' => null, 'reason' => $reason ) ) );
	}

	/** A published post or page the current user may edit, or a WP_Error. */
	private static function editable_post( $id, $type = null ) {
		$post = get_post( $id );
		if ( ! $post || ! in_array( $post->post_type, self::POST_TYPES, true ) ) {
			return new WP_Error( 'asimply_not_found', 'Only posts and pages are supported.', array( 'status' => 404 ) );
		}
		if ( null !== $type && $type !== $post->post_type ) {
			return new WP_Error( 'asimply_not_found', 'The post type does not match.', array( 'status' => 404 ) );
		}
		if ( 'publish' !== $post->post_status ) {
			return new WP_Error( 'asimply_not_found', 'Only published posts and pages are supported.', array( 'status' => 404 ) );
		}
		if ( ! current_user_can( 'edit_post', $post->ID ) ) {
			return new WP_Error( 'asimply_forbidden', 'This user may not edit this post or page.', array( 'status' => 403 ) );
		}
		return $post;
	}

	private static function current_value( $post_id, $key ) {
		$value = get_post_meta( $post_id, $key, true );
		return is_string( $value ) ? $value : '';
	}

	public static function read_seo( WP_REST_Request $request ) {
		$post = self::editable_post( (int) $request->get_param( 'post' ) );
		if ( is_wp_error( $post ) ) {
			return $post;
		}
		$field = (string) $request->get_param( 'field' );
		$key   = self::meta_key( $field );
		if ( is_wp_error( $key ) ) {
			return $key;
		}
		$value = self::current_value( $post->ID, $key );
		return self::no_cache( rest_ensure_response( array(
			'object' => array( 'type' => $post->post_type, 'id' => (int) $post->ID ),
			'field'  => $field,
			'value'  => $value,
			'hash'   => hash( 'sha256', $value ),
		) ) );
	}

	/** The same refusals as Asimply's server: empty, too long, control characters, HTML, template variables. */
	private static function value_problem( $field, $value ) {
		if ( '' === trim( $value ) ) {
			return 'The value is empty.';
		}
		if ( function_exists( 'mb_strlen' ) ? mb_strlen( $value, 'UTF-8' ) > self::MAX_LENGTH[ $field ] : strlen( $value ) > self::MAX_LENGTH[ $field ] * 4 ) {
			return 'The value is too long.';
		}
		if ( ! wp_check_invalid_utf8( $value ) || preg_match( '/[\x{0000}-\x{001f}\x{007f}-\x{009f}\x{202a}-\x{202e}\x{2066}-\x{2069}]/u', $value ) ) {
			return 'The value contains control characters.';
		}
		if ( preg_match( '/<\/?[A-Za-z][^>]*>/', $value ) || false !== strpos( $value, '<!--' ) ) {
			return 'The value contains HTML.';
		}
		if ( preg_match( '/%%[^%\s]+%%|%[A-Za-z_][A-Za-z0-9_]*%/', $value ) ) {
			return 'The value contains template variables.';
		}
		return null;
	}

	public static function write_seo( WP_REST_Request $request ) {
		$type = $request->get_param( 'post_type' );
		$post = self::editable_post( (int) $request->get_param( 'post' ), null === $type ? null : (string) $type );
		if ( is_wp_error( $post ) ) {
			return $post;
		}
		$field = (string) $request->get_param( 'field' );
		$key   = self::meta_key( $field );
		if ( is_wp_error( $key ) ) {
			return $key;
		}
		$new_value = (string) $request->get_param( 'new_value' );
		$problem   = self::value_problem( $field, $new_value );
		if ( null !== $problem ) {
			return new WP_Error( 'asimply_invalid_value', $problem, array( 'status' => 422 ) );
		}
		$expected  = (string) $request->get_param( 'expected_hash' );
		$operation = (string) $request->get_param( 'operation_key' );

		global $wpdb;
		$lock = 'asimply_' . substr( hash( 'sha256', $post->ID . '|' . $field ), 0, 40 );
		if ( '1' !== (string) $wpdb->get_var( $wpdb->prepare( 'SELECT GET_LOCK(%s, %d)', $lock, self::LOCK_SECONDS ) ) ) {
			return new WP_Error( 'asimply_locked', 'Another change to this field is in progress.', array( 'status' => 423 ) );
		}
		try {
			return self::no_cache( self::swap( $post, $field, $key, $expected, $new_value, $operation ) );
		} finally {
			$wpdb->query( $wpdb->prepare( 'SELECT RELEASE_LOCK(%s)', $lock ) );
		}
	}

	/** Compare-and-swap under the lock. A repeated operation key returns the first result. */
	private static function swap( $post, $field, $key, $expected, $new_value, $operation ) {
		$record_key = self::OPERATION_META . substr( hash( 'sha256', $operation ), 0, 32 );
		wp_cache_delete( $post->ID, 'post_meta' );
		$previous = get_post_meta( $post->ID, $record_key, true );
		if ( is_array( $previous ) && isset( $previous['operation'] ) && $previous['operation'] === $operation ) {
			return self::result( $previous, true );
		}
		$current      = self::current_value( $post->ID, $key );
		$current_hash = hash( 'sha256', $current );
		if ( ! hash_equals( $current_hash, $expected ) ) {
			$record = array( 'operation' => $operation, 'result' => 'changed', 'current_hash' => $current_hash, 'field' => $field, 'at' => time() );
			add_post_meta( $post->ID, $record_key, $record, true );
			return self::result( $record, false );
		}
		if ( $current === $new_value ) {
			return new WP_Error( 'asimply_invalid_value', 'The value is already set.', array( 'status' => 422 ) );
		}
		update_post_meta( $post->ID, $key, wp_slash( $new_value ) );
		wp_cache_delete( $post->ID, 'post_meta' );
		if ( self::current_value( $post->ID, $key ) !== $new_value ) {
			return new WP_Error( 'asimply_write_failed', 'WordPress did not store the value.', array( 'status' => 500 ) );
		}
		self::refresh_seo_plugin( $post->ID );
		$record = array( 'operation' => $operation, 'result' => 'applied', 'hash' => hash( 'sha256', $new_value ), 'previous_hash' => $current_hash,
			'field' => $field, 'user' => get_current_user_id(), 'at' => time() );
		add_post_meta( $post->ID, $record_key, $record, true );
		return self::result( $record, false );
	}

	private static function result( array $record, $replayed ) {
		if ( 'changed' === $record['result'] ) {
			return new WP_Error( 'asimply_changed', 'The value changed since the change was prepared.', array( 'status' => 409, 'current_hash' => $record['current_hash'] ) );
		}
		return rest_ensure_response( array( 'result' => 'applied', 'hash' => $record['hash'], 'previous_hash' => $record['previous_hash'], 'replayed' => (bool) $replayed ) );
	}

	/** Yoast SEO serves titles from its indexables table: rebuild the post's indexable so the page shows the new value. */
	private static function refresh_seo_plugin( $post_id ) {
		clean_post_cache( $post_id );
		if ( ! function_exists( 'YoastSEO' ) || ! class_exists( '\Yoast\WP\SEO\Builders\Indexable_Builder' ) ) {
			return;
		}
		try {
			$repository = YoastSEO()->classes->get( '\Yoast\WP\SEO\Repositories\Indexable_Repository' );
			$builder    = YoastSEO()->classes->get( '\Yoast\WP\SEO\Builders\Indexable_Builder' );
			$indexable  = $repository->find_by_id_and_type( $post_id, 'post', false );
			$builder->build_for_id_and_type( $post_id, 'post', $indexable );
		} catch ( Throwable $error ) {
			// The meta value is stored; Asimply's verification of the public page reports whether it is shown.
			unset( $error );
		}
	}

	private static function no_cache( $response ) {
		if ( $response instanceof WP_REST_Response ) {
			$response->header( 'Cache-Control', 'no-store, private' );
		}
		return $response;
	}
}

Asimply_Connector::init();
