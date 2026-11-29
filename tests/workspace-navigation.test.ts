import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isProjectConfigured,
  nextProjectStep,
  onboardingPath,
  resolveOnboardingView,
  resolveWorkspaceEntry,
  type WorkspaceSnapshotInput,
} from '../src/features/workspace/progress.ts';
import {
  LEGACY_WORKSPACE_PATHS,
  parseWorkspacePath,
  projectPath,
  WORKSPACE_SECTIONS,
} from '../src/features/workspace/sections.ts';
import { buildBreadcrumbs } from '../src/features/workspace/breadcrumb-trail.ts';
import { toAuditEntry } from '../src/lib/api/auditLogApi.ts';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';

type TestProject = WorkspaceSnapshotInput['projects'][number];

function project(id: string, organizationId: string, overrides: Partial<TestProject> = {}): TestProject {
  return {
    id,
    organizationId,
    verificationStatus: 'verified',
    verifiedAt: '2026-11-29T10:00:00.000Z',
    hasBusinessContext: true,
    archived: false,
    ...overrides,
  };
}

const snapshot = (projects: TestProject[], organizations = [ORG_A, ORG_B]): WorkspaceSnapshotInput => ({
  organizations: organizations.map((id) => ({ id })),
  projects,
});

test('derives the next setup step from persisted project state', () => {
  assert.equal(nextProjectStep(project('p', ORG_A, { verificationStatus: 'pending', verifiedAt: null })), 'verify');
  assert.equal(nextProjectStep(project('p', ORG_A, { verificationStatus: 'failed' })), 'verify');
  // A verified status without a timestamp is not trusted as verified.
  assert.equal(nextProjectStep(project('p', ORG_A, { verifiedAt: null })), 'verify');
  assert.equal(nextProjectStep(project('p', ORG_A, { hasBusinessContext: false })), 'context');
  assert.equal(nextProjectStep(project('p', ORG_A)), null);
  assert.equal(isProjectConfigured(project('p', ORG_A, { archived: true })), false);
});

test('sends users without an organization to onboarding', () => {
  assert.equal(resolveWorkspaceEntry(snapshot([], [])), '/onboarding');
});

test('lands a returning user on their last used configured project', () => {
  const projects = [project('first', ORG_A), project('last-used', ORG_A)];
  assert.equal(
    resolveWorkspaceEntry(snapshot(projects), { organizationId: ORG_A, projectId: 'last-used' }),
    '/app/p/last-used/overview',
  );
});

test('resumes an incomplete last used project at its unfinished step', () => {
  const projects = [project('done', ORG_A), project('half', ORG_A, { hasBusinessContext: false })];
  assert.equal(
    resolveWorkspaceEntry(snapshot(projects), { organizationId: ORG_A, projectId: 'half' }),
    '/onboarding?project=half',
  );
});

test('prefers a configured project over an incomplete one when nothing was last used', () => {
  const projects = [project('half', ORG_A, { verificationStatus: 'pending', verifiedAt: null }), project('done', ORG_A)];
  assert.equal(resolveWorkspaceEntry(snapshot(projects)), '/app/p/done/overview');
});

test('ignores a remembered project that is archived or no longer accessible', () => {
  const projects = [project('gone', ORG_A, { archived: true }), project('done', ORG_A)];
  assert.equal(resolveWorkspaceEntry(snapshot(projects), { projectId: 'gone' }), '/app/p/done/overview');
  assert.equal(resolveWorkspaceEntry(snapshot(projects), { projectId: 'other-tenant' }), '/app/p/done/overview');
});

test('a remembered organization without projects does not hide configured projects elsewhere', () => {
  const projects = [project('b-done', ORG_B)];
  assert.equal(resolveWorkspaceEntry(snapshot(projects), { organizationId: ORG_A }), '/app/p/b-done/overview');
});

test('an explicit switch to an empty organization starts a project there', () => {
  const projects = [project('b-done', ORG_B)];
  assert.equal(
    resolveWorkspaceEntry(snapshot(projects), { organizationId: ORG_A, organizationExplicit: true }),
    `/onboarding?mode=new-project&org=${ORG_A}`,
  );
});

test('an explicit organization switch does not jump back to a project in another organization', () => {
  const projects = [project('a-done', ORG_A), project('b-done', ORG_B)];
  assert.equal(
    resolveWorkspaceEntry(snapshot(projects), { organizationId: ORG_B, organizationExplicit: true, projectId: 'a-done' }),
    '/app/p/b-done/overview',
  );
});

test('keeps the requested section for legacy URLs', () => {
  const projects = [project('done', ORG_A)];
  const team = LEGACY_WORKSPACE_PATHS.team;
  assert.equal(
    resolveWorkspaceEntry(snapshot(projects), { section: team.section, settingsTab: team.tab }),
    '/app/p/done/settings/team',
  );
  assert.equal(
    resolveWorkspaceEntry(snapshot(projects), { section: LEGACY_WORKSPACE_PATHS.autopilot.section }),
    '/app/p/done/action-plan',
  );
});

test('onboarding never reappears for a configured project', () => {
  const projects = [project('done', ORG_A)];
  assert.deepEqual(
    resolveOnboardingView(snapshot(projects), { mode: null, organizationId: null, projectId: 'done' }),
    { kind: 'redirect', to: '/app/p/done/overview' },
  );
  assert.deepEqual(
    resolveOnboardingView(snapshot(projects), { mode: null, organizationId: null, projectId: null }),
    { kind: 'redirect', to: '/app/p/done/overview' },
  );
});

