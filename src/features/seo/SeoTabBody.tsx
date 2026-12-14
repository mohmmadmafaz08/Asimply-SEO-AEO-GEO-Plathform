import type { SeoTabId } from './seoParams';
import type { SeoView } from './view';
import { OverviewTab } from './tabs/OverviewTab';
import { PerformanceTab } from './tabs/PerformanceTab';
import { KeywordsTab } from './tabs/KeywordsTab';
import { PagesTab } from './tabs/PagesTab';
import { OpportunitiesTab } from './tabs/OpportunitiesTab';
import { MonitoringTab } from './tabs/MonitoringTab';
import { UpdatesTab } from './tabs/UpdatesTab';
import { EventDetail } from './monitoring/EventDetail';
import { QueryDetail } from './details/QueryDetail';
import { PageDetail } from './details/PageDetail';
import { RecommendationDetail } from './details/RecommendationDetail';

export function SeoTabBody({ tab, view }: { tab: SeoTabId; view: SeoView }) {
  const body = tab === 'performance' ? <PerformanceTab view={view} />
    : tab === 'keywords' ? <KeywordsTab view={view} />
    : tab === 'pages' ? <PagesTab view={view} />
    : tab === 'opportunities' ? <OpportunitiesTab view={view} />
    : tab === 'monitoring' ? <MonitoringTab view={view} />
    : tab === 'updates' ? <UpdatesTab view={view} />
    : <OverviewTab view={view} />;
  return (
    <>
      {body}
      {/* Details open over any tab from the URL (?query=, ?page=, ?rec=, ?event=), so they can be linked. */}
      <QueryDetail view={view} />
      <PageDetail view={view} />
      <RecommendationDetail view={view} />
      <EventDetail view={view} />
    </>
  );
}
