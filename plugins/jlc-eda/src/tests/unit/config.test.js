import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SERVER_URL,
  normalizeBaseUrl,
  normalizeToken,
} from '../../main/config.js';

test('default server is the production domain', () => {
  assert.equal(DEFAULT_SERVER_URL, 'https://team.l-creation.club');
  assert.equal(normalizeBaseUrl(DEFAULT_SERVER_URL), DEFAULT_SERVER_URL);
});

test('base URL accepts http and https, strips trailing slashes', () => {
  assert.equal(normalizeBaseUrl('http://192.168.31.105:8069'), 'http://192.168.31.105:8069');
  assert.equal(normalizeBaseUrl('https://team.l-creation.club/'), 'https://team.l-creation.club');
  assert.equal(normalizeBaseUrl('  https://lab.example.test  '), 'https://lab.example.test');
});

test('base URL works when the host sandbox shadows the global URL constructor', () => {
  // EDA Pro 的扩展入口在 with (sandbox) 里执行，沙箱对象把 URL / URLSearchParams
  // 显式置为 undefined（pro-api fc() 的 n 字面量）。这里复现同一条件：
  // 旧实现 new URL(text) 会抛 TypeError，被误报成「地址无效」。
  const original = globalThis.URL;
  try {
    globalThis.URL = undefined;
    assert.equal(normalizeBaseUrl('http://192.168.31.105:8069'), 'http://192.168.31.105:8069');
    assert.equal(normalizeBaseUrl('https://team.l-creation.club/'), 'https://team.l-creation.club');
  } finally {
    globalThis.URL = original;
  }
});

test('base URL normalizes host case, default ports and keeps path', () => {
  assert.equal(normalizeBaseUrl('HTTP://TEAM.L-CREATION.CLUB'), 'http://team.l-creation.club');
  assert.equal(normalizeBaseUrl('http://lab.example.test:80'), 'http://lab.example.test');
  assert.equal(normalizeBaseUrl('https://lab.example.test:443/'), 'https://lab.example.test');
  assert.equal(normalizeBaseUrl('http://lab.example.test:8069/odoo/'), 'http://lab.example.test:8069/odoo');
  assert.equal(normalizeBaseUrl('http://[::1]:8069'), 'http://[::1]:8069');
  // 路径里的 @ 是合法字符，只有 authority 里的 @ 才算凭据。
  assert.equal(normalizeBaseUrl('https://lab.example.test/a@b'), 'https://lab.example.test/a@b');
});

test('base URL rejects empty, non-http, credentials, query and fragment', () => {
  for (const bad of [
    '',
    'ftp://lab.example.test',
    'http://user:pass@lab.example.test',
    'https://lab.example.test/?x=1',
    'https://lab.example.test/#frag',
    'not a url',
  ]) {
    assert.throws(() => normalizeBaseUrl(bad), (error) => error.code === 'CONFIG', bad);
  }
});

test('token must look like an EDA key', () => {
  const good = 'eda_' + 'A'.repeat(43);
  assert.equal(normalizeToken(good), good);
  assert.equal(normalizeToken('  ' + good + '  '), good);
});

test('token rejects empty, wrong prefix and too-short values', () => {
  for (const bad of ['', '   ', 'abc', 'eda_short', 'bearer eda_xxxxxxxxxxxxxxxxxxxxxxxxx', null]) {
    assert.throws(() => normalizeToken(bad), (error) => error.code === 'CONFIG', String(bad));
  }
});

test('token rejects characters that would break a header', () => {
  const base = 'eda_' + 'A'.repeat(43);
  // 内部换行/空格不是合法 base64url，必须拒绝（尾部空白会被 trim，属正常）。
  assert.throws(() => normalizeToken(base.replace('A', '\n')), (e) => e.code === 'CONFIG');
  assert.throws(() => normalizeToken(base.slice(0, 10) + ' ' + base.slice(10)),
    (e) => e.code === 'CONFIG');
  assert.throws(() => normalizeToken(base + ' extra'), (e) => e.code === 'CONFIG');
});
