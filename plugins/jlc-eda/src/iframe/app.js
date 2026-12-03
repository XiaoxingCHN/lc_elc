import { createBridge, readPanelPayload, readUserConfig, writeUserConfig } from './bridge-client.js';
import { beginSubmit, markSuccess, markFailure } from '../shared/idempotency.js';
import {
  groupBom,
  compareLine,
  summarize,
  bomTsv,
  bagTraceSummary,
  equivalentsRequestLines,
  groupUnmappedByValue,
  attachValueMatches,
  pickValueCandidate,
  valueSubstituteLines,
  valueSubstitutionNote,
  attachEquivalents,
  substituteLines,
  substitutionNote,
  BOM_STATUS,
} from '../shared/bom.js';
import {
  applyPcbReadFailure,
  defaultPcbUuid,
  pcbOptionLabel,
  preparePcbBom,
  sortPcbs,
} from '../shared/pcb.js';
import {
  OUTBOUND_OUTCOME,
  freezeOutboundAttempt,
  outboundRequestParams,
  classifyOutboundResponse,
  classifyOutboundError,
  outboundNotice,
  outboundToast,
} from '../shared/outbound.js';
import {
  bagAvailableQuantity,
  bagLocationName,
  bagLotName,
  issueBagName,
  issueBorrowerName,
  locationSummary,
} from '../shared/detail.js';
import {
  REQUISITION_OUTCOME,
  buildRequisitionRows,
  defaultSourceRef,
  freezeRequisitionAttempt,
  requisitionRequestParams,
  classifyRequisitionResponse,
  classifyRequisitionError,
  requisitionNotice,
  requisitionToast,
  requisitionOf,
  requisitionNumber,
} from '../shared/requisition.js';
import {
  ASSET_KIND_LABELS,
  archiveFileName,
  assetResultText,
  base64ToBytes,
  bomCsv,
  bomFileName,
  matchBoard,
  pdfFileName,
  pnpCsv,
  pnpFileName,
  summarizeAssets,
  textToBase64,
} from '../shared/assets.js';
import {
  PICK_OUTCOME,
  directionLabel,
  modeLabel,
  freezePickAttempt,
  pickRequestParams,
  classifyPickResponse,
  classifyPickError,
  pickNotice,
  pickToast,
  pickOrderNumber,
  pickOrderExpiresAt,
  pickOrderState,
  pickLines,
  uncoveredRows,
  shortageNumbers,
  uncoveredSummaryText,
} from '../shared/picks.js';

const VERSION = '4.5.6';

const TABS = [
  { id: 'inventory', label: '器件库' },
  { id: 'bom', label: '原理图库存' },
  { id: 'materials', label: '项目用料' },
  { id: 'settings', label: '连接设置' },
  { id: 'diagnostics', label: '诊断' },
];

const ERROR_HINTS = {
  SESSION_REQUIRED: '请先到「连接设置」填入 EDA 密钥并保存。',
  SESSION_EXPIRED: 'EDA 密钥无效、已过期或已被吊销。请向库存管理员索取新密钥后在「连接设置」重新保存。',
  SESSION_COOKIE_UNAVAILABLE:
    '没有读到有效的 EDA 密钥。请在「连接设置」重新粘贴密钥并保存；密钥由库存管理员发放。',
  INVALID_CREDENTIALS:
    '密钥被服务器拒绝。请确认复制完整（形如 eda_…），或请管理员重新发放。',
  NETWORK_OR_CORS:
    '无法连接服务器。请检查「连接设置」里的服务器地址和本机网络；本插件不需要安装额外程序。',
  FORBIDDEN: '当前账号缺少 lab 权限组（user/operator/manager），请联系库存管理员。',
  AMBIGUOUS_MATERIAL: '同一 C 编号有多个实验室档案，请明确选择 SN；插件不会自动取第一个。',
  CONFLICT: '请求号已用于不同内容。请确认当前表单后重新提交（插件会生成新请求号）。',
  TIMEOUT_AMBIGUOUS: '请求超时，服务器可能已处理。写操作请使用同一请求号重试，服务端会按幂等键返回原结果。',
  EXTERNAL_INTERACTION_DISABLED: '请在 EDA 扩展管理器中启用本扩展的「外部交互」权限。',
  RELAY_AUTH: '这是旧版本遗留的提示，当前插件不使用配对码。请检查「连接设置」中的 EDA 密钥。',
  RELAY_UNAVAILABLE: '这是旧版本遗留的提示，当前插件不需要本机程序。请检查「连接设置」中的服务器地址。',
  NOT_FOUND: '服务器没有找到该对象，请刷新后重试。',
  VALIDATION_ERROR: '请按提示修正输入。',
  HTTP: '服务器返回了异常状态，请查看诊断日志。',
  PARSE: '服务器响应不是预期 JSON，请检查地址、数据库和反向代理。',
  UNEXPECTED_ENVELOPE: '接口返回结构异常，请把诊断日志交给管理员。',
  BRIDGE: '面板与扩展主模块通信失败，请从 EDA 菜单重新打开面板。',
  TIMEOUT:
    '扩展主模块在限定时间内没有返回。常见原因：EDA 正在等待某个对话框、当前编辑器不支持该操作，或读取工程 BOM 超时。请重新点击一次；BOM 页签会自动改用原理图读取。',
  EDA_CONTEXT: '当前 EDA 环境不支持该操作，请在原理图编辑器中重试。',
};

/**
 * BOM one-click outbound state. `attempt` is the immutable, key-bound action
 * (confirmed bags + borrower + project); it survives an UNKNOWN result so the
 * operator can retry with the SAME request key.
 */
const PENDING_OUTBOUND_KEY = 'lab_eda_pending_outbound';

/** The identity a pending record belongs to: one server, one signed-in user. */
function outboundScope() {
  return {
    serverUrl: String((state.settings && state.settings.serverUrl) || ''),
    uid: state.session && state.session.uid ? Number(state.session.uid) : null,
  };
}

/**
 * Reads the unresolved attempt saved by a previous panel session.
 *
 * A record from ANOTHER account or server is ignored: replaying somebody
 * else's request key would either fail or, worse, act under the wrong identity.
 */
function loadPendingOutbound() {
  const saved = readUserConfig(PENDING_OUTBOUND_KEY);
  if (!saved || typeof saved !== 'object' || !saved.attempt || !saved.requestKey) return null;
  if (!saved.attempt.draft || saved.attempt.draft.key !== saved.requestKey) return null;
  const scope = outboundScope();
  if (saved.serverUrl !== scope.serverUrl || Number(saved.uid) !== Number(scope.uid)) return null;
  return saved;
}

/** Saves (or clears) the unresolved attempt for the current identity. */
function savePendingOutbound(value) {
  if (!value) {
    state.bom.pending = null;
    writeUserConfig(PENDING_OUTBOUND_KEY, null);
    return;
  }
  const scope = outboundScope();
  const record = {
    serverUrl: scope.serverUrl,
    uid: scope.uid,
    requestKey: value.requestKey,
    savedAt: new Date().toISOString(),
    borrowerId: value.attempt && value.attempt.borrower_id,
    project: value.attempt && value.attempt.project,
    attempt: value.attempt,
  };
  state.bom.pending = record;
  writeUserConfig(PENDING_OUTBOUND_KEY, record);
}

/**
 * 项目用料：结果未知的用料单提交。与出库未决锁同源（服务器 + 用户隔离），
 * 保存的是同一请求号，重开面板后仍能原样重试。
 */
const PENDING_REQUISITION_KEY = 'lab_eda_pending_requisition';

function loadPendingRequisition() {
  const saved = readUserConfig(PENDING_REQUISITION_KEY);
  if (!saved || typeof saved !== 'object' || !saved.attempt || !saved.requestKey) return null;
  if (!saved.attempt.draft || saved.attempt.draft.key !== saved.requestKey) return null;
  const scope = outboundScope();
  if (saved.serverUrl !== scope.serverUrl || Number(saved.uid) !== Number(scope.uid)) return null;
  return saved;
}

function savePendingRequisition(value) {
  if (!value) {
    state.materials.pending = null;
    writeUserConfig(PENDING_REQUISITION_KEY, null);
    return;
  }
  const scope = outboundScope();
  const record = {
    serverUrl: scope.serverUrl,
    uid: scope.uid,
    requestKey: value.requestKey,
    savedAt: new Date().toISOString(),
    projectName: value.attempt && (value.attempt.project_name || value.attempt.project_id),
    sets: value.attempt && value.attempt.sets,
    attempt: value.attempt,
  };
  state.materials.pending = record;
  writeUserConfig(PENDING_REQUISITION_KEY, record);
}

/**
 * 拣货单：结果未知的 dispatch。与用料单未决锁同源（服务器 + 用户隔离），
 * 保存同一请求号，重开面板后仍能原样重试，绝不自动重发。
 */
const PENDING_PICK_KEY = 'lab_eda_pending_pick';

function loadPendingPick() {
  const saved = readUserConfig(PENDING_PICK_KEY);
  if (!saved || typeof saved !== 'object' || !saved.attempt || !saved.requestKey) return null;
  if (!saved.attempt.draft || saved.attempt.draft.key !== saved.requestKey) return null;
  const scope = outboundScope();
  if (saved.serverUrl !== scope.serverUrl || Number(saved.uid) !== Number(scope.uid)) return null;
  return saved;
}

function savePendingPick(value) {
  if (!value) {
    state.materials.pickPending = null;
    writeUserConfig(PENDING_PICK_KEY, null);
    return;
  }
  const scope = outboundScope();
  const record = {
    serverUrl: scope.serverUrl,
    uid: scope.uid,
    requestKey: value.requestKey,
    savedAt: new Date().toISOString(),
    projectId: value.attempt && value.attempt.project_id,
    direction: value.attempt && value.attempt.direction,
    mode: value.attempt && value.attempt.mode,
    attempt: value.attempt,
  };
  state.materials.pickPending = record;
  writeUserConfig(PENDING_PICK_KEY, record);
}

/** Reset the in-page requisition draft after the BOM content changes. An
 * unresolved (`pending`) submission is kept: only its original key can retry. */
function resetMaterialsDraft() {
  const materials = state.materials;
  materials.attempt = null;
  materials.result = null;
  materials.outcome = null;
  materials.notice = null;
  materials.error = null;
}

/**
 * Drop everything that belonged to the previous server/account after a token
 * change or logout. The pending record is re-read through the new identity's
 * scope, so another user's request key can never be replayed here.
 */
function resetMaterialsForAccount() {
  const materials = state.materials;
  materials.projects = [];
  materials.projectsLoaded = false;
  materials.projectsError = null;
  materials.projectId = '';
  materials.projectName = '';
  materials.borrowerId = '';
  materials.sets = '1';
  materials.note = '';
  materials.submitting = false;
  resetMaterialsDraft();
  materials.pending = loadPendingRequisition();
  resetPicksForAccount();
  materials.pickPending = loadPendingPick();
}

/** 拣货面板的账号级状态：换账号/服务器后不复用上一个人的选择与请求号。 */
function resetPicksForAccount() {
  const materials = state.materials;
  materials.boards = [];
  materials.boardsProjectId = '';
  materials.boardsLoading = false;
  materials.boardsError = null;
  materials.pickBoardId = '';
  materials.pickBorrowerId = '';
  materials.pickDirection = 'refill';
  materials.pickMode = 'bag';
  materials.pickSubmitting = false;
  materials.pickAttempt = null;
  materials.pickResult = null;
  materials.pickOutcome = null;
  materials.pickNotice = null;
  materials.pickError = null;
  resetAssetsForAccount();
}

/** 工程资料面板：换账号/服务器后清空，避免把上一个人的结果当成自己的。 */
function resetAssetsForAccount() {
  const materials = state.materials;
  materials.assetsBoardId = '';
  materials.assetsCreateBoard = false;
  materials.assetsRetryKind = 'all';
  materials.assetsLoading = false;
  materials.assetsError = null;
  materials.assetsSubmitting = false;
  materials.assetsResult = null;
  materials.assetsNotice = null;
  materials.assetsExisting = [];
  materials.assetsLoadedProject = '';
}

function emptyBomOutbound() {
  return {
    computing: false,
    submitting: false,
    plan: null,
    sourceLines: null,
    shortage: null,
    error: null,
    attempt: null,
    result: null,
    outcome: null,
    notice: null,
  };
}

const state = {
  bridge: null,
  payload: null,
  init: null,
  tab: 'inventory',
  session: { active: false, uid: null, sessionMode: 'none' },
  sessionError: null,
  bootstrap: null,
  bootstrapError: null,
  bootstrapLoading: false,
  borrowers: [],
  inventory: {
    initialized: false,
    loading: false,
    query: '',
    stockOnly: false,
    categoryId: '',
    cursor: null,
    items: [],
    total: 0,
    next: null,
    error: null,
    categories: [],
    detail: null,
    detailError: null,
    detailLoading: false,
  },
  bom: {
    scope: 'selected',
    loading: false,
    refreshing: false,
    // PCB board list and the board whose manufacture BOM is being read. The
    // selection is explicit: choosing a board never starts a read.
    pcbs: [],
    pcbsLoading: false,
    pcbsLoaded: false,
    pcbError: null,
    pcbUuid: '',
    pcbReading: false,
    pcbReadError: null,
    scan: null,
    warnings: [],
    rows: [],
    summary: null,
    unmapped: [],
    error: null,
    // S5 equivalents: candidates are suggestions only; `row.substitute` is set
    // by an explicit operator click and is the ONLY way a substitute is issued.
    valueMatchLoading: false,
    valueMatchError: null,
    valueMatchToken: 0,
    unmappedGroups: null,
    equivalentsLoading: false,
    equivalentsError: null,
    equivalentsExpanded: new Set(),
    equivalentsToken: 0,
    outbound: emptyBomOutbound(),
    // A frozen outbound attempt whose answer never arrived. It is NOT cleared
    // by a re-scan, a scope change or a closed panel: it carries the request
    // key that makes the retry safe.
    pending: null,
  },
  materials: {
    // The project list is fetched from the server; nothing is auto-selected.
    projects: [],
    projectsLoading: false,
    projectsError: null,
    projectsLoaded: false,
    projectId: '',
    projectName: '',
    sets: '1',
    sourceRef: '',
    borrowerId: '',
    note: '',
    submitting: false,
    error: null,
    result: null,
    outcome: null,
    notice: null,
    attempt: null,
    // An unresolved submission whose answer never arrived. Cleared only by a
    // same-key retry or an explicit discard after manual verification.
    pending: null,
    // 拣货方向面板（picks.dispatch）。与下方旧表单共用项目选择，但子板、
    // 方向、方式、领用人和请求号各自独立。
    pickDirection: 'refill',
    pickMode: 'bag',
    pickBoardId: '',
    pickBorrowerId: '',
    boards: [],
    boardsProjectId: '',
    boardsLoading: false,
    boardsError: null,
    pickSubmitting: false,
    pickAttempt: null,
    pickResult: null,
    pickOutcome: null,
    pickNotice: null,
    pickError: null,
    // Result-unknown dispatch; only its original request key may retry.
    pickPending: null,
    // 同步工程资料（整工程备份 / BOM / 坐标 / PDF）。只写项目资料，不动库存。
    assetsBoardId: '',
    assetsCreateBoard: false,
    assetsRetryKind: 'all',
    assetsLoading: false,
    assetsError: null,
    assetsSubmitting: false,
    assetsResult: null,
    assetsNotice: null,
    assetsExisting: [],
  },
  settings: {
    serverUrl: '',
    token: '',
    hasToken: false,
    busy: false,
    message: null,
    error: null,
  },
  diagnostics: { loading: false, data: null, error: null },
};

const dom = {
  version: document.getElementById('version'),
  statusLine: document.getElementById('status-line'),
  tabs: document.getElementById('tabs'),
  banner: document.getElementById('banner'),
  view: document.getElementById('view'),
  toasts: document.getElementById('toasts'),
  modalRoot: document.getElementById('modal-root'),
  btnDiagnostics: document.getElementById('btn-diagnostics'),
};

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'value' && 'value' in node) node.value = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, String(value));
  }
  append(node, children);
  return node;
}

function append(node, children) {
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child === undefined || child === null || child === false) continue;
    if (Array.isArray(child)) append(node, child);
    else if (child instanceof Node) node.appendChild(child);
    else node.appendChild(document.createTextNode(String(child)));
  }
}

function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

function fmtQty(value) {
  if (value === null || value === undefined || value === '') return '未知';
  const number = Number(value);
  if (!Number.isFinite(number)) return String(value);
  if (Math.abs(number - Math.round(number)) < 1e-9) return String(Math.round(number));
  return String(Math.round(number * 1000) / 1000);
}

function fmtDate(value) {
  if (!value) return '';
  return String(value).replace('T', ' ').slice(0, 19);
}

function shortKey(key) {
  if (!key) return '';
  return key.length <= 14 ? key : key.slice(0, 8) + '…' + key.slice(-4);
}

function codeOf(item) {
  return (item && (item.catalog_code || (item.item_key || '').replace(/^lcsc:/, ''))) || '';
}

function copyText(text, okMessage = '已复制') {
  const value = String(text ?? '');
  const done = () => toast(okMessage, 'ok');
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    navigator.clipboard.writeText(value).then(done).catch(() => fallbackCopy(value, done));
  } else {
    fallbackCopy(value, done);
  }
}

function fallbackCopy(value, done) {
  const area = el('textarea', { style: 'position:fixed;left:-9999px;top:0' }, value);
  document.body.appendChild(area);
  area.select();
  try {
    document.execCommand('copy');
    done();
  } catch (_) {
    toast('复制失败，请手动选择文本。', 'error');
  } finally {
    document.body.removeChild(area);
  }
}

function toast(message, kind = 'info', ms = 4200) {
  const item = el('div', { class: 'toast ' + (kind === 'error' ? 'error' : kind === 'warn' ? 'warn' : kind === 'ok' ? 'ok' : '') }, message);
  dom.toasts.appendChild(item);
  setTimeout(() => {
    if (item.parentNode) item.parentNode.removeChild(item);
  }, ms);
}

function hideBanner() {
  dom.banner.hidden = true;
  dom.banner.textContent = '';
}

function hintFor(error) {
  return (error && ERROR_HINTS[error.code]) || (error && error.action === 'relogin' ? ERROR_HINTS.SESSION_EXPIRED : '');
}

function errorBox(error, options = {}) {
  const box = el('div', { class: 'error-box' });
  append(box, [
    el('div', { class: 'code' }, (error && error.code) || 'UNKNOWN'),
    el('div', { class: 'msg' }, (error && error.message) || String(error || '未知错误')),
  ]);
  const hint = hintFor(error);
  if (hint) box.appendChild(el('div', { class: 'hint' }, hint));
  if (error && error.fields && Object.keys(error.fields).length) {
    box.appendChild(el('details', {}, [el('summary', {}, '错误字段'), el('pre', {}, JSON.stringify(error.fields, null, 2))]));
  }
  if (options.retry) {
    box.appendChild(
      el('div', { class: 'row', style: 'margin-top:8px' }, [
        el('button', { class: 'btn', type: 'button', onclick: options.retry }, options.retryLabel || '重试'),
      ]),
    );
  }
  return box;
}

