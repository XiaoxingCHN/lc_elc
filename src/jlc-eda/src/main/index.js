/**
 * lab-inventory 4.0.0 — EDA Pro extension entry (画图助手).
 *
 * 网络路径：EDA sys_ClientUrl -> Odoo ``/lab/api/eda/*``，用
 * ``Authorization: bearer <EDA 密钥>`` 认证。
 *
 * 没有本机桥接、没有配对码、没有 Cookie 会话。EDA 的请求层无法携带 Cookie
 * （``Cookie`` 是 Fetch 禁止头），所以改用 Odoo 19 原生支持的 bearer 认证。
 * 密钥由库存管理员在网页端「管理」页发放，绑定到具体账号，可随时吊销。
 */

import { ApiError, ERROR_CODES } from '../shared/jsonrpc.js';
import { createLogger } from './logger.js';
import {
  DEFAULT_SERVER_URL,
  clearToken,
  loadConfig,
  saveConfig,
} from './config.js';
import { createSdkTransport } from './transport.js';
import { createOdooClient } from './odoo.js';
import { createLabApi } from './api.js';
import { handleOutbound } from '../shared/outbound.js';
import { getEda, placeDevice, resolveDevice, resolveEda, scanProjectBom, scanSchematic, toast } from './eda.js';
import {
  listProjectPcbs,
  readPcbBom,
  readPcbPdf,
  readPcbPickAndPlace,
  readProjectArchive,
} from './eda_assets.js';
import { listAvailablePcbs, readPcbIbom } from './eda_ibom.js';
import {
  installBridge,
  makeNonce,
  openExternalUrl,
  openOdooAction,
  openPanel,
  pingPanel,
  publishPanelProgress,
  publishTabSwitch,
  wakePanel,
} from './panel.js';
import { createUpdateChecker } from './update.js';
import { evaluateUpdate } from '../shared/update.js';

export const VERSION = '4.9.1';

/**
 * 宿主每次点菜单都会重新执行整个 bundle，模块级状态会丢。把运行时挂在
 * globalThis 上，切换菜单后不必重新用密钥握手。
 */
const RUNTIME_KEY = '__LAB_EDA_V4_RUNTIME__';
function runtimeStore() {
  if (!globalThis[RUNTIME_KEY]) {
    globalThis[RUNTIME_KEY] = {
      logger: createLogger(),
      config: null,
      client: null,
      api: null,
      bridge: null,
      transport: null,
      update: null,
      updatePromise: null,
      updateNotified: '',
    };
  }
  return globalThis[RUNTIME_KEY];
}
const RT = runtimeStore();
const logger = RT.logger;

let config = RT.config;
let client = RT.client;
let api = RT.api;
let bridge = RT.bridge;

function syncRuntime() {
  RT.config = config;
  RT.client = client;
  RT.api = api;
  RT.bridge = bridge;
}

function detectSdk() {
  const eda = resolveEda();
  return {
    available: Boolean(eda),
    clientUrl: Boolean(eda && eda.sys_ClientUrl && typeof eda.sys_ClientUrl.request === 'function'),
    iframe: Boolean(eda && eda.sys_IFrame && typeof eda.sys_IFrame.openIFrame === 'function'),
    storage: Boolean(eda && eda.sys_Storage && typeof eda.sys_Storage.getExtensionUserConfig === 'function'),
    messageBus: Boolean(eda && eda.sys_MessageBus && typeof eda.sys_MessageBus.rpcService === 'function'),
    schematicComponents: Boolean(
      eda && eda.sch_PrimitiveComponent && typeof eda.sch_PrimitiveComponent.getAll === 'function',
    ),
    schematicSelection: Boolean(
      eda && eda.sch_SelectControl && typeof eda.sch_SelectControl.getAllSelectedPrimitives === 'function',
    ),
    schematicPages: Boolean(
      eda && eda.dmt_Schematic && typeof eda.dmt_Schematic.getAllSchematicPagesInfo === 'function',
    ),
    libDevice: Boolean(eda && eda.lib_Device && typeof eda.lib_Device.get === 'function'),
    placeComponent: Boolean(
      eda && eda.sch_PrimitiveComponent && typeof eda.sch_PrimitiveComponent.placeComponentWithMouse === 'function',
    ),
  };
}

