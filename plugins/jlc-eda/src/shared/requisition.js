/**
 * 项目用料（P0）：把已确认的 BOM 行冻结成一张用料单请求，并给出可重试的四态结果。
 *
 * 设计边界（见 docs/requirements/PROJECT_MATERIALS_P0_CONTRACT.md）：
 *   - 只提交**设计需要**的物料，绝不自动替换、自动选项目；
 *   - 只提交有 C 编号的行（无编号又没有明确本地档案的行服务端会拒绝）；
 *   - 请求号只生成一次；结果未知时用同一请求号重试，服务端按幂等键返回原单；
 *   - 本模块只做纯逻辑，不触碰 DOM / 网络，便于在 Node 里单测。
 *
 * 与 outbound.js 共用 shared/idempotency.js 的草稿生命周期，不再另造状态机。
 */

import { ApiError, ERROR_CODES } from './jsonrpc.js';
import { createDraft, defaultKeyFactory } from './idempotency.js';
import { requiredText, validateRequisitionRows } from './validate.js';

export const REQUISITION_SOURCE = 'eda';

export const REQUISITION_OUTCOME = Object.freeze({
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

function substituteLabel(substitute) {
  if (!substitute) return '';
  return clean(substitute.sn) || clean(substitute.catalog_code) || clean(substitute.item_key);
}

/**
 * 把 BOM 对比行转换成 `/lab/api/requisitions/submit` 的 `rows[]`。
 *
 * 每行的 `need` 是「单套（1 块板）」用量，因此直接作为 `qty_per_set`；
 * 总需求由服务端按 `qty_per_set × sets` 计算，客户端不预先乘套数。
 *
 * 替代料绝不改写 `item_key`：用料单是设计需求，换料是发料环节的判断。
 * 若操作员在对比表里明确选了替代料（row.substitute），只在 `substitute_note`
 * 里留痕，供仓管与追溯参考，不改变所申请的物料身份。
 */
export function buildRequisitionRows(bomRows) {
  const rows = [];
  const skipped = [];
  let index = 0;
  for (const raw of Array.isArray(bomRows) ? bomRows : []) {
    index += 1;
    if (!raw || typeof raw !== 'object') continue;
    const code = clean(raw.code);
    if (!code) {
      skipped.push({
        reason: 'no_item_key',
        name: clean(raw.name) || clean(raw.mpn),
        qty_per_set: Number(raw.need) || 0,
        designators: Array.isArray(raw.designators) ? raw.designators.slice() : [],
      });
      continue;
    }
    const qty = Number(raw.need);
    if (!Number.isFinite(qty) || qty <= 0) {
      skipped.push({
        reason: 'no_quantity',
        name: clean(raw.name) || clean(raw.mpn),
        qty_per_set: Number.isFinite(qty) ? qty : 0,
        designators: Array.isArray(raw.designators) ? raw.designators.slice() : [],
      });
      continue;
    }
    const row = {
      item_key: clean(raw.itemKey) || 'lcsc:' + code,
      qty_per_set: qty,
      catalog_code: code,
      source_row: Number(raw.source_row) > 0 ? Number(raw.source_row) : index,
    };
    const name = clean(raw.name);
    if (name) row.name = name;
    const mpn = clean(raw.mpn);
    if (mpn) row.mpn = mpn;
    const pkg = clean(raw.footprint) || clean(raw.package);
    if (pkg) row.package = pkg;
    const designators = (Array.isArray(raw.designators) ? raw.designators : [])
      .map((value) => clean(value))
      .filter(Boolean);
    if (designators.length) row.designators = designators.join(',');
    if (raw.substitute) {
      const to = substituteLabel(raw.substitute);
      if (to) row.substitute_note = '设计 ' + code + ' 可替代为 ' + to;
    }
    rows.push(row);
  }
  return { rows, skipped };
}

/* ------------------------------------------------------------------------- */
/* 稳定快照哈希（版本号）：只依赖行内容，与套数无关                              */
/* ------------------------------------------------------------------------- */

function fnv1a(str, seed) {
  let hash = seed >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function hex8(value) {
  return (value >>> 0).toString(16).padStart(8, '0');
}

/**
 * 快照哈希：同样的 BOM 内容得到同样的字符串，用于服务端「相同 hash 复用版本」。
 *
 * 这不是密码学校验，只是版本判定线索；服务端会按自己的口径重新核算并持久化。
 * 采用两路 FNV-1a 拼成 16 位十六进制，避免单 32 位在小规模行集上的碰撞。
 */
export function snapshotHash(rows) {
  const canonical = (Array.isArray(rows) ? rows : [])
    .map((row) => [
      clean(row && row.item_key),
      Number(row && row.qty_per_set) || 0,
      clean(row && row.catalog_code),
    ])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const text = JSON.stringify(canonical);
  const a = fnv1a(text, 0x811c9dc5);
  const b = fnv1a(text, 0x84222325);
  return 'snap-' + hex8(a) + hex8(b);
}

/** 从一次 BOM 读取结果推导来源标识（EDA 工程/图页 + 导出方式）。 */
export function defaultSourceRef(scan) {
  const source = clean(scan && (scan.source || scan.scope)) || 'eda';
  const provider = clean(scan && scan.provider);
  return ('eda:' + source + (provider ? ':' + provider : '')).slice(0, 200);
}

/* ------------------------------------------------------------------------- */
/* 冻结一次提交（项目 + 套数 + 行快照 + 唯一请求号）                            */
/* ------------------------------------------------------------------------- */

function normalizeProject(input) {
  const projectId = Number(input && input.projectId);
  if (Number.isInteger(projectId) && projectId > 0) {
    return { project_id: projectId, project_name: null };
  }
  const name = clean(input && input.projectName);
  if (!name) {
    throw new ApiError(ERROR_CODES.VALIDATION_ERROR, '请选择项目，或填写新项目名称。', {
      fields: { project_id: 'required' },
    });
  }
  if (name.length > 200) {
    throw new ApiError(ERROR_CODES.VALIDATION_ERROR, '项目名称不能超过 200 个字符。', {
      fields: { project_name: 'too_long' },
    });
  }
  return { project_id: null, project_name: name };
}

/**
 * 绑定一次性提交动作。请求号在冻结时生成一次，此后任何重试必须原样复用。
 */
export function freezeRequisitionAttempt(input, keyFactory = defaultKeyFactory) {
  const sets = Number(input && input.sets);
  if (!Number.isInteger(sets) || sets <= 0) {
    throw new ApiError(ERROR_CODES.VALIDATION_ERROR, '套数必须是大于 0 的整数。', {
      fields: { sets: 'positive_integer_required' },
    });
  }
  const rows = validateRequisitionRows(input && input.rows);
  const project = normalizeProject(input);
  const source = REQUISITION_SOURCE;
  const sourceRef = requiredText(input && input.sourceRef, 'source_ref', 200);
  const hash = snapshotHash(rows);

  const payload = {
    sets,
    rows,
    source,
    source_ref: sourceRef,
    snapshot_hash: hash,
  };
  if (project.project_id) payload.project_id = project.project_id;
  else payload.project_name = project.project_name;
  const borrowerId = Number(input && input.borrowerId);
  if (Number.isInteger(borrowerId) && borrowerId > 0) payload.borrower_id = borrowerId;
  const note = clean(input && input.note);
  if (note) payload.note = note.slice(0, 500);

  return {
    sets,
    project_id: project.project_id,
    project_name: project.project_name,
    rows,
    source,
    source_ref: sourceRef,
    snapshot_hash: hash,
    borrower_id: payload.borrower_id || null,
    note: payload.note || '',
    draft: createDraft('requisitions.submit', payload, keyFactory),
  };
}

/** 请求参数：草稿里冻结的内容 + 本次请求号（重试时同一 key）。 */
export function requisitionRequestParams(attempt) {
  const params = {
    sets: attempt.sets,
    rows: attempt.rows,
    source: attempt.source,
    source_ref: attempt.source_ref,
    snapshot_hash: attempt.snapshot_hash,
    request_key: attempt.draft.key,
  };
  if (attempt.project_id) params.project_id = attempt.project_id;
  else params.project_name = attempt.project_name;
  if (attempt.borrower_id) params.borrower_id = attempt.borrower_id;
  if (attempt.note) params.note = attempt.note;
  return params;
}

/** 从返回数据里取出用料单对象（兼容 `{requisition}` 与「数据本身就是单据」）。 */
export function requisitionOf(response) {
  if (!response || typeof response !== 'object') return null;
  if (response.requisition && typeof response.requisition === 'object') return response.requisition;
  if (response.name || response.number || response.id) return response;
  return null;
}

export function requisitionNumber(response) {
  const req = requisitionOf(response);
  if (!req) return '';
  return clean(req.name) || clean(req.number) || clean(req.requisition_no);
}

/**
 * 成功与否只看「是否拿到一张用料单」。业务错误已经被 jsonrpc 层抛成 ApiError，
 * 所以这里拿到对象但没单号 → 视为结果未知，绝不当作成功。
 */
export function classifyRequisitionResponse(response) {
  return requisitionOf(response) ? REQUISITION_OUTCOME.SUCCESS : REQUISITION_OUTCOME.UNKNOWN;
}

/** 抛出的错误分类：可能已送达 → 未知；确定被拒 → 失败。 */
export function classifyRequisitionError(error) {
  if (!error) return REQUISITION_OUTCOME.FAILED;
  if (error.mayHaveBeenSent) return REQUISITION_OUTCOME.UNKNOWN;
  const code = String(error.code || '').toUpperCase();
  if (AMBIGUOUS_ERROR_CODES.has(code)) return REQUISITION_OUTCOME.UNKNOWN;
  return REQUISITION_OUTCOME.FAILED;
}

/* ------------------------------------------------------------------------- */
/* 文案：只有成功才出现「已提交」，未知/失败明确说明没有确认                      */
/* ------------------------------------------------------------------------- */

export function requisitionNotice(outcome, options = {}) {
  const number = clean(options.number);
  const status = clean(options.status);
  const count = Number(options.count) || 0;
  const replayed = Boolean(options.replayed);
  switch (outcome) {
    case REQUISITION_OUTCOME.SUCCESS: {
      const head = number ? '用料单 ' + number : '用料单';
      const stateText = status ? '（状态 ' + status + '）' : '';
      return {
        tone: 'ok',
        title: '已提交',
        text:
          head + ' 已提交' + stateText + '，共 ' + count + ' 行。' +
          (replayed ? '（服务器按请求号重放，未产生第二张单）' : '') +
          '可在库存账号的「我的用料单」查看进度。',
      };
    }
    case REQUISITION_OUTCOME.UNKNOWN:
      return {
        tone: 'warn',
        title: '结果未知',
        text:
          '服务器没有返回明确的用料单，本次提交可能已创建，也可能没有；本页不会显示已提交。' +
          '请用「原样重试（同一请求号）」重发：服务器若已创建会返回原单号，不会生成第二张。',
      };
    case REQUISITION_OUTCOME.FAILED:
    default:
      return {
        tone: 'error',
        title: '提交失败',
        text: '服务器拒绝了本次提交，未创建用料单。请按错误提示修正后重新提交。',
      };
  }
}

export function requisitionToast(outcome, options = {}) {
  const number = clean(options.number);
  switch (outcome) {
    case REQUISITION_OUTCOME.SUCCESS:
      return { tone: 'ok', text: number ? '用料单已提交：' + number : '用料单已提交' };
    case REQUISITION_OUTCOME.UNKNOWN:
      return { tone: 'warn', text: '结果未知，可用同一请求号原样重试。' };
    case REQUISITION_OUTCOME.FAILED:
    default:
      return { tone: 'error', text: '提交失败，未创建用料单。' };
  }
}
