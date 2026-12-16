// LAN sync HTTP server/client for the split Soummam programs.
//
// Runs only in the Electron main process. The purchasing program hosts the
// server (default), the sales program connects as client. Every endpoint
// requires the owner-set pairing code; the server stores only a scrypt hash
// of it and compares in constant time after derivation. The server binds
// to loopback plus private LAN interfaces only (never a public address),
// caps payload size, and rate-limits failed pairing attempts. Traffic is
// plain HTTP on the local network: the pairing code and business data are
// visible to someone already on that LAN, which the docs state plainly and
// why the network must be trusted and the port never forwarded.
import http from 'node:http';
import os from 'node:os';
import crypto from 'node:crypto';

export const DEFAULT_SYNC_PORT = 47831;
export const MAX_SYNC_BODY_BYTES = 5 * 1024 * 1024;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export function hashPairingCode(code) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(code), salt, 32, SCRYPT_PARAMS);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyPairingCode(code, stored) {
  if (!code || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  try {
    const salt = Buffer.from(parts[1], 'base64');
    const expected = Buffer.from(parts[2], 'base64');
    if (salt.length !== 16 || expected.length !== 32) return false;
    const actual = crypto.scryptSync(String(code), salt, 32, SCRYPT_PARAMS);
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function isPrivateIpv4(address) {
  if (typeof address !== 'string') return false;
  const parts = address.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = parts;
  return a === 10
    || a === 127
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 169 && b === 254);
}

export function lanAddresses(interfaces = os.networkInterfaces()) {
  const addresses = ['127.0.0.1'];
  for (const entries of Object.values(interfaces || {})) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal && isPrivateIpv4(entry.address)
        && !addresses.includes(entry.address)) {
        addresses.push(entry.address);
      }
    }
  }
  return addresses;
}

function sendJson(response, status, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  });
  response.end(body);
}

function readBody(request, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error('payload-too-large'), { status: 413 }));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

/**
 * handlers: { health(), push(events, peerPost), pull(cursor, peerPost) }
 * getPairingHash() returns the stored scrypt hash or null when unpaired.
 */
export function createSyncServer({ getPairingHash, handlers, maxBodyBytes = MAX_SYNC_BODY_BYTES }) {
  const failures = new Map(); // ip -> { count, until }
  const server = http.createServer(async (request, response) => {
    const remote = request.socket.remoteAddress || '';
    try {
      const url = new URL(request.url || '/', 'http://lan.local');
      const peerPost = request.headers['x-soummam-post'];
      const code = request.headers['x-soummam-pairing'];
      const stored = getPairingHash();
      if (!stored) return sendJson(response, 503, { ok: false, error: 'not-paired' });
      const failure = failures.get(remote);
      if (failure && failure.until > Date.now()) {
        return sendJson(response, 429, { ok: false, error: 'too-many-attempts' });
      }
      if (!['purchasing', 'sales'].includes(peerPost) || !verifyPairingCode(code, stored)) {
        const count = (failure?.count || 0) + 1;
        failures.set(remote, {
          count,
          until: count >= 5 ? Date.now() + Math.min(300000, 5000 * 2 ** (count - 5)) : 0,
        });
        return sendJson(response, 401, { ok: false, error: 'unauthorized' });
      }
      failures.delete(remote);

      if (request.method === 'GET' && url.pathname === '/sync/health') {
        return sendJson(response, 200, { ok: true, ...(await handlers.health(peerPost)) });
      }
      if (request.method === 'POST' && url.pathname === '/sync/push') {
        const raw = await readBody(request, maxBodyBytes);
        let parsed;
        try { parsed = JSON.parse(raw); } catch { return sendJson(response, 400, { ok: false, error: 'invalid-json' }); }
        if (!Array.isArray(parsed?.events) || parsed.events.length > 1000) {
          return sendJson(response, 400, { ok: false, error: 'invalid-events' });
        }
        const result = await handlers.push(parsed.events, peerPost);
        return sendJson(response, 200, { ok: true, ...result });
      }
      if (request.method === 'GET' && url.pathname === '/sync/pull') {
        const cursor = Number(url.searchParams.get('since') || 0);
        if (!Number.isInteger(cursor) || cursor < 0) {
          return sendJson(response, 400, { ok: false, error: 'invalid-cursor' });
        }
        const result = await handlers.pull(cursor, peerPost);
        return sendJson(response, 200, { ok: true, ...result });
      }
      return sendJson(response, 404, { ok: false, error: 'not-found' });
    } catch (error) {
      const status = error?.status || 500;
      return sendJson(response, status, { ok: false, error: error?.message || 'server-error' });
    }
  });
  server.headersTimeout = 10000;
  server.requestTimeout = 30000;
  return server;
}

