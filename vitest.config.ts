import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
    environmentOptions: {
      jsdom: { url: 'http://localhost/' },
    },
    restoreMocks: true,
    clearMocks: true,
    testTimeout: 20_000,
  },
});
