import test from 'node:test';
import assert from 'node:assert/strict';
import { groupBom, groupUnmappedByValue } from '../../shared/bom.js';
import {
  applyPcbReadFailure,
  defaultPcbUuid,
  pcbBomComponents,
  pcbOptionLabel,
  pcbRowQuantity,
  preparePcbBom,
  sortPcbs,
} from '../../shared/pcb.js';

/* ------------------------------------------------------------------------- */
/* PCB BOM rows -> existing component/line shape                              */
/* ------------------------------------------------------------------------- */

test('pcbBomComponents keeps quantity, designators, C code, name, footprint and MPN', () => {
  const components = pcbBomComponents([
    {
      designators: ['R1', 'R2'],
      quantity: 2,
      name: '10k',
      footprint: '0402',
      catalog_code: 'C12345',
      mpn: 'MPN-1',
    },
    {
      designators: 'C1 C2 C3',
      quantity: '3',
      name: '100nF',
      footprint: '0603',
      catalog_code: 'C2',
      mpn: '',
    },
  ]);

  assert.equal(components.length, 2);
  assert.deepEqual(components[0], {
    designator: 'R1,R2',
    code: 'C12345',
    name: '10k',
    value: '10k',
    footprint: '0402',
    mpn: 'MPN-1',
    addIntoBom: true,
    quantity: 2,
  });
  assert.equal(components[1].designator, 'C1,C2,C3');
  assert.equal(components[1].quantity, 3);
  assert.equal(components[1].code, 'C2');
});

test('PCB BOM rows feed groupBom with summed demand and stable designators', () => {
  const { lines, unmapped } = groupBom(pcbBomComponents([
    { designators: ['R1', 'R2'], quantity: 2, name: '10k', footprint: '0402', catalog_code: 'C1', mpn: '' },
    { designators: ['R3'], quantity: 1, name: '10k', footprint: '0402', catalog_code: 'C1', mpn: '' },
  ]));

  assert.equal(unmapped.length, 0);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].code, 'C1');
  assert.equal(lines[0].quantity, 3);
  assert.deepEqual(lines[0].designators, ['R1', 'R2', 'R3']);
  assert.equal(lines[0].searchValue, '10k');
  assert.equal(lines[0].footprint, '0402');
});

test('PCB BOM rows without a C code are unmapped but keep their demand', () => {
  const rows = [
    { designators: ['U1', 'U2'], quantity: 2, name: 'MCU', footprint: 'QFP-48', catalog_code: '', mpn: 'STM32' },
  ];
  const grouped = groupBom(pcbBomComponents(rows));
  assert.equal(grouped.lines.length, 0);
  assert.equal(grouped.unmapped.length, 1);
  assert.equal(grouped.unmapped[0].quantity, 2);

  const valueGroups = groupUnmappedByValue(grouped.unmapped);
  assert.equal(valueGroups.length, 1);
  assert.equal(valueGroups[0].quantity, 2);
  assert.deepEqual(valueGroups[0].designators, ['U1', 'U2']);
});

test('empty PCB BOM rows are dropped instead of creating phantom parts', () => {
  const components = pcbBomComponents([
    { designators: [], quantity: 0, name: '', footprint: '', catalog_code: '', mpn: '' },
    null,
    { designators: ['  '], quantity: 0, name: ' ', footprint: '', catalog_code: '', mpn: '' },
    { designators: ['R1'], quantity: 0, name: '10k', footprint: '', catalog_code: 'C1', mpn: '' },
  ]);
  assert.equal(components.length, 1);
  assert.equal(components[0].code, 'C1');
  // Quantity missing/zero: the designator count is the safe fallback.
  assert.equal(components[0].quantity, 1);
});

test('pcbRowQuantity prefers the exported quantity and falls back to designators', () => {
  assert.equal(pcbRowQuantity(4, 2), 4);
  assert.equal(pcbRowQuantity('4', 2), 4);
  assert.equal(pcbRowQuantity(0, 2), 2);
  assert.equal(pcbRowQuantity('', 0), 1);
});

