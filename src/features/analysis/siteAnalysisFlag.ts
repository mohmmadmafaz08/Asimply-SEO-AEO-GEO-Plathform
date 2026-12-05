/**
 * Full-site analysis in the normal workflow (M4.9): shown only in a build with VITE_SITE_ANALYSIS=local. The server
 * enforces its own switch (start-analysis refuses full-site runs unless enabled against a local stack), so this flag
 * only decides whether the button is offered. Off by default and in production builds.
 */
const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;

export const siteAnalysisOffered = env?.VITE_SITE_ANALYSIS === 'local';