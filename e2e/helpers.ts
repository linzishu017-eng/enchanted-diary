import { expect, type Page } from '@playwright/test';

const MOCK = 'http://127.0.0.1:8790';

/** Controls the MOCK Anthropic API (see server/test/support/mock-anthropic.ts). */
export const mockApi = {
  async reset() {
    await fetch(`${MOCK}/__mock/reset`, { method: 'POST' });
  },
  async set(state: object) {
    await fetch(`${MOCK}/__mock/state`, { method: 'POST', body: JSON.stringify(state) });
  },
  async requests(): Promise<Array<{ path: string; body: any }>> {
    return (await fetch(`${MOCK}/__mock/requests`)).json();
  },
};

export async function openDiary(page: Page) {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByRole('button', { name: 'Open the diary' }).click();
  await expect(page.locator('canvas')).toBeVisible();
  await page.waitForTimeout(1500); // let the cover animation finish
}

type Stroke = Array<[number, number]>;

/** Draws strokes on the writing canvas; coordinates are relative to its top-left corner. */
export async function draw(page: Page, strokes: Stroke[], { holdLastMs = 0 } = {}) {
  const box = (await page.locator('canvas').boundingBox())!;
  for (const [i, stroke] of strokes.entries()) {
    const [x0, y0] = stroke[0];
    await page.mouse.move(box.x + x0, box.y + y0);
    await page.mouse.down();
    for (const [x, y] of stroke.slice(1)) await page.mouse.move(box.x + x, box.y + y, { steps: 6 });
    if (i === strokes.length - 1 && holdLastMs) {
      await page.waitForTimeout(holdLastMs);
      return; // caller releases
    }
    await page.mouse.up();
  }
}

/** "Hi" in block strokes. */
export const HI: Stroke[] = [
  [[40, 80], [40, 140]],
  [[40, 110], [75, 110]],
  [[75, 80], [75, 140]],
  [[100, 100], [100, 140]],
  [[100, 85], [101, 86]],
];

/** 中人大 — simple Chinese characters drawn stroke by stroke. */
export const ZHONG_REN_DA: Stroke[] = [
  // 中
  [[40, 90], [40, 130]],
  [[40, 90], [90, 90], [90, 130]],
  [[40, 128], [90, 128]],
  [[65, 70], [65, 160]],
  // 人
  [[150, 70], [140, 110], [115, 155]],
  [[146, 100], [160, 130], [180, 155]],
  // 大
  [[205, 100], [265, 100]],
  [[236, 70], [230, 115], [205, 160]],
  [[236, 110], [250, 135], [270, 160]],
];

export const replyText = (page: Page) => page.locator('.ink-reply').getAttribute('aria-label');

/**
 * Draws strokes with a finger, through real touch events (Chromium turns them into touch
 * pointer events, as iOS Safari does). Coordinates are relative to the canvas.
 */
export async function touchDraw(page: Page, strokes: Stroke[], { holdLastMs = 0 } = {}) {
  const cdp = await page.context().newCDPSession(page);
  const box = (await page.locator('canvas').boundingBox())!;
  const at = ([x, y]: [number, number]) => [{ x: box.x + x, y: box.y + y, id: 1, radiusX: 4, radiusY: 4, force: 0.5 }];
  for (const [i, stroke] of strokes.entries()) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(stroke[0]) });
    for (let p = 1; p < stroke.length; p++) {
      const [x0, y0] = stroke[p - 1];
      const [x1, y1] = stroke[p];
      for (let s = 1; s <= 6; s++) {
        const point: [number, number] = [x0 + ((x1 - x0) * s) / 6, y0 + ((y1 - y0) * s) / 6];
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(point) });
      }
    }
    if (i === strokes.length - 1 && holdLastMs) await page.waitForTimeout(holdLastMs);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }
  await cdp.detach();
}

/** Recognition (image) requests the server sent to the mock model, not counting the re-read. */
export async function ocrRequests() {
  return (await mockApi.requests()).filter((r) => r.body.messages?.[0]?.content?.[0]?.type === 'image');
}

/** Streamed reply requests, i.e. messages the diary actually answered. */
export async function replyRequests() {
  return (await mockApi.requests()).filter((r) => r.body.stream);
}