function resetRuntime(nextConfig) {
  config = nextConfig;
  const eda = getEda();
  const transport = createSdkTransport({ eda, logger });
  client = createOdooClient({ config, transport, logger });
  api = createLabApi(client);
  RT.transport = transport;
  syncRuntime();
  return { client, api };
}

function ensureRuntime() {
  if (!config) {
    try {
      config = loadConfig(getEda());
    } catch (error) {
      logger.warn('config.load_failed', { message: error.message });
      config = { serverUrl: DEFAULT_SERVER_URL, token: '' };
    }
  }
  if (!client) resetRuntime(config);
  syncRuntime();
  return { client, api };
}

function requireApi() {
  ensureRuntime();
  if (!api) throw new ApiError(ERROR_CODES.CONFIG, '接口客户端未初始化。');
  return api;
}

function publicConfig() {
  // 密钥**绝不**出现在这里：它只在保存时写进 sys_Storage，
  // 面板只需要知道「有没有配」。
  return {
    serverUrl: config ? config.serverUrl : DEFAULT_SERVER_URL,
    hasToken: Boolean(config && config.token),
  };
}

function publicState() {
  return {
    version: VERSION,
    config: publicConfig(),
    session: client ? client.publicSession() : { active: false, uid: null, sessionMode: 'none' },
    sdk: detectSdk(),
    update: RT.update || null,
  };
}

/** 更新检查用独立实例：它不依赖密钥，只要当前服务器地址。 */
function currentUpdateChecker() {
  if (!RT.updateChecker || RT.updateTransport !== RT.transport) {
    RT.updateChecker = createUpdateChecker({
      transport: RT.transport,
      logger,
      version: VERSION,
    });
    RT.updateTransport = RT.transport;
  }
  return RT.updateChecker;
}

/** 记下结果；同一版本每个宿主进程只提示一次。 */
function rememberUpdate(result) {
  RT.update = result || null;
  if (result && result.available && RT.updateNotified !== result.version) {
    RT.updateNotified = result.version;
    toast(
      '插件有新版本 v' + result.version + '，可在「库存联动 → 检查更新」下载。',
      'info',
      8,
    );
  }
  return result;
}

/** 打开面板时的静默检查：失败什么都不做。 */
async function silentUpdateCheck() {
  try {
    ensureRuntime();
    if (!config || !config.serverUrl) return null;
    const result = await currentUpdateChecker().check(config.serverUrl);
    return rememberUpdate(result);
  } catch (error) {
    logger.debug('update.skipped', { message: String((error && error.message) || error) });
    return null;
  }
}

/**
 * 保存配置并用密钥握手。
 *
 * 没有「登录」这一步——密钥本身就是凭证。保存后立刻调一次 ``/bootstrap``
 * 验证它有效，失败就把错误原样报给用户（而不是存下一个坏密钥）。
 */
async function applyConnection(input) {
  ensureRuntime();
  const nextConfig = {
    serverUrl: input.serverUrl !== undefined ? input.serverUrl : config.serverUrl,
    token: input.token !== undefined ? input.token : config.token,
  };
  const saved = await saveConfig(getEda(), nextConfig);
  if (client && client.publicSession().active) {
    try {
      client.disconnect();
    } catch (_) {
      /* 本地状态照常清空 */
    }
  }
  resetRuntime(saved);
  const session = await client.connect();
  return {
    config: publicConfig(),
    session,
  };
}

async function safeCurrentTheme() {
  try {
    const eda = resolveEda();
    if (eda && eda.sys_Window && typeof eda.sys_Window.getCurrentTheme === 'function') {
      const theme = await eda.sys_Window.getCurrentTheme();
      if (theme === 'light' || theme === 'dark') return theme;
    }
  } catch (_) {
    /* ignore */
  }
  return null;
}

