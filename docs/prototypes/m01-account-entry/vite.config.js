import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  envDir: false,
  oxc: { jsx: { runtime: 'automatic' } },
  build: {
    rolldownOptions: {
      // Base UI's client directives are redundant in a browser-only bundle.
      checks: { moduleLevelDirective: false },
    },
  },
})
