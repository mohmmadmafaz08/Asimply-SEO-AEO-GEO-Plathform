import { Link } from 'react-router-dom';
import { ArrowRight, Check, Lock } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/src/components/ui/accordion';
import { DiffViewer } from '@/src/components/shared/DiffViewer';
import { EstimateBadge, StatusBadge } from '@/src/components/shared/Badges';
import { APP_CONFIG } from '@/src/lib/config';
import { HeroCanvas } from './HeroCanvas';

const STAGES = [
  {
    num: '01',
    title: 'Verify & Crawl',
    detail: 'Confirm domain ownership via DNS, HTML meta, or file upload, then crawl indexability, canonicals, and page structure.',
  },
  {
    num: '02',
    title: 'Audit SEO & AEO',
    detail: 'Surface technical blockers, heading structure gaps, missing schema, and unaddressed buyer questions.',
  },
  {
    num: '03',
    title: 'Sample GEO Visibility',
    detail: 'Run repeated-sample prompts across OpenAI, Gemini, and Perplexity to estimate mention and citation rates.',
  },
  {
    num: '04',
    title: 'Approve & Execute',
    detail: 'Inspect before/after diffs in AI Autopilot. Low-risk fixes deploy via WordPress or export cleanly; sensitive changes stay locked behind approval.',
  },
  {
    num: '05',
    title: 'Verify & Measure',
    detail: 'Re-fetch pages after execution to confirm changes live, and track measured Search Console clicks separately from sampled AI estimates.',
  },
];

const FAQS = [
  {
    q: 'Does Asimply guarantee Google rankings or AI citations?',
    a: 'No. Search engines and AI assistants use independent ranking and retrieval systems. Asimply helps you fix verifiable technical issues, structure factual answers, and measure changes honestly.',
  },
  {
    q: 'How is AI visibility measured if AI answers change every run?',
    a: 'GEO Intelligence runs repeated samples (2–5 per prompt) across configured providers and displays date, model, prompt, and sample count alongside an explicit Estimate badge.',
  },
  {
    q: 'Can the platform edit my live website without permission?',
    a: 'No. Crawling and draft generation never modify your site. Canonical tags, robots/indexing rules, major rewrites, and new article publishing require explicit approval, and page deletion is never automated.',
  },
  {
    q: 'What if we do not use WordPress?',
    a: 'Every optimization task includes copy-ready HTML, JSON-LD, or Markdown snippets with step-by-step manual instructions so any engineering or content team can ship fixes.',
  },
];

