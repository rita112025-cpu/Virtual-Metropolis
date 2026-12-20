// Bit-exact golden vectors for dmath (ROADMAP P1, reviewer round 10): the exact IEEE-754 output bits of every
// function for a fixed set of inputs. The accuracy tests only bound the error (<= 2 ULP); a change to a
// polynomial term can silently move outputs to a different set of bits that still meets the bound, and every
// engine would still agree with every other. This table pins the bits, so any such change fails loudly and must
// be recorded as an algorithm change (regenerate with VM_GOLDEN_UPDATE=1, which re-validates every value
// against the high-precision reference before writing).
//
// Shared by test/integration/dmath-golden.test.ts (Node) and test/e2e/determinism (Chromium/Firefox/WebKit).

import { cos, exp, log, pow, sigmoid, sin, tanh, TRIG_MAX_ARG } from '../../packages/sim-core/src/math/dmath.js';
import { Pcg32 } from '../../packages/sim-core/src/math/rng.js';

export type UnaryName = 'exp' | 'log' | 'sin' | 'cos' | 'tanh' | 'sigmoid';
export const UNARY: readonly UnaryName[] = ['exp', 'log', 'sin', 'cos', 'tanh', 'sigmoid'];

export interface GoldenFile {
  readonly version: 1;
  readonly note: string;
  readonly unary: Record<UnaryName, Array<[string, string]>>; // [input bits, output bits], 16 hex digits each
  readonly pow: Array<[string, string, string]>; // [x bits, y bits, output bits]
}

const view = new DataView(new ArrayBuffer(8));

export function bitsHex(x: number): string {
  view.setFloat64(0, x);
  return view.getBigUint64(0).toString(16).padStart(16, '0');
}

export function fromHex(h: string): number {
  view.setBigUint64(0, BigInt(`0x${h}`));
  return view.getFloat64(0);
}

const FUNCTIONS: Record<UnaryName, (x: number) => number> = { exp, log, sin, cos, tanh, sigmoid };
export const evalUnary = (name: UnaryName, x: number): number => FUNCTIONS[name](x);
export const evalPow = (x: number, y: number): number => pow(x, y);

const HALF_PI = 1.5707963267948966;
const RANDOM_PER_FUNCTION = 40;
/**
 * sin/cos get a much larger random tail: the Payne-Hanek-style correction terms (yLo in the kernels) change the
 * rounded result for only ~2% of arguments, so a 64-point table never exercised them (mutation :188 survived).
 */
const RANDOM_TAIL: Record<UnaryName, number> = { exp: 40, log: 40, sin: 400, cos: 400, tanh: 40, sigmoid: 40 };

const EDGES: Record<UnaryName, number[]> = {
  exp: [0, -0, 1, -1, 0.5, 0.34657359027997264, -0.34657359027997264, 0.3465735902799727, 1e-300, -1e-300, 1e-17, 20, -20, 100, -100, 709.78, 709.782712893384, -708.39, -744.4, -745.1, 3.141592653589793, 0.6931471805599453, 1.0000000000000002, 2.5],
  log: [1, 1.0000000000000002, 0.9999999999999999, 0.5, 2, 2.718281828459045, 1.4142135623730951, 0.7071067811865476, 10, 0.1, 1e-300, 1e-310, 5e-324, 2.2250738585072014e-308, 1.7976931348623157e308, 3, 100, 1e6, 0.3333333333333333, 1234.5678, 4.5, 1.9999999999999998, 1.5, 123456789],
  sin: [0, -0, 1, -1, 0.5, 1e-8, 1e-300, 0.7853981633974483, HALF_PI, 3.141592653589793, 4.71238898038469, 6.283185307179586, 355, 1e4, -1e4, 12345.678, 100000, 523000, 823549.5, TRIG_MAX_ARG, -TRIG_MAX_ARG, 1000 * HALF_PI, 6366 * HALF_PI, 300000 * HALF_PI],
  cos: [0, -0, 1, -1, 0.5, 1e-8, 1e-300, 0.7853981633974483, HALF_PI, 3.141592653589793, 4.71238898038469, 6.283185307179586, 355, 1e4, -1e4, 12345.678, 100000, 523000, 823549.5, TRIG_MAX_ARG, -TRIG_MAX_ARG, 1000 * HALF_PI, 6366 * HALF_PI, 300000 * HALF_PI],
  tanh: [0, -0, 1e-9, 3.7e-9, 3.8e-9, 0.1, 0.5, 0.42362937086239855, 0.99999, 1, 1.00001, 1.5, 2, 5, 10, 21.9, 22, 22.1, 30, -0.5, -1, -5, -30, 1e-300],
  sigmoid: [0, 1, -1, 0.5, -0.5, 1.0000001, -1.0000001, 5, -5, 20, -20, 37, -37, 100, -100, 700, -700, 740, -740, 1e-9, -1e-9, 1e-300, 0.1, -0.1],
};

