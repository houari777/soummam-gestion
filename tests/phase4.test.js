import test from 'node:test';
import assert from 'node:assert/strict';

import { AUDIT_KEY, USERS_KEY, setCurrentActor } from '../src/lib/access.js';
import { readData, readResult, recordAudit, writeData } from '../src/lib/data.js';
import { buildUser } from '../src/lib/phase3.js';
import {
  AUDIT_ACTIVE_LIMIT, AUDIT_ARCHIVE_KEY, ENCRYPTED_BACKUP_FORMAT,
  appendAuditWithArchive, applyRestoreToStorage, buildBackupPayload,
  decryptBackupEnvelope, encryptBackupPayload, filterBackupData, inspectBackupText,
  snapshotStorage, validateBackupData,
} from '../src/lib/phase4.js';

// Fast KDF for tests; production default is 600k (asserted below).
const FAST = { iterations: 100000 };
const PASSWORD = 'mot-de-passe-sauvegarde';

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
}

async function sampleData() {
  const owner = await buildUser({
    username: 'houari', displayName: 'Houari', password: 'owner-password-1', role: 'owner',
  });
  return {
    [USERS_KEY]: JSON.stringify([owner]),
    'soummam-sales-invoices-v1': JSON.stringify([
      { id: 1, number: 'F-001', customerName: 'Client Secret', total: 10000 },
    ]),
    'soummam-sales-payments-v1': JSON.stringify([{ id: 2, invoiceId: 1, amount: 4000 }]),
    [AUDIT_KEY]: JSON.stringify([
      { id: 'a1', at: '2026-12-11T10:00:00.000Z', actorUsername: 'houari', action: 'auth.login' },
    ]),
    'soummam-language': 'ar',
  };
}

test('encrypted backup round-trips and leaks neither data nor password', async () => {
  const data = await sampleData();
  const payload = await buildBackupPayload(data, { createdAt: '2026-12-11T12:00:00.000Z' });
  const envelope = await encryptBackupPayload(payload, PASSWORD, FAST);
  assert.equal(envelope.format, ENCRYPTED_BACKUP_FORMAT);
  assert.equal(envelope.encryption.algorithm, 'AES-256-GCM');
  assert.equal(envelope.encryption.kdf, 'PBKDF2-HMAC-SHA256');
  const serialized = JSON.stringify(envelope);
  assert.ok(!serialized.includes('Client Secret'));
  assert.ok(!serialized.includes(PASSWORD));
  assert.ok(!serialized.includes('F-001'));
  const { payload: restored, validation } = await decryptBackupEnvelope(envelope, PASSWORD);
  assert.equal(validation.ok, true);
  assert.deepEqual(restored.data, data);
  // Production default KDF strength stays modern.
  const strong = await encryptBackupPayload(payload, PASSWORD);
  assert.equal(strong.encryption.iterations, 600000);
  await assert.rejects(
    () => encryptBackupPayload(payload, 'short', FAST),
    (error) => error.code === 'weak-backup-password',
  );
});

test('wrong password and tampering are refused before anything is touched', async () => {
  const data = await sampleData();
  const payload = await buildBackupPayload(data);
  const envelope = await encryptBackupPayload(payload, PASSWORD, FAST);
  await assert.rejects(
    () => decryptBackupEnvelope(envelope, 'wrong-password-here'),
    (error) => error.code === 'wrong-password-or-tampered',
  );
  const tamperedCipher = {
    ...envelope,
    ciphertext: (envelope.ciphertext[0] === 'A' ? 'B' : 'A') + envelope.ciphertext.slice(1),
  };
  await assert.rejects(
    () => decryptBackupEnvelope(tamperedCipher, PASSWORD),
    (error) => error.code === 'wrong-password-or-tampered',
  );
  // Header fields are authenticated additional data.
  const tamperedHeader = { ...envelope, createdAt: '2020-01-01T00:00:00.000Z' };
  await assert.rejects(
    () => decryptBackupEnvelope(tamperedHeader, PASSWORD),
    (error) => error.code === 'wrong-password-or-tampered',
  );
  const weakKdf = {
    ...envelope,
    encryption: { ...envelope.encryption, iterations: 1000 },
  };
  await assert.rejects(
    () => decryptBackupEnvelope(weakKdf, PASSWORD),
    (error) => error.code === 'invalid-backup-file',
  );
});

