import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['{apps,packages}/*/test/**/*.test.ts'],
    // Fails worker tests whose hand-built workers miss an activity (see file).
    setupFiles: ['apps/worker/test/unregistered-activity-gate.ts'],
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
