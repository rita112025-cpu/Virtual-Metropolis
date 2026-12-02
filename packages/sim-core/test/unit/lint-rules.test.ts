import { describe, expect, it } from 'vitest';
import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';
import { simCoreDeterminismRules } from '../../../../eslint.config.mjs';

const FIXTURES = 'packages/sim-core/test/fixtures/lint';

const BAD = [
  'bad-math-random.ts',
  'bad-math-exp.ts',
  'bad-math-alias.ts',
  'bad-math-computed.ts',
  'bad-math-destructure.ts',
  'bad-math-pass.ts',
  'bad-math-via-object.ts',
  'bad-pow-operator.ts',
  'bad-pow-assign.ts',
  'bad-date.ts',
  'bad-performance.ts',
  'bad-timer.ts',
  'bad-weakref.ts',
  'bad-finalization.ts',
  'bad-intl.ts',
  'bad-locale.ts',
  'bad-globalthis.ts',
  'bad-crypto.ts',
];

function makeLinter(): ESLint {
  return new ESLint({
    overrideConfigFile: true,
    ignore: false,
    overrideConfig: [
      {
        files: ['**/*.ts'],
        languageOptions: { parser: tseslint.parser },
        rules: simCoreDeterminismRules,
      },
    ],
  });
}

describe('T1.3 sim-core determinism lint rules', () => {
  const eslint = makeLinter();

  it.each(BAD)('%s is rejected', async (file) => {
    const [result] = await eslint.lintFiles([`${FIXTURES}/${file}`]);
    const ruleIds = (result?.messages ?? []).map((m) => m.ruleId);
    expect(ruleIds.length, `no lint error reported for ${file}`).toBeGreaterThan(0);
    for (const id of ruleIds) expect(['no-restricted-globals', 'no-restricted-syntax']).toContain(id);
  });

  it('bad-locale.ts reports both locale calls', async () => {
    const [result] = await eslint.lintFiles([`${FIXTURES}/bad-locale.ts`]);
    expect(result?.messages.length).toBe(2);
  });

  it('whitelisted Math members and constants are accepted', async () => {
    const [result] = await eslint.lintFiles([`${FIXTURES}/good.ts`]);
    expect(result?.messages).toEqual([]);
  });

  it('the real sim-core sources pass the rules', async () => {
    const results = await eslint.lintFiles(['packages/sim-core/src/**/*.ts']);
    const errors = results.flatMap((r) => r.messages.map((m) => `${r.filePath}:${m.line} ${m.message}`));
    expect(errors).toEqual([]);
  });
});
