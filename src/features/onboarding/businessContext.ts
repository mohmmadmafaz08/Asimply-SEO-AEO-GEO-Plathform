import { z } from 'zod';
import type { BusinessContext } from '@/src/lib/types';

function splitValues(value: string): string[] {
  const seen = new Set<string>();
  return value
    .split(',')
    .map((item) => item.trim())
    .filter((item) => {
      if (!item) return false;
      const key = item.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function splitCompetitorValues(value: string): string[] {
  const seen = new Set<string>();
  return value
    .split(/[\n,]/)
    .map((item) => item.trim())
    .filter((item) => {
      if (!item) return false;
      const key = item.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function normalizeCompetitorUrl(value: string): string | null {
  const withProtocol = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  try {
    const url = new URL(withProtocol);
    if (
      (url.protocol !== 'http:' && url.protocol !== 'https:') ||
      !url.hostname.includes('.') ||
      url.username.length > 0 ||
      url.password.length > 0
    ) {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}

export const businessContextFormSchema = z.object({
  industry: z.string().trim().min(1, 'Enter your industry.'),
  targetLocations: z.string().trim().min(1, 'Enter at least one target location.'),
  productsServices: z.string().trim().min(1, 'Enter at least one product or service.'),
  targetAudience: z.string().trim().min(1, 'Enter your target audience.'),
  competitorUrls: z.string().optional(),
}).superRefine((values, context) => {
  if (splitValues(values.targetLocations).length === 0) {
    context.addIssue({
      code: 'custom',
      path: ['targetLocations'],
      message: 'Enter at least one target location.',
    });
  }
  if (splitValues(values.productsServices).length === 0) {
    context.addIssue({
      code: 'custom',
      path: ['productsServices'],
      message: 'Enter at least one product or service.',
    });
  }

  const competitors = splitCompetitorValues(values.competitorUrls ?? '');
  const normalizedCompetitors = competitors
    .map(normalizeCompetitorUrl)
    .filter((url): url is string => url !== null);
  if (new Set(normalizedCompetitors).size > 5) {
    context.addIssue({
      code: 'custom',
      path: ['competitorUrls'],
      message: 'Enter no more than five competitor URLs.',
    });
  }
  if (competitors.some((competitor) => !normalizeCompetitorUrl(competitor))) {
    context.addIssue({
      code: 'custom',
      path: ['competitorUrls'],
      message: 'Enter valid HTTP or HTTPS website URLs.',
    });
  }
});

export type BusinessContextFormValues = z.infer<typeof businessContextFormSchema>;

export function toBusinessContext(values: BusinessContextFormValues): BusinessContext {
  const competitorUrls = splitCompetitorValues(values.competitorUrls ?? '')
    .map(normalizeCompetitorUrl)
    .filter((url): url is string => url !== null);
  const uniqueCompetitors = [...new Set(competitorUrls)];

  return {
    industry: values.industry.trim(),
    targetLocations: splitValues(values.targetLocations),
    productsServices: splitValues(values.productsServices),
    targetAudience: values.targetAudience.trim(),
    competitorUrls: uniqueCompetitors,
  };
}
