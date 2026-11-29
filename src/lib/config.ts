export interface PlanDefinition {
  id: 'starter' | 'growth' | 'professional' | 'agency';
  name: string;
  audience: string;
  priceMonthlyInr: number;
  priceLabel: string;
  ctaLabel: string;
  ctaHref: string;
  highlighted?: boolean;
  limits: {
    websites: number;
    pagesPerCrawl: number;
    aiVisibilityChecksPerMonth: number;
    optimizationTasksPerMonth: number;
    teamMembers: number;
  };
  features: string[];
}

const PRODUCT_NAME = 'Asimply';

export const APP_CONFIG = {
  productName: PRODUCT_NAME,
  logoUrl: '/assets/aistudio/image_b6be00d6.png',
  tagline: 'One platform. Every search. Smarter growth.',
  supportEmail: 'support@asimply.ai',
  pricingDisclaimer: 'Pricing subject to change.',
  currencySymbol: '₹',
  featureFlags: {
    enableDarkModeToggle: true,
    enableDeveloperDemoToggle: true,
    enableWordPressExecution: true,
    enablePublicMarketingSite: true,
    enablePlatformAdmin: true,
  },
  aiModels: {
    defaultProviders: [
      { id: 'openai', name: 'OpenAI', defaultModel: 'gpt-4.1-mini' },
      { id: 'gemini', name: 'Google Gemini', defaultModel: 'gemini-2.5-flash' },
      { id: 'perplexity', name: 'Perplexity', defaultModel: 'sonar-pro' },
    ],
    maxSamplesPerPrompt: 5,
    minSamplesPerPrompt: 2,
  },
  plans: [
    {
      id: 'starter',
      name: 'Starter',
      audience: 'For solo founders and single-site teams',
      priceMonthlyInr: 2999,
      priceLabel: '₹2,999/mo',
      ctaLabel: 'Start Free',
      ctaHref: '/signup',
      limits: {
        websites: 1,
        pagesPerCrawl: 250,
        aiVisibilityChecksPerMonth: 100,
        optimizationTasksPerMonth: 25,
        teamMembers: 2,
      },
      features: [
        '1 verified website project',
        'Up to 250 pages per crawl',
        '100 sampled AI visibility checks / mo',
        'SEO & AEO technical audits',
        'Approval-gated task queue',
      ],
    },
    {
      id: 'growth',
      name: 'Growth',
      audience: 'For scaling SaaS and B2B marketing teams',
      priceMonthlyInr: 7999,
      priceLabel: '₹7,999/mo',
      ctaLabel: 'Start Free',
      ctaHref: '/signup',
      highlighted: true,
      limits: {
        websites: 3,
        pagesPerCrawl: 1500,
        aiVisibilityChecksPerMonth: 500,
        optimizationTasksPerMonth: 120,
        teamMembers: 6,
      },
      features: [
        '3 verified website projects',
        'Up to 1,500 pages per crawl',
        '500 sampled AI visibility checks / mo',
        'Content Studio & WordPress execution',
        'Search Console & GA4 correlation',
      ],
    },
    {
      id: 'professional',
      name: 'Professional',
      audience: 'For multi-product companies and growth orgs',
      priceMonthlyInr: 14999,
      priceLabel: '₹14,999/mo',
      ctaLabel: 'Start Free',
      ctaHref: '/signup',
      limits: {
        websites: 10,
        pagesPerCrawl: 5000,
        aiVisibilityChecksPerMonth: 2000,
        optimizationTasksPerMonth: 400,
        teamMembers: 15,
      },
      features: [
        '10 verified website projects',
        'Up to 5,000 pages per crawl',
        '2,000 sampled AI visibility checks / mo',
        'Competitor citation & mention tracking',
        'Role-based approval policies & audit logs',
      ],
    },
    {
      id: 'agency',
      name: 'Agency',
      audience: 'For SEO agencies and multi-client consultancies',
      priceMonthlyInr: 29999,
      priceLabel: '₹29,999+/mo',
      ctaLabel: 'Talk to us',
      ctaHref: '/signup?plan=agency',
      limits: {
        websites: 35,
        pagesPerCrawl: 15000,
        aiVisibilityChecksPerMonth: 6000,
        optimizationTasksPerMonth: 1500,
        teamMembers: 40,
      },
      features: [
        '35+ verified client websites',
        'Up to 15,000 pages per crawl',
        '6,000+ sampled AI visibility checks / mo',
        'Multi-organization switching & exports',
        'Dedicated onboarding & custom limits',
      ],
    },
  ] as PlanDefinition[],
} as const;

