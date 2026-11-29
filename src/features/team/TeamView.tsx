import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Plus, Trash2 } from 'lucide-react';
import { PageHeader } from '@/src/components/layout/PageHeader';
import { Button } from '@/src/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/src/components/ui/dialog';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/src/components/ui/select';
import { Badge } from '@/src/components/ui/badge';
import { DataTable, type DataTableColumn } from '@/src/components/shared/DataTable';
import { ConfirmDialog } from '@/src/components/shared/ConfirmDialog';
import { RoleRestricted } from '@/src/components/shared/RoleRestricted';
import { teamApi } from '@/src/lib/api/workspaceApi';
import { useAppSession } from '@/src/lib/session';
import { formatDate } from '@/src/lib/utils';
import type { TeamInvite, TeamMember } from '@/src/lib/types';

const inviteSchema = z.object({
  email: z.string().email('Enter a valid work email'),
  role: z.enum(['admin', 'editor', 'viewer']),
});

export function TeamView() {
  const { activeOrg } = useAppSession();
  const orgId = activeOrg?.id ?? '';
  const queryClient = useQueryClient();

  const [inviteOpen, setInviteOpen] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<TeamMember | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['team', orgId],
    queryFn: () => teamApi.list(orgId),
    enabled: Boolean(orgId),
  });

  const form = useForm<z.infer<typeof inviteSchema>>({
    resolver: zodResolver(inviteSchema),
    defaultValues: { email: '', role: 'editor' },
  });

  const inviteMutation = useMutation({
    mutationFn: (vals: z.infer<typeof inviteSchema>) => teamApi.inviteMember(orgId, vals),
    onSuccess: () => {
      toast.success('Invitation sent');
      form.reset({ email: '', role: 'editor' });
      setInviteOpen(false);
      queryClient.invalidateQueries({ queryKey: ['team'] });
    },
  });

  const removeMutation = useMutation({
    mutationFn: (id: string) => teamApi.removeMember(id),
    onSuccess: () => {
      toast.success('Member removed');
      setRemoveTarget(null);
      queryClient.invalidateQueries({ queryKey: ['team'] });
    },
  });

  const members = data?.data?.members ?? [];
  const invites = data?.data?.invites ?? [];

  const memberCols: DataTableColumn<TeamMember>[] = [
    {
      key: 'name',
      header: 'Member',
      sticky: true,
      render: (m) => (
        <div>
          <div className="font-medium text-[var(--text-primary)]">{m.name}</div>
          <div className="text-[12px] text-[var(--text-muted)]">{m.email}</div>
        </div>
      ),
    },
    {
      key: 'role',
      header: 'Role',
      render: (m) => <Badge variant="neutral" className="capitalize">{m.role}</Badge>,
    },
    {
      key: 'joined',
      header: 'Joined',
      render: (m) => <span className="text-[12px] tabular-nums text-[var(--text-secondary)]">{formatDate(m.joinedAt)}</span>,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (m) =>
        m.role === 'owner' ? (
          <span className="text-[12px] text-[var(--text-muted)]">Workspace owner</span>
        ) : (
          <RoleRestricted requiredRole="admin">
            {(allowed) => (
              <Button
                variant="ghost"
                size="sm"
                disabled={!allowed}
                onClick={() => setRemoveTarget(m)}
              >
                <Trash2 className="h-3.5 w-3.5" />
                Remove
              </Button>
            )}
          </RoleRestricted>
        ),
    },
  ];

  const inviteCols: DataTableColumn<TeamInvite>[] = [
    { key: 'email', header: 'Invited email', render: (i) => <span className="font-medium">{i.email}</span> },
    { key: 'role', header: 'Role', render: (i) => <Badge variant="neutral" className="capitalize">{i.role}</Badge> },
    { key: 'sent', header: 'Sent', render: (i) => <span className="text-[12px] tabular-nums">{formatDate(i.sentAt)}</span> },
    { key: 'expires', header: 'Expires', render: (i) => <span className="text-[12px] tabular-nums">{formatDate(i.expiresAt)}</span> },
  ];

  return (
    <div className="space-y-8">
      <PageHeader
        title="Team"
        description="Manage workspace members, roles (owner, admin, editor, viewer), and pending invitations."
        actions={
          <RoleRestricted requiredRole="admin">
            {(allowed) => (
              <Button disabled={!allowed} onClick={() => setInviteOpen(true)}>
                <Plus className="h-4 w-4" />
                Invite member
              </Button>
            )}
          </RoleRestricted>
        }
      />

      <section className="space-y-3">
        <h2 className="text-[15px] font-semibold">Members</h2>
        <DataTable
          rows={members}
          columns={memberCols}
          getRowKey={(m) => m.id}
          loading={isLoading}
          emptyTitle="No team members listed"
          emptyDescription="Invite editors, analysts, or admins to collaborate on SEO, AEO, and Autopilot approvals."
        />
      </section>

      <section className="space-y-3">
        <h2 className="text-[15px] font-semibold">Pending invitations</h2>
        <DataTable
          rows={invites}
          columns={inviteCols}
          getRowKey={(i) => i.id}
          loading={isLoading}
          emptyTitle="No pending invitations"
          emptyDescription="Invitations you send will appear here until accepted or expired."
        />
      </section>

      <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Invite team member</DialogTitle>
            <DialogDescription>Send an email invite with a role-scoped permission set.</DialogDescription>
          </DialogHeader>
          <form onSubmit={form.handleSubmit((v) => inviteMutation.mutate(v))} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="inv-email">Work email</Label>
              <Input id="inv-email" type="email" placeholder="colleague@company.com" {...form.register('email')} />
              {form.formState.errors.email && (
                <p className="text-[12px] text-[var(--critical)]">{form.formState.errors.email.message}</p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label>Role</Label>
              <Select
                value={form.watch('role')}
                onValueChange={(v) => form.setValue('role', v as 'admin' | 'editor' | 'viewer')}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="admin">Admin — manage team, billing &amp; integrations</SelectItem>
                  <SelectItem value="editor">Editor — run crawls, drafts &amp; approve tasks</SelectItem>
                  <SelectItem value="viewer">Viewer — read-only reports &amp; dashboards</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setInviteOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={inviteMutation.isPending}>
                Send invite
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(removeTarget)}
        onOpenChange={(o) => !o && setRemoveTarget(null)}
        title="Remove team member"
        description={`Remove ${removeTarget?.name ?? ''} (${removeTarget?.email ?? ''}) from this organization?`}
        confirmLabel="Remove member"
        destructive
        loading={removeMutation.isPending}
        onConfirm={() => removeTarget && removeMutation.mutate(removeTarget.id)}
      />
    </div>
  );
}
