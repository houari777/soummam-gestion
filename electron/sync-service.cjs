'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const os = require('node:os');

const PORT = 43821;
const MAX_BODY = 5 * 1024 * 1024;
const PAIRING_TTL_MS = 10 * 60 * 1000;

function normalizeIp(value) {
  return String(value || '').replace(/^::ffff:/i, '').split('%')[0];
}

function isPrivateIPv4(value) {
  const ip = normalizeIp(value);
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  return parts[0] === 10 ||
    (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
    (parts[0] === 192 && parts[1] === 168);
}

function findLanAddress() {
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal && isPrivateIPv4(entry.address)) return entry.address;
    }
  }
  return null;
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    request.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('Request body too large'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { reject(new Error('Invalid JSON request')); }
    });
    request.on('error', reject);
  });
}

function sendJson(response, status, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff'
  });
  response.end(body);
}

function createSyncService({ database, safeStorage, displayName, onProjectionApplied = () => {} }) {
  let server = null;
  let lanAddress = null;
  let pairingCode = null;
  let pairingExpiresAt = 0;
  let syncing = false;

  function encryptSecret(secret) {
    if (!safeStorage?.isEncryptionAvailable()) throw new Error('Windows secure storage is not available; pairing is disabled.');
    return safeStorage.encryptString(secret).toString('base64');
  }

  function decryptSecret(encoded) {
    if (!safeStorage?.isEncryptionAvailable()) throw new Error('Windows secure storage is not available; synchronization is disabled.');
    return safeStorage.decryptString(Buffer.from(encoded, 'base64'));
  }

  function baseUrl() {
    return lanAddress ? `http://${lanAddress}:${PORT}` : null;
  }

  async function handlePair(request, response) {
    if (!isPrivateIPv4(request.socket.remoteAddress)) return sendJson(response, 403, { error: 'Private LAN clients only' });
    const body = await readJson(request);
    const supplied = Buffer.from(String(body.code || ''));
    const expected = Buffer.from(String(pairingCode || ''));
    if (!pairingCode || Date.now() > pairingExpiresAt || supplied.length !== expected.length ||
        !crypto.timingSafeEqual(supplied, expected)) {
      return sendJson(response, 401, { error: 'Pairing code is invalid or expired' });
    }
    const peerId = String(body.peerId || '');
    const peerName = String(body.displayName || '');
    const remoteRole = String(body.role || '');
    const localRole = database.getStatus().workstationRole;
    const remoteUrl = String(body.baseUrl || '');
    let parsed;
    try { parsed = new URL(remoteUrl); } catch { return sendJson(response, 400, { error: 'Invalid peer address' }); }
    if (parsed.protocol !== 'http:' || !isPrivateIPv4(parsed.hostname) || parsed.hostname !== normalizeIp(request.socket.remoteAddress) || parsed.port !== String(PORT) || parsed.pathname !== '/') {
      return sendJson(response, 400, { error: 'Peer address must be a private LAN IPv4 address on the Soummam sync port' });
    }
    if (!['admin','sales'].includes(localRole) || !['admin','sales'].includes(remoteRole) || remoteRole === localRole) {
      return sendJson(response, 409, { error: 'Pairing requires one Administration workstation and one Sales workstation' });
    }
    if (!/^[a-f0-9-]{16,80}$/i.test(peerId) || peerId === database.sync.deviceId() || !peerName || peerName.length > 120) {
      return sendJson(response, 400, { error: 'Invalid peer identity' });
    }
    const token = crypto.randomBytes(32).toString('base64url');
    const secretHash = crypto.createHash('sha256').update(token).digest('hex');
    database.sync.savePeer({
      peerId, displayName: peerName, secretHash,
      secretCiphertext: encryptSecret(token), remoteUrl: remoteUrl.replace(/\/$/, '')
    });
    pairingCode = null;
    pairingExpiresAt = 0;
    return sendJson(response, 200, {
      peerId: database.sync.deviceId(),
      displayName,
      role: localRole,
      baseUrl: baseUrl(),
      token
    });
  }

  async function handleEvents(request, response) {
    const peerId = String(request.headers['x-soummam-peer-id'] || '');
    const token = String(request.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!database.sync.authenticatePeer(peerId, token)) return sendJson(response, 401, { error: 'Peer authentication failed' });
    if (!isPrivateIPv4(request.socket.remoteAddress)) return sendJson(response, 403, { error: 'Private LAN clients only' });
    const body = await readJson(request);
    if (!Array.isArray(body.events) || body.events.length > 100) return sendJson(response, 400, { error: 'Invalid event batch' });
    const acknowledged = [];
    const rejected = [];
    for (const event of body.events) {
      try {
        const applied = database.sync.applyIncomingEvent(event, peerId);
        if (!applied.duplicate) onProjectionApplied({ targetKey: applied.targetKey, value: applied.value });
        acknowledged.push(event.eventId);
      } catch (error) {
        rejected.push({ eventId: event?.eventId || null, reason: String(error.message || error).slice(0, 240) });
        break;
      }
    }
    database.sync.touchPeer(peerId);
    return sendJson(response, 200, { acknowledged, rejected });
  }

  async function handleRequest(request, response) {
    try {
      const url = new URL(request.url, 'http://localhost');
      if (request.method === 'POST' && url.pathname === '/api/pair') return await handlePair(request, response);
      if (request.method === 'POST' && url.pathname === '/api/events') return await handleEvents(request, response);
      return sendJson(response, 404, { error: 'Not found' });
    } catch (error) {
      if (!response.headersSent) sendJson(response, 400, { error: String(error.message || error).slice(0, 240) });
      else response.destroy();
    }
  }

  async function start() {
    if (server) return { listening: true, baseUrl: baseUrl() };
    lanAddress = findLanAddress();
    if (!lanAddress) return { listening: false, reason: 'No private IPv4 LAN address was found.' };
    server = http.createServer(handleRequest);
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(PORT, lanAddress, () => {
          server.removeListener('error', reject);
          resolve();
        });
      });
    } catch (error) {
      server = null;
      lanAddress = null;
      throw error;
    }
    server.unref();
    return { listening: true, baseUrl: baseUrl() };
  }

  function createPairingCode() {
    if (!server || !baseUrl()) throw new Error('LAN synchronization service is not listening.');
    pairingCode = crypto.randomBytes(24).toString('base64url');
    pairingExpiresAt = Date.now() + PAIRING_TTL_MS;
    return { code: pairingCode, expiresInSeconds: PAIRING_TTL_MS / 1000, baseUrl: baseUrl() };
  }

  async function pairWithPeer({ remoteUrl, code }) {
    if (!server || !baseUrl()) throw new Error('LAN synchronization service is not listening.');
    if (!safeStorage?.isEncryptionAvailable()) throw new Error('Windows secure storage is not available; pairing is disabled.');
    let parsed;
    try { parsed = new URL(String(remoteUrl || '').trim()); } catch { throw new Error('Enter a valid peer address, for example http://192.168.1.20:43821'); }
    if (parsed.protocol !== 'http:' || !isPrivateIPv4(parsed.hostname) || parsed.port !== String(PORT) || parsed.pathname !== '/') {
      throw new Error('Use the other computer private LAN IPv4 address and port 43821.');
    }
    const response = await fetch(parsed.toString().replace(/\/$/, '') + '/api/pair', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        code: String(code || '').trim(),
        peerId: database.sync.deviceId(),
        displayName,
        role: database.getStatus().workstationRole,
        baseUrl: baseUrl()
      }),
      signal: AbortSignal.timeout(10000)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Pairing failed.');
    if (typeof result.token !== 'string' || !result.peerId || result.peerId === database.sync.deviceId() || !['admin','sales'].includes(result.role) || result.role === database.getStatus().workstationRole) throw new Error('The other workstation must have the complementary Administration/Sales role.');
    const secretHash = crypto.createHash('sha256').update(result.token).digest('hex');
    database.sync.savePeer({
      peerId: result.peerId,
      displayName: result.displayName || 'SOUMMAM peer',
      secretHash,
      secretCiphertext: encryptSecret(result.token),
      remoteUrl: String(result.baseUrl || parsed.toString().replace(/\/$/, ''))
    });
    return { peerId: result.peerId, displayName: result.displayName || 'SOUMMAM peer' };
  }

  async function syncNow() {
    if (syncing) return { busy: true, sent: 0, acknowledged: 0 };
    syncing = true;
    let sent = 0;
    let acknowledged = 0;
    const errors = [];
    try {
      const peers = database.sync.peers().filter(peer => peer.status === 'paired');
      for (const peer of peers) {
        const credentials = database.sync.peerCredentials(peer.peer_id);
        if (!credentials?.secret_ciphertext || !credentials.remote_url) continue;
        const token = decryptSecret(credentials.secret_ciphertext);
        const events = database.sync.pending(100);
        if (!events.length) continue;
        sent += events.length;
        try {
          const response = await fetch(credentials.remote_url + '/api/events', {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'authorization': 'Bearer ' + token,
              'x-soummam-peer-id': database.sync.deviceId()
            },
            body: JSON.stringify({ events }),
            signal: AbortSignal.timeout(12000)
          });
          const result = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(result.error || 'Remote synchronization failed');
          if (!Array.isArray(result.acknowledged)) throw new Error('Invalid synchronization acknowledgement');
          database.sync.acknowledge(result.acknowledged);
          acknowledged += result.acknowledged.length;
          if (Array.isArray(result.rejected) && result.rejected.length) {
            for (const item of result.rejected) {
              if (item.eventId) database.sync.markNeedsReview(item.eventId, item.reason);
              errors.push(item.reason);
            }
          }
        } catch (error) {
          for (const event of events) database.sync.markAttempt(event.eventId, error.message || error);
          errors.push(peer.display_name + ': ' + String(error.message || error));
        }
      }
      return { busy: false, sent, acknowledged, errors };
    } finally {
      syncing = false;
    }
  }

  function status() {
    return {
      listening: Boolean(server?.listening),
      baseUrl: baseUrl(),
      port: PORT,
      peers: database.sync.peers(),
      pendingEvents: database.getStatus().pendingEvents,
      openConflicts: database.getStatus().openConflicts
    };
  }

  function close() {
    pairingCode = null;
    if (server) { server.close(); server.closeAllConnections?.(); }
    server = null;
  }

  return { start, createPairingCode, pairWithPeer, syncNow, status, close };
}

module.exports = { createSyncService, PORT, isPrivateIPv4, findLanAddress };
