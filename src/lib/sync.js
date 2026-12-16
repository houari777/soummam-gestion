// LAN sync engine for the split Soummam programs.
//
// Exchange model (Administration & Stock <-> Sales & Distribution):
// - administration owns the catalogue, approved prices and the stock
//   snapshot; only those reach the sales device, for display and selling
//   at approved prices. The snapshot is NOT a reservation.
// - sales never mirrors its collections into the administration database.
//   Sold/returned quantities and order/invoice reports arrive as pending
//   imports; administration stock is deducted only when an administration
//   manager explicitly confirms the pending import (lib/admin.js).
//
// This module is pure (data map in, data map out) so node:test covers the
// whole engine; src/lib/sync-client.js binds it to localStorage and IPC.
import { EXCHANGE_LOG_KEY, PENDING_IMPORTS_KEY, sanitizeProductImage } from './admin.js';
import { todayAlgiers } from './phase5.js';

export const SYNC_STATE_KEY = 'soummam-sync-state-v1';
export const SYNC_OUTBOX_KEY = 'soummam-sync-outbox-v1';
export const SYNC_CONFLICTS_KEY = 'soummam-sync-conflicts-v1';
export const SYNC_PROTOCOL_VERSION = 2;
export const MAX_SYNC_EVENTS_PER_BATCH = 1000;
export const MAX_SYNC_EVENT_BYTES = 1024 * 1024;

export const COLLECTION_OWNER = {
  'soummam-nomenclature-v1': 'purchasing',
  'soummam-stock-lots-v1': 'purchasing',
};
const CATALOGUE_KEY = 'soummam-nomenclature-v1';

const OBJECT_COLLECTIONS = new Set([]);
const EVENT_TYPES = new Set(['record.upsert', 'record.delete', 'stock.sale', 'stock.return', 'exchange.report']);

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

