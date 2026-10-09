// Layout checks at common device sizes. Screenshots are attached to the report.
import { devices, expect, test } from '@playwright/test';
import { mockApi } from './helpers';

const SIZES = [
  { name: 'desktop', viewport: { width: 1440, height: 900 }, touch: false },
  { name: 'iPhone 15', viewport: devices['iPhone 15'].viewport, touch: true },
  { name: 'iPhone SE', viewport: devices['iPhone SE'].viewport, touch: true },
  { name: 'iPad portrait', viewport: { width: 820, height: 1180 }, touch: true },
  { name: 'iPad landscape', viewport: { width: 1180, height: 820 }, touch: true },
];

for (const size of SIZES) {
  test(`layout at ${size.name}`, async ({ browser }, testInfo) => {
    await mockApi.reset();
    const context = await browser.newContext({ viewport: size.viewport, hasTouch: size.touch, deviceScaleFactor: 2 });
    const page = await context.newPage();
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    const shot = async (label: string) => {
      const path = testInfo.outputPath(`${label}.png`);
      await page.screenshot({ path });
      await testInfo.attach(label, { path, contentType: 'image/png' });
    };
    await shot('cover');

    await page.getByRole('button', { name: 'Open the diary' }).click();
    await page.waitForTimeout(1800);

    const { width, height } = size.viewport;
    const inView = async (name: string) => {
      const box = (await page.getByRole('button', { name }).first().boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.y + box.height).toBeLessThanOrEqual(height);
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(14);
    };
    await inView('Switch to typing');
    await inView('Give your words to the diary');
    await inView('Diary settings');

    const canvas = (await page.locator('canvas').boundingBox())!;
    expect(canvas.width).toBeGreaterThan(Math.min(width, 900) * 0.45);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await page.getByRole('button', { name: 'Diary settings' }).first().click();
    const slip = (await page.getByRole('dialog', { name: 'Diary settings' }).boundingBox())!;
    expect(slip.x + slip.width).toBeLessThanOrEqual(width);
    await shot('settings');
    await page.getByRole('button', { name: 'close' }).click();

    await page.getByRole('button', { name: 'Switch to typing' }).click();
    await page.getByLabel('Your message to the diary').fill('Hello diary');
    await page.keyboard.press('Enter');
    await expect(page.locator('.ink-reply')).toHaveAttribute('aria-label', /I read/, { timeout: 15_000 });
    await shot('reply');
    await context.close();
  });
}