export function LandingView() {
  return (
    <div>
      {/* Hero */}
      <section className="relative overflow-hidden border-b border-[var(--border)] py-20 sm:py-28">
        <HeroCanvas />
        <div className="relative mx-auto max-w-[1200px] px-4 sm:px-6">
          <div className="max-w-3xl">
            <h1 className="font-display text-[clamp(2.25rem,4vw,3.75rem)] font-bold leading-[1.08] tracking-tight text-[var(--text-primary)] [text-wrap:balance]">
              Your AI-powered engine for search growth.
            </h1>
            <p className="mt-5 max-w-2xl text-[17px] leading-7 text-[var(--text-secondary)]">
              Optimize your website for Google, answer engines and AI-powered discovery, all from one autonomous platform.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Button asChild size="lg">
                <Link to="/signup">
                  Start Free
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </Button>
              <Button asChild variant="outline" size="lg">
                <Link to="/how-it-works">See How It Works</Link>
              </Button>
            </div>
          </div>
        </div>
      </section>

      {/* 1. Changing Search Landscape */}
      <section className="border-b border-[var(--border)] py-16 sm:py-20">
        <div className="mx-auto grid max-w-[1200px] grid-cols-1 gap-10 px-4 sm:px-6 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <h2 className="font-display text-[26px] font-semibold leading-8 tracking-tight [text-wrap:balance]">
              Discovery now spans search links, direct answers, and AI synthesis.
            </h2>
          </div>
          <div className="space-y-4 text-[15px] leading-7 text-[var(--text-secondary)] lg:col-span-7">
            <p>
              Buyers no longer rely on ten blue links alone. They verify vendor specifications in answer engines and compare shortlists inside ChatGPT, Gemini, and Perplexity before ever visiting a pricing page.
            </p>
            <p>
              {APP_CONFIG.productName} unifies technical crawl diagnostics, structured answer readiness, and repeated-sample AI visibility tracking in one approval-governed workspace—without inflated scores or unverified claims.
            </p>
          </div>
        </div>
      </section>

      {/* 2. Why SEO + AEO + GEO (Asymmetric bento layout, NOT 3 identical cards) */}
      <section className="border-b border-[var(--border)] bg-[var(--surface-subtle)] py-16 sm:py-20">
        <div className="mx-auto max-w-[1200px] px-4 sm:px-6">
          <div className="mb-10 max-w-xl">
            <h2 className="font-display text-[26px] font-semibold tracking-tight">
              Three disciplines, one verified workflow
            </h2>
            <p className="mt-2 text-[14px] text-[var(--text-secondary)]">
              Connect traditional technical search health with structured clarity and AI citation observability.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <Card className="lg:col-span-6">
              <CardHeader>
                <div className="text-[12px] font-medium text-[var(--accent)]">01. SEO Intelligence</div>
                <CardTitle className="text-[18px]">Improve your traditional search visibility</CardTitle>
                <CardDescription>
                  Crawl verified domains for status codes, canonical mismatches, robots.txt directives, heading structure, and Search Console performance.
                </CardDescription>
              </CardHeader>
              <CardContent className="text-[13px] text-[var(--text-secondary)]">
                Every issue pairs technical explanation with a copy-ready fix and impact-versus-effort prioritization.
              </CardContent>
            </Card>

            <Card className="lg:col-span-6">
              <CardHeader>
                <div className="text-[12px] font-medium text-[var(--accent)]">02. AEO Intelligence</div>
                <CardTitle className="text-[18px]">Make your content more useful and answer-ready</CardTitle>
                <CardDescription>
                  Map buyer questions to pages, validate JSON-LD schema, and draft FAQs strictly from user-verified business facts.
                </CardDescription>
              </CardHeader>
              <CardContent className="text-[13px] text-[var(--text-secondary)]">
                Structured data and concise answers make your pages easier for machines to parse without inventing unverified claims.
              </CardContent>
            </Card>

            <Card className="lg:col-span-12">
              <CardHeader className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
                <div>
                  <div className="text-[12px] font-medium text-[var(--accent)]">03. GEO Intelligence</div>
                  <CardTitle className="text-[18px]">Understand and improve your visibility in AI-generated answers</CardTitle>
                  <CardDescription>
                    Run repeated-sample prompts across OpenAI, Gemini, and Perplexity to inspect brand mentions, cited URLs, and competitor share.
                  </CardDescription>
                </div>
                <EstimateBadge label="Repeated-sample estimate" />
              </CardHeader>
            </Card>
          </div>
        </div>
      </section>

      {/* 3. How it works (5 condensed stages) */}
      <section className="border-b border-[var(--border)] py-16 sm:py-20">
        <div className="mx-auto max-w-[1200px] px-4 sm:px-6">
          <h2 className="mb-10 font-display text-[26px] font-semibold tracking-tight">
            From domain verification to verified live updates
          </h2>
          <div className="grid grid-cols-1 gap-6 md:grid-cols-5">
            {STAGES.map((st) => (
              <div key={st.num} className="border-t border-[var(--border-strong)] pt-4">
                <div className="font-mono text-[12px] font-semibold text-[var(--accent)]">{st.num}</div>
                <h3 className="mt-2 text-[15px] font-semibold text-[var(--text-primary)]">{st.title}</h3>
                <p className="mt-1.5 text-[13px] leading-5 text-[var(--text-secondary)]">{st.detail}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 4. AI Autopilot (Composed from real app components, clearly labeled Illustrative) */}
      <section className="border-b border-[var(--border)] bg-[var(--surface-subtle)] py-16 sm:py-20">
        <div className="mx-auto max-w-[1200px] px-4 sm:px-6">
          <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="font-display text-[26px] font-semibold tracking-tight">
                AI Autopilot with human approval gates
              </h2>
              <p className="mt-1.5 text-[14px] text-[var(--text-secondary)]">
                Review exact before/after diffs before anything touches production.
              </p>
            </div>
            <span className="text-[12px] font-medium text-[var(--text-muted)]">
              Illustrative example
            </span>
          </div>

          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-4">
              <div>
                <div className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
                  <span>Illustrative example</span>
                  <span aria-hidden="true">·</span>
                  <span>SEO Agent</span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-[var(--medium)]">
                    <Lock className="h-3 w-3" />
                    Requires explicit approval
                  </span>
                </div>
                <CardTitle className="mt-1">Fix canonical trailing-slash mismatch on /pricing</CardTitle>
              </div>
              <StatusBadge status="awaiting_approval" />
            </CardHeader>
            <CardContent className="space-y-4 pt-5">
              <DiffViewer
                before='<link rel="canonical" href="https://example.com/pricing/" />'
                after='<link rel="canonical" href="https://example.com/pricing" />'
              />
              <div className="flex flex-wrap items-center justify-between gap-3 text-[12px] text-[var(--text-secondary)]">
                <span>Pre-flight check passed · Rollback snapshot ready · Re-fetches URL after execution</span>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" asChild>
                    <Link to="/signup">Reject</Link>
                  </Button>
                  <Button size="sm" asChild>
                    <Link to="/signup">
                      <Check className="h-3.5 w-3.5" />
                      Approve &amp; apply
                    </Link>
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </section>

      {/* 5. Analytics & Visibility Tracking */}
      <section className="border-b border-[var(--border)] py-16 sm:py-20">
        <div className="mx-auto max-w-[1200px] px-4 sm:px-6">
          <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="font-display text-[26px] font-semibold tracking-tight">
                Measured telemetry separated from sampled AI estimates
              </h2>
              <p className="mt-1.5 text-[14px] text-[var(--text-secondary)]">
                Never confuse Search Console metrics with probabilistic AI response sampling.
              </p>
            </div>
            <span className="text-[12px] font-medium text-[var(--text-muted)]">
              Illustrative example
            </span>
          </div>

          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <Card>
              <CardHeader>
                <div className="text-[11px] font-medium text-[var(--text-muted)]">
                  Illustrative example · Measured source
                </div>
                <CardTitle>Google Search Console &amp; Crawler</CardTitle>
                <CardDescription>Deterministic clicks, impressions, indexability, and Core Web Vitals.</CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-4 text-[13px]">
                <div className="rounded-[8px] border border-[var(--border)] p-3">
                  <div className="text-[var(--text-muted)]">Organic clicks (28d)</div>
                  <div className="mt-1 font-display text-[22px] font-semibold tabular-nums">18,420</div>
                </div>
                <div className="rounded-[8px] border border-[var(--border)] p-3">
                  <div className="text-[var(--text-muted)]">Pages analysed</div>
                  <div className="mt-1 font-display text-[22px] font-semibold tabular-nums">148</div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[var(--text-muted)]">
                    Illustrative example · Repeated-sample estimate
                  </span>
                  <EstimateBadge />
                </div>
                <CardTitle>AI Visibility Sampling</CardTitle>
                <CardDescription>OpenAI, Gemini &amp; Perplexity · Sampled across 5 runs per prompt.</CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-4 text-[13px]">
                <div className="rounded-[8px] border border-[var(--border)] p-3">
                  <div className="text-[var(--text-muted)]">Mention rate</div>
                  <div className="mt-1 font-display text-[22px] font-semibold tabular-nums">42.5%</div>
                </div>
                <div className="rounded-[8px] border border-[var(--border)] p-3">
                  <div className="text-[var(--text-muted)]">Citation rate</div>
                  <div className="mt-1 font-display text-[22px] font-semibold tabular-nums">18.2%</div>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      </section>

      {/* 6. Integrations */}
      <section className="border-b border-[var(--border)] bg-[var(--surface-subtle)] py-14">
        <div className="mx-auto max-w-[1200px] px-4 sm:px-6">
          <div className="flex flex-col justify-between gap-6 md:flex-row md:items-center">
            <div>
              <h2 className="font-display text-[22px] font-semibold">Built around your existing stack</h2>
              <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
                Connect telemetry and publishing tools with scoped permissions.
              </p>
            </div>
            <div className="flex flex-wrap gap-2 text-[13px] font-medium text-[var(--text-primary)]">
              {[
                'Google Search Console',
                'Google Analytics 4',
                'Bing Webmaster Tools',
                'WordPress',
                'OpenAI',
                'Google Gemini',
                'Perplexity',
              ].map((name) => (
                <span
                  key={name}
                  className="rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5"
                >
                  {name}
                </span>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 7. Pricing (reads from APP_CONFIG) */}
      <section className="border-b border-[var(--border)] py-16 sm:py-20">
        <div className="mx-auto max-w-[1200px] px-4 sm:px-6">
          <div className="mb-10 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="font-display text-[26px] font-semibold tracking-tight">Transparent plans</h2>
              <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
                Clear crawl, prompt sampling, and team limits. {APP_CONFIG.pricingDisclaimer}
              </p>
            </div>
            <Link to="/pricing" className="text-[13px] font-medium text-[var(--accent)] hover:underline">
              Full plan comparison →
            </Link>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
            {APP_CONFIG.plans.map((plan) => (
              <Card key={plan.id} className={plan.highlighted ? 'border-[var(--accent)]' : ''}>
                <CardHeader>
                  <CardTitle>{plan.name}</CardTitle>
                  <CardDescription>{plan.audience}</CardDescription>
                  <div className="pt-2 font-display text-[24px] font-semibold tabular-nums">
                    {plan.priceLabel}
                  </div>
                </CardHeader>
                <CardContent className="space-y-4 text-[13px]">
                  <ul className="space-y-1.5 text-[var(--text-secondary)]">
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
        </div>
      </section>

      {/* 8. FAQ */}
      <section className="border-b border-[var(--border)] bg-[var(--surface-subtle)] py-16">
        <div className="mx-auto max-w-3xl px-4 sm:px-6">
          <h2 className="mb-6 font-display text-[24px] font-semibold tracking-tight">
            Frequently asked questions
          </h2>
          <Accordion type="single" collapsible className="rounded-[10px] border border-[var(--border)] bg-[var(--bg)] px-5">
            {FAQS.map((item, idx) => (
              <AccordionItem key={idx} value={`faq-${idx}`} className="last:border-b-0">
                <AccordionTrigger>{item.q}</AccordionTrigger>
                <AccordionContent>{item.a}</AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>
      </section>

      {/* 9. Final CTA */}
      <section className="py-16 sm:py-20">
        <div className="mx-auto max-w-[1200px] px-4 text-center sm:px-6">
          <h2 className="font-display text-[28px] font-semibold tracking-tight [text-wrap:balance]">
            Audit your website across search, answer engines, and AI discovery.
          </h2>
          <p className="mx-auto mt-2 max-w-xl text-[15px] text-[var(--text-secondary)]">
            Verify ownership in minutes and inspect real crawl diagnostics before approving a single change.
          </p>
          <div className="mt-6 flex justify-center gap-3">
            <Button asChild size="lg">
              <Link to="/signup">Start Free</Link>
            </Button>
            <Button asChild variant="outline" size="lg">
              <Link to="/login">Sign in</Link>
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}
