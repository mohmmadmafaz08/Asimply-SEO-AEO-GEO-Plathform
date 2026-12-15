import { type ComponentType, lazy, Suspense, useState } from 'react';
import { Navigate, Route, Routes, useParams } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import { TooltipProvider } from '@/src/components/ui/tooltip';
import { SessionProvider } from '@/src/lib/session';
import { Skeleton } from '@/src/components/ui/skeleton';
import { WorkspaceGate } from '@/src/features/workspace/WorkspaceGate';
import { WorkspaceEntry } from '@/src/features/workspace/WorkspaceEntry';
import { projectPath } from '@/src/features/workspace/sections';
import type { UnavailableModuleId } from '@/src/features/workspace/modules';

// The two layouts load on demand: a visitor never downloads the workspace, and a member never downloads the site.
const PublicLayout = lazy(() => import('@/src/features/public/PublicLayout'));
let loadedWorkspace: ComponentType | null = null;
const loadWorkspace = () => import('@/src/features/workspace/ProjectWorkspace').then((module) => {
  loadedWorkspace = module.ProjectWorkspace;
  return { default: module.ProjectWorkspace };
});
const LazyWorkspace = lazy(loadWorkspace);
// Opening a workspace URL directly: fetch its layout while the session loads, not after it.
if (window.location.pathname.startsWith('/app')) void loadWorkspace().catch(() => undefined);
const LandingPage = lazy(() => import('@/src/app-routes/LandingPage'));
const FeaturesPage = lazy(() => import('@/src/app-routes/FeaturesPage'));
const HowItWorksPage = lazy(() => import('@/src/app-routes/HowItWorksPage'));
const PricingPage = lazy(() => import('@/src/app-routes/PricingPage'));
const LoginPage = lazy(() => import('@/src/app-routes/LoginPage'));
const SignupPage = lazy(() => import('@/src/app-routes/SignupPage'));
const ForgotPasswordPage = lazy(() => import('@/src/app-routes/ForgotPasswordPage'));
const ResetPasswordPage = lazy(() => import('@/src/app-routes/ResetPasswordPage'));
const VerifyEmailPage = lazy(() => import('@/src/app-routes/VerifyEmailPage'));
const OnboardingPage = lazy(() => import('@/src/app-routes/OnboardingPage'));
const OverviewPage = lazy(() => import('@/src/app-routes/OverviewPage'));
const CompetitorsPage = lazy(() => import('@/src/app-routes/CompetitorsPage'));
const SettingsPage = lazy(() => import('@/src/app-routes/SettingsPage'));
const ModulePage = lazy(() => import('@/src/app-routes/ModulePage'));
const AuditPage = lazy(() => import('@/src/app-routes/AuditPage'));
const SeoPage = lazy(() => import('@/src/app-routes/SeoPage'));
const ActionPlanPage = lazy(() => import('@/src/app-routes/ActionPlanPage'));
const GoogleCallbackPage = lazy(() => import('@/src/app-routes/GoogleCallbackPage'));

const UNAVAILABLE_ROUTES: UnavailableModuleId[] = [
  'aeo', 'geo', 'ai-visibility', 'content', 'reports',
];

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
    },
  },
});

function RouteFallback() {
  return (
    <div className="mx-auto max-w-[1280px] space-y-4 p-8" role="status" aria-label="Loading page">
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}

/**
 * The workspace layout. Once its code has arrived it renders at once: going through `lazy` again would show the
 * fallback, which React keeps on screen for about 300 ms. The choice is fixed per mount, so the layout never remounts.
 */
function WorkspaceLayout() {
  const [Layout] = useState<ComponentType>(() => loadedWorkspace ?? LazyWorkspace);
  return <Layout />;
}

/** Absolute redirect to the project's overview (relative paths are ambiguous in splat routes). */
function ProjectHomeRedirect() {
  const { projectId = '' } = useParams();
  return <Navigate to={projectPath(projectId)} replace />;
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <TooltipProvider delayDuration={200}>
          <Suspense fallback={<RouteFallback />}>
            <Routes>
              <Route element={<PublicLayout />}>
                <Route path="/" element={<LandingPage />} />
                <Route path="/features" element={<FeaturesPage />} />
                <Route path="/how-it-works" element={<HowItWorksPage />} />
                <Route path="/pricing" element={<PricingPage />} />
              </Route>

              <Route path="/login" element={<LoginPage />} />
              <Route path="/signup" element={<SignupPage />} />
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/reset-password" element={<ResetPasswordPage />} />
              <Route path="/verify-email" element={<VerifyEmailPage />} />
              <Route path="/onboarding" element={<OnboardingPage />} />

              <Route path="/app" element={<WorkspaceGate />}>
                <Route index element={<WorkspaceEntry />} />
                <Route path="p/:projectId" element={<WorkspaceLayout />}>
                  <Route index element={<ProjectHomeRedirect />} />
                  <Route path="overview" element={<OverviewPage />} />
                  <Route path="competitors" element={<CompetitorsPage />} />
                  <Route path="competitors/:tab" element={<CompetitorsPage />} />
                  <Route path="audit" element={<AuditPage />} />
                  <Route path="audit/:tab" element={<AuditPage />} />
                  <Route path="seo" element={<SeoPage />} />
                  <Route path="seo/:tab" element={<SeoPage />} />
                  <Route path="action-plan" element={<ActionPlanPage />} />
                  {UNAVAILABLE_ROUTES.map((moduleId) => (
                    <Route key={moduleId} path={moduleId} element={<ModulePage moduleId={moduleId} />} />
                  ))}
                  <Route path="settings" element={<SettingsPage />} />
                  <Route path="settings/:tab" element={<SettingsPage />} />
                  <Route path="*" element={<ProjectHomeRedirect />} />
                </Route>
                {/* Google OAuth returns here (authenticated, outside any project); the state names the project. */}
                <Route path="integrations/google/callback" element={<GoogleCallbackPage />} />
                {/* URLs from before project-scoped routing, e.g. /app/overview or /app/team */}
                <Route path=":legacySection" element={<WorkspaceEntry />} />
                <Route path="*" element={<Navigate to="/app" replace />} />
              </Route>

              <Route path="/overview" element={<Navigate to="/app" replace />} />
              <Route path="/settings" element={<Navigate to="/app/settings" replace />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
          <Toaster position="bottom-right" richColors />
        </TooltipProvider>
      </SessionProvider>
    </QueryClientProvider>
  );
}
