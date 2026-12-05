// The money rules as executable examples, plus regression vectors at real ECB rates (2026-09-30, 2026-08-28).

import Decimal from 'decimal.js';
import { describe, expect, it } from 'vitest';
import { checkRateBounds, DomainError, formatAmount, parseAmount, RATE_BOUNDS, toEur } from '../src/money.ts';

const d = (v: string) => new Decimal(v);

describe('checkRateBounds', () => {
  it('accepts USD rates within historical bounds', () => {
    for (const r of ['1.10', '0.85', '1.50']) expect(() => checkRateBounds('USD', d(r))).not.toThrow();
  });
  it('accepts rates exactly at the boundaries', () => {
    const [min, max] = RATE_BOUNDS.USD;
    expect(() => checkRateBounds('USD', min)).not.toThrow();
    expect(() => checkRateBounds('USD', max)).not.toThrow();
  });
  it('rejects USD below minimum and above maximum', () => {
    expect(() => checkRateBounds('USD', d('0.5'))).toThrow(/outside expected bounds/);
    expect(() => checkRateBounds('USD', d('2.0'))).toThrow(/outside expected bounds/);
  });
  it('accepts GBP and CHF within bounds', () => {
    expect(() => checkRateBounds('GBP', d('0.85'))).not.toThrow();
    expect(() => checkRateBounds('CHF', d('1.0'))).not.toThrow();
  });
  it('throws a DomainError with code rate_out_of_bounds', () => {
    try {
      checkRateBounds('GBP', d('1.5'));
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(DomainError);
      expect((e as DomainError).code).toBe('rate_out_of_bounds');
    }
  });
});

describe('toEur', () => {
  it('USD 10,000 at 1.1355 = EUR 8,806.69', () => {
    expect(toEur(d('10000'), d('1.1355')).toFixed(2)).toBe('8806.69');
  });
  it('USD 10,000 at 1.1643 = EUR 8,588.85', () => {
    expect(toEur(d('10000'), d('1.1643')).toFixed(2)).toBe('8588.85');
  });
  it('rounds half-up to cents', () => {
    // 100.01 / 2 = 50.005 -> 50.01 (half-up); banker's rounding would give 50.00
    expect(toEur(d('100.01'), d('2')).toFixed(2)).toBe('50.01');
  });
  it('rejects a non-positive rate', () => {
    expect(() => toEur(d('100'), d('0'))).toThrow(DomainError);
  });
});

describe('parseAmount', () => {
  it('parses comma thousands separators', () => {
    expect(parseAmount('10,000.00').toFixed(2)).toBe('10000.00');
    expect(parseAmount('10,000').toFixed(2)).toBe('10000.00');
  });
  it('parses plain and single-decimal amounts', () => {
    expect(parseAmount('10000.5').toFixed(2)).toBe('10000.50');
  });
  it('tolerates spaces used as thousands separators', () => {
    expect(parseAmount(' 10 000 ').toFixed(2)).toBe('10000.00');
  });
  it('rejects European-style 1.000,00 as ambiguous', () => {
    expect(() => parseAmount('1.000,00')).toThrow(/invalid amount/i);
  });
  it('rejects zero and negative amounts', () => {
    expect(() => parseAmount('0')).toThrow(/greater than 0/);
    expect(() => parseAmount('-5')).toThrow(/greater than 0/);
  });
  it('rejects more than two decimals and garbage', () => {
    expect(() => parseAmount('1.005')).toThrow(/invalid amount/i);
    expect(() => parseAmount('abc')).toThrow(/invalid amount/i);
  });
  it('throws DomainError invalid_amount with status 422', () => {
    try {
      parseAmount('abc');
      expect.unreachable();
    } catch (e) {
      expect((e as DomainError).code).toBe('invalid_amount');
      expect((e as DomainError).status).toBe(422);
    }
  });
});

describe('formatAmount', () => {
  it('adds thousands separators and two decimals', () => {
    expect(formatAmount(d('10000.5'))).toBe('10,000.50');
    expect(formatAmount(d('8806.69'))).toBe('8,806.69');
    expect(formatAmount(d('999'))).toBe('999.00');
    expect(formatAmount(d('1234567.891'))).toBe('1,234,567.89');
  });
});