test('structural validation rejects foreign or malformed data maps', async () => {
  const data = await sampleData();
  assert.equal(validateBackupData(data).ok, true);
  assert.equal(validateBackupData({}).ok, false);
  assert.equal(validateBackupData({ 'other-app-key': '[]' }).ok, false);
  assert.equal(validateBackupData({
    ...data, 'soummam-sales-invoices-v1': '{"not":"a collection"}',
  }).ok, false);
  assert.equal(validateBackupData({
    ...data, 'soummam-sales-invoices-v1': 'not json',
  }).ok, false);
  assert.equal(validateBackupData({
    ...data, 'soummam-invoice-settings-v1': '[]',
  }).ok, false);
  assert.equal(validateBackupData({ ...data, 'soummam-language': 'en' }).ok, false);
  // As it would arrive from a real file: JSON.parse creates an own key.
  const polluted = JSON.parse(JSON.stringify(data));
  Object.defineProperty(polluted, '__proto__', {
    value: '{"polluted":true}', enumerable: true,
  });
  assert.equal(validateBackupData(polluted).ok, false);
  // Users without an active owner would lock the poste: refused.
  const viewerOnly = JSON.parse(data[USERS_KEY]).map((u) => ({ ...u, role: 'viewer' }));
  const noOwner = validateBackupData({ ...data, [USERS_KEY]: JSON.stringify(viewerOnly) });
  assert.equal(noOwner.ok, false);
  assert.ok(noOwner.errors.some((e) => e.includes('no-active-owner')));
  // Plaintext credential material is not a valid credential shape.
  const plainCred = JSON.parse(data[USERS_KEY]).map((u) => ({ ...u, credential: { password: 'x' } }));
  assert.equal(validateBackupData({ ...data, [USERS_KEY]: JSON.stringify(plainCred) }).ok, false);
  // Pre-auth backup without users: allowed, but loudly warned.
  const { [USERS_KEY]: _users, ...preAuth } = data;
  const legacy = validateBackupData(preAuth);
  assert.equal(legacy.ok, true);
  assert.ok(legacy.warnings.includes('no-users'));
});

test('legacy plain JSON is inspected with an unencrypted warning; foreign files refused', async () => {
  const data = await sampleData();
  const legacyText = JSON.stringify({
    format: 'soummam-gestion-backup', version: 1,
    createdAt: '2026-12-01T00:00:00.000Z', application: 'Soummam Gestion', data,
  });
  const inspected = await inspectBackupText(legacyText);
  assert.equal(inspected.kind, 'plain');
  assert.ok(inspected.warnings.includes('unencrypted-backup'));
  assert.ok(inspected.warnings.includes('legacy-plain-backup'));
  assert.deepEqual(inspected.payload.data, data);

  await assert.rejects(
    () => inspectBackupText(JSON.stringify({ format: 'someone-elses-backup', version: 1, data })),
    (error) => error.code === 'invalid-backup-file',
  );
  await assert.rejects(
    () => inspectBackupText('not json at all'),
    (error) => error.code === 'invalid-backup-file',
  );
  await assert.rejects(
    () => inspectBackupText(JSON.stringify({
      format: 'soummam-gestion-backup', version: 1, data: { 'foreign-key': '[]' },
    })),
    (error) => error.code === 'invalid-backup-data',
  );
  // Integrity digest tampering on a v2 payload is caught.
  const payload = await buildBackupPayload(data);
  const tampered = {
    ...payload,
    data: { ...data, 'soummam-sales-payments-v1': '[]' },
  };
  await assert.rejects(
    () => inspectBackupText(JSON.stringify(tampered)),
    (error) => error.code === 'invalid-backup-data',
  );
});