/* ------------------------------------------------------------------------- */
/* Board ordering / default selection                                         */
/* ------------------------------------------------------------------------- */

test('sortPcbs puts the current board first and keeps the rest in host order', () => {
  const boards = [
    { uuid: 'a', name: 'A', isCurrent: false },
    { uuid: 'b', name: 'B', isCurrent: true },
    { uuid: 'c', name: 'C', isCurrent: false },
  ];
  assert.deepEqual(sortPcbs(boards).map((pcb) => pcb.uuid), ['b', 'a', 'c']);
  // The input array is not mutated.
  assert.deepEqual(boards.map((pcb) => pcb.uuid), ['a', 'b', 'c']);
});

test('defaultPcbUuid selects the current board, otherwise the first board', () => {
  assert.equal(defaultPcbUuid([
    { uuid: 'a', isCurrent: false },
    { uuid: 'b', isCurrent: true },
  ]), 'b');
  assert.equal(defaultPcbUuid([{ uuid: 'a' }, { uuid: 'b' }]), 'a');
  assert.equal(defaultPcbUuid([]), '');
  assert.equal(defaultPcbUuid(undefined), '');
});

test('pcbOptionLabel shows parent board and current marker', () => {
  assert.equal(
    pcbOptionLabel({ uuid: 'p1', name: '主控板', parentBoardName: '', isCurrent: true }),
    '主控板（当前）',
  );
  assert.equal(
    pcbOptionLabel({ uuid: 'p2', name: '电源板', parentBoardName: '主控板', isCurrent: false }),
    '电源板 — 主控板',
  );
  assert.equal(pcbOptionLabel(null), '未命名 PCB');
});

/* ------------------------------------------------------------------------- */
/* Read result validation / failure retention                                 */
/* ------------------------------------------------------------------------- */

test('preparePcbBom rejects undefined or empty responses with an actionable message', () => {
  for (const response of [undefined, null, {}, { rows: [] }, { rows: [] }]) {
    const prepared = preparePcbBom(response);
    assert.equal(prepared.ok, false);
    assert.match(prepared.error, /PCB BOM|没有可用/);
    assert.match(prepared.error, /读取并对比/);
  }
});

test('preparePcbBom accepts rows and carries the PCB identity and warnings', () => {
  const prepared = preparePcbBom({
    pcb: { uuid: 'p1', name: '主控板' },
    rows: [{ designators: ['R1'], quantity: 1, name: '10k', footprint: '0402', catalog_code: 'C1', mpn: '' }],
    warnings: ['warning'],
  });
  assert.equal(prepared.ok, true);
  assert.deepEqual(prepared.pcb, { uuid: 'p1', name: '主控板' });
  assert.equal(prepared.components.length, 1);
  assert.deepEqual(prepared.warnings, ['warning']);
});

test('a failed PCB BOM read keeps loaded rows, scan and point selections', () => {
  const rows = [{ code: 'C1', need: 2 }];
  const grouped = { lines: [{ code: 'C1' }], unmapped: [] };
  const unmappedGroups = [{ key: 'k', substitute: { item_key: 'lcsc:C9' } }];
  const previous = {
    pcbUuid: 'p1',
    scan: { source: 'schematic' },
    rows,
    grouped,
    unmappedGroups,
    pcbs: [{ uuid: 'p1' }],
    pcbReading: true,
  };

  const next = applyPcbReadFailure(previous, new Error('host said no'));

  assert.equal(next.rows, rows, 'rows reference is preserved');
  assert.equal(next.grouped, grouped, 'grouped reference is preserved');
  assert.equal(next.unmappedGroups, unmappedGroups, 'substitute selections are preserved');
  assert.equal(next.scan, previous.scan);
  assert.equal(next.pcbUuid, 'p1');
  assert.equal(next.pcbReading, false);
  assert.equal(next.pcbReadError.message, 'host said no');
});
