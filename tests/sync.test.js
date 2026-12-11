// Split programs + LAN sync engine tests (feature/split-lan-sync).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  POSTS, createScopedStorage, migrateLegacyStorage, roleAllowedInPost,
  scopedStorageKey, unscopedStorageKey,
} from '../src/lib/post.js';
import {
  applyEvents, collectChanges, emptySyncState, eventsAfter, markAcked,
  pendingEvents, validateSyncEvent,
} from '../src/lib/sync.js';
import {
  createSyncServer, hashPairingCode, isPrivateIpv4, listenOnLan,
  syncRequest, verifyPairingCode,
} from '../electron/sync-server.js';

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

let counter = 0;
const makeId = () => `evt-test-${++counter}`;

function purchasingData() {
  return {
    'soummam-nomenclature-v1': [{ id: 'p1', code: 'MILK1', name: 'Lait 1L', referencePrice: 130 }],
    'soummam-suppliers-v1': [{ id: 's1', name: 'Soummam' }],
    'soummam-stock-lots-v1': [
      { id: 'lot-a', code: 'MILK1', lot: 'A', expiry: '2027-01-10', receivedAt: '2026-12-01', remaining: 10 },
      { id: 'lot-b', code: 'MILK1', lot: 'B', expiry: '2027-02-10', receivedAt: '2026-12-02', remaining: 10 },
    ],
    'soummam-stock-movements-v1': [],
  };
}

function salesData() {
  return {
    'soummam-sales-customers-v1': [{ id: 'c1', name: 'Client Un' }],
    'soummam-sales-invoices-v1': [{
      id: 'inv1', number: 'F-1', customerId: 'c1', total: 650,
      lines: [{ code: 'MILK1', name: 'Lait 1L', quantity: 5, price: 130 }],
    }],
    'soummam-sales-returns-v1': [],
  };
}

test('split builds have distinct identities, namespaces and roles', () => {
  assert.notEqual(POSTS.purchasing.appId, POSTS.sales.appId);
  assert.notEqual(POSTS.purchasing.productName, POSTS.sales.productName);
  assert.notEqual(POSTS.purchasing.userDataDir, POSTS.sales.userDataDir);
  assert.equal(scopedStorageKey('soummam-users-v1', 'purchasing'), 'soummam-purchasing-users-v1');
  assert.equal(scopedStorageKey('soummam-users-v1', 'sales'), 'soummam-sales-users-v1');
  assert.equal(unscopedStorageKey('soummam-sales-users-v1', 'purchasing'), null);
  assert.equal(roleAllowedInPost('purchases', 'purchasing'), true);
  assert.equal(roleAllowedInPost('purchases', 'sales'), false);
  assert.equal(roleAllowedInPost('sales', 'sales'), true);
  assert.equal(roleAllowedInPost('owner', 'sales'), true);
  assert.equal(roleAllowedInPost('viewer', 'purchasing'), true);
});

test('scoped storage isolates the two databases in one profile', () => {
  const raw = fakeStorage();
  const purchasing = createScopedStorage(raw, 'purchasing');
  const sales = createScopedStorage(raw, 'sales');
  purchasing.setItem('soummam-users-v1', '[{"id":"owner-p"}]');
  sales.setItem('soummam-users-v1', '[{"id":"owner-s"}]');
  assert.equal(purchasing.getItem('soummam-users-v1'), '[{"id":"owner-p"}]');
  assert.equal(sales.getItem('soummam-users-v1'), '[{"id":"owner-s"}]');
  assert.equal(purchasing.length, 1);
  assert.equal(purchasing.key(0), 'soummam-users-v1');
});

test('legacy unified keys migrate once, non-destructively, scoped values win', () => {
  const raw = fakeStorage({
    'soummam-nomenclature-v1': '[{"id":"legacy"}]',
    'soummam-users-v1': '[{"id":"legacy-owner"}]',
    'soummam-purchasing-users-v1': '[{"id":"scoped-owner"}]',
    'other-app-key': 'x',
  });
  const first = migrateLegacyStorage(raw, 'purchasing');
  assert.deepEqual(first.migrated, ['soummam-nomenclature-v1']);
  assert.equal(raw.getItem('soummam-purchasing-nomenclature-v1'), '[{"id":"legacy"}]');
  assert.equal(raw.getItem('soummam-purchasing-users-v1'), '[{"id":"scoped-owner"}]');
  // Legacy keys remain for rollback; second run is a no-op.
  assert.equal(raw.getItem('soummam-nomenclature-v1'), '[{"id":"legacy"}]');
  const second = migrateLegacyStorage(raw, 'purchasing');
  assert.equal(second.alreadyMigrated, true);
  assert.deepEqual(second.migrated, []);
});

