// An Action Plan task from a recovery recommendation (M8). Built from the stored assessment the server loads (never
// from browser text), with the team's edited action when there is one. A title or meta description item may become an
// executable task (M6) for its page; it still needs review and approval, and nothing is written to the website here.
import { z } from 'zod';
import type { ProjectContext } from './generate.ts';
import type { ActionType } from './task-sources.ts';
import type { Result } from './types.ts';

const itemSchema = z.object({ key: z.string(), group: z.enum(['immediate', 'short_term', 'monitoring']), title: z.string(), problem: z.string(),
  page: z.string().nullable(), page_key: z.string().nullable(), action: z.string(), priority: z.enum(['high', 'medium', 'low']),
  priority_rationale: z.string(), effort: z.enum(['low', 'medium', 'high']), dependencies: z.array(z.string()), verification: z.string(),
  limitations: z.string(), action_types: z.array(z.enum(['set_seo_title', 'set_meta_description'])) });
const docSchema = z.object({ update: z.object({ id: z.string().uuid(), title: z.string(), source_url: z.string() }),
  assessment: z.object({ outcome: z.string(), result: z.object({ recovery: z.object({ items: z.array(z.unknown()) }).nullable().optional() }).passthrough() }) });

const HORIZON = { immediate: 'now', short_term: 'week', monitoring: 'month' } as const;
const FIELD = { set_seo_title: 'SEO title', set_meta_description: 'meta description' } as const;
const HTTP_URL = /^https?:\/\//;

export async function fromRecovery(context: ProjectContext, source: { updateId: string; key: string; actionType?: ActionType }):
  Promise<Result<Record<string, unknown> | null>> {
  const loaded = await context.deps.store.updateEvidence(context.project.id, source.updateId);
  if (!loaded.ok) return loaded;
  const doc = docSchema.safeParse(loaded.value);
  if (!doc.success) return { ok: true, value: null };
  const items = (doc.data.assessment.result.recovery?.items ?? []).flatMap((entry) => {
    const parsed = itemSchema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
  const rec = items.find((entry) => entry.key === source.key);
  if (!rec) return { ok: true, value: null };
  // Dependencies are stored as item keys; people read the titles.
  const dependencies = rec.dependencies.flatMap((key) => items.filter((entry) => entry.key === key).map((entry) => entry.title.slice(0, 200)));
  const state = await context.deps.store.recoveryState(context.project.id, source.updateId, source.key);
  if (!state.ok) return state;
  if (state.value?.status === 'dismissed') return { ok: true, value: null };
  const action = (state.value?.actionOverride ?? rec.action).slice(0, 2000);
  const base = {
    source: 'algorithm_update', title: rec.title.slice(0, 200), action,
    rationale: `${rec.problem} ${rec.priority_rationale} Assessed for the ${doc.data.update.title}; the assessment shows what changed, not why.`.slice(0, 2000),
    evidence: [{ type: 'search_update', id: doc.data.update.id, label: doc.data.update.title.slice(0, 200), source: doc.data.update.source_url, item: rec.key }],
    page_display: rec.page, page_key: rec.page_key, priority: rec.priority, effort: rec.effort, horizon: HORIZON[rec.group],
    dependencies: dependencies.slice(0, 5), expected_outcome: 'The step is done and recorded; its effect is compared in a later assessment over equal windows.',
    verification_method: rec.verification.slice(0, 1000),
  };
  if (!source.actionType) return { ok: true, value: { ...base, source_ref: `${source.updateId}:${rec.key}` } };
  if (!rec.action_types.includes(source.actionType) || !rec.page_key) return { ok: true, value: null };
  const url = await context.deps.store.pageUrl(context.project.id, rec.page_key);
  if (!url.ok) return url;
  if (!url.value || !HTTP_URL.test(url.value)) return { ok: true, value: null };
  const field = FIELD[source.actionType];
  return { ok: true, value: { ...base, source_ref: `${source.updateId}:${rec.key}:${source.actionType}`,
    title: `Set the ${field}: ${rec.title}`.slice(0, 200), action: `Write a new ${field} for this page. ${action}`.slice(0, 2000),
    action_type: source.actionType, target_url: url.value.slice(0, 2048), effort: 'low',
    expected_outcome: `The page's ${field} in WordPress is the approved text, and the live page shows it.`,
    verification_method: `After applying, Asimply re-reads the public page and compares its ${field} with the approved text. This shows the change is live; it does not show rankings or clicks.` } };
}
