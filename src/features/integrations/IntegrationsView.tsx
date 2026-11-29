import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { CheckCircle2, Plug, ShieldAlert, Wrench } from 'lucide-react';
import { PageHeader } from '@/src/components/layout/PageHeader';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from '@/src/components/ui/sheet';
import { StatusBadge } from '@/src/components/shared/Badges';
import { ConfirmDialog } from '@/src/components/shared/ConfirmDialog';
import { RoleRestricted } from '@/src/components/shared/RoleRestricted';
import { integrationsApi } from '@/src/lib/api/workspaceApi';
import { useAppSession } from '@/src/lib/session';
import { APP_CONFIG } from '@/src/lib/config';
import { formatDateTime } from '@/src/lib/utils';
import type { Integration } from '@/src/lib/types';

const wpSchema = z.object({
  siteUrl: z.string().url('Enter a valid WordPress site URL (https://...)'),
  username: z.string().min(2, 'Enter the WordPress username'),
  applicationPassword: z.string().min(8, 'Enter a valid Application Password (min 8 characters)'),
});

export function IntegrationsView() {
  const { activeProject } = useAppSession();
  const projectId = activeProject?.id ?? '';
  const queryClient = useQueryClient();

  const [drawerItem, setDrawerItem] = useState<Integration | null>(null);
  const [disconnectTarget, setDisconnectTarget] = useState<Integration | null>(null);
  const [wpTestStatus, setWpTestStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [testingWp, setTestingWp] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['integrations', projectId],
    queryFn: () => integrationsApi.list(projectId),
    enabled: Boolean(projectId),
  });

  const wpForm = useForm<z.infer<typeof wpSchema>>({
    resolver: zodResolver(wpSchema),
    defaultValues: {
      siteUrl: activeProject?.normalizedUrl ?? '',
      username: '',
      applicationPassword: '',
    },
  });

  const connectMutation = useMutation({
    mutationFn: ({
      provider,
      credentials,
    }: {
      provider: Integration['provider'];
      credentials?: Record<string, string>;
    }) => integrationsApi.connect(projectId, provider, credentials),
    onSuccess: (res) => {
      if (res.ok) {
        toast.success(`${res.data?.name ?? 'Integration'} connected`);
        setDrawerItem(null);
        queryClient.invalidateQueries({ queryKey: ['integrations'] });
        queryClient.invalidateQueries({ queryKey: ['overview'] });
      } else {
        toast.error(res.error?.message ?? 'Connection failed');
      }
    },
  });

  const disconnectMutation = useMutation({
    mutationFn: (provider: Integration['provider']) => integrationsApi.disconnect(projectId, provider),
    onSuccess: () => {
      toast.success('Integration disconnected');
      setDisconnectTarget(null);
      setDrawerItem(null);
      queryClient.invalidateQueries({ queryKey: ['integrations'] });
    },
  });

  const handleTestWordPress = async () => {
    const valid = await wpForm.trigger();
    if (!valid) return;
    setTestingWp(true);
    setWpTestStatus(null);
    const res = await integrationsApi.testWordPressConnection(wpForm.getValues());
    setTestingWp(false);
    if (res.ok && res.data) {
      setWpTestStatus({ ok: true, message: `Authenticated with ${res.data.siteName} REST API.` });
    } else {
      setWpTestStatus({
        ok: false,
        message: res.error?.message ?? 'Connection test failed.',
      });
    }
  };

  const integrations = data?.data ?? [];
  const groups: { title: string; items: Integration[] }[] = [
    {
      title: 'Search & analytics',
      items: integrations.filter((i) => i.category === 'search_analytics'),
    },
    {
      title: 'CMS & execution',
      items: integrations.filter((i) => i.category === 'cms'),
    },
    {
      title: 'AI visibility providers',
      items: integrations.filter((i) => i.category === 'ai_provider'),
    },
    {
      title: 'Coming soon',
      items: integrations.filter((i) => i.category === 'coming_soon'),
    },
  ];

  return (
    <div className="space-y-8">
      <PageHeader
        title="Integrations"
        description="Connect search telemetry, CMS publishing, and AI visibility providers. Nothing shows Connected unless actively configured."
      />

      {isLoading ? (
        <div className="text-[13px] text-[var(--text-muted)]">Loading integrations...</div>
      ) : (
        groups.map((grp) => (
          <section key={grp.title} className="space-y-3">
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">{grp.title}</h2>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {grp.items.map((item) => (
                <Card key={item.id} className="flex flex-col justify-between">
                  <CardHeader>
                    <div className="flex items-start justify-between gap-2">
                      <CardTitle>{item.name}</CardTitle>
                      <StatusBadge status={item.status} />
                    </div>
                    <CardDescription>
                      Permissions: {item.permissionsRequested.join(', ')}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3 pt-0 text-[12px]">
                    <div className="text-[var(--text-muted)] tabular-nums">
                      Last sync: {item.lastSyncAt ? formatDateTime(item.lastSyncAt) : 'Never'}
                    </div>
                    {item.lastError && (
                      <div className="rounded-[6px] border border-[var(--critical)]/30 bg-[var(--critical-soft)] p-2 text-[var(--critical)]">
                        {item.lastError}
                      </div>
                    )}
                    <div className="flex items-center gap-2 pt-1">
                      {item.status === 'coming_soon' ? (
                        <Button variant="outline" size="sm" disabled>
                          Coming soon
                        </Button>
                      ) : (
                        <RoleRestricted requiredRole="admin">
                          {(allowed) => (
                            <>
                              <Button
                                variant={item.status === 'connected' ? 'outline' : 'default'}
                                size="sm"
                                disabled={!allowed}
                                onClick={() => {
                                  setWpTestStatus(null);
                                  setDrawerItem(item);
                                }}
                              >
                                <Plug className="h-3.5 w-3.5" />
                                {item.status === 'connected' ? 'Configure' : 'Connect'}
                              </Button>
                              {item.status === 'connected' && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  disabled={!allowed}
                                  onClick={() => setDisconnectTarget(item)}
                                >
                                  Disconnect
                                </Button>
                              )}
                            </>
                          )}
                        </RoleRestricted>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </section>
        ))
      )}

      {/* Integration Setup Drawer */}
      <Sheet open={Boolean(drawerItem)} onOpenChange={(o) => !o && setDrawerItem(null)}>
        <SheetContent>
          {drawerItem && (
            <>
              <SheetHeader>
                <div className="mb-1 flex items-center gap-2">
                  <StatusBadge status={drawerItem.status} />
                </div>
                <SheetTitle>{drawerItem.name}</SheetTitle>
              </SheetHeader>
              <SheetBody className="space-y-5 text-[13px]">
                <div>
                  <h4 className="font-semibold">Requested permissions</h4>
                  <ul className="mt-1.5 list-disc space-y-1 pl-5 text-[var(--text-secondary)]">
                    {drawerItem.permissionsRequested.map((p, idx) => (
                      <li key={idx}>{p}</li>
                    ))}
                  </ul>
                </div>

                {drawerItem.provider === 'wordpress' ? (
                  <div className="space-y-4">
                    <div className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5 text-[12px] text-[var(--text-secondary)] space-y-1.5">
                      <div className="font-semibold text-[var(--text-primary)]">
                        How to create a WordPress Application Password
                      </div>
                      <p>
                        1. Sign in to your WordPress Admin dashboard and open{' '}
                        <span className="font-mono">Users → Profile</span>.
                      </p>
                      <p>
                        2. Scroll to <strong>Application Passwords</strong>, enter{' '}
                        <span className="font-mono">{APP_CONFIG.productName}</span>, and click{' '}
                        <strong>Add New Application Password</strong>.
                      </p>
                      <p>3. Copy the generated password once and paste it below.</p>
                    </div>

                    <form
                      onSubmit={wpForm.handleSubmit((vals) =>
                        connectMutation.mutate({
                          provider: 'wordpress',
                          credentials: vals,
                        })
                      )}
                      className="space-y-3"
                    >
                      <div className="space-y-1">
                        <Label htmlFor="wp-url">WordPress site URL</Label>
                        <Input id="wp-url" className="font-mono" {...wpForm.register('siteUrl')} />
                        {wpForm.formState.errors.siteUrl && (
                          <p className="text-[12px] text-[var(--critical)]">{wpForm.formState.errors.siteUrl.message}</p>
                        )}
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="wp-user">Username</Label>
                        <Input id="wp-user" placeholder="editor-bot" {...wpForm.register('username')} />
                        {wpForm.formState.errors.username && (
                          <p className="text-[12px] text-[var(--critical)]">{wpForm.formState.errors.username.message}</p>
                        )}
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="wp-pass">Application Password</Label>
                        <Input
                          id="wp-pass"
                          type="password"
                          autoComplete="new-password"
                          placeholder="•••• •••• •••• ••••"
                          {...wpForm.register('applicationPassword')}
                        />
                        {wpForm.formState.errors.applicationPassword && (
                          <p className="text-[12px] text-[var(--critical)]">
                            {wpForm.formState.errors.applicationPassword.message}
                          </p>
                        )}
                      </div>

                      {wpTestStatus && (
                        <div
                          className={`flex items-center gap-2 rounded-[7px] border p-2.5 text-[12px] ${
                            wpTestStatus.ok
                              ? 'border-[var(--success)]/30 bg-[var(--success-soft)] text-[var(--success)]'
                              : 'border-[var(--critical)]/30 bg-[var(--critical-soft)] text-[var(--critical)]'
                          }`}
                        >
                          {wpTestStatus.ok ? (
                            <CheckCircle2 className="h-4 w-4 shrink-0" />
                          ) : (
                            <ShieldAlert className="h-4 w-4 shrink-0" />
                          )}
                          <span>{wpTestStatus.message}</span>
                        </div>
                      )}

                      <div className="flex flex-wrap gap-2 pt-1">
                        <Button
                          type="button"
                          variant="outline"
                          disabled={testingWp}
                          onClick={handleTestWordPress}
                        >
                          <Wrench className="h-3.5 w-3.5" />
                          {testingWp ? 'Testing...' : 'Test connection'}
                        </Button>
                        <Button type="submit" disabled={connectMutation.isPending}>
                          {connectMutation.isPending ? 'Saving...' : 'Save & connect'}
                        </Button>
                      </div>
                    </form>

                    <div className="border-t border-[var(--border)] pt-4 space-y-2">
                      <h4 className="font-semibold">Supported WordPress change types</h4>
                      <ul className="list-disc space-y-1 pl-5 text-[12px] text-[var(--text-secondary)]">
                        <li>Meta title &amp; meta description updates</li>
                        <li>Image alt text updates</li>
                        <li>Approved Content Studio article publishing</li>
                        <li>Validated internal link insertions</li>
                      </ul>
                      <div className="pt-2 text-[12px] text-[var(--text-muted)]">
                        Error log: {drawerItem.errorLog && drawerItem.errorLog.length > 0 ? `${drawerItem.errorLog.length} error(s)` : 'No errors recorded'}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-4 text-[12px] text-[var(--text-secondary)] space-y-1.5">
                      <div className="font-semibold text-[var(--text-primary)]">Setup instructions</div>
                      <p>
                        Authorize {drawerItem.name} access for{' '}
                        <span className="font-mono text-[var(--text-primary)]">{activeProject?.domain}</span>.
                        Read-only analytics scopes are requested where available.
                      </p>
                    </div>
                    <Button
                      disabled={connectMutation.isPending}
                      onClick={() => connectMutation.mutate({ provider: drawerItem.provider })}
                    >
                      {connectMutation.isPending ? 'Connecting...' : `Connect ${drawerItem.name}`}
                    </Button>
                  </div>
                )}
              </SheetBody>
            </>
          )}
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={Boolean(disconnectTarget)}
        onOpenChange={(o) => !o && setDisconnectTarget(null)}
        title="Disconnect integration"
        description={`Disconnecting ${disconnectTarget?.name ?? ''} stops syncing telemetry and disables automated updates through this provider.`}
        confirmLabel="Disconnect"
        destructive
        loading={disconnectMutation.isPending}
        onConfirm={() => disconnectTarget && disconnectMutation.mutate(disconnectTarget.provider)}
      />
    </div>
  );
}
