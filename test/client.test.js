import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clientAddress, isInternal } from '../src/client.js';

test('tells private addresses from public ones', () => {
  for (const address of ['10.16.2.178', '127.0.0.1', '172.20.0.1', '192.168.1.9', '::1', '::ffff:10.0.0.1', 'fd12::1']) {
    assert.equal(isInternal(address), true, address);
  }
  for (const address of ['203.0.113.7', '172.32.0.1', '2001:db8::1', 'unknown', '']) assert.equal(isInternal(address), false, address);
});

test('without TRUST_PROXY the forwarded header is ignored', () => {
  assert.equal(clientAddress('10.0.0.1', '203.0.113.7', undefined), '10.0.0.1');
  assert.equal(clientAddress('10.0.0.1', '203.0.113.7', '0'), '10.0.0.1');
});

test('a hop count takes that entry from the end', () => {
  assert.equal(clientAddress('10.0.0.1', '1.1.1.1, 203.0.113.7', '1'), '203.0.113.7');
  assert.equal(clientAddress('10.0.0.1', '1.1.1.1, 203.0.113.7, 10.0.0.2', '2'), '203.0.113.7');
});

test('"private" finds the visitor behind any number of internal proxies', () => {
  for (const chain of ['203.0.113.7', '203.0.113.7, 10.16.2.178', '203.0.113.7, 10.16.2.178, 10.16.3.208']) {
    assert.equal(clientAddress('10.16.0.1', chain, 'private'), '203.0.113.7', chain);
  }
});

test('"private" ignores addresses a visitor made up', () => {
  assert.equal(clientAddress('10.16.0.1', '1.2.3.4, 203.0.113.7, 10.16.2.178', 'private'), '203.0.113.7');
  // reached directly, not through a proxy
  assert.equal(clientAddress('198.51.100.4', '1.2.3.4', 'private'), '198.51.100.4');
  assert.equal(clientAddress('10.16.0.1', 'nonsense', 'private'), '10.16.0.1');
  assert.equal(clientAddress('10.16.0.1', undefined, 'private'), '10.16.0.1');
});
