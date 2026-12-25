import { defineProject } from 'vitest/config'

export default defineProject({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          environment: 'node',
          include: ['src/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'integration',
          environment: 'node',
          hookTimeout: 15_000,
          include: ['test/integration/**/*.test.ts'],
          setupFiles: [],
        },
      },
    ],
  },
})
