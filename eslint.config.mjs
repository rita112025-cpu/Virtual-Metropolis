// ESLint flat config.
// sim-core determinism rules (ARCHITECTURE §5): only whitelisted Math members, no ** operator,
// no clocks / timers / locale / GC-observable / host globals.
import tseslint from 'typescript-eslint';

const MATH_ALLOWED = 'sqrt|abs|floor|ceil|trunc|round|min|max|imul|fround|sign|clz32';
const MATH_CONSTANT = '[A-Z][A-Z0-9_]*';

const BANNED_GLOBALS = [
  'Date', 'performance', 'crypto', 'setTimeout', 'setInterval', 'setImmediate', 'clearTimeout',
  'clearInterval', 'queueMicrotask', 'requestAnimationFrame', 'requestIdleCallback', 'WeakRef',
  'FinalizationRegistry', 'Intl', 'window', 'document', 'navigator', 'self', 'globalThis', 'global',
  'process', 'require', 'fetch', 'XMLHttpRequest', 'localStorage', 'sessionStorage', 'indexedDB',
  'SharedArrayBuffer', 'Atomics', 'Worker', 'postMessage', 'eval', 'Function',
];

export const simCoreDeterminismRules = {
  'no-restricted-globals': [
    'error',
    ...BANNED_GLOBALS.map((name) => ({ name, message: `sim-core must be deterministic and host-independent: '${name}' is not allowed.` })),
  ],
  'no-restricted-syntax': [
    'error',
    {
      selector: `MemberExpression[object.name='Math'][computed=false]:not([property.name=/^(${MATH_ALLOWED})$/]):not([property.name=/^${MATH_CONSTANT}$/])`,
      message: 'Only exact Math members are allowed in sim-core; use math/dmath for transcendental functions.',
    },
    {
      selector: "MemberExpression[object.name='Math'][computed=true]",
      message: 'Computed access on Math can bypass the determinism whitelist.',
    },
    {
      selector: ":not(MemberExpression) > Identifier[name='Math']",
      message: 'Math may only be used directly as Math.<member> (no aliasing, destructuring or passing it around).',
    },
    {
      selector: "MemberExpression[property.name='Math']",
      message: 'Accessing Math through another object can bypass the determinism whitelist.',
    },
    { selector: "BinaryExpression[operator='**']", message: 'The ** operator is Math.pow; use dmath.pow or dmath.powInt.' },
    { selector: "AssignmentExpression[operator='**=']", message: 'The **= operator is Math.pow; use dmath.pow or dmath.powInt.' },
    {
      selector: 'MemberExpression[property.name=/^(toLocaleString|toLocaleDateString|toLocaleTimeString|localeCompare)$/]',
      message: 'Locale-dependent formatting/comparison is not deterministic across hosts.',
    },
  ],
};

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**', '**/dist/**', '**/build/**', 'coverage/**', 'reports/**', '.stryker-tmp/**',
      'test-results/**', 'playwright-report/**', 'packages/sim-core/test/fixtures/lint/**',
    ],
  },
  ...tseslint.configs.recommended,
  {
    files: ['packages/sim-core/src/**/*.ts'],
    rules: simCoreDeterminismRules,
  },
  {
    files: ['**/*.test.ts', '**/test/support/**/*.ts'],
    rules: { 'no-console': 'error' },
  },
);
