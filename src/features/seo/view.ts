import type { SeoScope } from '@/src/lib/api/seoApi';
import type { SeoStatus } from '@/src/lib/api/seoSchemas';
import type { SeoSearch, SeoSearchChange, SeoTabId } from './seoParams';
import { addDays, reportingRange } from './dateRange';

/** What every SEO tab receives from the page: who is looking, what is connected, and the URL state. */
export type SeoView = {
  projectId: string;
  organizationId: string;
  canEdit: boolean;
  status: SeoStatus;
  /** Null while unknown; false when the server has no Google OAuth configuration. */
  configured: boolean | null;
  search: SeoSearch;
  update: (change: SeoSearchChange) => void;
  onConnect: () => void;
  /** Web search over the selected range; null when no web data has been collected. */
  webScope: SeoScope | null;
  /** The selected search type (Search Performance); null when that type has no data. */
  typeScope: SeoScope | null;
  href: (tab: SeoTabId, extra?: SeoSearchChange) => string;
};

export function isConnected(status: SeoStatus): boolean {
  return status.connection?.status === 'active';
}

export function hasSearchData(view: SeoView): boolean {
  return view.webScope !== null;
}

/**
 * The web scope, or (for lists that also hold audit pages or saved keywords) the selected range ending three days
 * ago. With no collected data every Search Console metric in that range is null and is shown as "—", never 0.
 */
export function listScope(view: SeoView, today: Date = new Date()): SeoScope {
  if (view.webScope) return view.webScope;
  const end = addDays(today.toISOString().slice(0, 10), -3);
  return { searchType: 'web', range: reportingRange(end, view.search.days, false) };
}

/** One line on why Search Console metrics are missing from a list, or null when they are available. */
export function searchDataReason(view: SeoView): string | null {
  if (view.webScope) return null;
  const connection = view.status.connection;
  if (view.configured === false && (!connection || connection.status === 'disconnected')) {
    return 'Search Console is not configured on this server, so clicks, impressions, CTR and position are not available.';
  }
  if (!connection || connection.status === 'disconnected') return 'Search Console is not connected, so clicks, impressions, CTR and position are not available.';
  if (connection.status === 'reauth_required') return 'Search Console needs to be reconnected; no Search Console data has been collected.';
  if (connection.status === 'authorized') return 'No Search Console property is selected yet.';
  return 'No final Search Console day has been collected yet.';
}
