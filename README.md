# Asimply

Asimply is a web app that helps a business improve how its website is found in traditional search (SEO), answer
engines (AEO) and AI-generated answers (GEO). It analyses a website whose ownership was verified, proposes changes
with their evidence, applies approved changes to WordPress, and checks the live page afterwards.

**Status: built for local development only. It is not production-ready and has no production deployment.** The SEO
part works on a local stack. The AEO, GEO and AI visibility modules are not built yet. The current milestone, test
results and open release gates are in [docs/DEVELOPMENT_STATUS.md](docs/DEVELOPMENT_STATUS.md).

## What works today (local stack)

| Area | What it does | Limits to know |
|---|---|---|
| Onboarding | Organization, project, ownership check (DNS record, HTML meta tag or file), business context | Email invitations and role changes are not built |
| Website Audit | Background crawl through Firecrawl, rule-based findings, pages, internal links, indexability, history and comparison of two runs | Full-site analysis runs only on a local stack: 10 pages per run by default, 300 at most |
| SEO Intelligence | Read-only Google Search Console data: performance, keywords, pages, URL Inspection, opportunities | Needs your own Google OAuth client |
| Monitoring | Rule-based alerts on Search Console changes, with evidence and never a stated cause | Alerts are validated on synthetic data only |
| Algorithm Updates | Google's official update feed, compared with the project's own data | Directional results are validated on synthetic data only |
| Competitors | Reads a few public pages of up to five websites a person entered, and compares topics, positioning and technical checks | Local stack only. Shows no competitor traffic, rankings or authority |
| Action Plan | Tasks from findings, recommendations and alerts, with approval and history | Only SEO title and meta description can be applied automatically |
| WordPress | Applies an approved SEO title or meta description (Yoast SEO or Rank Math), verifies the public page, rolls back | Needs the Asimply Connector plugin. Tested only on local Docker sites, never on a real website |
| AI features (optional) | Summary, copilot, page suggestions, keyword strategy, action plan, explanations | Gemini free tier, local stack, and only a project authorized in the database. Not every feature has been tested with live AI |

## What is not built

- The AEO Intelligence, GEO Intelligence, AI Visibility, Content Intelligence and Reports modules. Their screens say
  "Not available yet".
- Google Analytics 4 and Bing Webmaster Tools connections.
- Billing, and team invitations.

The public landing, features and pricing pages in this repository still describe some of these as if they were
available. They are draft marketing copy and must be reviewed before launch.

## Principles

- No invented metrics, scores or results. A screen without data says so.
- Nothing changes a website without a person's approval, and a change counts as verified only after the live page was
  fetched again.
- Measured data and AI estimates are kept apart. Asimply does not promise rankings or AI citations.

## Technology

React 19, Vite, TypeScript and Tailwind CSS; Clerk for sign-in; Supabase (Postgres with Row Level Security, Deno Edge
Functions); Inngest for background jobs; Firecrawl for rendered pages.

## Run it locally

You need:

- Node.js 22.12 or later, and npm
- Docker, running
- The [Supabase CLI](https://github.com/supabase/cli)
- A Clerk development instance with
  [Clerk's Supabase integration](https://clerk.com/docs/guides/development/integrations/databases/supabase) enabled
- A Firecrawl API key, to analyse a website. Real analyses spend Firecrawl credits

1. Install the dependencies. This also installs a Git hook that refuses commits containing credentials.

   ```sh
   npm install
   ```

2. Create `.env.local` in the repository root:

   ```
   VITE_CLERK_PUBLISHABLE_KEY=<your Clerk publishable key>
   ```

   The local stack trusts one Clerk instance. If yours is a different one, set its domain under
   `[auth.third_party.clerk]` in `supabase/config.toml` before the next step.

3. Create `supabase/functions/.env`:

   ```
   FIRECRAWL_API_KEY=<your Firecrawl key>
   ```

   Both files are ignored by Git. Never commit keys.

4. Start the database. A new local database gets every migration.

   ```sh
   supabase start
   ```

5. Start the Edge Functions and the Inngest Dev Server, and keep them running:

   ```sh
   npm run dev:backend
   ```

6. In a second terminal, start the app, then open <http://localhost:3000>:

   ```sh
   npm run dev
   ```

`npm run dev` first checks that the database, migrations and Clerk instance match, and says what to fix if they do not.
After pulling new migrations, run `supabase migration up --local`. **Do not run `supabase db reset`: it deletes all
local data.** Use the backup commands in [Local database safety](docs/runbook/local-database-safety.md).

Onboarding needs a public website that you can edit, because ownership is really checked.

Port problems on Windows and other details: [Local development](docs/runbook/local-development.md).

### Optional integrations

| Integration | Setup |
|---|---|
| Google Search Console | [M5 SEO Intelligence](docs/architecture/m5-seo-intelligence.md): Google Cloud client and encryption key |
| AI features | [M5 AI Intelligence](docs/architecture/m5-ai-intelligence.md), §4 |
| WordPress test sites | [Local WordPress sites](docs/testing/wordpress-local.md) |

Without them, the related screens say that the feature is not configured.

## Checks

| Command | What it runs |
|---|---|
| `npm run lint` | Type check |
| `npm test` | Unit tests |
| `npm run build` | Production build |
| `npm run test:db` | Database tests (local stack) |
| `npm run test:security` | HTTP access probes (local stack) |
| `npm run test:e2e` | Browser tests; [setup](docs/testing/authenticated-e2e.md) |
| `npm run check:secrets` | Credential scan of tracked files |

GitHub Actions runs only the credential scan. Run the others yourself.

## Repository

| Path | Contents |
|---|---|
| `src/` | The web app |
| `supabase/` | Migrations, database tests and Edge Functions |
| `wordpress/asimply-connector/` | The WordPress plugin |
| `tests/`, `scripts/` | Tests and local tooling |
| `docs/` | [Status](docs/DEVELOPMENT_STATUS.md), [architecture](docs/architecture/), [decisions](docs/adr/), [runbooks](docs/runbook/) and [test guides](docs/testing/) |

Read [CLAUDE.md](CLAUDE.md) (engineering rules) and [DESIGN.md](DESIGN.md) (design system) before changing code.
