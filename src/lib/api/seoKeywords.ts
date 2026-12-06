// Saved keyword and tag rules (pure). The database checks the same rules; these give an answer before a request.

const TAG = /^[a-z0-9][a-z0-9 _-]{0,29}$/;
export const MAX_TAGS = 10;

/** The stored form of a keyword: lower case, single spaces, trimmed. */
export function normalizeKeyword(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

export const normalizeTag = (value: string) => value.replace(/\s+/g, ' ').trim().toLowerCase();
export const validTag = (value: string) => TAG.test(value);

/** Parses comma-separated tags into normalized, unique tags; returns an error text for invalid input. */
export function parseTags(text: string): { tags: string[]; error: string | null } {
  const tags = [...new Set(text.split(',').map(normalizeTag).filter(Boolean))];
  if (tags.length > MAX_TAGS) return { tags, error: `Use at most ${MAX_TAGS} tags.` };
  const bad = tags.find((tag) => !validTag(tag));
  return { tags, error: bad ? `"${bad}" is not a valid tag: use up to 30 lowercase letters, digits, spaces, "-" or "_".` : null };
}
