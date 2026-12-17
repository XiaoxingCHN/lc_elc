import test from 'node:test';
import assert from 'node:assert/strict';
import { beginSubmit, markFailure, canonicalize } from '../../shared/idempotency.js';
import { createLabApi } from '../../main/api.js';
import {
  REQUISITION_OUTCOME,
  buildRequisitionRows,
  snapshotHash,
  defaultSourceRef,
  freezeRequisitionAttempt,
  requisitionRequestParams,
  requisitionOf,
  requisitionNumber,
  classifyRequisitionResponse,
  classifyRequisitionError,
  requisitionNotice,
  requisitionToast,
} from '../../shared/requisition.js';

let counter = 0;
function keyFactory() {
  counter += 1;
  return 'req-test-' + String(counter).padStart(4, '0');
}

const ROWS = [
  {
    itemKey: 'lcsc:C25804',
    code: 'C25804',
    name: '10k 1%',
    mpn: 'RC0402FR-0710KL',
    footprint: '0402',
    need: 2,
    designators: ['R1', 'R2'],
  },
  {
    itemKey: 'lcsc:C1525',
    code: 'C1525',
    name: '100nF',
    footprint: '0402',
    need: 1,
    designators: ['C1'],
    // An explicit substitute selection must NOT change what is requested.
    substitute: { item_key: 'lab:158', sn: 'LAB-000127' },
  },
];

test('buildRequisitionRows maps design rows and keeps per-set quantities', () => {
  const { rows, skipped } = buildRequisitionRows(ROWS);
  assert.equal(skipped.length, 0);
  assert.deepEqual(rows[0], {
    item_key: 'lcsc:C25804',
    qty_per_set: 2,
    catalog_code: 'C25804',
    source_row: 1,
    name: '10k 1%',
    mpn: 'RC0402FR-0710KL',
    package: '0402',
    designators: 'R1,R2',
  });
  // The substitute is noted, never applied: the requested item stays the design code.
  assert.equal(rows[1].item_key, 'lcsc:C1525');
  assert.equal(rows[1].substitute_note, '设计 C1525 可替代为 LAB-000127');
});

test('buildRequisitionRows skips rows without an item identity or quantity', () => {
  const { rows, skipped } = buildRequisitionRows([
    { code: '', name: '连接器', need: 1 },
    { code: 'C1', need: 0 },
    { code: 'C2', need: 3 },
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].catalog_code, 'C2');
  assert.deepEqual(skipped.map((entry) => entry.reason), ['no_item_key', 'no_quantity']);
});

test('snapshotHash is stable, order independent and content sensitive', () => {
  const a = snapshotHash(buildRequisitionRows(ROWS).rows);
  const b = snapshotHash(buildRequisitionRows(ROWS).rows);
  assert.equal(a, b);
  assert.match(a, /^snap-[0-9a-f]{16}$/);

  // Row order must not change the BOM version.
  const reversed = buildRequisitionRows(ROWS.slice().reverse()).rows;
  assert.equal(snapshotHash(reversed), a);

  // A changed quantity is a new version.
  const changed = buildRequisitionRows([{ ...ROWS[0], need: 3 }, ROWS[1]]).rows;
  assert.notEqual(snapshotHash(changed), a);
});

test('defaultSourceRef reflects the scan source/provider and is bounded', () => {
  assert.equal(defaultSourceRef({ source: 'bom', provider: 'sch_ManufactureData' }), 'eda:bom:sch_ManufactureData');
  assert.equal(defaultSourceRef({ scope: 'page' }), 'eda:page');
  assert.ok(defaultSourceRef({ source: 'x'.repeat(500) }).length <= 200);
});

test('freezeRequisitionAttempt requires a project, positive integer sets and rows', () => {
  const base = { projectId: 7, sets: 2, rows: buildRequisitionRows(ROWS).rows, sourceRef: 'eda:bom' };
  const attempt = freezeRequisitionAttempt(base, keyFactory);
  assert.equal(attempt.project_id, 7);
  assert.equal(attempt.sets, 2);
  assert.equal(attempt.source, 'eda');
  assert.equal(attempt.snapshot_hash, snapshotHash(base.rows));
  assert.match(attempt.draft.key, /^req-test-/);

  for (const bad of [
    { ...base, projectId: null, projectName: '' },
    { ...base, sets: 0 },
    { ...base, sets: 1.5 },
    { ...base, rows: [] },
    { ...base, sourceRef: '   ' },
  ]) {
    assert.throws(() => freezeRequisitionAttempt(bad, keyFactory), (error) => error.code === 'VALIDATION_ERROR');
  }
});