test('onboarding resumes each incomplete project at its own step', () => {
  const projects = [
    project('unverified', ORG_A, { verificationStatus: 'pending', verifiedAt: null }),
    project('no-context', ORG_B, { hasBusinessContext: false }),
  ];
  assert.deepEqual(
    resolveOnboardingView(snapshot(projects), { mode: null, organizationId: null, projectId: 'unverified' }),
    { kind: 'step', step: 'verify', organizationId: ORG_A, projectId: 'unverified' },
  );
  assert.deepEqual(
    resolveOnboardingView(snapshot(projects), { mode: null, organizationId: null, projectId: 'no-context' }),
    { kind: 'step', step: 'context', organizationId: ORG_B, projectId: 'no-context' },
  );
});

test('onboarding with no parameters resumes the first unfinished step', () => {
  assert.deepEqual(
    resolveOnboardingView(snapshot([], []), { mode: null, organizationId: null, projectId: null }),
    { kind: 'step', step: 'organization', organizationId: null, projectId: null },
  );
  assert.deepEqual(
    resolveOnboardingView(snapshot([], [ORG_A]), { mode: null, organizationId: null, projectId: null }),
    { kind: 'step', step: 'website', organizationId: ORG_A, projectId: null },
  );
  const projects = [project('half', ORG_A, { hasBusinessContext: false })];
  assert.deepEqual(
    resolveOnboardingView(snapshot(projects, [ORG_A]), { mode: null, organizationId: null, projectId: null }),
    { kind: 'step', step: 'context', organizationId: ORG_A, projectId: 'half' },
  );
});

test('adding a project or organization works even when everything is configured', () => {
  const projects = [project('done', ORG_A)];
  assert.deepEqual(
    resolveOnboardingView(snapshot(projects), { mode: 'new-project', organizationId: ORG_B, projectId: null }),
    { kind: 'step', step: 'website', organizationId: ORG_B, projectId: null },
  );
  assert.deepEqual(
    resolveOnboardingView(snapshot(projects), { mode: 'new-organization', organizationId: null, projectId: null }),
    { kind: 'step', step: 'organization', organizationId: null, projectId: null },
  );
});

test('onboarding refuses organizations and projects the user cannot access', () => {
  const projects = [project('done', ORG_A)];
  const foreignOrg = '33333333-3333-4333-8333-333333333333';
  const view = resolveOnboardingView(snapshot(projects), { mode: 'new-project', organizationId: foreignOrg, projectId: null });
  assert.equal(view.kind === 'step' && view.organizationId, ORG_A);
  assert.deepEqual(
    resolveOnboardingView(snapshot(projects), { mode: null, organizationId: null, projectId: 'other-tenant' }),
    { kind: 'redirect', to: '/app' },
  );
});

test('builds onboarding URLs with encoded parameters', () => {
  assert.equal(onboardingPath(), '/onboarding');
  assert.equal(onboardingPath({ projectId: 'a b' }), '/onboarding?project=a+b');
});

test('builds and parses project-scoped workspace paths', () => {
  assert.equal(projectPath('p1'), '/app/p/p1/overview');
  assert.equal(projectPath('p1', 'settings', 'billing'), '/app/p/p1/settings/billing');
  assert.equal(projectPath('p1', 'seo', 'billing'), '/app/p/p1/seo');
  assert.deepEqual(parseWorkspacePath('/app/p/p1/settings/team'), { projectId: 'p1', section: 'settings', settingsTab: 'team', subPath: 'team' });
  assert.deepEqual(parseWorkspacePath('/app/p/p1/unknown'), { projectId: 'p1', section: null, settingsTab: null, subPath: null });
  assert.deepEqual(parseWorkspacePath('/login'), { projectId: null, section: null, settingsTab: null, subPath: null });
});

test('has the eleven approved sidebar sections in order', () => {
  assert.deepEqual(WORKSPACE_SECTIONS.map((section) => section.label), [
    'Overview', 'Website Audit', 'SEO Intelligence', 'AEO Intelligence', 'GEO Intelligence',
    'AI Visibility', 'Competitors', 'Content Intelligence', 'Action Plan', 'Reports', 'Settings',
  ]);
});

test('builds breadcrumbs for sections and settings tabs', () => {
  const context = { organizationName: 'Acme', project: { id: 'p1', name: 'Marketing site' } };
  assert.deepEqual(buildBreadcrumbs('/app/p/p1/overview', context), [
    { label: 'Acme' },
    { label: 'Marketing site', to: '/app/p/p1/overview' },
    { label: 'Overview' },
  ]);
  assert.deepEqual(buildBreadcrumbs('/app/p/p1/settings/business-context', context).map((crumb) => crumb.label), [
    'Acme', 'Marketing site', 'Settings', 'Business context',
  ]);
});

test('describes verification audit events without exposing other members', () => {
  const row = {
    id: 1,
    project_id: ORG_A,
    action: 'verification_failed' as const,
    actor_user_id: 'user_other',
    details: { error: 'The verification meta tag was not found.' },
    created_at: '2026-11-29T10:00:00.000Z',
  };
  assert.deepEqual(toAuditEntry(row, 'user_me'), {
    id: 1,
    title: 'Verification attempt failed',
    detail: 'The verification meta tag was not found.',
    actor: 'another member',
    createdAt: row.created_at,
    tone: 'critical',
  });
  const created = toAuditEntry(
    { ...row, action: 'verification_created', actor_user_id: 'user_me', details: { method: 'html_meta' } },
    'user_me',
  );
  assert.equal(created.actor, 'you');
  assert.equal(created.detail, 'Method: HTML meta tag');
});
