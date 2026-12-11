import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { getScopedStorage } from './lib/data.js';
import { getPostConfig } from './lib/post.js';
import { registerSyncBridge } from './lib/sync-client.js';
import './styles.css';
import './theme.css';

// Trigger the one-time legacy-key migration into this program's namespace
// before first render, fix the window title, and expose the sync bridge the
// Electron main process calls when this program hosts the LAN server.
getScopedStorage();
document.title = getPostConfig().productName;
registerSyncBridge();

createRoot(document.getElementById('root')).render(
  <React.StrictMode><App /></React.StrictMode>
);