test('restore snapshots safety first and rolls back on failure', async () => {
  const current = await sampleData();
  const storage = fakeStorage(current);
  const incoming = {
    ...current,
    'soummam-sales-invoices-v1': JSON.stringify([{ id: 9, number: 'F-009', total: 500 }]),
  };
  const safety = applyRestoreToStorage(storage, incoming);
  assert.deepEqual(safety, current);
  assert.deepEqual(snapshotStorage(storage), incoming);

  // A storage that fails mid-restore gets its previous contents back.
  const flaky = fakeStorage(current);
  const originalSet = flaky.setItem;
  let writes = 0;
  flaky.setItem = (key, value) => {
    writes += 1;
    if (writes === 2) throw new Error('quota');
    originalSet(key, value);
  };
  assert.throws(() => applyRestoreToStorage(flaky, incoming), /quota/);
  flaky.setItem = originalSet;
  assert.deepEqual(snapshotStorage(flaky), current);
});

test('audit archiving bounds the active log without losing entries', () => {
  const entries = Array.from({ length: 5 }, (_, i) => ({ id: `e${5 - i}`, action: 'x' }));
  const result = appendAuditWithArchive(entries, { id: 'new', action: 'y' }, [{ id: 'old' }], 3);
  assert.deepEqual(result.entries.map((e) => e.id), ['new', 'e5', 'e4']);
  assert.deepEqual(result.archive.map((e) => e.id), ['e3', 'e2', 'e1', 'old']);
  assert.equal(result.archived, 3);
  assert.equal(AUDIT_ACTIVE_LIMIT, 2000);

  // Through the data layer: overflow lands in the archive key atomically.
  setCurrentActor({ id: 'u1', username: 'houari', role: 'owner' });
  const seeded = Array.from({ length: AUDIT_ACTIVE_LIMIT }, (_, i) => ({
    id: `seed-${i}`, at: '2026-12-11T10:00:00.000Z', actorUsername: 'houari', action: 'data.write',
  }));
  const storage = fakeStorage({ [AUDIT_KEY]: JSON.stringify(seeded) });
  assert.equal(recordAudit({ action: 'backup.exported', entity: 'backup' }, storage), true);
  const active = readData(AUDIT_KEY, [], storage);
  const archive = readData(AUDIT_ARCHIVE_KEY, [], storage);
  assert.equal(active.length, AUDIT_ACTIVE_LIMIT);
  assert.equal(active[0].action, 'backup.exported');
  assert.equal(archive.length, 1);
  assert.equal(archive[0].id, `seed-${AUDIT_ACTIVE_LIMIT - 1}`);
  setCurrentActor(null);
});

test('a corrupt stored value is quarantined and never overwritten by a save', () => {
  setCurrentActor({ id: 'u1', username: 'amine', role: 'sales' });
  const storage = fakeStorage({
    'soummam-sales-orders-v1': '{corrupt json',
    [AUDIT_KEY]: '[]',
  });
  const read = readResult('soummam-sales-orders-v1', [], storage);
  assert.equal(read.corrupt, true);
  assert.ok(storage.map.has('soummam-sales-orders-v1.corrupt'));
  // The module got the empty fallback; saving it must be refused so the
  // corrupt original (and its quarantine copy) survive for inspection.
  assert.equal(writeData('soummam-sales-orders-v1', [{ id: 1 }], storage), false);
  assert.equal(storage.map.get('soummam-sales-orders-v1'), '{corrupt json');
  // A healthy key still writes normally.
  assert.equal(writeData('soummam-sales-customers-v1', [{ id: 1, name: 'Client' }], storage), true);
  setCurrentActor(null);
});

test('new backups exclude unknown and corrupt keys so they always restore', async () => {
  const data = await sampleData();
  const dirty = {
    ...data,
    'foreign-app-key': '[]',
    'soummam-stock-lots-v1': '{corrupt',
    'soummam-stock-lots-v1.corrupt': JSON.stringify({ key: 'soummam-stock-lots-v1', raw: '{corrupt' }),
  };
  const { data: kept, excluded } = filterBackupData(dirty);
  assert.deepEqual(excluded.map((e) => e.key).sort(), ['foreign-app-key', 'soummam-stock-lots-v1']);
  assert.ok(kept['soummam-stock-lots-v1.corrupt']);
  assert.equal(validateBackupData(kept).ok, true);
});
