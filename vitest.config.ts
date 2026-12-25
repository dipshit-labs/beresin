import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    fsModuleCache: true,
    projects: ['apps/*/vitest.config.ts'],
    reporters: ['default', process.env.CI ? 'github-actions' : {}],
  },
})
