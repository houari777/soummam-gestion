import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCreditNoteHtml, buildRouteSheetHtml, buildSalesDocumentHtml } from '../src/lib/print-documents.js';

const record = { number: 'FAC-2026-0001', date: '2026-12-12', total: 130, lines: [{ code: 'P1', nameAr: 'حليب', nameFr: 'Lait', quantity: 2, price: 65 }] };
test('sales documents print in selected language only', () => {
  const ar = buildSalesDocumentHtml({ kind: 'FACTURE', record, customer: { name: '<b>زبون</b>' }, language: 'ar' });
  assert.match(ar, /dir="rtl"/); assert.match(ar, /فاتورة/); assert.match(ar, /حليب/); assert.doesNotMatch(ar, /Signature client/); assert.doesNotMatch(ar, /<b>زبون<\/b>/);
  const fr = buildSalesDocumentHtml({ kind: 'FACTURE', record, customer: { name: 'Client' }, language: 'fr' });
  assert.match(fr, /dir="ltr"/); assert.match(fr, /FACTURE/); assert.match(fr, /Lait/); assert.doesNotMatch(fr, /توقيع الزبون/);
});
test('route and credit documents are bilingual and escaped', () => {
  const route = buildRouteSheetHtml({ route: { number: 'R1', date: '2026-12-12', stops: [{ sequence: 1, orderNumber: 'CMD-1', customerId: 'c1', status: 'pending' }] }, customer: () => ({ name: 'Client', address: 'Alger' }), driver: { name: 'Driver' }, vehicle: { registration: '123' }, language: 'ar' });
  assert.match(route, /ورقة الجولة/); assert.doesNotMatch(route, /Feuille de tournée/);
  const credit = buildCreditNoteHtml({ credit: { number: 'AV-1', invoiceNumber: 'FAC-1', date: '2026-12-12', reason: 'Retour', total: 65 }, returned: { lines: record.lines }, customer: { name: 'Client' }, language: 'fr' });
  assert.match(credit, /AVOIR/); assert.match(credit, /Lait/);
});
