import { defineConfig, devices } from '@playwright/test'

import { loadE2EConfig } from './e2e/helpers/config'

const e2eConfig = loadE2EConfig()

export default defineConfig({
  expect: {
    timeout: 15_000,
  },
  // The 4 smoke journeys share the seeded demo Workspace, active capacity counters,
  // and live PostgreSQL/agent queue state, so they must run sequentially with 1 worker.
  fullyParallel: false,
  globalSetup: './e2e/global-setup.ts',
  outputDir: './test-results',
  reporter: [['list'], ['html', { open: 'never', outputFolder: './playwright-report' }]],
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { height: 800, width: 1280 },
      },
    },
  ],
  // Mid-journey retries are disabled because these tests mutate live database state,
  // consume single-use magic links, and invoke the live Commission Agent. Re-run with
  // a clean demo reset instead of retrying a partially mutated journey.
  retries: 0,
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  // Budget for Flow 3's two sequential live Commission Agent waits (initial analysis + resumed
  // analysis after Guest clarification reply) plus browser interactions and cleanup.
  timeout: Math.max(180_000, e2eConfig.agentTimeoutMs * 2 + 90_000),
  workers: 1,
  use: {
    baseURL: e2eConfig.baseUrl,
    locale: 'id-ID',
    screenshot: 'only-on-failure',
    timezoneId: 'Asia/Jakarta',
    trace: 'retain-on-failure',
    video: 'off',
  },
})
