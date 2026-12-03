/**
 * 主进程侧的更新检查：调服务端公开端点、解析、失败不抛。
 *
 * 这个端点必须**不带密钥**：密钥失效或被吊销时，用户仍然应该看到
 * "有新版本"的提示，否则就只能靠人通知。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createUpdateChecker } from '../../main/update.js';

function fakeTransport(handler) {
  const calls = [];
  return {
    calls,
    async request(input) {
      calls.push(input);
      return handler(input);
    },
  };
}

const okBody = {
  ok: true,
  data: { version: '4.5.0', url: 'https://team.l-creation.club/x.eext' },
};

test('check sends an unauthenticated GET to /lab/api/eda/plugin/latest', async () => {
  const transport = fakeTransport(async () => ({
    ok: true, status: 200, text: JSON.stringify(okBody),
  }));
  const logger = { debug() {}, info() {}, warn() {}, error() {} };
  const checker = createUpdateChecker({ transport, logger, version: '4.4.2' });

  const result = await checker.check('https://team.l-creation.club/');

  assert.equal(transport.calls.length, 1);
  assert.equal(transport.calls[0].url, 'https://team.l-creation.club/lab/api/eda/plugin/latest');
  assert.equal(transport.calls[0].method, 'GET');
  const headerNames = Object.keys(transport.calls[0].headers || {}).map((name) => name.toLowerCase());
  assert.equal(headerNames.includes('authorization'), false, '公开端点不应携带密钥');
  assert.equal(result.available, true);
  assert.equal(result.version, '4.5.0');
});

test('check degrades to "no update" on a network failure instead of throwing', async () => {
  const transport = fakeTransport(async () => {
    throw new Error('network down');
  });
  const seen = [];
  const logger = { debug(event) { seen.push(event); }, info() {}, warn() {}, error() {} };
  const checker = createUpdateChecker({ transport, logger, version: '4.4.2' });

  const result = await checker.check('https://team.l-creation.club');
  assert.equal(result.available, false);
  assert.ok(seen.length >= 1, '失败应记录一条 debug 日志');
});

test('check treats a non-200 and invalid JSON as no update', async () => {
  const cases = [
    async () => ({ ok: false, status: 404, text: 'not found' }),
    async () => ({ ok: true, status: 200, text: '<html>oops</html>' }),
    async () => ({ ok: true, status: 200, text: '' }),
  ];
  for (const handler of cases) {
    const checker = createUpdateChecker({
      transport: fakeTransport(handler),
      logger: { debug() {}, info() {}, warn() {}, error() {} },
      version: '4.4.2',
    });
    const result = await checker.check('https://team.l-creation.club');
    assert.equal(result.available, false);
  }
});

test('check passes the server payload through evaluateUpdate', async () => {
  const transport = fakeTransport(async () => ({
    ok: true,
    status: 200,
    text: JSON.stringify({ ok: true, data: { version: '4.4.2', url: 'https://x/y.eext' } }),
  }));
  const checker = createUpdateChecker({
    transport,
    logger: { debug() {}, info() {}, warn() {}, error() {} },
    version: '4.4.2',
  });
  const result = await checker.check('https://team.l-creation.club');
  assert.equal(result.available, false, '同版本不应提示');
});
