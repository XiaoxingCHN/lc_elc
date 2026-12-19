// V5 static check for BOM four-bucket classification and alternate hints.
//
// The V4 browser script drove one-click outbound with substitute bags. V5 no
// longer issues stock from EDA; substitutes only feed the four-bucket hints
// (`充足 / 替代满足 / 缺料 / 需另购`) and the project requisition form.
import assert from 'node:assert/strict';
import { BOM_BUCKET, BOM_BUCKET_LABEL, BOM_STATUS, classifyBomBuckets } from '../src/shared/bom.js';

const alternate = {
  item_key: 'lcsc:C1525',
  catalog_code: 'C1525',
  sn: 'LAB-000127',
  name: '100nF',
  available: 100,
  confidence: 'strong',
};

const rows = [
  { code: 'C1', itemKey: 'lcsc:C1', need: 5, available: 9, gap: 0, status: BOM_STATUS.OK },
  {
    code: 'C2', itemKey: 'lcsc:C2', need: 6, available: 0, gap: 6, status: BOM_STATUS.SHORT,
    equivalents: { basis: 'parameters', candidates: [alternate] },
  },
  { code: 'C3', itemKey: 'lcsc:C3', need: 2, available: 0, gap: 2, status: BOM_STATUS.SHORT },
];
const unmapped = [{ key: '10uF|0603', value: '10uF', footprint: '0603', quantity: 1, candidates: [] }];

const bucketed = classifyBomBuckets(rows, unmapped, { selfSuppliedKeys: new Set() });
assert.deepEqual(bucketed.bucketCounts, {
  stocked: 1,
  alternate_satisfied: 1,
  shortage: 2,
  self_supplied: 0,
});
assert.equal(bucketed.rows[1].bucket, BOM_BUCKET.ALTERNATE_SATISFIED);
assert.equal(bucketed.rows[1].alternateUsed.code, 'LAB-000127');
assert.equal(bucketed.rows[1].alternateUsed.source, 'parameters');
assert.equal(BOM_BUCKET_LABEL.shortage, '缺料');

const selfOnly = classifyBomBuckets(rows, unmapped, { selfSuppliedKeys: new Set(['lcsc:C3']) });
assert.equal(selfOnly.bucketCounts.self_supplied, 1);
assert.equal(selfOnly.rows[2].bucket, BOM_BUCKET.SELF_SUPPLIED);

console.log('PASS: V5 BOM four-bucket classification and alternate hints');
