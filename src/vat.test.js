import { describe, it, expect } from 'vitest';
import { lineTotals } from './vat.js';

describe('lineTotals', () => {
  it('adds VAT per line and totals them', () => {
    const t = lineTotals([
      { quantity: 10, price: 100, vat: 19 },
      { quantity: 5, price: 80, vat: 9 },
    ]);
    expect(t.totalHT).toBe(1400);
    expect(t.vatTotal).toBe(226); // 190 + 36
    expect(t.totalTTC).toBe(1626);
    expect(t.byRate['19']).toEqual({ base: 1000, vat: 190 });
    expect(t.byRate['9']).toEqual({ base: 400, vat: 36 });
    expect(t.missingVat).toBe(false);
  });

  it('rounds each line to the centime so printed lines add up exactly', () => {
    // 3 x 0.333 = 0.999 -> 1.00 HT; VAT 19% of 1.00 = 0.19
    const t = lineTotals([{ quantity: 3, price: 0.333, vat: 19 }]);
    expect(t.totalHT).toBe(1);
    expect(t.vatTotal).toBe(0.19);
    expect(t.totalTTC).toBe(1.19);
  });

  it('flags a line without a VAT rate instead of guessing', () => {
    const t = lineTotals([{ quantity: 1, price: 100, vat: '' }, { quantity: 1, price: 100, vat: 19 }]);
    expect(t.missingVat).toBe(true);
  });

  it('accepts a 0% line', () => {
    const t = lineTotals([{ quantity: 2, price: 50, vat: 0 }]);
    expect(t.vatTotal).toBe(0);
    expect(t.totalTTC).toBe(100);
    expect(t.missingVat).toBe(false);
  });

  it('is safe on an empty list', () => {
    expect(lineTotals([])).toEqual({ totalHT: 0, vatTotal: 0, totalTTC: 0, byRate: {}, missingVat: false });
  });
});
