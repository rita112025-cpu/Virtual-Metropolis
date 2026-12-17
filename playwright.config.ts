import { defineConfig } from '@playwright/test';

const PORT = 4317;

export default defineConfig({
  testDir: 'test/e2e',
  testMatch: '**/*.spec.ts',
  timeout: 180_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list'], ['json', { outputFile: 'reports/e2e/results.json' }]],
  outputDir: 'test-results',
  use: { baseURL: `http://127.0.0.1:${PORT}` },
  webServer: {
    // --bypass-lock: Vite's dev-process lock can go stale when Windows reuses a crashed server's PID (it then
    // points at an unrelated live process). --strictPort still fails loudly if a real server holds the port.
    command: `npx vite test/e2e/determinism --port ${PORT} --strictPort --host 127.0.0.1 --bypass-lock`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'firefox', use: { browserName: 'firefox' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
});
