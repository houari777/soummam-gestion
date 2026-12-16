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
import { readFileSync } from 'node:fs';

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

// --- Language completeness guard -------------------------------------------
// The legacy dictionary must stay direction-pure: frToAr maps French
// source copy to Arabic only, arToFr maps Arabic source copy to French
// only. A mixed entry flips already-correct text (including tx()
// results) into the other language, which is how French used to leak
// into Arabic screens and vice versa.
function parseLegacyDict(source, name) {
  const start = source.indexOf(`const ${name}={`);
  assert.notEqual(start, -1, `${name} not found`);
  const end = source.indexOf('\n};', start);
  const dict = {};
  const re = /^  "((?:[^"\\]|\\.)*)": "((?:[^"\\]|\\.)*)",?$/gm;
  let match;
  while ((match = re.exec(source.slice(start, end)))) {
    dict[JSON.parse(`"${match[1]}"`)] = JSON.parse(`"${match[2]}"`);
  }
  return dict;
}
const HAS_ARABIC = /[\u0600-\u06FF]/;

test('legacy dictionary is direction-pure (no French in Arabic, no Arabic in French)', () => {
  const source = readFileSync(new URL('../src/LanguageBoundary.jsx', import.meta.url), 'utf8');
  const frToAr = parseLegacyDict(source, 'frToAr');
  const arToFr = parseLegacyDict(source, 'arToFr');
  assert.ok(Object.keys(frToAr).length > 300);
  assert.ok(Object.keys(arToFr).length > 400);
  for (const [key, value] of Object.entries(frToAr)) {
    assert.equal(HAS_ARABIC.test(key), false, `frToAr key must be French: ${key}`);
    assert.equal(HAS_ARABIC.test(value), true, `frToAr value must be Arabic: ${key} -> ${value}`);
  }
  for (const [key, value] of Object.entries(arToFr)) {
    assert.equal(HAS_ARABIC.test(key), true, `arToFr key must be Arabic: ${key}`);
    assert.equal(HAS_ARABIC.test(value), false, `arToFr value must be French: ${key} -> ${value}`);
  }
  // Dialog copy arrives as props, not children: it must be translated.
  for (const prop of ['message', 'confirmLabel', 'cancelLabel', 'reasonLabel', 'reasonPlaceholder']) {
    assert.ok(source.includes(`'${prop}'`), `dialog prop ${prop} must be translated`);
  }
});

test('critical legacy copy stays covered in both directions', () => {
  const source = readFileSync(new URL('../src/LanguageBoundary.jsx', import.meta.url), 'utf8');
  const frToAr = parseLegacyDict(source, 'frToAr');
  const arToFr = parseLegacyDict(source, 'arToFr');
  const phraseArToFr = parseLegacyDict(source, 'phraseArToFr');
  const phraseFrToAr = parseLegacyDict(source, 'phraseFrToAr');
  // Print buttons, statuses, alerts and dialog labels from the old
  // screens that previously leaked across languages.
  for (const fr of ['Imprimer', 'Imprimer le rapport', 'Annulé', 'Annulée', 'Planifiée',
    'Export CSV', 'Carton', 'À contrôler', 'Client inconnu', 'Modifier l’article']) {
    assert.ok(frToAr[fr], `missing frToAr: ${fr}`);
  }
  for (const ar of ['طباعة', 'طباعة BL', 'سبب الإلغاء:', 'سبب الإلغاء (إلزامي)', 'تراجع',
    'اسمح بالنوافذ المنبثقة لطباعة الوثيقة.', 'لا توجد إرجاعات مسجلة.',
    'تعذر حفظ البيانات محلياً، ولم تُسجَّل العملية. تحقق من مساحة التخزين ثم أعد المحاولة.',
    'إلغاء فاتورة إلغاءً موثقًا؟', 'تأكيد إلغاء الفاتورة']) {
    assert.ok(arToFr[ar], `missing arToFr: ${ar}`);
  }
  // Concatenated notices are covered by phrase fragments.
  for (const fragment of ['أُلغيت الفاتورة ', 'أُلغيت الجولة ', 'تم تسجيل الإرجاع وإنشاء إشعار دائن ',
    'لا يمكن إغلاق الجولة: توجد تحصيلات لطلبية ']) {
    assert.ok(phraseArToFr[fragment], `missing phraseArToFr: ${fragment}`);
  }
  assert.ok(phraseFrToAr['Sortie refusée : '], 'missing phraseFrToAr stock refusal');
});

test('sync and backup journal messages exist in both languages without mixing', () => {
  const keys = Object.keys(CRITICAL_MESSAGES).filter(
    (key) => key.startsWith('sync.') || key.startsWith('backup.log')
      || key.startsWith('backup.op.') || key.startsWith('backup.result.'),
  );
  assert.ok(keys.length >= 30, `expected sync/backup keys, got ${keys.length}`);
  for (const key of keys) {
    const { fr, ar } = CRITICAL_MESSAGES[key];
    assert.ok(fr?.trim() && ar?.trim(), `${key} incomplete`);
    assert.equal(HAS_ARABIC.test(fr), false, `${key} French copy contains Arabic`);
    assert.equal(HAS_ARABIC.test(ar), true, `${key} Arabic copy has no Arabic`);
    assert.notEqual(translateKey(key, 'fr'), key);
    assert.notEqual(translateKey(key, 'ar'), key);
  }
  assert.match(translateKey('sync.exchangeTitle', 'ar', { version: 2 }), /v2/);
  assert.match(translateKey('sync.resumePending', 'fr', { count: 3 }), /3 opération/);
});

test('exchange and backup journals render metadata only, owner-gated', () => {
  const syncPanel = readFileSync(new URL('../src/SyncPanel.jsx', import.meta.url), 'utf8');
  assert.ok(syncPanel.includes('EXCHANGE_LOG_KEY'));
  assert.ok(syncPanel.includes('PENDING_IMPORTS_KEY'));
  assert.ok(syncPanel.includes("actor?.role !== 'owner'"));
  const backupPanel = readFileSync(new URL('../src/BackupPanel.jsx', import.meta.url), 'utf8');
  assert.ok(backupPanel.includes("actor?.role !== 'owner'"));
  // Journal writes must never carry a password or backup contents.
  for (const line of backupPanel.split('\n')) {
    if (line.includes('appendBackupLog({') || line.includes('BACKUP_LOG_KEY]=JSON.stringify')) {
      assert.equal(/password|contents|payload\.data/i.test(line), false, line);
    }
  }
});