function confirmModal(titleText, content, confirmText = '确认提交') {
  return new Promise((resolve) => {
    const mask = el('div', { class: 'modal-mask' });
    const previouslyFocused = document.activeElement;
    const titleId = 'lab-modal-title';
    const close = (value) => {
      if (mask.parentNode) mask.parentNode.removeChild(mask);
      document.removeEventListener('keydown', onKey);
      // Give focus back to whatever opened the dialog, not to <body>.
      try {
        if (previouslyFocused && previouslyFocused.isConnected && previouslyFocused.focus) {
          previouslyFocused.focus();
        }
      } catch (_) {
        /* focus restore must never break closing */
      }
      resolve(value);
    };
    const focusables = () =>
      Array.from(modal.querySelectorAll('button, input, select, textarea, a[href]'))
        .filter((node) => !node.disabled && node.offsetParent !== null);
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close(false);
        return;
      }
      if (event.key !== 'Tab') return;
      // Keep Tab inside the dialog: a modal that lets focus escape hides the
      // only controls the operator can use while it is open.
      const list = focusables();
      if (!list.length) return;
      const first = list[0];
      const last = list[list.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    const confirm = el('button', { class: 'btn primary', type: 'button' }, confirmText);
    confirm.addEventListener('click', () => close(true));
    const cancel = el('button', { class: 'btn', type: 'button' }, '取消');
    cancel.addEventListener('click', () => close(false));
    const modal = el('div', {
      class: 'modal',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': titleId,
    }, [
      el('h3', { id: titleId }, titleText),
      el('div', { class: 'modal-body' }, content),
      el('div', { class: 'modal-actions' }, [cancel, confirm]),
    ]);
    mask.appendChild(modal);
    dom.modalRoot.appendChild(mask);
    document.addEventListener('keydown', onKey);
    // First field if the dialog has one, otherwise Cancel: the safe choice.
    const firstField = modal.querySelector('input, select, textarea');
    (firstField || cancel).focus();
  });
}

function section(title, children) {
  return el('section', { class: 'panel' }, [el('h2', {}, title)].concat(children));
}

function table(headers, rows, options = {}) {
  const head = el('tr', {}, headers.map((header) => el('th', { class: header.num ? 'num' : '' }, typeof header === 'object' ? (header.label ?? '') : header)));
  const body = [];
  rows.forEach((row, index) => {
    body.push(el('tr', {}, row.map((cell, column) => el('td', { class: headers[column] && headers[column].num ? 'num' : '' }, cell))));
    // Optional extra row rendered directly below a data row (e.g. BOM equivalents).
    if (typeof options.rowAfter === 'function') {
      const extra = options.rowAfter(row, index);
      if (extra) body.push(extra);
    }
  });
  return el('div', { class: 'table-wrap ' + (options.class || '') }, el('table', {}, [el('thead', {}, head), el('tbody', {}, body)]));
}

function field(labelText, input, hint) {
  return el('label', {}, [el('span', {}, labelText), input, hint ? el('span', { class: 'muted' }, hint) : null]);
}

function nav(tab) {
  state.tab = tab;
  render();
}

function isActive() {
  return Boolean(state.session && state.session.active);
}

function loginGate(what) {
  return el('div', { class: 'panel' }, [
    el('h2', {}, '需要连接实验室库存'),
    state.sessionError ? errorBox(state.sessionError) : null,
    el('p', {}, '要使用' + what + '，请先在「连接设置」填入 EDA 密钥并保存。插件不需要安装其他程序。'),
    el('button', { class: 'btn primary', type: 'button', onclick: () => nav('settings') }, '打开连接设置'),
  ]);
}

async function call(method, params = {}, timeoutMs) {
  if (!state.bridge) throw Object.assign(new Error('桥接未初始化。'), { code: 'BRIDGE' });
  try {
    return await state.bridge.call(method, params, timeoutMs);
  } catch (error) {
    if (error && error.code === 'SESSION_EXPIRED') {
      state.sessionError = error;
      state.session = Object.assign({}, state.session, { active: false, sessionMode: 'none' });
    }
    throw error;
  }
}

function renderTabs() {
  clear(dom.tabs);
  for (const tab of TABS) {
    dom.tabs.appendChild(
      el(
        'button',
        {
          class: 'tab' + (state.tab === tab.id ? ' active' : ''),
          type: 'button',
          role: 'tab',
          'aria-selected': state.tab === tab.id ? 'true' : 'false',
          onclick: () => nav(tab.id),
        },
        tab.label,
      ),
    );
  }
}

function renderStatus() {
  const sdk = (state.init && state.init.sdk) || {};
  const parts = [];
  const cfg = (state.init && state.init.config) || {};
  parts.push(cfg.serverUrl || '未配置服务器');
  if (isActive()) {
    parts.push('用户 ' + (state.session.name || state.session.username || 'uid ' + state.session.uid));
    parts.push('密钥认证');
  } else {
    parts.push('未登录');
  }
  if (sdk.clientUrl === false) parts.push('警告：网络接口不可用');
  dom.statusLine.textContent = parts.join(' · ');
}

async function refreshSession() {
  try {
    state.session = await call('session.status');
  } catch (error) {
    state.session = { active: false, uid: null, sessionMode: 'none' };
  }
  renderStatus();
}

async function loadBootstrap() {
  if (!isActive() || state.bootstrapLoading) return;
  state.bootstrapLoading = true;
  try {
    const data = await call('inventory.bootstrap');
    state.bootstrap = data;
    state.bootstrapError = null;
    try {
      const people = await call('borrowers');
      const list = people && Array.isArray(people.borrowers) ? people.borrowers : [];
      state.borrowers = list;
    } catch (error) {
      state.borrowers = [];
    }
    if (!state.borrowers.length && data && data.user) {
      state.borrowers = [{
        id: data.user.id,
        name: data.user.name,
        login: data.user.login,
        is_self: true,
      }];
    }
  } catch (error) {
    state.bootstrapError = error;
  } finally {
    state.bootstrapLoading = false;
    if (['settings', 'bom', 'materials'].includes(state.tab)) render();
  }
}

function ensureBootstrap() {
  if (!isActive() || state.bootstrap || state.bootstrapLoading) return;
  void loadBootstrap();
}

function render() {
  hideBanner();
  clear(dom.view);
  renderTabs();
  renderStatus();
  switch (state.tab) {
    case 'inventory':
      renderInventory();
      break;
    case 'bom':
      renderBom();
      break;
    case 'materials':
      renderMaterials();
      break;
    case 'settings':
      renderSettings();
      break;
    case 'diagnostics':
      renderDiagnostics();
      break;
    default:
      state.tab = 'inventory';
      renderInventory();
  }
  ensureBootstrap();
}

function fatal(message) {
  clear(dom.view);
  dom.statusLine.textContent = '初始化失败';
  dom.view.appendChild(
    el('div', { class: 'panel' }, [
      el('h2', {}, '无法打开库存面板'),
      el('p', {}, message),
      el('p', { class: 'muted' }, '请关闭本窗口，从 EDA 顶部菜单「库存联动」重新打开。'),
    ]),
  );
}

async function init() {
  dom.version.textContent = 'v' + VERSION;
  const payload = readPanelPayload();
  state.payload = payload;
  if (!payload) {
    fatal('未读取到面板初始化数据（sys_Storage 不可用或数据被清除）。');
    return;
  }
  if (payload.tab && TABS.some((tab) => tab.id === payload.tab)) state.tab = payload.tab;
  try {
    state.bridge = createBridge(payload);
  } catch (error) {
    fatal((error && error.message) || '桥接初始化失败。');
    return;
  }
  dom.statusLine.textContent = '已连接（' + state.bridge.mode + '），正在读取配置…';
  try {
    state.init = await call('app.init', {}, 8000);
  } catch (error) {
    fatal((error && error.message) || '读取扩展状态失败。');
    return;
  }
  state.session = state.init.session || { active: false, uid: null, sessionMode: 'none' };
  const config = state.init.config || {};
  state.settings.serverUrl = config.serverUrl || 'https://team.l-creation.club';
  state.settings.hasToken = Boolean(config.hasToken);
  render();
  if (isActive()) {
    await refreshSession();
    // An outbound whose answer never arrived stays blocked across a panel
    // restart: the saved request key is what makes the retry safe.
    state.bom.pending = loadPendingOutbound();
    state.materials.pending = loadPendingRequisition();
    state.materials.pickPending = loadPendingPick();
    if (state.bom.pending || state.materials.pending || state.materials.pickPending) render();
    void loadBootstrap();
  }
  window.addEventListener('beforeunload', () => {
    if (state.bridge) state.bridge.close();
  });
}

dom.btnDiagnostics.addEventListener('click', () => nav('diagnostics'));

init().catch((error) => fatal((error && error.message) || String(error)));

/* ------------------------------------------------------------------ */
/* Inventory                                                           */
/* ------------------------------------------------------------------ */

function renderInventory() {
  if (!isActive()) {
    dom.view.appendChild(loginGate('器件库与库存'));
    return;
  }
  const inv = state.inventory;

  const searchInput = el('input', {
    type: 'search',
    placeholder: '搜索 C 编号 / 型号 / 名称 / 品牌',
    value: inv.query,
    'aria-label': '搜索器件',
  });
  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      inv.query = searchInput.value.trim();
      void searchInventory(true);
    }
  });

  const categorySelect = dropdown(
    [{ value: '', label: '全部分类' }].concat(
      inv.categories.map((category) => ({
        value: String(category.id),
        label: category.name || String(category.id),
      })),
    ),
    {
      value: String(inv.categoryId || ''),
      ariaLabel: '分类',
      onChange: (next) => {
        inv.categoryId = next;
        void searchInventory(true);
      },
    },
  );

  const stockOnly = el('input', { type: 'checkbox', checked: inv.stockOnly });
  stockOnly.addEventListener('change', () => {
    inv.stockOnly = stockOnly.checked;
    void searchInventory(true);
  });

  const searchPanel = el('section', { class: 'panel' }, [
    el('div', { class: 'row' }, [
      el('div', { class: 'grow' }, searchInput),
      el('label', { class: 'check' }, [stockOnly, el('span', {}, '仅看有库存')]),
      categorySelect,
      el('button', {
        class: 'btn primary',
        type: 'button',
        disabled: inv.loading,
        onclick: () => {
          inv.query = searchInput.value.trim();
          void searchInventory(true);
        },
      }, inv.loading ? '查询中…' : '查询'),
    ]),
    el('p', { class: 'muted', style: 'margin-top:8px' }, '库存数量实时从服务器读取；无权限、会话失效、网络错误会显示错误，不会当作 0 库存。'),
  ]);
  dom.view.appendChild(searchPanel);

  if (inv.error) {
    dom.view.appendChild(errorBox(inv.error, { retry: () => searchInventory(true) }));
  }

  if (inv.detailLoading) {
    dom.view.appendChild(el('div', { class: 'panel muted' }, '正在读取器件详情与袋/库位追溯…'));
  } else if (inv.detailError) {
    dom.view.appendChild(el('section', { class: 'panel' }, [el('h2', {}, '器件详情'), errorBox(inv.detailError)]));
  } else if (inv.detail) {
    dom.view.appendChild(renderInventoryDetail(inv.detail));
  }

  const resultPanel = el('section', { class: 'panel' }, [
    el('div', { class: 'row', style: 'justify-content:space-between' }, [
      el('h2', { style: 'margin:0' }, inv.initialized ? '查询结果（' + fmtQty(inv.total) + '）' : '正在加载器件库…'),
      el('span', { class: 'muted' }, inv.items.length ? '已显示 ' + inv.items.length + ' 条' : ''),
    ]),
  ]);

  if (!inv.initialized && inv.loading) {
    resultPanel.appendChild(el('div', { class: 'empty' }, '正在读取器件库…'));
  } else if (inv.initialized && inv.items.length === 0 && !inv.loading) {
    resultPanel.appendChild(el('div', { class: 'empty' }, '没有匹配的器件。可更换关键词，或取消「仅看有库存」。'));
  } else {
    const list = el('div', { class: 'card-list', style: 'margin-top:10px' });
    for (const item of inv.items) list.appendChild(inventoryCard(item));
    resultPanel.appendChild(list);
    if (inv.next) {
      resultPanel.appendChild(
        el('div', { class: 'row', style: 'margin-top:12px;justify-content:center' }, [
          el('button', {
            class: 'btn',
            type: 'button',
            disabled: inv.loading,
            onclick: () => searchInventory(false),
          }, inv.loading ? '加载中…' : '加载更多'),
        ]),
      );
    }
  }
  dom.view.appendChild(resultPanel);

  if (!inv.initialized && !inv.loading && !inv.error) void initializeInventory();
}

function inventoryCard(item) {
  const code = codeOf(item);
  const title = el('div', { class: 'card-title' }, (code ? code + ' · ' : '') + (item.name || item.mpn || '未命名器件'));
  const sub = el('div', { class: 'card-sub' }, [item.mpn || '', item.brand || '', item.package || ''].filter(Boolean).join(' · ') || '无型号/品牌信息');
  const qty = Number(item.lab_quantity) || 0;
  const available = Number(item.lab_available_quantity) || 0;
  const card = el(
    'div',
    {
      class: 'card',
      role: 'button',
      tabindex: '0',
      onclick: () => openInventoryDetail(item.item_key),
      onkeydown: (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          openInventoryDetail(item.item_key);
        }
      },
    },
    [
      title,
      sub,
      el('div', { class: 'card-foot' }, [
        el('div', {}, [
          el('span', { class: 'qty ' + (qty > 0 ? '' : 'zero') }, fmtQty(qty)),
          el('span', { class: 'muted' }, ' 在库 / ' + fmtQty(available) + ' 可用'),
        ]),
        el('div', { class: 'chips' }, [
          item.has_stock ? el('span', { class: 'chip ok' }, '有库存') : el('span', { class: 'chip' }, '无库存'),
          item.image_url ? el('span', { class: 'chip' }, '有图') : null,
          item.param_count ? el('span', { class: 'chip' }, fmtQty(item.param_count) + ' 参数') : null,
        ]),
      ]),
    ],
  );
  return card;
}

async function initializeInventory() {
  const inv = state.inventory;
  inv.loading = true;
  render();
  try {
    const categories = await call('catalog.categories');
    inv.categories = Array.isArray(categories.categories)
      ? categories.categories.filter((category) => category.parent_id === null || category.level <= 1).slice(0, 300)
      : [];
  } catch (error) {
    inv.categories = [];
  }
  inv.initialized = true;
  inv.loading = false;
  await searchInventory(true);
}

async function searchInventory(reset) {
  const inv = state.inventory;
  if (inv.loading) return;
  inv.loading = true;
  inv.error = null;
  if (reset) {
    inv.cursor = null;
    inv.items = [];
    inv.next = null;
    inv.total = 0;
    inv.detail = null;
    inv.detailError = null;
  }
  render();
  try {
    const data = await call('catalog.search', {
      query: inv.query,
      category_id: inv.categoryId ? Number(inv.categoryId) : null,
      stock_only: inv.stockOnly,
      limit: 30,
      cursor: inv.cursor,
    });
    const items = Array.isArray(data.items) ? data.items : [];
    inv.items = reset ? items : inv.items.concat(items);
    inv.total = Number(data.total) || 0;
    inv.next = data.next_cursor || null;
    inv.cursor = data.next_cursor || null;
  } catch (error) {
    inv.error = error;
    if (reset) inv.items = [];
  } finally {
    inv.loading = false;
    inv.initialized = true;
    render();
  }
}

async function openInventoryDetail(itemKey) {
  const inv = state.inventory;
  if (!itemKey) return;
  inv.detailLoading = true;
  inv.detailError = null;
  inv.detail = null;
  render();
  try {
    const detail = await call('catalog.detail', { item_key: itemKey });
    inv.detail = detail;
  } catch (error) {
    inv.detailError = error;
  } finally {
    inv.detailLoading = false;
    render();
  }
}

function renderInventoryDetail(detail) {
  const item = detail.item || {};
  const code = codeOf(item);
  const imageBox = el('div', { class: 'image-box' }, item.image_url ? '图片加载中…' : '无图片');
  // EDA 插件不加载器件图片：<img> 发不了 Authorization 头，而图片端点
  // 只认 bearer。BOM 对比与库存查询不需要图，详情页直接显示占位。

  const meta = el('div', { class: 'meta' }, [
    el('h2', {}, (code ? code + ' · ' : '') + (item.name || '未命名器件')),
    el('div', { class: 'chips' }, [
      item.has_stock ? el('span', { class: 'chip ok' }, '有库存') : el('span', { class: 'chip' }, '无库存'),
      item.local_only ? el('span', { class: 'chip warn' }, '仅本地档案') : null,
      detail.lab_templates && detail.lab_templates.length > 1
        ? el('span', { class: 'chip warn' }, detail.lab_templates.length + ' 个本地档案，禁止自动选第一个')
        : null,
      item.param_count ? el('span', { class: 'chip' }, fmtQty(item.param_count) + ' 参数') : null,
    ]),
    el('dl', { class: 'kv', style: 'margin-top:10px' }, [
      el('dt', {}, '型号'), el('dd', {}, item.mpn || '—'),
      el('dt', {}, '品牌 / 封装'), el('dd', {}, [item.brand, item.package].filter(Boolean).join(' / ') || '—'),
      el('dt', {}, '分类'), el('dd', {}, item.category_path || item.category_name || '—'),
      el('dt', {}, 'item_key'), el('dd', { class: 'mono' }, item.item_key || '—'),
      el('dt', {}, '资料库库存'), el('dd', {}, item.catalog_stock === null || item.catalog_stock === undefined ? '—' : fmtQty(item.catalog_stock)),
    ]),
    el('div', { class: 'row', style: 'margin-top:10px' }, [
      el('button', { class: 'btn', type: 'button', onclick: () => copyText(code, '已复制 C 编号') }, '复制 C 编号'),
    ]),
  ]);

  const panel = el('section', { class: 'panel' }, [el('div', { class: 'detail-head' }, [imageBox, meta])]);

  const locations = Array.isArray(detail.locations) ? detail.locations : [];
  const bags = Array.isArray(detail.bags) ? detail.bags : [];
  const issues = Array.isArray(detail.issues) ? detail.issues : [];
  const history = Array.isArray(detail.history) ? detail.history : [];
  const params = Array.isArray(item.parameters) ? item.parameters : Array.isArray(detail.parameters) ? detail.parameters : [];

  panel.appendChild(
    el('div', { class: 'grid-3', style: 'margin-top:12px' }, [
      stat('实时在库', fmtQty(item.lab_quantity)),
      stat('实时可用', fmtQty(item.lab_available_quantity)),
      stat('本地档案', fmtQty((detail.lab_templates || []).length)),
    ]),
  );

  if (params.length) {
    panel.appendChild(el('h3', {}, '参数'));
    panel.appendChild(table([{ label: '参数' }, { label: '值' }], params.map((param) => [param.name || param.code || '—', param.value || ''])));
  }

  if (locations.length) {
    panel.appendChild(el('h3', {}, '实时库位汇总'));
    panel.appendChild(
      table(
        [{ label: '库位' }, { label: '在库', num: true }, { label: '可用', num: true }],
        locations.map((location) => [
          location.location || location.path || '—',
          fmtQty(location.quantity),
          location.available_quantity === null || location.available_quantity === undefined
            ? '—'
            : fmtQty(location.available_quantity),
        ]),
      ),
    );
  }

  if (bags.length) {
    panel.appendChild(el('h3', {}, '袋 / 批次追溯'));
    panel.appendChild(
      table(
        [{ label: '追溯码' }, { label: '在库', num: true }, { label: '可用', num: true }, { label: '未归还', num: true }, { label: '库位' }, { label: '批次/收货' }],
        bags.map((bag) => [
          el('span', { class: 'mono' }, bag.trace_code || '—'),
          fmtQty(bag.quantity),
          bagAvailableQuantity(bag) === null ? '—' : fmtQty(bagAvailableQuantity(bag)),
          fmtQty(bag.outstanding_quantity),
          bagLocationName(bag),
          [bagLotName(bag), fmtDate(bag.receipt_date)].filter(Boolean).join(' / ') || '—',
        ]),
      ),
    );
  }

  if (issues.length) {
    panel.appendChild(el('h3', {}, '未归还原领用单'));
    panel.appendChild(
      table(
        [{ label: '领用单 ID' }, { label: '袋' }, { label: '领用', num: true }, { label: '已还', num: true }, { label: '未还', num: true }, { label: '领用人' }, { label: '项目' }],
        issues.map((issue) => [
          String(issue.id || issue.issue_line_id || '—'),
          issueBagName(issue),
          fmtQty(issue.quantity),
          fmtQty(issue.returned_quantity),
          fmtQty(issue.outstanding_quantity),
          issueBorrowerName(issue),
          issue.project || '—',
        ]),
      ),
    );
    panel.appendChild(el('p', { class: 'muted' }, '归还需按原领用明细（issue_line_id），请在 Odoo 网页端或 Flutter 客户端办理。'));
  }

  if (history.length) {
    panel.appendChild(el('h3', {}, '最近作业流水'));
    panel.appendChild(
      table(
        [{ label: '时间' }, { label: '袋 ID' }, { label: '作业 ID' }, { label: '数量', num: true }],
        history.slice(0, 50).map((row) => [fmtDate(row.create_date), String(row.bag_id || '—'), String(row.operation_id || '—'), fmtQty(row.quantity)]),
      ),
    );
  }

  if (item.datasheet_url || item.source_url) {
    panel.appendChild(
      el('p', { class: 'muted', style: 'margin-top:10px' }, '资料链接：' + [item.datasheet_url ? '数据手册' : '', item.source_url ? '来源页' : ''].filter(Boolean).join(' / ') + '（请在 Odoo 资料库中打开，插件不代理外部链接）'),
    );
  }

  return panel;
}

