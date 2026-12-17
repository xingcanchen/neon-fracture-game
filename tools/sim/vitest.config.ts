// Balance runs: npm run balance  (YEARS / SEED env vars change the run)
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tools/sim/**/*.test.ts'],
    env: { BALANCE: '1' },
    silent: false,
  },
});
