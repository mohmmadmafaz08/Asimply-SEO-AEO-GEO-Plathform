// The engine's view of public.seo_monitoring_inputs (validated with zod before use).
import { z } from 'zod';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const count = z.number().int().nonnegative();

export const siteDaySchema = z.object({
  date: day,
  fetched: z.boolean(),
  clicks: count.nullable(),
  impressions: count.nullable(),
  position: z.number().positive().nullable(),
});

export const subjectDaySchema = z.object({
  date: day,
  clicks: count,
  impressions: count,
  position: z.number().positive().nullable(),
});

export const subjectSchema = z.object({
  scope: z.enum(['query', 'page']),
  key: z.string().regex(/^[0-9a-f]{64}$/),
  monitored: z.boolean(),
  query: z.string().nullable(),
  page: z.string().nullable(),
  days: z.array(subjectDaySchema),
});

const coverageDaySchema = z.object({ date: day, truncated: z.boolean() });

export const monitoringInputsSchema = z.object({
  settings: z.object({ enabled: z.boolean(), frequency: z.string(), thresholds: z.unknown() }).nullable(),
  site: z.array(siteDaySchema),
  coverage: z.object({ query: z.array(coverageDaySchema).optional(), page: z.array(coverageDaySchema).optional() }),
  subjects: z.array(subjectSchema),
});

export type SiteDay = z.infer<typeof siteDaySchema>;
export type SubjectDay = z.infer<typeof subjectDaySchema>;
export type Subject = z.infer<typeof subjectSchema>;
export type MonitoringInputs = z.infer<typeof monitoringInputsSchema>;