function stat(label, value) {
  return el('div', { class: 'stat' }, [el('div', { class: 'label' }, label), el('div', { class: 'value' }, value)]);
}

/* ------------------------------------------------------------------ */
/* Read-only BOM comparison                                            */
/* ------------------------------------------------------------------ */

const BOM_STATUS_LABEL = {
  ok: '充足',
  short: '缺料',
  unknown: '库存未知',
  not_in_catalog: '资料未收录',
  no_code: '无 C 编号',
};

/** Column count of the comparison table (the equivalents sub-row spans all of them). */
const BOM_COLUMNS = 9;

function bomStatusChip(status) {
  const cls = status === BOM_STATUS.OK ? 'ok' : status === BOM_STATUS.SHORT ? 'danger' : status === BOM_STATUS.UNKNOWN ? 'warn' : '';
  return el('span', { class: 'chip ' + cls }, BOM_STATUS_LABEL[status] || status);
}

/** Status cell: an explicit substitute selection overrides the stock status. */
function bomStatusCell(row) {
  if (row.substitute) {
    return el('div', {}, [
      el('span', { class: 'chip ok' }, '已选替代'),
      el('div', { class: 'mono muted', style: 'margin-top:4px' },
        row.substitute.sn || codeOf(row.substitute) || row.substitute.item_key),
    ]);
  }
  return bomStatusChip(row.status);
}

/* ------------------------------------------------------------------ */
/* BOM equivalents (S5): candidates only, the operator chooses         */
/* ------------------------------------------------------------------ */

function toggleBomEquivalents(row) {
  const key = row.itemKey || 'lcsc:' + row.code;
  if (state.bom.equivalentsExpanded.has(key)) state.bom.equivalentsExpanded.delete(key);
  else state.bom.equivalentsExpanded.add(key);
  render();
}

/**
 * Select (or clear) one candidate for a BOM line. A row holds at most ONE
 * substitute; picking another replaces the previous choice. Nothing is ever
 * auto-selected.
 */
function selectBomSubstitute(row, candidate, checked) {
  const key = row.itemKey || 'lcsc:' + row.code;
  state.bom.rows = state.bom.rows.map((entry) => {
    if ((entry.itemKey || 'lcsc:' + entry.code) !== key) return entry;
    const next = Object.assign({}, entry);
    if (checked) next.substitute = candidate;
    else delete next.substitute;
    return next;
  });
  render();
}

function bomEquivalentCandidateLine(row, candidate) {
  const chosen = Boolean(row.substitute && row.substitute.item_key === candidate.item_key);
  const box = el('input', { type: 'checkbox', checked: chosen });
  box.addEventListener('change', () => selectBomSubstitute(row, candidate, box.checked));
  const locations = (candidate.locations || [])
    .map((location) => location.location || location.name || location.path || '')
    .filter(Boolean)
    .join(' ');
  const bags = (candidate.bags || [])
    .map((bag) => bag.trace_code || '')
    .filter(Boolean)
    .join(',');
  const line = el('div', { class: 'bom-equivalent-row' }, [
    el('label', { class: 'check bom-equivalent-check' }, [box, el('span', {}, chosen ? '已选' : '选用')]),
    el('span', { class: 'mono' }, candidate.sn || codeOf(candidate) || candidate.item_key || '—'),
    el('span', {}, candidate.brand || '—'),
    el('span', { class: 'bom-equivalent-name' },
      [candidate.name, candidate.package].filter(Boolean).join(' · ') || '—'),
    el('span', {}, '可用 ' + fmtQty(candidate.available)),
    el('span', { class: 'muted' }, locations || '—'),
    el('span', { class: 'muted' }, '袋 ' + (bags || '—')),
    candidate.confidence === 'weak' ? el('span', { class: 'chip weak' }, '依据较弱') : null,
  ]);
  const details = [];
  if ((candidate.matched || []).length) {
    details.push(
      el('div', { class: 'bom-equivalent-note' }, '一致：' + candidate.matched.map((item) => item.name + ' ' + item.value).join('、')),
    );
  }
  if ((candidate.conflicts || []).length) {
    details.push(
      el(
        'div',
        { class: 'bom-equivalent-note muted' },
        '差异：' + candidate.conflicts.map((item) => item.name + ' ' + (item.source ?? '') + ' → ' + (item.candidate ?? '')).join('、'),
      ),
    );
  }
  return el('div', { class: 'bom-equivalent-candidate' }, [line].concat(details));
}

/** The extra table row rendered under one BOM line; null when it has no candidates. */
function bomEquivalentsExtraRow(row, columnCount) {
  // 无 C 编号的行没有 equivalents（候选直接显示在库位列里）。
  if (!row || row.unmappedGroup) return null;
  const eq = row.equivalents;
  if (!eq) return null;
  if (!eq.candidates.length) {
    const message = eq.basis === 'none' ? '规格不足，无法查询替代料' : '未找到有可用库存的替代料';
    return el('tr', { class: 'bom-equivalents-row' },
      el('td', { colspan: String(columnCount), class: 'muted' }, message));
  }
  const key = row.itemKey || 'lcsc:' + row.code;
  const expanded = state.bom.equivalentsExpanded.has(key);
  const toggle = el(
    'button',
    {
      class: 'bom-equivalents-toggle',
      type: 'button',
      'aria-expanded': expanded ? 'true' : 'false',
      onclick: () => toggleBomEquivalents(row),
    },
    (expanded ? '▾ ' : '▸ ') + '可选替代 ' + eq.candidates.length,
  );
  const content = el('div', { class: 'bom-equivalents' }, [toggle]);
  if (expanded) {
    if (eq.basis === 'package_category') {
      content.appendChild(
        el('div', { class: 'bom-equivalent-note warn' }, '源器件缺少参数，以下候选仅按封装与分类匹配，请人工确认'),
      );
    } else if (eq.basis === 'value_package') {
      const message = eq.source?.package
        ? '按原理图规格与封装匹配，请核对耐压、精度等参数。'
        : '原理图未提供封装，请核对候选封装与其他参数。';
      content.appendChild(el('div', { class: 'bom-equivalent-note warn' }, message));
    }
    for (const candidate of eq.candidates) content.appendChild(bomEquivalentCandidateLine(row, candidate));
  }
  return el('tr', { class: 'bom-equivalents-row' }, el('td', { colspan: String(columnCount) }, content));
}

/**
 * Persistent banner for an outbound whose answer never arrived.
 *
 * It stays on screen through re-scans, scope changes and panel restarts, and
 * it is the only place the operator can retry - always with the saved key.
 */
function pendingOutboundBanner(pending) {
  const keys = (pending.attempt && pending.attempt.lines ? pending.attempt.lines : [])
    .map((line) => '袋#' + line.bag_id + '×' + fmtQty(line.quantity))
    .join(' ');
  return el('section', { class: 'panel pending-outbound', role: 'alert' }, [
    el('h2', {}, '有一笔出库结果未知'),
    el('p', {}, '服务器没有返回明确结果：这笔出库可能已生效，也可能没有。本页不会显示已扣减，也不会开始新的出库。'),
    el('p', { class: 'muted' }, '领用人 #' + String(pending.borrowerId || '—') + ' · 项目 ' + (pending.project || '—') +
      ' · 请求号 ' + shortKey(pending.requestKey) + (keys ? ' · ' + keys : '')),
    el('div', { class: 'row' }, [
      el('button', { class: 'btn primary', type: 'button', onclick: () => retryBomOutbound() }, '原样重试（同一请求号）'),
      el('button', { class: 'btn', type: 'button', onclick: () => copyText(pending.requestKey, '已复制请求号') }, '复制请求号'),
      el('button', {
        class: 'btn',
        type: 'button',
        onclick: async () => {
          const ok = await confirmModal(
            '放弃未决出库？',
            el('p', {}, '请先在 Odoo「领用」或请求记账里核对这笔请求号。只有确认它没有生效，才能放弃；放弃后再次出库会使用新的请求号。'),
            '核对后放弃',
          );
          if (ok) discardPendingOutbound();
        },
      }, '核对后放弃'),
    ]),
  ]);
}

/** Human-readable label for whichever source produced the current rows. */
function currentBomSourceText(scan) {
  if (!scan) return '尚未读取';
  if (scan.source === 'pcb') {
    return 'PCB BOM' + (scan.pcb && scan.pcb.name ? '（' + scan.pcb.name + '）' : '');
  }
  if (scan.source === 'bom') {
    return '原理图工程 BOM 导出' +
      (scan.provider ? '（' + String(scan.provider).replace('_ManufactureData', '') + '）' : '');
  }
  if (scan.source === 'schematic') return '原理图扫描';
  return scan.scope === 'selected' ? '原理图选中器件' : '原理图读取';
}

/**
 * 自绘下拉。
 *
 * 原生 `<select>` 的弹出层是浏览器画的，CSS 改不动；EDA 内嵌的 Chromium 里
 * 深色面板会弹出白底、未选中项是浅灰字（几乎看不清），连 `color-scheme: dark`
 * 也不生效。这里用按钮 + 固定定位的列表自己画，颜色完全受控。
 *
 * 关闭时机：选一项、点外面、Esc、滚动、窗口缩放。列表挂到 body 上，
 * 避免被面板的 overflow 裁掉。
 */
function dropdown(options, config = {}) {
  const items = Array.isArray(options) ? options : [];
  const current = items.find((option) => option.value === config.value) ||
    items[0] || { value: '', label: '' };
  const root = el('div', { class: 'dd' + (config.className ? ' ' + config.className : '') });
  const button = el('button', {
    class: 'dd-btn',
    type: 'button',
    'aria-haspopup': 'listbox',
    'aria-expanded': 'false',
    'aria-label': config.ariaLabel || '',
    disabled: Boolean(config.disabled),
  }, [
    el('span', { class: 'dd-label' }, current.label),
    el('span', { class: 'dd-caret', 'aria-hidden': 'true' }, '▾'),
  ]);
  root.appendChild(button);
  if (config.disabled) return root;

  let menu = null;

  function onDocDown(event) {
    if (menu && !menu.contains(event.target) && !root.contains(event.target)) close();
  }
  function onKey(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      button.focus();
    }
  }
  function close() {
    if (!menu) return;
    menu.remove();
    menu = null;
    button.setAttribute('aria-expanded', 'false');
    document.removeEventListener('mousedown', onDocDown, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('scroll', close, true);
    window.removeEventListener('resize', close);
  }
  function choose(next) {
    close();
    if (next !== config.value && typeof config.onChange === 'function') config.onChange(next);
  }

  button.addEventListener('click', (event) => {
    event.stopPropagation();
    if (menu) {
      close();
      return;
    }
    menu = el('div', { class: 'dd-list', role: 'listbox' });
    for (const option of items) {
      const selected = option.value === config.value;
      const item = el('button', {
        class: 'dd-item' + (selected ? ' is-selected' : ''),
        type: 'button',
        role: 'option',
        'aria-selected': selected ? 'true' : 'false',
      }, option.label);
      item.addEventListener('click', (clickEvent) => {
        clickEvent.stopPropagation();
        choose(option.value);
      });
      menu.appendChild(item);
    }
    document.body.appendChild(menu);
    // 列表用 fixed 定位：面板有 overflow，absolute 会被裁掉。
    const rect = button.getBoundingClientRect();
    const height = menu.offsetHeight;
    const below = window.innerHeight - rect.bottom;
    menu.style.minWidth = Math.max(rect.width, 160) + 'px';
    menu.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - menu.offsetWidth - 8)) + 'px';
    menu.style.top = (below < height + 12
      ? Math.max(8, rect.top - height - 4)
      : rect.bottom + 4) + 'px';
    button.setAttribute('aria-expanded', 'true');
    document.addEventListener('mousedown', onDocDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    const focused = menu.querySelector('.is-selected') || menu.querySelector('.dd-item');
    if (focused) focused.focus();
  });

  return root;
}

/**
 * 原生下拉的自绘替代（选项形状仍是 `el('option', …)`）。
 *
 * 选项仍然按 `el('option', { value }, 文案)` 构造，value 从 DOM 属性读，
 * 当前项由带 `selected` 的那个决定；`onChange` 直接写在 attrs 里。
 */
function selectBox(attrs = {}, optionEls = []) {
  const nodes = (Array.isArray(optionEls) ? optionEls : [optionEls]).filter(Boolean);
  const choices = nodes.map((node) => ({
    value: String(node.value === undefined || node.value === null ? '' : node.value),
    label: node.textContent || '',
  }));
  const chosen = nodes.find((node) => node.selected);
  return dropdown(choices, {
    value: chosen ? String(chosen.value === undefined || chosen.value === null ? '' : chosen.value)
      : (choices[0] ? choices[0].value : ''),
    ariaLabel: attrs['aria-label'] || '',
    className: attrs.class || '',
    disabled: Boolean(attrs.disabled),
    onChange: attrs.onChange,
  });
}

/**
 * 对比来源：原理图与 PCB 两条读数路径，用同一套控件和同一张结果表。
 *
 * 以前是「PCB 板卡」和「原理图库存与库位」两张卡片，用户要记住哪张卡对应
 * 哪种数据。现在只有一个来源下拉，选 PCB BOM 时才出现板卡下拉。
 */
const BOM_SOURCES = [
  {
    value: 'selected',
    label: '选中器件',
    hint: '在原理图中选中器件后点「读取并对比」，即可查看这些器件的可用库存、库位路径与袋追溯码。',
  },
  {
    value: 'page',
    label: '当前图页',
    hint: '只读取当前图页里的器件。',
  },
  {
    value: 'loaded',
    label: '已加载图页',
    hint: '注意：原理图范围只返回已加载图页中的器件；需要完整 BOM 请用「当前工程 BOM」。',
  },
  {
    value: 'project',
    label: '当前工程 BOM',
    hint: '当前工程 BOM 由 EDA 制造数据导出（sch_/pcb_ManufactureData.getBomFile），覆盖全部图页，不依赖图页是否已加载。若导出不可用会自动改用已加载图页。',
  },
  {
    value: 'pcb',
    label: 'PCB BOM',
    hint: '从所选 PCB 的制造数据直接读取 BOM。切换板卡只改变选择，不会自动读取，也不会提交库存。',
  },
];

function bomSourceHint(scope) {
  const found = BOM_SOURCES.find((item) => item.value === scope);
  return found ? found.hint : '';
}

/** 来源 + 板卡 + 三个动作按钮。结果表仍然由 renderBom 渲染。 */
function renderBomControls(bom) {
  const scope = bom.scope;
  const source = dropdown(
    BOM_SOURCES.map((item) => ({ value: item.value, label: item.label })),
    {
      value: scope,
      ariaLabel: '对比来源',
      onChange: (next) => {
        // 换来源就是换一份数据：清空上一次的结果，板卡选择保留。
        state.bom.scope = next;
        state.bom.scan = null;
        state.bom.rows = [];
        state.bom.summary = null;
        state.bom.unmapped = [];
        state.bom.warnings = [];
        state.bom.grouped = null;
        state.bom.pcbReadError = null;
        state.bom.equivalentsToken = (state.bom.equivalentsToken || 0) + 1;
        state.bom.equivalentsLoading = false;
        state.bom.equivalentsError = null;
        state.bom.equivalentsExpanded = new Set();
        state.bom.outbound = emptyBomOutbound();
        resetMaterialsDraft();
        if (state.bom.scope === 'pcb') ensurePcbs();
        render();
      },
    },
  );

  let board = null;
  if (scope === 'pcb') {
    if (!bom.pcbUuid && bom.pcbs.length) bom.pcbUuid = defaultPcbUuid(bom.pcbs);
    board = dropdown(
      bom.pcbs.map((pcb) => ({ value: pcb.uuid, label: pcbOptionLabel(pcb) })),
      {
        value: bom.pcbUuid,
        ariaLabel: 'PCB 板卡',
        disabled: bom.pcbsLoading || !bom.pcbs.length,
        onChange: (next) => {
          // 选板只改变选择，不自动读取；旧的读取错误属于旧板，清掉。
          state.bom.pcbUuid = next;
          state.bom.pcbReadError = null;
          render();
        },
      },
    );
  }

  const hint = bomSourceHint(scope);
  const reading = bom.loading || bom.pcbReading;
  return el('section', { class: 'panel' }, [
    el('h2', {}, '库存对比'),
    el('p', { class: 'muted' },
      '从原理图或 PCB 制造数据读取器件，按立创 C 编号归并后对比实验室库存。只读：不修改原理图、BOM 或库存，数量按 1 块板计算。'),
    el('div', { class: 'row', style: 'margin-top:10px;align-items:flex-end;flex-wrap:wrap;gap:10px' }, [
      field('对比来源', source, hint),
      board ? field('PCB 板卡', board, '仅列出当前工程中的 PCB；已打开的板默认选中。') : null,
      board
        ? el('button', {
            class: 'btn',
            type: 'button',
            disabled: bom.pcbsLoading,
            onclick: () => reloadPcbs(),
          }, bom.pcbsLoading ? '加载中…' : '重新加载板卡')
        : null,
    ]),
    scope === 'pcb' && bom.pcbError ? errorBox(bom.pcbError, { retry: () => reloadPcbs() }) : null,
    scope === 'pcb' && bom.pcbsLoading && !bom.pcbs.length
      ? el('p', { class: 'muted', style: 'margin-top:8px' }, '正在加载 PCB 列表…')
      : null,
    scope === 'pcb' && bom.pcbsLoaded && !bom.pcbError && !bom.pcbs.length
      ? el('div', { class: 'notice warn', style: 'margin-top:8px' },
          '当前工程没有可读取的 PCB。请在嘉立创 EDA 中打开包含 PCB 的工程后点击「重新加载板卡」。')
      : null,
    el('div', { class: 'row', style: 'margin-top:12px;justify-content:flex-end;gap:8px' }, [
      el('button', {
        class: 'btn',
        type: 'button',
        disabled: reading,
        onclick: () => refreshBomStock(),
      }, bom.refreshing ? '刷新中…' : '仅刷新库存'),
      el('button', {
        class: 'btn primary',
        type: 'button',
        disabled: reading || (scope === 'pcb' && !bom.pcbUuid),
        onclick: () => runBom(),
      }, reading ? '读取中…' : '读取并对比'),
      el('button', {
        class: 'btn primary',
        type: 'button',
        disabled: reading || bom.outbound.computing || bom.outbound.submitting ||
          Boolean(bom.pending) || !(bom.rows || []).length,
        onclick: () => openBomOutbound(),
      }, bom.pending ? '先处理未决出库' : bom.outbound.computing ? '分配中…' : '一键出库'),
    ]),
    hint ? el('p', { class: 'notice', style: 'margin-top:10px' }, hint) : null,
    bom.pcbReadError
      ? errorBox(bom.pcbReadError, { retry: () => readSelectedPcbBom(), retryLabel: '重新读取' })
      : null,
    bom.pcbReadError
      ? el('p', { class: 'notice warn' }, '读取失败不会清空当前对比结果；可换一个来源再试。')
      : null,
    el('p', { class: 'footer-note' }, [
      '当前 BOM 来源：' + currentBomSourceText(bom.scan),
      bom.pcbReading ? ' · 正在读取所选 PCB…' : '',
    ]),
  ]);
}

