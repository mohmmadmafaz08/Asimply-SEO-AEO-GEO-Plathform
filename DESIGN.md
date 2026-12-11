# Asimply design system

The specification for every screen. New frontend work follows it; a change to it is made here first. Why it is built
this way: `docs/adr/0008-design-system.md`.

## 1. Character

Asimply shows businesses evidence about their website. The interface is calm, exact and dense enough to work in. The
data is the decoration.

- Space and alignment group things. Borders are for objects: a table, a list, a field.
- Colour means something: an action, a state, a severity or a data series. Nothing is coloured to look lively.
- Every screen says what it knows, where it came from and what it does not know.

Never: gradients, glow, glass effects, decorative icons or illustrations, uppercase labels above headings, pill
shapes, cards inside cards, emoji, invented numbers, marketing language inside the workspace, or a control that does
nothing.

## 2. Tokens

`design/asimplyTheme.ts` is the only source of colour, radius, shadow and duration. It extends the Astryx neutral theme.
`npm run theme:build` writes `src/styles/theme.css`, and `src/index.css` maps the variables to Tailwind utilities. Edit
the source and rebuild; never edit the generated file.

| Role | Utilities |
|---|---|
| Surfaces | `bg-body` page, `bg-surface` objects, `bg-subtle` quiet areas, `bg-raised` menus and dialogs, `bg-sidebar`, `bg-hover`, `bg-selected`, `bg-track` |
| Text | `text-primary`, `text-secondary` explanations, `text-muted` captions and metadata, `text-disabled`, `text-accent` links |
| Lines | `border-line` dividers, `border-strong` emphasis, `border-control` fields (3:1) |
| Action | `bg-accent` with `text-on-accent`, `bg-accent-hover`, `bg-accent-soft` for a pressed filter |
| Severity and state | `critical`, `high`, `medium`, `low`, `success`, `info` as `text-*`, `bg-*` (dots and bars) and `bg-*-soft` |
| Charts | `chart-1` to `chart-5` in that fixed order, `chart-previous`, `chart-grid` |

Dark mode is the `.dark` class: the same utilities, different values. Do not write `dark:` variants for colour. A dark
band on a light page puts `dark` on its own element.

`tests/design-tokens.test.ts` fails on a stale theme, text below 4.5:1, controls below 3:1, raw hex values, Tailwind
palette colours and one-off text sizes.

## 3. Typography

Hanken Grotesk for everything, Geist Mono for evidence: URLs, codes, ids and markup. Both are self-hosted under the SIL
Open Font License (`public/fonts/`). Three weights: 400, 500, 600.

| Use | Classes |
|---|---|
| Page title (one `h1`) | `text-xl font-semibold tracking-tight` |
| Section heading (`h2`) | `text-base font-semibold tracking-tight` |
| Workspace text, tables, forms | `text-sm` |
| Captions and metadata | `text-xs` |
| Badges, chart ticks | `text-2xs` |
| Metric value | `text-xl font-semibold tabular-nums tracking-tight` |
| Public page headings | `text-3xl` to `text-6xl`, `tracking-tighter` |

Counts, percentages, dates and durations use `tabular-nums`. Numbers in tables align right. Headings use sentence case.

## 4. Space, shape, depth

- Between page sections `space-y-9` or `space-y-10`; between a title and its content `mt-3`; inside a form `space-y-5`.
- Workspace content is at most 1240 px wide; settings and reading columns `max-w-3xl`.
- Radius: 4 px inside controls, 6 px for controls, 8 px for containers. Full rounding only for dots and the avatar.
- Shadows only for what floats: menus, popovers, dialogs, drawers.

## 5. Components

`src/components/ui` holds the controls (Radix behaviour, our look), `src/components/shared` the product patterns and
`src/components/layout` the shell. Look there before writing markup.

| Need | Use |
|---|---|
| Page title, facts, actions | `PageHeader` with `MetaList` |
| Parts of a page, each with its own URL | `SectionTabs` |
| A titled part of a page | `Section` (no border) |
| A message about the content below | `Notice`, at most one action |
| Severity, priority, progress | `StatusText`: words with a dot, never colour alone |
| A named state | `Badge`; plain metadata stays plain text |
| Numbers that belong together | `MetricStrip` with `Metric` |
| A labelled control | `FormField`, which connects the hint and the error |
| One choice of a few, an on/off filter | `Segmented`, `ToggleChip` (`seo/components/primitives.tsx`) |
| Nothing to show, loading failed | `EmptyState`, `ErrorState` with a retry |
| Destructive action | `ConfirmDialog` with `destructive` |
| An AI result | `AiResultBody`, `GenerateButton`, `AiLabel` (`features/ai/components`) |

- **Buttons:** one filled button per region. Others are outline or ghost. The label is a verb and an object; while
  working, `loading` keeps the label.
- **Lists:** `divide-y divide-line border-y border-line`. No stacks of separate cards.
- **Tables:** quiet header, row hover, right-aligned numbers, truncated addresses with the full value in `title`. On small
  screens a table becomes one divided list.

## 6. Data and honesty

- Measured data names its source beside the title ("Measured · Google Search Console"). Estimates say "Estimate". AI
  text carries the "AI-generated" badge with its date, model and evidence.
- Zero, "not collected" and "not connected" look different: `0`, an em dash, and a state that explains itself.
- "Done", "applied" and "verified" are different words for different facts.
- Charts: Recharts only, loaded on demand (`LazyTrendChart`). One metric and one axis. Days without data are gaps. A
  second series is also dashed. Every chart has a table view.

## 7. States

Every data view has loading, empty, error, not-configured and populated states; AI views add quota, stale and
read-only. Skeletons take the space of what they replace. An error says what failed and offers the next step. Read-only
users see why a control is missing.

## 8. Motion

120 ms for colour and press, 150–180 ms for menus and dialogs, 240 ms for drawers. Only opacity and transform. Nothing
animates on scroll, and table rows do not animate. `prefers-reduced-motion` switches motion off globally.

## 9. Accessibility and size

- Target WCAG 2.2 AA. Visible focus comes from the base layer: do not add or remove outlines per component.
- Everything works with the keyboard. Prefer native radios, selects and `details`.
- Controls are 28, 32 or 36 px high and grow on touch screens through `pointer-coarse`.
- Every route fits 320 to 1920 px and a 600 px high laptop without sideways page scroll
  (`tests/e2e/authenticated/design-review.spec.ts`, `tests/e2e/public/design-public.spec.ts`). Add new routes there.

## 10. Adding a module

1. Add the section to `src/features/workspace/sections.ts` and a lazy route in `src/App.tsx`.
2. Build the page as `PageHeader`, optional `SectionTabs`, then `Section`s.
3. Put feature components in `src/features/<feature>`. Move one to `shared` when a second feature needs it.
4. Cover the states of §7, add the route to the design review, and look at it in light, dark and at 390 px.

Public pages share `SiteHeader`, `SiteFooter` and `MarketingSection` (`src/features/marketing`). Pictures of the product
there are labelled as illustrative and show no scores or results.
