import { Link } from 'react-router-dom';
import type { Contributor, EventDetail } from '@/src/lib/api/monitoringSchemas';
import { formatDateTime } from '@/src/lib/utils';
import { auditPath } from '@/src/features/audit/auditParams';
import { DetailSection } from '@/src/features/audit/components/primitives';
import { projectPath } from '@/src/features/workspace/sections';
import { formatCount, formatPosition } from '../../format';
import type { SeoView } from '../../view';

type Event = EventDetail['event'];
type Kind = 'page' | 'query' | 'device' | 'country';

const signed = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${formatCount(Math.abs(value))}`;

function ContributorList({ view, kind, rows, title }: { view: SeoView; kind: Kind; rows: Contributor[]; title: string }) {
  if (rows.length === 0) return null;
  const open = (row: Contributor) => {
    if (kind === 'query' && row.key) view.update({ event: null, query: row.key });
    if (kind === 'page' && row.page_key) view.update({ event: null, page: row.page_key });
  };
  const clickable = kind === 'query' || kind === 'page';
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-primary">{title}</p>
      <ul className="divide-y divide-line rounded-lg border border-line text-xs">
        {rows.map((row, index) => {
          const body = (
            <>
              <span className={kind === 'page' ? 'block break-all font-mono text-primary' : 'block break-words text-primary'}>
                {row.label ?? '(not reported)'} <span className="font-sans text-muted">· {row.side === 'decline' ? 'lost' : 'gained'}</span>
              </span>
              <span className="block tabular-nums text-secondary">
                Clicks {formatCount(row.previous.clicks)} → {formatCount(row.current.clicks)} ({signed((row.current.clicks ?? 0) - (row.previous.clicks ?? 0))})
                {' · '}impressions {formatCount(row.previous.impressions)} → {formatCount(row.current.impressions)}
                {' · '}position {formatPosition(row.previous.position)} → {formatPosition(row.current.position)}
              </span>
            </>
          );
          return (
            <li key={`${row.side}:${row.key ?? index}`}>
              {clickable ? <button type="button" onClick={() => open(row)} className="block w-full space-y-0.5 px-3 py-2 text-left hover:bg-subtle">{body}</button>
                : <div className="space-y-0.5 px-3 py-2">{body}</div>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The measured facts collected at detection. They show what changed and where; none of them is a cause. */
export function EventEvidence({ view, event }: { view: SeoView; event: Event }) {
  const evidence = event.evidence;
  const contributors = evidence.pages.length + evidence.queries.length + evidence.devices.length + evidence.countries.length;
  return (
    <>
      <DetailSection title="Where the change is">
        {contributors === 0 ? <p className="text-sm text-secondary">No page, query, device or country rows were available for these weeks.</p> : (
          <div className="space-y-4">
            <ContributorList view={view} kind="page" rows={evidence.pages} title={event.scope === 'query' ? 'Landing pages for this query' : 'Pages'} />
            <ContributorList view={view} kind="query" rows={evidence.queries} title={event.scope === 'page' ? 'Queries for this page' : 'Queries'} />
            <ContributorList view={view} kind="device" rows={evidence.devices} title="Devices" />
            <ContributorList view={view} kind="country" rows={evidence.countries} title="Countries" />
          </div>
        )}
        {evidence.notes.length > 0 && (
          <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted">{evidence.notes.map((note) => <li key={note}>{note}</li>)}</ul>
        )}
      </DetailSection>
      <DetailSection title="Indexing observations">
        {evidence.inspections.length === 0 ? <p className="text-sm text-secondary">No Google URL Inspection result exists for the affected pages. An editor can inspect a page from its detail.</p> : (
          <ul className="space-y-1 text-xs text-secondary">
            {evidence.inspections.map((row, index) => (
              <li key={`${row.page_key ?? index}`}><span className="break-all font-mono text-primary">{row.page}</span>: {row.verdict ?? 'no verdict'}
                {row.coverage_state ? ` · ${row.coverage_state}` : ''}{row.inspected_at ? ` · inspected ${formatDateTime(row.inspected_at)}` : ''}</li>
            ))}
          </ul>
        )}
      </DetailSection>
      <DetailSection title="Website Audit findings on affected pages">
        {evidence.findings.length === 0 ? <p className="text-sm text-secondary">The latest audit has no findings on the affected pages, or the pages were not audited.</p> : (
          <ul className="space-y-1 text-xs">
            {evidence.findings.map((finding) => (
              <li key={finding.id}>
                <Link to={auditPath(view.projectId, 'issues', { runId: finding.run_id, findingId: finding.id })} className="text-accent hover:underline">{finding.title}</Link>
                <span className="text-secondary"> ({finding.severity}) · <span className="break-all font-mono">{finding.page}</span></span>
              </li>
            ))}
          </ul>
        )}
      </DetailSection>
      <DetailSection title="Website changes recorded by Asimply">
        {evidence.website_changes.length === 0 ? <p className="text-sm text-secondary">Asimply applied no change to the affected pages from a week before the baseline until detection. Changes made outside Asimply are not visible here.</p> : (
          <ul className="space-y-1 text-xs">
            {evidence.website_changes.map((change) => (
              <li key={`${change.task_id}:${change.at}`}>
                <Link to={`${projectPath(view.projectId, 'action-plan')}?task=${change.task_id}`} className="text-accent hover:underline">{change.title}</Link>
                <span className="text-secondary"> · {change.event === 'rolled_back' ? 'rolled back' : 'applied'}{change.at ? ` ${formatDateTime(change.at)}` : ''}</span>
              </li>
            ))}
          </ul>
        )}
      </DetailSection>
    </>
  );
}
