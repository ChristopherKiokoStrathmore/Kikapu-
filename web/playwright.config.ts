import { defineConfig, devices } from '@playwright/test'

// End-to-end tests drive the built app on :4173; vite preview proxies /api to a freshly seeded API on :8000
// (scripts/e2e-api.sh locally, the e2e workflow in CI). Set PW_CHANNEL=chrome to use an installed Chrome.
const { defaultBrowserType: _browser, ...pixel } = devices['Pixel 7']

export default defineConfig({
  testDir: 'e2e',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  retries: 0,
  workers: 1,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    ...pixel,
    baseURL: 'http://localhost:4173',
    trace: 'retain-on-failure',
    serviceWorkers: 'block',
    ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}),
  },
  webServer: {
    command: 'npm run build && npm run preview -- --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 240_000,
  },
})
