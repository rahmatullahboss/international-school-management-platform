import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['tests/basic-v1/authenticated-http.browser.ts'],
    testTimeout: 120000,
    hookTimeout: 30000,
    maxWorkers: 1,
  },
});