async function dispatch(method, params) {
  switch (method) {
    case 'app.init': {
      ensureRuntime();
      const state = publicState();
      state.theme = await safeCurrentTheme();
      return state;
    }

    case 'config.save':
      return applyConnection(params || {});

    case 'session.connect': {
      ensureRuntime();
      const session = await client.connect();
      return { session, config: publicConfig() };
    }

    case 'session.disconnect':
      ensureRuntime();
      client.disconnect();
      await clearToken(getEda());
      config = Object.assign({}, config, { token: '' });
      resetRuntime(config);
      return { session: client.publicSession(), config: publicConfig() };

    case 'session.status':
      ensureRuntime();
      return client.publicSession();

    case 'catalog.search':
      return requireApi().search(params || {});

    case 'catalog.detail':
      return requireApi().detail(params && params.item_key);

    case 'catalog.categories':
      return requireApi().categories();

    case 'catalog.valueMatch':
      // 无 C 编号器件：按「值 + 封装」查候选（只返回候选，不自动合并）。
      return requireApi().valueMatch(
        params && params.queries,
        params && params.limit,
      );

    case 'catalog.equivalents':
      return requireApi().equivalents(
        params && params.lines,
        params && params.limit_per_line,
      );

    case 'catalog.notes.list':
      return requireApi().getCatalogNotes(params || {});

    case 'inventory.bootstrap':
      return requireApi().bootstrap();

    case 'inventory.locations':
      return requireApi().locations();

    case 'borrowers':
      return requireApi().borrowers();

    case 'inventory.issue':
      return requireApi().issue(params || {});

    case 'eda.scan': {
      const result = await scanSchematic({ scope: (params && params.scope) || 'page' });
      logger.info('eda.scan', {
        scope: result.scope,
        components: result.totals.components,
        missingCode: result.totals.missingCode,
      });
      return result;
    }

    case 'eda.bom': {
      const result = await scanProjectBom({});
      logger.info('eda.bom', { source: result.source, lines: (result.totals && result.totals.lines) || 0 });
      return result;
    }

    case 'eda.resolveDevice': {
      const result = await resolveDevice(params || {});
      logger.info('eda.resolveDevice', {
        code: result.code || '',
        candidates: (result.candidates && result.candidates.length) || 0,
      });
      return result;
    }

    case 'eda.placeDevice': {
      const result = await placeDevice(params || {});
      logger.info('eda.placeDevice', {
        uuid: result.uuid || '',
        libraryUuid: result.libraryUuid || '',
      });
      return result;
    }

    case 'pcb.list':
      return listProjectPcbs();

    case 'pcb.bom':
      return readPcbBom(params || {});

    case 'pcb.pnp':
      return readPcbPickAndPlace(params || {});

    case 'pcb.pdf':
      return readPcbPdf(params || {});

    case 'projects.create':
      return requireApi().projectsCreate(params || {});

    case 'projects.list':
      return requireApi().projectsList(params || {});

    case 'projects.boards':
      return requireApi().projectsBoards(params && params.project_id);

    case 'projects.board_create':
      return requireApi().projectsBoardCreate(params || {});

    case 'projects.board.ibom_get':
      return requireApi().getBoardIbom(params || {});

    case 'pcb.ibom.list':
      return listAvailablePcbs();

    case 'pcb.ibom.sync': {
      const input = params || {};
      const projectId = Number(input.project_id);
      const boardId = Number(input.board_id);
      if (!Number.isInteger(projectId) || projectId <= 0) {
        throw new ApiError(ERROR_CODES.VALIDATION_ERROR, '请先选择已有项目。', {
          fields: { project_id: 'required' },
        });
      }
      if (!Number.isInteger(boardId) || boardId <= 0) {
        throw new ApiError(ERROR_CODES.VALIDATION_ERROR, '请先选择已有子板（插件绝不自动新建子板）。', {
          fields: { board_id: 'required' },
        });
      }
      const nonce = bridge ? bridge.nonce : '';
      const readRes = await readPcbIbom({
        pcbUuid: input.pcbUuid,
        onProgress: (p) => publishPanelProgress(getEda(), nonce, p),
      });
      const importBomLines = [];
      if (input.importBom !== false && Array.isArray(readRes.bomRows)) {
        for (const row of readRes.bomRows) {
          const code = row && row.lcsc_code ? String(row.lcsc_code).trim().toUpperCase() : '';
          if (!/^C\d{4,}$/.test(code)) continue;
          const designators = Array.isArray(row.designators)
            ? row.designators.join(',')
            : String(row.designators || '');
          const qty = Number(row.quantity) || (Array.isArray(row.designators) ? row.designators.length : 1) || 1;
          importBomLines.push({
            item_key: 'lcsc:' + code,
            catalog_code: code,
            name: String(row.name || row.value || row.mpn || code).slice(0, 200),
            mpn: String(row.mpn || '').slice(0, 200),
            package: String(row.footprint || '').slice(0, 200),
            designators,
            qty_per_set: qty,
          });
        }
      }
      publishPanelProgress(getEda(), nonce, {
        stage: 'upload',
        done: 1,
        total: 1,
        message: '正在上传 iBOM 至 Odoo...',
      });
      const saved = await requireApi().saveBoardIbom({
        project_id: projectId,
        board_id: boardId,
        ibom: readRes.ibom,
        import_bom_lines: importBomLines.length ? importBomLines : undefined,
      });
      logger.info('pcb.ibom.sync', {
        project_id: projectId,
        board_id: boardId,
        source: readRes.source,
        components: readRes.meta && readRes.meta.componentCount,
        bom_imported: Boolean(saved && saved.bom_imported),
      });
      return Object.assign({}, saved, {
        pcb: readRes.pcb,
        read_source: readRes.source,
        meta: readRes.meta,
        warnings: readRes.warnings || [],
      });
    }

    case 'pcb.archive':
      return readProjectArchive(params || {});

    case 'assets.upload': {
      // Files cross the bridge as base64 JSON; the api layer rebuilds a Blob.
      const { base64ToBytes } = await import('../shared/assets.js');
      const input = params || {};
      const bytes = base64ToBytes(input.base64);
      if (!bytes.byteLength) {
        throw new ApiError(ERROR_CODES.VALIDATION_ERROR, '文件内容为空。', {
          fields: { file: 'required' },
        });
      }
      return requireApi().projectAssetUpload(Object.assign({}, input, {
        file: new File([bytes], String(input.name || 'file'), {
          type: String(input.type || 'application/octet-stream'),
        }),
      }));
    }

    case 'projects.assets.upload':
      return requireApi().projectAssetUpload(params || {});

    case 'projects.assets.list':
      return requireApi().projectAssetsList(params || {});

    case 'projects.assets.detail':
      return requireApi().projectAssetDetail(params || {});

    case 'picks.dispatch':
      return requireApi().picksDispatch(params || {});

    case 'picks.list':
      return requireApi().picksList(params || {});

    case 'picks.detail':
      return requireApi().picksDetail(params || {});

    case 'picks.cancel':
      return requireApi().picksCancel(params || {});

    case 'requisitions.submit':
      return requireApi().requisitionSubmit(params || {});

    case 'inventory.outbound': {
      // Legacy vs frozen behaviour lives in the shared handler so it can be
      // unit-tested without the EDA host. Odoo endpoint signatures unchanged.
      return handleOutbound(requireApi(), params || {}, {
        log: (event, fields) => logger.info(event, fields),
      });
    }

    case 'ui.open':
      ensureRuntime();
      return openOdooAction(config.serverUrl, params && params.action);

    case 'update.check': {
      // 用户主动触发：失败要把原因报出来，不能像静默检查那样吞掉。
      ensureRuntime();
      const payload = await currentUpdateChecker().fetchLatest(config.serverUrl);
      return rememberUpdate(evaluateUpdate(VERSION, payload));
    }

    case 'update.open': {
      ensureRuntime();
      const latest = RT.update && RT.update.available ? RT.update : null;
      if (!latest || !latest.url) {
        throw new ApiError(ERROR_CODES.VALIDATION_ERROR,
          '服务器没有提供可下载的新版本地址。',
          { fields: { url: 'missing' } });
      }
      return openExternalUrl(latest.url);
    }

    case 'diag.logs':
      ensureRuntime();
      return {
        state: publicState(),
        entries: logger.snapshot(),
        text: logger.toText(),
      };

    case 'diag.clear':
      logger.clear();
      return { ok: true };

    default:
      throw new ApiError(ERROR_CODES.BRIDGE, '未知的面板请求：' + String(method));
  }
}

