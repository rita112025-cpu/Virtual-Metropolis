// ROADMAP P1: the same workload must produce bit-identical results in Node and in Chromium, Firefox and WebKit.
import { expect, test } from '@playwright/test';
import { computeDeterminism, type DeterminismResult } from './determinism/compute.js';

let reference: DeterminismResult;

test.beforeAll(async () => {
  reference = await computeDeterminism(); // Node (uses Node's built-in CompressionStream)
  expect(reference.goldenMismatches, 'Node differs from test/golden/dmath-golden.json').toEqual([]);
});

test('RNG, dmath, kernel and save -> load -> continue match the Node reference bit for bit', async ({ page, browserName }) => {
  await page.goto('/');
  await page.waitForFunction(() => {
    const g = globalThis as unknown as { __VM_RESULT__?: unknown; __VM_ERROR__?: string };
    return g.__VM_RESULT__ !== undefined || g.__VM_ERROR__ !== undefined;
  }, undefined, { timeout: 120_000 });
  const { result, error } = await page.evaluate(() => {
    const g = globalThis as unknown as { __VM_RESULT__?: unknown; __VM_ERROR__?: string };
    return { result: g.__VM_RESULT__, error: g.__VM_ERROR__ };
  });
  expect(error, `${browserName} threw`).toBeUndefined();
  const r = result as DeterminismResult;
  test.info().annotations.push({ type: 'result', description: JSON.stringify({ browserName, ...r }) });
  // 1) bit-exact against the committed golden table (1,168 dmath outputs), independent of any other engine
  expect(r.goldenMismatches, `${browserName} differs from test/golden/dmath-golden.json`).toEqual([]);
  // 2) identical to the Node reference for everything else (RNG streams, kernel hash, save -> load -> continue)
  expect(r).toEqual(reference);
});
