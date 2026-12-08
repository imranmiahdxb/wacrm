import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isNetworkDown } from './net.js';

test('no internet is not WhatsApp refusing the link', () => {
  assert.equal(isNetworkDown('WebSocket Error (getaddrinfo ENOTFOUND web.whatsapp.com)'), true);
  assert.equal(isNetworkDown('connect ETIMEDOUT 157.240.1.1:443'), true);
  assert.equal(isNetworkDown('Connection Failure'), false);
  assert.equal(isNetworkDown('Stream Errored (conflict)'), false);
});
