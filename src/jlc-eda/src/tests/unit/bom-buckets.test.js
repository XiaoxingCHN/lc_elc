import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BOM_BUCKET,
  BOM_BUCKET_LABEL,
  BOM_STATUS,
  alternateBasisLabel,
  bomTsv,
  classifyBomBuckets,
} from '../../shared/bom.js';

test('classifyBomBuckets places stocked, alternate_satisfied, shortage, and self_supplied with anti-double-counting', () => {
  const sharedAlt = { item_key: 'lcsc:C9999', sn: 'C9999', name: 'Alt 10k', available: 5 };
  const rows = [
    {
      itemKey: 'lcsc:C1001',
      code: 'C1001',
      name: '100nF',
      need: 4,
      available: 10,
      gap: 0,
      status: BOM_STATUS.OK,
      designators: ['C1', 'C2', 'C3', 'C4'],
      locations: [{ location: 'A1', available_quantity: 10 }],
      bags: [{ trace_code: 'BAG-1' }],
    },
    {
      itemKey: 'lcsc:C1002',
      code: 'C1002',
      name: '10k',
      need: 5,
      available: 2,
      gap: 3,
      status: BOM_STATUS.SHORT,
      designators: ['R1', 'R2', 'R3', 'R4', 'R5'],
      equivalents: { basis: 'parameters', candidates: [sharedAlt] },
    },
    {
      itemKey: 'lcsc:C1003',
      code: 'C1003',
      name: '10k',
      need: 4,
      available: 0,
      gap: 4,
      status: BOM_STATUS.SHORT,
      designators: ['R6', 'R7', 'R8', 'R9'],
      // Remaining sharedAlt pool is 5 - 3 = 2, insufficient for gap 4 -> shortage!
      equivalents: { basis: 'parameters', candidates: [sharedAlt] },
    },
    {
      itemKey: 'lcsc:C1004',
      code: 'C1004',
      name: 'Connector',
      need: 1,
      available: 0,
      gap: 1,
      status: BOM_STATUS.NOT_IN_CATALOG,
      designators: ['J1'],
    },
  ];

  const unmappedGroups = [
    {
      key: '1uF\u00000603',
      value: '1uF',
      footprint: '0603',
      query: '1uF 0603',
      quantity: 2,
      designators: ['C10', 'C11'],
      candidates: [{ item_key: 'lcsc:C8888', catalog_code: 'C8888', name: '1uF 0603', lab_available_quantity: 10 }],
    },
    {
      key: 'mpn\u0000CUSTOM-IC',
      value: '',
      footprint: '',
      query: 'CUSTOM-IC',
      quantity: 1,
      designators: ['U9'],
      candidates: [],
    },
  ];

  const res = classifyBomBuckets(rows, unmappedGroups, {
    selfSuppliedKeys: ['lcsc:C1004'],
  });

  assert.deepEqual(res.bucketCounts, {
    stocked: 1,
    alternate_satisfied: 2,
    shortage: 2,
    self_supplied: 1,
  });
  assert.equal(res.total, 6);
  assert.equal(res.rows[0].bucket, BOM_BUCKET.STOCKED);
  assert.equal(res.rows[1].bucket, BOM_BUCKET.ALTERNATE_SATISFIED);
  assert.equal(res.rows[1].alternateUsed.code, 'C9999');
  assert.equal(res.rows[1].alternateUsed.source, 'parameters');
  assert.equal(res.rows[1].alternateUsed.remainingAfter, 2);
  assert.equal(res.rows[2].bucket, BOM_BUCKET.SHORTAGE);
  assert.equal(res.rows[2].alternateUsed, null);
  assert.equal(res.rows[3].bucket, BOM_BUCKET.SELF_SUPPLIED);
  assert.equal(res.unmappedGroups[0].bucket, BOM_BUCKET.ALTERNATE_SATISFIED);
  assert.equal(res.unmappedGroups[0].alternateUsed.source, 'value_match');
  assert.equal(res.unmappedGroups[1].bucket, BOM_BUCKET.SHORTAGE);

  const tsv = bomTsv(res.rows);
  const header = tsv.split('\n')[0];
  assert.ok(header.includes('替代料'));
  assert.ok(tsv.includes(BOM_BUCKET_LABEL.alternate_satisfied));
  assert.ok(tsv.includes(alternateBasisLabel('parameters')));
});

test('classifyBomBuckets respects manually chosen substitute and unmapped self-supplied toggle', () => {
  const rows = [
    {
      itemKey: 'lcsc:C2001',
      code: 'C2001',
      need: 2,
      available: 0,
      gap: 2,
      status: BOM_STATUS.SHORT,
      substitute: { item_key: 'lcsc:C3001', sn: 'C3001', available: 5 },
      equivalents: {
        basis: 'package_category',
        candidates: [{ item_key: 'lcsc:C3001', sn: 'C3001', available: 5 }],
      },
    },
  ];
  const unmappedGroups = [
    { key: 'mpn\u0000MOD1', quantity: 1, designators: ['M1'], candidates: [] },
  ];

  const res = classifyBomBuckets(rows, unmappedGroups, {
    selfSuppliedKeys: ['mpn\u0000MOD1'],
  });
  assert.equal(res.rows[0].bucket, BOM_BUCKET.ALTERNATE_SATISFIED);
  assert.equal(res.rows[0].alternateUsed.source, 'selected');
  assert.equal(res.unmappedGroups[0].bucket, BOM_BUCKET.SELF_SUPPLIED);
});
