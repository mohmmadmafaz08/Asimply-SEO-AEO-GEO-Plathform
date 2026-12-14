// Parses Google's official Search Status Dashboard feed (https://status.search.google.com/incidents.json) into update
// records (pure). Only this official source is ingested: nothing is inferred from industry reports or speculation.
// Each incident is validated on its own; a malformed one is skipped and counted, never trusted. Classification uses
// the affected product Google names (Ranking, Crawling, Indexing, Serving) and, for Ranking, the announcement title.
import { z } from 'zod';

export const UPDATES_SOURCE = 'google_search_status';
export const FEED_URL = 'https://status.search.google.com/incidents.json';
const SOURCE_BASE = 'https://status.search.google.com/';

/** Google's product ids on the dashboard (products.json); titles are checked too in case ids change. */
const PRODUCTS: Record<string, string> = {
  rGHU1u87FJnkP6W2GwMi: 'Ranking', QAVfsAEBQ159b2mEWBYF: 'Crawling', DRyTdKyPd41QXD2hnncp: 'Indexing', pKUD9XkLn3TBLquSpQMD: 'Serving',
};

export type UpdateKind = 'core_update' | 'spam_update' | 'ranking_update' | 'discover_update' | 'crawling_incident' | 'indexing_incident'
  | 'serving_incident' | 'other_incident';

const isoTime = z.string().max(40).refine((value) => !Number.isNaN(Date.parse(value)), 'not a timestamp');
const post = z.object({ when: isoTime.optional(), created: isoTime.optional(), text: z.string().max(20_000).optional(),
  status: z.string().max(60).optional() }).passthrough();

const incidentSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{4,64}$/),
  number: z.string().max(40).optional(),
  begin: isoTime,
  end: isoTime.optional().nullable(),
  created: isoTime.optional(),
  modified: isoTime.optional(),
  external_desc: z.string().min(1).max(2000),
  updates: z.array(post).max(200).optional().default([]),
  status_impact: z.string().max(60).optional(),
  severity: z.string().max(20).optional(),
  service_key: z.string().max(64).optional(),
  service_name: z.string().max(120).optional(),
  affected_products: z.array(z.object({ title: z.string().max(120).optional(), id: z.string().max(64).optional() }).passthrough())
    .max(20).optional().default([]),
}).passthrough();

export type UpdateItem = {
  external_id: string; kind: UpdateKind; title: string; summary: string | null; posts: { at: string; status: string | null; text: string }[];
  status: 'ongoing' | 'completed'; severity: 'low' | 'medium' | 'high' | null; status_impact: string | null; products: string[];
  started_at: string; ended_at: string | null; start_date: string; end_date: string | null; source_url: string; docs_url: string | null;
  source_created_at: string | null; source_modified_at: string | null;
};

const PACIFIC = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' });

/** The Pacific-time calendar date of an instant (Search Console reports days in Pacific time). */
export function pacificDate(iso: string): string {
  return PACIFIC.format(new Date(iso));
}

function products(incident: z.infer<typeof incidentSchema>): string[] {
  const names = new Set<string>();
  for (const product of incident.affected_products) {
    const name = (product.id && PRODUCTS[product.id]) || product.title;
    if (name) names.add(name.slice(0, 60));
  }
  if (names.size === 0 && incident.service_name) names.add(incident.service_name.slice(0, 60));
  return [...names].slice(0, 10);
}

export function classify(title: string, productNames: string[]): UpdateKind {
  if (productNames.includes('Ranking')) {
    if (/\bcore update\b/i.test(title)) return 'core_update';
    if (/\bspam update\b/i.test(title)) return 'spam_update';
    if (/\bdiscover\b/i.test(title)) return 'discover_update';
    return 'ranking_update';
  }
  if (productNames.includes('Crawling')) return 'crawling_incident';
  if (productNames.includes('Indexing')) return 'indexing_incident';
  if (productNames.includes('Serving')) return 'serving_incident';
  return 'other_incident';
}

