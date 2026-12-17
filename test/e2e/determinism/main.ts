// Browser entry: runs the shared workload and exposes the result for the Playwright test.
import { computeDeterminism } from './compute.js';

interface ProbeGlobal {
  __VM_RESULT__?: unknown;
  __VM_ERROR__?: string;
}

const g = globalThis as unknown as ProbeGlobal & { document?: { getElementById(id: string): { textContent: string } | null } };

computeDeterminism()
  .then((r) => {
    g.__VM_RESULT__ = r;
    const el = g.document?.getElementById('out');
    if (el) el.textContent = JSON.stringify(r, null, 2);
  })
  .catch((e: unknown) => {
    g.__VM_ERROR__ = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  });
