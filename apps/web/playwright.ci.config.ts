import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import demo from './playwright.config'

// The Account and Service journeys land independently of the shared runner.
const specs = ['04-demo-launcher.spec.ts']
const absent: string[] = []
for (const file of ['05-m01-password-account-entry.spec.ts', '06-m04-service-authoring.spec.ts']) {
  if (existsSync(join(import.meta.dirname, 'e2e', file))) {
    specs.push(file)
  } else {
    absent.push(file)
  }
}

export default defineConfig({
  ...demo,
  forbidOnly: true,
  reporter: [['./e2e/ci-reporter.ts', { absent, specs }]],
  testMatch: specs.map(file => `**/${file}`),
  use: { ...demo.use, trace: 'off' },
})
