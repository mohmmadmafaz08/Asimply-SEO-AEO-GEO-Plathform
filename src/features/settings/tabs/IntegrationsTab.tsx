import { PlugZap } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { EmptyState } from '@/src/components/shared/States';

export function IntegrationsTab() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Integrations</CardTitle>
        <CardDescription>Connections to search, analytics and CMS services.</CardDescription>
      </CardHeader>
      <CardContent>
        <EmptyState
          icon={<PlugZap className="h-5 w-5" />}
          title="No integrations connected"
          description="Connecting Google Search Console, Google Analytics 4, Bing Webmaster Tools and WordPress is not available yet. An integration will only be shown as connected after a real connection test succeeds."
        />
      </CardContent>
    </Card>
  );
}
