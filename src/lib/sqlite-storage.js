// Renderer-side facade over the SQLite database owned by the Electron
// main process (electron/sqlite-store.js), reached through the narrow
// synchronous IPC bridge in preload.cjs.
//
// The existing data layer is synchronous, so reads come from an in-memory
// mirror loaded once from SQLite at startup, and every write goes to
// SQLite first (one transaction for multi-key batches) and only then
// updates the mirror. SQLite stays the source of truth: a failed write
// changes nothing anywhere, and a reload re-reads the database.
//
// On first run the legacy localStorage content (this post's namespace,
// falling back to the old unified keys) is handed to the main process
// for the one-time validated import. The localStorage source is never
// deleted, so rolling back to the previous build loses nothing.

import { createScopedStorage, getCurrentPost, migrateLegacyStorage, unscopedStorageKey } from './post.js';

function collectLegacyData(legacyStorage, post) {
  const data = {};
  if (!legacyStorage) return data;
  // Unified keys first, then this post's scoped keys win over them.
  migrateLegacyStorage(legacyStorage, post);
  const scoped = createScopedStorage(legacyStorage, post);
  for (let i = 0; i < scoped.length; i += 1) {
    const key = scoped.key(i);
    if (key) data[key] = scoped.getItem(key);
  }
  // Any unified key the scoped migration skipped because a scoped value
  // already existed is already represented; nothing else to collect.
  return data;
}

export function createSqliteStorage(bridge, legacyStorage, post = getCurrentPost()) {
  if (!bridge) throw new Error('SQLite bridge unavailable');
  const status = bridge.status();
  if (!status?.ok) throw new Error(status?.error || 'sqlite-unavailable');

  let migrationReport = null;
  if (!status.legacyMigratedAt) {
    const legacy = collectLegacyData(legacyStorage, post);
    migrationReport = bridge.importLegacy(legacy);
    if (!migrationReport?.ok) {
      throw new Error(migrationReport?.error || 'sqlite-migration-failed');
    }
  }

  const snapshot = bridge.snapshot();
  if (!snapshot?.ok) throw new Error(snapshot?.error || 'sqlite-snapshot-failed');
  const cache = new Map(Object.entries(snapshot.data || {}));

  const applyToCache = (entries) => {
    for (const [key, raw] of entries) {
      if (raw === null || raw === undefined) cache.delete(key);
      else cache.set(key, raw);
    }
  };

  return {
    isSqlite: true,
    migrationReport,
    get length() { return cache.size; },
    key(index) { return [...cache.keys()][index] ?? null; },
    getItem(key) { return cache.has(key) ? cache.get(key) : null; },
    setItem(key, value) {
      const result = bridge.writeMany([[key, String(value)]]);
      if (!result?.ok) throw new Error(result?.error || 'sqlite-write-failed');
      applyToCache([[key, String(value)]]);
    },
    removeItem(key) {
      const result = bridge.writeMany([[key, null]]);
      if (!result?.ok) throw new Error(result?.error || 'sqlite-write-failed');
      applyToCache([[key, null]]);
    },
    clear() {
      const entries = [...cache.keys()].map((key) => [key, null]);
      if (!entries.length) return;
      const result = bridge.writeMany(entries);
      if (!result?.ok) throw new Error(result?.error || 'sqlite-write-failed');
      cache.clear();
    },
    /** Atomic multi-key write: one SQLite transaction in the main process. */
    transact(entries) {
      const normalized = entries.map(([key, raw]) => [key, raw === null || raw === undefined ? null : String(raw)]);
      const result = bridge.writeMany(normalized);
      if (!result?.ok) return false;
      applyToCache(normalized);
      return true;
    },
    /** Atomic whole-database replace for backup restore. */
    replaceAll(data) {
      const result = bridge.replaceAll(data);
      if (!result?.ok) throw new Error(result?.error || 'sqlite-restore-failed');
      const fresh = bridge.snapshot();
      if (!fresh?.ok) throw new Error(fresh?.error || 'sqlite-snapshot-failed');
      cache.clear();
      for (const [key, raw] of Object.entries(fresh.data || {})) cache.set(key, raw);
      return true;
    },
  };
}

export { unscopedStorageKey };
