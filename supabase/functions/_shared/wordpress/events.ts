// Inngest events of the WordPress action engine. Payloads carry ids only; the worker loads everything else itself.
import { z } from 'zod';

export const WP_WRITE_EVENT = 'asimply/wp.write.requested';
export const WP_VERIFY_EVENT = 'asimply/wp.verify.requested';

export const writeEventSchema = z.object({ operationKey: z.string().regex(/^[a-z0-9:_-]{8,120}$/), taskId: z.string().uuid(), projectId: z.string().uuid() });
export const verifyEventSchema = z.object({ taskId: z.string().uuid(), projectId: z.string().uuid(), appliedAt: z.string().min(10).max(40) });

export const wpWriteEvent = (data: z.infer<typeof writeEventSchema>) => ({ name: WP_WRITE_EVENT, data });
export const wpVerifyEvent = (data: z.infer<typeof verifyEventSchema>) => ({ name: WP_VERIFY_EVENT, data });
