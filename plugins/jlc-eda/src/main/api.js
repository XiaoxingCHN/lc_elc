/**
 * Thin, validating wrappers over the real /lab/api endpoints.
 * Payload shapes mirror business_api_contract.json exactly.
 */

import { ApiError, ERROR_CODES } from '../shared/jsonrpc.js';
import { parseItemKey } from '../shared/codes.js';
import { assertRequestKey } from '../shared/idempotency.js';
import {
  optionalPositiveId,
  optionalText,
  positiveId,
  positiveQuantity,
  requiredText,
  requireItemKey,
  validateIssueLines,
  validateRequisitionRows,
} from '../shared/validate.js';

function clampLimit(value, fallback = 30) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(1, Math.min(200, Math.floor(number)));
}

function stringList(value) {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item)).filter(Boolean);
}

function parameterObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const output = {};
  for (const [key, raw] of Object.entries(value)) {
    const list = Array.isArray(raw) ? raw : [raw];
    const clean = list.map((item) => String(item)).filter((item) => item.length > 0);
    if (clean.length) output[String(key)] = clean;
  }
  return output;
}

export function createLabApi(client) {
  async function search(params = {}) {
    return client.call('/lab/api/eda/catalog/search', {
      query: String(params.query || '').trim(),
      category_id: optionalPositiveId(params.category_id, 'category_id'),
      brands: stringList(params.brands),
      packages: stringList(params.packages),
      parameters: parameterObject(params.parameters),
      stock_only: Boolean(params.stock_only),
      cursor: params.cursor ? String(params.cursor) : null,
      limit: clampLimit(params.limit),
    });
  }

  async function detail(itemKey) {
    return client.call('/lab/api/eda/catalog/detail', { item_key: requireItemKey(itemKey) });
  }

  async function categories() {
    return client.call('/lab/api/eda/catalog/categories', {});
  }

  async function bootstrap() {
    return client.call('/lab/api/eda/bootstrap', {});
  }

  /** 可选领用人；普通操作员只拿到自己，管理员拿到全公司账号。 */
  async function borrowers() {
    return client.call('/lab/api/eda/borrowers', {});
  }

  async function locations() {
    return client.call('/lab/api/eda/inventory/locations', {});
  }

  async function resolveCode(raw) {
    const text = requiredText(raw, 'raw', 2000);
    return client.call('/lab/api/inventory/resolve_code', { raw: text });
  }

  async function receipt(input = {}) {
    const requestKey = assertRequestKey(input.request_key);
    const payload = {
      request_key: requestKey,
      item_key: requireItemKey(input.item_key),
      product_template_id: optionalPositiveId(input.product_template_id, 'product_template_id'),
      location_id: positiveId(input.location_id, 'location_id'),
      quantity: positiveQuantity(input.quantity, 'quantity'),
      supplier_qr: optionalText(input.supplier_qr, 'supplier_qr', 2000),
      note: optionalText(input.note, 'note', 500),
    };
    if (input.trace_code) payload.trace_code = optionalText(input.trace_code, 'trace_code', 128);
    if (input.sn) payload.sn = optionalText(input.sn, 'sn', 128);
    return client.call('/lab/api/inventory/receipt', payload);
  }

  async function issue(input = {}) {
    const requestKey = assertRequestKey(input.request_key);
    const lines = validateIssueLines(input.lines);
    return client.call('/lab/api/eda/inventory/issue', {
      request_key: requestKey,
      borrower_id: positiveId(input.borrower_id, 'borrower_id'),
      project: requiredText(input.project, 'project', 200),
      lines,
      note: optionalText(input.note, 'note', 500),
    });
  }

  async function returnStock(input = {}) {
    const requestKey = assertRequestKey(input.request_key);
    return client.call('/lab/api/inventory/return', {
      request_key: requestKey,
      issue_line_id: positiveId(input.issue_line_id, 'issue_line_id'),
      quantity: positiveQuantity(input.quantity, 'quantity'),
      note: optionalText(input.note, 'note', 500),
    });
  }

  async function issues(params = {}) {
    return client.call('/lab/api/inventory/issues', {
      query: String(params.query || '').trim(),
      outstanding_only: params.outstanding_only !== false,
      cursor: params.cursor ? String(params.cursor) : null,
      limit: clampLimit(params.limit, 50),
    });
  }

  async function history(params = {}) {
    let itemKey = null;
    if (params.item_key) {
      const parsed = parseItemKey(params.item_key);
      if (!parsed.key) {
        throw new ApiError(ERROR_CODES.VALIDATION_ERROR, 'history.item_key 无效。');
      }
      itemKey = parsed.key;
    }
    return client.call('/lab/api/inventory/history', {
      item_key: itemKey,
      bag_id: optionalPositiveId(params.bag_id, 'bag_id'),
      cursor: params.cursor ? String(params.cursor) : null,
      limit: clampLimit(params.limit, 50),
    });
  }

  async function equivalents(lines, limitPerLine = 5) {
    return client.call('/lab/api/eda/catalog/equivalents', {
      lines: (Array.isArray(lines) ? lines : []).map((line) => {
        const out = {
          item_key: String((line && line.item_key) || ''),
          quantity: Number(line && line.quantity) || 0,
        };
        // name / footprint 必须一起发：资料库里没有这个 C 编号时，
        // 服务端要靠「值 + 封装」去实验室库存找候选。漏了这两个字段，
        // 所有未采集编号都只会返回空候选。
        const name = String((line && line.name) || '').trim();
        if (name) out.name = name;
        const footprint = String((line && line.footprint) || '').trim();
        if (footprint) out.footprint = footprint;
        return out;
      }).filter((line) => line.item_key),
      limit_per_line: limitPerLine,
    }, { timeoutMs: 50000 });
  }

  /** 无 C 编号器件的「值 + 封装」批量检索。只返回候选，不自动合并。 */
  async function valueMatch(queries, limit = 3) {
    return client.call('/lab/api/eda/catalog/value_match', {
      queries: (Array.isArray(queries) ? queries : [])
        .map((q) => String(q || '').trim())
        .filter(Boolean),
      limit,
    });
  }

  /* ------------------------------------------------------------------ */
  /* 项目用料（P0）                                                       */
  /* ------------------------------------------------------------------ */

  /*
   * 路径说明（重要）：
   * P0 契约里的通用入口是 `/lab/api/projects/*` 与 `/lab/api/requisitions/*`，
   * 但 `lab_workflow` 的控制器是 `auth='user'`（Cookie 会话）。EDA 插件按设计
   * 只能带 `Authorization: bearer`（Cookie 是 Fetch 禁止头），因此这里调用
   * `lab_eda` 的 bearer 包装端点。服务端需在 `lab_eda` 暴露这两个路由，转发到
   * 对应的 `lab.workflow.common` 项目用料方法。确认服务端最终路由后，只需改
   * 下面两个常量即可切换到通用路径。
   */
  const PROJECTS_LIST_PATH = '/lab/api/eda/projects/list';
  const REQUISITION_SUBMIT_PATH = '/lab/api/eda/requisitions/submit';

  /**
   * 当前账号可见的项目列表。服务端按记录规则过滤，插件不做权限推断。
   *
   * 返回数据形如 `{projects: [{project_id, name, ...}], next_cursor}`；
   * 插件把 project_id 归一为 id，也容忍直接返回数组的等价写法。
   */
  async function projectsList(params = {}) {
    const payload = {
      query: String(params.query || '').trim(),
      limit: clampLimit(params.limit, 100),
    };
    if (params.cursor) payload.cursor = String(params.cursor);
    return client.call(PROJECTS_LIST_PATH, payload);
  }

  /**
   * 提交一张用料单。只提交已冻结的 BOM 行快照与请求号；服务端负责
   * `request_key + 公司 + 内容` 幂等与 `qty_per_set × sets` 计算。
   *
   * 同样走 EDA bearer 包装端点（见上方路径说明）。
   */
  async function requisitionSubmit(input = {}) {
    const requestKey = assertRequestKey(input.request_key);
    const payload = {
      sets: positiveId(input.sets, 'sets'),
      rows: validateRequisitionRows(input.rows),
      source: 'eda',
      source_ref: requiredText(input.source_ref, 'source_ref', 200),
      snapshot_hash: requiredText(input.snapshot_hash, 'snapshot_hash', 128),
      request_key: requestKey,
    };
    if (input.project_id) payload.project_id = positiveId(input.project_id, 'project_id');
    else payload.project_name = requiredText(input.project_name, 'project_name', 200);
    const borrowerId = optionalPositiveId(input.borrower_id, 'borrower_id');
    if (borrowerId) payload.borrower_id = borrowerId;
    const note = optionalText(input.note, 'note', 500);
    if (note) payload.note = note;
    return client.call(REQUISITION_SUBMIT_PATH, payload);
  }

  return {
    search, detail, categories, equivalents, valueMatch, bootstrap, borrowers,
    locations, issue, projectsList, requisitionSubmit,
  };
}
