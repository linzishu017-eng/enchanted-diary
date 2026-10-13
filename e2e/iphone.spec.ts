// iPhone-sized touch flows: finger handwriting, pause-to-submit, the fading reply, typing with the
// on-screen keyboard, and switching modes. These run in Chromium with iPhone emulation (touch
// events, mobile viewport); they cannot reproduce WebKit's own text-selection gestures or the
// real iOS keyboard, which still need checking on a phone.
import { expect, test, type Page } from '@playwright/test';
import { HI, mockApi, ocrRequests, replyRequests, touchDraw } from './helpers';

const quill = (page: Page) => page.getByRole('button', { name: 'Give your words to the diary' });
const field = (page: Page) => page.getByLabel('Your message to the diary');
const toTyping = (page: Page) => page.getByRole('button', { name: 'Switch to typing' });
const toHandwriting = (page: Page) => page.getByRole('button', { name: 'Switch to handwriting' });

/**
 * Stands in for iOS Safari's visual viewport so a test can "open the keyboard": iOS keeps the
 * page (layout viewport) the same size and shrinks only the visible area.
 */
async function fakeVisualViewport(page: Page) {
  await page.addInitScript(() => {
    const vv = Object.assign(new EventTarget(), {
      height: window.innerHeight,
      width: window.innerWidth,
      offsetTop: 0,
      offsetLeft: 0,
      pageTop: 0,
      pageLeft: 0,
      scale: 1,
    });
    Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => vv });
    (window as any).__keyboard = (px: number) => {
      vv.height = window.innerHeight - px;
      vv.dispatchEvent(new Event('resize'));
    };
  });
}

async function openDiary(page: Page) {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByRole('button', { name: 'Open the diary' }).tap();
  await expect(page.locator('canvas')).toBeVisible();
  await page.waitForTimeout(1500);
}

/** The control is on screen and nothing (visible or not) sits on top of its centre. */
async function expectTappable(page: Page, name: string, visible = { top: 0, bottom: Infinity }) {
  const button = page.getByRole('button', { name }).first();
  const box = (await button.boundingBox())!;
  expect(box.y, `${name} top`).toBeGreaterThanOrEqual(visible.top);
  expect(box.y + box.height, `${name} bottom`).toBeLessThanOrEqual(visible.bottom);
  const hit = await button.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return top === el || el.contains(top);
  });
  expect(hit, `${name} is covered by another element`).toBe(true);
}

test.beforeEach(async () => {
  await mockApi.reset();
});

test('finger handwriting never selects text, opens a callout or scrolls the page', async ({ page }) => {
  await openDiary(page);
  await page.evaluate(() => {
    const log = ((window as any).__log = { selections: 0, contextmenus: 0, touchesAllowed: 0 });
    document.addEventListener('selectionchange', () => {
      const s = document.getSelection();
      if (s && !s.isCollapsed && s.toString().length > 0) log.selections++;
    });
    document.addEventListener('contextmenu', (e) => !e.defaultPrevented && log.contextmenus++);
    document.addEventListener('touchstart', (e) => !e.defaultPrevented && log.touchesAllowed++, { passive: true });
    document.addEventListener('touchmove', (e) => !e.defaultPrevented && log.touchesAllowed++, { passive: true });
  });

  // The page is not selectable; the canvas takes every gesture.
  const styles = await page.evaluate(() => {
    const surface = getComputedStyle(document.querySelector('.writing-surface')!);
    const canvas = getComputedStyle(document.querySelector('canvas')!);
    return {
      surface: surface.userSelect || surface.webkitUserSelect,
      canvasSelect: canvas.userSelect || canvas.webkitUserSelect,
      canvasTouch: canvas.touchAction,
    };
  });
  expect(styles).toEqual({ surface: 'none', canvasSelect: 'none', canvasTouch: 'none' });

  // Slow writing, a held finger (long press), and a dot, like the "?" in the screenshot.
  await touchDraw(page, HI.slice(0, 3));
  await touchDraw(page, [[[150, 200], [151, 201]]], { holdLastMs: 1200 });
  await touchDraw(page, [[[60, 260], [60, 261]]]);

  const log = await page.evaluate(() => (window as any).__log);
  expect(log).toEqual({ selections: 0, contextmenus: 0, touchesAllowed: 0 });
  expect(await page.evaluate(() => document.getSelection()?.toString() ?? '')).toBe('');
  expect(await page.evaluate(() => [window.scrollX, window.scrollY, document.scrollingElement!.scrollTop])).toEqual([0, 0, 0]);
  // The strokes landed: undo/clear appear once there is ink.
  await expect(page.getByRole('button', { name: 'Undo last stroke' })).toBeVisible();
});

