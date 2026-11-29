/**
 * 拣货方向（picks.dispatch）：冻结一次「需求补领 / 整项目出库」请求，并给出可重试的结果与纯展示文案。
 *
 * 设计边界：
 *   - 只生成**软预占**拣货单和（整项目方向下的）缺料单，绝不写库存；
 *   - 请求号只生成一次；结果未知时用同一请求号重试，服务端按幂等键返回原结果；
 *   - 本模块只做纯逻辑，不触碰 DOM / 网络，便于在 Node 里单测。
 *
 * 复用 shared/idempotency.js 的草稿生命周期，不另造状态机。
 */

import { ApiError, ERROR_CODES } from './jsonrpc.js';
import { createDraft, defaultKeyFactory } from './idempotency.js';
import { optionalPositiveId, optionalText, positiveId } from './validate.js';

export const PICK_DIRECTIONS = Object.freeze(['refill', 'whole']);
export const PICK_MODES = Object.freeze(['bag', 'exact']);

export const PICK_DIRECTION_LABELS = Object.freeze({
  refill: '需求补领',
  whole: '整项目出库',
});

export const PICK_MODE_LABELS = Object.freeze({
  bag: '按袋',
  exact: '按实际数量',
});

export const PICK_OUTCOME = Object.freeze({
  SUCCESS: 'success',
  FAILED: 'failed',
  UNKNOWN: 'unknown',
});

/** 这些错误代表请求可能已经到达并处理：只能按原请求号重试核对，不能宣称失败。 */
const AMBIGUOUS_ERROR_CODES = new Set([
  ERROR_CODES.TIMEOUT_AMBIGUOUS,
  ERROR_CODES.TIMEOUT,
  ERROR_CODES.NETWORK,
  ERROR_CODES.NETWORK_OR_CORS,
  ERROR_CODES.BRIDGE,
  ERROR_CODES.HTTP,
  ERROR_CODES.PARSE,
  ERROR_CODES.UNEXPECTED_ENVELOPE,
  ERROR_CODES.INTERNAL_ERROR,
  ERROR_CODES.RELAY_UNAVAILABLE,
  ERROR_CODES.UNKNOWN,
]);

function clean(value) {
  return value === null || value === undefined ? '' : String(value).trim();
}

function fmtNumber(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return clean(value) || '0';
  if (Math.abs(number - Math.round(number)) < 1e-9) return String(Math.round(number));
  return String(Math.round(number * 1000) / 1000);
}

export function normalizeDirection(value) {
  const text = clean(value);
  if (!PICK_DIRECTIONS.includes(text)) {
    throw new ApiError(ERROR_CODES.VALIDATION_ERROR, '领取方向无效：请选择「需求补领」或「整项目出库」。', {
      fields: { direction: 'invalid' },
    });
  }
  return text;
}

export function normalizeMode(value) {
  const text = clean(value);
  if (!PICK_MODES.includes(text)) {
    throw new ApiError(ERROR_CODES.VALIDATION_ERROR, '领取方式无效：请选择「按袋」或「按实际数量」。', {
      fields: { mode: 'invalid' },
    });
  }
  return text;
}

export function directionLabel(value) {
  const text = clean(value);
  return PICK_DIRECTION_LABELS[text] || text || '—';
}

export function modeLabel(value) {
  const text = clean(value);
  return PICK_MODE_LABELS[text] || text || '—';
}

function pickInput(input, snake, camel) {
  const source = input && typeof input === 'object' ? input : {};
  return source[snake] !== undefined ? source[snake] : source[camel];
}

/**
 * 冻结一次拣货请求：项目 + 方向 + 方式 + 可选子板/领用人 + 唯一请求号。
 * 任何重试必须复用 `attempt.draft.key`。
 */
export function freezePickAttempt(input = {}, keyFactory = defaultKeyFactory) {
  const projectId = positiveId(pickInput(input, 'project_id', 'projectId'), 'project_id');
  const direction = normalizeDirection(input.direction);
  const mode = normalizeMode(input.mode);
  const boardId = optionalPositiveId(pickInput(input, 'board_id', 'boardId'), 'board_id');
  const borrowerId = optionalPositiveId(pickInput(input, 'borrower_id', 'borrowerId'), 'borrower_id');
  const sourceRef = optionalText(pickInput(input, 'source_ref', 'sourceRef'), 'source_ref', 200);
  const note = optionalText(input.note, 'note', 500);

  const payload = {
    project_id: projectId,
    direction,
    mode,
    channel: 'eda',
  };
  if (boardId) payload.board_id = boardId;
  if (borrowerId) payload.borrower_id = borrowerId;
  if (sourceRef) payload.source_ref = sourceRef;
  if (note) payload.note = note;

  return {
    project_id: projectId,
    board_id: boardId,
    direction,
    mode,
    channel: 'eda',
    borrower_id: borrowerId,
    source_ref: sourceRef,
    note,
    draft: createDraft('picks.dispatch', payload, keyFactory),
  };
}

/** 请求参数：草稿里冻结的内容 + 本次请求号（重试时同一 key）。 */
export function pickRequestParams(attempt) {
  return { ...attempt.draft.payload, request_key: attempt.draft.key };
}

/**
 * 成功与否只看「是否拿到 dispatch 的业务结果」。pick_order 可以为 null
 * （没有可预占的袋），只要服务器返回了 uncovered / shortage_requisitions 字段，
 * 就说明这一次请求已被明确处理。
 */