async function openTab(tab, title, width, height) {
  ensureRuntime();
  const eda = getEda();
  if (bridge && bridge.nonce) {
    const pong = await pingPanel(eda, { timeoutMs: 400, expectedNonce: bridge.nonce });
    if (pong) {
      await wakePanel(eda, { nonce: bridge.nonce, title });
      if (tab) publishTabSwitch(eda, bridge.nonce, tab);
      logger.info('panel.woken', { tab, reused: true });
      return;
    }
  }
  const nonce = makeNonce();
  if (bridge) bridge.uninstall();
  const nextBridge = installBridge({
    nonce,
    dispatch,
    logger,
    eda,
    window: globalThis,
  });
  bridge = nextBridge;
  syncRuntime();
  try {
    await openPanel({
      eda,
      nonce,
      tab,
      title,
      width,
      height,
      onBeforeClose: () => {
        if (bridge === nextBridge) {
          nextBridge.uninstall();
          bridge = null;
        }
        return true;
      },
    });
    logger.info('panel.opened', { tab, nonceLength: nonce.length, bridge: nextBridge.mode });
  } catch (error) {
    if (bridge === nextBridge) {
      nextBridge.uninstall();
      bridge = null;
    }
    throw error;
  }
}

function menuAction(name, tab, title, width = 1100, height = 780) {
  return async function run() {
    try {
      await openTab(tab, title, width, height);
    } catch (error) {
      logger.error('menu.failed', { name, code: error.code, message: error.message });
      toast(name + '打开失败：' + String(error.message || error), 'error', 6);
    }
  };
}

