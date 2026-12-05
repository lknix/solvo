import Decimal from 'decimal.js';

export type Currency = 'USD' | 'GBP' | 'CHF' | 'EUR';
export const CURRENCIES: readonly Currency[] = ['USD', 'GBP', 'CHF', 'EUR'];

/** An expected failure with a stable machine code and the HTTP status the API should return. */
export class DomainError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 422,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

// EUR/X bounds (units of X per 1 EUR): historical extremes plus margin.
export const RATE_BOUNDS: Record<Exclude<Currency, 'EUR'>, readonly [Decimal, Decimal]> = {
  USD: [new Decimal('0.8'), new Decimal('1.6')],
  GBP: [new Decimal('0.6'), new Decimal('1.0')],
  CHF: [new Decimal('0.8'), new Decimal('1.8')],
};

export function checkRateBounds(currency: Exclude<Currency, 'EUR'>, rate: Decimal): void {
  const [min, max] = RATE_BOUNDS[currency];
  if (rate.lt(min) || rate.gt(max)) {
    throw new DomainError(
      'rate_out_of_bounds',
      `Exchange rate ${rate} for EUR/${currency} is outside expected bounds [${min}, ${max}]. Verify the rate manually.`,
    );
  }
}

/** EUR equivalent of `amount` given the ECB EUR/X rate: amount / rate, half-up to cents. */
export function toEur(amount: Decimal, ecbRate: Decimal): Decimal {
  if (ecbRate.lte(0)) throw new DomainError('invalid_rate', `Invalid exchange rate ${ecbRate} (must be positive)`);
  return amount.div(ecbRate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

// Accepts "10000", "10000.5", "10,000.00", "10 000"; rejects "1.000,00" and >2 decimals.
const AMOUNT_RE = /^-?(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/;

export function parseAmount(input: string): Decimal {
  const compact = input.trim().replace(/[\s ]/g, '');
  if (!AMOUNT_RE.test(compact)) {
    throw new DomainError('invalid_amount', `Invalid amount "${input}": use e.g. 10,000.00`);
  }
  const value = new Decimal(compact.replace(/,/g, ''));
  if (value.lte(0)) throw new DomainError('invalid_amount', `Amount must be greater than 0 (got "${input}")`);
  return value;
}

/** "10,000.00" — thousands separators, always two decimals. */
export function formatAmount(value: Decimal): string {
  const [int, frac] = value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2).split('.');
  return `${int!.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${frac}`;
}
