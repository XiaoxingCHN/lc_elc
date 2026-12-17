/**
 * Thin, validating wrappers over the real /lab/api endpoints.
 * Payload shapes mirror business_api_contract.json exactly.
 */

import { ApiError, ERROR_CODES } from '../shared/jsonrpc.js';
import { parseItemKey } from '../shared/codes.js';
import { assertRequestKey } from '../shared/idempotency.js';
import { normalizeDirection, normalizeMode } from '../shared/picks.js';
import { base64ToBytes } from '../shared/assets.js';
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

const ASSET_KINDS = Object.freeze([
  'project_archive', 'bom_csv', 'pnp_csv', 'pcb_pdf', 'ibom_html', 'thumbnail', 'other',
]);

/** Large archives need more than the 20s default transport timeout. */
const ASSET_UPLOAD_TIMEOUT_MS = 180000;

function assetKind(value, required) {
  const text = String(value ?? '').trim();
  if (!text) {
    if (!required) return null;
    throw new ApiError(ERROR_CODES.VALIDATION_ERROR, '「kind」不能为空。', {
      fields: { kind: 'required' },
    });
  }
  if (!ASSET_KINDS.includes(text)) {
    throw new ApiError(ERROR_CODES.VALIDATION_ERROR, '资料类型无效：' + text + '。', {
      fields: { kind: 'invalid' },
    });
  }
  return text;
}