test('typing stays selectable and editable outside the drawing surface', async ({ page }) => {
  await openDiary(page);
  await toTyping(page).tap();
  const select = await field(page).evaluate((el) => getComputedStyle(el).userSelect || getComputedStyle(el).webkitUserSelect);
  expect(select).toBe('text');
  await field(page).fill('hello there');
  await field(page).evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 5));
  expect(await field(page).evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd))).toBe('hello');
});

test('handwriting is handed over about 3 s after the last stroke, and resuming restarts the wait', async ({ page }) => {
  await openDiary(page);
  await mockApi.set({ ocr: { text: 'Hi', unclear: false } });

  await touchDraw(page, HI.slice(0, 2));
  await expect(quill(page)).toHaveClass(/page-control--awaiting/); // the quill gathers ink
  await page.waitForTimeout(2000);
  await touchDraw(page, HI.slice(2)); // writing resumes before the 3 s are up
  const lastStrokeAt = Date.now();
  await page.waitForTimeout(2000);
  // 4 s after the first strokes, but only 2 s after the last: nothing sent yet.
  expect(await ocrRequests()).toHaveLength(0);

  await expect.poll(async () => (await ocrRequests()).length, { timeout: 5000, intervals: [100] }).toBe(1);
  const waited = Date.now() - lastStrokeAt;
  expect(waited).toBeGreaterThanOrEqual(2900);
  expect(waited).toBeLessThan(4500);
  await expect(page.locator('.ink-reply')).toHaveAttribute('aria-label', 'I read "Hi". I remember 0 earlier pages.', { timeout: 20_000 });
  expect(await ocrRequests()).toHaveLength(1);
});

test('an empty page is never handed over', async ({ page }) => {
  await openDiary(page);
  await touchDraw(page, HI.slice(0, 1));
  await page.getByRole('button', { name: 'Clear the page' }).tap();
  await page.waitForTimeout(4500);
  expect(await ocrRequests()).toHaveLength(0);
  await expect(quill(page)).toBeDisabled();
});

test('the pause length and turning pause-to-submit off are remembered', async ({ page }) => {
  await openDiary(page);
  await page.getByRole('button', { name: 'Diary settings' }).first().tap();
  await expect(page.getByLabel('Give my handwriting to the diary when I pause')).toBeChecked();
  await expect(page.getByLabel('3 seconds')).toBeChecked();
  await page.getByLabel('5 seconds').check();
  await page.reload();
  await page.getByRole('button', { name: 'Open the diary' }).tap();
  await page.getByRole('button', { name: 'Diary settings' }).first().tap();
  await expect(page.getByLabel('5 seconds')).toBeChecked();
  await page.getByLabel('Give my handwriting to the diary when I pause').uncheck();
  await page.reload();
  await page.getByRole('button', { name: 'Open the diary' }).tap();
  await page.getByRole('button', { name: 'Diary settings' }).first().tap();
  await expect(page.getByLabel('Give my handwriting to the diary when I pause')).not.toBeChecked();
});

test('the quill, a second tap and the pause timer together send the page once', async ({ page }) => {
  await openDiary(page);
  await mockApi.set({ ocr: { text: 'Hi', unclear: false } });
  await touchDraw(page, HI);
  await quill(page).tap();
  await quill(page).tap({ force: true });
  await page.waitForTimeout(4500); // past the pause, so the timer would have fired too
  await expect(page.locator('.ink-reply')).toHaveAttribute('aria-label', /I read "Hi"/, { timeout: 20_000 });
  expect(await ocrRequests()).toHaveLength(1);
  expect(await replyRequests()).toHaveLength(1);
});

test('two taps or two Returns in the same instant send the message once', async ({ page }) => {
  await openDiary(page);
  await mockApi.set({ ocr: { text: 'Hi', unclear: false } });
  await touchDraw(page, HI);
  // Both taps land in the same instant.
  await quill(page).evaluate((el: HTMLButtonElement) => {
    el.click();
    el.click();
  });
  await expect(page.locator('.ink-reply')).toHaveAttribute('aria-label', /I read "Hi"/, { timeout: 20_000 });
  expect(await ocrRequests()).toHaveLength(1);

  await toTyping(page).tap();
  await field(page).fill('Just once');
  await field(page).evaluate((el) => {
    for (let i = 0; i < 2; i++) {
      el.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertLineBreak', bubbles: true, cancelable: true }));
    }
  });
  await expect(page.locator('.ink-reply')).toHaveAttribute('aria-label', /I read "Just once"/, { timeout: 20_000 });
  expect(await replyRequests()).toHaveLength(2);
});