export function classifyPickResponse(response) {
  if (!response || typeof response !== 'object') return PICK_OUTCOME.UNKNOWN;
  if (
    Object.prototype.hasOwnProperty.call(response, 'pick_order') ||
    Object.prototype.hasOwnProperty.call(response, 'uncovered') ||
    Object.prototype.hasOwnProperty.call(response, 'shortage_requisitions') ||
    response.replayed
  ) {
    return PICK_OUTCOME.SUCCESS;
  }
  return PICK_OUTCOME.UNKNOWN;
}

export function classifyPickError(error) {
  if (!error) return PICK_OUTCOME.FAILED;
  if (error.mayHaveBeenSent) return PICK_OUTCOME.UNKNOWN;
  const code = String(error.code || '').toUpperCase();
  if (AMBIGUOUS_ERROR_CODES.has(code)) return PICK_OUTCOME.UNKNOWN;
  return PICK_OUTCOME.FAILED;
}

/* ------------------------------------------------------------------------- */
/* 结果读取（全部做空值兜底，UI 不直接摸响应结构）                               */
/* ------------------------------------------------------------------------- */

export function pickOrderOf(response) {
  return response && response.pick_order && typeof response.pick_order === 'object'
    ? response.pick_order
    : null;
}

export function pickOrderNumber(response) {
  const order = pickOrderOf(response);
  if (!order) return '';
  return clean(order.name) || (order.pick_order_id ? '#' + order.pick_order_id : '');
}

export function pickOrderExpiresAt(response) {
  const order = pickOrderOf(response);
  return order ? clean(order.expires_at) : '';
}

export function pickOrderState(response) {
  const order = pickOrderOf(response);
  return order ? clean(order.state) : '';
}

export function pickLines(response) {
  const order = pickOrderOf(response);
  return order && Array.isArray(order.lines) ? order.lines : [];
}

export function uncoveredRows(response) {
  return response && Array.isArray(response.uncovered) ? response.uncovered : [];
}

export function shortageNumbers(response) {
  const list = response && Array.isArray(response.shortage_requisitions)
    ? response.shortage_requisitions
    : [];
  return list
    .map((req) => clean(req && (req.name || req.number || req.requisition_no))
      || (req && req.id ? '#' + req.id : ''))
    .filter(Boolean);
}

export function uncoveredRowLabel(row) {
  if (!row || typeof row !== 'object') return '—';
  const board = clean(row.board_name) || '项目级';
  const name = clean(row.name) || clean(row.item_key) || '未知物料';
  const shortage = fmtNumber(row.shortage_quantity);
  return board + ' · ' + name + ' 缺 ' + shortage;
}

export function uncoveredSummaryText(uncovered) {
  const rows = Array.isArray(uncovered) ? uncovered : [];
  if (!rows.length) return '没有未覆盖的缺口。';
  const shortage = rows.reduce((sum, row) => sum + (Number(row && row.shortage_quantity) || 0), 0);
  return '有 ' + rows.length + ' 行未被现有库存覆盖，合计缺少 ' + fmtNumber(shortage) + ' 个。';
}

/* ------------------------------------------------------------------------- */
/* 文案：只有成功才出现「已生成」，未知/失败明确说明没有确认                      */
/* ------------------------------------------------------------------------- */

export function pickNotice(outcome, options = {}) {
  const number = clean(options.number);
  const count = Number(options.count) || 0;
  const uncoveredCount = Number(options.uncoveredCount) || 0;
  const shortageCount = Number(options.shortageCount) || 0;
  const replayed = Boolean(options.replayed);
  switch (outcome) {
    case PICK_OUTCOME.SUCCESS: {
      const shortage = shortageCount
        ? '同时生成了 ' + shortageCount + ' 张缺料单。'
        : '';
      if (!number) {
        return {
          tone: 'warn',
          title: '没有生成拣货单',
          text: '本轮差额没有可预占的实物袋，未生成拣货单。' +
            (uncoveredCount ? '缺口 ' + uncoveredCount + ' 行见下方。' : '') + shortage,
        };
      }
      return {
        tone: 'ok',
        title: '已生成拣货单',
        text: '拣货单 ' + number + ' 共 ' + count + ' 行预占' +
          (replayed ? '（服务器按请求号重放，未生成第二张）' : '') +
          '。' + shortage + '到货架扫码确认后才会实际出库。',
      };
    }
    case PICK_OUTCOME.UNKNOWN:
      return {
        tone: 'warn',
        title: '结果未知',
        text:
          '服务器没有返回明确的拣货结果，本次请求可能已生成，也可能没有；本页不会显示已生成。' +
          '请用「原样重试（同一请求号）」重发：服务器若已处理会返回原结果，不会生成第二张。',
      };
    case PICK_OUTCOME.FAILED:
    default:
      return {
        tone: 'error',
        title: '生成失败',
        text: '服务器拒绝了本次拣货请求，未生成拣货单。请按错误提示修正后重新生成。',
      };
  }
}

export function pickToast(outcome, options = {}) {
  const number = clean(options.number);
  switch (outcome) {
    case PICK_OUTCOME.SUCCESS:
      return { tone: 'ok', text: number ? '已生成拣货单：' + number : '拣货请求已处理，未生成拣货单' };
    case PICK_OUTCOME.UNKNOWN:
      return { tone: 'warn', text: '结果未知，可用同一请求号原样重试。' };
    case PICK_OUTCOME.FAILED:
    default:
      return { tone: 'error', text: '生成失败，未创建拣货单。' };
  }
}
