import { Notice } from '@/src/components/shared/Notice';
import { EmptyState } from '@/src/components/shared/States';
import { StatusText } from '@/src/components/shared/Dot';
import type { CompetitorReport, ReportSite, Topic, TopicCell } from '@/src/lib/api/competitorSchemas';
import { formatDateTime } from '@/src/lib/utils';
import { errorMessage } from '@/src/features/audit/useAudit';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { Segmented, ToggleChip } from '@/src/features/seo/components/primitives';
import { PositioningList } from '../components/PositioningList';
import { Quotes } from '../components/Quotes';
import { type MatrixRow, SiteMatrix } from '../components/SiteMatrix';
import { COMPARE_VIEWS, type CompareView } from '../competitorParams';
import { ANSWER_LABELS, coverageText, STATE_HELP, STATE_LABELS, STATE_TONES, technicalText } from '../format';
import { useCompetitorReport } from '../useCompetitors';
import type { CompetitorView } from '../view';

const VIEW_LABELS: Record<CompareView, string> = { topics: 'Services and topics', positioning: 'Positioning', questions: 'Questions', technical: 'Technical' };
const TOPIC_GROUPS: { kind: Topic['kind']; title: string; description: string }[] = [
  { kind: 'offering', title: 'Your services', description: 'The products and services in your business context.' },
  { kind: 'related', title: 'Related topics', description: 'Topics on competitor service pages that share words with your services. Some may not fit your business.' },
  { kind: 'other', title: 'Other topics', description: 'Seen on competitor service pages with no link to your business context. Shown for completeness, not as a suggestion.' },
];

const State = ({ cell }: { cell: TopicCell | undefined }) => (cell
  ? <span title={STATE_HELP[cell.state]}><StatusText tone={STATE_TONES[cell.state]}>{STATE_LABELS[cell.state]}</StatusText></span> : <span className="text-muted">—</span>);

function topicRow(topic: Topic, shown: Set<string>): MatrixRow {
  const cells = topic.competitors.filter((cell) => shown.has(cell.id));
  const quotes = [...topic.own.quotes.slice(0, 1), ...cells.flatMap((cell) => cell.quotes.slice(0, 1))];
  return {
    key: topic.key, title: topic.label, note: topic.relevance,
    cell: (id) => <State cell={id === 'own' ? topic.own : cells.find((cell) => cell.id === id)} />,
    evidence: quotes.length > 0 && (
      <details className="text-sm"><summary className="w-fit text-xs font-medium text-accent hover:underline">Evidence<span className="sr-only"> for {topic.label}</span> ({quotes.length})</summary>
        <div className="mt-2"><Quotes items={quotes} label={`Evidence for ${topic.label}`} /></div></details>
    ),
  };
}

function Topics({ report, sites, shown }: { report: CompetitorReport; sites: ReportSite[]; shown: Set<string> }) {
  const groups = TOPIC_GROUPS.map((group) => ({ ...group, rows: report.topics.filter((topic) => topic.kind === group.kind
    && (topic.kind === 'offering' || topic.competitors.some((cell) => shown.has(cell.id) && (cell.state === 'dedicated' || cell.state === 'mentioned')))) }))
    .filter((group) => group.rows.length > 0);
  if (groups.length === 0) return <p className="text-sm text-secondary">No service or topic was recognised on the inspected pages.</p>;
  return (
    <div className="space-y-8">
      <dl className="flex flex-col gap-x-5 gap-y-1 text-xs text-secondary lg:flex-row lg:flex-wrap">
        {(['dedicated', 'mentioned', 'not_found', 'uncertain'] as const).map((state) => (
          <div key={state} className="flex items-baseline gap-1.5"><dt className="shrink-0"><StatusText tone={STATE_TONES[state]}>{STATE_LABELS[state]}</StatusText></dt><dd>{STATE_HELP[state]}</dd></div>
        ))}
      </dl>
      {groups.map((group) => (
        <section key={group.kind} aria-label={group.title} className="space-y-3">
          <div><h3 className="text-sm font-semibold text-primary">{group.title}</h3><p className="text-sm text-secondary">{group.description}</p></div>
          <SiteMatrix caption={group.title} rowLabel="Topic" sites={sites} rows={group.rows.map((topic) => topicRow(topic, shown))} />
        </section>
      ))}
    </div>
  );
}

