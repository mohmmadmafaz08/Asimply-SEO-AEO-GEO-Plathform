import { ClerkProvider } from '@clerk/react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, useNavigate } from 'react-router-dom';
import { useCallback } from 'react';
import App from './App.tsx';
import './index.css';

function AppRoot() {
  const navigate = useNavigate();
  const routerPush = useCallback((to: string) => navigate(to), [navigate]);
  const routerReplace = useCallback(
    (to: string) => navigate(to, { replace: true }),
    [navigate]
  );
  const publishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;

  if (!publishableKey) {
    return (
      <main
        role="alert"
        className="flex min-h-screen items-center justify-center bg-[var(--surface-subtle)] px-6 text-center"
      >
        <p className="max-w-lg text-sm text-[var(--text-secondary)]">
          Clerk is not configured. Add <code>VITE_CLERK_PUBLISHABLE_KEY</code> from your
          selected Clerk application to the root <code>.env.local</code>, then restart the
          development server.
        </p>
      </main>
    );
  }

  return (
    <ClerkProvider
      publishableKey={publishableKey}
      routerPush={routerPush}
      routerReplace={routerReplace}
    >
      <App />
    </ClerkProvider>
  );
}

createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <AppRoot />
  </BrowserRouter>
);
