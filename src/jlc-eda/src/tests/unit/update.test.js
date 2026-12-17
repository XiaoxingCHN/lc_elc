/**
 * 自更新检查的纯逻辑。
 *
 * 服务端返回的是一段**不可信** JSON：地址可能被配错，版本可能写成
 * "latest" 或带后缀。这里的原则是——信息不全就当作「没有更新」，
 * 绝不让一段坏数据弹出误导性的提示，更不把任意 URL 交给
 * sys_Window.open 去打开。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { compareVersions, evaluateUpdate } from '../../shared/update.js';

test('compareVersions orders numeric segments, not strings', () => {
  assert.ok(compareVersions('4.4.10', '4.4.9') > 0);
  assert.ok(compareVersions('4.10.0', '4.9.9') > 0);
  assert.equal(compareVersions('4.4.2', '4.4.2'), 0);
  assert.ok(compareVersions('4.4.1', '4.4.2') < 0);
  // 段数不同：缺的段按 0 处理，4.5 == 4.5.0
  assert.equal(compareVersions('4.5', '4.5.0'), 0);
  assert.ok(compareVersions('4.5.1', '4.5') > 0);
});

test('compareVersions ignores a pre-release suffix and compares the numbers only', () => {
  // 更新提示只关心"数字变大了没有"；带后缀的版本当成同一个数字，
  // 宁可少提示一次，也不要把 rc 版推给只用稳定版的用户。
  assert.equal(compareVersions('4.5.0', '4.5.0-beta.1'), 0);
  assert.equal(compareVersions('4.5.0-rc1', '4.5'), 0);
  assert.ok(compareVersions('4.5.1-rc1', '4.5.0') > 0);
});

test('evaluateUpdate reports an available update with a safe URL', () => {
  const result = evaluateUpdate('4.4.2', {
    version: '4.4.3',
    url: 'https://team.l-creation.club/lab/eda/plugin/lab-inventory-odoo_v4.4.3.eext',
    sha256: 'a'.repeat(64),
    notes: '修复若干问题',
  });
  assert.equal(result.available, true);
  assert.equal(result.version, '4.4.3');
  assert.equal(result.url, 'https://team.l-creation.club/lab/eda/plugin/lab-inventory-odoo_v4.4.3.eext');
  assert.equal(result.sha256, 'a'.repeat(64));
  assert.equal(result.notes, '修复若干问题');
});

test('evaluateUpdate stays quiet when versions match or the server is older', () => {
  assert.equal(evaluateUpdate('4.4.2', { version: '4.4.2' }).available, false);
  assert.equal(evaluateUpdate('4.4.2', { version: '4.4.1' }).available, false);
});

test('evaluateUpdate rejects a payload without a usable version', () => {
  for (const payload of [null, undefined, {}, { version: '' }, { version: 'latest' }, { version: 42 }]) {
    const result = evaluateUpdate('4.4.2', payload);
    assert.equal(result.available, false, JSON.stringify(payload));
    assert.equal(result.version, null);
  }
});

test('evaluateUpdate never hands back a non-http(s) or credential URL', () => {
  const hostile = [
    'javascript:alert(1)',
    'file:///C:/Windows/System32/calc.exe',
    'https://user:pass@example.com/x.eext',
    'not a url',
    '//example.com/x.eext',
  ];
  for (const url of hostile) {
    const result = evaluateUpdate('4.4.2', { version: '4.4.3', url });
    assert.equal(result.available, true, url + ' 仍应提示有新版本');
    assert.equal(result.url, null, url + ' 不能被当作下载地址打开');
  }
});

test('evaluateUpdate drops a malformed sha256 instead of showing it', () => {
  const result = evaluateUpdate('4.4.2', { version: '4.4.3', sha256: 'not-a-hash' });
  assert.equal(result.available, true);
  assert.equal(result.sha256, null);
});

test('evaluateUpdate caps notes so a hostile payload cannot flood the UI', () => {
  const result = evaluateUpdate('4.4.2', { version: '4.4.3', notes: 'x'.repeat(5000) });
  assert.ok(result.notes.length <= 300, 'notes 被截断');
});

test('evaluateUpdate accepts the server envelope shape', () => {
  const result = evaluateUpdate('4.4.2', {
    ok: true,
    data: { version: '4.5.0', url: 'https://example.com/a.eext' },
  });
  assert.equal(result.available, true);
  assert.equal(result.version, '4.5.0');
});

test('evaluateUpdate treats an empty server answer as no update', () => {
  assert.equal(evaluateUpdate('4.4.2', { ok: true, data: null }).available, false);
});
