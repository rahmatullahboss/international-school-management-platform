import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['tests/basic-v1/print-render.browser.tsx'],
    testTimeout: 30000,
    hookTimeout: 30000,
    maxWorkers: 1,
  },
});
