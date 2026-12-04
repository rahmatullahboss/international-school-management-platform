import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: [
      'tests/basic-v1/management-layout.browser.tsx',
      'tests/basic-v1/custom-staff-workspace.browser.tsx',
      'tests/basic-v1/public-landing.browser.tsx',
    ],
    testTimeout: 30000,
    maxWorkers: 1,
  },
});
