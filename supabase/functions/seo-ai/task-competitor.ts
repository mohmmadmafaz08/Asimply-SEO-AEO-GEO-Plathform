// An Action Plan task from a competitor opportunity (M9). Built from the stored opportunity the server loads (never from
// browser text), with the team's edited action when there is one. The task always concerns the project's own website: an
// improvement of an own page's title or meta description may become an executable task (M6) that still needs review and
// approval. No address of a competitor can ever be a target.
import { z } from 'zod';
import type { ProjectContext } from './generate.ts';
import { executable, FIELD_TEXT, HTTP_URL, type ActionType } from './task-executable.ts';
import type { Result } from './types.ts';

const level = z.enum(['high', 'medium', 'low']);
const itemSchema = z.object({ key: z.string(), title: z.string(), opportunity: z.string(), relevance_reason: z.string(), action: z.string(), priority: level,
  priority_rationale: z.string(), effort: level, verification: z.string(), limitations: z.string(), project_page: z.string().nullable(), page_key: z.string().nullable(),
  evidence: z.array(z.object({ domain: z.string(), text: z.string(), where: z.string(), url: z.string().nullable() })),
  action_types: z.array(z.enum(['set_seo_title', 'set_meta_description'])) });

const HORIZON = { high: 'now', medium: 'week', low: 'month' } as const;

export async function fromCompetitor(context: ProjectContext, source: { key: string; actionType?: ActionType }): Promise<Result<Record<string, unknown> | null>> {
  const loaded = await context.deps.store.competitorOpportunity(context.project.id, source.key);
  if (!loaded.ok) return loaded;
  if (!loaded.value || loaded.value.status === 'dismissed') return { ok: true, value: null };
  const parsed = itemSchema.safeParse(loaded.value.item);
  if (!parsed.success) return { ok: true, value: null };
  const item = parsed.data;
  const action = (loaded.value.actionOverride ?? item.action).slice(0, 2000);
  const base = {
    source: 'competitor', title: item.title.slice(0, 200), action,
    rationale: `${item.opportunity} ${item.relevance_reason} ${item.priority_rationale} ${item.limitations}`.slice(0, 2000),
    evidence: [{ type: 'competitor_opportunity', item: item.key, label: item.title.slice(0, 200) },
      ...item.evidence.slice(0, 6).map((quote) => ({ type: 'competitor_observation', label: `${quote.domain} (${quote.where}): ${quote.text}`.slice(0, 300) }))],
    page_display: item.project_page, page_key: item.page_key, priority: item.priority, effort: item.effort, horizon: HORIZON[item.priority],
    expected_outcome: 'The change is on your website and the next comparison shows it. This is not a forecast of visits or rankings.',
    verification_method: item.verification.slice(0, 1000),
  };
  if (!source.actionType) return { ok: true, value: { ...base, source_ref: item.key } };
  if (!item.action_types.includes(source.actionType) || !item.page_key) return { ok: true, value: null };
  // The target is looked up among the project's own audited pages, never taken from the comparison.
  const url = await context.deps.store.pageUrl(context.project.id, item.page_key);
  if (!url.ok) return url;
  if (!url.value || !HTTP_URL.test(url.value)) return { ok: true, value: null };
  const field = FIELD_TEXT[source.actionType];
  return { ok: true, value: { ...base, source_ref: `${item.key}:${source.actionType}`, title: `Set the ${field}: ${item.title}`.slice(0, 200),
    action: `Write a new ${field} for this page. ${action}`.slice(0, 2000), ...executable(source.actionType, url.value) } };
}
