import test from 'node:test';
import assert from 'node:assert/strict';
import { beginSubmit, markFailure, withPayload } from '../../shared/idempotency.js';
import {
  PICK_OUTCOME,
  directionLabel,
  modeLabel,
  normalizeDirection,
  normalizeMode,
  freezePickAttempt,
  pickRequestParams,
  classifyPickResponse,
  classifyPickError,
  pickOrderNumber,
  pickOrderExpiresAt,
  pickLines,
  uncoveredRows,
  shortageNumbers,
  uncoveredRowLabel,
  uncoveredSummaryText,
  pickNotice,
} from '../../shared/picks.js';

const keyFactory = (value) => () => value;

test('direction and mode labels are stable and fall back safely', () => {
  assert.equal(directionLabel('refill'), '需求补领');
  assert.equal(directionLabel('whole'), '整项目出库');
  assert.equal(modeLabel('bag'), '按袋');
  assert.equal(modeLabel('exact'), '按实际数量');
  assert.equal(directionLabel(''), '—');
  assert.equal(modeLabel('unknown'), 'unknown');
});

test('normalizeDirection and normalizeMode reject unknown values', () => {
  assert.equal(normalizeDirection(' whole '), 'whole');
  assert.throws(() => normalizeDirection('pick'), (error) => error.code === 'VALIDATION_ERROR');
  assert.equal(normalizeMode('exact'), 'exact');
  assert.throws(() => normalizeMode('box'), (error) => error.code === 'VALIDATION_ERROR');
});

test('freezePickAttempt freezes the dispatch payload and a request key', () => {
  const attempt = freezePickAttempt({
    project_id: '7',
    board_id: '3',
    direction: 'whole',
    mode: 'exact',
    borrower_id: '9',
    source_ref: ' eda:bom ',
    note: ' 首批 ',
  }, keyFactory('op-12345678'));

  assert.equal(attempt.project_id, 7);
  assert.equal(attempt.board_id, 3);
  assert.equal(attempt.borrower_id, 9);
  assert.equal(attempt.draft.key, 'op-12345678');
  assert.deepEqual(pickRequestParams(attempt), {
    project_id: 7,
    direction: 'whole',
    mode: 'exact',
    channel: 'eda',
    board_id: 3,
    borrower_id: 9,
    source_ref: 'eda:bom',
    note: '首批',
    request_key: 'op-12345678',
  });
});

test('freezePickAttempt omits optional fields and accepts camelCase aliases', () => {
  const attempt = freezePickAttempt({
    projectId: 7,
    direction: 'refill',
    mode: 'bag',
    boardId: '',
    borrowerId: null,
  }, keyFactory('op-12345678'));
  assert.deepEqual(pickRequestParams(attempt), {
    project_id: 7,
    direction: 'refill',
    mode: 'bag',
    channel: 'eda',
    request_key: 'op-12345678',
  });
});

test('freezePickAttempt requires a project and a valid request key', () => {
  assert.throws(
    () => freezePickAttempt({ direction: 'refill', mode: 'bag' }, keyFactory('op-12345678')),
    (error) => error.code === 'VALIDATION_ERROR' && Boolean(error.fields.project_id),
  );
  assert.throws(
    () => freezePickAttempt({ project_id: 7, direction: 'refill', mode: 'bag' }, keyFactory('x')),
    (error) => error.code === 'VALIDATION_ERROR',
  );
});

test('an ambiguous retry reuses the same request key; editing rotates it', () => {
  const attempt = freezePickAttempt({
    project_id: 7,
    direction: 'refill',
    mode: 'bag',
  }, keyFactory('op-11111111'));

  const first = pickRequestParams(attempt);
  const submitted = { ...attempt, draft: beginSubmit(attempt.draft, keyFactory('op-22222222')) };
  const retried = {
    ...attempt,
    draft: markFailure(submitted.draft, { code: 'TIMEOUT_AMBIGUOUS', mayHaveBeenSent: true }),
  };
  assert.equal(retried.draft.state, 'ambiguous');
  assert.equal(pickRequestParams(retried).request_key, first.request_key);

  // Changing the payload must rotate the key, otherwise the server sees a conflict.
  const edited = withPayload(retried.draft, { ...attempt.draft.payload, mode: 'exact' }, keyFactory('op-33333333'));
  assert.equal(edited.key, 'op-33333333');
});

