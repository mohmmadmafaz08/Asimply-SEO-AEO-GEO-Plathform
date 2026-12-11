import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { expectNoPageOverflow } from '../authenticated/support';

// Design gate for the signed-out pages (DESIGN.md): every width fits and nothing logs an error.
// Sets its own viewports, so it runs in one browser project. Set DESIGN_SHOTS=<dir> to save screenshots.
test.skip(({ isMobile }) => isMobile, 'This spec sets its own viewports');

const SHOTS = process.env.DESIGN_SHOTS;
const WIDTHS = [320, 375, 390, 768, 1024, 1280, 1440, 1920] as const;
const SHOT_WIDTHS: readonly number[] = [390, 1440];
const PAGES = [['landing', '/'], ['features', '/features'], ['how-it-works', '/how-it-works'], ['pricing', '/pricing'],
  ['login', '/login'], ['signup', '/signup']] as const;

for (const [name, path] of PAGES) {
  test(`${name}: fits every width and logs no error`, async ({ page }) => {
    test.slow();
    const errors: string[] = [];
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('pageerror', (error) => errors.push(`uncaught: ${error.message}`));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 20_000 });
    if (name === 'login' || name === 'signup') await expect(page.getByRole('textbox').first()).toBeVisible({ timeout: 20_000 });
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoPageOverflow(page, `${name} at ${width}px`);
      if (SHOTS && SHOT_WIDTHS.includes(width)) {
        mkdirSync(SHOTS, { recursive: true });
        await page.screenshot({ path: join(SHOTS, `public-${name}-${width}.png`), fullPage: true, animations: 'disabled' });
      }
    }
    expect(errors, `${name} logged errors`).toEqual([]);
  });
}