test("a keyboard that only inserts a line break (no Enter keydown) still sends", async ({ page }) => {
  await openDiary(page);
  await toTyping(page).tap();
  await field(page).fill('Sent by Return');
  await field(page).evaluate((el) =>
    el.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertLineBreak', bubbles: true, cancelable: true })),
  );
  await expect(page.locator('.ink-reply')).toHaveAttribute('aria-label', /I read "Sent by Return"/, { timeout: 20_000 });
});

/** Records, in page time, when the reply finished appearing, started fading and was gone. */
async function watchReply(page: Page) {
  await page.evaluate(() => {
    const t = ((window as any).__reply = {} as Record<string, number>);
    const check = () => {
      const p = document.querySelector('.ink-reply');
      if (p?.getAttribute('aria-label') && !t.finished) t.finished = performance.now();
      if (p?.closest('[data-fading]') && !t.fading) t.fading = performance.now();
      if (t.finished && !p && !t.gone) t.gone = performance.now();
      if (!t.finished && p?.closest('[data-fading]')) t.fadedEarly = 1;
    };
    new MutationObserver(check).observe(document.body, { subtree: true, childList: true, attributes: true });
  });
}

test('a reply stays for its reading time plus 5 s, then its ink fades and the page is ready again', async ({ page }) => {
  await openDiary(page);
  await toTyping(page).tap();
  await watchReply(page);
  await field(page).fill('Hi');
  await quill(page).tap();

  // 'I read "Hi". I remember 0 earlier pages.' = 8 words = 2.4 s at 200 wpm, + 5 s.
  const text = 'I read "Hi". I remember 0 earlier pages.';
  await expect(page.locator('.ink-reply')).toHaveAttribute('aria-label', text, { timeout: 20_000 });
  await expect(page.locator('[data-fading]')).toHaveCount(0);
  await page.waitForTimeout(5000);
  await expect(page.locator('.ink-reply')).toBeVisible(); // still being read
  await expect(page.locator('.ink-reply')).toHaveCount(0, { timeout: 10_000 });

  const t = await page.evaluate(() => (window as any).__reply);
  expect(t.fadedEarly).toBeUndefined(); // never while it was still being written
  expect(t.fading - t.finished).toBeGreaterThanOrEqual(7400 - 50);
  expect(t.fading - t.finished).toBeLessThan(7400 + 400);
  expect(t.gone - t.fading).toBeGreaterThanOrEqual(2500); // a gradual fade, not a jump
  // Ready to write: the prompt is back and the field takes the next message.
  await expect(field(page)).toBeEnabled();
  await expect(field(page)).toHaveAttribute('placeholder', 'Write to me…');
});