function renderBom() {
  if (!isActive()) {
    dom.view.appendChild(loginGate('原理图库存'));
    return;
  }
  const bom = state.bom;
  if (bom.scope === 'pcb') ensurePcbs();

  dom.view.appendChild(renderBomControls(bom));

  if (bom.pending) dom.view.appendChild(pendingOutboundBanner(bom.pending));
  if (bom.error) dom.view.appendChild(errorBox(bom.error, { retry: () => runBom() }));

  if (bom.loading) {
    dom.view.appendChild(el('div', { class: 'panel muted' }, '正在读取原理图器件并查询 Odoo 实时库存…'));
    return;
  }

  if (!bom.scan) {
    dom.view.appendChild(el('div', { class: 'empty' }, '选择范围后点击「读取并对比」。'));
    return;
  }

  for (const warning of bom.warnings || []) {
    dom.view.appendChild(el('div', { class: 'notice warn', style: 'margin-top:10px' }, warning));
  }

  if (bom.summary) {
    // 「BOM 行数」只数有立创 C 编号的行；没有编号的器件按值+封装并进主表，
    // 单独给一个计数。否则整块 BOM 都没有 C 编号时，上面六个数字全是 0，
    // 看起来就像「什么都没读到」。
    const noCodeQty = (bom.unmappedGroups || []).reduce(
      (sum, group) => sum + (Number(group.quantity) || 0),
      0,
    );
    dom.view.appendChild(
      el('section', { class: 'panel' }, [
        el('div', { class: 'grid-3' }, [
          stat('BOM 行数', fmtQty(bom.summary.lineCount)),
          stat('无 C 编号', fmtQty(noCodeQty)),
          // 需求总数包含无 C 编号的器件：立创编号只是匹配库存的一条路径，
          // 没有编号的器件按「值 + 封装」比较，需求照样存在于这张板上。
          stat('需求总数', fmtQty(bom.summary.need + noCodeQty)),
          stat('缺口总数', fmtQty(bom.summary.gap)),
          stat('缺料行', fmtQty(bom.summary.shortLines)),
          stat('库存未知行', fmtQty(bom.summary.unknownLines)),
          stat('资料库无器件', fmtQty(bom.summary.notInCatalogLines)),
        ]),
        noCodeQty
          ? el('p', { class: 'muted', style: 'margin-top:8px' },
              '无 C 编号的器件按「值 + 封装」列出：需求已计入总数，但不计入可用量与缺口。')
          : null,
      ]),
    );
    if (!(bom.rows || []).length && !(bom.unmappedGroups || []).length) {
      dom.view.appendChild(
        el('div', { class: 'notice warn', style: 'margin-top:10px' },
          '这次读取没有返回任何可用于对比的器件。请确认 EDA 导出的 BOM 里有位号、名称或立创编号；' +
          '若导出本身是空的，多半是元件没有勾选「加入 BOM」。'),
      );
    }
  }

  if (bom.outbound.notice) {
    const notice = bom.outbound.notice;
    dom.view.appendChild(
      el('div', { class: 'notice ' + notice.tone, style: 'margin-top:10px' }, [
        el('strong', {}, notice.title + '：'),
        notice.text,
      ]),
    );
  }
  if (bom.outbound.outcome === OUTBOUND_OUTCOME.UNKNOWN && bom.outbound.attempt) {
    const key = bom.outbound.attempt.draft.key;
    dom.view.appendChild(
      el('div', { style: 'margin-top:8px' }, [
        el('p', { class: 'muted' }, '本次请求号：' + shortKey(key) + '（原样重试会复用同一请求号）'),
        el('div', { class: 'row' }, [
          el(
            'button',
            {
              class: 'btn primary',
              type: 'button',
              disabled: bom.outbound.submitting,
              onclick: () => retryBomOutbound(),
            },
            bom.outbound.submitting ? '重试中…' : '原样重试（同一请求号）',
          ),
          el('button', { class: 'btn', type: 'button', onclick: () => copyText(key, '已复制请求号') }, '复制请求号'),
          el(
            'button',
            {
              class: 'btn',
              type: 'button',
              onclick: () => call('ui.open', { action: 'request_log' }).catch((error) => toast(error.message, 'error')),
            },
            '打开 Odoo 请求记账（人工核对）',
          ),
        ]),
      ]),
    );
  }
  if (bom.outbound.error) dom.view.appendChild(errorBox(bom.outbound.error));
  if ((bom.outbound.shortage || []).length) {
    dom.view.appendChild(
      section('一键出库：库存不足，未扣减任何库存', [
        table(
          [{ label: 'C 编号' }, { label: '需求', num: true }, { label: '可用', num: true }, { label: '缺口', num: true }, { label: '原因' }],
          bom.outbound.shortage.map((entry) => [
            el('span', { class: 'mono' }, String(entry.item_key || '').replace('lcsc:', '')),
            fmtQty(entry.need),
            entry.available === null || entry.available === undefined ? '未知' : fmtQty(entry.available),
            entry.shortfall === undefined ? '—' : fmtQty(entry.shortfall),
            entry.reason || '库存不足',
          ]),
        ),
      ]),
    );
  }
  if (bom.outbound.outcome === OUTBOUND_OUTCOME.SUCCESS && bom.outbound.result) {
    const data = bom.outbound.result;
    const lines = Array.isArray(data.lines) ? data.lines : [];
    dom.view.appendChild(
      section('一键出库已完成（真实领用单）', [
        table(
          [{ label: 'issue_line_id' }, { label: '袋' }, { label: '数量', num: true }, { label: '未归还', num: true }],
          lines.map((line) => [
            String(line.issue_line_id),
            line.trace_code || String(line.bag_id),
            fmtQty(line.quantity),
            fmtQty(line.outstanding_quantity),
          ]),
        ),
        el('p', { class: 'muted', style: 'margin-top:8px' }, '归还需使用上面的 issue_line_id，可在 Odoo 网页端或 Flutter 客户端的领用记录中办理。'),
      ]),
    );
  }

  if (bom.equivalentsLoading) {
    dom.view.appendChild(el('p', { class: 'muted', style: 'margin-top:8px' }, '正在检索等效候选…'));
  }
  if (bom.equivalentsError) {
    // Equivalents are an aid; a failure here never blocks the main comparison.
    dom.view.appendChild(
      el('div', { class: 'notice warn', style: 'margin-top:8px' }, [
        '等效候选检索失败：' + ((bom.equivalentsError && bom.equivalentsError.message) || '未知错误') + '（主表库存对比不受影响）',
      ]),
    );
  }

  const rows = bom.rows || [];
  // 无 C 编号的器件**并进主表**，不再单独一栏。用户说「没必要把没有立创
  // C 编号的器件单拿出来」——它们在 BOM 里同样是器件，只是身份靠值+封装。
  const unmappedRows = (bom.unmappedGroups || []).map((group) => ({
    unmappedGroup: group,
    status: BOM_STATUS.NO_CODE,
    code: '',
    name: group.value || '—',
    designators: group.designators || [],
    need: group.quantity,
  }));
  const allRows = rows.concat(unmappedRows);
  if (allRows.length) {
    const tableRows = allRows.map((row) => {
      if (row.unmappedGroup) {
        // 无编号行：C 编号列显示「无」，可用/缺口留空，库位列显示候选。
        return [
          bomStatusCell(row),
          el('span', { class: 'muted' }, '无'),
          el('span', {}, (row.unmappedGroup.value || '—') +
            (row.unmappedGroup.footprint ? ' · ' + row.unmappedGroup.footprint : '')),
          (row.designators || []).join(', '),
          fmtQty(row.need),
          '—',
          '—',
          renderValueCandidates(row.unmappedGroup),
          '—',
        ];
      }
      // NOT_IN_CATALOG 是「资料库里没有这个 C 编号」，不是「库存为 0」。
      // 用户看到「库存未知」会以为是数据延迟，其实要去抓取或建档。
      const isNotInCatalog = row.status === BOM_STATUS.NOT_IN_CATALOG;
      return [
        bomStatusCell(row),
        el('span', { class: 'mono' }, row.code),
        row.name || '—',
        (row.designators || []).join(', '),
        fmtQty(row.need),
        row.available === null ? '未知' : fmtQty(row.available),
        row.gap === null ? '未知' : fmtQty(row.gap),
        isNotInCatalog
          ? '—'
          : ((row.locations || [])
              .map((location) => locationSummary(location))
              .join(' ') || '—'),
        isNotInCatalog ? '—' : bagTraceSummary(row.bags),
      ];
    });
    dom.view.appendChild(
      section('对比结果', [
        table(
          [
            { label: '状态' },
            { label: 'C 编号' },
            { label: '名称' },
            { label: '位号' },
            { label: '需求', num: true },
            { label: '可用', num: true },
            { label: '缺口', num: true },
            { label: '库位' },
            { label: '袋' },
          ],
          tableRows,
          { class: 'bom-table', rowAfter: (cells, index) => bomEquivalentsExtraRow(allRows[index], BOM_COLUMNS) },
        ),
        el('div', { class: 'row', style: 'margin-top:10px' }, [
          el('button', { class: 'btn', type: 'button', onclick: () => copyText(bomTsv(rows), '已复制对比表') }, '复制对比表'),
          el('button', { class: 'btn', type: 'button', onclick: () => exportBomCsv(rows) }, '导出 CSV'),
        ]),
      ]),
    );
  }

  // 无 C 编号的器件不再单独一栏——用户说「没必要把没有立创 C 编号的器件
  // 单拿出来」。它们的候选已经并进主表（见 bomUnmappedRows），
  // 这里只在检索失败时提示一句，避免静默。
  if (bom.valueMatchError) {
    dom.view.appendChild(
      section('值 + 封装检索失败', [
        errorBox(bom.valueMatchError, { retry: () => loadValueMatches() }),
        el('p', { class: 'muted' },
          '主表里「无 C 编号」的行暂时没有候选，但库存对比不受影响。'),
      ]),
    );
  }

  const excluded = Array.isArray(bom.scan.components) ? bom.scan.components.filter((component) => component.addIntoBom === false).length : 0;
  const unknownFlag = Array.isArray(bom.scan.components) ? bom.scan.components.filter((component) => component.addIntoBom === null).length : 0;
  const sourceLabel =
    bom.scan.source === 'pcb'
      ? 'PCB BOM' + (bom.scan.pcb && bom.scan.pcb.name ? '（' + bom.scan.pcb.name + '）' : '')
      : bom.scan.source === 'bom'
        ? '工程 BOM 导出' + (bom.scan.provider ? '（' + String(bom.scan.provider).replace('_ManufactureData', '') + '）' : '')
        : bom.scan.source === 'schematic'
          ? '原理图读取（工程 BOM 导出不可用）'
          : bom.scan.scope === 'selected'
            ? '选中器件'
            : bom.scan.scope === 'page'
              ? '当前图页'
              : '已加载图页';
  dom.view.appendChild(
    el('p', { class: 'footer-note' }, [
      '来源：' + sourceLabel +
        '，器件 ' + fmtQty((bom.scan.totals && (bom.scan.totals.components || bom.scan.totals.lines)) || 0) +
        (excluded ? '，未加入 BOM ' + excluded : '') +
        (unknownFlag ? '，BOM 标志未知 ' + unknownFlag : '') +
        (bom.scannedAt ? '，时间 ' + fmtDate(bom.scannedAt) : ''),
    ]),
  );
}

/* ------------------------------------------------------------------ */
/* Project materials (EDA BOM -> frozen requisition, no stock change)  */
/* ------------------------------------------------------------------ */

/**
 * 项目用料入口。
 *
 * 只提交**已确认**的 BOM 行（「原理图库存」读取并对比后的结果）。提交本身
 * 不扣库存、不占料、不改库存；服务端按 `qty_per_set × sets` 计算需求。
 * 本页绝不自动选项目、自动选替代料：项目和套数都要操作员明确选择。
 */
/* ------------------------------------------------------------------ */
/* 拣货方向（picks.dispatch）：软预占拣货单 / 整项目缺料单                 */
/* ------------------------------------------------------------------ */

function boardIdOf(board) {
  if (!board || typeof board !== 'object') return '';
  return board.board_id !== undefined ? board.board_id : (board.id !== undefined ? board.id : '');
}

function boardLabel(board) {
  const id = boardIdOf(board);
  const name = (board && (board.name || board.code)) || ('子板 #' + id);
  const code = board && board.code && board.name ? '（' + board.code + '）' : '';
  return name + code;
}

function radioField(labelText, name, options, current, onChange) {
  return el('div', { class: 'stack', style: 'gap:4px;font-size:12px;color:var(--muted)' }, [
    el('span', {}, labelText),
    el('div', { class: 'row', style: 'gap:16px;align-items:center' }, options.map((option) =>
      el('label', {
        class: 'row',
        style: 'gap:6px;flex-direction:row;align-items:center;color:var(--text);font-size:13px',
      }, [
        el('input', {
          type: 'radio',
          name,
          value: option.value,
          checked: String(current) === String(option.value),
          onchange: () => onChange(option.value),
        }),
        option.label,
      ]),
    )),
  ]);
}

function pendingPickBanner(pending) {
  const attempt = (pending && pending.attempt) || {};
  return el('section', { class: 'panel pending-outbound', role: 'alert' }, [
    el('h2', {}, '有一张拣货单结果未知'),
    el('p', {}, '服务器没有返回明确的拣货结果：这次请求可能已生成，也可能没有。本页不会显示已生成，也不会自动重发。'),
    el('p', { class: 'muted' },
      '项目 #' + (attempt.project_id || '—') + ' · ' + directionLabel(attempt.direction) +
      ' / ' + modeLabel(attempt.mode) + ' · 请求号 ' + shortKey(pending.requestKey)),
    el('div', { class: 'row' }, [
      el('button', { class: 'btn primary', type: 'button', onclick: () => retryPick() }, '原样重试（同一请求号）'),
      el('button', { class: 'btn', type: 'button', onclick: () => copyText(pending.requestKey, '已复制请求号') }, '复制请求号'),
      el('button', {
        class: 'btn',
        type: 'button',
        onclick: async () => {
          const ok = await confirmModal(
            '放弃未决拣货单？',
            el('p', {}, '请先在「我的拣货单」或请求记账里按请求号核对。只有确认它没有生成，才能放弃；放弃后再次生成会使用新的请求号。'),
            '核对后放弃',
          );
          if (ok) discardPendingPick();
        },
      }, '核对后放弃'),
    ]),
  ]);
}

/* ------------------------------------------------------------------ */
/* 同步工程资料：整工程备份 / BOM / 位号坐标 / PCB PDF                    */
/* ------------------------------------------------------------------ */

function stampNow() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return (
    now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) +
    '-' + pad(now.getHours()) + pad(now.getMinutes())
  );
}

function assetsBoardOf(m) {
  const boards = m.boards || [];
  return boards.find((board) => String(boardIdOf(board)) === String(m.assetsBoardId)) || null;
}