const LINK = /<\s*(https?:\/\/[^\s<>]{1,500})\s*>/g;

/** Plain text of a post: links written as <url> keep their address, any other markup is removed. */
export function plainText(text: string, max: number): string {
  return text.replace(LINK, '$1').replace(/<[^>]*>/g, ' ').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ')
    .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim().slice(0, max);
}

/** The first documentation link on a Google domain in the posts (earliest first). */
export function docsLink(texts: string[]): string | null {
  for (const text of texts) {
    for (const match of text.matchAll(LINK)) {
      try {
        const url = new URL(match[1]);
        if (url.protocol === 'https:' && (url.hostname === 'google.com' || url.hostname.endsWith('.google.com'))) return url.toString().slice(0, 500);
      } catch {
        // not a URL: ignored
      }
    }
  }
  return null;
}

function severityOf(value: string | undefined): UpdateItem['severity'] {
  return value === 'low' || value === 'medium' || value === 'high' ? value : null;
}

function toItem(incident: z.infer<typeof incidentSchema>): UpdateItem {
  const ordered = [...incident.updates].map((entry) => ({ at: entry.when ?? entry.created ?? incident.begin, status: entry.status ?? null,
    raw: entry.text ?? '' })).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const names = products(incident);
  const title = plainText(incident.external_desc, 300);
  const ended = incident.end ? new Date(incident.end).toISOString() : null;
  const started = new Date(incident.begin).toISOString();
  return {
    external_id: incident.id,
    kind: classify(title, names),
    title,
    summary: ordered.length > 0 ? plainText(ordered[0].raw, 2000) || null : null,
    posts: ordered.slice(-30).map((entry) => ({ at: new Date(entry.at).toISOString(), status: entry.status && /^[A-Z_]{1,40}$/.test(entry.status) ? entry.status : null,
      text: plainText(entry.raw, 1000) })),
    status: ended ? 'completed' : 'ongoing',
    severity: severityOf(incident.severity),
    status_impact: incident.status_impact && /^[A-Z_]{1,40}$/.test(incident.status_impact) ? incident.status_impact : null,
    products: names,
    started_at: started,
    ended_at: ended,
    start_date: pacificDate(started),
    // An incident whose recorded end precedes its start (seen on short incidents) ends on its start day.
    end_date: ended ? [pacificDate(started), pacificDate(ended)].sort().at(-1)! : null,
    source_url: `${SOURCE_BASE}incidents/${incident.id}`,
    docs_url: docsLink(ordered.map((entry) => entry.raw)),
    source_created_at: incident.created ? new Date(incident.created).toISOString() : null,
    source_modified_at: incident.modified ? new Date(incident.modified).toISOString() : null,
  };
}

export type ParsedFeed = { items: UpdateItem[]; skipped: number };

/** Throws FeedFormatError when the document is not a list or no incident is valid (the format changed). */
export class FeedFormatError extends Error {}

export function parseFeed(json: unknown): ParsedFeed {
  if (!Array.isArray(json)) throw new FeedFormatError('The feed is not a list of incidents.');
  const items: UpdateItem[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  for (const entry of json.slice(0, 500)) {
    const parsed = incidentSchema.safeParse(entry);
    if (!parsed.success || seen.has(parsed.data.id)) {
      skipped += 1;
      continue;
    }
    seen.add(parsed.data.id);
    items.push(toItem(parsed.data));
  }
  if (json.length > 0 && items.length === 0) throw new FeedFormatError('No incident in the feed has the expected format.');
  return { items, skipped };
}

/** A content hash over every stored field except observation times, so an unchanged announcement is not a revision. */
export async function contentHash(item: UpdateItem): Promise<string> {
  const canonical = JSON.stringify([item.external_id, item.kind, item.title, item.summary, item.posts, item.status, item.severity,
    item.status_impact, item.products, item.started_at, item.ended_at, item.docs_url]);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
