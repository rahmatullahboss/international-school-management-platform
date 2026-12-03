import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['tests/basic-v1/management-layout.browser.tsx'],
    testTimeout: 30000,
    maxWorkers: 1,
  },
});
