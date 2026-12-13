=== Asimply Connector ===
Contributors: asimply
Requires at least: 6.0
Tested up to: 6.8
Requires PHP: 7.4
Stable tag: 1.0.0
License: GPL-2.0-or-later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Lets Asimply read and, after an approval in Asimply, change the SEO title and meta description of posts and pages through Yoast SEO or Rank Math.

== Description ==

The connector adds four REST routes under /wp-json/asimply/v1/ (status, resolve, read and write a field). They answer
only to a signed-in user who can edit posts. Asimply signs in with an Application Password of a dedicated user.

What it can do:

* report the plugin, WordPress and SEO plugin versions and the user's editing capabilities;
* map a public URL of this site to the post or page it shows (parsed locally, never fetched);
* read the SEO title or meta description of a published post or page the user may edit;
* change one of those two fields through the active SEO plugin's own setting (Yoast SEO: `_yoast_wpseo_title`,
  `_yoast_wpseo_metadesc`; Rank Math: `rank_math_title`, `rank_math_description`).

Every change is a compare-and-swap: it is refused when the field no longer holds the value Asimply saw when the change
was approved, so an edit made in WordPress meanwhile is never overwritten. Each change carries an operation key; a
repeated request returns the first result instead of writing again.

What it cannot do: change anything else (content, slugs, canonical URLs, robots or indexing settings, other meta), act
on drafts, archives, categories or custom post types, make outbound requests, read files or run code.

Without Yoast SEO or Rank Math (or with both active) the write route refuses every change, and Asimply keeps these tasks
manual.

== Installation ==

1. Plugins → Add New Plugin → Upload Plugin: upload asimply-connector.zip and activate it (an administrator does this once).
2. Users → Add New User: create a user only for Asimply with the Editor role. Never use an administrator account;
   Asimply refuses administrator accounts.
3. Signed in as that user: Users → Profile → Application Passwords, name it "Asimply", add it and copy the password.
4. In Asimply: Settings → Integrations → WordPress → Connect, with that username and Application Password.

The Editor role can edit every post and page in WordPress. The connector limits what Asimply itself does; WordPress
does not limit the Editor user that way, so keep the Application Password private.

== Revoking access ==

Revoke the "Asimply" Application Password (Users → Profile → Application Passwords), or deactivate this plugin. Either
stops all access at once. Disconnecting in Asimply also deletes the stored password.

== Changelog ==

= 1.0.0 =
* First release: status, resolve, read and compare-and-swap write of the SEO title and meta description (Yoast SEO 20+, Rank Math 1.0.100+).
