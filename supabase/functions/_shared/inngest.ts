import { Inngest } from 'npm:inngest@4.27.0';

// Reads INNGEST_SIGNING_KEY (required in cloud mode; requests without a valid
// signature are rejected by serve()) and INNGEST_EVENT_KEY (needed to send events).
export const inngest = new Inngest({ id: 'asimply' });

export function inngestEventKeyConfigured(): boolean {
  return Boolean(Deno.env.get('INNGEST_EVENT_KEY')?.trim());
}
