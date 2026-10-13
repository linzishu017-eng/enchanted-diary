// The Page XIII Easter egg, end to end: fixed puzzle transitions never reach Claude.
import { devices, expect, test, type Page } from '@playwright/test';
import { draw, HI, mockApi, replyText } from './helpers';

const CLUE = 'Three words describe my keeper. Only the first can unlock what lies beneath these pages.';
const FIRST_LINE = "So, you've found it. Most people only read what's written on the surface. But you chose to look deeper.";
const LAST_LINE = 'The diary may close, but curiosity should never end.';

/** Opens the diary as a brand-new visitor (no memories, no puzzle progress). */
async function openFresh(page: Page) {
  await page.goto('/');
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.reload();
  await openCover(page);
}

async function openCover(page: Page) {
  await page.getByRole('button', { name: 'Open the diary' }).click();
  await expect(page.getByRole('button', { name: /^Switch to / })).toBeVisible();
  await page.waitForTimeout(1500);
}

async function type(page: Page, text: string) {
  const field = page.getByLabel('Your message to the diary');
  if (!(await field.isVisible())) await page.getByRole('button', { name: 'Switch to typing' }).click();
  await expect(field).toBeEnabled({ timeout: 15_000 });
  await field.fill(text);
  await page.keyboard.press('Enter');
}

const pageXiii = (page: Page) => page.getByRole('dialog', { name: 'Page thirteen' });
const replies = async () => (await mockApi.requests()).length;

test.beforeEach(async () => {
  await mockApi.reset();
});

test('typed: the clue, then the first word opens Page XIII without calling Claude', async ({ page }) => {
  await openFresh(page);
  await type(page, 'Does this diary have any secrets?');
  await expect.poll(() => replyText(page), { timeout: 20_000 }).toBe(CLUE);
  await expect(pageXiii(page)).toHaveCount(0);

  await type(page, 'Curious');
  await expect(pageXiii(page)).toBeVisible({ timeout: 10_000 });
  await expect(pageXiii(page).getByText(FIRST_LINE)).toBeVisible();
  await expect(pageXiii(page).getByText(LAST_LINE)).toBeVisible();

  // Fixed lore: nothing went to the server, and nothing was added to the diary's memories.
  expect(await replies()).toBe(0);
  expect(await page.evaluate(() => localStorage.getItem('enchanted-diary:memories'))).toBeNull();

  // Close it and the ordinary diary returns, ready for writing.
  await pageXiii(page).getByRole('button', { name: 'close the page' }).click();
  await expect(pageXiii(page)).toHaveCount(0);
  await expect(page.getByLabel('Your message to the diary')).toBeEnabled();
  await type(page, 'Hello again');
  await expect.poll(() => replyText(page), { timeout: 20_000 }).toContain('I read "Hello again"');
});

test('the clue fades like any reply, but Page XIII stays open until it is closed', async ({ page }) => {
  await openFresh(page);
  await type(page, 'Do you have any secrets?');
  await expect.poll(() => replyText(page), { timeout: 20_000 }).toBe(CLUE);
  // Reading time plus five seconds, then the ink sinks back into the page.
  await expect(page.locator('.ink-reply')).toHaveCount(0, { timeout: 25_000 });

  await type(page, 'curious');
  await expect(pageXiii(page)).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(20_000); // well past any reply's fade timer
  await expect(pageXiii(page)).toBeVisible();
});

test('Escape also closes Page XIII', async ({ page }) => {
  await openFresh(page);
  await type(page, 'any secrets?');
  await expect.poll(() => replyText(page), { timeout: 20_000 }).toBe(CLUE);
  await type(page, 'the first word is CURIOUS!');
  await expect(pageXiii(page)).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('Escape');
  await expect(pageXiii(page)).toHaveCount(0);
});

test('incorrect answers keep the page sealed and never reveal the word', async ({ page }) => {
  await openFresh(page);
  await type(page, 'Are you hiding something?');
  await expect.poll(() => replyText(page), { timeout: 20_000 }).toBe(CLUE);

  await type(page, 'Ambitious');
  await expect.poll(() => replyText(page), { timeout: 20_000 }).toMatch(/does not turn the lock/);
  await type(page, 'curious, ambitious, meticulous');
  await expect.poll(() => replyText(page), { timeout: 20_000 }).toMatch(/only one key/);
  await expect(pageXiii(page)).toHaveCount(0);
  expect(await replies()).toBe(0);

  // Ordinary conversation that merely contains the word goes to the diary as usual.
  await type(page, "I'm curious, tell me more");
  await expect.poll(() => replyText(page), { timeout: 20_000 }).toContain(`I read "I'm curious, tell me more"`);
  await expect(pageXiii(page)).toHaveCount(0);
  expect(await replies()).toBeGreaterThan(0);
});

test('the word means nothing before the clue has been given', async ({ page }) => {
  await openFresh(page);
  await type(page, 'curious');
  await expect.poll(() => replyText(page), { timeout: 20_000 }).toContain('I read "curious"');
  await expect(pageXiii(page)).toHaveCount(0);
});

