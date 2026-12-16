// Split-application identity (feature/split-lan-sync).
//
// One codebase builds two separate Windows programs:
//   purchasing -> "SOUMMAM GESTION — ADMINISTRATION & STOCK"
//   sales      -> "SOUMMAM GESTION — SALES & DISTRIBUTION"
// Each build has its own appId/product name (electron-builder, see
// scripts/dist-post.mjs), its own Electron userData directory, and its own
// SQLite database file (electron/sqlite-store.js). The scoped localStorage
// namespace helpers below remain only for the one-time legacy import and
// browser development; packaged programs store business data in SQLite.

export const POSTS = {
  purchasing: {
    id: 'purchasing',
    workspace: 'achats',
    role: 'purchases',
    appId: 'dz.houari.soummam.achats-stock',
    productName: 'SOUMMAM GESTION — ADMINISTRATION & STOCK',
    artifactName: 'Soummam-Administration-Setup.${ext}',
    icon: 'build/icons/admin.ico',
    iconPng: 'build/icons/admin.png',
    userDataDir: 'Soummam Achats & Stock',
    storagePrefix: 'soummam-purchasing-',
    syncRole: 'server',
    label: { fr: 'Administration & Stock', ar: 'الإدارة والمخزون' },
  },
  sales: {
    id: 'sales',
    workspace: 'ventes',
    role: 'sales',
    appId: 'dz.houari.soummam.ventes-distribution',
    productName: 'SOUMMAM GESTION — SALES & DISTRIBUTION',
    artifactName: 'Soummam-Ventes-Setup.${ext}',
    icon: 'build/icons/sales.ico',
    iconPng: 'build/icons/sales.png',
    userDataDir: 'Soummam Ventes & Distribution',
    storagePrefix: 'soummam-sales-',
    syncRole: 'client',
    label: { fr: 'Sales & Distribution', ar: 'المبيعات والتوزيع' },
  },
};

export function resolvePost(value) {
  return value === 'sales' ? 'sales' : 'purchasing';
}

function buildTimePost() {
  try {
    return import.meta.env?.VITE_SOUMMAM_POST;
  } catch {
    return undefined;
  }
}

let currentPost = resolvePost(buildTimePost());

export function getCurrentPost() {
  return currentPost;
}

export function getPostConfig(post = currentPost) {
  return POSTS[resolvePost(post)];
}

/** Test/dev hook; production builds fix the post at build time. */
export function setCurrentPost(post) {
  currentPost = resolvePost(post);
  return currentPost;
}

export function otherPost(post = currentPost) {
  return resolvePost(post) === 'purchasing' ? 'sales' : 'purchasing';
}

/** Logical key -> physical key inside this post's database namespace. */
export function scopedStorageKey(key, post = currentPost) {
  const logical = String(key);
  const prefix = getPostConfig(post).storagePrefix;
  if (logical.startsWith(prefix)) return logical;
  if (logical.startsWith('soummam-')) return prefix + logical.slice('soummam-'.length);
  return logical;
}

/** Physical key -> logical key, or null when it belongs to another post. */
export function unscopedStorageKey(key, post = currentPost) {
  const physical = String(key);
  const prefix = getPostConfig(post).storagePrefix;
  if (physical.startsWith(prefix)) return `soummam-${physical.slice(prefix.length)}`;
  return null;
}

/**
 * Storage facade exposing logical keys while physically reading/writing only
 * this post's namespace. Enumeration (length/key) lists this post's entries
 * under their logical names, so backup snapshots stay in the documented
 * logical format and never include the other program's data.
 */
export function createScopedStorage(storage, post = currentPost) {
  if (!storage) return storage;
  const resolved = resolvePost(post);
  const physicalKeys = () => {
    const keys = [];
    if (typeof storage.length === 'number' && typeof storage.key === 'function') {
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (key !== null && key !== undefined && unscopedStorageKey(key, resolved)) keys.push(key);
      }
    } else if (storage.map instanceof Map) {
      for (const key of storage.map.keys()) {
        if (unscopedStorageKey(key, resolved)) keys.push(key);
      }
    }
    return keys;
  };
  return {
    get length() { return physicalKeys().length; },
    key(index) {
      const physical = physicalKeys()[index];
      return physical ? unscopedStorageKey(physical, resolved) : null;
    },
    getItem(key) { return storage.getItem(scopedStorageKey(key, resolved)); },
    setItem(key, value) { storage.setItem(scopedStorageKey(key, resolved), value); },
    removeItem(key) { storage.removeItem(scopedStorageKey(key, resolved)); },
    clear() {
      for (const physical of physicalKeys()) storage.removeItem(physical);
    },
  };
}

export const MIGRATION_MARKER_KEY = 'soummam-split-migration-v1';

/**
 * One-time, non-destructive migration from the unified application's keys
 * (`soummam-*`) into this post's namespace. Existing scoped values always
 * win; legacy keys are copied, never moved or deleted, so rolling back to
 * the unified build loses nothing. Returns what was copied.
 */
export function migrateLegacyStorage(storage, post = currentPost) {
  const resolved = resolvePost(post);
  const scoped = createScopedStorage(storage, resolved);
  if (!storage || scoped.getItem(MIGRATION_MARKER_KEY)) {
    return { migrated: [], alreadyMigrated: true };
  }
  const migrated = [];
  const legacyKeys = [];
  if (typeof storage.length === 'number' && typeof storage.key === 'function') {
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key) legacyKeys.push(key);
    }
  } else if (storage.map instanceof Map) {
    legacyKeys.push(...storage.map.keys());
  }
  for (const key of legacyKeys) {
    // Skip keys already belonging to either split namespace.
    if (!key.startsWith('soummam-')) continue;
    if (unscopedStorageKey(key, 'purchasing') || unscopedStorageKey(key, 'sales')) continue;
    const physical = scopedStorageKey(key, resolved);
    if (storage.getItem(physical) !== null && storage.getItem(physical) !== undefined) continue;
    const value = storage.getItem(key);
    if (value === null || value === undefined) continue;
    storage.setItem(physical, value);
    migrated.push(key);
  }
  scoped.setItem(MIGRATION_MARKER_KEY, JSON.stringify({
    post: resolved,
    at: new Date().toISOString(),
    migratedKeys: migrated,
  }));
  return { migrated, alreadyMigrated: false };
}

/** Roles allowed to sign in to a given program (owner/viewer everywhere). */
export function roleAllowedInPost(role, post = currentPost) {
  if (role === 'owner' || role === 'viewer') return true;
  return role === getPostConfig(post).role;
}
