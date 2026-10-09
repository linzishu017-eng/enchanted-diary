// Verifies an installed app picks up a new deployment instead of staying on the cached build,
// and that the swap waits while the diary is open. Builds the client three times.
import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';

test.describe.configure({ mode: 'serial' });

const outDir = mkdtempSync(join(tmpdir(), 'diary-pwa-'));
const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

function build(id: string) {
  execFileSync('npx', ['vite', 'build', '--outDir', outDir, '--emptyOutDir'], {
    cwd: join(process.cwd(), 'client'),
    env: { ...process.env, BUILD_ID: id },
    stdio: 'ignore',
  });
}

let server: Server;
let origin = '';

test.beforeAll(async () => {
  build('v1');
  // A static host like Vercel: files from disk, always revalidated.
  server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    let file = join(outDir, path === '/' ? 'index.html' : path);
    try {
      if (!statSync(file).isFile()) throw new Error();
    } catch {
      file = join(outDir, 'index.html');
    }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(readFileSync(file));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  origin = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
});

test.afterAll(() => {
  server?.close();
  rmSync(outDir, { recursive: true, force: true });
});

// Tolerates the page reloading underneath the probe (which is the point of the test).
const buildId = (page: Page) =>
  page.evaluate(() => document.documentElement.dataset.build).catch(() => 'reloading');
const foreground = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
const background = (page: Page) =>
  page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });

test('a new deployment replaces the cached app, but never mid-conversation', async ({ page }) => {
  await page.goto(origin);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  expect(await buildId(page)).toBe('v1');

  // Offline-capable: the cached shell loads from the service worker.
  expect(await page.evaluate(async () => (await caches.keys()).length)).toBeGreaterThan(0);

  // Deploy v2 while the cover is showing: returning to the app picks it up and reloads.
  build('v2');
  await foreground(page);
  await expect.poll(() => buildId(page), { timeout: 30_000 }).toBe('v2');

  // Deploy v3 while the diary is open: the update waits...
  await page.getByRole('button', { name: 'Open the diary' }).click();
  build('v3');
  await foreground(page);
  await page.waitForTimeout(5_000);
  expect(await buildId(page)).toBe('v2');
  await expect(page.locator('canvas')).toBeVisible();

  // ...until the app goes to the background.
  await background(page);
  await expect.poll(() => buildId(page), { timeout: 30_000 }).toBe('v3');
});
