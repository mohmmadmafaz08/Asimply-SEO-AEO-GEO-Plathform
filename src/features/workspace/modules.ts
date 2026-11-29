import type { SettingsTabId, WorkspaceSectionId } from './sections';

export type UnavailableModule = {
  title: string;
  description: string;
  /** What the module will contain once it is built. Plain description, no promises of outcomes. */
  willShow: string[];
  /** A real place the user can go now that is related to this module. */
  action: { label: string; section: WorkspaceSectionId; settingsTab?: SettingsTabId };
};

export type UnavailableModuleId =
  | 'audit' | 'seo' | 'aeo' | 'geo' | 'ai-visibility' | 'content' | 'action-plan' | 'reports';

export const UNAVAILABLE_MODULES: Record<UnavailableModuleId, UnavailableModule> = {
  audit: {
    title: 'Website Audit',
    description: 'Technical and on-page checks of your verified website.',
    willShow: [
      'Checks for status codes, titles, meta descriptions, headings and links',
      'The affected page for every finding, with a recommended fix',
      'Results saved per analysis run, so changes can be compared over time',
    ],
    action: { label: 'Extract homepage on Overview', section: 'overview' },
  },
  seo: {
    title: 'SEO Intelligence',
    description: 'Search performance and on-page SEO findings for this website.',
    willShow: [
      'Measured clicks, impressions and positions from Google Search Console, once connected',
      'On-page SEO findings from saved analysis runs',
      'Measured data kept separate from any estimates',
    ],
    action: { label: 'View integrations', section: 'settings', settingsTab: 'integrations' },
  },
  aeo: {
    title: 'AEO Intelligence',
    description: 'How clearly your pages answer the questions your audience asks.',
    willShow: [
      'Questions relevant to your business context and target audience',
      'Which pages answer them, and where answers are missing or unclear',
      'Structured data found on your pages',
    ],
    action: { label: 'Review business context', section: 'settings', settingsTab: 'business-context' },
  },
  geo: {
    title: 'GEO Intelligence',
    description: 'How your brand and pages appear in AI-generated answers.',
    willShow: [
      'Mentions and citations found in sampled AI answers',
      'Every result labelled as an estimate, with date, provider, model, prompt and sample count',
      'Sources that AI answers cite for your topics',
    ],
    action: { label: 'Review business context', section: 'settings', settingsTab: 'business-context' },
  },
  'ai-visibility': {
    title: 'AI Visibility',
    description: 'Sampled prompt tests across AI providers.',
    willShow: [
      'Prompts based on your products, services and target locations',
      'Per-provider and per-model results, each labelled as an estimate',
      'Sample counts and run dates for every result',
    ],
    action: { label: 'Review business context', section: 'settings', settingsTab: 'business-context' },
  },
  content: {
    title: 'Content Intelligence',
    description: 'Content gaps and briefs based on your business context.',
    willShow: [
      'Topics your audience searches for that your site does not cover yet',
      'Briefs for new or improved pages',
      'Nothing is published without your explicit approval',
    ],
    action: { label: 'Review business context', section: 'settings', settingsTab: 'business-context' },
  },
  'action-plan': {
    title: 'Action Plan',
    description: 'A ranked list of recommended changes for this website.',
    willShow: [
      'Recommended changes ranked by expected effort and impact',
      'An approval step before any change is applied',
      'A change is marked verified only after the live page is re-checked',
    ],
    action: { label: 'Go to overview', section: 'overview' },
  },
  reports: {
    title: 'Reports',
    description: 'Summaries of measured and estimated results you can share.',
    willShow: [
      'Progress across analysis runs',
      'Measured data and estimates shown in separate sections',
      'Export and sharing options',
    ],
    action: { label: 'Go to overview', section: 'overview' },
  },
};