test('classifyPickResponse treats a dispatch result without a pick order as success', () => {
  assert.equal(classifyPickResponse({ pick_order: null, uncovered: [], shortage_requisitions: [], replayed: false }), PICK_OUTCOME.SUCCESS);
  assert.equal(classifyPickResponse({ pick_order: { name: 'PICK/1' }, uncovered: [] }), PICK_OUTCOME.SUCCESS);
  assert.equal(classifyPickResponse({}), PICK_OUTCOME.UNKNOWN);
  assert.equal(classifyPickResponse(null), PICK_OUTCOME.UNKNOWN);
});

test('classifyPickError separates ambiguous delivery from a clear rejection', () => {
  assert.equal(classifyPickError({ mayHaveBeenSent: true }), PICK_OUTCOME.UNKNOWN);
  assert.equal(classifyPickError({ code: 'TIMEOUT_AMBIGUOUS' }), PICK_OUTCOME.UNKNOWN);
  assert.equal(classifyPickError({ code: 'VALIDATION_ERROR' }), PICK_OUTCOME.FAILED);
  assert.equal(classifyPickError(null), PICK_OUTCOME.FAILED);
});

test('result readers tolerate nulls and legacy shapes', () => {
  const response = {
    pick_order: {
      name: 'PICK/2026/1',
      state: 'reserved',
      expires_at: '2026-11-30 12:00:00',
      lines: [{ bag_id: 1, quantity: 5 }],
    },
    uncovered: [{ board_name: '主板', name: '10k', shortage_quantity: 3 }],
    shortage_requisitions: [{ name: 'REQ/1' }, { id: 2 }],
  };
  assert.equal(pickOrderNumber(response), 'PICK/2026/1');
  assert.equal(pickOrderExpiresAt(response), '2026-11-30 12:00:00');
  assert.equal(pickLines(response).length, 1);
  assert.equal(uncoveredRows(response).length, 1);
  assert.deepEqual(shortageNumbers(response), ['REQ/1', '#2']);
  assert.equal(pickOrderNumber(null), '');
  assert.deepEqual(uncoveredRows(null), []);
});

test('uncovered text summarises rows and singles out each shortage', () => {
  const rows = [
    { board_name: '主板', name: '10k', shortage_quantity: 3 },
    { board_name: null, name: '100nF', shortage_quantity: 2.5 },
  ];
  assert.equal(uncoveredSummaryText(rows), '有 2 行未被现有库存覆盖，合计缺少 5.5 个。');
  assert.equal(uncoveredSummaryText([]), '没有未覆盖的缺口。');
  assert.equal(uncoveredRowLabel(rows[0]), '主板 · 10k 缺 3');
  assert.equal(uncoveredRowLabel({ item_key: 'lcsc:C1', shortage_quantity: 1 }), '项目级 · lcsc:C1 缺 1');
});

test('pickNotice never claims success without a pick order', () => {
  const none = pickNotice(PICK_OUTCOME.SUCCESS, { number: '', uncoveredCount: 2 });
  assert.equal(none.title, '没有生成拣货单');
  assert.equal(none.tone, 'warn');
  const ok = pickNotice(PICK_OUTCOME.SUCCESS, { number: 'PICK/1', count: 3, shortageCount: 1 });
  assert.equal(ok.tone, 'ok');
  assert.match(ok.text, /到货架扫码确认后才会实际出库/);
  assert.equal(pickNotice(PICK_OUTCOME.UNKNOWN).tone, 'warn');
  assert.equal(pickNotice(PICK_OUTCOME.FAILED).tone, 'error');
});