test('an older reply’s timer never clears a newer reply', async ({ page }) => {
  await openDiary(page);
  await toTyping(page).tap();
  await watchReply(page);
  await field(page).fill('First');
  await quill(page).tap();
  await expect(page.locator('.ink-reply')).toHaveAttribute('aria-label', /I read "First"/, { timeout: 20_000 });
  const firstDone = Date.now();

  // A long second message, sent before the first reply's 7 s + fade are over.
  const long = 'Tell me ' + Array(30).fill('something').join(' ');
  await field(page).fill(long);
  await quill(page).tap();
  await expect(page.locator('.ink-reply')).toHaveAttribute('aria-label', /I read "Tell me/, { timeout: 30_000 });
  const firstWouldBeGone = firstDone + 7400 + 2600 + 1000;
  if (Date.now() < firstWouldBeGone) await page.waitForTimeout(firstWouldBeGone - Date.now());
  await expect(page.locator('.ink-reply')).toHaveAttribute('aria-label', /I read "Tell me/);
  await expect(page.locator('[data-fading]')).toHaveCount(0);
});

test('switching between typing and handwriting keeps unsent words and ink, at any moment', async ({ page }) => {
  await fakeVisualViewport(page);
  await openDiary(page);
  await touchDraw(page, HI.slice(0, 2));

  await toTyping(page).tap();
  await expect(field(page)).toBeFocused(); // focused inside the tap, so iOS opens the keyboard
  await page.evaluate(() => (window as any).__keyboard(336));
  await field(page).pressSequentially('not sent yet');

  await toHandwriting(page).tap();
  await expect(page.locator('canvas')).toBeVisible();
  await expect(field(page)).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('TEXTAREA'); // keyboard closed
  await page.evaluate(() => (window as any).__keyboard(0));
  await expect(page.getByRole('button', { name: 'Undo last stroke' })).toBeVisible(); // ink survived
  // The pause timer was cancelled by leaving; nothing went off while typing.
  expect(await ocrRequests()).toHaveLength(0);

  await toTyping(page).tap();
  await expect(field(page)).toHaveValue('not sent yet');
  await quill(page).tap();
  await expect(page.locator('.ink-reply')).toHaveAttribute('aria-label', /I read "not sent yet"/, { timeout: 20_000 });

  // Switching mid-reply works too, and back again.
  await field(page).fill('again');
  await quill(page).tap();
  await expect(page.locator('.ink-absorb, .ink-reply').first()).toBeVisible({ timeout: 10_000 });
  await toHandwriting(page).tap();
  await expect(page.locator('canvas')).toBeVisible();
  await toTyping(page).tap();
  await expect(field(page)).toBeVisible();
});

for (const phone of [
  { name: 'iPhone 13', viewport: { width: 390, height: 664 }, keyboard: 336 },
  { name: 'iPhone SE', viewport: { width: 375, height: 548 }, keyboard: 300 },
]) {
  test(`${phone.name}: with the keyboard open, typing, sending and switching back all work`, async ({ page }, testInfo) => {
    await page.setViewportSize(phone.viewport);
    await fakeVisualViewport(page);
    await openDiary(page);
    await toTyping(page).tap();
    await page.evaluate((px) => (window as any).__keyboard(px), phone.keyboard);
    await expect(page.locator('html')).toHaveClass(/keyboard-open/);

    // Everything needed sits in the strip above the keyboard, and nothing covers the controls.
    const visible = { top: 0, bottom: phone.viewport.height - phone.keyboard };
    await field(page).fill('Hello from the train');
    const box = (await field(page).boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeLessThan(visible.bottom - 40);
    await expectTappable(page, 'Give your words to the diary', visible);
    await expectTappable(page, 'Switch to handwriting', visible);
    await expectTappable(page, 'Diary settings', visible);
    const path = testInfo.outputPath('keyboard-open.png');
    await page.screenshot({ path });
    await testInfo.attach('keyboard-open', { path, contentType: 'image/png' });

    await quill(page).tap();
    await expect(page.locator('.ink-reply')).toHaveAttribute('aria-label', /I read "Hello from the train"/, { timeout: 20_000 });
    await expectTappable(page, 'Switch to handwriting', visible);

    await toHandwriting(page).tap();
    await page.evaluate(() => (window as any).__keyboard(0));
    await expect(page.locator('html')).not.toHaveClass(/keyboard-open/);
    await expect(page.locator('canvas')).toBeVisible();
    await expectTappable(page, 'Switch to typing', { top: 0, bottom: phone.viewport.height });
    await expectTappable(page, 'Give your words to the diary', { top: 0, bottom: phone.viewport.height });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

test('while the diary finds its answer the page stays still: no spinner, no "thinking", nothing technical', async ({ page }) => {
  await openDiary(page);
  // Hold the answer back for a while, as a slow network or a slow model would.
  await page.route('**/api/reply', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 6000));
    await route.continue();
  });
  await toTyping(page).tap();
  await field(page).fill('why lin do this diary');
  await quill(page).tap();

  // The words sink into the parchment; sighted visitors see only a faint, still dampness.
  await expect(page.getByRole('status')).toHaveText('Your words sink into the page.');
  await page.waitForTimeout(3500);
  await expect(page.getByRole('status')).toHaveText('The diary is writing back.');
  await expect(page.locator('.ink-absorb')).toBeVisible();
  await expect(page.locator('.ink-reply, .ink-blot, [role="progressbar"], progress')).toHaveCount(0);
  const visible = await page.evaluate(() => {
    const clone = document.body.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('.sr-only, script, style').forEach((el) => el.remove());
    return clone.innerText ?? clone.textContent;
  });
  expect(visible).not.toMatch(/thinking|generating|loading|processing|\bOCR\b|claude|\bAPI\b|token|model/i);
  // Still: nothing on the page is animating in a loop.
  const looping = await page.evaluate(() =>
    document.getAnimations().filter((a) => (a.effect?.getTiming().iterations ?? 1) === Infinity).length,
  );
  expect(looping).toBe(0);

  // Then the answer writes itself in, and the dampness dries.
  await expect(page.locator('.ink-reply')).toHaveAttribute('aria-label', 'I read "why lin do this diary". I remember 0 earlier pages.', {
    timeout: 20_000,
  });
  await expect(page.locator('.ink-absorb')).toHaveCount(0);
  await expect(page.getByRole('status')).toHaveText('');
});
