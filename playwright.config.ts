import { defineConfig, devices } from '@playwright/test';

/**
 * Browser e2e tests. They run the real client and the real API server, but the server
 * talks to a MOCK Anthropic API (server/test/support/mock-anthropic.ts) — no real model
 * calls are made and no API key is needed.
 *
 * Set CHROMIUM_PATH to use an existing Chromium instead of `npx playwright install chromium`.
 */
const MOCK_PORT = 8790;
const API_PORT = 8788;
const WEB_PORT = 5174;
const executablePath = process.env.CHROMIUM_PATH || undefined;

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    launchOptions: { executablePath },
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } }, testIgnore: /pwa-update|iphone/ },
    // iPhone viewport, touch and mobile emulation, in Chromium (WebKit is not needed to run the suite).
    { name: 'iphone', testMatch: /iphone/, use: { ...devices['iPhone 13'], browserName: 'chromium' } },
    { name: 'pwa', testMatch: /pwa-update/, use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: [
    {
      command: `npx tsx server/test/support/mock-anthropic-cli.ts ${MOCK_PORT}`,
      url: `http://127.0.0.1:${MOCK_PORT}/__mock/requests`,
      reuseExistingServer: false,
    },
    {
      command: 'npx tsx server/src/index.ts',
      url: `http://127.0.0.1:${API_PORT}/api/health`,
      reuseExistingServer: false,
      env: {
        PORT: String(API_PORT),
        ANTHROPIC_API_KEY: 'sk-ant-mock-not-a-real-key',
        ANTHROPIC_BASE_URL: `http://127.0.0.1:${MOCK_PORT}`,
        RATE_LIMIT_PER_MINUTE: '1000',
        // A folder that does not exist: the end-to-end tests run against an empty knowledge base.
        KNOWLEDGE_DIR: 'server/test/fixtures/no-knowledge',
      },
    },
    {
      command: `npm run dev --workspace client -- --port ${WEB_PORT} --strictPort`,
      url: `http://localhost:${WEB_PORT}`,
      reuseExistingServer: false,
      env: { VITE_DEV_API_PROXY: `http://127.0.0.1:${API_PORT}` },
    },
  ],
});