const POW_EDGES: Array<[number, number]> = [
  [2, 10], [2, 0.5], [2, -0.5], [10, -3], [10, 4.342944819032518], [1.5, 123.3], [0.25, -36], [2.718281828459045, 1],
  [100, 0.5], [1e-5, 3], [3, 0], [0.5, 100], [7, 1 / 3], [1.0000001, 1e6], [1e10, 0.1], [0.9, -50],
  [5, 5], [2, 1023], [2, -1074], [123.456, 2.5], [0.01, 0.5], [16, 0.25], [8, 1 / 3], [1e-300, 0.5],
];

/** Number of golden inputs for a function: hand-picked edges plus the seeded random tail. */
export function expectedSize(name: UnaryName): number {
  return EDGES[name].length + RANDOM_TAIL[name];
}
export const POW_SIZE = POW_EDGES.length + RANDOM_PER_FUNCTION;

function randomInputs(name: UnaryName, rng: Pcg32): number[] {
  const out: number[] = [];
  for (let i = 0; i < RANDOM_TAIL[name]; i++) {
    const u = rng.nextFloat();
    switch (name) {
      case 'exp':
        out.push(-745 + rng.nextFloat() * 1454.78);
        break;
      case 'log':
        out.push(exp(-700 + u * 1400)); // log-uniform over a wide range
        break;
      case 'sin':
      case 'cos':
        out.push(u < 0.4 ? rng.int(-6366, 6366) * HALF_PI : (2 * rng.nextFloat() - 1) * (u < 0.7 ? TRIG_MAX_ARG : 1e4));
        break;
      case 'tanh':
        out.push((2 * u - 1) * (rng.chance(0.5) ? 2 : 30));
        break;
      case 'sigmoid':
        out.push((2 * u - 1) * (rng.chance(0.5) ? 5 : 740));
        break;
    }
  }
  return out;
}

/** The fixed input set for every function (deterministic: hand-picked edges + a seeded random tail). */
export function buildInputs(): { unary: Record<UnaryName, number[]>; pow: Array<[number, number]> } {
  const rng = Pcg32.fromSeed(2026n, 99n);
  const unary = {} as Record<UnaryName, number[]>;
  for (const name of UNARY) unary[name] = [...EDGES[name], ...randomInputs(name, rng)];
  const pows: Array<[number, number]> = [...POW_EDGES];
  for (let i = 0; i < RANDOM_PER_FUNCTION; i++) pows.push([0.01 + rng.nextFloat() * 100, -10 + rng.nextFloat() * 20]);
  return { unary, pow: pows };
}

/** Recomputes every output with the current dmath and returns the entries that differ from `golden` (empty = bit-exact). */
export function goldenMismatches(golden: GoldenFile): string[] {
  const bad: string[] = [];
  for (const name of UNARY) {
    golden.unary[name].forEach(([inHex, outHex], i) => {
      const got = bitsHex(evalUnary(name, fromHex(inHex)));
      if (got !== outHex) bad.push(`${name}[${i}](${inHex}): expected ${outHex}, got ${got}`);
    });
  }
  golden.pow.forEach(([xHex, yHex, outHex], i) => {
    const got = bitsHex(evalPow(fromHex(xHex), fromHex(yHex)));
    if (got !== outHex) bad.push(`pow[${i}](${xHex}, ${yHex}): expected ${outHex}, got ${got}`);
  });
  return bad;
}
