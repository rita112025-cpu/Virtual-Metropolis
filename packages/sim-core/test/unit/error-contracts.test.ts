// Error codes, error names and messages are part of the ledger / save contract: callers branch on
// `code`, and the evidence trail relies on messages. Pinned here so none can change silently.
import { describe, expect, it } from 'vitest';
import { Kernel } from '../../src/kernel/kernel.js';
import { Ledger, LedgerError } from '../../src/kernel/ledger.js';
import { ledgerPortFor } from '../../src/kernel/ledger-port.js';
import { AccountKind, FirmSector } from '../../src/kernel/ledger-reasons.js';
import { defineSystem, type AnySystem } from '../../src/kernel/system.js';
import { cents } from '../../src/math/money.js';
import { LoadError, loadGame, saveGame, unwrapEnvelope, wrapEnvelope } from '../../src/save/save.js';
import { toySystems } from '../support/toy-systems.js';

const c = cents;

function caught(f: () => unknown): Error {
  try {
    f();
  } catch (e) {
    return e as Error;
  }
  throw new Error('expected an error');
}

async function caughtAsync(p: Promise<unknown>): Promise<Error> {
  try {
    await p;
  } catch (e) {
    return e as Error;
  }
  throw new Error('expected an error');
}

describe('LedgerError: name, code and message for every failure', () => {
  const ledger = (): { l: Ledger; hh: number } => {
    const l = new Ledger({ initialCapacity: 8 });
    const hh = l.openAccount(AccountKind.Household);
    l.transfer(l.outsideWorld, hh, c(50), 'hh.immigrate');
    return { l, hh };
  };

  it.each<[string, (l: Ledger, hh: number) => unknown, string, RegExp]>([
    ['maxSlots too small', () => new Ledger({ maxSlots: 3 }), 'capacity', /^maxSlots must be an integer in \[4, 16777216\]$/],
    ['opening a singleton kind', (l) => l.openAccount(AccountKind.City as never), 'singleton', /^account kind 1 is a singleton created by the ledger$/],
    ['firm without a sector', (l) => l.openAccount(AccountKind.Firm, FirmSector.None as never), 'endpoint-mismatch', /^firm accounts need a sector$/],
    ['closing a singleton', (l) => l.closeAccount(l.landlords), 'singleton', /^cannot close singleton account 1$/],
    ['closing with a balance', (l, hh) => l.closeAccount(hh), 'close-nonzero', /^account 4 has balance 50; transfer it out first$/],
    ['insufficient funds', (l, hh) => l.transfer(hh, l.city, c(60), 'tax.income'), 'insufficient-funds', /^account 4 has 50, needs 60 for tax\.income$/],
    ['capped payment by a non-firm', (l, hh) => l.transferCapped(hh, l.city, c(1), 'tax.income'), 'endpoint-mismatch', /^transferCapped is only for firm payers$/],
    ['periodFlow of an unknown reason', (l) => l.periodFlow('x'), 'unknown-reason', /^unknown ledger reason 'x'$/],
    ['negative handle', (l) => l.balance(-2), 'unknown-account', /^unknown account -2$/],
    ['invalid amount', (l, hh) => l.transfer(l.outsideWorld, hh, 1.5 as never, 'hh.immigrate'), 'invalid-amount', /^amount 1\.5 must be a non-negative safe integer$/],
  ])('%s', (_n, act, code, message) => {
    const { l, hh } = ledger();
    const e = caught(() => act(l, hh));
    expect(e).toBeInstanceOf(LedgerError);
    expect(e.name).toBe('LedgerError');
    expect((e as LedgerError).code).toBe(code);
    expect(e.message).toMatch(message);
  });

  it('a closed (not reused) slot reports closed-account', () => {
    const { l } = ledger();
    // retire a slot so its handle stays at the current generation but the slot is closed
    const h = l.openAccount(AccountKind.Household);
    const s = l.snapshot();
    const r = Ledger.restore({ ...s, gen: Object.assign(s.gen.slice(), { [h]: 536870911 }) });
    const handle = 536870911 * 16777216 + h;
    r.closeAccount(handle); // retired: generation stays, slot closed
    const e = caught(() => r.balance(handle));
    expect((e as LedgerError).code).toBe('closed-account');
    expect(e.message).toBe(`account ${handle} is closed`);
  });

  it('restore reports invariant violations with the corrupt-snapshot code', () => {
    const { l, hh } = ledger();
    const s = l.snapshot();
    const bal = s.balance.slice();
    bal[hh] = 51;
    const e = caught(() => Ledger.restore({ ...s, balance: bal }));
    expect((e as LedgerError).code).toBe('corrupt-snapshot');
    expect(e.message).toMatch(/^restored ledger violates invariants: INV-MONEY: sum of all balances is 1, expected 0/);
    // two violations are joined with '; ' (full message pinned, including the separator)
    expect(e.message).toBe(
      'restored ledger violates invariants: INV-MONEY: sum of all balances is 1, expected 0; INV-MONEY: internal total != boundary net inflow',
    );
  });

  it('totalAll and internalTotal report non-zero sums exactly (with the sign) and only over open slots', () => {
    const { l, hh } = ledger();
    const g = l as unknown as { bal: Float64Array };
    g.bal[hh] = 53; // +3 from nowhere
    expect(l.totalAll()).toBe(3);
    expect(l.internalTotal()).toBe(53);
    g.bal[hh] = 45; // -5
    expect(l.totalAll()).toBe(-5);
  });

  it('LedgerPort: development may close firms; the error for others names the kind', () => {
    const ledger2 = new Ledger();
    const dev = ledgerPortFor(ledger2, 'development');
    const firm = dev.openFirm(FirmSector.Agri);
    dev.closeAccount(firm);
    expect(dev.isOpen(firm)).toBe(false);
    const e = caught(() => ledgerPortFor(ledger2, 'population').closeAccount(ledger2.city));
    expect((e as LedgerError).code).toBe('account-not-owned');
    expect(e.message).toBe("system 'population' may not close accounts of kind 1");
  });
});

