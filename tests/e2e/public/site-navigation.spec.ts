import { expect, test } from '@playwright/test';

// The public header is the same on every page, so its landing-page links must work from anywhere.
test('a landing page part opens from another public page', async ({ page }) => {
  await page.goto('/features');
  await expect(page.getByRole('heading', { level: 1, name: 'Platform capabilities' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Footer' }).getByRole('link', { name: 'Pricing' }).click();
  await expect(page).toHaveURL('/#pricing');
  await expect(page.getByRole('region', { name: /^Plans built around/ })).toBeInViewport();
});

test('questions open and close', async ({ page }) => {
  await page.goto('/');
  const question = page.getByRole('button', { name: 'Do you guarantee rankings or AI citations?' });
  await question.click();
  await expect(page.getByText('Search engines and AI models use independent ranking')).toBeVisible();
  await question.click();
  await expect(page.getByText('Search engines and AI models use independent ranking')).toBeHidden();
});
