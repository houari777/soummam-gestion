// LAN sync engine for the split Soummam programs.
//
// Ownership model (single writer per collection, mirror on the other post):
// - purchasing owns products, suppliers, purchase invoices, stock lots,
//   stock movements, stock counts and supplier returns; it sends them to
//   sales so the sales poste sees current catalogue and availability.
// - sales owns customers, orders, sales invoices, payments, credit notes,
//   customer returns, drivers, vehicles, delivery routes and fiscal
//   settings; it sends them to purchasing, plus explicit stock events for
//   sold and returned quantities, which purchasing applies to its lots
//   (FEFO allocation for sales; returned goods land in a quarantined lot
//   pending inspection, never silently back into sellable stock).
//
// Every change becomes an outbox event with a unique id, origin post,
// monotonic sequence and timestamp. Applying is idempotent: an event id is
// applied at most once, replays after a disconnect are acknowledged without
// duplicating records or stock deductions. A local edit to a collection
// owned by the other post, or a record changed on both sides since the last
// sync, is recorded as a conflict for the owner; the owning post's version
// wins by default and nothing is resolved silently.
//
// This module is pure (data map in, data map out) so node:test covers the
// whole engine; src/lib/sync-client.js binds it to localStorage and IPC.
import { allocateLots } from './phase1.js';
import { todayAlgiers } from './phase5.js';

export const SYNC_STATE_KEY = 'soummam-sync-state-v1';
export const SYNC_OUTBOX_KEY = 'soummam-sync-outbox-v1';
export const SYNC_CONFLICTS_KEY = 'soummam-sync-conflicts-v1';
export const SYNC_PROTOCOL_VERSION = 1;
export const MAX_SYNC_EVENTS_PER_BATCH = 1000;
export const MAX_SYNC_EVENT_BYTES = 1024 * 1024;

export const COLLECTION_OWNER = {
  'soummam-nomenclature-v1': 'purchasing',
  'soummam-suppliers-v1': 'purchasing',
  'soummam-purchase-invoices-v1': 'purchasing',
  'soummam-stock-lots-v1': 'purchasing',
  'soummam-stock-movements-v1': 'purchasing',
  'soummam-stock-counts-v1': 'purchasing',
  'soummam-supplier-returns-v1': 'purchasing',
  'soummam-sales-customers-v1': 'sales',
  'soummam-sales-orders-v1': 'sales',
  'soummam-sales-invoices-v1': 'sales',
  'soummam-sales-payments-v1': 'sales',
  'soummam-sales-credit-notes-v1': 'sales',
  'soummam-sales-returns-v1': 'sales',
  'soummam-sales-drivers-v1': 'sales',
  'soummam-sales-vehicles-v1': 'sales',
  'soummam-delivery-routes-v1': 'sales',
  'soummam-invoice-settings-v1': 'sales',
};

const OBJECT_COLLECTIONS = new Set(['soummam-invoice-settings-v1']);
const EVENT_TYPES = new Set(['record.upsert', 'record.delete', 'stock.sale', 'stock.return']);

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