test('collect emits only owned changes, then nothing when unchanged', () => {
  const data = { ...purchasingData(), ...salesData() };
  const first = collectChanges({
    post: 'purchasing', data, state: emptySyncState('dev-p'), outbox: [], conflicts: [], makeId,
  });
  assert.ok(first.created.length >= 4);
  assert.ok(first.created.every((e) => e.originPost === 'purchasing'));
  assert.ok(first.created.every((e) => !e.collection.startsWith('soummam-sales')));
  const seqs = first.created.map((e) => e.seq);
  assert.deepEqual(seqs, [...seqs].sort((a, b) => a - b));
  const second = collectChanges({
    post: 'purchasing', data, state: first.state, outbox: first.outbox, conflicts: [], makeId,
  });
  assert.equal(second.created.length, 0);
});

test('apply is idempotent: replayed batch duplicates nothing', () => {
  const collected = collectChanges({
    post: 'purchasing', data: purchasingData(), state: emptySyncState('dev-p'),
    outbox: [], conflicts: [], makeId,
  });
  const once = applyEvents({
    post: 'sales', data: {}, state: emptySyncState('dev-s'),
    conflicts: [], events: collected.created,
  });
  assert.equal(once.data['soummam-nomenclature-v1'].length, 1);
  assert.equal(once.data['soummam-stock-lots-v1'].length, 2);
  const twice = applyEvents({
    post: 'sales', data: once.data, state: once.state,
    conflicts: once.conflicts, events: collected.created,
  });
  assert.equal(twice.applied, 0);
  assert.deepEqual(twice.ackedIds.sort(), collected.created.map((e) => e.id).sort());
  assert.equal(twice.data['soummam-stock-lots-v1'].length, 2);
});

test('sales invoice stock event deducts FEFO once, cancellation releases', () => {
  const sales = collectChanges({
    post: 'sales', data: salesData(), state: emptySyncState('dev-s'),
    outbox: [], conflicts: [], makeId,
  });
  const stockEvent = sales.created.find((e) => e.type === 'stock.sale');
  assert.ok(stockEvent);
  const applied = applyEvents({
    post: 'purchasing', data: purchasingData(), state: emptySyncState('dev-p'),
    conflicts: [], events: sales.created, today: '2026-12-11',
  });
  const lots = Object.fromEntries(applied.data['soummam-stock-lots-v1'].map((l) => [l.id, l.remaining]));
  assert.equal(lots['lot-a'], 5); // earliest expiry first: 10 - 5
  assert.equal(lots['lot-b'], 10);
  // Replay does not deduct again.
  const replay = applyEvents({
    post: 'purchasing', data: applied.data, state: applied.state,
    conflicts: applied.conflicts, events: sales.created, today: '2026-12-11',
  });
  assert.equal(replay.data['soummam-stock-lots-v1'].find((l) => l.id === 'lot-a').remaining, 5);
  // Cancelling the invoice emits a zero-quantity stock event that releases.
  const cancelled = salesData();
  cancelled['soummam-sales-invoices-v1'][0] = {
    ...cancelled['soummam-sales-invoices-v1'][0], status: 'Annulée', cancelledAt: '2026-12-12T00:00:00Z',
  };
  const recollected = collectChanges({
    post: 'sales', data: cancelled, state: sales.state, outbox: sales.outbox, conflicts: [], makeId,
  });
  const release = recollected.created.filter((e) => e.type === 'stock.sale');
  assert.equal(release.length, 1);
  assert.deepEqual(release[0].lines, []);
  const released = applyEvents({
    post: 'purchasing', data: applied.data, state: applied.state,
    conflicts: [], events: release, today: '2026-12-12',
  });
  assert.equal(released.data['soummam-stock-lots-v1'].find((l) => l.id === 'lot-a').remaining, 10);
});

