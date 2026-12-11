const KEY = 'asimply:signup-website';

/** Keeps the address typed on the landing page through sign-up (same tab), so onboarding can fill it in. */
export function rememberSignupWebsite(url: string): void {
  try {
    sessionStorage.setItem(KEY, url);
  } catch {
    // Storage can be blocked; the address is then typed again in onboarding.
  }
}

export function readSignupWebsite(): string {
  try {
    return sessionStorage.getItem(KEY) ?? '';
  } catch {
    return '';
  }
}

export function clearSignupWebsite(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing was stored.
  }
}
