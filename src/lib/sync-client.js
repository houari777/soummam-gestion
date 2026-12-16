// Renderer-side LAN sync orchestration: binds the pure engine in sync.js to
// this program's scoped localStorage database and to the Electron main
// process (which owns the HTTP server/client and the pairing credential).
import { getScopedStorage, readData, recordAudit, writeSystemData } from './data.js';
import { getCurrentPost, getPostConfig, otherPost } from './post.js';
import {
  COLLECTION_OWNER, SYNC_CONFLICTS_KEY, SYNC_OUTBOX_KEY, SYNC_STATE_KEY,
  applyEvents, collectChanges, emptySyncState, eventsAfter, markAcked,
  pendingEvents, retryStockShortages,
} from './sync.js';
import { newId } from './phase5.js';
import { EXCHANGE_LOG_KEY, PENDING_IMPORTS_KEY } from './admin.js';

const DATA_KEYS = [...Object.keys(COLLECTION_OWNER), 'soummam-sales-invoices-v1', 'soummam-sales-returns-v1', 'soummam-sales-orders-v1', 'soummam-truck-loads-v1', PENDING_IMPORTS_KEY, EXCHANGE_LOG_KEY];
let running = null;

function loadBundle() {
  const data = {};
  for (const key of DATA_KEYS) {
    data[key] = readData(key, []);
  }
  const state = readData(SYNC_STATE_KEY, emptySyncState());
  if (!state.deviceId) state.deviceId = newId('device-');
  return {
    data,
    state,
    outbox: readData(SYNC_OUTBOX_KEY, []),
    conflicts: readData(SYNC_CONFLICTS_KEY, []),
  };
}

function persistBundle(before, bundle) {
  const storage = getScopedStorage();
  for (const key of DATA_KEYS) {
    if (JSON.stringify(before.data[key]) !== JSON.stringify(bundle.data[key])) {
      storage.setItem(key, JSON.stringify(bundle.data[key]));
    }
  }
  writeSystemData(SYNC_STATE_KEY, bundle.state);
  writeSystemData(SYNC_OUTBOX_KEY, bundle.outbox);
  writeSystemData(SYNC_CONFLICTS_KEY, bundle.conflicts);
}

/** Collect local changes into the outbox (also retries stock shortages). */
export function collectLocal() {
  const post = getCurrentPost();
  const before = loadBundle();
  let bundle = before;
  if (post === 'purchasing') {
    const retried = retryStockShortages(bundle);
    bundle = { ...bundle, ...retried };
  }
  const collected = collectChanges({
    post, data: bundle.data, state: bundle.state,
    outbox: bundle.outbox, conflicts: bundle.conflicts,
    makeId: () => newId('evt-'),
  });
  bundle = { data: bundle.data, ...collected };
  persistBundle(before, bundle);
  return {
    pending: pendingEvents(bundle.outbox),
    created: collected.created.length,
    conflicts: bundle.conflicts.filter((c) => !c.resolvedAt).length,
  };
}

export function applyRemote(events) {
  const post = getCurrentPost();
  const before = loadBundle();
  const result = applyEvents({
    post, data: before.data, state: before.state,
    conflicts: before.conflicts, events,
  });
  let bundle = { data: result.data, state: result.state, outbox: before.outbox, conflicts: result.conflicts };
  if (post === 'purchasing') {
    const retried = retryStockShortages(bundle);
    bundle = { ...bundle, ...retried };
  }
  persistBundle(before, bundle);
  if (result.applied > 0 || result.rejectedIds.length > 0) {
    recordAudit({
      action: 'sync.applied', entity: 'sync',
      details: {
        fromPost: otherPost(post), applied: result.applied,
        rejected: result.rejectedIds.length,
        openConflicts: bundle.conflicts.filter((c) => !c.resolvedAt).length,
      },
    });
  }
  return {
    ackedIds: result.ackedIds,
    rejectedIds: result.rejectedIds,
    applied: result.applied,
    conflicts: bundle.conflicts.filter((c) => !c.resolvedAt).length,
  };
}

/** Server side: events the peer may pull after its cursor. */
export function pullLocal(cursor) {
  collectLocal();
  const bundle = loadBundle();
  const events = eventsAfter(bundle.outbox, cursor);
  if (events.length) {
    const maxSeq = Math.max(...events.map((e) => e.seq));
    const outbox = bundle.outbox.map((e) => (e.seq <= maxSeq ? { ...e, acked: true } : e));
    persistBundle(bundle, { ...bundle, outbox });
  }
  return { events, post: getCurrentPost() };
}

