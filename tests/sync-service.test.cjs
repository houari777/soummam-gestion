'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isPrivateIPv4 } = require('../electron/sync-service.cjs');

test('LAN transport accepts only RFC1918 IPv4 addresses', () => {
  for (const address of ['10.0.0.8', '172.16.0.1', '172.31.255.254', '192.168.1.20', '::ffff:192.168.1.20']) {
    assert.equal(isPrivateIPv4(address), true, address);
  }
  for (const address of ['127.0.0.1', '169.254.1.2', '172.15.0.1', '172.32.0.1', '192.0.2.10', '8.8.8.8', '::1', 'example.com']) {
    assert.equal(isPrivateIPv4(address), false, address);
  }
});
