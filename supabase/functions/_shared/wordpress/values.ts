// Proposed SEO titles and meta descriptions (M6 §11 "Values"). Refusals are the same rules as
// wp_internal.value_problem in the database, which checks again; warnings need review but never refuse.

export type SeoField = 'title' | 'description';
export type ValueWarning = { code: string; message: string };

export const VALUE_LIMITS: Record<SeoField, { max: number; guide: readonly [number, number] }> = {
  title: { max: 300, guide: [30, 60] },
  description: { max: 1000, guide: [120, 160] },
};

export const FIELD_NAMES: Record<SeoField, string> = { title: 'SEO title', description: 'meta description' };

const CONTROL = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/;
const HTML_TAG = /<\/?[A-Za-z][^>]*>/;
const TEMPLATE = /%%[^%\s]+%%|%[A-Za-z_][A-Za-z0-9_]*%/;

export type ValueProblem = 'EMPTY' | 'TOO_LONG' | 'CONTROL_CHARACTERS' | 'HTML_NOT_ALLOWED' | 'TEMPLATE_VARIABLE' | 'UNCHANGED';

export const PROBLEM_MESSAGES: Record<ValueProblem, string> = {
  EMPTY: 'Enter a value.',
  TOO_LONG: 'The value is too long.',
  CONTROL_CHARACTERS: 'Remove line breaks and other control characters.',
  HTML_NOT_ALLOWED: 'Remove the HTML: WordPress would show it as text.',
  TEMPLATE_VARIABLE: 'Remove template variables (such as %%title%%) and write the final text.',
  UNCHANGED: 'The value is the same as the current value.',
};

/** The form that is stored and compared: trimmed, Unicode NFC. Inner spacing is kept as written. */
export function normalizeValue(value: string): string {
  return value.trim().normalize('NFC');
}

export const characterCount = (value: string) => [...value].length;

/** The first hard refusal, or null. current: the value WordPress holds now (refuses an unchanged value). */
export function valueProblem(field: SeoField, value: string, current: string | null): ValueProblem | null {
  if (value.trim() === '') return 'EMPTY';
  if (characterCount(value) > VALUE_LIMITS[field].max) return 'TOO_LONG';
  if (CONTROL.test(value)) return 'CONTROL_CHARACTERS';
  if (HTML_TAG.test(value) || value.includes('<!--')) return 'HTML_NOT_ALLOWED';
  if (TEMPLATE.test(value)) return 'TEMPLATE_VARIABLE';
  if (current !== null && value === current) return 'UNCHANGED';
  return null;
}

/** Warnings for review: length outside the guide range, and the same value on other pages in the latest audit. */
export function valueWarnings(field: SeoField, value: string, duplicatePages: number): ValueWarning[] {
  const warnings: ValueWarning[] = [];
  const { guide } = VALUE_LIMITS[field];
  const length = characterCount(value);
  if (length < guide[0]) {
    warnings.push({ code: 'SHORTER_THAN_GUIDE', message: `${length} characters: shorter than the usual ${guide[0]}–${guide[1]} for a ${FIELD_NAMES[field]}.` });
  } else if (length > guide[1]) {
    warnings.push({ code: 'LONGER_THAN_GUIDE', message: `${length} characters: longer than the usual ${guide[0]}–${guide[1]}; search engines may shorten it.` });
  }
  if (duplicatePages > 0) {
    warnings.push({ code: 'DUPLICATE_IN_AUDIT', message: `${duplicatePages === 1 ? 'Another page has' : `${duplicatePages} other pages have`} the same ${FIELD_NAMES[field]} in the latest Website Audit.` });
  }
  return warnings;
}
