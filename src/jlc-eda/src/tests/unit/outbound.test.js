import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OUTBOUND_DISABLED_MESSAGE,
  handleOutbound,
  isLegacyInventoryWrite,
  outboundDisabledError,
} from '../../shared/outbound.js';

test('V5 outbound guard always rejects with a Chinese read-only explanation', async () => {
  await assert.rejects(
    () => handleOutbound({}, { lines: [{ item_key: 'lcsc:C1', quantity: 1 }] }),
    (error) => {
      assert.equal(error.code, 'FORBIDDEN');
      assert.equal(error.fields && error.fields.capability, 'eda_read_only');
      assert.match(error.message, /网页端或 Flutter 客户端/);
      assert.equal(error.message, OUTBOUND_DISABLED_MESSAGE);
      return true;
    },
  );
});

test('outboundDisabledError carries the V5 capability marker', () => {
  const error = outboundDisabledError();
  assert.equal(error.code, 'FORBIDDEN');
  assert.equal(error.fields.capability, 'eda_read_only');
  assert.match(error.message, /不直接领用、出库或写库存/);
});

test('isLegacyInventoryWrite blocks inventory writes and pick mutations', () => {
  for (const method of [
    'inventory.issue',
    'inventory.receipt',
    'inventory.returnStock',
    'inventory.outbound',
    'picks.dispatch',
    'picks.cancel',
    'picks.reserve',
    'picks.confirm',
  ]) {
    assert.equal(isLegacyInventoryWrite(method), true, method + ' should be blocked');
  }
});

test('isLegacyInventoryWrite leaves read-only and requisition methods available', () => {
  for (const method of [
    'catalog.search',
    'catalog.detail',
    'catalog.equivalents',
    'inventory.bootstrap',
    'inventory.locations',
    'picks.list',
    'picks.detail',
    'projects.list',
    'projects.boards',
    'requisitions.submit',
    'pcb.ibom.sync',
    'update.check',
  ]) {
    assert.equal(isLegacyInventoryWrite(method), false, method + ' should stay available');
  }
});
