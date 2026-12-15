import type { HopFetcher, HopRequest } from '../../supabase/functions/_shared/competitors/fetch.ts';
import type { Clock } from '../../supabase/functions/_shared/competitors/gate.ts';
import { OutboundError, type OutboundErrorCode } from '../../supabase/functions/_shared/outbound.ts';

// A fake competitor website for crawl tests: routes by exact URL, a virtual clock that only moves when the crawl waits or
// a request takes time, and a log of every request with its start and end. No network.

export type FakeRoute = {
  status?: number;
  contentType?: string | null;
  body?: string;
  redirect?: string;
  /** The outbound client refused the redirect target (another domain). */
  offsite?: boolean;
  error?: OutboundErrorCode;
  latencyMs?: number;
};

export type RequestLog = { url: string; start: number; end: number; request: HopRequest };

export function fakeSite(routes: Record<string, FakeRoute>, startAt = 1_750_000_000_000) {
  const state = { time: startAt };
  const log: RequestLog[] = [];
  const sleeps: number[] = [];
  const clock: Clock = {
    now: () => state.time,
    sleep: async (ms) => {
      sleeps.push(ms);
      state.time += ms;
    },
  };
  const fetcher: HopFetcher = async (url, request) => {
    const start = state.time;
    const route = routes[url];
    const latency = route?.error === 'WEBSITE_TIMEOUT' ? request.timeoutMs : route?.latencyMs ?? 100;
    state.time += latency;
    log.push({ url, start, end: state.time, request });
    if (!route) return { kind: 'response', status: 404, headers: new Headers({ 'content-type': 'text/html' }), body: new Uint8Array() };
    if (route.error) throw new OutboundError(route.error, 'fake failure');
    if (route.redirect) return { kind: 'redirect', status: 301, location: route.redirect };
    if (route.offsite) return { kind: 'offsite_redirect', status: 302 };
    const headers = new Headers();
    const contentType = route.contentType === undefined ? 'text/html; charset=utf-8' : route.contentType;
    if (contentType) headers.set('content-type', contentType);
    return { kind: 'response', status: route.status ?? 200, headers, body: new TextEncoder().encode(route.body ?? '') };
  };
  return { clock, fetcher, log, sleeps, requested: () => log.map((entry) => entry.url) };
}

export const sitemapXml = (...locs: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${
    locs.map((loc) => `<url><loc>${loc}</loc></url>`).join('')}</urlset>`;

export type PageSpec = {
  title?: string;
  description?: string;
  h1?: string;
  h2?: string[];
  faq?: string[];
  jsonLd?: Record<string, unknown>;
};

export function pageHtml(spec: PageSpec): string {
  const head = [
    spec.title ? `<title>${spec.title}</title>` : '',
    spec.description ? `<meta name="description" content="${spec.description}">` : '',
    spec.jsonLd ? `<script type="application/ld+json">${JSON.stringify(spec.jsonLd)}</script>` : '',
  ].join('');
  const faq = spec.faq?.length
    ? `<section><h2>Frequently asked questions</h2>${spec.faq.map((q) => `<h3>${q}</h3><p>An answer to this question.</p>`).join('')}</section>`
    : '';
  return `<!doctype html><html lang="en"><head>${head}</head><body><nav><h2>Menu</h2></nav><main>`
    + `${spec.h1 ? `<h1>${spec.h1}</h1>` : ''}${(spec.h2 ?? []).map((text) => `<h2>${text}</h2><p>Some words here.</p>`).join('')}`
    + `${faq}</main><footer><p>© 2025 Rival Studio</p><h2>Footer links</h2></footer></body></html>`;
}
