// The part every executable task shares (M6): which field changes, on which page, and how it is verified.
export type ActionType = 'set_seo_title' | 'set_meta_description';
export const FIELD_TEXT: Record<ActionType, string> = { set_seo_title: 'SEO title', set_meta_description: 'meta description' };
export const HTTP_URL = /^https?:\/\//;

/** The fixed outcome and verification of an executable task: a change on the live page, never a ranking claim. */
export function executable(actionType: ActionType, targetUrl: string): Record<string, unknown> {
  const field = FIELD_TEXT[actionType];
  return { action_type: actionType, target_url: targetUrl.slice(0, 2048), effort: 'low',
    expected_outcome: `The page's ${field} in WordPress is the approved text, and the live page shows it.`,
    verification_method: `After applying, Asimply re-reads the public page and compares its ${field} with the approved text. This shows the change is live; it does not show rankings or clicks.` };
}