test('freezeRequisitionAttempt accepts a new project name and optional borrower/note', () => {
  const attempt = freezeRequisitionAttempt(
    {
      projectName: '  2026 春季电源板  ',
      sets: 3,
      rows: buildRequisitionRows(ROWS).rows,
      sourceRef: 'eda:bom',
      borrowerId: '42',
      note: '首批',
    },
    keyFactory,
  );
  assert.equal(attempt.project_name, '2026 春季电源板');
  assert.equal(attempt.project_id, null);
  const params = requisitionRequestParams(attempt);
  assert.equal(params.project_name, '2026 春季电源板');
  assert.equal(params.borrower_id, 42);
  assert.equal(params.note, '首批');
  assert.equal(params.source, 'eda');
  assert.equal(params.request_key, attempt.draft.key);
});

test('requisitionRequestParams omits blank project/profile fields', () => {
  const attempt = freezeRequisitionAttempt(
    { projectId: 9, sets: 1, rows: buildRequisitionRows(ROWS).rows, sourceRef: 'eda:bom', borrowerId: null, note: '' },
    keyFactory,
  );
  const params = requisitionRequestParams(attempt);
  assert.ok(!('project_name' in params));
  assert.ok(!('borrower_id' in params));
  assert.ok(!('note' in params));
  assert.equal(params.project_id, 9);
});

test('requisitionOf / requisitionNumber accept both envelope shapes', () => {
  assert.equal(requisitionNumber({ requisition: { name: 'LR-000001', state: 'submitted' } }), 'LR-000001');
  assert.equal(requisitionNumber({ name: 'LR-000002' }), 'LR-000002');
  assert.equal(requisitionNumber({ number: 'LR-000003' }), 'LR-000003');
  assert.equal(requisitionNumber({}), '');
  assert.equal(requisitionOf({ requisition: { name: 'LR-3' } }).name, 'LR-3');
});

test('classifyRequisitionResponse only counts a real requisition as success', () => {
  assert.equal(classifyRequisitionResponse({ requisition: { name: 'LR-1' } }), REQUISITION_OUTCOME.SUCCESS);
  assert.equal(classifyRequisitionResponse({ name: 'LR-2', id: 5 }), REQUISITION_OUTCOME.SUCCESS);
  assert.equal(classifyRequisitionResponse({}), REQUISITION_OUTCOME.UNKNOWN);
  assert.equal(classifyRequisitionResponse(null), REQUISITION_OUTCOME.UNKNOWN);
});

test('classifyRequisitionError treats may-have-been-sent as unknown, rejections as failed', () => {
  assert.equal(classifyRequisitionError({ code: 'TIMEOUT_AMBIGUOUS' }), REQUISITION_OUTCOME.UNKNOWN);
  assert.equal(classifyRequisitionError({ code: 'NETWORK_OR_CORS' }), REQUISITION_OUTCOME.UNKNOWN);
  assert.equal(classifyRequisitionError({ code: 'NETWORK', mayHaveBeenSent: true }), REQUISITION_OUTCOME.UNKNOWN);
  assert.equal(classifyRequisitionError({ code: 'VALIDATION_ERROR' }), REQUISITION_OUTCOME.FAILED);
  assert.equal(classifyRequisitionError({ code: 'AMBIGUOUS_MATERIAL' }), REQUISITION_OUTCOME.FAILED);
  assert.equal(classifyRequisitionError({ code: 'FORBIDDEN' }), REQUISITION_OUTCOME.FAILED);
});

test('notices never claim success unless the outcome is success', () => {
  const ok = requisitionNotice(REQUISITION_OUTCOME.SUCCESS, {
    number: 'LR-000001', status: 'submitted', count: 2,
  });
  assert.equal(ok.tone, 'ok');
  assert.ok(ok.text.includes('LR-000001'));
  assert.ok(ok.text.includes('已提交'));
  assert.ok(ok.text.includes('submitted'));

  for (const outcome of [REQUISITION_OUTCOME.UNKNOWN, REQUISITION_OUTCOME.FAILED]) {
    const notice = requisitionNotice(outcome);
    assert.notEqual(notice.tone, 'ok');
    // The title must never read as a success; the body may only mention
    // 「已提交」 to say it will NOT be shown, never to claim it happened.
    assert.notEqual(notice.title, '已提交', 'non-success title for ' + outcome);
    assert.equal(notice.text.includes('本页不会显示已提交'), outcome === REQUISITION_OUTCOME.UNKNOWN);
  }
  assert.equal(requisitionToast(REQUISITION_OUTCOME.SUCCESS, { number: 'LR-9' }).text, '用料单已提交：LR-9');
});

