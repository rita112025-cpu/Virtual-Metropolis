// Mutation testing for sim-core (TEST_PLAN §3: sim-core >= 75% in P1-P10; math/, kernel/ledger, save/ >= 85%).
// Runs the commit test tier (VM_TEST_TIER unset) with per-test coverage so each mutant only re-runs the
// tests that cover it.

/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  testRunner: 'vitest',
  vitest: { configFile: 'vitest.config.ts' },
  coverageAnalysis: 'perTest',
  mutate: [
    'packages/sim-core/src/**/*.ts',
    '!packages/sim-core/src/index.ts', // re-exports only
  ],
  reporters: ['clear-text', 'progress', 'json', 'html'],
  jsonReporter: { fileName: 'reports/mutation/mutation.json' },
  htmlReporter: { fileName: 'reports/mutation/mutation.html' },
  thresholds: { high: 85, low: 75, break: null }, // judged per area in the evidence, never lowered here
  timeoutMS: 60000,
  // 31 runners (the default on this machine) exhausted Windows resources at 91% (child exit 0xC000026B).
  concurrency: 8,
  tempDirName: '.stryker-tmp',
  cleanTempDir: true,
};
