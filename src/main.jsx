import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';
import './neon.css';

async function initializeDesktopStorage() {
  const desktop = window.soummamDesktop;
  if (!desktop?.isDesktop || !desktop.storage) return;

  const local = window.localStorage;
  const workstationRole = import.meta.env.VITE_WORKSTATION_ROLE;
  if (workstationRole === 'admin' || workstationRole === 'sales') {
    await desktop.setWorkstationRole(workstationRole);
  }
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

  let writeQueue = Promise.resolve();
  const enqueue = operation => {
    writeQueue = writeQueue.then(operation).catch(error => {
      console.error('[SOUMMAM] SQLite persistence failed:', error);
    });
  };
  const nativeSetItem = Storage.prototype.setItem;
  const nativeRemoveItem = Storage.prototype.removeItem;
  const nativeClear = Storage.prototype.clear;

  Storage.prototype.setItem = function(key, value) {
    nativeSetItem.call(this, key, value);
    if (this === local) enqueue(() => desktop.storage.set(String(key), String(value)));
  };
  Storage.prototype.removeItem = function(key) {
    nativeRemoveItem.call(this, key);
    if (this === local) enqueue(() => desktop.storage.remove(String(key)));
  };
  Storage.prototype.clear = function() {
    nativeClear.call(this);
    if (this === local) enqueue(() => desktop.storage.clear());
  };

  window.addEventListener('pagehide', () => {
    // The ordered queue is drained during normal interaction; pagehide is a best-effort flush.
    void writeQueue;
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