function renderAssetsPanel(m) {
  const boards = m.boards || [];
  const boardSelect = selectBox({ class: 'grow', 'aria-label': '资料归属子板', onChange: (value) => {m.assetsBoardId = value;
    render();
    if (m.projectId) void loadProjectAssets(m.projectId);}}, [
      el('option', { value: '' }, '项目级（不指定子板）'),
      ...boards.map((board) =>
        el('option', {
          value: String(boardIdOf(board)),
          selected: String(m.assetsBoardId) === String(boardIdOf(board)),
        }, boardLabel(board)),
      ),
    ]);;

  const pcb = (state.bom.pcbs || []).find((item) => item.uuid === state.bom.pcbUuid) || null;
  const board = assetsBoardOf(m);
  const matched = pcb ? matchBoard(boards, pcb) : null;
  const canUpload = Boolean(m.projectId) && !m.assetsSubmitting;

  let hint = '先在上方选择项目。';
  if (m.projectId) hint = '资料只存到服务器项目，不参与库存、不扣料、不生成领用单。';
  if (pcb && boards.length) {
    hint = matched
      ? '当前 PCB「' + (pcb.name || pcb.uuid) + '」匹配子板「' + boardLabel(matched) + '」。'
      : '当前 PCB「' + (pcb.name || pcb.uuid) + '」在服务器项目里还没有子板，可勾选「没有匹配时建立子板」。';
  } else if (boards.length) {
    hint = '当前没有选中的 PCB；BOM / 坐标 / PDF 需要先在「原理图库存」选中板卡。';
  }

  const createBoard = el('input', {
    type: 'checkbox',
    checked: Boolean(m.assetsCreateBoard),
    onchange: (event) => {
      m.assetsCreateBoard = event.target.checked;
    },
  });

  const panel = el('section', { class: 'panel' }, [
    el('h2', {}, '同步工程资料'),
    el('p', { class: 'muted' },
      '把当前工程的整工程备份、PCB BOM、位号坐标和 PCB PDF 备份到服务器项目。只做资料归档：不改变库存，不生成领用单，也不替代实物发料。'),
    el('div', { class: 'grid-2', style: 'margin-top:10px' }, [
      field('资料归属子板（可选）', boardSelect, hint),
      field('没有匹配时建立子板', el('label', { class: 'row', style: 'gap:6px;flex-direction:row;align-items:center' }, [createBoard, '按当前 PCB 名称建立子板']),
        '仅在 EDA 板卡在服务器项目里找不到同名子板时使用'),
    ]),
    el('div', { class: 'row', style: 'margin-top:12px;flex-wrap:wrap' }, [
      el('button', {
        class: 'btn primary',
        type: 'button',
        disabled: !canUpload,
        onclick: () => syncAssets('all'),
      }, m.assetsSubmitting ? '同步中…' : '同步全部资料'),
      el('button', {
        class: 'btn',
        type: 'button',
        disabled: !canUpload,
        onclick: () => syncAssets('project_archive'),
      }, '只传整工程备份'),
      el('button', {
        class: 'btn',
        type: 'button',
        disabled: !canUpload || !pcb,
        onclick: () => syncAssets('pcb'),
      }, '只传 PCB 资料'),
      el('button', {
        class: 'btn',
        type: 'button',
        disabled: m.assetsLoading || !m.projectId,
        onclick: () => loadProjectAssets(m.projectId),
      }, m.assetsLoading ? '读取中…' : '刷新已存资料'),
    ]),
    el('p', { class: 'muted', style: 'margin-top:8px' },
      '重复上传同一份文件会按内容哈希去重，不会产生副本。整工程备份需要 EDA 扩展的「工程管理 > 下载工程」权限。'),
  ]);

  if (m.assetsError) {
    panel.appendChild(el('div', { style: 'margin-top:8px' }, errorBox(m.assetsError, {
      retry: () => syncAssets(m.assetsRetryKind || 'all'),
      retryLabel: '重试同步',
    })));
  }
  if ((m.assetsExisting || []).length) {
    panel.appendChild(el('h3', { style: 'margin-top:12px' }, '已存资料'));
    panel.appendChild(table(
      [
        { label: '类型' },
        { label: '名称' },
        { label: '大小', num: true },
        { label: '上传时间' },
      ],
      m.assetsExisting.map((asset) => [
        ASSET_KIND_LABELS[asset.kind] || asset.kind || '—',
        asset.name || '—',
        fmtBytes(asset.size),
        fmtDate(asset.create_date || asset.uploaded_at || ''),
      ]),
    ));
  }
  return panel;
}

function fmtBytes(value) {
  const size = Number(value);
  if (!Number.isFinite(size) || size <= 0) return '—';
  if (size < 1024) return size + ' B';
  if (size < 1024 * 1024) return (size / 1024).toFixed(1) + ' KB';
  return (size / 1024 / 1024).toFixed(1) + ' MB';
}

function assetsResultSection(result) {
  const items = (result && result.items) || [];
  return section('资料同步结果', [
    el('p', {}, assetResultText(result)),
    items.length ? table(
      [
        { label: '资料' },
        { label: '结果' },
        { label: '说明' },
      ],
      items.map((item) => [
        item.name || ASSET_KIND_LABELS[item.kind] || item.kind || '—',
        item.status === 'ok' ? (item.duplicated ? '已存在' : '已上传') : item.status === 'skip' ? '跳过' : '失败',
        item.message || '—',
      ]),
    ) : el('p', { class: 'muted' }, '没有可同步的资料。'),
  ]);
}

async function loadProjectAssets(projectId) {
  const m = state.materials;
  const id = String(projectId || m.projectId || '');
  if (!id) return;
  m.assetsLoading = true;
  m.assetsError = null;
  render();
  try {
    const data = await call('projects.assets.list', {
      projectId: Number(id),
      boardId: m.assetsBoardId ? Number(m.assetsBoardId) : null,
    });
    if (String(m.projectId) !== id) return;
    m.assetsLoadedProject = id;
    m.assetsExisting = Array.isArray(data && data.assets) ? data.assets : [];
  } catch (error) {
    m.assetsError = error;
  } finally {
    m.assetsLoading = false;
    render();
  }
}

/**
 * 同步资料。`scope` 为 'all' | 'project_archive' | 'pcb'。
 *
 * 每个来源独立 try/catch：一个导出失败（例如没有打开 PCB）不能阻止整工程
 * 备份，反之亦然。结果逐项展示，失败原因原样透出，不假装成功。
 */
async function syncAssets(scope) {
  const m = state.materials;
  if (m.assetsSubmitting) return;
  if (!m.projectId) {
    toast('请先选择项目。', 'error');
    return;
  }
  m.assetsSubmitting = true;
  m.assetsError = null;
  m.assetsRetryKind = scope;
  m.assetsNotice = null;
  m.assetsResult = null;
  render();

  const items = [];
  const stamp = stampNow();
  const project = (m.projects || []).find((row) => String(row.id) === String(m.projectId)) || {};
  const projectName = project.name || ('project-' + m.projectId);
  const boards = m.boards || [];
  const pcb = (state.bom.pcbs || []).find((item) => item.uuid === state.bom.pcbUuid) || null;
  let boardId = m.assetsBoardId ? Number(m.assetsBoardId) : null;
  let boardError = null;

  try {
    if (scope === 'all' || scope === 'pcb') {
      if (pcb) {
        const matched = matchBoard(boards, pcb);
        if (matched) {
          boardId = Number(boardIdOf(matched)) || null;
        } else if (m.assetsCreateBoard) {
          try {
            const created = await call('projects.board_create', {
              project_id: Number(m.projectId),
              name: pcb.name || ('PCB ' + String(pcb.uuid || '').slice(0, 8)),
              code: pcb.uuid || '',
            });
            const newId = boardIdOf(created);
            if (newId) {
              boards.push(created);
              m.boards = boards;
              boardId = Number(newId);
            }
          } catch (error) {
            boardError = error;
            items.push({ kind: 'board', status: 'fail', name: '建立子板', message: String(error.message || error) });
          }
        }
      }
    }

    if (scope === 'all' || scope === 'project_archive') {
      try {
        const archive = await call('pcb.archive', {}, 180000);
        if (archive && archive.error) {
          items.push({
            kind: 'project_archive',
            status: 'fail',
            name: ASSET_KIND_LABELS.project_archive,
            message: archive.error.message || 'EDA 未返回工程备份',
          });
        } else if (archive && archive.base64) {
          await uploadAsset(m, {
            kind: 'project_archive',
            name: archive.name || archiveFileName(projectName, stamp),
            type: archive.type || 'application/octet-stream',
            base64: archive.base64,
            edaProjectUuid: (archive.project && archive.project.uuid) || '',
          }, items);
        } else if (archive && archive.tooLarge) {
          items.push({
            kind: 'project_archive',
            status: 'skip',
            name: ASSET_KIND_LABELS.project_archive,
            message: '文件超过 32 MB，未内联上传；请在 EDA 中手动导出后上传。',
          });
        } else {
          items.push({
            kind: 'project_archive',
            status: 'fail',
            name: ASSET_KIND_LABELS.project_archive,
            message: 'EDA 没有返回工程备份文件。',
          });
        }
      } catch (error) {
        items.push({
          kind: 'project_archive',
          status: 'fail',
          name: ASSET_KIND_LABELS.project_archive,
          message: String(error.message || error),
        });
      }
    }

    if (scope === 'all' || scope === 'pcb') {
      if (!pcb) {
        items.push({
          kind: 'bom_csv',
          status: 'skip',
          name: 'PCB BOM / 坐标 / PDF',
          message: '当前没有选中的 PCB；请到「原理图库存」选择板卡后再同步。',
        });
      } else {
        const pcbUuid = pcb.uuid;
        const pcbName = pcb.name || 'pcb';

        try {
          const bom = await call('pcb.bom', { pcbUuid }, 30000);
          const csv = bomCsv((bom && bom.rows) || []);
          await uploadAsset(m, {
            kind: 'bom_csv',
            name: bomFileName(pcbName, stamp),
            type: 'text/csv',
            base64: textToBase64(csv),
            boardId,
            edaBoardUuid: pcbUuid,
            note: 'EDA PCB BOM 导出（' + ((bom && bom.rows && bom.rows.length) || 0) + ' 行）',
          }, items);
        } catch (error) {
          items.push({ kind: 'bom_csv', status: 'fail', name: ASSET_KIND_LABELS.bom_csv, message: String(error.message || error) });
        }

        try {
          const pnp = await call('pcb.pnp', { pcbUuid }, 30000);
          const csv = pnpCsv((pnp && pnp.rows) || []);
          await uploadAsset(m, {
            kind: 'pnp_csv',
            name: pnpFileName(pcbName, stamp),
            type: 'text/csv',
            base64: textToBase64(csv),
            boardId,
            edaBoardUuid: pcbUuid,
            note: 'EDA 位号坐标导出（' + ((pnp && pnp.rows && pnp.rows.length) || 0) + ' 行）',
          }, items);
        } catch (error) {
          items.push({ kind: 'pnp_csv', status: 'fail', name: ASSET_KIND_LABELS.pnp_csv, message: String(error.message || error) });
        }

        try {
          const pdf = await call('pcb.pdf', { pcbUuid }, 60000);
          if (pdf && pdf.error) {
            items.push({ kind: 'pcb_pdf', status: 'fail', name: ASSET_KIND_LABELS.pcb_pdf, message: pdf.error.message || 'EDA 未返回 PDF' });
          } else if (pdf && pdf.base64) {
            await uploadAsset(m, {
              kind: 'pcb_pdf',
              name: pdf.name || pdfFileName(pcbName, stamp),
              type: pdf.type || 'application/pdf',
              base64: pdf.base64,
              boardId,
              edaBoardUuid: pcbUuid,
              note: 'EDA PCB PDF 导出',
            }, items);
          } else {
            items.push({ kind: 'pcb_pdf', status: 'skip', name: ASSET_KIND_LABELS.pcb_pdf, message: 'PDF 超过 16 MB 或未返回内容。' });
          }
        } catch (error) {
          items.push({ kind: 'pcb_pdf', status: 'fail', name: ASSET_KIND_LABELS.pcb_pdf, message: String(error.message || error) });
        }
      }
    }
  } finally {
    m.assetsSubmitting = false;
  }

  const summary = summarizeAssets(items);
  m.assetsResult = summary;
  m.assetsNotice = {
    tone: summary.failed ? (summary.ok ? 'warn' : 'error') : 'ok',
    title: summary.failed ? '部分资料未同步' : '资料同步完成',
    text: assetResultText(summary) + (boardError ? ' 子板建立失败：' + String(boardError.message || boardError) : ''),
  };
  render();
  if (m.projectId) void loadProjectAssets(m.projectId);
}

async function uploadAsset(m, input, items) {
  try {
    const result = await call('assets.upload', {
      projectId: Number(m.projectId),
      boardId: input.boardId || null,
      kind: input.kind,
      name: input.name,
      type: input.type,
      base64: input.base64,
      edaProjectUuid: input.edaProjectUuid || '',
      edaBoardUuid: input.edaBoardUuid || '',
      note: input.note || '',
    }, 200000);
    items.push({
      kind: input.kind,
      status: 'ok',
      name: input.name,
      duplicated: Boolean(result && result.duplicated),
      message: result && result.duplicated ? '服务器已有相同内容，未重复保存。' : fmtBytes(result && result.size),
    });
    return result;
  } catch (error) {
    items.push({
      kind: input.kind,
      status: 'fail',
      name: input.name,
      message: String(error.message || error),
    });
    return null;
  }
}

function renderPickPanel(m, borrowers) {
  const projects = m.projects || [];
  const projectSelect = selectBox({ class: 'grow', 'aria-label': '拣货项目', onChange: (value) => {onMaterialsProjectChange(value);}}, [
      el('option', { value: '' }, projects.length ? '请选择项目（必选）' : '暂无可选项目'),
      ...projects.map((project) =>
        el('option', {
          value: String(project.id),
          selected: String(m.projectId) === String(project.id),
        }, project.name || ('项目 #' + project.id)),
      ),
    ]);;

  const boardSelect = selectBox({ class: 'grow', 'aria-label': '子板', onChange: (value) => {m.pickBoardId = value;}}, [
      el('option', { value: '' }, m.boardsLoading ? '子板读取中…' : '项目级 / 不指定'),
      ...(m.boards || []).map((board) =>
        el('option', {
          value: String(boardIdOf(board)),
          selected: String(m.pickBoardId) === String(boardIdOf(board)),
        }, boardLabel(board)),
      ),
    ]);;

  const borrowerSelect = selectBox({ class: 'grow', 'aria-label': '拣货领用人', onChange: (value) => {m.pickBorrowerId = value;}}, [
      el('option', { value: '' }, '本人（按提交账号记录）'),
      ...(borrowers || []).map((borrower) =>
        el('option', {
          value: String(borrower.id),
          selected: String(m.pickBorrowerId) === String(borrower.id),
        }, (borrower.name || borrower.login || String(borrower.id)) + (borrower.is_self ? '（本人）' : '')),
      ),
    ]);;

  let boardHint = '先选择项目，再读取子板。';
  if (m.boardsLoading) boardHint = '正在读取子板…';
  else if (m.boardsError) boardHint = '子板读取失败，可按项目级继续。' + ' ' + ((m.boardsError && m.boardsError.message) || '');
  else if (m.projectId && m.boardsProjectId === String(m.projectId)) {
    boardHint = (m.boards || []).length
      ? '不选子板时按项目级 BOM 计算。'
      : '该项目没有子板，将按项目级 BOM 拣货。';
  }

  const generateButton = el('button', {
    class: 'btn primary',
    type: 'button',
    disabled: !m.projectId || m.pickSubmitting || Boolean(m.pickPending),
    onclick: () => openPickDispatch(),
  }, m.pickPending ? '先处理未决拣货单' : m.pickSubmitting ? '生成中…' : '生成拣货单');

  const panel = el('section', { class: 'panel' }, [
    el('h2', {}, '拣货方向（生成拣货单）'),
    el('p', { class: 'muted' },
      '按项目 BOM 的差额生成软预占拣货单；整项目出库会对未被库存覆盖的缺口另建缺料单。只生成单据，不扣库存；到货架扫码确认后才出库。'),
    el('div', { class: 'grid-2', style: 'margin-top:10px' }, [
      field('项目（必选）', projectSelect, '与下方「提交用料单」共用同一项目选择'),
      field('子板（可选）', boardSelect, boardHint),
      radioField('领取方向', 'pick-direction', [
        { value: 'refill', label: '需求补领' },
        { value: 'whole', label: '整项目出库' },
      ], m.pickDirection, (value) => {
        m.pickDirection = value;
        render();
      }),
      radioField('领取方式', 'pick-mode', [
        { value: 'bag', label: '按袋' },
        { value: 'exact', label: '按实际数量' },
      ], m.pickMode, (value) => {
        m.pickMode = value;
        render();
      }),
      field('领用人（可选）', borrowerSelect, '复用账号可见人员；不填按提交账号记录'),
    ]),
    el('div', { class: 'row', style: 'margin-top:12px' }, [generateButton]),
    el('p', { class: 'muted', style: 'margin-top:8px' },
      '本面板不会写库存，也不替代实发；到货架扫码确认后才过账。下方「提交用料单」保留为回退入口。'),
  ]);

  if (m.boardsError) {
    panel.appendChild(
      el('div', { style: 'margin-top:8px' }, errorBox(m.boardsError, {
        retry: () => loadProjectBoards(m.projectId),
        retryLabel: '重试读取子板',
      })),
    );
  }
  if (m.pickError) panel.appendChild(el('div', { style: 'margin-top:8px' }, errorBox(m.pickError)));

  return panel;
}

function pickResultSection(m) {
  const response = m.pickResult || {};
  const number = pickOrderNumber(response);
  const lines = pickLines(response);
  const uncovered = uncoveredRows(response);
  const shortages = shortageNumbers(response);
  const children = [
    el('dl', { class: 'kv' }, [
      el('dt', {}, '拣货单'), el('dd', {}, number || '—（本轮没有可预占的袋）'),
      el('dt', {}, '状态'), el('dd', {}, pickOrderState(response) || '—'),
      el('dt', {}, '过期时间'), el('dd', {}, fmtDate(pickOrderExpiresAt(response)) || '—'),
      el('dt', {}, '方向'), el('dd', {}, directionLabel(response.direction || (m.pickAttempt && m.pickAttempt.direction) || m.pickDirection)),
      el('dt', {}, '方式'), el('dd', {}, modeLabel(response.mode || (m.pickAttempt && m.pickAttempt.mode) || m.pickMode)),
    ]),
  ];
  if (lines.length) {
    children.push(table(
      [
        { label: '袋追溯码' },
        { label: '名称' },
        { label: '库位' },
        { label: '预占数量', num: true },
        { label: '状态' },
      ],
      lines.map((line) => [
        el('span', { class: 'mono' }, line.trace_code || ('#' + line.bag_id)),
        line.name || '—',
        line.location_path || line.location_code || '—',
        fmtQty(line.quantity),
        line.state || '—',
      ]),
    ));
  } else {
    children.push(el('p', { class: 'muted' }, '本轮没有可预占的实物袋。'));
  }
  children.push(el('h3', {}, '未覆盖缺口'));
  children.push(el('p', { class: 'muted' }, uncoveredSummaryText(uncovered)));
  if (uncovered.length) {
    children.push(table(
      [
        { label: '子板' },
        { label: '物料' },
        { label: '需求', num: true },
        { label: '已占', num: true },
        { label: '缺口', num: true },
      ],
      uncovered.map((row) => [
        row.board_name || '项目级',
        (row.name || row.item_key || '—') + (row.item_key && row.name ? ' · ' + row.item_key : ''),
        fmtQty(row.required_quantity),
        fmtQty(row.issued_quantity),
        fmtQty(row.shortage_quantity),
      ]),
    ));
  }
  children.push(el('h3', {}, '本轮缺料单'));
  children.push(shortages.length
    ? el('p', {}, '缺料单：' + shortages.join('、'))
    : el('p', { class: 'muted' }, '本轮没有生成缺料单。'));
  children.push(el('p', { class: 'muted', style: 'margin-top:8px' },
    '拣货单只是软预占。请到货架按袋扫码确认，确认后才会实际出库。'));
  return section('拣货结果', children);
}

function onMaterialsProjectChange(value) {
  const m = state.materials;
  const id = String(value || '');
  if (String(m.projectId) === id) {
    render();
    return;
  }
  m.projectId = id;
  m.boards = [];
  m.boardsProjectId = '';
  m.boardsError = null;
  m.pickBoardId = '';
  m.assetsBoardId = '';
  m.assetsExisting = [];
  m.assetsResult = null;
  m.assetsNotice = null;
  m.assetsError = null;
  // Keep an unresolved attempt: only its original request key may retry.
  if (!m.pickPending) {
    m.pickAttempt = null;
    m.pickResult = null;
    m.pickOutcome = null;
    m.pickNotice = null;
    m.pickError = null;
  }
  render();
  if (id) void loadProjectBoards(id);
}

