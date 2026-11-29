import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { PageHeader } from '@/src/components/layout/PageHeader';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/src/components/ui/tabs';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { Switch } from '@/src/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/src/components/ui/select';
import { ConfirmDialog } from '@/src/components/shared/ConfirmDialog';
import { authApi } from '@/src/lib/api/authApi';
import { useAppSession } from '@/src/lib/session';
import type { Role } from '@/src/lib/types';

export function SettingsView() {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get('tab') ?? 'organization';
  const {
    activeOrg,
    user,
    demoMode,
    setDemoMode,
    darkMode,
    setDarkMode,
    setUserRole,
    refreshSession,
  } = useAppSession();

  const [orgName, setOrgName] = useState(activeOrg?.name ?? '');
  const [savingOrganization, setSavingOrganization] = useState(false);
  const [notifAutopilot, setNotifAutopilot] = useState(true);
  const [notifCrawl, setNotifCrawl] = useState(true);
  const [notifWeekly, setNotifWeekly] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);

  useEffect(() => {
    setOrgName(activeOrg?.name ?? '');
  }, [activeOrg?.id, activeOrg?.name]);

  const saveOrganization = async () => {
    if (!activeOrg) {
      toast.error('Create an organization before changing its settings.');
      return;
    }
    setSavingOrganization(true);
    const result = await authApi.updateOrganization(activeOrg.id, orgName);
    setSavingOrganization(false);
    if (!result.ok) {
      toast.error(result.error?.message ?? 'Could not save organization settings');
      return;
    }
    await refreshSession();
    toast.success('Organization settings saved');
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Organization profile, security, developer demo toggle, and appearance preferences."
      />

      <Tabs value={activeTab} onValueChange={(v) => setSearchParams({ tab: v })}>
        <TabsList>
          <TabsTrigger value="organization">Organization</TabsTrigger>
          <TabsTrigger value="notifications">Notifications</TabsTrigger>
          <TabsTrigger value="api-keys">API keys</TabsTrigger>
          <TabsTrigger value="security">Security</TabsTrigger>
          <TabsTrigger value="developer">Developer</TabsTrigger>
          <TabsTrigger value="danger">Danger zone</TabsTrigger>
        </TabsList>

        <TabsContent value="organization" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Organization profile</CardTitle>
              <CardDescription>Update workspace display name and interface theme.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 max-w-md">
              <div className="space-y-1.5">
                <Label htmlFor="set-org-name">Organization name</Label>
                <Input
                  id="set-org-name"
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                />
              </div>
              <div className="flex items-center justify-between rounded-[8px] border border-[var(--border)] p-3">
                <div>
                  <div className="text-[13px] font-medium">Dark appearance</div>
                  <div className="text-[12px] text-[var(--text-muted)]">Toggle light or dark CSS token theme</div>
                </div>
                <Switch checked={darkMode} onCheckedChange={setDarkMode} />
              </div>
              <Button
                size="sm"
                onClick={() => void saveOrganization()}
                disabled={!activeOrg || savingOrganization}
              >
                {savingOrganization ? 'Saving...' : 'Save changes'}
              </Button>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="notifications">
          <Card>
            <CardHeader>
              <CardTitle>Notification preferences</CardTitle>
              <CardDescription>Choose which operational alerts trigger workspace notifications.</CardDescription>
            </CardHeader>
            <CardContent className="divide-y divide-[var(--border)] max-w-xl">
              <div className="flex items-center justify-between py-3 first:pt-0">
                <div>
                  <div className="text-[13px] font-medium">Pending Autopilot approvals</div>
                  <div className="text-[12px] text-[var(--text-muted)]">Alert when tasks require explicit confirmation</div>
                </div>
                <Switch checked={notifAutopilot} onCheckedChange={setNotifAutopilot} />
              </div>
              <div className="flex items-center justify-between py-3">
                <div>
                  <div className="text-[13px] font-medium">Crawl completion &amp; errors</div>
                  <div className="text-[12px] text-[var(--text-muted)]">Alert when scheduled or manual crawls finish</div>
                </div>
                <Switch checked={notifCrawl} onCheckedChange={setNotifCrawl} />
              </div>
              <div className="flex items-center justify-between py-3 last:pb-0">
                <div>
                  <div className="text-[13px] font-medium">Weekly digest</div>
                  <div className="text-[12px] text-[var(--text-muted)]">Send weekly summary report notifications</div>
                </div>
                <Switch checked={notifWeekly} onCheckedChange={setNotifWeekly} />
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="api-keys">
          <Card>
            <CardHeader>
              <CardTitle>Workspace API keys</CardTitle>
              <CardDescription>
                Server-issued API tokens will appear here once the backend auth token endpoint is wired.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button
                variant="outline"
                size="sm"
                onClick={() => toast.info('Connect POST /api/settings/api-keys to generate live scoped keys')}
              >
                Generate API key (placeholder)
              </Button>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="security">
          <Card>
            <CardHeader>
              <CardTitle>Security &amp; sessions</CardTitle>
              <CardDescription>Manage active sessions and two-factor authentication.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 max-w-lg text-[13px]">
              <div className="flex items-center justify-between rounded-[8px] border border-[var(--border)] p-3.5">
                <div>
                  <div className="font-medium">Current browser session</div>
                  <div className="text-[12px] text-[var(--text-muted)]">{user?.email} · Active now</div>
                </div>
                <span className="text-[12px] text-[var(--success)]">Active</span>
              </div>
              <div className="flex items-center justify-between rounded-[8px] border border-[var(--border)] p-3.5">
                <div>
                  <div className="font-medium">Two-factor authentication (TOTP)</div>
                  <div className="text-[12px] text-[var(--text-muted)]">Configure authenticator app via backend auth</div>
                </div>
                <Button variant="outline" size="sm" onClick={() => toast.info('2FA enrollment ready for Supabase MFA')}>
                  Configure 2FA
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="developer" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Developer controls</CardTitle>
              <CardDescription>
                Sample data is strictly isolated in /src/mocks and OFF by default.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 max-w-lg">
              <div className="flex items-center justify-between rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-4">
                <div>
                  <div className="text-[14px] font-medium text-[var(--text-primary)]">Demo data</div>
                  <div className="text-[12px] text-[var(--text-secondary)]">
                    Populate screens with sample data from /src/mocks for UI verification.
                  </div>
                </div>
                <Switch
                  checked={demoMode}
                  onCheckedChange={(checked) => {
                    setDemoMode(checked);
                    toast.info(checked ? 'Demo data enabled' : 'Demo data disabled (real empty state)');
                  }}
                  aria-label="Toggle demo data"
                />
              </div>

              <div className="space-y-1.5 rounded-[8px] border border-[var(--border)] p-4">
                <Label>Preview role (demo only)</Label>
                {!demoMode && (
                  <p className="text-[12px] text-[var(--text-muted)]">
                    Live permissions come from the organization membership in Supabase.
                  </p>
                )}
                <Select
                  value={user?.role ?? 'owner'}
                  disabled={!demoMode}
                  onValueChange={(v) => {
                    setUserRole(v as Role);
                    if (demoMode) toast.info(`Active demo role set to ${v}`);
                  }}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="owner">owner</SelectItem>
                    <SelectItem value="admin">admin</SelectItem>
                    <SelectItem value="editor">editor</SelectItem>
                    <SelectItem value="viewer">viewer</SelectItem>
                    <SelectItem value="platform_admin">platform_admin (shows Admin nav)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="danger">
          <Card className="border-[var(--critical)]/30">
            <CardHeader>
              <CardTitle className="text-[var(--critical)]">Danger zone</CardTitle>
              <CardDescription>
                Permanently delete this organization, verified websites, and crawl records.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button variant="destructive" size="sm" onClick={() => setDeleteConfirmOpen(true)}>
                Delete organization
              </Button>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <ConfirmDialog
        open={deleteConfirmOpen}
        onOpenChange={setDeleteConfirmOpen}
        title="Delete organization"
        description={`This permanently removes ${activeOrg?.name ?? 'this organization'} and all crawl history.`}
        confirmLabel="Confirm delete"
        destructive
        onConfirm={() => {
          setDeleteConfirmOpen(false);
          toast.info('Organization deletion requires backend confirmation endpoint');
        }}
      />
    </div>
  );
}