test('customer return lands in a quarantined lot, not sellable stock', () => {
  const data = salesData();
  data['soummam-sales-returns-v1'] = [{
    id: 'ret1', number: 'RET-1', invoiceId: 'inv1',
    lines: [{ code: 'MILK1', quantity: 2 }],
  }];
  const collected = collectChanges({
    post: 'sales', data, state: emptySyncState('dev-s'), outbox: [], conflicts: [], makeId,
  });
  const applied = applyEvents({
    post: 'purchasing', data: purchasingData(), state: emptySyncState('dev-p'),
    conflicts: [], events: collected.created.filter((e) => e.type === 'stock.return'),
    today: '2026-12-11',
  });
  const returnLot = applied.data['soummam-stock-lots-v1'].find((l) => l.syncReturn);
  assert.ok(returnLot);
  assert.equal(returnLot.remaining, 2);
  assert.equal(returnLot.quarantined, true);
});

test('stock shortage is recorded as conflict, never invented', () => {
  const data = salesData();
  data['soummam-sales-invoices-v1'][0].lines[0].quantity = 25;
  const collected = collectChanges({
    post: 'sales', data, state: emptySyncState('dev-s'), outbox: [], conflicts: [], makeId,
  });
  const applied = applyEvents({
    post: 'purchasing', data: purchasingData(), state: emptySyncState('dev-p'),
    conflicts: [], events: collected.created.filter((e) => e.type === 'stock.sale'),
    today: '2026-12-11',
  });
  const total = applied.data['soummam-stock-lots-v1'].reduce((s, l) => s + l.remaining, 0);
  assert.equal(total, 0);
  assert.ok(applied.conflicts.some((c) => c.type === 'stock-shortage' && c.details.shortage === 5));
});

test('ownership violation and mirror edit become conflicts, owner wins', () => {
  const forged = {
    id: 'evt-forged', protocol: 1, originPost: 'sales', seq: 1,
    at: '2026-12-11T00:00:00Z', type: 'record.upsert',
    collection: 'soummam-nomenclature-v1', recordId: 'p1',
    record: { id: 'p1', code: 'MILK1', name: 'Forged' }, hash: 'x',
  };
  const applied = applyEvents({
    post: 'purchasing', data: purchasingData(), state: emptySyncState('dev-p'),
    conflicts: [], events: [forged],
  });
  assert.equal(applied.data['soummam-nomenclature-v1'][0].name, 'Lait 1L');
  assert.ok(applied.conflicts.some((c) => c.type === 'ownership-violation'));
  assert.deepEqual(applied.rejectedIds, ['evt-forged']);

  // Sales locally edits the mirrored catalogue: collect refuses to enqueue.
  const mirror = { 'soummam-nomenclature-v1': [{ id: 'p1', code: 'MILK1', name: 'Edited in sales' }] };
  const state = emptySyncState('dev-s');
  state.shadow['soummam-nomenclature-v1'] = { p1: 'original-hash' };
  const collected = collectChanges({
    post: 'sales', data: mirror, state, outbox: [], conflicts: [], makeId,
  });
  assert.equal(collected.created.length, 0);
  assert.ok(collected.conflicts.some((c) => c.type === 'mirror-edited'));
});

test('concurrent edit conflict is recorded and owner version applied', () => {
  const collected = collectChanges({
    post: 'purchasing', data: purchasingData(), state: emptySyncState('dev-p'),
    outbox: [], conflicts: [], makeId,
  });
  const first = applyEvents({
    post: 'sales', data: {}, state: emptySyncState('dev-s'),
    conflicts: [], events: collected.created,
  });
  // Sales mirror diverges locally, purchasing sends a newer owner version.
  const diverged = {
    ...first.data,
    'soummam-nomenclature-v1': [{ id: 'p1', code: 'MILK1', name: 'Local edit', referencePrice: 999 }],
  };
  const updated = purchasingData();
  updated['soummam-nomenclature-v1'][0] = { id: 'p1', code: 'MILK1', name: 'Lait 1L', referencePrice: 140 };
  const recollected = collectChanges({
    post: 'purchasing', data: updated, state: collected.state,
    outbox: collected.outbox, conflicts: [], makeId,
  });
  const applied = applyEvents({
    post: 'sales', data: diverged, state: first.state,
    conflicts: [], events: recollected.created,
  });
  assert.equal(applied.data['soummam-nomenclature-v1'][0].referencePrice, 140);
  assert.ok(applied.conflicts.some((c) => c.type === 'concurrent-edit'));
});

