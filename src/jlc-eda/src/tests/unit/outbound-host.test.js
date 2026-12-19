/**
 * V5 EDA boundary: there is no host-side inventory write path.
 *
 * Earlier 4.x builds delegated `inventory.outbound` to `handleOutbound`,
 * which could read stock and call `inventory.issue`. V5 removes the endpoint
 * and the API wrapper; the legacy handler now rejects before touching any
 * client method, so cached panels or old host calls cannot reach Odoo.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { handleOutbound, isLegacyInventoryWrite } from '../../shared/outbound.js';

function installFakeApi() {
  const calls = { detail: [], issue: [] };
  const api = {
    async detail(itemKey) {
      calls.detail.push(itemKey);
      return { item: { name: 'R' } };
    },
    async issue(input) {
      calls.issue.push(input);
      return { ok: true };
    },
  };
  return { api, calls };
}

test('legacy outbound rejects before reading stock or issuing bags', async () => {
  const { api, calls } = installFakeApi();
  await assert.rejects(
    () =>
      handleOutbound(api, {
        lines: [{ item_key: 'lcsc:C1', quantity: 6 }],
        dry_run: false,
        request_key: 'out-legacy-0001',
        borrower_id: 5,
        project: 'P',
        note: '',
      }),
    (error) => error.code === 'FORBIDDEN' && error.fields.capability === 'eda_read_only',
  );
  assert.equal(calls.detail.length, 0, 'must not read stock');
  assert.equal(calls.issue.length, 0, 'must not call inventory.issue');
});

test('frozen issue_lines also rejects before touching Odoo', async () => {
  const { api, calls } = installFakeApi();
  await assert.rejects(
    () =>
      handleOutbound(api, {
        issue_lines: [{ bag_id: 8, quantity: 2 }],
        dry_run: false,
        request_key: 'out-frozen-0001',
        borrower_id: 5,
        project: 'P',
      }),
    (error) => error.code === 'FORBIDDEN',
  );
  assert.equal(calls.detail.length, 0);
  assert.equal(calls.issue.length, 0);
});

test('dry-run previews are gone in V5 as well', async () => {
  const { api, calls } = installFakeApi();
  await assert.rejects(
    () =>
      handleOutbound(api, {
        lines: [{ item_key: 'lcsc:C1', quantity: 2 }],
        dry_run: true,
      }),
    (error) => error.code === 'FORBIDDEN',
  );
  assert.equal(calls.detail.length, 0);
  assert.equal(calls.issue.length, 0);
});

test('legacy inventory and pick mutation methods are classified as blocked', () => {
  assert.equal(isLegacyInventoryWrite('inventory.outbound'), true);
  assert.equal(isLegacyInventoryWrite('inventory.issue'), true);
  assert.equal(isLegacyInventoryWrite('picks.dispatch'), true);
  assert.equal(isLegacyInventoryWrite('picks.cancel'), true);
  assert.equal(isLegacyInventoryWrite('picks.list'), false);
  assert.equal(isLegacyInventoryWrite('picks.detail'), false);
  assert.equal(isLegacyInventoryWrite('requisitions.submit'), false);
});
