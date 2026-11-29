// Firecrawl documents `creditsUsed` on batch, crawl and search responses. For a single
// scrape we only record a figure if the response actually contains one; otherwise the
// credits stay unknown (NULL) rather than being estimated.
export function reportedCredits(payload: unknown): number | null {
  const candidates: unknown[] = [];
  if (payload && typeof payload === 'object') {
    const root = payload as Record<string, unknown>;
    candidates.push(root.creditsUsed);
    const data = root.data;
    if (data && typeof data === 'object') {
      const metadata = (data as Record<string, unknown>).metadata;
      if (metadata && typeof metadata === 'object') {
        candidates.push((metadata as Record<string, unknown>).creditsUsed);
        candidates.push((metadata as Record<string, unknown>).credits_used);
      }
    }
  }
  const value = candidates.find(
    (candidate) => typeof candidate === 'number' && Number.isFinite(candidate) && candidate >= 0,
  );
  return typeof value === 'number' ? value : null;
}