async function loadProjectBoards(projectId) {
  const m = state.materials;
  const id = String(projectId || '');
  if (!id) {
    m.boards = [];
    m.boardsProjectId = '';
    m.boardsError = null;
    return;
  }
  if (m.boardsLoading) return;
  m.boardsLoading = true;
  m.boardsError = null;
  m.boardsProjectId = id;
  render();
  try {
    const data = await call('projects.boards', { project_id: Number(id) });
    if (String(m.projectId) !== id) return;
    const list = data && Array.isArray(data.boards) ? data.boards : [];
    m.boards = list.filter(Boolean);
    if (m.pickBoardId && !m.boards.some((board) => String(boardIdOf(board)) === String(m.pickBoardId))) {
      m.pickBoardId = '';
    }
  } catch (error) {
    if (String(m.projectId) === id) {
      m.boards = [];
      m.boardsError = error;
    }
  } finally {
    m.boardsLoading = false;
    render();
  }
}

function applyPickOutcome(materials, outcome, options = {}) {
  materials.pickOutcome = outcome;
  materials.pickNotice = pickNotice(outcome, options);
  if (outcome !== PICK_OUTCOME.SUCCESS) materials.pickResult = null;
}

async function openPickDispatch() {
  const m = state.materials;
  if (m.pickPending) {
    toast('有一张拣货单结果未知。请先用「原样重试」以同一请求号重发，或核对后放弃。', 'warn', 8000);
    return;
  }
  if (m.pickSubmitting) return;
  if (!m.projectId) {
    toast('请先选择项目。', 'error');
    return;
  }
  let attempt;
  try {
    attempt = freezePickAttempt({
      project_id: Number(m.projectId),
      board_id: m.pickBoardId ? Number(m.pickBoardId) : null,
      direction: m.pickDirection,
      mode: m.pickMode,
      borrower_id: m.pickBorrowerId ? Number(m.pickBorrowerId) : null,
      source_ref: state.bom.scan ? materialSourceRef() : '',
      note: '',
    });
  } catch (error) {
    m.pickError = error;
    render();
    toast(String(error.message || error), 'error', 6000);
    return;
  }
  m.pickAttempt = attempt;
  m.pickError = null;
  m.pickResult = null;
  m.pickOutcome = null;
  m.pickNotice = null;
  await submitPick(attempt);
}

/** 提交（或重试）已冻结的拣货请求。重试必须复用同一请求号。 */
async function submitPick(attempt) {
  const m = state.materials;
  let submitted;
  try {
    submitted = beginSubmit(attempt.draft);
  } catch (error) {
    m.pickError = error;
    toast(error.message, 'warn');
    render();
    return;
  }
  attempt.draft = submitted;
  m.pickAttempt = attempt;
  m.pickSubmitting = true;
  m.pickError = null;
  m.pickOutcome = null;
  m.pickNotice = null;
  render();
  try {
    const response = await call('picks.dispatch', pickRequestParams(attempt), 120000);
    const outcome = classifyPickResponse(response);
    m.pickSubmitting = false;
    if (outcome === PICK_OUTCOME.SUCCESS) {
      savePendingPick(null);
      attempt.draft = markSuccess(submitted, response);
      m.pickResult = response;
      const number = pickOrderNumber(response);
      applyPickOutcome(m, PICK_OUTCOME.SUCCESS, {
        number,
        count: pickLines(response).length,
        uncoveredCount: uncoveredRows(response).length,
        shortageCount: shortageNumbers(response).length,
        replayed: Boolean(response && response.replayed),
      });
      const done = pickToast(PICK_OUTCOME.SUCCESS, { number });
      toast(done.text, done.tone);
      render();
      return;
    }
    // Response without a recognisable dispatch result: keep the key retryable.
    attempt.draft = markFailure(submitted, { code: 'TIMEOUT_AMBIGUOUS', mayHaveBeenSent: true });
    savePendingPick({ requestKey: attempt.draft.key, attempt });
    applyPickOutcome(m, PICK_OUTCOME.UNKNOWN);
    const unknown = pickToast(PICK_OUTCOME.UNKNOWN);
    toast(unknown.text, unknown.tone, 6000);
    render();
  } catch (error) {
    const outcome = classifyPickError(error);
    attempt.draft = markFailure(submitted, error);
    m.pickSubmitting = false;
    m.pickError = error;
    if (outcome === PICK_OUTCOME.UNKNOWN) {
      savePendingPick({ requestKey: attempt.draft.key, attempt });
    } else {
      savePendingPick(null);
    }
    applyPickOutcome(m, outcome);
    const failed = pickToast(outcome);
    toast(failed.text + ' ' + String(error.message || error.code || error), failed.tone, 6000);
    render();
  }
}

async function retryPick() {
  const m = state.materials;
  if (m.pickSubmitting) return;
  const pending = m.pickPending;
  const attempt = m.pickAttempt || (pending && pending.attempt) || null;
  if (!attempt) {
    toast('没有可重试的拣货记录。请重新选择项目后生成。', 'error');
    return;
  }
  m.pickAttempt = attempt;
  await submitPick(attempt);
}

function discardPendingPick() {
  if (!state.materials.pickPending) return;
  savePendingPick(null);
  state.materials.pickAttempt = null;
  state.materials.pickResult = null;
  state.materials.pickOutcome = null;
  state.materials.pickNotice = null;
  state.materials.pickError = null;
  toast('已放弃未决拣货单。请先核对确实没有生成，再重新生成。', 'warn', 8000);
  render();
}

function renderMaterials() {
  if (!isActive()) {
    dom.view.appendChild(loginGate('项目用料'));
    return;
  }
  const m = state.materials;
  const bom = state.bom;
  const built = buildRequisitionRows(bom.rows || []);
  const borrowers = state.borrowers || [];

  dom.view.appendChild(
    el('section', { class: 'panel' }, [
      el('h2', {}, '项目用料'),
      el('p', { class: 'muted' }, '在嘉立创 EDA 里选项目和套数，把当前读取并确认的 BOM 提交为一张用料单。提交只生成单据，不扣库存、不占料、不替代；实际发料仍由仓管按 Odoo 实物袋办理。'),
    ]),
  );

  if (m.pending) dom.view.appendChild(pendingRequisitionBanner(m.pending));
  if (m.pickPending) dom.view.appendChild(pendingPickBanner(m.pickPending));

  /* --- 来源 BOM ------------------------------------------------------ */
  if (!bom.scan) {
    dom.view.appendChild(
      el('section', { class: 'panel' }, [
        el('h2', {}, '先读取 BOM'),
        el('p', { class: 'muted' }, '还没有读取当前工程 BOM。请先到「原理图库存」选择范围并「读取并对比」，确认无误后再回到这里提交用料单。'),
        el('button', { class: 'btn primary', type: 'button', onclick: () => nav('bom') }, '去读取 BOM'),
      ]),
    );
  } else {
    const skipped = built.skipped;
    // Unmapped (no LCSC C code) groups are never submitted: the contract needs
    // an item_key, and we must not guess or auto-pick a substitute.
    const noCode = Array.isArray(bom.unmappedGroups) ? bom.unmappedGroups.length : 0;
    const skippedTotal = skipped.length + noCode;
    const summaryPanel = el('section', { class: 'panel' }, [
      el('div', { class: 'grid-3' }, [
        stat('可提交行', fmtQty(built.rows.length)),
        stat('需求（单套）', fmtQty(built.rows.reduce((sum, row) => sum + (Number(row.qty_per_set) || 0), 0))),
        stat('未提交行', fmtQty(skippedTotal)),
      ]),
      el('p', { class: 'muted', style: 'margin-top:8px' },
        '来源：' + defaultSourceRef(bom.scan) + '（' + (bom.scan.source === 'bom' ? '工程 BOM 导出' : '原理图读取') + '）' +
        (bom.scannedAt ? ' · 读取时间 ' + fmtDate(bom.scannedAt) : '')),
    ]);
    if (skippedTotal) {
      summaryPanel.appendChild(
        el('div', { class: 'notice warn', style: 'margin-top:8px' },
          '有 ' + skippedTotal + ' 行没有可提交的物料身份（无 C 编号、未选档案或用量为 0），已跳过，不会提交。请在「原理图库存」核对后再提交。'),
      );
    }
    dom.view.appendChild(summaryPanel);

    if (built.rows.length) {
      dom.view.appendChild(
        section('将提交的 BOM 行（单套用量）', [
          table(
            [
              { label: 'C 编号' },
              { label: '名称' },
              { label: '单套用量', num: true },
              { label: '位号' },
            ],
            built.rows.map((row) => [
              el('span', { class: 'mono' }, row.catalog_code || row.item_key.replace('lcsc:', '')),
              row.name || '—',
              fmtQty(row.qty_per_set),
              row.designators || '—',
            ]),
          ),
        ]),
      );
    }
  }

  /* --- 拣货方向（新主入口：软预占 / 缺料单） -------------------------- */
  dom.view.appendChild(renderPickPanel(m, borrowers));
  if (m.pickNotice) {
    dom.view.appendChild(
      el('div', { class: 'notice ' + m.pickNotice.tone, style: 'margin-top:10px' }, [
        el('strong', {}, m.pickNotice.title + '：'),
        m.pickNotice.text,
      ]),
    );
  }
  if (m.pickOutcome === PICK_OUTCOME.UNKNOWN && m.pickAttempt && !m.pickPending) {
    dom.view.appendChild(
      el('div', { style: 'margin-top:8px' }, [
        el('p', { class: 'muted' }, '本次请求号：' + shortKey(m.pickAttempt.draft.key) + '（原样重试会复用同一请求号）'),
        el('div', { class: 'row' }, [
          el('button', { class: 'btn primary', type: 'button', disabled: m.pickSubmitting, onclick: () => retryPick() }, m.pickSubmitting ? '重试中…' : '原样重试（同一请求号）'),
          el('button', { class: 'btn', type: 'button', onclick: () => copyText(m.pickAttempt.draft.key, '已复制请求号') }, '复制请求号'),
        ]),
      ]),
    );
  }
  if (m.pickOutcome === PICK_OUTCOME.SUCCESS && m.pickResult) {
    dom.view.appendChild(pickResultSection(m));
  }

  /* --- 同步工程资料（只备份，不扣库存） -------------------------------- */
  dom.view.appendChild(renderAssetsPanel(m));
  if (m.assetsNotice) {
    dom.view.appendChild(
      el('div', { class: 'notice ' + m.assetsNotice.tone, style: 'margin-top:10px' }, [
        el('strong', {}, m.assetsNotice.title + '：'),
        m.assetsNotice.text,
      ]),
    );
  }
  if (m.assetsResult) dom.view.appendChild(assetsResultSection(m.assetsResult));

  /* --- 提交用料单（旧入口，保留为回退） ------------------------------- */
  const projects = m.projects || [];
  const projectSelect = selectBox({ class: 'grow', 'aria-label': '选择项目', onChange: (value) => {onMaterialsProjectChange(value);}}, [
      el('option', { value: '' }, projects.length ? '请选择项目（不会自动选择）' : '暂无可选项目'),
      ...projects.map((project) =>
        el(
          'option',
          { value: String(project.id), selected: String(m.projectId) === String(project.id) },
          (project.name || ('项目 #' + project.id)) + (project.owner_name ? '（' + project.owner_name + '）' : ''),
        ),
      ),
    ]);;

  const projectNameInput = el('input', {
    type: 'text',
    value: m.projectName,
    placeholder: '选中项目时忽略；没有项目时填新项目名称',
  });
  projectNameInput.addEventListener('input', () => {
    m.projectName = projectNameInput.value;
  });

  const setsInput = el('input', { type: 'number', min: '1', step: '1', value: m.sets, 'aria-label': '计划套数' });
  setsInput.addEventListener('input', () => {
    m.sets = setsInput.value;
  });

  const sourceRefInput = el('input', { type: 'text', value: m.sourceRef || defaultSourceRef(bom.scan || {}), class: 'mono' });
  sourceRefInput.addEventListener('input', () => {
    m.sourceRef = sourceRefInput.value;
  });

  const noteInput = el('input', { type: 'text', value: m.note, placeholder: '可选，写入用料单备注' });
  noteInput.addEventListener('input', () => {
    m.note = noteInput.value;
  });

  const borrowerSelect = selectBox({ class: 'grow', 'aria-label': '领用人', onChange: (value) => {m.borrowerId = value;}}, [
      el('option', { value: '' }, '本人（服务器按提交账号记录）'),
      ...borrowers.map((borrower) =>
        el(
          'option',
          { value: String(borrower.id), selected: String(m.borrowerId) === String(borrower.id) },
          (borrower.name || borrower.login || String(borrower.id)) + (borrower.is_self ? '（本人）' : ''),
        ),
      ),
    ]);;

  const form = el('section', { class: 'panel' }, [
    el('div', { class: 'row', style: 'justify-content:space-between' }, [
      el('h2', { style: 'margin:0' }, '提交用料单'),
      el('div', { class: 'row' }, [
        el('button', { class: 'btn', type: 'button', disabled: m.projectsLoading, onclick: () => loadProjects() }, m.projectsLoading ? '刷新中…' : '刷新项目'),
        el('button', { class: 'btn', type: 'button', onclick: () => createProjectFromName() }, '建立项目'),
      ]),
    ]),
    el('div', { class: 'grid-2', style: 'margin-top:10px' }, [
      field('项目', projectSelect, '只显示当前账号有权限的项目'),
      field('或新建项目名称', projectNameInput, '没有合适项目时填写；选中项目后此项忽略'),
      field('计划套数', setsInput, '用料需求 = 单套用量 × 套数'),
      field('来源标识', sourceRefInput, '记录 EDA 来源；默认按本次读取范围生成'),
      field('领用人（可选）', borrowerSelect, '普通下单默认本人；代领需服务端权限'),
      field('备注（可选）', noteInput, '最多 500 字'),
    ]),
    el('div', { class: 'row', style: 'margin-top:12px' }, [
      el('button', {
        class: 'btn primary',
        type: 'button',
        disabled: !built.rows.length || m.submitting || Boolean(m.pending),
        onclick: () => openRequisitionSubmit(),
      }, m.pending ? '先处理未决用料单' : m.submitting ? '提交中…' : '提交用料单'),
    ]),
    el('p', { class: 'muted', style: 'margin-top:8px' }, '提交不会改变库存，也不代表已经发料；库存变动只在仓管实际发袋时发生。'),
  ]);

  if (m.projectsError) form.appendChild(el('div', { style: 'margin-top:10px' }, errorBox(m.projectsError, { retry: () => loadProjects() })));
  dom.view.appendChild(form);

  if (m.notice) {
    dom.view.appendChild(
      el('div', { class: 'notice ' + m.notice.tone, style: 'margin-top:10px' }, [
        el('strong', {}, m.notice.title + '：'),
        m.notice.text,
      ]),
    );
  }
  if (m.outcome === REQUISITION_OUTCOME.UNKNOWN && m.attempt) {
    dom.view.appendChild(
      el('div', { style: 'margin-top:8px' }, [
        el('p', { class: 'muted' }, '本次请求号：' + shortKey(m.attempt.draft.key) + '（原样重试会复用同一请求号）'),
        el('div', { class: 'row' }, [
          el('button', { class: 'btn primary', type: 'button', disabled: m.submitting, onclick: () => retryRequisition() }, m.submitting ? '重试中…' : '原样重试（同一请求号）'),
          el('button', { class: 'btn', type: 'button', onclick: () => copyText(m.attempt.draft.key, '已复制请求号') }, '复制请求号'),
        ]),
      ]),
    );
  }
  if (m.error) dom.view.appendChild(el('div', { style: 'margin-top:8px' }, errorBox(m.error)));

  if (m.outcome === REQUISITION_OUTCOME.SUCCESS && m.result) {
    const req = requisitionOf(m.result) || m.result || {};
    dom.view.appendChild(
      section('用料单已提交', [
        el('dl', { class: 'kv' }, [
          el('dt', {}, '单号'), el('dd', {}, requisitionNumber(m.result) || '—'),
          el('dt', {}, '状态'), el('dd', {}, req.state || req.status || '—'),
          el('dt', {}, '项目'), el('dd', {}, req.project_name || (req.project_id ? '#' + req.project_id : (m.attempt && m.attempt.project_name) || '—')),
          el('dt', {}, '套数'), el('dd', {}, fmtQty(req.sets || (m.attempt && m.attempt.sets) || 0)),
        ]),
        el('p', { class: 'muted', style: 'margin-top:8px' }, '可在同一库存账号的「我的用料单」查看进度；实际发料按 Odoo 实时库存办理。'),
      ]),
    );
  }

  if (isActive() && !m.projectsLoaded && !m.projectsLoading && !m.projectsError) void loadProjects();
  // Lazily read sub-boards once a project is selected (also after a panel reload).
  if (isActive() && m.projectId && !m.boardsLoading && m.boardsProjectId !== String(m.projectId)) {
    void loadProjectBoards(m.projectId);
  }
  if (isActive() && m.projectId && !m.assetsLoading && m.assetsLoadedProject !== String(m.projectId)) {
    m.assetsLoadedProject = String(m.projectId);
    void loadProjectAssets(m.projectId);
  }
}

function pendingRequisitionBanner(pending) {
  const attempt = (pending && pending.attempt) || {};
  const project = attempt.project_name || (attempt.project_id ? '#' + attempt.project_id : '—');
  return el('section', { class: 'panel pending-outbound', role: 'alert' }, [
    el('h2', {}, '有一张用料单结果未知'),
    el('p', {}, '服务器没有返回明确的用料单：这次提交可能已经创建，也可能没有。本页不会显示已提交，也不会开始新的提交。'),
    el('p', { class: 'muted' },
      '项目 ' + project + ' · ' + fmtQty(attempt.sets || 0) + ' 套 · 请求号 ' + shortKey(pending.requestKey)),
    el('div', { class: 'row' }, [
      el('button', { class: 'btn primary', type: 'button', onclick: () => retryRequisition() }, '原样重试（同一请求号）'),
      el('button', { class: 'btn', type: 'button', onclick: () => copyText(pending.requestKey, '已复制请求号') }, '复制请求号'),
      el('button', {
        class: 'btn',
        type: 'button',
        onclick: async () => {
          const ok = await confirmModal(
            '放弃未决用料单？',
            el('p', {}, '请先在库存账号的「我的用料单」或请求记账里按请求号核对。只有确认它没有创建，才能放弃；放弃后再次提交会使用新的请求号。'),
            '核对后放弃',
          );
          if (ok) discardPendingRequisition();
        },
      }, '核对后放弃'),
    ]),
  ]);
}

function materialSourceRef() {
  const m = state.materials;
  return (m.sourceRef || '').trim() || defaultSourceRef(state.bom.scan || {});
}

async function loadProjects() {
  const m = state.materials;
  if (m.projectsLoading) return;
  m.projectsLoading = true;
  m.projectsError = null;
  render();
  try {
    const collected = [];
    let cursor = null;
    for (let page = 0; page < 20; page += 1) {
      const data = await call('projects.list', { query: '', limit: 100, cursor });
      const list = Array.isArray(data && data.projects)
        ? data.projects
        : Array.isArray(data) ? data : [];
      for (const project of list) {
        if (!project) continue;
        const id = project.project_id !== undefined ? project.project_id : project.id;
        if (id) collected.push({ ...project, id });
      }
      cursor = data && data.next_cursor ? data.next_cursor : null;
      if (!cursor) break;
    }
    m.projects = collected;
    m.projectsLoaded = true;
    // Never auto-select. Drop a stale selection that is no longer accessible.
    if (m.projectId && !m.projects.some((project) => String(project.id) === String(m.projectId))) {
      m.projectId = '';
    }
  } catch (error) {
    m.projectsError = error;
  } finally {
    m.projectsLoading = false;
    render();
  }
}

