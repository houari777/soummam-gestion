import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { CODE_LABELS, codeLabel } from '../src/lib/i18n.js';
import { buildRouteSheetHtml, buildCreditNoteHtml } from '../src/lib/print-documents.js';
import { adminReportRows } from '../src/lib/admin.js';

const HAS_ARABIC = /[\u0600-\u06FF]/;
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

test('stored codes have bilingual labels and never render raw', () => {
  for (const code of ['draft', 'open', 'closed', 'matched', 'unpriced', 'analysed',
    'order-created', 'stock.sale', 'stock.return', 'concurrent-edit',
    'stock-shortage', 'price-not-approved', 'unknown-product']) {
    assert.ok(CODE_LABELS[code], `missing label for ${code}`);
    assert.equal(HAS_ARABIC.test(codeLabel(code, 'ar')), true, `${code} ar`);
    assert.equal(HAS_ARABIC.test(codeLabel(code, 'fr')), false, `${code} fr`);
  }
  assert.equal(codeLabel('draft', 'ar'), 'مسودة');
  assert.equal(codeLabel('draft', 'fr'), 'Brouillon');
  assert.equal(codeLabel('À livrer', 'ar'), 'بانتظار التسليم');
  assert.equal(codeLabel('Produit endommagé', 'ar'), 'منتج تالف');
});

test('legacy dictionary covers audited leaks', () => {
  const source = read('src/LanguageBoundary.jsx');
  for (const entry of ['"Code article": "رمز المنتج"', '"Prix unitaire DA"',
    '"Réservé en attente"', '"Profit estimé"', '"Vente confirmée"',
    '"إلغاء موثق": "Annuler (documenté)"', '"تم التسليم": "Livré"',
    '"تسليم جزئي": "Partiel"', '"تعذر التسليم": "Échec"', '" DA": " دج"']) {
    assert.ok(source.includes(entry), `missing dictionary entry ${entry}`);
  }
});

test('printed route sheet and credit note follow the chosen language', () => {
  const route = { number: 'TR-1', date: '2026-12-13', stops: [{ sequence: 1, orderNumber: 'CMD-1', customerId: 'c1', status: 'À livrer' }] };
  const customer = () => ({ name: 'Client', address: 'Rue 1', phone: '0550' });
  const ar = buildRouteSheetHtml({ route, customer, driver: {}, vehicle: {}, language: 'ar' });
  assert.ok(ar.includes('بانتظار التسليم'));
  assert.ok(!ar.includes('À livrer'));
  const credit = { number: 'AV-1', invoiceNumber: 'FAC-1', date: '2026-12-13', reason: 'Produit endommagé', total: 100, refundDue: 0 };
  const returned = { lines: [{ code: 'LAIT-01', nameAr: 'حليب', nameFr: 'Lait', quantity: 2, unitPrice: 50 }] };
  const arCredit = buildCreditNoteHtml({ credit, returned, customer: customer(), language: 'ar' });
  assert.ok(arCredit.includes('منتج تالف'));
  assert.ok(arCredit.includes('دج'));
  assert.ok(!arCredit.includes('Produit endommagé'));
  const frCredit = buildCreditNoteHtml({ credit, returned, customer: customer(), language: 'fr' });
  assert.ok(frCredit.includes('Produit endommagé'));
  assert.ok(frCredit.includes('DA'));
});

test('admin report rows use the chosen language for names and statuses', () => {
  const data = {
    'soummam-nomenclature-v1': [{ id: 'p1', code: 'LAIT-01', nameAr: 'حليب كامل', nameFr: 'Lait entier', purchasePrice: 100, approvedPrice: 135 }],
    'soummam-stock-lots-v1': [{ code: 'LAIT-01', remaining: 10, expiry: '2027-01-01', lot: 'L1' }],
    'soummam-purchase-invoices-v1': [{ number: 'FA-1', date: '2026-12-01', supplierId: 's1', status: 'Réceptionnée', total: 500 }],
  };
  const arStock = adminReportRows('stock', data, { language: 'ar' });
  assert.equal(arStock[0][1], 'حليب كامل');
  const frStock = adminReportRows('stock', data, { language: 'fr' });
  assert.equal(frStock[0][1], 'Lait entier');
  const arPurchases = adminReportRows('purchases', data, { language: 'ar' });
  assert.equal(arPurchases[0][3], 'مستلمة');
});

// Regression guard for the two crashes found by the section audit
// (Badge / dateTimeLocalAlgiers used without import blanked whole
// sections): every capitalised JSX component and every *Algiers helper
// used in a module must be imported or defined in that module.
test('no module uses an unimported component or Algiers helper', () => {
  const srcDir = new URL('../src/', import.meta.url);
  const files = readdirSync(srcDir).filter((f) => f.endsWith('.jsx'));
  for (const file of files) {
    const source = readFileSync(new URL(file, srcDir), 'utf8');
    const imported = new Set();
    for (const m of source.matchAll(/import\s+(?:\{([^}]+)\}|([A-Za-z_$][\w$]*))\s+from/g)) {
      if (m[2]) imported.add(m[2]);
      for (const part of (m[1] || '').split(',')) {
        const name = part.trim().split(/\s+as\s+/).pop().trim();
        if (name) imported.add(name);
      }
    }
    const defined = new Set([...source.matchAll(/(?:function|const|let|class)\s+([A-Za-z_$][\w$]*)/g)].map((m) => m[1]));
    const used = new Set([...source.matchAll(/<([A-Z][A-Za-z0-9]*)/g)].map((m) => m[1]));
    for (const m of source.matchAll(/\b([a-z][A-Za-z]*Algiers)\s*\(/g)) used.add(m[1]);
    for (const name of used) {
      assert.ok(imported.has(name) || defined.has(name),
        `${file} uses ${name} without importing or defining it`);
    }
  }
});