/** Listen on loopback + private LAN interfaces only. */
export async function listenOnLan(server, port = DEFAULT_SYNC_PORT, addresses = lanAddresses()) {
  const bound = [];
  const servers = [server];
  // One http.Server binds one address; clone listeners for extra interfaces
  // by creating sibling servers sharing the request handler.
  const handler = server.listeners('request')[0];
  for (let i = 1; i < addresses.length; i += 1) {
    const sibling = http.createServer(handler);
    sibling.headersTimeout = server.headersTimeout;
    sibling.requestTimeout = server.requestTimeout;
    servers.push(sibling);
  }
  try {
    for (let i = 0; i < addresses.length; i += 1) {
      await new Promise((resolve, reject) => {
        servers[i].once('error', reject);
        servers[i].listen(port, addresses[i], () => {
          servers[i].removeListener('error', reject);
          bound.push(addresses[i]);
          resolve();
        });
      });
    }
  } catch (error) {
    for (const item of servers) item.close();
    throw error;
  }
  return {
    addresses: bound,
    port,
    close: () => Promise.all(servers.map((item) => new Promise((resolve) => item.close(() => resolve())))),
  };
}

/** Client request from the sales program's main process. */
export function syncRequest({ host, port = DEFAULT_SYNC_PORT, path, method = 'GET', pairingCode, post, body, timeoutMs = 15000 }) {
  return new Promise((resolve, reject) => {
    if (!isPrivateIpv4(host) && host !== 'localhost') {
      reject(Object.assign(new Error('host-not-private'), { code: 'host-not-private' }));
      return;
    }
    const payload = body === undefined ? null : JSON.stringify(body);
    if (payload && Buffer.byteLength(payload) > MAX_SYNC_BODY_BYTES) {
      reject(Object.assign(new Error('payload-too-large'), { code: 'payload-too-large' }));
      return;
    }
    const request = http.request({
      host, port, path, method, timeout: timeoutMs,
      headers: {
        'x-soummam-pairing': String(pairingCode || ''),
        'x-soummam-post': post,
        ...(payload ? {
          'content-type': 'application/json; charset=utf-8',
          'content-length': Buffer.byteLength(payload),
        } : {}),
      },
    }, (response) => {
      const chunks = [];
      let size = 0;
      response.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_SYNC_BODY_BYTES) request.destroy(new Error('payload-too-large'));
        else chunks.push(chunk);
      });
      response.on('end', () => {
        let parsed = null;
        try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* below */ }
        if (response.statusCode >= 200 && response.statusCode < 300 && parsed?.ok) {
          resolve(parsed);
        } else {
          reject(Object.assign(
            new Error(parsed?.error || `http-${response.statusCode}`),
            { code: parsed?.error || `http-${response.statusCode}`, status: response.statusCode },
          ));
        }
      });
    });
    request.on('timeout', () => request.destroy(Object.assign(new Error('timeout'), { code: 'timeout' })));
    request.on('error', reject);
    if (payload) request.write(payload);
    request.end();
  });
}