test('repeat visits: progress lasts for the session, then the next visitor starts sealed', async ({ page, browser }) => {
  await openFresh(page);
  await type(page, 'Do you have secrets?');
  await expect.poll(() => replyText(page), { timeout: 20_000 }).toBe(CLUE);
  await type(page, 'curious');
  await expect(pageXiii(page)).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'close the page' }).click();

  // Same session, page reloaded: asking again points back; the word reopens the page.
  await page.reload();
  await openCover(page);
  await type(page, 'Any secrets?');
  await expect.poll(() => replyText(page), { timeout: 20_000 }).toMatch(/already looked beneath these pages/);
  await type(page, 'Curious');
  await expect(pageXiii(page)).toBeVisible({ timeout: 10_000 });
  expect(await replies()).toBe(0);

  // A new browser session has to find the clue first.
  const other = await browser.newContext();
  const fresh = await other.newPage();
  await fresh.goto('/');
  await openCover(fresh);
  await type(fresh, 'curious');
  await expect.poll(() => replyText(fresh), { timeout: 20_000 }).toContain('I read "curious"');
  await expect(pageXiii(fresh)).toHaveCount(0);
  await other.close();
});

test('handwriting with pause-to-submit: the clue and the key both work by hand', async ({ page }) => {
  await openFresh(page); // pause-to-submit is on by default

  await mockApi.set({ ocr: { text: 'Any secrets?', unclear: false } });
  await draw(page, HI);
  await expect.poll(() => replyText(page), { timeout: 20_000 }).toBe(CLUE);

  await mockApi.set({ ocr: { text: 'Curious', unclear: false } });
  await draw(page, HI);
  await expect(pageXiii(page)).toBeVisible({ timeout: 20_000 });

  // Only the handwriting had to be read; no reply was composed or streamed.
  const calls = await mockApi.requests();
  expect(calls).toHaveLength(2);
  expect(calls.every((call) => !call.body.stream)).toBe(true);
});

test('handwriting: a corrected reading can unlock the page', async ({ page }) => {
  await openFresh(page);
  await page.getByRole('button', { name: 'Diary settings' }).first().click();
  await page.getByLabel('when it is unsure').check();
  await page.getByRole('button', { name: 'close' }).click();
  await page.evaluate(() => sessionStorage.setItem('enchanted-diary:page-xiii', 'clued'));

  await mockApi.set({ ocr: { text: 'Curiovs', unclear: true } });
  await draw(page, HI);
  await page.getByRole('button', { name: 'Give your words to the diary' }).click();
  const field = page.getByLabel('What the diary read. Correct it if needed.');
  await expect(field).toHaveValue('Curiovs', { timeout: 15_000 });
  await field.fill('Curious');
  await page.getByRole('button', { name: 'yes, that is it' }).click();
  await expect(pageXiii(page)).toBeVisible({ timeout: 10_000 });
});

const SIZES = [
  { name: 'iPhone SE', viewport: devices['iPhone SE'].viewport },
  { name: 'iPhone 15', viewport: devices['iPhone 15'].viewport },
  { name: 'Android small', viewport: { width: 360, height: 640 } },
  { name: 'iPad portrait', viewport: { width: 820, height: 1180 } },
  { name: 'desktop', viewport: { width: 1440, height: 900 } },
];

for (const size of SIZES) {
  test(`Page XIII layout at ${size.name}`, async ({ browser }, testInfo) => {
    const context = await browser.newContext({ viewport: size.viewport, hasTouch: size.name !== 'desktop', deviceScaleFactor: 2 });
    const page = await context.newPage();
    await openFresh(page);
    await page.evaluate(() => sessionStorage.setItem('enchanted-diary:page-xiii', 'clued'));
    await type(page, 'curious');
    const dialog = pageXiii(page);
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(9_000); // let every line of ink surface

    const { width, height } = size.viewport;
    const box = (await dialog.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.y + box.height).toBeLessThanOrEqual(height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // The letter never spills sideways out of the leaf.
    const overflow = await dialog.locator('.page-xiii__leaf').evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);

    const close = dialog.getByRole('button', { name: 'close the page' });
    await close.scrollIntoViewIfNeeded();
    const closeBox = (await close.boundingBox())!;
    expect(closeBox.y + closeBox.height).toBeLessThanOrEqual(height);
    expect(closeBox.height).toBeGreaterThanOrEqual(24);

    const path = testInfo.outputPath('page-xiii.png');
    await dialog.locator('.page-xiii__leaf').evaluate((el) => el.scrollTo(0, 0));
    await page.screenshot({ path });
    await testInfo.attach('page-xiii', { path, contentType: 'image/png' });

    if (size.name !== 'desktop') await close.tap();
    else await close.click();
    await expect(dialog).toHaveCount(0);
    await context.close();
  });
}
