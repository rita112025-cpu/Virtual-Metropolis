import { describe, expect, it } from 'vitest';
import { Ledger, LedgerError } from '../../src/kernel/ledger.js';
import { ledgerPortFor } from '../../src/kernel/ledger-port.js';
import { AccountKind, FirmSector } from '../../src/kernel/ledger-reasons.js';
import { cents } from '../../src/math/money.js';

const c = cents;
const codeOf = (f: () => unknown): string => {
  try {
    f();
    return 'ok';
  } catch (e) {
    return e instanceof LedgerError ? e.code : 'foreign';
  }
};

function setup() {
  const ledger = new Ledger();
  const population = ledgerPortFor(ledger, 'population');
  const development = ledgerPortFor(ledger, 'development');
  const economy = ledgerPortFor(ledger, 'economy');
  const finance = ledgerPortFor(ledger, 'finance');
  const hh = population.openHousehold();
  population.transfer(population.outsideWorld, hh, c(1000), 'hh.immigrate');
  const firm = development.openFirm(FirmSector.Industry);
  development.transfer(development.outsideWorld, firm, c(100), 'firm.open');
  return { ledger, population, development, economy, finance, hh, firm };
}

describe('LedgerPort enforces the reason whitelist on every transfer method', () => {
  it('transferUpTo checks the initiating system', () => {
    const { population, finance, hh } = setup();
    expect(codeOf(() => finance.transferUpTo(hh, finance.landlords, c(10), 'rent'))).toBe('reason-not-owned');
    expect(population.transferUpTo(hh, population.landlords, c(10), 'rent')).toEqual({ paid: 10, unpaid: 0 });
    expect(codeOf(() => population.transferUpTo(hh, population.city, c(1), 'nope'))).toBe('unknown-reason');
  });

  it('transferCapped checks the initiating system and books liability', () => {
    const { economy, finance, firm, hh } = setup();
    expect(codeOf(() => finance.transferCapped(firm, hh, c(10), 'wage'))).toBe('ok'); // F7 is economy + finance
    expect(codeOf(() => ledgerPortFor(new Ledger(), 'population').transferCapped(firm, hh, c(1), 'wage'))).toBe('reason-not-owned');
    expect(economy.transferCapped(firm, hh, c(150), 'wage')).toBe(90);
    expect(economy.liability(firm)).toBe(60);
  });

  it('read methods pass straight through to the ledger', () => {
    const { ledger, population, hh, firm } = setup();
    expect(population.balance(hh)).toBe(ledger.balance(hh));
    expect(population.liability(firm)).toBe(0);
    expect(population.isOpen(hh)).toBe(true);
    expect(population.isOpen(-1)).toBe(false);
    expect(population.kindOf(hh)).toBe(AccountKind.Household);
    expect(population.kindOf(firm)).toBe(AccountKind.Firm);
    expect([population.city, population.landlords, population.outsideWorld, population.bondholders]).toEqual([
      ledger.city, ledger.landlords, ledger.outsideWorld, ledger.bondholders,
    ]);
  });

  it('closeAccount really closes owned accounts and refuses singletons for everyone', () => {
    const { population, development, economy, hh, firm } = setup();
    population.transfer(hh, population.outsideWorld, population.balance(hh), 'hh.emigrate');
    population.closeAccount(hh);
    expect(population.isOpen(hh)).toBe(false);
    economy.transfer(firm, economy.outsideWorld, economy.balance(firm), 'firm.close');
    economy.closeAccount(firm);
    expect(economy.isOpen(firm)).toBe(false);
    for (const port of [population, development, economy]) {
      expect(codeOf(() => port.closeAccount(port.city))).toBe('account-not-owned');
      expect(codeOf(() => port.closeAccount(port.landlords))).toBe('account-not-owned');
    }
  });

  it('error messages name the system and the reason or action', () => {
    const { finance, population, hh } = setup();
    expect(() => population.transfer(hh, population.city, c(1), 'tax.income')).toThrow(/system 'population' may not initiate 'tax\.income'/);
    expect(() => finance.openHousehold()).toThrow(/system 'finance' may not open household accounts/);
    expect(() => population.openFirm(FirmSector.Office)).toThrow(/system 'population' may not open firm accounts/);
    expect(() => finance.closeAccount(hh)).toThrow(/system 'finance' may not close accounts of kind 2/);
    expect(() => population.transfer(hh, population.city, c(1), 'nope')).toThrow(/unknown ledger reason 'nope'/);
  });
});