export function localSyncStatus() {
  const bundle = loadBundle();
  return {
    post: getCurrentPost(),
    productName: getPostConfig().productName,
    syncRole: getPostConfig().syncRole,
    pending: pendingEvents(bundle.outbox).length,
    openConflicts: bundle.conflicts.filter((c) => !c.resolvedAt).length,
    lastSyncAt: bundle.state.lastSyncAt || null,
    lastError: bundle.state.lastError || null,
    pullCursor: bundle.state.pullCursor || 0,
  };
}

export function listConflicts() {
  return loadBundle().conflicts;
}

/**
 * Owner resolution. Default/documented choice is keep-owner: the owning
 * post's version stands and the conflict is closed. keep-local is only
 * possible for collections this post owns; it re-enqueues the local record
 * as a fresh event so the peer converges on it.
 */
export function resolveConflict(conflictId, choice = 'keep-owner') {
  const post = getCurrentPost();
  const before = loadBundle();
  const conflict = before.conflicts.find((c) => c.id === conflictId);
  if (!conflict || conflict.resolvedAt) return { ok: false, error: 'not-found' };
  let bundle = before;
  if (choice === 'keep-local') {
    if (COLLECTION_OWNER[conflict.collection] !== post) {
      return { ok: false, error: 'not-owner' };
    }
    const shadow = { ...(bundle.state.shadow[conflict.collection] || {}) };
    delete shadow[conflict.recordId];
    bundle = {
      ...bundle,
      state: {
        ...bundle.state,
        shadow: { ...bundle.state.shadow, [conflict.collection]: shadow },
      },
    };
  }
  bundle = {
    ...bundle,
    conflicts: bundle.conflicts.map((c) => (c.id === conflictId
      ? { ...c, resolvedAt: new Date().toISOString(), resolutionChoice: choice }
      : c)),
  };
  persistBundle(before, bundle);
  if (choice === 'keep-local') collectLocal();
  recordAudit({
    action: 'sync.conflict-resolved', entity: 'sync', entityId: conflictId,
    details: { choice, collection: conflict.collection, recordId: conflict.recordId },
  });
  return { ok: true };
}

function setSyncOutcome(error) {
  const bundle = loadBundle();
  const state = {
    ...bundle.state,
    lastSyncAt: error ? bundle.state.lastSyncAt : new Date().toISOString(),
    lastError: error ? String(error.code || error.message || error) : null,
  };
  writeSystemData(SYNC_STATE_KEY, state);
}

/**
 * Client flow (sales program): health -> push pending -> pull remote ->
 * apply. Any failure leaves the outbox intact for the next attempt; the
 * server deduplicates by event id, so retrying after a disconnect is safe.
 */
export async function runClientSync() {
  if (running) return running;
  const desktop = globalThis.window?.soummamDesktop?.sync;
  if (!desktop?.request) return { ok: false, error: 'desktop-required' };
  running = (async () => {
    try {
      const health = await desktop.request({ path: '/sync/health' });
      if (health.post !== otherPost()) throw Object.assign(new Error('wrong-peer'), { code: 'wrong-peer' });
      const { pending } = collectLocal();
      let pushed = 0;
      for (let i = 0; i < pending.length; i += 500) {
        const batch = pending.slice(i, i + 500);
        const result = await desktop.request({
          path: '/sync/push', method: 'POST', body: { events: batch },
        });
        const bundle = loadBundle();
        persistBundle(bundle, { ...bundle, outbox: markAcked(bundle.outbox, result.ackedIds || []) });
        pushed += (result.ackedIds || []).length;
      }
      let pulled = 0;
      for (;;) {
        const cursor = loadBundle().state.pullCursor || 0;
        const result = await desktop.request({ path: `/sync/pull?since=${cursor}` });
        const events = result.events || [];
        if (!events.length) break;
        const applied = applyRemote(events);
        pulled += applied.applied;
        if (events.length < 1000) break;
      }
      setSyncOutcome(null);
      recordAudit({
        action: 'sync.completed', entity: 'sync',
        details: { pushed, pulled, peerPost: health.post },
      });
      return { ok: true, pushed, pulled, status: localSyncStatus() };
    } catch (error) {
      setSyncOutcome(error);
      return { ok: false, error: String(error.code || error.message || error), status: localSyncStatus() };
    } finally {
      running = null;
    }
  })();
  return running;
}

/** Bridge used by the Electron main process sync server (purchasing). */
export function registerSyncBridge() {
  if (typeof window === 'undefined') return;
  window.__soummamSync = {
    health: () => localSyncStatus(),
    push: (events) => applyRemote(events),
    pull: (cursor) => pullLocal(cursor),
    status: () => localSyncStatus(),
  };
}
