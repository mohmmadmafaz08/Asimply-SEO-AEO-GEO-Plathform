import { expect, test } from '@playwright/test';

// Signed-out visitors must never see workspace or onboarding content.
const PROTECTED_PATHS = [
  '/app',
  '/app/p/11111111-1111-4111-8111-111111111111/overview',
  '/app/p/11111111-1111-4111-8111-111111111111/settings/team',
  '/app/p/11111111-1111-4111-8111-111111111111/audit/issues?run=22222222-2222-4222-8222-222222222222',
  '/app/seo',
  '/onboarding',
  '/onboarding?mode=new-project',
];

for (const path of PROTECTED_PATHS) {
  test(`redirects a signed-out visitor from ${path} to sign in`, async ({ page }) => {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login/, { timeout: 30_000 });
    await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toHaveCount(0);
  });
}

test('the public landing page loads without workspace data', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('main')).toBeVisible();
  await expect(page.getByText('Demo data', { exact: false })).toHaveCount(0);
});

test('unknown top-level routes return to the landing page', async ({ page }) => {
  await page.goto('/does-not-exist');
  await expect(page).toHaveURL(/\/$/);
});
