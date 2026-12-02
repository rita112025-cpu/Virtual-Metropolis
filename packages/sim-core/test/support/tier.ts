// Test tiers: 'commit' (default, fast; also used by Stryker) and 'gate' (phase gate / nightly).
// Select with the environment variable VM_TEST_TIER=gate.

type EnvHost = { process?: { env?: Record<string, string | undefined> } };

export const TIER: 'commit' | 'gate' =
  (globalThis as EnvHost).process?.env?.['VM_TEST_TIER'] === 'gate' ? 'gate' : 'commit';

export function bySize(commit: number, gate: number): number {
  return TIER === 'gate' ? gate : commit;
}