describe('LoadError: name and messages for every decompression-stage failure', () => {
  async function sample(): Promise<{ k: Kernel; file: Uint8Array }> {
    const k = Kernel.create({ seed: 3n, systems: toySystems() });
    k.run(10);
    return { k, file: await saveGame(k, { gameVersion: 'e' }, null) };
  }
  const identity = { compress: async (b: Uint8Array) => b.slice(), decompress: async (b: Uint8Array) => b.slice() };

  it('no decompressor', async () => {
    const { k } = await sample();
    const gz = await saveGame(k, { gameVersion: 'e' }, identity);
    const e = await caughtAsync(loadGame(gz, toySystems(), null));
    expect(e).toBeInstanceOf(LoadError);
    expect(e.name).toBe('LoadError');
    expect((e as LoadError).code).toBe('no-decompressor');
    expect(e.message).toBe('the save is compressed but no decompressor was provided');
  });

  it('decompressor failure, wrong length and wrong checksum', async () => {
    const { k } = await sample();
    const gz = await saveGame(k, { gameVersion: 'e' }, identity);
    const raw = unwrapEnvelope(gz).rawLength;
    const failing = { ...identity, decompress: async () => Promise.reject(new Error('boom')) };
    const e1 = await caughtAsync(loadGame(gz, toySystems(), failing));
    expect(e1.message).toBe('gzip payload could not be decompressed within the declared size');
    expect(((e1 as LoadError).detail as Error).message).toBe('boom');
    const short = { ...identity, decompress: async (b: Uint8Array) => b.slice(1) };
    const e2 = await caughtAsync(loadGame(gz, toySystems(), short));
    expect(e2.message).toBe(`payload is ${raw - 1} bytes, header declares ${raw}`);
    const flipped = { ...identity, decompress: async (b: Uint8Array) => Object.assign(b.slice(), { 0: (b[0] as number) ^ 1 }) };
    const e3 = await caughtAsync(loadGame(gz, toySystems(), flipped));
    expect(e3.message).toBe('uncompressed payload does not match its checksum');
  });

  it('a KernelError other than a version error (e.g. config) becomes corrupt-snapshot', async () => {
    const { file } = await sample();
    const [weather, population] = toySystems() as [AnySystem, AnySystem];
    // same ids and versions, but weather "forgets" to publish a declared field -> KernelError('config')
    const forgetful = defineSystem<unknown>({ ...(weather as unknown as Parameters<typeof defineSystem<unknown>>[0]), publishAll: () => undefined });
    const e = await caughtAsync(loadGame(file, [forgetful, population], null));
    expect((e as LoadError).code).toBe('corrupt-snapshot');
    expect(e.message).toMatch(/fields declared but not published by publishAll: weather\.temp/);
  });

  it('envelope round-trips through wrapEnvelope for the identity codec', async () => {
    const { file } = await sample();
    const env = unwrapEnvelope(file);
    expect(wrapEnvelope(env.stored, env.stored, false)).toEqual(file);
  });
});