function Questions({ report, shown }: { report: CompetitorReport; shown: Set<string> }) {
  const rows = report.questions.map((item) => ({ ...item, asked_by: item.asked_by.filter((quote) => quote.competitor_id !== null && shown.has(quote.competitor_id)) }))
    .filter((item) => item.asked_by.length > 0);
  if (rows.length === 0) return <p className="text-sm text-secondary">No question was found in the headings and FAQ sections of the inspected competitor pages.</p>;
  return (
    <div className="space-y-3">
      <p className="text-sm text-secondary">Questions that competitor pages ask in headings and FAQ sections. They are not measured searches.</p>
      <ul className="divide-y divide-line rounded-lg border border-line">
        {rows.map((item) => (
          <li key={item.key} className="space-y-1.5 px-4 py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <p className="min-w-0 break-words text-sm font-medium text-primary">{item.question}</p>
              <StatusText tone={item.own === 'answered' ? 'success' : 'neutral'}>{ANSWER_LABELS[item.own]}</StatusText>
            </div>
            <p className="text-xs text-muted">{item.offering ? `About ${item.offering}` : item.kind === 'decision' ? 'About price, process or support' : 'General'} · asked by {[...new Set(item.asked_by.map((quote) => quote.domain))].join(', ')}</p>
            <details><summary className="w-fit text-xs font-medium text-accent hover:underline">Evidence<span className="sr-only"> for {item.question}</span></summary>
              <div className="mt-2"><Quotes items={item.asked_by} label="Where it is asked" /></div></details>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Technical({ report, sites }: { report: CompetitorReport; sites: ReportSite[] }) {
  if (report.technical.length === 0) return <p className="text-sm text-secondary">No page could be read, so there is nothing to compare.</p>;
  return (
    <div className="space-y-3">
      <p className="text-sm text-secondary">
        The same checks on the same kind of small sample from every website: pages that pass, of the pages read. It is not a score, and a difference of a page or two means little.
        Your full results are in Website Audit.
      </p>
      <SiteMatrix caption="Technical checks" rowLabel="Check" sites={sites} rows={report.technical.map((row) => ({
        key: row.key, title: row.label, note: row.note,
        cell: (id) => <span className="tabular-nums">{technicalText(row.cells.find((cell) => cell.id === id)?.cell ?? null)}</span>,
      }))} />
    </div>
  );
}

function Comparison({ view, report }: { view: CompetitorView; report: CompetitorReport }) {
  const rivals = report.sites.filter((site) => !site.own);
  const selected = view.search.with.filter((id) => rivals.some((site) => site.id === id));
  const shown = new Set(selected.length > 0 ? selected : rivals.map((site) => site.id));
  const sites = report.sites.filter((site) => site.own || shown.has(site.id));
  const toggle = (id: string) => {
    const next = shown.has(id) ? [...shown].filter((item) => item !== id) : [...shown, id];
    view.update({ with: next.length === 0 || next.length === rivals.length ? null : next });
  };
  return (
    <div className="space-y-6">
      <div className="space-y-3">
        {rivals.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Competitors to compare">
            <span className="mr-1 text-xs text-muted">Compare with</span>
            {rivals.map((site) => <ToggleChip key={site.id} pressed={shown.has(site.id)} onClick={() => toggle(site.id)}>{site.name}</ToggleChip>)}
          </div>
        )}
        <Segmented label="Comparison area" value={view.search.compare} onChange={(compare) => view.update({ compare })}
          options={COMPARE_VIEWS.map((id) => ({ id, label: VIEW_LABELS[id] }))} />
        <p className="text-xs text-muted">Compared {formatDateTime(report.generated_at)} · rules {report.engine_version} · {sites.map((site) => `${site.own ? 'you' : site.name}: ${coverageText(site)}`).join(' | ')}</p>
      </div>
      {report.own_coverage.level !== 'complete' && <Notice role="note" tone="warning" title="Your own website was only partly seen">{report.own_coverage.detail}</Notice>}
      {view.search.compare === 'topics' ? <Topics report={report} sites={sites} shown={shown} />
        : view.search.compare === 'positioning' ? <PositioningList sites={sites} items={report.positioning} />
        : view.search.compare === 'questions' ? <Questions report={report} shown={shown} />
        : <Technical report={report} sites={sites} />}
    </div>
  );
}

/** Side by side: what the inspected pages of each website say. Absence is always "not seen", never "does not exist". */
export function ComparisonTab({ view }: { view: CompetitorView }) {
  const result = useCompetitorReport(view.projectId);
  if (result.isPending) return <InlineLoading label="Loading the comparison" />;
  if (result.isError) return <InlineError message={errorMessage(result.error, 'Could not load the comparison.')} onRetry={() => void result.refetch()} />;
  const report = result.data?.report;
  if (!report || !report.sites.some((site) => !site.own)) {
    return <EmptyState title="No comparison yet" description="Add a competitor and start an analysis. The comparison shows services, positioning, questions and technical basics side by side." />;
  }
  return <Comparison view={view} report={report} />;
}
