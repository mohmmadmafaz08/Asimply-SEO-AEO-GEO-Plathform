# 0009 — WordPress writes: connector compare-and-swap, durable operation keys, honest plugin detection

Date: 2026-12-13. Status: accepted. Design: `docs/architecture/m6-wordpress-action-engine.md` §11 (approved
2026-12-12) and §12 (as built).

## Context

M6 is the first feature that changes a customer's website. Three things can go wrong that a read-only product never
meets: a person edits the same field in WordPress between approval and write; a request times out after WordPress may
already have saved the value; and an SEO plugin is active but does not print the value Asimply wrote, so a
"successful" write would never become visible. The approved design (§11) fixed the shape; implementation added two
details that are decisions in their own right.

## Decision

1. **The check and the write happen in one place, inside WordPress.** `POST asimply/v1/seo` carries the hash of the
   value the approval was based on. The connector takes a MySQL `GET_LOCK` per post and field, reads the meta, refuses
   with `409 asimply_changed` (and the current hash) if it differs, and only then writes. Asimply never reads and then
   writes in two requests.
2. **Every write has a durable operation key** (`apply:<task>:r<revision>:<n>`, `rollback:…`), created in Postgres
   (`wp_write_operations`) before anything is sent. The connector stores the first result per key in post meta and
   returns it on replay. A timeout or a lost reply is `uncertain`, never `failed`: the worker retries with the same key
   or reads the field and compares hashes (new value → applied, old value → retry, anything else → conflict). A request
   that provably never left this machine (`requestSent: false`) is retried without an uncertain record.
3. **The approval is re-checked by the database at claim time.** `wp_claim_write` recomputes the approval digest
   (project, connection, object, field, before-hash, proposed value, revision, approver) and re-checks the approver's
   role. Tampering with any stored part, or the approver losing the role, refuses the write with
   `WP_APPROVAL_INVALID` before anything is sent.
4. **A plugin that prints nothing is not "supported".** The connector reports `seo_plugin_output` (Rank Math prints no
   SEO tags until its setup wizard is completed or skipped). When it is `false`, the connection stays usable but the
   SEO plugin check fails with a plain instruction and tasks stay manual, because verification of the public page
   could never succeed.
5. **Rollback is a compare-and-swap too.** It writes the stored before-value only if the field still holds the value
   Asimply applied. If a person changed it since, the rollback is refused (`WP_ROLLBACK_REFUSED`), recorded in the
   history, and the task keeps its applied state.

## Consequences

- Asimply can never overwrite a human edit, in either direction, and a retried write is never applied twice.
- An uncertain outcome is visible to the user ("Checking whether WordPress saved the change") rather than hidden as a
  failure that might have succeeded.
- Writes need the connector plugin; the core REST API alone cannot do an atomic compare-and-swap of post meta.
- The local test environment (`docs/testing/wordpress-local.md`) needs plain HTTP and private addresses, allowed only
  with `WORDPRESS_LOCAL_TEST=local` on a local Supabase stack.
