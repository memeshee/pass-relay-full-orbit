import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '../src/domain/amount';
import { evaluateOffer, profileFor } from '../src/domain/match';
import { UNIT } from '../src/domain/amount';

describe('exact amounts', () => {
  it('parses and formats atomic test XLM without floats', () => {
    expect(parseAmount('60')).toBe(60n * UNIT);
    expect(parseAmount('1.0000001')).toBe(10_000_001n);
    expect(parseAmount('0')).toBe(0n);
    expect(formatAmount(62n * UNIT)).toBe('62');
    expect(formatAmount(1_000_000_001n)).toBe('100.0000001');
  });

  it('refuses whitespace, signs, exponent, commas, extra precision and oversized amounts', () => {
    for (const bad of [' 60', '60 ', '-1', '+1', '1e2', '1,000', '60.00000001', '.5', '01', '2000.0000001', '']) {
      expect(() => parseAmount(bad), bad).toThrow();
    }
  });
});

describe('fee-aware offer matching', () => {
  it('refuses a 60 cap at 5% and explains the 2 XLM gap; 62 clears', () => {
    const short = evaluateOffer({ profile: 1, buyerPresent: true, extraMax: 60n * UNIT, upgraderBudget: 62n * UNIT });
    expect(short.ok).toBe(false);
    expect(short.blockers).toContain('ExtraCap');
    expect(short.minimumExtraCap).toBe(62n * UNIT);
    expect(short.quote.credit).toBe(38n * UNIT);
    expect(short.quote.extra).toBe(62n * UNIT);
    expect(short.message).toContain('need 62');
    const cleared = evaluateOffer({ profile: 1, buyerPresent: true, extraMax: 62n * UNIT, upgraderBudget: 62n * UNIT });
    expect(cleared.ok).toBe(true);
    expect(cleared.quote.sellerReceives).toBe(95n * UNIT);
    expect(cleared.quote.organizerReceives).toBe(7n * UNIT);
    expect(cleared.quote.buyerPays).toBe(40n * UNIT);
    expect(cleared.quote.upgraderPays).toBe(62n * UNIT);
  });

  it('checks the independent 500/1475 arithmetic and 975 difference', () => {
    const result = evaluateOffer({ profile: 2, buyerPresent: true });
    expect(result.ok).toBe(true);
    expect(result.quote.extra).toBe(975n * UNIT);
    expect(result.quote.credit).toBe(500n * UNIT);
    expect(result.quote.sellerReceives).toBe(1_475n * UNIT);
  });

  it('refuses no buyer, resale disabled, reciprocal-only preference and short budgets', () => {
    expect(evaluateOffer({ profile: 0, buyerPresent: false }).blockers).toContain('NoBuyer');
    expect(evaluateOffer({ profile: 3, buyerPresent: true }).blockers).toContain('ResaleClosed');
    expect(evaluateOffer({ profile: 4, buyerPresent: true }).blockers).toContain('OutsideWindow');
    expect(evaluateOffer({ profile: 0, buyerPresent: true, sellerPreference: 'reciprocal' }).blockers).toContain('ReciprocalOnly');
    expect(evaluateOffer({ profile: 0, buyerPresent: true, buyerBudget: 39n * UNIT }).blockers).toContain('InsufficientBuyer');
    expect(evaluateOffer({ profile: 0, buyerPresent: true, upgraderBudget: 59n * UNIT }).blockers).toContain('InsufficientUpgrader');
    expect(evaluateOffer({ profile: 0, buyerPresent: true, buyerMax: 39n * UNIT }).blockers).toContain('BuyerCap');
    expect(evaluateOffer({ profile: 0, buyerPresent: true, sellerMin: 101n * UNIT }).blockers).toContain('SellerMinimum');
  });

  it('keeps budgets and caps distinct and preserves one-stroop precision', () => {
    const justShort = evaluateOffer({ profile: 0, buyerPresent: true, extraMax: 60n * UNIT - 1n, upgraderBudget: 60n * UNIT });
    expect(justShort.blockers).toEqual(['ExtraCap']);
    expect(justShort.minimumExtraCap).toBe(60n * UNIT);
    expect(evaluateOffer({ profile: 0, buyerPresent: true, extraMax: 60n * UNIT, upgraderBudget: 60n * UNIT }).ok).toBe(true);
    expect(evaluateOffer({ profile: 99, buyerPresent: true }).blockers).toEqual(['InvalidProfile']);
    expect(profileFor(4).entryDelaySeconds).toBe(3600);
  });

  it('rounds seller royalties down in atomic units, never overcharging', () => {
    const oneStroop = evaluateOffer({ profile: 1, buyerPresent: true, extraMax: 100n * UNIT });
    expect(oneStroop.quote.rg).toBe(2n * UNIT);
    expect(oneStroop.quote.rv).toBe(5n * UNIT);
  });
});