function requireUploadFile(file) {
  if (!file || typeof file !== 'object' || typeof file.name !== 'string' || !file.name.trim()) {
    throw new ApiError(ERROR_CODES.VALIDATION_ERROR, '请选择要上传的文件。', {
      fields: { file: 'required' },
    });
  }
  return file;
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
  async function projectsCreate(input = {}) {
    return client.call('/lab/api/eda/projects/create', {
      name: requiredText(input.name, 'name', 200),
      description: optionalText(input.description, 'description', 2000),
    });
  }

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

  /* ------------------------------------------------------------------ */
  /* 项目子板 + 拣货单（软预占）                                          */
  /* ------------------------------------------------------------------ */

  /**
   * 项目子板列表：`{project_id, project_name, boards:[{board_id,name,code,multiplier,...}]}`。
   * 子板是可选维度；不传 board_id 时服务端按项目级 BOM 计算。
   */
  async function projectsBoards(projectId) {
    return client.call('/lab/api/eda/projects/boards', {
      project_id: positiveId(projectId, 'project_id'),
    });
  }

  /**
   * 建立一个子板。只用于「同步工程资料」时 EDA 板卡在服务器项目里还没有
   * 对应子板的情况；调用前必须由操作员确认，插件不自动建板。
   */
  async function projectsBoardCreate(input = {}) {
    const payload = {
      project_id: positiveId(input.project_id, 'project_id'),
      name: requiredText(input.name, 'name', 200),
    };
    const code = optionalText(input.code, 'code', 200);
    if (code) payload.code = code;
    const note = optionalText(input.note, 'note', 2000);
    if (note) payload.note = note;
    const multiplier = optionalPositiveId(input.multiplier, 'multiplier');
    if (multiplier) payload.multiplier = multiplier;
    return client.call('/lab/api/eda/projects/board_create', payload);
  }

  /**
   * 生成软预占拣货单（`refill` 只补差额，`whole` 对未覆盖部分另建缺料单）。
   *
   * 仅生成单据，不扣库存；`channel` 固定为 `eda`，与其他 EDA 写入一致。
   * 结果未知时调用方必须用同一 `request_key` 原样重试。
   */
  async function picksDispatch(input = {}) {
    const requestKey = assertRequestKey(input.request_key);
    const payload = {
      request_key: requestKey,
      project_id: positiveId(input.project_id, 'project_id'),
      direction: normalizeDirection(input.direction),
      mode: normalizeMode(input.mode),
      channel: 'eda',
    };
    const boardId = optionalPositiveId(input.board_id, 'board_id');
    if (boardId) payload.board_id = boardId;
    const borrowerId = optionalPositiveId(input.borrower_id, 'borrower_id');
    if (borrowerId) payload.borrower_id = borrowerId;
    const sourceRef = optionalText(input.source_ref, 'source_ref', 200);
    if (sourceRef) payload.source_ref = sourceRef;
    const note = optionalText(input.note, 'note', 500);
    if (note) payload.note = note;
    return client.call('/lab/api/eda/picks/dispatch', payload);
  }

  async function picksList(params = {}) {
    return client.call('/lab/api/eda/picks/list', {
      state: params.state ? String(params.state) : null,
      channel: params.channel ? String(params.channel) : null,
      mine: Boolean(params.mine),
      cursor: params.cursor ? String(params.cursor) : null,
      limit: clampLimit(params.limit),
    });
  }

  async function picksDetail(params = {}) {
    return client.call('/lab/api/eda/picks/detail', {
      pick_order_id: positiveId(params.pick_order_id, 'pick_order_id'),
    });
  }

  async function picksCancel(params = {}) {
    return client.call('/lab/api/eda/picks/cancel', {
      pick_order_id: positiveId(params.pick_order_id, 'pick_order_id'),
    });
  }

  /* ------------------------------------------------------------------ */
  /* 工程资料（multipart 上传 + bearer 列表/详情）                        */
  /* ------------------------------------------------------------------ */

  /**
   * Upload one project asset. ``file`` must be a File-like object with a
   * ``name``; the filename is passed to FormData explicitly so the server
   * keeps the original name (not a generic "blob").
   */
  async function projectAssetUpload(input = {}) {
    // The panel (and the bridge) use camelCase; the contract is snake_case.
    if (input.project_id === undefined && input.projectId !== undefined) input = Object.assign({}, input, { project_id: input.projectId });
    if (input.board_id === undefined && input.boardId !== undefined) input = Object.assign({}, input, { board_id: input.boardId });
    if (input.eda_project_uuid === undefined && input.edaProjectUuid !== undefined) input = Object.assign({}, input, { eda_project_uuid: input.edaProjectUuid });
    if (input.eda_board_uuid === undefined && input.edaBoardUuid !== undefined) input = Object.assign({}, input, { eda_board_uuid: input.edaBoardUuid });
    const projectId = positiveId(input.project_id, 'project_id');
    const boardId = optionalPositiveId(input.board_id, 'board_id');
    const kind = assetKind(input.kind, true);
    // Either a real File (web/manual callers) or the JSON descriptor the panel
    // sends across the bridge: {name, type, base64}.
    let file = input.file;
    if (!file && input.base64 !== undefined) {
      file = { name: String(input.name || 'file'), type: String(input.type || 'application/octet-stream'), base64: input.base64 };
    }
    file = requireUploadFile(file);
    // The bridge is JSON-only, so EDA-side files arrive as base64. Rebuild a
    // File here: the transport needs a real Blob for multipart encoding.
    if (!(typeof Blob === 'function' && file instanceof Blob)) {
      const bytes = base64ToBytes(file.base64);
      if (!bytes.byteLength) {
        throw new ApiError(ERROR_CODES.VALIDATION_ERROR, '文件内容为空。', {
          fields: { file: 'required' },
        });
      }
      file = new File([bytes], file.name, { type: file.type || 'application/octet-stream' });
    }
    const edaProjectUuid = optionalText(input.eda_project_uuid, 'eda_project_uuid', 64);
    const edaBoardUuid = optionalText(input.eda_board_uuid, 'eda_board_uuid', 64);
    const note = optionalText(input.note, 'note', 2000);

    const FormDataImpl = globalThis.FormData;
    if (typeof FormDataImpl !== 'function') {
      throw new ApiError(ERROR_CODES.CONFIG, '当前环境不支持 multipart/form-data 上传。');
    }
    const form = new FormDataImpl();
    form.append('project_id', String(projectId));
    if (boardId) form.append('board_id', String(boardId));
    form.append('kind', kind);
    form.append('file', file, file.name);
    form.append('eda_project_uuid', edaProjectUuid);
    form.append('eda_board_uuid', edaBoardUuid);
    form.append('note', note);

    if (!client || typeof client.upload !== 'function') {
      throw new ApiError(ERROR_CODES.EXTERNAL_INTERACTION_DISABLED, '接口客户端不支持文件上传。');
    }
    return client.upload('/lab/api/eda/projects/assets', form, {
      timeoutMs: input.timeoutMs || ASSET_UPLOAD_TIMEOUT_MS,
    });
  }

  async function projectAssetsList(input = {}) {
    const params = { project_id: positiveId(input.projectId, 'project_id') };
    const boardId = optionalPositiveId(input.boardId, 'board_id');
    if (boardId) params.board_id = boardId;
    const kind = assetKind(input.kind, false);
    if (kind) params.kind = kind;
    return client.call('/lab/api/eda/projects/assets/list', params);
  }

  async function projectAssetDetail(input = {}) {
    return client.call('/lab/api/eda/projects/assets/detail', {
      asset_id: positiveId(input.assetId, 'asset_id'),
      content: Boolean(input.content),
    });
  }

  /**
   * 保存子板 iBOM 板图（仅绑定已有子板，绝不自动建板）。
   */
  async function saveBoardIbom(input = {}) {
    if (!input.ibom || typeof input.ibom !== 'object' || Array.isArray(input.ibom)) {
      throw new ApiError(ERROR_CODES.VALIDATION_ERROR, '缺少有效的 ibom 对象。', {
        fields: { ibom: 'required' },
      });
    }
    const payload = {
      board_id: positiveId(input.board_id ?? input.boardId, 'board_id'),
      ibom: input.ibom,
    };
    const projectId = optionalPositiveId(input.project_id ?? input.projectId, 'project_id');
    if (projectId) payload.project_id = projectId;
    if (Array.isArray(input.import_bom_lines) && input.import_bom_lines.length > 0) {
      payload.import_bom_lines = input.import_bom_lines;
    }
    return client.call('/lab/api/eda/projects/board/ibom_save', payload);
  }

  /**
   * 查询已有子板 iBOM 同步摘要与更新时间。
   */
  async function getBoardIbom(input = {}) {
    const payload = {
      board_id: positiveId(input.board_id ?? input.boardId, 'board_id'),
      include_layout: Boolean(input.include_layout ?? input.includeLayout),
    };
    const projectId = optionalPositiveId(input.project_id ?? input.projectId, 'project_id');
    if (projectId) payload.project_id = projectId;
    return client.call('/lab/api/eda/projects/board/ibom_get', payload);
  }

  /**
   * 查询器件团队笔记（只读，按 item_key / catalog_code / product_tmpl_id）。
   */
  async function getCatalogNotes(input = {}) {
    const payload = {
      limit: clampLimit(input.limit, 50),
    };
    const itemKey = optionalText(input.item_key ?? input.itemKey, 'item_key', 128);
    if (itemKey) payload.item_key = requireItemKey(itemKey);
    const rawCode = optionalText(input.catalog_code ?? input.catalogCode, 'catalog_code', 64);
    if (rawCode) {
      const parsed = parseItemKey(rawCode);
      if (parsed && parsed.kind === 'lcsc' && parsed.value) {
        payload.catalog_code = parsed.value;
      } else {
        throw new ApiError(ERROR_CODES.VALIDATION_ERROR, '非法的立创编号。', {
          fields: { catalog_code: 'invalid' },
        });
      }
    }
    const tmplId = optionalPositiveId(input.product_tmpl_id ?? input.productTemplateId, 'product_tmpl_id');
    if (tmplId) payload.product_tmpl_id = tmplId;
    const kind = optionalText(input.kind, 'kind', 32);
    if (kind) payload.kind = kind;

    if (!payload.item_key && !payload.catalog_code && !payload.product_tmpl_id) {
      throw new ApiError(ERROR_CODES.VALIDATION_ERROR, '缺少查询器件标识（item_key / catalog_code / product_tmpl_id）。', {
        fields: { item_key: 'required' },
      });
    }
    return client.call('/lab/api/eda/catalog/notes/list', payload);
  }

  return {
    search, detail, categories, equivalents, valueMatch, getCatalogNotes,
    bootstrap, borrowers,
    locations, issue, projectsCreate, projectsList, projectsBoards,
    projectsBoardCreate,
    saveBoardIbom, getBoardIbom,
    requisitionSubmit, picksDispatch, picksList, picksDetail, picksCancel,
    projectAssetUpload, projectAssetsList, projectAssetDetail,
  };
}
