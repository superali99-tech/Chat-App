'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const s = require('../src/serve.cjs');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'verda-web-'));
fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html>');
fs.mkdirSync(path.join(root, 'assets'));
fs.writeFileSync(path.join(root, 'assets', 'app.js'), 'x');
fs.writeFileSync(path.join(os.tmpdir(), 'secret.txt'), 'secret');

test('serves files of the web build', () => {
  assert.equal(s.resolveAppFile(root, '/assets/app.js'), path.join(root, 'assets', 'app.js'));
  assert.equal(s.resolveAppFile(root, '/'), path.join(root, 'index.html'));
});

test('client-side routes get index.html, missing assets 404', () => {
  assert.equal(s.resolveAppFile(root, '/chats/123'), path.join(root, 'index.html'));
  assert.equal(s.resolveAppFile(root, '/assets/missing.js'), null);
});

test('refuses path traversal', () => {
  assert.equal(s.resolveAppFile(root, '/../secret.txt'), null);
  assert.equal(s.resolveAppFile(root, '/%2e%2e/secret.txt'), null);
  assert.equal(s.resolveAppFile(root, '/assets/%2e%2e/%2e%2e/secret.txt'), null);
  assert.equal(s.resolveAppFile(root, '/a%00b'), null);
});

test('runtime configuration', () => {
  assert.equal(s.runtimeConfigScript({ apiUrl: 'https://chat.example.com/api/' }), 'window.__VERDA_CONFIG__ = {"apiUrl":"https://chat.example.com/api"};\n');
  assert.equal(s.runtimeConfigScript({}), 'window.__VERDA_CONFIG__ = {"apiUrl":""};\n');
  assert.deepEqual(s.mergeConfig({ apiUrl: 'a' }, { apiUrl: '' }, { apiUrl: undefined }), { apiUrl: 'a' });
  assert.deepEqual(s.mergeConfig({ apiUrl: 'a' }, { apiUrl: 'b' }), { apiUrl: 'b' });
});

test('deep links map to app paths', () => {
  assert.equal(s.appPathFromUrl('verda://join/AbC123'), '/join/AbC123');
  assert.equal(s.appPathFromUrl('verda://call/xyz/'), '/call/xyz');
  assert.equal(s.appPathFromUrl('https://chat.example.com/c/news?x=1'), '/c/news?x=1');
  assert.equal(s.appPathFromUrl('verda://evil/../../etc'), null);
  assert.equal(s.appPathFromUrl('javascript:alert(1)'), null);
  assert.equal(s.appPathFromUrl('not a url'), null);
});

test('origin checks', () => {
  assert.equal(s.isAppUrl('app://verda/chats'), true);
  assert.equal(s.isAppUrl('app://other/x'), false);
  assert.equal(s.isAppUrl('https://evil.example'), false);
  assert.equal(s.isAppUrl('http://localhost:5173/x', 'http://localhost:5173'), true);
  assert.equal(s.isExternalUrl('https://example.com'), true);
  assert.equal(s.isExternalUrl('file:///etc/passwd'), false);
  assert.equal(s.isExternalUrl('javascript:alert(1)'), false);
});

test('content security policy: no foreign scripts, the configured API server is reachable', () => {
  const none = s.contentSecurityPolicy({});
  assert.match(none, /script-src 'self';/);
  assert.match(none, /object-src 'none'/);
  assert.doesNotMatch(none, /unsafe-eval/);
  const dev = s.contentSecurityPolicy({ apiUrl: 'http://192.168.1.20:4000' });
  assert.match(dev, /connect-src [^;]*http:\/\/192\.168\.1\.20:4000 ws:\/\/192\.168\.1\.20:4000/);
  assert.match(dev, /img-src [^;]*http:\/\/192\.168\.1\.20:4000/);
  const prod = s.contentSecurityPolicy({ apiUrl: 'https://chat.example.com/api' });
  assert.match(prod, /connect-src [^;]*https:\/\/chat\.example\.com wss:\/\/chat\.example\.com/);
  // only http(s) addresses end up in the policy
  assert.doesNotMatch(s.contentSecurityPolicy({ apiUrl: "javascript:alert('x')" }), /javascript/);
});
