// End-to-end flows in a real browser against the real server + a MOCK Anthropic API.
import { expect, test } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { draw, HI, mockApi, openDiary, replyText, ZHONG_REN_DA } from './helpers';

test.beforeEach(async () => {
  await mockApi.reset();
});

test('typing mode: reply streams in, then the diary remembers the exchange', async ({ page }) => {
  await openDiary(page);
  await page.getByRole('button', { name: 'Switch to typing' }).click();
  await page.getByLabel('Your message to the diary').fill('My name is Ana');
  await page.keyboard.press('Enter');

  // The reply materialises progressively: catch it part-way through.
  const reply = page.locator('.ink-reply');
  await expect(reply).toBeVisible({ timeout: 10_000 });
  const partial = (await reply.textContent()) ?? '';
  await expect(reply).toHaveAttribute('aria-label', 'I read "My name is Ana". I remember 0 earlier pages.', { timeout: 15_000 });
  expect(partial.length).toBeLessThan('I read "My name is Ana". I remember 0 earlier pages.'.length);

  const memories = await page.evaluate(() => JSON.parse(localStorage.getItem('enchanted-diary:memories') ?? '[]'));
  expect(memories).toEqual([
    { role: 'writer', text: 'My name is Ana' },
    { role: 'diary', text: 'I read "My name is Ana". I remember 0 earlier pages.' },
  ]);

  // Second message carries the history.
  await page.getByLabel('Your message to the diary').fill('Do you remember me?');
  await page.keyboard.press('Enter');
  await expect(reply).toHaveAttribute('aria-label', 'I read "Do you remember me?". I remember 2 earlier pages.', { timeout: 15_000 });
});

test('handwriting: with pause-to-submit turned off, nothing is sent until the quill is pressed', async ({ page }) => {
  await openDiary(page);
  await page.getByRole('button', { name: 'Diary settings' }).first().click();
  await page.getByLabel('Give my handwriting to the diary when I pause').uncheck();
  await page.getByRole('button', { name: 'close' }).click();
  await draw(page, HI);
  await page.waitForTimeout(5_000);
  expect(await mockApi.requests()).toHaveLength(0);

  await mockApi.set({ ocr: { text: 'Hi', unclear: false } });
  await page.getByRole('button', { name: 'Give your words to the diary' }).click();
  await expect.poll(() => replyText(page), { timeout: 20_000 }).toBe('I read "Hi". I remember 0 earlier pages.');

  const [recognize] = await mockApi.requests();
  const image = recognize.body.messages[0].content[0];
  expect(image.type).toBe('image');
  expect(image.source.media_type).toBe('image/png');
});

test('handwriting: pause-to-submit is on by default and never fires while the pen is down', async ({ page }) => {
  await openDiary(page);
  await page.getByRole('button', { name: 'Diary settings' }).first().click();
  await expect(page.getByLabel('Give my handwriting to the diary when I pause')).toBeChecked();
  await page.getByRole('button', { name: 'close' }).click();

  await draw(page, HI.slice(0, 3));
  // Start the last stroke and keep the pen on the page well past the pause length.
  await draw(page, HI.slice(3), { holdLastMs: 5_000 });
  expect(await mockApi.requests()).toHaveLength(0);
  await page.mouse.up();

  // After lifting, the pause elapses and the page is taken.
  await expect.poll(async () => (await mockApi.requests()).length, { timeout: 10_000 }).toBeGreaterThan(0);
  await expect.poll(() => replyText(page), { timeout: 20_000 }).toContain('I read "Hello diary"');
});

test('handwriting: by default an unsure reading is re-read and answered without asking the writer', async ({ page }) => {
  await openDiary(page);
  await mockApi.set({ ocrByModel: { 'claude-haiku-5-5': { text: 'l', unclear: true }, 'claude-sonnet-5-5': { text: 'Hi', unclear: false } } });
  await draw(page, HI);
  await page.getByRole('button', { name: 'Give your words to the diary' }).click();
  await expect.poll(() => replyText(page), { timeout: 20_000 }).toBe('I read "Hi". I remember 0 earlier pages.');
  await expect(page.getByLabel('What the diary read. Correct it if needed.')).toHaveCount(0);
  const models = (await mockApi.requests()).filter((r) => !r.body.stream).map((r) => r.body.model);
  expect(models.slice(0, 2)).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5']);
});