function stockDesiredFrom(record, type, collection) {
  const desired = {};
  if (!record || isCancelled(record)) return desired;
  // A truck load moves stock only once settled: sold quantities for
  // stock.sale, returned quantities for stock.return. An unsettled or
  // cancelled load desires nothing.
  if (collection === 'soummam-truck-loads-v1' && !record.settlement) return desired;
  for (const line of record.lines || []) {
    const code = line?.code === undefined || line?.code === null ? '' : String(line.code);
    const qty = collection === 'soummam-truck-loads-v1'
      ? Number(type === 'stock.return' ? line?.returnedQuantity : line?.soldQuantity)
      : Number(line?.quantity);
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
    for (const [id, rawRecord] of records) {
      // Catalogue images: only a valid, limited local image may leave
      // administration. An invalid/oversized/external image is stripped
      // here (and again on receipt) without dropping the product itself.
      let record = rawRecord;
      if (key === CATALOGUE_KEY) {
        const sanitized = sanitizeProductImage(rawRecord);
        record = sanitized.product;
        if (sanitized.imageBlocked) {
          nextConflicts = addConflict(nextConflicts, {
            type: 'product-image-blocked', collection: key, recordId: id, at,
            localHash: hashRecord(`${id}:${sanitized.error}`), remoteHash: '',
            ownerPost: owner, resolution: 'image-stripped',
            details: { error: sanitized.error, stage: 'collect' },
          });
        }
      }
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
      // Settled truck loads: sold quantities leave stock, returned
      // quantities come back — both only as pending imports here.
      ['stock.sale', 'soummam-truck-loads-v1'],
      ['stock.return', 'soummam-truck-loads-v1'],
      ['exchange.report', 'soummam-sales-orders-v1'],
      ['exchange.report', 'soummam-sales-invoices-v1'],
    ];
    for (const [type, key] of sources) {
      const records = recordMap(data, key);
      const shadowKey = `${type}:${key}`;
      const shadow = isPlainObject(nextState.stockShadow[shadowKey]) ? { ...nextState.stockShadow[shadowKey] } : {};
      for (const [id, record] of records) {
        const desired = stockDesiredFrom(record, type, key);
        const report = type === 'exchange.report'
          ? { kind: key.includes('orders') ? 'order' : 'invoice', number: record.number || null, date: record.date || null, customerId: record.customerId || null, status: record.status || null, total: Number(record.total) || 0, lines: (record.lines || []).map((l) => ({ code: String(l.code || ''), quantity: Number(l.quantity) || 0, price: Number(l.price) || 0 })) }
          : null;
        const hash = hashRecord(report || desired);
        // Nothing desired and nothing previously sent (e.g. an unsettled
        // truck load): no event at all, just remember the empty state.
        if (!report && !Object.keys(desired).length && shadow[id] === undefined) {
          shadow[id] = hash;
        } else if (shadow[id] !== hash) {
          pushEvent({
            type, collection: key, recordId: id,
            sourceNumber: record.number || null,
            lines: Object.entries(desired).map(([code, quantity]) => ({ code, quantity })),
            ...(report ? { report, total: report.total } : {}),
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
      nextState.stockShadow[shadowKey] = shadow;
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
  const allowedCollections = new Set([...Object.keys(COLLECTION_OWNER), 'soummam-sales-invoices-v1', 'soummam-sales-returns-v1', 'soummam-sales-orders-v1', 'soummam-truck-loads-v1']);
  if (!allowedCollections.has(event.collection)) return 'bad-collection';
  if (typeof event.recordId !== 'string' || !event.recordId || event.recordId.length > 200) return 'bad-record-id';
  if (event.type === 'record.upsert' && !isPlainObject(event.record)) return 'bad-record';
  if (event.type === 'exchange.report' && !isPlainObject(event.report)) return 'bad-report';
  if (event.type.startsWith('stock.') || event.type === 'exchange.report') {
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
 * Record a sales document as a pending import in administration.
 * No stock is deducted here: confirmation is an explicit administration
 * action (confirmPendingImport in lib/admin.js). Replays and revisions
 * deduplicate by source; a changed revision of a confirmed import becomes
 * a new pending revision instead of silently changing confirmed stock.
 */
function recordPendingImport({ data, conflicts, event }) {
  const pending = Array.isArray(data[PENDING_IMPORTS_KEY]) ? [...data[PENDING_IMPORTS_KEY]] : [];
  const log = Array.isArray(data[EXCHANGE_LOG_KEY]) ? [...data[EXCHANGE_LOG_KEY]] : [];
  const sourceKey = `${event.type}:${event.collection}:${event.recordId}`;
  const existingIndex = pending.findIndex((i) => i.sourceKey === sourceKey && i.status === 'pending');
  const confirmedSame = pending.some((i) => i.sourceKey === sourceKey && i.status === 'confirmed' && i.sourceHash === event.hash);
  if (!confirmedSame) {
    const item = {
      id: existingIndex >= 0 ? pending[existingIndex].id : `pending-${event.id}`,
      kind: event.type,
      sourceKey,
      sourceCollection: event.collection,
      sourceRecordId: event.recordId,
      sourceNumber: event.sourceNumber || event.report?.number || null,
      sourceHash: event.hash,
      lines: event.lines || [],
      report: event.report || null,
      total: Number(event.total ?? event.report?.total) || 0,
      status: 'pending',
      receivedAt: event.at,
      sourceEventId: event.id,
      protocol: event.protocol,
    };
    if (existingIndex >= 0) pending[existingIndex] = { ...pending[existingIndex], ...item, id: pending[existingIndex].id };
    else pending.unshift(item);
  }
  if (!log.some((entry) => entry.eventId === event.id)) {
    log.unshift({ id: `exchange-${event.id}`, eventId: event.id, direction: 'sales-to-admin', type: event.type, collection: event.collection, recordId: event.recordId, sourceNumber: event.sourceNumber || null, protocol: event.protocol, at: event.at, result: confirmedSame ? 'duplicate-confirmed' : 'pending-import' });
  }
  data[PENDING_IMPORTS_KEY] = pending;
  data[EXCHANGE_LOG_KEY] = log.slice(0, 2000);
  return conflicts;
}

/** Kept for compatibility: shortages no longer auto-deduct; confirmation does. */
export function retryStockShortages({ data, state, conflicts = [] }) {
  return { data: { ...data }, state: normalizeState(state), conflicts: [...conflicts] };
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

  for (const rawEvent of ordered) {
    // Strip an invalid/oversized/external catalogue image BEFORE size
    // validation, so a bad image is blocked alone and the rest of the
    // catalogue record (name, approved price, ...) still applies.
    let event = rawEvent;
    let imageBlocked = null;
    if (rawEvent?.type === 'record.upsert' && rawEvent?.collection === CATALOGUE_KEY
      && isPlainObject(rawEvent.record)) {
      const sanitized = sanitizeProductImage(rawEvent.record);
      if (sanitized.imageBlocked) imageBlocked = sanitized.error;
      event = { ...rawEvent, record: sanitized.product };
    }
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
    const ownershipOk = (event.type.startsWith('stock.') || event.type === 'exchange.report')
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

    if (imageBlocked) {
      nextConflicts = addConflict(nextConflicts, {
        type: 'product-image-blocked', collection: event.collection, recordId: event.recordId,
        at, localHash: hashRecord(`${event.recordId}:${imageBlocked}`), remoteHash: '',
        ownerPost: owner, resolution: 'image-stripped',
        details: { error: imageBlocked, stage: 'apply' },
      });
    }
    if (event.type.startsWith('stock.') || event.type === 'exchange.report') {
      nextConflicts = recordPendingImport({ data: nextData, conflicts: nextConflicts, event });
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
        // For the catalogue the stored (image-sanitized) record is the
        // truth, so its hash — not the sender's pre-strip hash — is shadowed.
        const storedHash = key === CATALOGUE_KEY && event.type === 'record.upsert'
          ? hashRecord(event.record) : event.hash;
        if (current && shadow[event.recordId] && currentHash !== shadow[event.recordId]
          && storedHash !== currentHash) {
          nextConflicts = addConflict(nextConflicts, {
            type: 'concurrent-edit', collection: key, recordId: event.recordId, at,
            localHash: currentHash, remoteHash: storedHash || '', ownerPost: owner,
            resolution: 'owner-wins',
          });
        }
        if (event.type === 'record.delete') {
          if (index >= 0) records.splice(index, 1);
          delete shadow[event.recordId];
        } else if (index >= 0) {
          records[index] = event.record;
          shadow[event.recordId] = storedHash || hashRecord(event.record);
        } else {
          records.unshift(event.record);
          shadow[event.recordId] = storedHash || hashRecord(event.record);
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