/** cyrb53 hash, hex. Change detection only, not a security primitive. */
export function hashRecord(record) {
  const text = stableStringify(record ?? null);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

export function recordIdOf(record) {
  if (!isPlainObject(record)) return null;
  const id = record.id ?? record.code ?? record.number;
  return id === undefined || id === null || id === '' ? null : String(id);
}

export function emptySyncState(deviceId = '') {
  return {
    version: SYNC_PROTOCOL_VERSION,
    deviceId,
    nextSeq: 1,
    pullCursor: 0,
    lastSyncAt: null,
    lastError: null,
    shadow: {},
    stockShadow: {},
    appliedEventIds: [],
    stockLedger: {},
  };
}

function normalizeState(state, deviceId) {
  const base = emptySyncState(deviceId || state?.deviceId || '');
  if (!isPlainObject(state)) return base;
  return {
    ...base,
    ...state,
    shadow: isPlainObject(state.shadow) ? state.shadow : {},
    stockShadow: isPlainObject(state.stockShadow) ? state.stockShadow : {},
    appliedEventIds: Array.isArray(state.appliedEventIds) ? state.appliedEventIds : [],
    stockLedger: isPlainObject(state.stockLedger) ? state.stockLedger : {},
    nextSeq: Number.isInteger(state.nextSeq) && state.nextSeq > 0 ? state.nextSeq : 1,
    pullCursor: Number.isInteger(state.pullCursor) && state.pullCursor >= 0 ? state.pullCursor : 0,
  };
}

function collectionRecords(data, key) {
  const value = data?.[key];
  if (OBJECT_COLLECTIONS.has(key)) {
    return isPlainObject(value) && Object.keys(value).length ? [{ id: 'settings', ...value }] : [];
  }
  return Array.isArray(value) ? value.filter(isPlainObject) : [];
}

function recordMap(data, key) {
  const map = new Map();
  for (const record of collectionRecords(data, key)) {
    const id = recordIdOf(record);
    if (id) map.set(id, record);
  }
  return map;
}

function addConflict(conflicts, conflict) {
  const fingerprint = [conflict.type, conflict.collection, conflict.recordId,
    conflict.localHash || '', conflict.remoteHash || ''].join('|');
  if (conflicts.some((c) => c.fingerprint === fingerprint && !c.resolvedAt)) return conflicts;
  return [{ id: `conflict-${hashRecord(fingerprint)}`, fingerprint, ...conflict }, ...conflicts].slice(0, 500);
}

function isCancelled(record) {
  return Boolean(record?.cancelledAt) || record?.status === 'Annulée' || record?.status === 'Annulé';
}

function stockDesiredFrom(record) {
  const desired = {};
  if (!record || isCancelled(record)) return desired;
  for (const line of record.lines || []) {
    const code = line?.code === undefined || line?.code === null ? '' : String(line.code);
    const qty = Number(line?.quantity);
    if (!code || !Number.isFinite(qty) || qty <= 0) continue;
    desired[code] = Math.round(((desired[code] || 0) + qty) * 100) / 100;
  }
  return desired;
}

/**
 * Diff owned collections against the shadow of the last synced state and
 * append events to the outbox. Mirror collections changed locally produce
 * conflicts instead of events. Returns { state, outbox, conflicts, created }.
 */
export function collectChanges({ post, data, state, outbox = [], conflicts = [], now, makeId }) {
  const at = now || new Date().toISOString();
  const nextState = normalizeState(state);
  let nextOutbox = Array.isArray(outbox) ? [...outbox] : [];
  let nextConflicts = Array.isArray(conflicts) ? [...conflicts] : [];
  const created = [];
  const pushEvent = (event) => {
    const full = {
      id: makeId ? makeId() : `evt-${post}-${nextState.nextSeq}-${hashRecord(event)}`,
      protocol: SYNC_PROTOCOL_VERSION,
      originPost: post,
      seq: nextState.nextSeq,
      at,
      acked: false,
      ...event,
    };
    nextState.nextSeq += 1;
    nextOutbox.push(full);
    created.push(full);
    return full;
  };

  for (const [key, owner] of Object.entries(COLLECTION_OWNER)) {
    const records = recordMap(data, key);
    const shadow = isPlainObject(nextState.shadow[key]) ? { ...nextState.shadow[key] } : {};
    if (owner !== post) {
      // Mirror edited locally: never enqueue, surface as conflict once.
      for (const [id, record] of records) {
        const hash = hashRecord(record);
        if (shadow[id] && shadow[id] !== hash) {
          nextConflicts = addConflict(nextConflicts, {
            type: 'mirror-edited', collection: key, recordId: id, at,
            localHash: hash, remoteHash: shadow[id], ownerPost: owner,
            resolution: 'owner-wins',
          });
        }
      }
      continue;
    }
    for (const [id, record] of records) {
      const hash = hashRecord(record);
      if (shadow[id] !== hash) {
        pushEvent({
          type: 'record.upsert', collection: key, recordId: id,
          record, baseHash: shadow[id] || null, hash,
        });
        shadow[id] = hash;
      }
    }
    for (const id of Object.keys(shadow)) {
      if (!records.has(id)) {
        pushEvent({
          type: 'record.delete', collection: key, recordId: id,
          baseHash: shadow[id], hash: null,
        });
        delete shadow[id];
      }
    }
    nextState.shadow[key] = shadow;
  }

  // Explicit stock events from sales documents (sold / returned quantities).
  if (post === 'sales') {
    const sources = [
      ['stock.sale', 'soummam-sales-invoices-v1'],
      ['stock.return', 'soummam-sales-returns-v1'],
    ];
    for (const [type, key] of sources) {
      const records = recordMap(data, key);
      const shadow = isPlainObject(nextState.stockShadow[type]) ? { ...nextState.stockShadow[type] } : {};
      for (const [id, record] of records) {
        const desired = stockDesiredFrom(record);
        const hash = hashRecord(desired);
        if (shadow[id] !== hash) {
          pushEvent({
            type, collection: key, recordId: id,
            sourceNumber: record.number || null,
            lines: Object.entries(desired).map(([code, quantity]) => ({ code, quantity })),
            baseHash: shadow[id] || null, hash,
          });
          shadow[id] = hash;
        }
      }
      for (const id of Object.keys(shadow)) {
        if (!records.has(id) && shadow[id] !== hashRecord({})) {
          pushEvent({
            type, collection: key, recordId: id, sourceNumber: null,
            lines: [], baseHash: shadow[id], hash: hashRecord({}),
          });
          shadow[id] = hashRecord({});
        }
      }
      nextState.stockShadow[type] = shadow;
    }
  }

  // Bound the outbox: acknowledged history is kept for pull cursors but
  // capped; unacknowledged events are never pruned.
  const acked = nextOutbox.filter((e) => e.acked);
  if (acked.length > 10000) {
    const keep = new Set(acked.slice(-10000).map((e) => e.id));
    nextOutbox = nextOutbox.filter((e) => !e.acked || keep.has(e.id));
  }
  return { state: nextState, outbox: nextOutbox, conflicts: nextConflicts, created };
}

export function validateSyncEvent(event) {
  if (!isPlainObject(event)) return 'not-an-object';
  if (event.protocol !== SYNC_PROTOCOL_VERSION) return 'bad-protocol';
  if (!['purchasing', 'sales'].includes(event.originPost)) return 'bad-origin';
  if (typeof event.id !== 'string' || !event.id || event.id.length > 200) return 'bad-id';
  if (!Number.isInteger(event.seq) || event.seq < 1) return 'bad-seq';
  if (!EVENT_TYPES.has(event.type)) return 'bad-type';
  if (!Object.prototype.hasOwnProperty.call(COLLECTION_OWNER, event.collection)) return 'bad-collection';
  if (typeof event.recordId !== 'string' || !event.recordId || event.recordId.length > 200) return 'bad-record-id';
  if (event.type === 'record.upsert' && !isPlainObject(event.record)) return 'bad-record';
  if (event.type.startsWith('stock.')) {
    if (!Array.isArray(event.lines) || event.lines.length > 1000) return 'bad-lines';
    for (const line of event.lines) {
      if (!isPlainObject(line) || typeof line.code !== 'string' || !line.code
        || !Number.isFinite(Number(line.quantity)) || Number(line.quantity) < 0) return 'bad-line';
    }
  }
  try {
    if (JSON.stringify(event).length > MAX_SYNC_EVENT_BYTES) return 'too-large';
  } catch {
    return 'unserializable';
  }
  return null;
}

function round2(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}

/**
 * Reconcile one stock source (sale or return) to its desired quantities.
 * Sales allocate FEFO and release allocations when quantities shrink or the
 * document is cancelled; shortages are recorded, never invented. Returns
 * land in a quarantined lot pending inspection.
 */
function reconcileStockSource({ data, state, conflicts, event, today }) {
  const lotsKey = 'soummam-stock-lots-v1';
  const movementsKey = 'soummam-stock-movements-v1';
  let lots = Array.isArray(data[lotsKey]) ? data[lotsKey].map((l) => ({ ...l })) : [];
  let movements = Array.isArray(data[movementsKey]) ? [...data[movementsKey]] : [];
  const ledgerKey = `${event.type}:${event.recordId}`;
  const ledger = isPlainObject(state.stockLedger[ledgerKey])
    ? state.stockLedger[ledgerKey]
    : { allocations: {}, shortage: {} };
  const desired = {};
  for (const line of event.lines || []) {
    desired[line.code] = round2((desired[line.code] || 0) + Number(line.quantity || 0));
  }
  const codes = new Set([...Object.keys(desired), ...Object.keys(ledger.allocations || {})]);
  for (const code of codes) {
    const want = desired[code] || 0;
    const allocations = Array.isArray(ledger.allocations?.[code]) ? [...ledger.allocations[code]] : [];
    const allocated = round2(allocations.reduce((s, a) => s + Number(a.quantity || 0), 0));
    if (event.type === 'stock.return') {
      const lotId = `sync-return-${event.recordId}-${code}`;
      const existing = lots.find((l) => String(l.id) === lotId);
      if (want > 0) {
        const returnLot = {
          ...(existing || {}),
          id: lotId, code, lot: `RETOUR ${event.sourceNumber || event.recordId}`,
          expiry: existing?.expiry || '', receivedAt: existing?.receivedAt || event.at,
          remaining: want, quarantined: true, syncReturn: true,
          sourceReturnId: event.recordId,
        };
        lots = existing ? lots.map((l) => (String(l.id) === lotId ? returnLot : l)) : [returnLot, ...lots];
      } else if (existing) {
        lots = lots.map((l) => (String(l.id) === lotId ? { ...l, remaining: 0 } : l));
      }
      ledger.allocations[code] = want > 0 ? [{ lotId, quantity: want }] : [];
      continue;
    }
    if (want > allocated) {
      const need = round2(want - allocated);
      const result = allocateLots(lots.filter((l) => !l.quarantined), {
        code, quantity: need, policy: 'FEFO', today,
      });
      if (result.ok) {
        const taken = new Map(result.allocations.map((a) => [String(a.lotId), a.quantity]));
        lots = lots.map((lot) => (taken.has(String(lot.id))
          ? { ...lot, remaining: round2(Number(lot.remaining || 0) - taken.get(String(lot.id))) }
          : lot));
        for (const allocation of result.allocations) {
          const found = allocations.find((a) => String(a.lotId) === String(allocation.lotId));
          if (found) found.quantity = round2(found.quantity + allocation.quantity);
          else allocations.push({ lotId: allocation.lotId, quantity: allocation.quantity });
        }
        delete ledger.shortage[code];
      } else {
        // Allocate what exists; record the shortage for the owner and keep
        // the desired quantity so a later receipt can complete it.
        const available = result.available;
        if (available > 0) {
          const partial = allocateLots(lots.filter((l) => !l.quarantined), {
            code, quantity: available, policy: 'FEFO', today,
          });
          if (partial.ok) {
            const taken = new Map(partial.allocations.map((a) => [String(a.lotId), a.quantity]));
            lots = lots.map((lot) => (taken.has(String(lot.id))
              ? { ...lot, remaining: round2(Number(lot.remaining || 0) - taken.get(String(lot.id))) }
              : lot));
            for (const allocation of partial.allocations) {
              const found = allocations.find((a) => String(a.lotId) === String(allocation.lotId));
              if (found) found.quantity = round2(found.quantity + allocation.quantity);
              else allocations.push({ lotId: allocation.lotId, quantity: allocation.quantity });
            }
          }
        }
        ledger.shortage[code] = round2(want - round2(allocations.reduce((s, a) => s + a.quantity, 0)));
        conflicts = addConflict(conflicts, {
          type: 'stock-shortage', collection: event.collection, recordId: event.recordId,
          at: event.at, localHash: code, remoteHash: String(ledger.shortage[code]),
          ownerPost: 'purchasing', resolution: 'owner-review',
          details: { code, shortage: ledger.shortage[code], sourceNumber: event.sourceNumber },
        });
      }
    } else if (want < allocated) {
      let release = round2(allocated - want);
      for (let i = allocations.length - 1; i >= 0 && release > 0; i -= 1) {
        const giveBack = Math.min(allocations[i].quantity, release);
        allocations[i].quantity = round2(allocations[i].quantity - giveBack);
        release = round2(release - giveBack);
        lots = lots.map((lot) => (String(lot.id) === String(allocations[i].lotId)
          ? { ...lot, remaining: round2(Number(lot.remaining || 0) + giveBack) }
          : lot));
      }
      delete ledger.shortage[code];
    }
    ledger.allocations[code] = allocations.filter((a) => a.quantity > 0);
  }
  ledger.desired = desired;
  ledger.sourceNumber = event.sourceNumber || ledger.sourceNumber || null;
  state.stockLedger[ledgerKey] = ledger;
  const movementId = `sync-movement-${event.id}`;
  if (!movements.some((m) => String(m.id) === movementId)) {
    movements = [{
      id: movementId,
      type: event.type === 'stock.sale' ? 'SORTIE_VENTE_SYNC' : 'RETOUR_CLIENT_SYNC',
      code: 'MULTI',
      name: event.type === 'stock.sale'
        ? `Sortie vente synchronisée ${event.sourceNumber || event.recordId}`
        : `Retour client synchronisé (à contrôler) ${event.sourceNumber || event.recordId}`,
      quantity: round2(Object.values(desired).reduce((s, q) => s + q, 0)),
      document: event.sourceNumber || event.recordId,
      date: String(event.at || '').slice(0, 10),
      createdAt: event.at,
      createdBy: 'sync',
      syncEventId: event.id,
    }, ...movements];
  }
  data[lotsKey] = lots;
  data[movementsKey] = movements;
  return conflicts;
}

/** Retry recorded shortages after new stock arrives. */
export function retryStockShortages({ data, state, conflicts = [], now, today }) {
  const nextData = { ...data };
  const nextState = normalizeState(state);
  let nextConflicts = [...conflicts];
  for (const [ledgerKey, ledger] of Object.entries(nextState.stockLedger)) {
    if (!ledgerKey.startsWith('stock.sale:')) continue;
    if (!ledger?.shortage || !Object.values(ledger.shortage).some((q) => q > 0)) continue;
    const recordId = ledgerKey.slice('stock.sale:'.length);
    nextConflicts = reconcileStockSource({
      data: nextData, state: nextState, conflicts: nextConflicts,
      event: {
        id: `retry-${recordId}-${hashRecord(ledger.desired || {})}`,
        type: 'stock.sale', collection: 'soummam-sales-invoices-v1', recordId,
        sourceNumber: ledger.sourceNumber || null,
        lines: Object.entries(ledger.desired || {}).map(([code, quantity]) => ({ code, quantity })),
        at: now || new Date().toISOString(),
      },
      today: today || todayAlgiers(),
    });
  }
  return { data: nextData, state: nextState, conflicts: nextConflicts };
}

/**
 * Apply remote events idempotently. Returns
 * { data, state, conflicts, ackedIds, rejectedIds, applied }.
 */
export function applyEvents({ post, data, state, conflicts = [], events = [], now, today }) {
  const at = now || new Date().toISOString();
  const nextData = { ...data };
  const nextState = normalizeState(state);
  let nextConflicts = Array.isArray(conflicts) ? [...conflicts] : [];
  const appliedSet = new Set(nextState.appliedEventIds);
  const ackedIds = [];
  const rejectedIds = [];
  let applied = 0;
  const ordered = [...events].sort((a, b) => (a.seq - b.seq) || String(a.id).localeCompare(String(b.id)));

  for (const event of ordered) {
    const invalid = validateSyncEvent(event);
    if (invalid) {
      if (event?.id) rejectedIds.push(event.id);
      continue;
    }
    if (appliedSet.has(event.id)) {
      ackedIds.push(event.id);
      continue;
    }
    const owner = COLLECTION_OWNER[event.collection];
    const ownershipOk = event.type.startsWith('stock.')
      ? event.originPost === 'sales' && post === 'purchasing'
      : event.originPost === owner && event.originPost !== post;
    if (!ownershipOk) {
      nextConflicts = addConflict(nextConflicts, {
        type: 'ownership-violation', collection: event.collection, recordId: event.recordId,
        at, localHash: event.hash || '', remoteHash: event.baseHash || '',
        ownerPost: owner, resolution: 'owner-wins',
        details: { originPost: event.originPost, eventType: event.type },
      });
      appliedSet.add(event.id);
      ackedIds.push(event.id);
      rejectedIds.push(event.id);
      continue;
    }

    if (event.type.startsWith('stock.')) {
      nextConflicts = reconcileStockSource({
        data: nextData, state: nextState, conflicts: nextConflicts,
        event, today: today || todayAlgiers(),
      });
    } else {
      const key = event.collection;
      const shadow = isPlainObject(nextState.shadow[key]) ? { ...nextState.shadow[key] } : {};
      if (OBJECT_COLLECTIONS.has(key)) {
        const current = isPlainObject(nextData[key]) ? nextData[key] : {};
        const currentHash = Object.keys(current).length ? hashRecord({ id: 'settings', ...current }) : null;
        if (currentHash && shadow.settings && currentHash !== shadow.settings
          && event.hash !== currentHash) {
          nextConflicts = addConflict(nextConflicts, {
            type: 'concurrent-edit', collection: key, recordId: event.recordId, at,
            localHash: currentHash, remoteHash: event.hash, ownerPost: owner,
            resolution: 'owner-wins',
          });
        }
        if (event.type === 'record.delete') {
          nextData[key] = {};
          delete shadow.settings;
        } else {
          const { id: _ignored, ...settings } = event.record;
          nextData[key] = settings;
          shadow.settings = event.hash || hashRecord(event.record);
        }
      } else {
        const records = Array.isArray(nextData[key]) ? [...nextData[key]] : [];
        const index = records.findIndex((r) => recordIdOf(r) === event.recordId);
        const current = index >= 0 ? records[index] : null;
        const currentHash = current ? hashRecord(current) : null;
        if (current && shadow[event.recordId] && currentHash !== shadow[event.recordId]
          && event.hash !== currentHash) {
          nextConflicts = addConflict(nextConflicts, {
            type: 'concurrent-edit', collection: key, recordId: event.recordId, at,
            localHash: currentHash, remoteHash: event.hash || '', ownerPost: owner,
            resolution: 'owner-wins',
          });
        }
        if (event.type === 'record.delete') {
          if (index >= 0) records.splice(index, 1);
          delete shadow[event.recordId];
        } else if (index >= 0) {
          records[index] = event.record;
          shadow[event.recordId] = event.hash || hashRecord(event.record);
        } else {
          records.unshift(event.record);
          shadow[event.recordId] = event.hash || hashRecord(event.record);
        }
        nextData[key] = records;
      }
      nextState.shadow[key] = shadow;
    }
    appliedSet.add(event.id);
    ackedIds.push(event.id);
    applied += 1;
    if (event.seq > nextState.pullCursor && event.originPost !== post) {
      nextState.pullCursor = event.seq;
    }
  }
  nextState.appliedEventIds = [...appliedSet].slice(-10000);
  return {
    data: nextData, state: nextState, conflicts: nextConflicts,
    ackedIds, rejectedIds, applied,
  };
}

export function pendingEvents(outbox = []) {
  return (Array.isArray(outbox) ? outbox : []).filter((e) => !e.acked);
}

export function markAcked(outbox = [], ids = []) {
  const set = new Set(ids);
  return (Array.isArray(outbox) ? outbox : []).map((e) => (set.has(e.id) ? { ...e, acked: true } : e));
}

/** Events a peer may pull: everything after its cursor, in sequence order. */
export function eventsAfter(outbox = [], cursor = 0) {
  return (Array.isArray(outbox) ? outbox : [])
    .filter((e) => e.seq > cursor)
    .sort((a, b) => a.seq - b.seq)
    .slice(0, MAX_SYNC_EVENTS_PER_BATCH);
}
