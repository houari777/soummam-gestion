import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';
import './neon.css';
import './light-workstation.css';
import './dairy-theme.css';
import './soummam-brand-refresh.css';

async function initializeDesktopStorage() {
  const desktop = window.soummamDesktop;
  if (!desktop?.isDesktop || !desktop.storage) return;

  const local = window.localStorage;
  const legacy = {};
  for (let i = 0; i < local.length; i += 1) {
    const key = local.key(i);
    if (key !== null) legacy[key] = local.getItem(key) ?? '';
  }

  let rows = await desktop.storage.all();
  if (rows.length === 0 && Object.keys(legacy).length > 0) {
    await desktop.storage.seedIfEmpty(legacy);
    rows = await desktop.storage.all();
  }

  const persisted = new Map(rows.map(row => [row.storage_key, row.storage_value]));
  for (const key of Object.keys(legacy)) local.removeItem(key);
  for (const [key, value] of persisted) local.setItem(key, value);

  const nativeGetItem = Storage.prototype.getItem;
  const nativeSetItem = Storage.prototype.setItem;
  const nativeRemoveItem = Storage.prototype.removeItem;
  const nativeClear = Storage.prototype.clear;

  Storage.prototype.setItem = function(key, value) {
    if (this !== local) return nativeSetItem.call(this, key, value);
    const normalizedKey = String(key);
    const normalizedValue = String(value);
    const previous = nativeGetItem.call(this, normalizedKey);
    nativeSetItem.call(this, normalizedKey, normalizedValue);
    try {
      desktop.storage.set(normalizedKey, normalizedValue);
    } catch (error) {
      if (previous === null) nativeRemoveItem.call(this, normalizedKey);
      else nativeSetItem.call(this, normalizedKey, previous);
      throw error;
    }
  };
  Storage.prototype.removeItem = function(key) {
    if (this !== local) return nativeRemoveItem.call(this, key);
    const normalizedKey = String(key);
    const previous = nativeGetItem.call(this, normalizedKey);
    nativeRemoveItem.call(this, normalizedKey);
    try {
      desktop.storage.remove(normalizedKey);
    } catch (error) {
      if (previous !== null) nativeSetItem.call(this, normalizedKey, previous);
      throw error;
    }
  };
  Storage.prototype.clear = function() {
    if (this !== local) return nativeClear.call(this);
    const previous = {};
    for (let i = 0; i < this.length; i += 1) {
      const key = this.key(i);
      if (key !== null) previous[key] = nativeGetItem.call(this, key);
    }
    nativeClear.call(this);
    try {
      desktop.storage.clear();
    } catch (error) {
      for (const [key, value] of Object.entries(previous)) nativeSetItem.call(this, key, value);
      throw error;
    }
  };

  desktop.sync?.onProjectionUpdated?.(({ targetKey, value }) => {
    if (typeof targetKey !== 'string' || !targetKey.startsWith('soummam-')) return;
    if (value === null) local.removeItem(targetKey);
    else if (typeof value === 'string') local.setItem(targetKey, value);
  });
}

const root = document.getElementById('root');
initializeDesktopStorage()
  .then(() => {
    createRoot(root).render(<React.StrictMode><App /></React.StrictMode>);
  })
  .catch(error => {
    console.error('[SOUMMAM] Could not initialize SQLite storage:', error);
    root.textContent = 'تعذر فتح قاعدة البيانات المحلية. لم يتم تشغيل البرنامج حتى لا تضيع العمليات. راجع الدعم التقني.';
    root.setAttribute('role', 'alert');
  });
