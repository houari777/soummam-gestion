// VAT calculation for invoice and order lines. Prices on lines are excluding tax (HT).
// Each line is rounded to the centime before totals are added, so printed lines always add up to the printed totals.

const r2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

export const VAT_RATES = [0, 9, 19];

// lines: [{ quantity, price, vat }]  ->  { totalHT, vatTotal, totalTTC, byRate: { '9': {base, vat}, ... }, missingVat }
export function lineTotals(lines) {
  let totalHT = 0, vatTotal = 0, missingVat = false;
  const byRate = {};
  for (const l of lines || []) {
    const vat = l.vat === '' || l.vat == null ? null : Number(l.vat);
    if (vat === null || !VAT_RATES.includes(vat)) { missingVat = true; }
    const ht = r2(Number(l.quantity || 0) * Number(l.price || 0));
    const v = vat === null ? 0 : r2(ht * vat / 100);
    totalHT = r2(totalHT + ht);
    vatTotal = r2(vatTotal + v);
    if (vat !== null) {
      const key = String(vat);
      byRate[key] = byRate[key] || { base: 0, vat: 0 };
      byRate[key].base = r2(byRate[key].base + ht);
      byRate[key].vat = r2(byRate[key].vat + v);
    }
  }
  return { totalHT, vatTotal, totalTTC: r2(totalHT + vatTotal), byRate, missingVat };
}