async function createProjectFromName() {
  const m = state.materials;
  const name = String(m.projectName || '').trim();
  if (!name) {
    toast('请先在「或新建项目名称」里填写项目名。', 'warn');
    return;
  }
  try {
    const data = await call('projects.create', { name });
    const project = (data && data.project) || data || {};
    m.projectName = '';
    await loadProjects();
    const id = project.project_id !== undefined ? project.project_id : project.id;
    if (id) m.projectId = String(id);
    toast('项目已建立：' + (project.name || name), 'ok');
    render();
  } catch (error) {
    toast('建立项目失败：' + ((error && (error.message || error.code)) || String(error)), 'error', 6000);
  }
}

async function openRequisitionSubmit() {
  const m = state.materials;
  if (m.pending) {
    toast('有一张用料单结果未知。请先用「原样重试」以同一请求号重发，或核对后放弃。', 'warn', 8000);
    return;
  }
  if (m.submitting) return;
  const built = buildRequisitionRows(state.bom.rows || []);
  if (!built.rows.length) {
    toast('没有可提交的 BOM 行，请先在「原理图库存」读取并对比。', 'error');
    return;
  }
  const projectId = m.projectId ? Number(m.projectId) : null;
  const projectName = (m.projectName || '').trim();
  if (!projectId && !projectName) {
    toast('请选择项目，或填写新项目名称。', 'error');
    return;
  }
  const sets = Number(m.sets);
  if (!Number.isInteger(sets) || sets <= 0) {
    toast('套数必须是大于 0 的整数。', 'error');
    return;
  }

  const content = el('div', {}, [
    el('div', { class: 'grid-2' }, [
      field('项目', el('span', {}, projectId ? (m.projects.find((p) => String(p.id) === String(projectId)) || {}).name || ('#' + projectId) : projectName)),
      field('计划套数', el('span', {}, fmtQty(sets))),
      field('来源标识', el('span', { class: 'mono' }, materialSourceRef())),
      field('领用人', el('span', {}, m.borrowerId ? '#' + m.borrowerId : '本人（提交账号）')),
    ]),
    (built.skipped.length + (Array.isArray(state.bom.unmappedGroups) ? state.bom.unmappedGroups.length : 0))
      ? el('div', { class: 'notice warn', style: 'margin-top:8px' },
        '有 ' + (built.skipped.length + (Array.isArray(state.bom.unmappedGroups) ? state.bom.unmappedGroups.length : 0)) +
        ' 行没有物料身份（无 C 编号或用量为 0），将被跳过，不会提交。')
      : null,
    table(
      [
        { label: 'C 编号' },
        { label: '名称' },
        { label: '单套用量', num: true },
        { label: '总需求', num: true },
      ],
      built.rows.map((row) => [
        el('span', { class: 'mono' }, row.catalog_code || row.item_key.replace('lcsc:', '')),
        row.name || '—',
        fmtQty(row.qty_per_set),
        fmtQty((Number(row.qty_per_set) || 0) * sets),
      ]),
    ),
    el('p', { class: 'muted', style: 'margin-top:8px' }, '确认后只创建用料单，不扣库存、不占料；相同请求号重试返回原单号，不会生成第二张。'),
  ]);

  const ok = await confirmModal('提交项目用料单（' + built.rows.length + ' 行）', content, '确认提交');
  if (!ok) return;

  let attempt;
  try {
    attempt = freezeRequisitionAttempt({
      projectId,
      projectName: projectId ? '' : projectName,
      sets,
      rows: built.rows,
      sourceRef: materialSourceRef(),
      borrowerId: m.borrowerId ? Number(m.borrowerId) : null,
      note: m.note,
    });
  } catch (error) {
    m.error = error;
    render();
    toast(String(error.message || error), 'error', 6000);
    return;
  }
  m.attempt = attempt;
  m.error = null;
  m.result = null;
  m.outcome = null;
  m.notice = null;
  await submitRequisition(attempt);
}

function applyRequisitionOutcome(materials, outcome, options = {}) {
  materials.outcome = outcome;
  materials.notice = requisitionNotice(outcome, options);
  if (outcome !== REQUISITION_OUTCOME.SUCCESS) materials.result = null;
}

/** 提交（或重试）已冻结的用料单。重试必须复用同一请求号。 */
async function submitRequisition(attempt) {
  const m = state.materials;
  let submitted;
  try {
    submitted = beginSubmit(attempt.draft);
  } catch (error) {
    m.error = error;
    toast(error.message, 'warn');
    return;
  }
  attempt.draft = submitted;
  m.attempt = attempt;
  m.submitting = true;
  m.error = null;
  m.outcome = null;
  m.notice = null;
  render();
  try {
    const response = await call('requisitions.submit', requisitionRequestParams(attempt), 120000);
    const outcome = classifyRequisitionResponse(response);
    m.submitting = false;
    if (outcome === REQUISITION_OUTCOME.SUCCESS) {
      savePendingRequisition(null);
      attempt.draft = markSuccess(submitted, response);
      m.result = requisitionOf(response) || response;
      const number = requisitionNumber(m.result);
      const status = (m.result && (m.result.state || m.result.status)) || '';
      applyRequisitionOutcome(m, REQUISITION_OUTCOME.SUCCESS, {
        number,
        status,
        count: attempt.rows.length,
        replayed: Boolean(m.result && m.result.replayed),
      });
      const done = requisitionToast(REQUISITION_OUTCOME.SUCCESS, { number });
      toast(done.text, done.tone);
      render();
      return;
    }
    // Response without a requisition: treat as unknown, keep the key retryable.
    attempt.draft = markFailure(submitted, { code: 'TIMEOUT_AMBIGUOUS', mayHaveBeenSent: true });
    savePendingRequisition({ requestKey: attempt.draft.key, attempt });
    applyRequisitionOutcome(m, REQUISITION_OUTCOME.UNKNOWN);
    const unknown = requisitionToast(REQUISITION_OUTCOME.UNKNOWN);
    toast(unknown.text, unknown.tone, 6000);
    render();
  } catch (error) {
    const outcome = classifyRequisitionError(error);
    attempt.draft = markFailure(submitted, error);
    m.submitting = false;
    m.error = error;
    if (outcome === REQUISITION_OUTCOME.UNKNOWN) {
      savePendingRequisition({ requestKey: attempt.draft.key, attempt });
    } else {
      savePendingRequisition(null);
    }
    applyRequisitionOutcome(m, outcome);
    const failed = requisitionToast(outcome);
    toast(failed.text + ' ' + String(error.message || error.code || error), failed.tone, 6000);
    render();
  }
}

async function retryRequisition() {
  const m = state.materials;
  if (m.submitting) return;
  const pending = m.pending;
  const attempt = m.attempt || (pending && pending.attempt) || null;
  if (!attempt) {
    toast('没有可重试的用料单记录。请先重新读取 BOM 再提交。', 'error');
    return;
  }
  m.attempt = attempt;
  await submitRequisition(attempt);
}

function discardPendingRequisition() {
  if (!state.materials.pending) return;
  savePendingRequisition(null);
  state.materials.attempt = null;
  state.materials.result = null;
  state.materials.outcome = null;
  state.materials.notice = null;
  toast('已放弃未决用料单。请先在库存账号核对确实没有创建，再重新提交。', 'warn', 8000);
  render();
}

/* ------------------------------------------------------------------ */
/* One-click outbound (BOM -> bag allocation -> real issue)            */
/* ------------------------------------------------------------------ */

/**
 * Outbound lines. A row with an explicitly selected substitute issues ONLY the
 * candidate's C code for the gap; the original code is never issued as well.
 */
/**
 * 领用备注：既写明有编号行的等效替代，也写明无编号分组的替代。
 *
 * 用户要求「能选择并确定替代料」——选了什么必须留在领用单上，
 * 否则事后没法追溯这批料是按什么替换发的。
 */
function buildOutboundNote() {
  const parts = [substitutionNote(state.bom.rows)];
  const valueNote = valueSubstitutionNote(state.bom.unmappedGroups);
  if (valueNote) parts.push('无编号替代：' + valueNote);
  return parts.filter(Boolean).join('；').slice(0, 500);
}

function bomOutboundSourceLines(rows) {
  // 两部分：有 C 编号的行（含勾选的等效件），以及无编号但用户勾了替代料的分组。
  const lines = substituteLines(rows);
  const valueLines = valueSubstituteLines(state.bom.unmappedGroups);
  return lines.concat(valueLines);
}

async function openBomOutbound() {
  if (state.bom.pending) {
    toast('有一笔出库结果未知。请先用「原样重试」以同一请求号重发，或核对领用记录后放弃。', 'warn', 8000);
    return;
  }
  const out = state.bom.outbound;
  out.computing = true;
  out.error = null;
  out.shortage = null;
  out.plan = null;
  out.attempt = null;
  out.result = null;
  out.outcome = null;
  out.notice = null;
  out.sourceLines = bomOutboundSourceLines(state.bom.rows);
  render();
  try {
    const response = await call('inventory.outbound', { lines: out.sourceLines, dry_run: true });
    out.plan = (response && response.plan) || [];
    if (response && response.ok === false) out.shortage = response.shortage || [];
  } catch (error) {
    out.error = error;
  }
  out.computing = false;
  render();
  if (!out.error && !(out.shortage || []).length && (out.plan || []).length) await confirmBomOutbound();
}

/** Apply a terminal outcome to the page. Only SUCCESS renders success wording. */
function applyOutboundOutcome(out, outcome, options = {}) {
  out.outcome = outcome;
  out.notice = outboundNotice(outcome, options);
  if (outcome !== OUTBOUND_OUTCOME.SUCCESS) out.result = null;
}

async function confirmBomOutbound() {
  const out = state.bom.outbound;
  const borrowers = state.borrowers || [];
  if (!borrowers.length) {
    toast('没有可用的领用人，请先刷新连接或确认权限。', 'error');
    return;
  }
  const self = borrowers.find((borrower) => borrower.is_self);
  let borrowerId = String((self && self.id) || (borrowers[0] && borrowers[0].id) || '');
  let project = '';
  const borrowerSelect = selectBox({ class: 'grow', onChange: (value) => {borrowerId = value;}}, borrowers.map((borrower) =>
      el(
        'option',
        { value: String(borrower.id), selected: String(borrower.id) === borrowerId },
        (borrower.name || borrower.login || String(borrower.id)) + (borrower.is_self ? '（本人）' : ''),
      ),
    ));;
  const projectInput = el('input', { type: 'text', value: project, placeholder: '例如：2026 春季电源板' });
  projectInput.addEventListener('input', () => {
    project = projectInput.value;
  });
  const planRows = (out.plan || []).map((entry) => [
    el('span', { class: 'mono' }, String(entry.item_key).replace('lcsc:', '')),
    entry.name || '—',
    fmtQty(entry.need),
    entry.available === null ? '未知' : fmtQty(entry.available),
    (entry.bags || []).map((bag) => '袋#' + bag.bag_id + '×' + fmtQty(bag.quantity)).join(' '),
  ]);
  const content = el('div', {}, [
    el('div', { class: 'grid-2' }, [field('领用人', borrowerSelect, '必须是已建立的系统账号'), field('项目/用途', projectInput, '会写入领用单')]),
    table(
      [
        { label: 'C 编号' },
        { label: '名称' },
        { label: '需求', num: true },
        { label: '可用', num: true },
        { label: '按袋分配' },
      ],
      planRows,
    ),
    el('p', { class: 'muted' }, '确认后立即按袋扣减云端库存并生成领用单，不可撤销；归还需按原领用单，在 Odoo 网页端或 Flutter 客户端办理。'),
  ]);
  const ok = await confirmModal('一键出库（' + (out.plan || []).length + ' 个型号）', content, '确认出库');
  if (!ok) return;
  if (!project.trim()) {
    toast('请填写项目/用途。', 'error');
    return;
  }
  // A fresh confirmation always starts a NEW attempt (and therefore a new
  // request key). An existing UNKNOWN attempt is retried only via its own
  // 「原样重试」 button, never by re-running the confirm dialog.
  let attempt;
  try {
    attempt = freezeOutboundAttempt({
      borrowerId,
      project: project.trim(),
      note: buildOutboundNote(),
      plan: out.plan,
    });
  } catch (error) {
    out.error = error;
    render();
    toast(String(error.message || error), 'error', 6000);
    return;
  }
  out.attempt = attempt;
  out.shortage = null;
  out.result = null;
  out.outcome = null;
  out.notice = null;
  await submitBomOutbound(attempt);
}

/** Submit (or retry) the frozen attempt. Retry reuses the same request key. */
async function submitBomOutbound(attempt) {
  const out = state.bom.outbound;
  let submitted;
  try {
    submitted = beginSubmit(attempt.draft);
  } catch (error) {
    out.error = error;
    toast(error.message, 'warn');
    return;
  }
  attempt.draft = submitted;
  out.attempt = attempt;
  out.submitting = true;
  out.error = null;
  out.outcome = null;
  out.notice = null;
  render();
  try {
    const response = await call('inventory.outbound', outboundRequestParams(attempt), 120000);
    const outcome = classifyOutboundResponse(response);
    out.submitting = false;
    if (outcome === OUTBOUND_OUTCOME.SUCCESS) {
      savePendingOutbound(null);
      attempt.draft = markSuccess(submitted, response);
      out.result = response.result || null;
      applyOutboundOutcome(out, OUTBOUND_OUTCOME.SUCCESS, {
        count: (response.plan || attempt.plan || []).length,
        replayed: Boolean(response.result && response.result.replayed),
      });
      const done = outboundToast(OUTBOUND_OUTCOME.SUCCESS, {
        count: (response.plan || attempt.plan || []).length,
      });
      toast(done.text, done.tone);
      await runBom();
      // runBom() resets outbound state; restore the terminal success so the
      // operator still sees the real issue lines.
      state.bom.outbound.result = out.result;
      state.bom.outbound.outcome = OUTBOUND_OUTCOME.SUCCESS;
      state.bom.outbound.notice = out.notice;
      render();
      return;
    }
    if (outcome === OUTBOUND_OUTCOME.RECONFIRM) {
      // Nothing written; the frozen allocation is stale. Drop it and let the
      // operator re-preview against live stock.
      savePendingOutbound(null);
      attempt.draft = markFailure(submitted, { code: 'PRECONDITION_FAILED' });
      out.attempt = null;
      applyOutboundOutcome(out, OUTBOUND_OUTCOME.RECONFIRM);
      out.shortage = (response && response.shortage) || null;
      const redo = outboundToast(OUTBOUND_OUTCOME.RECONFIRM);
      toast(redo.text, redo.tone, 6000);
      render();
      return;
    }
    // FAILED / UNKNOWN from a business envelope: keep the attempt for retry.
    // UNKNOWN must stay retryable with the SAME key, so mark it ambiguous
    // rather than success (success would rotate the key on the next attempt).
    attempt.draft =
      outcome === OUTBOUND_OUTCOME.UNKNOWN
        ? markFailure(submitted, { code: 'TIMEOUT_AMBIGUOUS', mayHaveBeenSent: true })
        : markFailure(submitted, { code: (response && response.code) || 'FAILED' });
    if (outcome === OUTBOUND_OUTCOME.UNKNOWN) {
      savePendingOutbound({ requestKey: attempt.draft.key, attempt });
    } else {
      savePendingOutbound(null);
    }
    applyOutboundOutcome(out, outcome);
    out.error = null;
    const failed = outboundToast(outcome);
    toast(failed.text, failed.tone, 6000);
    render();
  } catch (error) {
    const outcome = classifyOutboundError(error);
    attempt.draft = markFailure(submitted, error);
    out.submitting = false;
    out.error = error;
    if (outcome === OUTBOUND_OUTCOME.UNKNOWN) {
      savePendingOutbound({ requestKey: attempt.draft.key, attempt });
    } else {
      savePendingOutbound(null);
    }
    applyOutboundOutcome(out, outcome);
    if (outcome === OUTBOUND_OUTCOME.RECONFIRM) out.attempt = null;
    const failed = outboundToast(outcome);
    // Include the server message, but never success wording for a non-success outcome.
    toast(failed.text + ' ' + String(error.message || error.code || error), failed.tone, 6000);
    render();
  }
}

async function retryBomOutbound() {
  const out = state.bom.outbound;
  if (out.submitting) return;
  const pending = state.bom.pending;
  const attempt = out.attempt || (pending && pending.attempt) || null;
  if (!attempt) {
    toast('没有可重试的出库记录。请先读取并对比，再重新发起。', 'error');
    return;
  }
  out.attempt = attempt;
  await submitBomOutbound(attempt);
}

/** Drops an unresolved record after the operator verified the real issue list. */
function discardPendingOutbound() {
  if (!state.bom.pending) return;
  savePendingOutbound(null);
  state.bom.outbound = emptyBomOutbound();
  toast('已放弃未决出库。请先核对 Odoo 领用记录，确认没有生效再重新发起。', 'warn', 8000);
  render();
}

async function fetchDetailMap(codes) {
  const result = new Map();
  let index = 0;
  const workers = Array.from({ length: Math.min(4, codes.length) }, async () => {
    while (index < codes.length) {
      const current = index;
      index += 1;
      const code = codes[current];
      try {
        result.set(code, { detail: await call('catalog.detail', { item_key: 'lcsc:' + code }) });
      } catch (error) {
        result.set(code, { error });
      }
    }
  });
  await Promise.all(workers);
  return result;
}

/**
 * One batch equivalents request for the whole BOM (never per line). Failures
 * are recorded separately and never block the main stock comparison.
 */
/**
 * 一个分组的候选单元格：每个候选可勾选。
 *
 * 用户要求「能选择并确定替代料」——勾选是唯一入口，绝不自动选。
 * 同一组只能选一条，勾第二条自动替换第一条。
 */
function renderValueCandidates(group) {
  const candidates = Array.isArray(group && group.candidates) ? group.candidates : [];
  if (!candidates.length) {
    return el('span', { class: 'muted' },
      group && group.query ? '实验室没有这个规格的现货' : '缺少值或封装，无法检索');
  }
  const chosen = group.substitute && group.substitute.item_key;
  return el('div', {}, candidates.map((item) => {
    const picked = chosen === item.item_key;
    const box = el('input', { type: 'checkbox', checked: picked });
    box.addEventListener('change', () => {
      state.bom.unmappedGroups = pickValueCandidate(
        state.bom.unmappedGroups, group.key, box.checked ? item.item_key : null);
      render();
    });
    // 实验室的识别主键是 SN，不是立创编号——后者只是给 EDA 做对应的辅助。
    const label = item.sn
      ? item.sn + '  ' + (item.name || '') + '  可用 ' + fmtQty(item.available)
      : (item.catalog_code || item.item_key || '—') + '  ' +
        (item.name || '') + '  可用 ' + fmtQty(item.lab_available_quantity);
    return el('label', { class: 'check', style: 'line-height:1.7' }, [
      box, el('span', { class: 'mono' }, label),
    ]);
  }));
}