/* ------------------------------------------------------------------ */
/* Simulated panel/bridge flow (no DOM): submit, unknown, same-key retry */
/* ------------------------------------------------------------------ */

test('simulated submit flow sends source=eda, snapshot_hash and one request key', async () => {
  const calls = [];
  const bridge = async (method, params) => {
    calls.push({ method, params });
    if (method === 'projects.list') return { projects: [{ id: 7, name: '电源板' }] };
    if (method === 'requisitions.submit') {
      return { requisition: { id: 1, name: 'LR-000123', state: 'submitted', sets: params.sets } };
    }
    throw new Error('unexpected ' + method);
  };

  // Fetch the accessible projects and do NOT auto-select one.
  const list = await bridge('projects.list', { query: '' });
  assert.equal(list.projects.length, 1);
  const chosen = list.projects[0].id;

  const built = buildRequisitionRows(ROWS);
  const attempt = freezeRequisitionAttempt(
    { projectId: chosen, sets: 4, rows: built.rows, sourceRef: defaultSourceRef({ source: 'bom' }) },
    keyFactory,
  );
  const submitted = beginSubmit(attempt.draft);
  attempt.draft = submitted;
  const params = requisitionRequestParams(attempt);
  assert.equal(params.source, 'eda');
  assert.match(params.snapshot_hash, /^snap-/);
  assert.equal(params.source_ref, 'eda:bom');
  assert.equal(params.project_id, 7);
  assert.equal(params.sets, 4);

  const response = await bridge('requisitions.submit', params);
  assert.equal(classifyRequisitionResponse(response), REQUISITION_OUTCOME.SUCCESS);
  assert.equal(requisitionNumber(response), 'LR-000123');

  // The server must receive qty_per_set (per set), not pre-multiplied totals.
  const sentRows = calls[1].params.rows;
  assert.equal(sentRows[0].qty_per_set, 2);
  assert.ok(!('qty_required' in sentRows[0]));
});

test('a frozen attempt flows through createLabApi to the EDA submit endpoint', async () => {
  const calls = [];
  const client = {
    async call(path, params) {
      calls.push({ path, params });
      return { requisition: { name: 'LR-000077', state: 'submitted', sets: params.sets } };
    },
  };
  const api = createLabApi(client);
  const built = buildRequisitionRows(ROWS);
  const attempt = freezeRequisitionAttempt(
    { projectId: 7, sets: 5, rows: built.rows, sourceRef: 'eda:bom' },
    keyFactory,
  );
  attempt.draft = beginSubmit(attempt.draft);

  const response = await api.requisitionSubmit(requisitionRequestParams(attempt));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, '/lab/api/eda/requisitions/submit');
  assert.equal(calls[0].params.source, 'eda');
  assert.equal(calls[0].params.project_id, 7);
  assert.equal(calls[0].params.sets, 5);
  assert.equal(calls[0].params.snapshot_hash, attempt.snapshot_hash);
  assert.equal(calls[0].params.request_key, attempt.draft.key);
  assert.equal(calls[0].params.rows[0].qty_per_set, 2, 'per-set quantity, not 2 x 5');
  assert.equal(classifyRequisitionResponse(response), REQUISITION_OUTCOME.SUCCESS);
  assert.equal(requisitionNumber(response), 'LR-000077');
});

test('unknown result retries with the SAME request key and identical payload', () => {
  const built = buildRequisitionRows(ROWS);
  const attempt = freezeRequisitionAttempt(
    { projectId: 7, sets: 2, rows: built.rows, sourceRef: 'eda:bom' },
    keyFactory,
  );
  const first = beginSubmit(attempt.draft);
  attempt.draft = first;
  const firstParams = requisitionRequestParams(attempt);

  // Lost response -> ambiguous; the key must not rotate.
  attempt.draft = markFailure(first, { code: 'TIMEOUT_AMBIGUOUS', mayHaveBeenSent: true });
  const retry = beginSubmit(attempt.draft);
  attempt.draft = retry;
  const retryParams = requisitionRequestParams(attempt);

  assert.equal(retry.key, first.key, 'retry must reuse the saved request key');
  assert.equal(retryParams.request_key, firstParams.request_key);
  assert.equal(canonicalize(retryParams), canonicalize(firstParams), 'retry payload must be byte-identical');
});