// An investigation task from a performance event (M7). Built from the event the server loads (masked facts and the
// deterministic investigation steps stored at detection), never from browser text. It is a manual task: nothing is
// written to the website, and completing it is a person's decision.
import { rawEventSchema, type RawEvent } from '../_shared/ai/event-evidence.ts';
import type { ProjectContext } from './generate.ts';
import type { Result } from './types.ts';

const METRIC = { clicks: 'clicks', impressions: 'impressions', ctr: 'CTR', position: 'average position' } as const;
const PRIORITY = { high: 'high', medium: 'medium', low: 'low' } as const;
const HORIZON = { high: 'now', medium: 'week', low: 'month' } as const;

function subject(event: RawEvent): string {
  if (event.scope === 'site') return 'the site';
  return event.scope === 'page' ? (event.page ?? 'a page') : `"${event.query ?? ''}"`;
}

function value(metric: RawEvent['metric'], amount: number): string {
  if (metric === 'ctr') return `${(amount * 100).toFixed(2)}%`;
  if (metric === 'position') return amount.toFixed(1);
  return String(amount);
}

function steps(event: RawEvent): string[] {
  const stored = (event.evidence as Record<string, unknown>).steps;
  return Array.isArray(stored) ? stored.filter((step): step is string => typeof step === 'string').slice(0, 6) : [];
}

export async function fromEvent(context: ProjectContext, eventId: string): Promise<Result<Record<string, unknown> | null>> {
  const loaded = await context.deps.store.event(context.project.id, eventId);
  if (!loaded.ok) return loaded;
  if (loaded.value === null) return { ok: true, value: null };
  const parsed = rawEventSchema.safeParse(loaded.value);
  if (!parsed.success) return { ok: false, code: 'INVALID_EVENT' };
  const event = parsed.data;
  const verb = event.direction === 'decline' ? (event.metric === 'position' ? 'worsened' : 'declined') : 'improved';
  const change = `${METRIC[event.metric]} ${verb} for ${subject(event)}: ${value(event.metric, event.previous_value)} to `
    + `${value(event.metric, event.current_value)} (${event.current_start} to ${event.current_end} compared with ${event.baseline_start} to ${event.baseline_end}).`;
  const list = steps(event);
  return { ok: true, value: {
    source: 'performance_event', source_ref: event.id,
    title: `Investigate: ${METRIC[event.metric]} ${verb} for ${subject(event)}`.slice(0, 200),
    action: (list.length > 0 ? `Investigation steps:\n${list.map((step, index) => `${index + 1}. ${step}`).join('\n')}`
      : 'Review the alert evidence and record what you find.').slice(0, 2000),
    rationale: `${change} ${event.severity_basis} The cause is not known: the evidence shows what changed, not why.`.slice(0, 2000),
    evidence: [{ type: 'performance_event', id: event.id, label: change.slice(0, 200) }],
    page_display: event.scope === 'page' ? event.page : null,
    page_key: event.scope === 'page' ? event.page_key : null,
    priority: PRIORITY[event.severity], horizon: HORIZON[event.severity], effort: 'low',
    expected_outcome: 'The team knows which pages, queries or changes are involved and has decided what to do about them.',
    verification_method: 'Resolve the alert when the investigation is complete. Monitoring re-evaluates after each synchronization and clears the alert when the rule no longer fires.',
  } };
}
