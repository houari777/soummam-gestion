import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEMO_PRODUCTS, addDays, catalogueState, dateStringAlgiers,
  dateTimeLocalAlgiers, formatMoney, isDemoProduct, newId,
  operationalProducts, roundMoney, sumMoney, todayAlgiers,
} from '../src/lib/phase5.js';
import { CRITICAL_MESSAGES, criticalMessagesComplete, translateKey } from '../src/lib/i18n.js';
import { invoiceBalance } from '../src/lib/phase1.js';
import { round2 } from '../src/lib/phase2.js';

test('roundMoney is the single centime rule, half away from zero', () => {
  assert.equal(roundMoney(1.005), 1.01);
  assert.equal(roundMoney(2.675), 2.68);
  assert.equal(roundMoney(-1.005), -1.01);
  assert.equal(roundMoney(0.1 + 0.2), 0.3);
  assert.equal(roundMoney('abc'), 0);
  assert.equal(roundMoney(Number.POSITIVE_INFINITY), 0);
  assert.equal(Object.is(roundMoney(-0.001), 0), true);
  assert.equal(round2, roundMoney);
  assert.equal(sumMoney([0.1, 0.2, 19.995]), 20.3);
  // Invoice balance uses the same rule: no float dust left as debt.
  assert.equal(invoiceBalance({ id: 1, total: 100.1 }, [{ invoiceId: 1, amount: 100.1 }], []), 0);
});

test('formatMoney groups fr-FR with fixed decimals and DA suffix', () => {
  assert.match(formatMoney(1234.5), /^1\s234,50 DA$/);
  assert.match(formatMoney(1234.567), /^1\s234,57 DA$/);
  assert.match(formatMoney(1234.5, { decimals: 0 }), /^1\s235 DA$/);
  assert.match(formatMoney(0), /^0,00 DA$/);
  assert.match(formatMoney(-99.9), /^-99,90 DA$/);
});

test('newId never collides in rapid succession and keeps prefixes', () => {
  const ids = new Set(Array.from({ length: 5000 }, () => newId()));
  assert.equal(ids.size, 5000);
  assert.match(newId('audit-'), /^audit-/);
  assert.match(newId(), /^[0-9a-f-]{36}$/);
  // Fallback path (no crypto) is still unique within the session.
  const fallback = new Set(Array.from({ length: 1000 }, () => newId('', null)));
  assert.equal(fallback.size, 1000);
});

test('business today is Africa/Algiers, never UTC', () => {
  // 23:30 UTC on Dec 11 is already Dec 12 in Algiers (UTC+1).
  assert.equal(todayAlgiers(new Date('2026-12-11T23:30:00Z')), '2026-12-12');
  assert.equal(todayAlgiers(new Date('2026-12-11T22:59:00Z')), '2026-12-11');
  assert.equal(dateStringAlgiers('2026-06-01T23:15:00Z'), '2026-06-02');
  assert.equal(dateStringAlgiers('not-a-date'), '');
  assert.equal(addDays('2026-12-11', 30), '2027-01-10');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(dateTimeLocalAlgiers(new Date('2026-12-11T23:30:00Z')), '2026-12-12T00:30');
});

test('DEMO articles are isolated and vanish once real data exists', () => {
  const empty = catalogueState([]);
  assert.equal(empty.demoOnly, true);
  assert.deepEqual(empty.display, DEMO_PRODUCTS);
  assert.equal(empty.real.length, 0);

  const real = { id: 'x', code: 'SOU-001', name: 'Lait 1L' };
  const mixed = catalogueState([...DEMO_PRODUCTS, real]);
  assert.equal(mixed.demoOnly, false);
  assert.deepEqual(mixed.display, [real]);
  assert.deepEqual(operationalProducts([...DEMO_PRODUCTS, real]), [real]);

  // A legacy persisted DEMO row (no flag, DEMO- code) is still isolated.
  assert.equal(isDemoProduct({ code: 'demo-009' }), true);
  assert.equal(isDemoProduct(real), false);
  assert.equal(catalogueState([{ id: 1, code: 'DEMO-001' }]).demoOnly, true);
});

test('critical messages resolve by key in both languages with params', () => {
  assert.equal(criticalMessagesComplete(), true);
  assert.match(translateKey('auth.accountLocked', 'fr', { minutes: 5 }), /5 minute/);
  assert.match(translateKey('auth.accountLocked', 'ar', { minutes: 5 }), /5 دقيقة/);
  assert.match(translateKey('backup.exported', 'ar', { file: 'x.soummam-backup' }), /x\.soummam-backup/);
  assert.equal(translateKey('common.cancel', 'fr'), 'Annuler');
  assert.equal(translateKey('common.cancel', 'ar'), 'إلغاء');
  // Unknown keys are visible, never a silent blank; user data passes through.
  assert.equal(translateKey('nope.key', 'ar'), 'nope.key');
  assert.equal(
    translateKey('backup.exported', 'fr', { file: 'Annuler' }),
    CRITICAL_MESSAGES['backup.exported'].fr.replace('{file}', 'Annuler'),
  );
});
