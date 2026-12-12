import { Link } from 'react-router-dom';
import { Button } from '@/src/components/ui/button';
import { Section } from '@/src/components/shared/Section';
import { StatusText } from '@/src/components/shared/Dot';
import { useCopilot } from '@/src/features/ai/CopilotContext';
import { errorMessage } from '@/src/features/audit/useAudit';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { projectPath } from '@/src/features/workspace/sections';
import { COVERAGE_LABELS, ideaAction } from '../keywordIdeas';
import { useSeoKeywordIdeas } from '../useSeo';
import type { SeoView } from '../view';
import { Panel } from './Panel';

/** The offerings themselves, with how clearly the site names each one. Locations and customers are on the Keywords tab. */
export function ServiceKeywords({ view }: { view: SeoView }) {
  const result = useSeoKeywordIdeas(view.projectId);
  const services = (result.data?.items ?? []).filter((item) => item.kind === 'service');
  return (
    <Panel title="Your services as keywords" label={<span className="text-xs text-muted">Suggested · not measured</span>} moreHref={view.href('keywords', { view: 'ideas' })}
      moreLabel={result.data?.items.length ? `All ${result.data.items.length} ideas` : 'Keyword ideas'}>
      {result.isPending ? <InlineLoading label="Loading keyword ideas" />
        : result.isError ? <InlineError message={errorMessage(result.error, 'Could not load keyword ideas.')} onRetry={() => void result.refetch()} />
        : services.length === 0 ? (
          <p className="text-sm text-secondary">No keyword ideas yet. They are built from your business context when insights are refreshed on the Opportunities tab.</p>
        ) : (
          <ul className="divide-y divide-line border-y border-line">
            {services.map((idea) => (
              <li key={idea.phrase_hash} className="grid gap-x-6 gap-y-0.5 py-2.5 text-sm md:grid-cols-[minmax(0,2fr)_140px_minmax(0,3fr)]">
                <span className="font-medium text-primary">{idea.phrase}</span>
                <StatusText tone={idea.coverage === 'covered' ? 'success' : idea.coverage === 'partial' ? 'medium' : 'neutral'}>{COVERAGE_LABELS[idea.coverage]}</StatusText>
                <span className="text-secondary">{ideaAction(idea)}</span>
              </li>
            ))}
          </ul>
        )}
    </Panel>
  );
}

/** Where the existing AI features are. They read the stored evidence, so they work without search traffic. */
export function AiShortcuts({ view }: { view: SeoView }) {
  const copilot = useCopilot();
  const links = [
    { name: 'Keyword and content strategy', detail: 'Topic clusters and content briefs for your services.', href: view.href('keywords', { view: 'strategy' }), label: 'Open strategy' },
    { name: 'On-Page Optimizer', detail: 'Titles, descriptions and headings for one page. Open a page to use it.', href: view.href('pages'), label: 'Choose a page' },
    { name: 'Action Plan', detail: 'Turn recommendations into tasks and track them.', href: projectPath(view.projectId, 'action-plan'), label: 'Open plan' },
  ];
  return (
    <Section title="AI tools that work without search traffic" description="They read your audit, Google’s indexing report and your business context. Nothing runs until you start it.">
      <ul className="divide-y divide-line border-y border-line">
        {links.map((item) => (
          <li key={item.name} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-2.5 text-sm">
            <span className="min-w-0"><span className="font-medium text-primary">{item.name}</span><span className="block text-secondary">{item.detail}</span></span>
            <Button asChild variant="outline" size="sm"><Link to={item.href}>{item.label}</Link></Button>
          </li>
        ))}
        {copilot && (
          <li className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-2.5 text-sm">
            <span className="min-w-0"><span className="font-medium text-primary">SEO Copilot</span><span className="block text-secondary">Ask a question about this website’s evidence.</span></span>
            <Button variant="outline" size="sm" onClick={() => copilot.open('What should I do first so that Google can find this website?')}>Ask the Copilot</Button>
          </li>
        )}
      </ul>
    </Section>
  );
}
