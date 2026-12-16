import { defineConfig } from '@playwright/test';

/**
 * Parity suite: every test runs the same scenario on the Topcoat site (TOPCOAT_URL, default
 * http://127.0.0.1:4322) and the SvelteKit site it replaces (SVELTE_URL, default
 * http://127.0.0.1:4331, run from `main`) and compares what a reader sees. Both servers must
 * already be running against the same database.
 */
export default defineConfig({
  testDir: './tests',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    channel: process.env.PW_CHANNEL ?? 'chrome',
    viewport: { width: 1280, height: 900 },
    colorScheme: 'dark'
  }
});
