import { Suspense, lazy } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import { TooltipProvider } from '@/src/components/ui/tooltip';
import { SessionProvider } from '@/src/lib/session';
import { PublicLayout } from '@/src/features/public/PublicLayout';
import { AppShell } from '@/src/components/layout/AppShell';
import { Skeleton } from '@/src/components/ui/skeleton';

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
const ProjectsPage = lazy(() => import('@/src/app-routes/ProjectsPage'));
const SeoPage = lazy(() => import('@/src/app-routes/SeoPage'));
const AeoPage = lazy(() => import('@/src/app-routes/AeoPage'));
const GeoPage = lazy(() => import('@/src/app-routes/GeoPage'));
const ContentPage = lazy(() => import('@/src/app-routes/ContentPage'));
const AutopilotPage = lazy(() => import('@/src/app-routes/AutopilotPage'));
const AuditLogPage = lazy(() => import('@/src/app-routes/AuditLogPage'));
const CompetitorsPage = lazy(() => import('@/src/app-routes/CompetitorsPage'));
const AnalyticsPage = lazy(() => import('@/src/app-routes/AnalyticsPage'));
const IntegrationsPage = lazy(() => import('@/src/app-routes/IntegrationsPage'));
const TeamPage = lazy(() => import('@/src/app-routes/TeamPage'));
const BillingPage = lazy(() => import('@/src/app-routes/BillingPage'));
const SettingsPage = lazy(() => import('@/src/app-routes/SettingsPage'));
const AdminPage = lazy(() => import('@/src/app-routes/AdminPage'));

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
    <div className="mx-auto max-w-[1280px] space-y-4 p-8">
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <TooltipProvider delayDuration={200}>
            <Suspense fallback={<RouteFallback />}>
              <Routes>
                {/* Public landing & marketing routes */}
                <Route path="/" element={<LandingPage />} />
                <Route element={<PublicLayout />}>
                  <Route path="/features" element={<FeaturesPage />} />
                  <Route path="/how-it-works" element={<HowItWorksPage />} />
                  <Route path="/pricing" element={<PricingPage />} />
                </Route>

                {/* Auth & Onboarding */}
                <Route path="/login" element={<LoginPage />} />
                <Route path="/signup" element={<SignupPage />} />
                <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                <Route path="/reset-password" element={<ResetPasswordPage />} />
                <Route path="/verify-email" element={<VerifyEmailPage />} />
                <Route path="/onboarding" element={<OnboardingPage />} />

                {/* Authenticated App Workspace */}
                <Route path="/app" element={<AppShell />}>
                  <Route index element={<Navigate to="/app/overview" replace />} />
                  <Route path="overview" element={<OverviewPage />} />
                  <Route path="projects" element={<ProjectsPage />} />
                  <Route path="seo" element={<SeoPage />} />
                  <Route path="aeo" element={<AeoPage />} />
                  <Route path="geo" element={<GeoPage />} />
                  <Route path="content" element={<ContentPage />} />
                  <Route path="autopilot" element={<AutopilotPage />} />
                  <Route path="audit-log" element={<AuditLogPage />} />
                  <Route path="competitors" element={<CompetitorsPage />} />
                  <Route path="analytics" element={<AnalyticsPage />} />
                  <Route path="integrations" element={<IntegrationsPage />} />
                  <Route path="team" element={<TeamPage />} />
                  <Route path="billing" element={<BillingPage />} />
                  <Route path="settings" element={<SettingsPage />} />
                </Route>

                {/* Separate Platform Admin layout */}
                <Route path="/admin" element={<AdminPage />} />

                {/* Friendly top-level aliases */}
                <Route path="/overview" element={<Navigate to="/app/overview" replace />} />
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
