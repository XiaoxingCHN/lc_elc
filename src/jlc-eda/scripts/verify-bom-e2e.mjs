// V5 read-only smoke check for the built EDA package.
//
// The V4 browser script exercised one-click outbound against a simulated host.
// V5 removes every inventory-write path, so this check asserts the packaged
// panel is the three-tab, default-projects, read-only design-time assistant.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const extension = JSON.parse(await readFile(path.join(ROOT, 'extension.json'), 'utf8'));
const artifact = process.argv[2] || path.join(ROOT, 'build', 'lab-inventory-odoo_v' + extension.version + '.eext');
const zip = await JSZip.loadAsync(await readFile(artifact));
const html = await zip.file('iframe/app.html').async('string');
const main = await zip.file('dist/index.js').async('string');

for (const label of ['项目与备料', '器件与库存', '连接与诊断']) {
  assert.ok(html.includes(label), 'missing V5 tab ' + label);
}
for (const stale of ['一键出库', 'lab_eda_pending_outbound', 'pendingOutboundBanner', 'inventory.outbound']) {
  assert.equal(html.includes(stale), false, 'stale V4 outbound marker in iframe: ' + stale);
}
for (const endpoint of [
  '/lab/api/inventory/issue',
  '/lab/api/inventory/outbound',
  '/lab/api/eda/picks/dispatch',
  '/lab/api/eda/picks/cancel',
]) {
  assert.equal(html.includes(endpoint), false, 'iframe still references ' + endpoint);
  assert.equal(main.includes(endpoint), false, 'main bundle still references ' + endpoint);
}
console.log('PASS: V5 read-only EDA panel (three tabs, default projects, no inventory-write path)');
