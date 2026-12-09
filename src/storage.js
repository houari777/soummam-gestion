// Shared localStorage helpers.
// - readKey never silently replaces corrupted data: it keeps a copy under
//   "<key>::corrupt-backup" and flags the key so writes are refused.
// - writeKeys saves several keys together, or rolls them all back on failure.
// - localDay / roundQty avoid UTC date shifts and floating-point drift.

const corrupted = new Set();

export function localDay(date = new Date()) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

export function roundQty(value) {
  return Math.round(Number(value) * 1000) / 1000;
}

export function readKey(key, fallback) {
  let raw;
  try {
    raw = localStorage.getItem(key);
  } catch {
    return fallback;
  }
  if (raw === null) return fallback;
  try {
    const value = JSON.parse(raw);
    return value ?? fallback;
  } catch {
    corrupted.add(key);
    try {
      const backupKey = key + '::corrupt-backup';
      if (localStorage.getItem(backupKey) === null) localStorage.setItem(backupKey, raw);
    } catch {
      // Backup is best-effort; the key stays flagged either way.
    }
    return fallback;
  }
}

export function isCorrupted(key) {
  return corrupted.has(key);
}

// entries: [[key, value], ...]. Returns true on success, false otherwise.
// On failure every key is restored to its previous raw value.
export function writeKeys(entries) {
  if (entries.some(([key]) => corrupted.has(key))) return false;
  const previous = entries.map(([key]) => [key, localStorage.getItem(key)]);
  try {
    for (const [key, value] of entries) localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    console.error('Soummam storage write failed:', error);
    for (const [key, value] of previous) {
      try {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
      } catch {
        // Nothing more can be done if rollback itself fails.
      }
    }
    return false;
  }
}