test('outbox queue survives disconnect: pending, ack, pull cursor order', () => {
  const collected = collectChanges({
    post: 'sales', data: salesData(), state: emptySyncState('dev-s'),
    outbox: [], conflicts: [], makeId,
  });
  assert.equal(pendingEvents(collected.outbox).length, collected.created.length);
  const acked = markAcked(collected.outbox, collected.created.slice(0, 2).map((e) => e.id));
  assert.equal(pendingEvents(acked).length, collected.created.length - 2);
  const pulled = eventsAfter(collected.outbox, 2);
  assert.ok(pulled.every((e) => e.seq > 2));
  assert.deepEqual(pulled.map((e) => e.seq), [...pulled.map((e) => e.seq)].sort((a, b) => a - b));
});

test('event validation rejects malformed and oversized events', () => {
  assert.equal(validateSyncEvent(null), 'not-an-object');
  assert.equal(validateSyncEvent({ protocol: 2 }), 'bad-protocol');
  const base = {
    id: 'e1', protocol: 1, originPost: 'sales', seq: 1, type: 'record.upsert',
    collection: 'soummam-sales-customers-v1', recordId: 'c1', record: { id: 'c1' },
  };
  assert.equal(validateSyncEvent(base), null);
  assert.equal(validateSyncEvent({ ...base, collection: 'soummam-users-v1' }), 'bad-collection');
  assert.equal(validateSyncEvent({ ...base, record: { id: 'c1', blob: 'x'.repeat(1100000) } }), 'too-large');
});

test('pairing code is hashed, wrong code rejected, private IPs only', () => {
  const stored = hashPairingCode('code-secret-123');
  assert.ok(!stored.includes('code-secret-123'));
  assert.equal(verifyPairingCode('code-secret-123', stored), true);
  assert.equal(verifyPairingCode('wrong-code', stored), false);
  assert.equal(isPrivateIpv4('192.168.1.20'), true);
  assert.equal(isPrivateIpv4('10.0.0.5'), true);
  assert.equal(isPrivateIpv4('8.8.8.8'), false);
  assert.equal(isPrivateIpv4('999.1.1.1'), false);
});

test('LAN server: auth required, push/pull round-trip, wrong code 401', async () => {
  const stored = hashPairingCode('pairing-1234');
  const received = [];
  const server = createSyncServer({
    getPairingHash: () => stored,
    handlers: {
      health: async () => ({ post: 'purchasing' }),
      push: async (events) => {
        received.push(...events);
        return { ackedIds: events.map((e) => e.id), applied: events.length };
      },
      pull: async (cursor) => ({ events: received.filter((e) => e.seq > cursor), post: 'purchasing' }),
    },
  });
  const handle = await listenOnLan(server, 0, ['127.0.0.1']);
  const port = server.address().port;
  try {
    await assert.rejects(
      syncRequest({ host: '127.0.0.1', port, path: '/sync/health', pairingCode: 'wrong', post: 'sales' }),
      (error) => error.status === 401,
    );
    const health = await syncRequest({
      host: '127.0.0.1', port, path: '/sync/health', pairingCode: 'pairing-1234', post: 'sales',
    });
    assert.equal(health.post, 'purchasing');
    const event = {
      id: 'evt-http-1', protocol: 1, originPost: 'sales', seq: 1,
      type: 'record.upsert', collection: 'soummam-sales-customers-v1',
      recordId: 'c1', record: { id: 'c1', name: 'Client' },
    };
    const pushed = await syncRequest({
      host: '127.0.0.1', port, path: '/sync/push', method: 'POST',
      pairingCode: 'pairing-1234', post: 'sales', body: { events: [event] },
    });
    assert.deepEqual(pushed.ackedIds, ['evt-http-1']);
    const pulled = await syncRequest({
      host: '127.0.0.1', port, path: '/sync/pull?since=0',
      pairingCode: 'pairing-1234', post: 'sales',
    });
    assert.equal(pulled.events.length, 1);
    await assert.rejects(
      syncRequest({ host: '8.8.8.8', port, path: '/sync/health', pairingCode: 'pairing-1234', post: 'sales' }),
      (error) => error.code === 'host-not-private',
    );
  } finally {
    await handle.close();
  }
});