async function showReadBackWhenUnsure(page: import('@playwright/test').Page) {
  await page.getByRole('button', { name: 'Diary settings' }).first().click();
  await page.getByLabel('when it is unsure').check();
  await page.getByRole('button', { name: 'close' }).click();
}

test('handwriting: with read-back turned on, an unsure reading is shown for correction', async ({ page }) => {
  await openDiary(page);
  await showReadBackWhenUnsure(page);
  await mockApi.set({ ocr: { text: 'Hella diery', unclear: true } });
  await draw(page, HI);
  await page.getByRole('button', { name: 'Give your words to the diary' }).click();

  const field = page.getByLabel('What the diary read. Correct it if needed.');
  await expect(field).toHaveValue('Hella diery', { timeout: 15_000 });
  await expect(page.getByText('Your hand is hard to read. Did you write…')).toBeVisible();
  await field.fill('Hello diary');
  await page.getByRole('button', { name: 'yes, that is it' }).click();
  await expect.poll(() => replyText(page), { timeout: 20_000 }).toBe('I read "Hello diary". I remember 0 earlier pages.');
});

test('handwriting: "let me write it again" returns to a blank page without replying', async ({ page }) => {
  await openDiary(page);
  await showReadBackWhenUnsure(page);
  await mockApi.set({ ocr: { text: '???', unclear: true } });
  await draw(page, HI);
  await page.getByRole('button', { name: 'Give your words to the diary' }).click();
  await page.getByRole('button', { name: 'let me write it again' }).click({ timeout: 15_000 });
  await expect(page.getByLabel('What the diary read. Correct it if needed.')).toHaveCount(0);
  const replies = (await mockApi.requests()).filter((r) => r.body.stream);
  expect(replies).toHaveLength(0);
});

test('Chinese handwriting: strokes reach Claude as a clean PNG and the reply flows through', async ({ page }, testInfo) => {
  await openDiary(page);
  await mockApi.set({ ocr: { text: '中人大', unclear: false } });
  await draw(page, ZHONG_REN_DA);
  await page.getByRole('button', { name: 'Give your words to the diary' }).click();
  await expect.poll(() => replyText(page), { timeout: 20_000 }).toBe('I read "中人大". I remember 0 earlier pages.');

  const [recognize] = await mockApi.requests();
  const png = Buffer.from(recognize.body.messages[0].content[0].source.data, 'base64');
  expect(png.readUInt32BE(0)).toBe(0x89504e47);
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  expect(Math.max(width, height)).toBeLessThanOrEqual(1568);
  expect(width).toBeGreaterThan(height); // three characters side by side, cropped to the ink
  const path = testInfo.outputPath('sent-to-claude.png');
  writeFileSync(path, png);
  await testInfo.attach('sent-to-claude.png', { path, contentType: 'image/png' });
});

test('API failures become quiet in-world messages, not crashes', async ({ page }) => {
  await openDiary(page);
  await mockApi.set({ scenario: { kind: 'status', status: 529, type: 'overloaded_error' } });
  await page.getByRole('button', { name: 'Switch to typing' }).click();
  await page.getByLabel('Your message to the diary').fill('hello');
  await page.keyboard.press('Enter');
  await expect.poll(() => replyText(page), { timeout: 20_000 }).toContain('The ink would not reach me');
});

test('an interrupted stream keeps what was already written', async ({ page }) => {
  await openDiary(page);
  await mockApi.set({ scenario: { kind: 'drop_mid_stream' } });
  await page.getByRole('button', { name: 'Switch to typing' }).click();
  await page.getByLabel('Your message to the diary').fill('hello');
  await page.keyboard.press('Enter');
  await expect.poll(() => replyText(page), { timeout: 20_000 }).toBe('I read…');
});

test('questions about the keeper are never answered from thin air', async ({ page }) => {
  // The tests run with an empty knowledge base, so a personal question must be refused in-world.
  await openDiary(page);
  await mockApi.set({ route: { kind: 'personal', search: 'education university' } });
  await page.getByRole('button', { name: 'Switch to typing' }).click();
  await page.getByLabel('Your message to the diary').fill('Where did you study?');
  await page.keyboard.press('Enter');
  await expect.poll(() => replyText(page), { timeout: 20_000 }).toMatch(/sealed|faint|torn|do not hold|blank/);
  const calls = await mockApi.requests();
  expect(calls).toHaveLength(1); // routing only: nothing was composed, nothing streamed
  expect(calls[0].body.stream).toBeFalsy();
});
