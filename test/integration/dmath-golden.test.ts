// Bit-exact dmath vectors. Normal run: the current implementation must reproduce every stored bit pattern, and
// the stored values themselves must satisfy the accuracy bounds against the BigInt reference (so the table can
// never freeze an inaccurate result). VM_GOLDEN_UPDATE=1 regenerates the table (validated before writing).
//   Changing an algorithm => regenerate => record it in docs/CHANGELOG-acceptance.md as an algorithm change.
import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { log } from '../../packages/sim-core/src/math/dmath.js';
import {
  buildInputs, bitsHex, evalPow, evalUnary, expectedSize, fromHex, goldenMismatches, POW_SIZE, UNARY,
  type GoldenFile, type UnaryName,
} from '../golden/dmath-golden.js';
import { expRat, expRef, exactOf, logRef, mulRat, relError, sigmoidRef, sinCosRef, tanhRef, ulpError, withinMixedBound, type Rat } from '../../packages/sim-core/test/support/bigref.js';

const FILE = join(dirname(fileURLToPath(import.meta.url)), '../golden/dmath-golden.json');
const NOTE = 'Bit-exact dmath outputs (IEEE-754 binary64, hex). Regenerate only for a deliberate algorithm change: VM_GOLDEN_UPDATE=1 npx vitest run test/integration/dmath-golden.test.ts, then log it in docs/CHANGELOG-acceptance.md.';

/** Accuracy bounds of ROADMAP P1 / CHANGELOG A-001..A-004. Returns an error description or null. */
function violation(name: UnaryName, x: number, out: number): string | null {
  const ref: Rat | { sin: Rat; cos: Rat } =
    name === 'exp' ? expRef(x)
    : name === 'log' ? logRef(x)
    : name === 'tanh' ? tanhRef(x)
    : name === 'sigmoid' ? sigmoidRef(x)
    : sinCosRef(x);
  // The BigInt reference is 320-bit fixed point and cannot resolve |x| below ~2^-300. There tanh(x) = x - x^3/3 rounds
  // to exactly x (the cubic term is below half an ULP of x), so that case is validated exactly instead.
  if (name === 'tanh' && Math.abs(x) < 1e-100) return out === x && Object.is(out, x) ? null : `tanh(${x}) = ${out} must equal x`;
  if (name === 'sin' || name === 'cos') {
    const r = (ref as { sin: Rat; cos: Rat })[name];
    return withinMixedBound(out, r, 2, -60) ? null : `${name}(${x}) = ${out} exceeds 2 ULP + 2^-60`;
  }
  const u = ulpError(out, ref as Rat);
  return u <= 2 ? null : `${name}(${x}) = ${out} is ${u} ULP off`;
}

function powViolation(x: number, y: number, out: number): string | null {
  const ref = expRat(mulRat(exactOf(y), logRef(x)));
  const z = Math.abs(y * log(x));
  const e = relError(out, ref);
  return e <= (3 * z + 4) * 2 ** -53 ? null : `pow(${x}, ${y}) = ${out} has relative error ${e}`;
}

function generate(): GoldenFile {
  const inputs = buildInputs();
  const unary = {} as GoldenFile['unary'];
  for (const name of UNARY) {
    unary[name] = inputs.unary[name].map((x) => {
      const out = evalUnary(name, x);
      const bad = violation(name, x, out);
      if (bad) throw new Error(`refusing to write a golden table with an inaccurate value: ${bad}`);
      return [bitsHex(x), bitsHex(out)] as [string, string];
    });
  }
  const pow = inputs.pow.map(([x, y]) => {
    const out = evalPow(x, y);
    const bad = powViolation(x, y, out);
    if (bad) throw new Error(`refusing to write a golden table with an inaccurate value: ${bad}`);
    return [bitsHex(x), bitsHex(y), bitsHex(out)] as [string, string, string];
  });
  return { version: 1, note: NOTE, unary, pow };
}

const updating = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.['VM_GOLDEN_UPDATE'] === '1';
if (updating) writeFileSync(FILE, `${JSON.stringify(generate(), null, 1)}\n`);
const golden = JSON.parse(readFileSync(FILE, 'utf8')) as GoldenFile;

describe('dmath bit-exact golden vectors', () => {
  it('has the expected number of inputs for every function and the stored inputs are exactly what the generator produces', () => {
    const inputs = buildInputs();
    for (const name of UNARY) {
      expect(golden.unary[name], name).toHaveLength(expectedSize(name)); // 64 each, except sin/cos with a 424-point table
      expect(golden.unary[name].map(([i]) => i), name).toEqual(inputs.unary[name].map(bitsHex));
    }
    expect(golden.pow).toHaveLength(POW_SIZE);
    expect(golden.pow.map(([x, y]) => `${x}:${y}`)).toEqual(inputs.pow.map(([x, y]) => `${bitsHex(x)}:${bitsHex(y)}`));
    expect(golden.version).toBe(1);
  });

  it('the current dmath reproduces every stored output bit for bit', () => {
    expect(goldenMismatches(golden)).toEqual([]);
  });

  it('every stored value is within the accuracy bound of the BigInt reference (the table cannot freeze an inaccurate result)', () => {
    const problems: string[] = [];
    for (const name of UNARY) {
      for (const [inHex, outHex] of golden.unary[name]) {
        const bad = violation(name, fromHex(inHex), fromHex(outHex));
        if (bad) problems.push(bad);
      }
    }
    for (const [xHex, yHex, outHex] of golden.pow) {
      const bad = powViolation(fromHex(xHex), fromHex(yHex), fromHex(outHex));
      if (bad) problems.push(bad);
    }
    expect(problems).toEqual([]);
  });

  it('covers subnormal results, signed zeros, the trig limit and values on both sides of the internal thresholds', () => {
    const bits = (name: UnaryName): Map<string, string> => new Map(golden.unary[name].map(([i, o]) => [i, o]));
    expect(bits('exp').get(bitsHex(-744.4))).toBeDefined(); // subnormal result
    expect(fromHex(bits('exp').get(bitsHex(-744.4)) as string)).toBeLessThan(2.2250738585072014e-308);
    expect(Object.is(fromHex(bits('sin').get(bitsHex(-0)) as string), -0)).toBe(true);
    expect(Object.is(fromHex(bits('tanh').get(bitsHex(-0)) as string), -0)).toBe(true);
    expect(bits('sin').has(bitsHex(823549.5))).toBe(true);
    expect(bits('tanh').has(bitsHex(0.42362937086239855))).toBe(true); // the D-01-01 regression point
  });

  it('a one-bit change to any stored output is reported (the comparison is not vacuous)', () => {
    const tampered: GoldenFile = JSON.parse(JSON.stringify(golden)) as GoldenFile;
    const first = tampered.unary.exp[3] as [string, string];
    first[1] = (BigInt(`0x${first[1]}`) ^ 1n).toString(16).padStart(16, '0');
    const mismatches = goldenMismatches(tampered);
    expect(mismatches).toHaveLength(1);
    expect(mismatches[0]).toMatch(/^exp\[3\]\(/);
  });
});

// Update mode rewrites the golden file before the comparisons above, so those prove nothing: fail on purpose.
if (updating) {
  it('golden rewritten: review the diff and rerun without VM_GOLDEN_UPDATE', () => {
    expect.fail('golden rewritten, review the diff and rerun without the flag');
  });
}