export const MARKETING_CONFIG = {
  navbar: {
    links: [
      { label: 'Product', href: '#product' },
      { label: 'How it works', href: '#how-it-works' },
      { label: 'Pricing', href: '#pricing' },
      { label: 'FAQ', href: '#faq' },
    ],
    loginLabel: 'Log in',
    loginHref: '/login',
    ctaLabel: 'Start Free',
    ctaHref: '/signup',
  },
  hero: {
    eyebrow: 'SEO · AEO · GEO Platform',
    headline: 'Your AI-powered engine for search growth.',
    subheadline:
      'Optimize your website for Google, answer engines and AI-powered discovery, all from one autonomous platform.',
    inputPlaceholder: 'Enter your website',
    primaryCtaLabel: 'Start Free',
    secondaryCtaLabel: 'See How It Works',
    mockupLabel: 'Illustrative example',
  },
  connectsWith: {
    eyebrow: 'Connects with',
    providers: [
      'Google Search Console',
      'Google Analytics 4',
      'Bing Webmaster Tools',
      'WordPress',
      'OpenAI',
      'Gemini',
      'Perplexity',
    ],
    note: 'Integrations are connected from your dashboard. Availability varies by plan.',
  },
  capabilities: {
    eyebrow: 'Capabilities',
    title: 'Built for traditional search, answer engines, and AI synthesis',
    items: [
      {
        id: 'seo',
        label: 'SEO',
        title: 'Improve your traditional search visibility',
        description:
          'Crawl verified websites for indexability blockers, canonical conflicts, metadata gaps, and Search Console click trends.',
      },
      {
        id: 'aeo',
        label: 'AEO',
        title: 'Make your content more useful and answer-ready',
        description:
          'Map buyer questions to pages, validate JSON-LD schema, and draft FAQs strictly from facts you confirm.',
      },
      {
        id: 'geo',
        label: 'GEO',
        title: 'Understand and improve your visibility in AI-generated answers',
        description:
          'Run repeated-sample prompts across OpenAI, Gemini, and Perplexity to inspect brand mentions and cited sources.',
      },
    ],
  },
  howItWorks: {
    eyebrow: 'How it works',
    title: 'Five structured stages from verification to live check',
    stages: [
      {
        id: 'connect',
        step: '01',
        title: 'Connect and verify your site',
        description:
          'Add your domain and confirm ownership via DNS TXT record, HTML meta tag, or root verification file before any crawl begins.',
        visualTitle: 'Domain ownership check',
        visualDetail: 'DNS TXT · HTML meta · Verification file',
      },
      {
        id: 'analyse',
        step: '02',
        title: 'Analyse and score',
        description:
          'Audit pages for technical SEO issues, answer structure readiness, JSON-LD validity, and optional Search Console telemetry.',
        visualTitle: 'Technical & AEO diagnostics',
        visualDetail: 'Crawl depth, status codes, schema, headings',
      },
      {
        id: 'plan',
        step: '03',
        title: 'Review a ranked plan',
        description:
          'Inspect findings sorted by estimated impact and implementation effort with plain-language explanations and copy-ready snippets.',
        visualTitle: 'Impact vs effort queue',
        visualDetail: 'Critical, high, medium, and low priority',
      },
      {
        id: 'approve',
        step: '04',
        title: 'Approve and apply changes',
        description:
          'Review exact before/after diffs in AI Autopilot. Low-risk or approved updates can deploy via WordPress or export cleanly.',
        visualTitle: 'Approval-gated diff review',
        visualDetail: 'Explicit confirmation for sensitive rules',
      },
      {
        id: 'verify',
        step: '05',
        title: 'Verify and measure',
        description:
          'Every executed change is re-fetched live to confirm it applied accurately, while Search Console metrics stay separated from AI estimates.',
        visualTitle: 'Post-execution verification',
        visualDetail: 'Verified live fetch · Rollback snapshot stored',
      },
    ],
  },
  autopilotDark: {
    eyebrow: 'Governance',
    title: 'AI Autopilot. You stay in control.',
    columns: [
      {
        title: 'Approval gates',
        description: 'Sensitive changes wait for your approval before anything touches your live website.',
      },
      {
        title: 'Before and after, with rollback',
        description: 'Every change is recorded with a diff preview and can be reversed where supported.',
      },
      {
        title: 'Full audit log',
        description: 'See exactly what was changed, by whom or which agent, and when it was verified.',
      },
    ],
    footnote: 'Deleting pages or content is always manual.',
  },
  measuredVsEstimated: {
    eyebrow: 'Data integrity',
    title: 'Measured vs estimated',
    explanation: `${PRODUCT_NAME} keeps deterministic search telemetry strictly separate from probabilistic AI sampling so your team never mistakes an estimate for a guaranteed ranking.`,
    measured: {
      title: 'Measured',
      subtitle: 'Deterministic telemetry from verified sources',
      sources: [
        'Google Search Console clicks, impressions, and CTR',
        'Google Analytics 4 organic landing page sessions',
        'Bing Webmaster Tools crawl & keyword records',
        'Live site crawl status codes, canonicals, and schema',
      ],
    },
    estimated: {
      title: 'Estimated',
      subtitle: 'Repeated-sample checks across AI answer tools',
      sources: [
        'OpenAI, Gemini, and Perplexity prompt sampling (2–5 runs)',
        'Always displays test date, model used, and exact prompt',
        'Shows brand mention and source citation variability',
        'Answers vary across runs and are never guaranteed rankings',
      ],
    },
  },
  byTheNumbers: {
    eyebrow: 'Architecture',
    caption: 'Product facts, not results.',
    items: [
      { value: '3', label: 'search surfaces covered' },
      { value: '6', label: 'specialist AI agents' },
      { value: '5', label: 'stages from audit to verified result' },
    ],
  },
  pricing: {
    eyebrow: 'Pricing',
    title: 'Plans built around verified sites and crawl depth',
  },
  faq: {
    eyebrow: 'FAQ',
    title: 'Common questions',
    items: [
      {
        q: `What is ${PRODUCT_NAME}?`,
        a: `${PRODUCT_NAME} is a B2B search optimization workspace that brings technical SEO crawls, answer-engine readiness (AEO), and repeated-sample AI visibility checks (GEO) into one approval-governed platform.`,
      },
      {
        q: 'What are SEO, AEO and GEO?',
        a: 'SEO focuses on traditional search engine crawling, indexability, metadata, and rankings. AEO prepares pages with clear structure, verified FAQs, and JSON-LD for answer engines. GEO measures how often your brand and URLs appear inside AI-generated responses from tools like ChatGPT, Gemini, and Perplexity.',
      },
      {
        q: 'Do you guarantee rankings or AI citations?',
        a: `No. Search engines and AI models use independent ranking and retrieval systems that no external platform controls. ${PRODUCT_NAME} helps you resolve verifiable technical issues, organize factual information, and measure outcomes honestly.`,
      },
      {
        q: 'How does AI visibility testing work?',
        a: `You choose prompts, configured AI providers, and a sample count (2–5 runs per prompt). ${PRODUCT_NAME} records the model, date, full response, brand mentions, and cited URLs, marking every aggregate metric with an Estimate badge.`,
      },
      {
        q: 'Can the AI change my website without asking?',
        a: 'No. Crawling and drafting never modify live pages. Canonical tags, robots.txt, indexing rules, major rewrites, and new article publishing require explicit approval, and low-risk metadata automation is off by default.',
      },
      {
        q: 'Which websites are supported for automatic changes?',
        a: 'Sites connected via WordPress Application Passwords support direct execution and live re-fetch verification for metadata, alt text, internal links, and approved posts. All other websites receive copy-ready snippets and step-by-step manual instructions.',
      },
      {
        q: 'How is my data handled?',
        a: 'Crawling is restricted to domains where you verify ownership. Business facts used for FAQ drafts are entered and confirmed by your team, and integration scopes remain read-only unless you enable CMS publishing.',
      },
      {
        q: 'What happens if I connect nothing yet?',
        a: 'Your workspace starts cleanly in an empty, unconfigured state. You can verify a domain and run a site crawl immediately, then connect Search Console, GA4, WordPress, or AI providers whenever you are ready.',
      },
    ],
  },
  finalCta: {
    headline: 'Connect your website and see where you stand.',
    ctaLabel: 'Start Free',
    ctaHref: '/signup',
  },
  footer: {
    description: 'One platform. Every search. Smarter growth.',
    columns: [
      {
        title: 'Product',
        links: [
          { label: 'Capabilities', href: '#product' },
          { label: 'How it works', href: '#how-it-works' },
          { label: 'Pricing', href: '#pricing' },
          { label: 'FAQ', href: '#faq' },
        ],
      },
      {
        title: 'Company',
        links: [
          { label: 'Features', href: '/features' },
          { label: 'Walkthrough', href: '/how-it-works' },
          { label: 'Log in', href: '/login' },
          { label: 'Start Free', href: '/signup' },
        ],
      },
      {
        title: 'Legal',
        links: [
          { label: 'Privacy policy', href: '/signup' },
          { label: 'Terms of service', href: '/signup' },
          { label: 'Data handling', href: '#faq' },
        ],
      },
    ],
  },
} as const;