/**
 * 无 C 编号器件：按「值 + 封装」查候选。
 *
 * 这些器件以前只出现在「未并入库存」表里，什么都帮不上。现在按值和封装去
 * 器件库搜，把候选列出来让用户自己判断——**绝不自动合并或替换**。
 */
async function loadValueMatches() {
  const bom = state.bom;
  const token = (bom.valueMatchToken || 0) + 1;
  bom.valueMatchToken = token;

  const groups = groupUnmappedByValue(bom.unmapped);
  bom.unmappedGroups = groups;
  const queries = groups.map((g) => g.query).filter(Boolean);
  if (!queries.length) {
    bom.valueMatchLoading = false;
    bom.valueMatchError = null;
    render();
    return;
  }

  bom.valueMatchLoading = true;
  bom.valueMatchError = null;
  render();
  try {
    const response = await call('catalog.valueMatch', { queries, limit: 3 }, 60000);
    if (bom.valueMatchToken !== token) return;
    bom.unmappedGroups = attachValueMatches(groups, response);
  } catch (error) {
    if (bom.valueMatchToken !== token) return;
    bom.valueMatchError = error;
  } finally {
    if (bom.valueMatchToken === token) {
      bom.valueMatchLoading = false;
      render();
    }
  }
}

async function loadBomEquivalents() {
  const bom = state.bom;
  const token = (bom.equivalentsToken || 0) + 1;
  bom.equivalentsToken = token;
  const requestLines = equivalentsRequestLines(bom.rows);
  if (!requestLines.length) {
    bom.equivalentsLoading = false;
    bom.equivalentsError = null;
    bom.rows = attachEquivalents(bom.rows, { lines: [] });
    render();
    return;
  }
  bom.equivalentsLoading = true;
  bom.equivalentsError = null;
  render();
  try {
    const response = await call('catalog.equivalents', { lines: requestLines, limit_per_line: 5 }, 60000);
    if (bom.equivalentsToken !== token) return;
    bom.rows = attachEquivalents(bom.rows, response);
  } catch (error) {
    if (bom.equivalentsToken !== token) return;
    bom.equivalentsError = error;
  } finally {
    if (bom.equivalentsToken === token) {
      bom.equivalentsLoading = false;
      render();
    }
  }
}

/* PCB board list + direct PCB BOM read                                */
/* ------------------------------------------------------------------ */

/** Load the board list once per panel session (or after an explicit reload). */
function ensurePcbs() {
  const bom = state.bom;
  if (!isActive() || bom.pcbsLoading || bom.pcbsLoaded) return;
  void loadPcbs();
}

async function loadPcbs() {
  const bom = state.bom;
  if (bom.pcbsLoading) return;
  // No render() before the first await: ensurePcbs runs inside renderBom and
  // a nested synchronous render would append the page twice.
  bom.pcbsLoading = true;
  bom.pcbError = null;
  try {
    const list = await call('pcb.list', {}, 20000);
    const pcbs = sortPcbs(Array.isArray(list) ? list : []);
    bom.pcbs = pcbs;
    if (!pcbs.some((pcb) => pcb.uuid === bom.pcbUuid)) {
      bom.pcbUuid = defaultPcbUuid(pcbs);
    }
  } catch (error) {
    bom.pcbError = error;
  } finally {
    bom.pcbsLoading = false;
    bom.pcbsLoaded = true;
    render();
  }
}

function reloadPcbs() {
  const bom = state.bom;
  bom.pcbsLoaded = false;
  bom.pcbError = null;
  void loadPcbs();
  render();
}

/**
 * Read the selected PCB's manufacture BOM and run it through the SAME
 * groupBom/compareLine pipeline as the schematic paths.
 *
 * Nothing is committed until `pcb.bom` returns valid rows: a failure keeps the
 * previous scan, rows, substitutes and board selection untouched.
 */
async function readSelectedPcbBom() {
  const bom = state.bom;
  if (bom.pcbReading) return;
  const uuid = bom.pcbUuid || defaultPcbUuid(bom.pcbs);
  if (!uuid) {
    bom.pcbReadError = { code: 'EDA_CONTEXT', message: '请先选择一块 PCB 板卡。' };
    render();
    return;
  }
  if (!bom.pcbUuid) bom.pcbUuid = uuid;

  bom.pcbReading = true;
  bom.pcbReadError = null;
  render();

  let succeeded = false;
  try {
    const response = await call('pcb.bom', { pcbUuid: uuid }, 60000);
    const prepared = preparePcbBom(response);
    if (!prepared.ok) {
      const error = new Error(prepared.error);
      error.code = 'PCB_BOM';
      throw error;
    }

    const grouped = groupBom(prepared.components);
    const details = await fetchDetailMap(grouped.lines.map((line) => line.code));
    const scannedAt = new Date().toISOString();

    bom.scan = {
      scope: 'pcb',
      source: 'pcb',
      provider: 'pcb_ManufactureData',
      pcb: prepared.pcb,
      components: prepared.components,
      warnings: prepared.warnings,
      scannedAt,
      totals: {
        lines: grouped.lines.length,
        components: prepared.components.length,
        quantity: grouped.lines.reduce((sum, line) => sum + line.quantity, 0),
        missingCode: grouped.unmapped.length,
      },
    };
    bom.warnings = prepared.warnings;
    bom.unmapped = grouped.unmapped;
    bom.grouped = grouped;
    bom.rows = grouped.lines.map((line) => {
      const entry = details.get(line.code);
      return compareLine(line, entry && entry.detail, entry && entry.error);
    });
    bom.summary = summarize(bom.rows);
    bom.scannedAt = scannedAt;
    bom.outbound = emptyBomOutbound();
    resetMaterialsDraft();
    succeeded = true;
  } catch (error) {
    Object.assign(bom, applyPcbReadFailure(bom, error));
  } finally {
    bom.pcbReading = false;
    render();
  }
  if (succeeded) {
    await loadBomEquivalents();
    await loadValueMatches();
  }
}

async function runBom() {
  const bom = state.bom;
  if (bom.scope === 'pcb') {
    // PCB 读取有自己的状态（pcbReading）和失败保留规则，交给它自己处理。
    await readSelectedPcbBom();
    return;
  }
  bom.loading = true;
  bom.error = null;
  render();
  try {
    const scan = bom.scope === 'project' ? await call('eda.bom', {}, 45000) : await call('eda.scan', { scope: bom.scope });
    let lines = Array.isArray(scan.lines) ? scan.lines : null;
    let unmapped = Array.isArray(scan.unmapped) ? scan.unmapped : [];
    if (!lines) {
      const grouped = groupBom(scan.components || []);
      lines = grouped.lines;
      unmapped = grouped.unmapped;
    }
    const details = await fetchDetailMap(lines.map((line) => line.code));
    bom.scan = scan;
    bom.warnings = scan.warnings || [];
    bom.unmapped = unmapped;
    bom.grouped = { lines, unmapped };
    bom.rows = lines.map((line) => {
      const entry = details.get(line.code);
      return compareLine(line, entry && entry.detail, entry && entry.error);
    });
    bom.summary = summarize(bom.rows);
    bom.scannedAt = scan.scannedAt;
    bom.outbound = emptyBomOutbound();
    resetMaterialsDraft();
  } catch (error) {
    bom.error = error;
  } finally {
    bom.loading = false;
    render();
  }
  if (!bom.error) await loadBomEquivalents();
  if (!bom.error) await loadValueMatches();
}

async function refreshBomStock() {
  const bom = state.bom;
  if (!bom.grouped || !bom.grouped.lines.length) {
    await runBom();
    return;
  }
  bom.refreshing = true;
  bom.error = null;
  render();
  try {
    const details = await fetchDetailMap(bom.grouped.lines.map((line) => line.code));
    bom.rows = bom.grouped.lines.map((line) => {
      const entry = details.get(line.code);
      return compareLine(line, entry && entry.detail, entry && entry.error);
    });
    bom.summary = summarize(bom.rows);
  } catch (error) {
    bom.error = error;
  } finally {
    bom.refreshing = false;
    render();
  }
  if (!bom.error) await loadBomEquivalents();
  if (!bom.error) await loadValueMatches();
}

function csvCell(value) {
  const text = String(value ?? '');
  return '"' + text.replace(/"/g, '""') + '"';
}

function exportBomCsv(rows) {
  const header = ['状态', 'C 编号', '名称', '型号', '位号', '需求', '可用', '缺口', '库位', '袋'];
  const lines = rows.map((row) => [
    BOM_STATUS_LABEL[row.status] || row.status,
    row.code,
    row.name,
    row.mpn,
    (row.designators || []).join(','),
    row.need,
    row.available === null ? '未知' : row.available,
    row.gap === null ? '未知' : row.gap,
    (row.locations || []).map((location) => locationSummary(location)).join(' '),
    bagTraceSummary(row.bags),
  ]);
  const csv = '\ufeff' + [header].concat(lines).map((line) => line.map(csvCell).join(',')).join('\r\n');
  try {
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = el('a', { href: url, download: 'bom-compare-' + Date.now() + '.csv', style: 'display:none' });
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast('已导出 CSV', 'ok');
  } catch (_) {
    copyText(csv, '当前环境不支持下载，已复制 CSV 文本');
  }
}

/* Settings / session                                                  */
/* ------------------------------------------------------------------ */

function renderSettings() {
  const settings = state.settings;
  const session = state.session;
  const bootstrap = state.bootstrap;
  const permissions = (bootstrap && bootstrap.permissions) || {};

  const serverInput = el('input', {
    type: 'text', value: settings.serverUrl,
    placeholder: 'https://team.l-creation.club', class: 'mono',
  });
  serverInput.addEventListener('input', () => {
    settings.serverUrl = serverInput.value.trim();
  });
  const tokenInput = el('input', {
    type: 'password',
    value: settings.token,
    placeholder: settings.hasToken ? '已保存；留空则沿用现有密钥' : '粘贴管理员给你的 EDA 密钥（eda_…）',
    autocomplete: 'off',
  });
  tokenInput.addEventListener('input', () => {
    settings.token = tokenInput.value.trim();
  });

  const panel = el('section', { class: 'panel' }, [
    el('h2', {}, '连接与账户'),
    el('p', { class: 'muted' }, 'EDA 插件用密钥直连服务器，不需要安装任何额外程序。密钥由库存管理员在网页端「管理 → EDA 插件密钥」里发放，绑定到你的账号。'),
    el('div', { class: 'grid-2' }, [
      field('服务器地址', serverInput, '默认 https://team.l-creation.club；内网可改为 http://192.168.31.105:8069。'),
      field('EDA 密钥', tokenInput, '形如 eda_xxxxxxxx。密钥明文保存在本机 EDA 配置里，与浏览器保存密码同一水位；离职时管理员可随时吊销。'),
    ]),
  ]);

  panel.appendChild(
    el('div', { class: 'row', style: 'margin-top:12px' }, [
      el('button', { class: 'btn primary', type: 'button', disabled: settings.busy, onclick: () => saveConnection() }, settings.busy ? '连接中…' : '保存并连接'),
      el('button', { class: 'btn danger', type: 'button', disabled: settings.busy || !session.active, onclick: () => logout() }, '断开并清除密钥'),
    ]),
  );

  if (settings.error) panel.appendChild(el('div', { style: 'margin-top:10px' }, errorBox(settings.error)));
  if (settings.message) panel.appendChild(el('div', { class: 'notice ok', style: 'margin-top:10px' }, settings.message));

  panel.appendChild(el('h3', {}, '当前会话'));
  panel.appendChild(
    el('dl', { class: 'kv' }, [
      el('dt', {}, '状态'), el('dd', {}, session.active ? '已连接' : '未连接'),
      el('dt', {}, '服务器'), el('dd', {}, settings.serverUrl || '—'),
      el('dt', {}, '用户'), el('dd', {}, session.active ? (session.name || '') + '（' + (session.username || '') + '）' : '—'),
      el('dt', {}, 'UID'), el('dd', {}, session.uid ? String(session.uid) : '—'),
    ]),
  );

  if (bootstrap) {
    panel.appendChild(el('h3', {}, '权限（服务器返回）'));
    panel.appendChild(
      table(
        [{ label: '能力' }, { label: '允许' }],
        [
          ['一键出库（领用）', permissions.can_issue],
          ['代他人领用', permissions.can_issue_for_others],
          ['管理员', permissions.is_manager],
        ].map(([label, value]) => [label, value ? '是' : '否']),
      ),
    );
    panel.appendChild(el('p', { class: 'muted', style: 'margin-top:8px' }, '权限以 Odoo 服务器校验为准；插件不能越权。'));
  } else if (session.active) {
    panel.appendChild(
      el('div', { class: 'row', style: 'margin-top:10px' }, [
        el('button', { class: 'btn', type: 'button', onclick: () => loadBootstrap() }, '刷新权限与库位'),
        state.bootstrapError ? errorBox(state.bootstrapError) : el('span', { class: 'muted' }, state.bootstrapLoading ? '正在读取…' : '尚未读取权限。'),
      ]),
    );
  }

  panel.appendChild(el('h3', {}, '使用提示'));
  panel.appendChild(
    el('ul', { class: 'list' }, [
      el('li', {}, '没有密钥时，请找库存管理员在网页端「管理」页发放；离职或换机时管理员可以吊销旧密钥。'),
      el('li', {}, '「一键出库」要在确认弹窗后才会写入 Odoo；入库、归还、扫码追溯请在网页端或 Flutter 客户端办理。'),
      el('li', {}, '如果账号没有对应权限，界面会显示服务器返回的权限提示。'),
    ]),
  );

  dom.view.appendChild(panel);
}

async function saveConnection() {
  const settings = state.settings;
  if (!settings.token && !settings.hasToken) {
    settings.error = { code: 'VALIDATION_ERROR', message: '请填写 EDA 密钥。没有的话请找库存管理员发放。' };
    render();
    return;
  }
  settings.busy = true;
  settings.error = null;
  settings.message = null;
  render();
  try {
    const payload = { serverUrl: settings.serverUrl };
    if (settings.token) payload.token = settings.token;
    const result = await call('config.save', payload, 60000);
    state.init.config = result.config;
    state.session = result.session;
    state.sessionError = null;
    settings.hasToken = Boolean(result.config && result.config.hasToken);
    settings.token = '';
    settings.message = '已连接：' + ((result.session && result.session.name) || '') +
      '（' + ((result.session && result.session.username) || '') + '）';
    state.bootstrap = null;
    state.bootstrapError = null;
    state.borrowers = [];
    resetMaterialsForAccount();
    toast('已连接', 'ok');
    void loadBootstrap();
  } catch (error) {
    settings.error = error;
  } finally {
    settings.busy = false;
    render();
  }
}

async function logout() {
  const settings = state.settings;
  settings.busy = true;
  settings.error = null;
  settings.message = null;
  render();
  try {
    await call('session.disconnect');
    state.session = { active: false, uid: null, sessionMode: 'none' };
    state.init.session = state.session;
    state.bootstrap = null;
    state.bootstrapError = null;
    state.borrowers = [];
    resetMaterialsForAccount();
    settings.hasToken = false;
    settings.message = '已断开，本机保存的密钥已清除。';
    toast('已断开', 'ok');
  } catch (error) {
    settings.error = error;
  } finally {
    settings.busy = false;
    render();
  }
}

/* ------------------------------------------------------------------ */
/* Diagnostics                                                         */
/* ------------------------------------------------------------------ */

function renderDiagnostics() {
  const diag = state.diagnostics;
  const panel = el('section', { class: 'panel' }, [
    el('h2', {}, '诊断'),
    el('p', { class: 'muted' }, '日志会脱敏 password/token/session_id/cookie/authorization；仍建议只把必要片段交给管理员。'),
  ]);
  if (diag.error) panel.appendChild(errorBox(diag.error, { retry: () => loadDiagnostics() }));
  panel.appendChild(
    el('div', { class: 'row', style: 'margin-top:10px' }, [
      el('button', { class: 'btn primary', type: 'button', disabled: diag.loading, onclick: () => loadDiagnostics() }, diag.loading ? '读取中…' : '刷新'),
      el('button', { class: 'btn', type: 'button', disabled: !diag.data, onclick: () => copyText((diag.data && diag.data.text) || '', '已复制诊断日志') }, '复制日志'),
      el('button', {
        class: 'btn danger',
        type: 'button',
        disabled: !diag.data,
        onclick: async () => {
          try {
            await call('diag.clear');
            state.diagnostics.data = null;
            await loadDiagnostics();
            toast('日志已清空', 'ok');
          } catch (error) {
            toast(error.message, 'error');
          }
        },
      }, '清空'),
    ]),
  );

  if (diag.data) {
    const s = diag.data.state || {};
    const sdk = s.sdk || {};
    panel.appendChild(el('h3', {}, '环境'));
    panel.appendChild(
      el('dl', { class: 'kv' }, [
        el('dt', {}, '插件版本'), el('dd', {}, s.version || VERSION),
        el('dt', {}, '服务器 / 数据库'), el('dd', {}, ((s.config && s.config.serverUrl) || '—') + ' / ' + ((s.config && s.config.db) || '—')),
        el('dt', {}, '会话'), el('dd', {}, s.session && s.session.active ? '已登录（' + (s.session.sessionMode || '') + '）' : '未登录'),
        el('dt', {}, '认证方式'), el('dd', {}, s.session && s.session.active ? 'EDA 密钥（bearer）' : '未连接'),
        el('dt', {}, '网络接口'), el('dd', {}, sdk.clientUrl ? '可用' : '不可用'),
        el('dt', {}, '消息总线'), el('dd', {}, sdk.messageBus ? '可用' : '不可用'),
        el('dt', {}, 'sys_IFrame'), el('dd', {}, sdk.iframe ? '可用' : '不可用'),
        el('dt', {}, 'sys_Storage'), el('dd', {}, sdk.storage ? '可用' : '不可用'),
        el('dt', {}, '原理图器件/选中'), el('dd', {}, (sdk.schematicComponents ? '器件' : '无') + ' / ' + (sdk.schematicSelection ? '选中' : '无')),
      ]),
    );
    panel.appendChild(el('h3', {}, '接口'));
    panel.appendChild(
      el('pre', {}, [
        'POST /web/session/authenticate',
        'POST /web/session/get_session_info',
        'POST /web/session/destroy',
        'POST /lab/api/catalog/search|detail|categories|facets',
        'POST /lab/api/inventory/bootstrap',
        'POST /lab/api/eda/projects/list（项目用料）',
        'POST /lab/api/eda/requisitions/submit（项目用料提交，不扣库存）',
        'POST /lab/api/inventory/issue（仅经 inventory.outbound 一键出库调用）',
        'GET  /lab/api/asset?url=...（仅用于图片，同源白名单）',
      ].join('\n')),
    );
    panel.appendChild(el('h3', {}, '日志'));
    panel.appendChild(el('pre', {}, diag.data.text || '（暂无日志）'));
  }

  dom.view.appendChild(panel);
  if (!diag.data && !diag.loading) void loadDiagnostics();
}

async function loadDiagnostics() {
  state.diagnostics.loading = true;
  state.diagnostics.error = null;
  render();
  try {
    state.diagnostics.data = await call('diag.logs');
  } catch (error) {
    state.diagnostics.error = error;
  } finally {
    state.diagnostics.loading = false;
    render();
  }
}
