import { describe, expect, it } from 'vitest';
import { formatPaisa, parseRupeesToPaisa } from '../src/money.js';
import { priceLine } from '../src/pricing.js';

describe('money', () => {
  it('formats paisa for display only', () => {
    expect(formatPaisa(125000)).toBe('Rs 1,250.00');
    expect(formatPaisa(180)).toBe('Rs 1.80');
    expect(formatPaisa(5)).toBe('Rs 0.05');
    expect(formatPaisa(0)).toBe('Rs 0.00');
    expect(formatPaisa(123456789, { symbol: false })).toBe('1,234,567.89');
  });

  it('parses rupee text into whole paisa without floating point', () => {
    expect(parseRupeesToPaisa('12')).toBe(1200);
    expect(parseRupeesToPaisa('12.5')).toBe(1250);
    expect(parseRupeesToPaisa('0.29')).toBe(29);
    expect(parseRupeesToPaisa('Rs 1,250.75')).toBe(125075);
    expect(parseRupeesToPaisa('1.234')).toBeNull();
    expect(parseRupeesToPaisa('-5')).toBeNull();
    expect(parseRupeesToPaisa('abc')).toBeNull();
  });
});

describe('priceLine (price and price floor)', () => {
  const rates = { studentRatePaisa: 200, vendorRatePaisa: 180 };

  it('uses the standard rate by default', () => {
    expect(priceLine({ pageCount: 15, ...rates })).toMatchObject({
      ok: true,
      standardAmountPaisa: 3000,
      amountPaisa: 3000,
      vendorCostPaisa: 2700,
      overridden: false,
    });
  });

  it('accepts a special price at or above the vendor cost', () => {
    expect(priceLine({ pageCount: 15, ...rates, overrideAmountPaisa: 2700 })).toMatchObject({
      ok: true,
      amountPaisa: 2700,
      overridden: true,
    });
    expect(priceLine({ pageCount: 15, ...rates, overrideAmountPaisa: 5000 })).toMatchObject({
      ok: true,
      amountPaisa: 5000,
    });
  });

  it('never allows a price below the vendor cost', () => {
    const r = priceLine({ pageCount: 15, ...rates, overrideAmountPaisa: 2699 });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/cannot be lower/);
  });

  it('treats an override equal to the standard price as no override', () => {
    expect(priceLine({ pageCount: 10, ...rates, overrideAmountPaisa: 2000 }).overridden).toBe(false);
  });
});
