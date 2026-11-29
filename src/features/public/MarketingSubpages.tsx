import { Link } from 'react-router-dom';
import { ArrowRight, Check, Lock } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { APP_CONFIG } from '@/src/lib/config';
import { formatNumber } from '@/src/lib/utils';

export function FeaturesView() {
  const modules = [
    {
      num: '01',
      title: 'SEO Intelligence & Technical Crawler',
      summary: 'Audit verified websites up to your plan limit. Inspect indexability, canonical tags, robots.txt, sitemaps, headings, metadata, and Search Console performance.',
      bullets: [
        'Severity-ranked issues with copy-ready HTML fixes',
        'Impact vs effort prioritization queue',
        'Live Core Web Vitals when measured',
      ],
    },
    {
      num: '02',
      title: 'AEO Intelligence & Fact-Grounded FAQs',
      summary: 'Evaluate how clearly your pages answer buyer questions and validate JSON-LD structured data without inventing claims.',
      bullets: [
        'User-verified Business Facts repository',
        'FAQ generation strictly gated on verified facts',
        'Side-by-side JSON-LD schema validator',
      ],
    },
    {
      num: '03',
      title: 'GEO Intelligence (Sampled AI Visibility)',
      summary: 'Measure how often OpenAI, Gemini, and Perplexity mention or cite your domain across repeated buyer prompts.',
      bullets: [
        'Every run displays date, provider, model, prompt, and sample count',
        'Competitor mention share and source URL extraction',
        'Explicit Estimate labeling on all probabilistic metrics',
      ],
    },
    {
      num: '04',
      title: 'AI Autopilot & Content Studio',
      summary: 'Governed execution queue with before/after DiffViewer, WordPress verification, and Content Studio briefs.',
      bullets: [
        'Explicit approval lock for canonicals, indexing, rewrites, and publishing',
        'Page deletion is permanently marked Never automated',
        'Copy-ready HTML and Markdown export for non-WordPress stacks',
      ],
    },
  ];

  return (
    <div className="mx-auto max-w-[1200px] px-4 py-16 sm:px-6">
      <div className="max-w-2xl">
        <h1 className="font-display text-[36px] font-bold tracking-tight [text-wrap:balance]">
          Platform capabilities
        </h1>
        <p className="mt-3 text-[16px] leading-7 text-[var(--text-secondary)]">
          Built for teams that want verifiable technical fixes, grounded answers, and transparent measurement across every search surface.
        </p>
      </div>

      <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-2">
        {modules.map((m) => (
          <Card key={m.num}>
            <CardHeader>
              <div className="font-mono text-[12px] font-semibold text-[var(--accent)]">{m.num}</div>
              <CardTitle className="text-[18px]">{m.title}</CardTitle>
              <CardDescription>{m.summary}</CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="space-y-2 text-[13px] text-[var(--text-secondary)]">
                {m.bullets.map((b, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                    <span>{b}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="mt-12">
        <Button asChild size="lg">
          <Link to="/signup">
            Start Free
            <ArrowRight className="h-4 w-4" />
          </Link>
        </Button>
      </div>
    </div>
  );
}

export function HowItWorksView() {
  const journey = [
    {
      step: '01',
      title: 'Organization & website onboarding',
      detail: 'Create an organization, add your domain, and verify ownership via DNS TXT, HTML meta tag, or root file upload.',
    },
    {
      step: '02',
      title: 'Technical crawl & telemetry sync',
      detail: 'Run a bounded crawl and optionally connect Google Search Console, GA4, or Bing Webmaster Tools for measured click data.',
    },
    {
      step: '03',
      title: 'AEO & GEO diagnostics',
      detail: 'Identify missing buyer questions, confirm business facts, validate schema, and sample AI assistant prompts across providers.',
    },
    {
      step: '04',
      title: 'Approval-gated execution',
      detail: 'Review before/after diffs in AI Autopilot. Sensitive changes lock behind explicit confirmation; deletion is never automated.',
    },
    {
      step: '05',
      title: 'Verification & reporting',
      detail: 'WordPress changes are re-fetched to confirm live markup. Weekly and monthly reports separate measured data from AI estimates.',
    },
  ];

  return (
    <div className="mx-auto max-w-[1200px] px-4 py-16 sm:px-6">
      <div className="max-w-2xl">
        <h1 className="font-display text-[36px] font-bold tracking-tight [text-wrap:balance]">
          How {APP_CONFIG.productName} works
        </h1>
        <p className="mt-3 text-[16px] leading-7 text-[var(--text-secondary)]">
          Five structured stages from domain verification to verified production changes.
        </p>
      </div>

      <div className="mt-12 space-y-4">
        {journey.map((item) => (
          <Card key={item.step}>
            <CardContent className="flex flex-col gap-3 p-6 sm:flex-row sm:items-start sm:gap-6">
              <div className="font-mono text-[14px] font-semibold text-[var(--accent)] shrink-0">
                Stage {item.step}
              </div>
              <div>
                <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">{item.title}</h2>
                <p className="mt-1 text-[14px] leading-6 text-[var(--text-secondary)]">{item.detail}</p>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="mt-10 flex items-center gap-3 rounded-[10px] border border-[var(--border)] bg-[var(--surface-subtle)] p-5 text-[13px] text-[var(--text-secondary)]">
        <Lock className="h-4 w-4 shrink-0 text-[var(--accent)]" />
        <span>
          Safety guarantee: crawls never alter pages, and destructive actions are never automated.
        </span>
      </div>
    </div>
  );
}

export function PricingView() {
  return (
    <div className="mx-auto max-w-[1200px] px-4 py-16 sm:px-6">
      <div className="max-w-2xl">
        <h1 className="font-display text-[36px] font-bold tracking-tight">Pricing</h1>
        <p className="mt-2 text-[15px] text-[var(--text-secondary)]">
          Choose a workspace tier sized to your websites, crawl depth, and monthly AI prompt samples.{' '}
          {APP_CONFIG.pricingDisclaimer}
        </p>
      </div>

      <div className="mt-10 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
        {APP_CONFIG.plans.map((plan) => (
          <Card key={plan.id} className={plan.highlighted ? 'border-[var(--accent)]' : ''}>
            <CardHeader>
              <CardTitle>{plan.name}</CardTitle>
              <CardDescription>{plan.audience}</CardDescription>
              <div className="pt-2 font-display text-[26px] font-semibold tabular-nums">
                {plan.priceLabel}
              </div>
            </CardHeader>
            <CardContent className="space-y-4 text-[13px]">
              <ul className="space-y-2 text-[var(--text-secondary)]">
                {plan.features.map((f, idx) => (
                  <li key={idx}>• {f}</li>
                ))}
              </ul>
              <Button asChild className="w-full" variant={plan.highlighted ? 'default' : 'outline'}>
                <Link to="/signup">Start Free</Link>
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Concrete Limit Comparison Matrix */}
      <div className="mt-14 overflow-x-auto rounded-[10px] border border-[var(--border)]">
        <table className="w-full border-collapse text-left text-[13px]">
          <thead>
            <tr className="border-b border-[var(--border)] bg-[var(--surface-subtle)]">
              <th className="px-4 py-3 font-medium text-[var(--text-secondary)]">Monthly quota</th>
              {APP_CONFIG.plans.map((p) => (
                <th key={p.id} className="px-4 py-3 font-semibold text-[var(--text-primary)]">
                  {p.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)] tabular-nums">
            <tr>
              <td className="px-4 py-3 text-[var(--text-secondary)]">Verified websites</td>
              {APP_CONFIG.plans.map((p) => (
                <td key={p.id} className="px-4 py-3">{formatNumber(p.limits.websites)}</td>
              ))}
            </tr>
            <tr>
              <td className="px-4 py-3 text-[var(--text-secondary)]">Pages per crawl</td>
              {APP_CONFIG.plans.map((p) => (
                <td key={p.id} className="px-4 py-3">{formatNumber(p.limits.pagesPerCrawl)}</td>
              ))}
            </tr>
            <tr>
              <td className="px-4 py-3 text-[var(--text-secondary)]">AI visibility checks / mo</td>
              {APP_CONFIG.plans.map((p) => (
                <td key={p.id} className="px-4 py-3">{formatNumber(p.limits.aiVisibilityChecksPerMonth)}</td>
              ))}
            </tr>
            <tr>
              <td className="px-4 py-3 text-[var(--text-secondary)]">Optimization tasks / mo</td>
              {APP_CONFIG.plans.map((p) => (
                <td key={p.id} className="px-4 py-3">{formatNumber(p.limits.optimizationTasksPerMonth)}</td>
              ))}
            </tr>
            <tr>
              <td className="px-4 py-3 text-[var(--text-secondary)]">Team members</td>
              {APP_CONFIG.plans.map((p) => (
                <td key={p.id} className="px-4 py-3">{formatNumber(p.limits.teamMembers)}</td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