export function activate() {
  logger.info('activate', { version: VERSION, mode });
  try {
    ensureRuntime();
  } catch (error) {
    logger.error('activate.failed', { message: error.message });
  }
  // 更新检查不阻塞宿主：慢或失败都不该影响菜单。宿主每点一次菜单都会
  // 重新执行 bundle，而 RT 挂在 globalThis 上，所以每个进程只查一次。
  if (!RT.updatePromise) {
    RT.updatePromise = silentUpdateCheck();
  }
}

/** 菜单「检查更新」：主动查一次，有新版本就直接打开下载页。 */
export async function checkUpdates() {
  try {
    ensureRuntime();
    const payload = await currentUpdateChecker().fetchLatest(config.serverUrl);
    const result = rememberUpdate(evaluateUpdate(VERSION, payload));
    if (!result.available) {
      toast('已是最新版本 v' + VERSION + '。', 'info', 5);
      return;
    }
    if (!result.url) {
      toast('新版本 v' + result.version + ' 已发布，但服务器没有登记下载地址。', 'warn', 8);
      return;
    }
    openExternalUrl(result.url);
    toast('新版本 v' + result.version + '：在浏览器里下载后，用扩展管理器重新导入即可。', 'info', 8);
  } catch (error) {
    logger.error('update.manual_failed', {
      code: error.code,
      message: error.message,
    });
    toast('检查更新失败：' + String((error && error.message) || error), 'error', 6);
  }
}

export const showInventoryPanel = menuAction('器件库与库存', 'inventory', '器件库与库存', 1160, 800);
export const bomCompare = menuAction('原理图库存', 'bom', '原理图库存', 1160, 800);
export const openSettings = menuAction('连接与账户', 'settings', '连接与账户', 860, 720);
export const showDebugLog = menuAction('诊断日志', 'diagnostics', '诊断日志', 980, 760);
