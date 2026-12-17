import { readUserConfig, writeUserConfig } from './bridge-client.js';

export const VERSION = '4.9.0';

export const TABS = [
  { id: 'inventory', label: '器件库' },
  { id: 'bom', label: '原理图库存' },
  { id: 'materials', label: '项目用料' },
  { id: 'settings', label: '连接设置' },
  { id: 'diagnostics', label: '诊断' },
];

export const ERROR_HINTS = {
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
  NO_SCHEMATIC: '当前不是原理图图页，请先在嘉立创 EDA 中打开原理图后再点击「放到原理图」。',
};

const PENDING_OUTBOUND_KEY = 'lab_eda_pending_outbound';
const PENDING_REQUISITION_KEY = 'lab_eda_pending_requisition';
const PENDING_PICK_KEY = 'lab_eda_pending_pick';

export function emptyBomOutbound() {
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

export const state = {
  bridge: null,
  keepalive: null,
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
    notes: [],
    notesCounts: null,
    notesLoading: false,
    notesError: null,
    notesKey: '',
    placingKey: '',
  },
  bom: {
    scope: 'selected',
    loading: false,
    refreshing: false,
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
    valueMatchLoading: false,
    valueMatchError: null,
    valueMatchToken: 0,
    unmappedGroups: null,
    equivalentsLoading: false,
    equivalentsError: null,
    equivalentsExpanded: new Set(),
    selfSuppliedKeys: new Set(),
    equivalentsToken: 0,
    outbound: emptyBomOutbound(),
    pending: null,
  },
  materials: {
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
    pending: null,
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
    pickPending: null,
    assetsBoardId: '',
    assetsCreateBoard: false,
    assetsRetryKind: 'all',
    assetsLoading: false,
    assetsError: null,
    assetsSubmitting: false,
    assetsResult: null,
    assetsNotice: null,
    assetsExisting: [],
    ibomBoardId: '',
    ibomPcbUuid: '',
    ibomPcbs: [],
    ibomPcbsLoaded: false,
    ibomPcbsLoading: false,
    ibomImportBom: true,
    ibomSyncing: false,
    ibomProgress: null,
    ibomStatusLoading: false,
    ibomStatus: null,
    ibomError: null,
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

export const dom = typeof document !== 'undefined'
  ? {
      version: document.getElementById('version'),
      statusLine: document.getElementById('status-line'),
      tabs: document.getElementById('tabs'),
      view: document.getElementById('view'),
      toasts: document.getElementById('toasts'),
      modalRoot: document.getElementById('modal-root'),
      btnDiagnostics: document.getElementById('btn-diagnostics'),
    }
  : {};

let renderHandler = () => {};

export function registerRender(fn) {
  renderHandler = typeof fn === 'function' ? fn : () => {};
}

export function render() {
  renderHandler();
}

export function nav(tab) {
  state.tab = tab;
  render();
}

export function isActive() {
  return Boolean(state.session && state.session.active);
}

export function outboundScope() {
  return {
    serverUrl: String((state.settings && state.settings.serverUrl) || ''),
    uid: state.session && state.session.uid ? Number(state.session.uid) : null,
  };
}

function loadScopedPending(storageKey) {
  const saved = readUserConfig(storageKey);
  if (!saved || typeof saved !== 'object' || !saved.attempt || !saved.requestKey) return null;
  if (!saved.attempt.draft || saved.attempt.draft.key !== saved.requestKey) return null;
  const scope = outboundScope();
  if (saved.serverUrl !== scope.serverUrl || Number(saved.uid) !== Number(scope.uid)) return null;
  return saved;
}

export function loadPendingOutbound() {
  return loadScopedPending(PENDING_OUTBOUND_KEY);
}

export function savePendingOutbound(value) {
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

export function loadPendingRequisition() {
  return loadScopedPending(PENDING_REQUISITION_KEY);
}

export function savePendingRequisition(value) {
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

export function loadPendingPick() {
  return loadScopedPending(PENDING_PICK_KEY);
}

export function savePendingPick(value) {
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

export function resetMaterialsDraft() {
  const materials = state.materials;
  materials.attempt = null;
  materials.result = null;
  materials.outcome = null;
  materials.notice = null;
  materials.error = null;
}

export function resetAssetsForAccount() {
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

export function resetPicksForAccount() {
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

export function resetMaterialsForAccount() {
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

export async function call(method, params = {}, timeoutMs) {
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

export async function refreshSession() {
  try {
    state.session = await call('session.status');
  } catch (_) {
    state.session = { active: false, uid: null, sessionMode: 'none' };
  }
  render();
}

export async function loadBootstrap() {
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
    } catch (_) {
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

export function ensureBootstrap() {
  if (!isActive() || state.bootstrap || state.bootstrapLoading) return;
  void loadBootstrap();
}
