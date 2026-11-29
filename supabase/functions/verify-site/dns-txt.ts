import { z } from 'npm:zod@4.6.7';
import { DnsLookupError } from './ownership-check.ts';

const DNS_TIMEOUT_MS = 8_000;
const MAX_DNS_RESPONSE_BYTES = 64 * 1024;
const TXT_RECORD_TYPE = 16;
const NXDOMAIN = 3;

const dohResponseSchema = z.object({
  Status: z.number().int(),
  Answer: z.array(z.object({ type: z.number().int(), data: z.string() })).optional(),
});

// TXT data arrives as one or more quoted character-strings: "part1" "part2".
function joinCharacterStrings(data: string): string {
  const parts = [...data.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((match) => match[1].replace(/\\(.)/g, '$1'));
  return parts.length > 0 ? parts.join('') : data;
}

export async function resolveTxtOverHttps(name: string): Promise<string[]> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), DNS_TIMEOUT_MS);
  try {
    let body: string;
    try {
      const response = await fetch(
        `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=TXT`,
        { headers: { accept: 'application/dns-json' }, signal: controller.signal },
      );
      if (!response.ok) {
        await response.body?.cancel();
        throw new DnsLookupError(`DNS resolver returned HTTP ${response.status}`);
      }
      body = await response.text();
    } catch (error) {
      if (error instanceof DnsLookupError) throw error;
      throw new DnsLookupError('DNS resolver request failed');
    }
    if (body.length > MAX_DNS_RESPONSE_BYTES) throw new DnsLookupError('DNS response exceeded the size limit');

    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      throw new DnsLookupError('DNS resolver returned invalid JSON');
    }
    const parsed = dohResponseSchema.safeParse(json);
    if (!parsed.success) throw new DnsLookupError('DNS resolver returned an unexpected response');
    if (parsed.data.Status === NXDOMAIN) return [];
    if (parsed.data.Status !== 0) throw new DnsLookupError(`DNS lookup failed with status ${parsed.data.Status}`);
    return (parsed.data.Answer ?? [])
      .filter((answer) => answer.type === TXT_RECORD_TYPE)
      .map((answer) => joinCharacterStrings(answer.data));
  } finally {
    clearTimeout(timeout);
  }
}
