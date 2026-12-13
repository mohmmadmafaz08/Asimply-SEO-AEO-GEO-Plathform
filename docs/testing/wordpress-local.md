# Local WordPress validation (M6)

Two disposable WordPress sites in Docker (image 7.0; validated on 7.0 and 7.2; automatic updates are off so a
background core update cannot put a site into maintenance mode during a test), one with Yoast SEO and one with Rank Math, both with the Asimply Connector
mounted from `wordpress/asimply-connector/`. They are the only sites M6 writes to. No real website, no hosted service,
no Firecrawl and no AI provider is used by anything on this page.

| Site | Inside the Supabase Docker network | From this machine | SEO plugin |
|---|---|---|---|
| Yoast | `http://yoast.wp.test` | `http://127.0.0.1:8081` | Yoast SEO (latest from wordpress.org at provisioning) |
| Rank Math | `http://rankmath.wp.test` | `http://127.0.0.1:8082` | Rank Math (setup wizard skipped, see below) |

Both sites run plain HTTP on private Docker addresses. The Edge Functions accept that only when
`WORDPRESS_LOCAL_TEST=local` **and** `SUPABASE_URL` is a local stack (same gate as `ANALYSIS_SITE_SCOPE`). Without the
flag the connection checks refuse them (`https` check), exactly as they would refuse any non-HTTPS site.

## 1. Start

The local Supabase stack must be running first (the sites join its Docker network `supabase_network_searchos-ai`).
In PowerShell, export the 553xx ports first if this machine uses them (see `docs/runbook/local-development.md`).

```powershell
docker compose -f tests/wordpress/docker-compose.yml up -d
New-Item -ItemType Directory -Force tests/wordpress/.local | Out-Null
foreach ($s in 'yoast','rankmath') {
  $out = docker compose -f tests/wordpress/docker-compose.yml run --rm -T "cli-$s" sh /provision.sh $s
  [IO.File]::WriteAllText("$PWD\tests\wordpress\.local\$s.json", ($out | Where-Object { "$_" -like '{*' } | Select-Object -Last 1))
}
```

`provision.sh` is idempotent. It installs WordPress (upgrading core to 7.0 where needed: current Yoast requires it),
pretty permalinks, the pages Services, About us and Contact with deliberately weak SEO metadata, an Editor `asimply`
and an Author `author1`, fresh Application Passwords for both, the SEO plugin and the connector. For Rank Math it sets
`rank_math_registration_skip`: until its wizard is completed or skipped Rank Math prints no SEO tags on public pages,
and the connector reports that (`seo_plugin_output: false`) so Asimply keeps the tasks manual.

`tests/wordpress/.local/` (git-ignored) then holds each site's page ids and the two generated Application Passwords.
They only work against these containers.

## 2. Seed the validation organization

```powershell
npx tsx scripts/wordpress-local-seed.ts --member <clerk user id>:owner [--member <another>:editor]
```

Creates (or recreates) the organization "WordPress validation (local)" with two projects, `http://yoast.wp.test/` and
`http://rankmath.wp.test/`, marked verified, and a completed analysis run per project. The pages are fetched from the
running sites and evaluated with the product's own audit rules, so the metadata findings are real findings of the
current pages (not invented); Firecrawl is not called. The script refuses a non-local stack, refuses if the
organization has a Google connection, and only ever deletes its own fixed organization id. `--remove` deletes it.
Recreating the organization removes its WordPress connections, tasks and history.

## 3. Run the backend with local WordPress allowed

```powershell
npm run dev:backend -- --wordpress-local
npm run dev            # second terminal
```

Open the app as a member of the validation organization, choose the Yoast or Rank Math project, then
Settings → Integrations → WordPress. The connector zip to install on a real site is served at
`/downloads/asimply-connector.zip` (built from `wordpress/asimply-connector/`; here it is already mounted).

## 4. Browser workflow test (Playwright)

```powershell
npm run test:e2e:db -- load                 # E2E snapshot (Clerk test user)
npx tsx scripts/wordpress-local-seed.ts --member <E2E test user id>:owner
$env:WORDPRESS_WORKFLOW='1'; npx playwright test --project=wordpress
```

`tests/e2e/live/wordpress-workflow.spec.ts` runs serially against both sites: invalid password, Author refused, Editor
connects, plugin detected, task from a finding, preview, propose, approve (public page unchanged), duplicate apply
(one accepted, one refused), verified against the public page and the post meta, history, rollback; a concurrent edit
in WordPress after approval (conflict, nothing overwritten), rollback refused after a later human edit; Rank Math with
no front-end output (manual); a revoked Application Password (Reconnect). Screenshots go to
`tests/wordpress/.local/screenshots/` (git-ignored; outside `test-results/`, which every Playwright run empties).

Run it from a fresh state: re-run the provisioning loop (new passwords, metadata reset) and the seed. The Rank Math
Contact page description is removed separately when a previous run left one:

```powershell
docker compose -f tests/wordpress/docker-compose.yml run --rm -T cli-rankmath wp post meta delete <contact id> rank_math_description
```

## 5. Acting as a person in WordPress

```powershell
docker compose -f tests/wordpress/docker-compose.yml run --rm -T cli-yoast wp post meta update <id> _yoast_wpseo_title "Edited by hand"
docker compose -f tests/wordpress/docker-compose.yml run --rm -T cli-yoast wp user application-password delete asimply --all
```

wp-admin is at `http://127.0.0.1:8081/wp-admin/` (the site redirects to `yoast.wp.test`; add
`127.0.0.1 yoast.wp.test rankmath.wp.test` to the hosts file and map port 80 if you want to browse it; the tests do not
need this).

## 6. Stop

```powershell
docker compose -f tests/wordpress/docker-compose.yml down        # keeps the volumes
```

The volumes contain only disposable test sites. Do not delete Docker volumes with `docker volume rm|prune` (blocked by
the repository hook); `docker compose ... down -v` on this compose project removes only these three volumes, and only
when you decide to.
