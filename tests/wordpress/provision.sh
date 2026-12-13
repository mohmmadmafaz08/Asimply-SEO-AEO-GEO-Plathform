#!/bin/sh
# Provisions one local test site (run inside its WP-CLI container): WordPress, pretty permalinks, the SEO plugin under
# test, the Asimply Connector, an Editor user for Asimply with an Application Password, and fixture pages. Idempotent.
# Usage: provision.sh <yoast|rankmath>
set -eu
export WP_CLI_CACHE_DIR=/tmp/wp-cli-cache
SITE="$1"
case "$SITE" in
  yoast) URL="http://yoast.wp.test"; TITLE="Asimply Test (Yoast SEO)"; PLUGIN="wordpress-seo" ;;
  rankmath) URL="http://rankmath.wp.test"; TITLE="Asimply Test (Rank Math)"; PLUGIN="seo-by-rank-math" ;;
  *) echo "usage: provision.sh yoast|rankmath" >&2; exit 2 ;;
esac

if ! wp core is-installed 2>/dev/null; then
  # The administrator password is random and never used by the tests (WP-CLI acts directly).
  wp core install --url="$URL" --title="$TITLE" --admin_user=siteadmin --admin_email=admin@example.test \
    --admin_password="$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')" --skip-email >/dev/null
fi
# Current Yoast SEO needs WordPress 7.0: upgrade a site created from an older image in place.
case "$(wp core version)" in
  [0-6].*) wp core update --version=7.0 >/dev/null && wp core update-db >/dev/null ;;
esac
# The image's .htaccess already holds the rewrite rules (and passes the Authorization header).
wp rewrite structure '/%postname%/' >/dev/null
wp plugin is-installed "$PLUGIN" || wp plugin install "$PLUGIN" >/dev/null
wp plugin activate "$PLUGIN" >/dev/null
# Rank Math prints no SEO tags until its setup wizard is completed or skipped; this is the wizard's own "skip".
# (provision.sh rankmath-unready undoes it, to test how Asimply handles a silent SEO plugin.)
if [ "$SITE" = rankmath ]; then wp option update rank_math_registration_skip 1 >/dev/null; fi
wp plugin activate asimply-connector >/dev/null

# A dedicated Editor user for Asimply, and a viewer-level (Author) user for refusal tests.
wp user get asimply --field=ID >/dev/null 2>&1 || wp user create asimply asimply@example.test --role=editor >/dev/null
wp user get author1 --field=ID >/dev/null 2>&1 || wp user create author1 author1@example.test --role=author >/dev/null

page() {
  ID=$(wp post list --post_type=page --name="$1" --field=ID --format=ids)
  if [ -z "$ID" ]; then
    ID=$(wp post create --post_type=page --post_status=publish --post_title="$2" --post_name="$1" --post_content="$3" --porcelain)
  fi
  echo "$ID"
}
SERVICES=$(page services "Services" "Website design, development and maintenance for small businesses.")
ABOUT=$(page about-us "About us" "A small studio that builds fast, accessible websites.")
CONTACT=$(page contact "Contact" "Write to us for a free consultation.")

# A known starting value on one field per page, so tests cover both "set" and "not set (plugin default)".
if [ "$SITE" = yoast ]; then
  wp post meta update "$ABOUT" _yoast_wpseo_metadesc "About our studio." >/dev/null
else
  wp post meta update "$ABOUT" rank_math_description "About our studio." >/dev/null
fi

# Application Passwords: revoke earlier ones named Asimply, then print a new one (the only output on stdout).
for UUID in $(wp user application-password list asimply --name=Asimply --field=uuid 2>/dev/null); do
  wp user application-password delete asimply "$UUID" >/dev/null
done
PASSWORD=$(wp user application-password create asimply Asimply --porcelain)
AUTHOR_PASSWORD=""
for UUID in $(wp user application-password list author1 --name=Asimply --field=uuid 2>/dev/null); do
  wp user application-password delete author1 "$UUID" >/dev/null
done
AUTHOR_PASSWORD=$(wp user application-password create author1 Asimply --porcelain)

printf '{"site":"%s","url":"%s/","seo_plugin":"%s","seo_plugin_version":"%s","pages":{"services":%s,"about":%s,"contact":%s},"editor":{"username":"asimply","password":"%s"},"author":{"username":"author1","password":"%s"}}\n' \
  "$SITE" "$URL" "$PLUGIN" "$(wp plugin get "$PLUGIN" --field=version)" "$SERVICES" "$ABOUT" "$CONTACT" "$PASSWORD" "$AUTHOR_PASSWORD"
