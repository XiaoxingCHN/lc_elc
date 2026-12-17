/**
 * iframe side of the trusted bridge.
 *
 * Priority:
 *   1. official private SYS_MessageBus RPC (extensionUuid-scoped, no public bus);
 *   2. same-origin parent bridge object with nonce check.
 *
 * There is deliberately no direct fetch()/sys_ClientUrl call, no postMessage
 * wildcard listener, and no RPC queue in sys_Storage. Password and pairing token
 * only travel through the in-memory RPC call.
 */

export const BRIDGE_TAG = 'lab-odoo-v3';
// 必须与 src/main/config.js 的 STORAGE.panel 一致：面板靠这个 key
// 从 sys_Storage 取 nonce，不一致就整个插件不可用。
export const PANEL_STORAGE_KEY = 'lab_eda_panel_payload';
export const MESSAGE_TOPIC = 'lab.odoo.v3.rpc';
export const BRIDGE_KEY = '__LAB_ODOO_V3_BRIDGE__';
export const PANEL_PING_TOPIC = 'lab.odoo.v3.panel.ping';
export const PANEL_PONG_TOPIC = 'lab.odoo.v3.panel.pong';
export const PANEL_CONTROL_TOPIC = 'lab.odoo.v3.panel.control';

export function getIframeEda() {
  try {
    if (typeof window !== 'undefined' && window.eda) return window.eda;
  } catch (_) {
    /* ignore */
  }
  return null;
}

function edaObject() {
  try {
    if (typeof window !== 'undefined' && window.eda && window.eda.sys_Storage) return window.eda;
  } catch (_) {
    /* cross-origin access can throw */
  }
  try {
    if (typeof window !== 'undefined' && window.parent && window.parent.eda && window.parent.eda.sys_Storage) {
      return window.parent.eda;
    }
  } catch (_) {
    /* cross-origin access can throw */
  }
  return null;
}

export function readPanelPayload() {
  const eda = edaObject();
  if (!eda) return null;
  try {
    const raw = eda.sys_Storage.getExtensionUserConfig(PANEL_STORAGE_KEY);
    if (typeof raw !== 'string' || !raw) return null;
    return JSON.parse(raw);
  } catch (_) {
    return null;
  }
}

/**
 * Reads one user config entry from the EDA storage.
 *
 * Used for the unresolved-outbound record: an issue whose answer never arrived
 * must survive closing the panel, or the operator loses the request key that
 * makes a safe retry possible.
 */
export function readUserConfig(key) {
  const eda = edaObject();
  if (!eda) return null;
  try {
    const raw = eda.sys_Storage.getExtensionUserConfig(key);
    if (typeof raw !== 'string' || !raw) return null;
    return JSON.parse(raw);
  } catch (_) {
    return null;
  }
}

/** Writes (or clears, with `null`) one user config entry. Never throws. */
export function writeUserConfig(key, value) {
  const eda = edaObject();
  if (!eda || typeof eda.sys_Storage.setExtensionUserConfig !== 'function') return false;
  try {
    const payload = value === null || value === undefined ? '' : JSON.stringify(value);
    const result = eda.sys_Storage.setExtensionUserConfig(key, payload);
    // Older SDK builds return a promise; a rejection must not break the UI.
    if (result && typeof result.catch === 'function') result.catch(() => {});
    return true;
  } catch (_) {
    return false;
  }
}

export function toError(payload) {
  const error = new Error((payload && payload.message) || '请求失败');
  error.name = 'BridgeApiError';
  error.code = (payload && payload.code) || 'UNKNOWN';
  error.fields = (payload && payload.fields) || {};
  error.action = (payload && payload.action) || '';
  error.retryable = Boolean(payload && payload.retryable);
  error.mayHaveBeenSent = Boolean(payload && payload.mayHaveBeenSent);
  return error;
}

function unwrap(reply) {
  if (!reply || typeof reply !== 'object') {
    throw toError({ code: 'BRIDGE', message: '桥接返回为空，请从 EDA 菜单重新打开面板。' });
  }
  if (reply.ok === true) return reply.data;
  if (reply.ok === false) throw toError(reply.error || {});
  throw toError({ code: 'BRIDGE', message: '桥接返回格式不正确。' });
}

export function createBridge(payload) {
  const nonce = payload && payload.nonce;
  if (!nonce) {
    throw toError({ code: 'BRIDGE', message: '面板缺少桥接 nonce，请从 EDA 菜单重新打开面板。' });
  }

  const eda = edaObject();
  const bus = eda && eda.sys_MessageBus;
  let direct = null;
  try {
    if (typeof window !== 'undefined' && window.parent && window.parent[BRIDGE_KEY]) {
      const candidate = window.parent[BRIDGE_KEY];
      if (candidate && candidate.nonce === nonce && typeof candidate.call === 'function') direct = candidate;
    }
  } catch (_) {
    direct = null;
  }

  const useBus = Boolean(bus && typeof bus.rpcCall === 'function');
  if (!useBus && !direct) {
    throw toError({
      code: 'BRIDGE',
      message: '无法连接 EDA 扩展主模块。请确认扩展已启用，并从顶部菜单重新打开面板。',
    });
  }

  async function call(method, params = {}, timeoutMs = 30000) {
    const request = { nonce, method, params };
    // The host rejects its own timeout with `undefined`, so never stringify the
    // raw rejection: report the method and the elapsed budget instead.
    const describe = (error) => {
      if (error && error.message) return String(error.message);
      if (error instanceof Error) return error.name || '未命名错误';
      return (
        '宿主在 ' + Math.round(timeoutMs / 1000) + ' 秒内没有响应' +
        '（可能 EDA 正在等待对话框，或该方法在当前编辑器不可用）'
      );
    };
    const code = (error) =>
      (error && typeof error.code === 'string' && error.code) ||
      (error && error.name === 'TimeoutError' ? 'TIMEOUT' : 'BRIDGE');
    if (useBus) {
      try {
        return unwrap(await bus.rpcCall(MESSAGE_TOPIC, request, timeoutMs));
      } catch (error) {
        if (error && error.code) throw toError(error);
        throw toError({
          code: code(error),
          message: 'EDA 消息总线调用失败（' + method + '）：' + describe(error),
        });
      }
    }
    try {
      return unwrap(await direct.call(request));
    } catch (error) {
      if (error && error.code) throw toError(error);
      throw toError({
        code: code(error),
        message: '同源桥接调用失败（' + method + '）：' + describe(error),
      });
    }
  }

  return {
    call,
    nonce,
    mode: useBus ? 'messagebus' : 'direct',
    close() {
      /* nothing to release: no listener / storage queue */
    },
  };
}

/**
 * Subscribe to main-process keepalive pings (`ping/pong`) and panel wake/tab
 * switch messages on the private MessageBus so re-clicking a menu keeps the
 * existing iframe session, search filters and scroll position intact.
 */
export function installPanelKeepalive(payload, handlers = {}) {
  const nonce = payload && payload.nonce;
  const eda = edaObject() || getIframeEda();
  const bus = eda && eda.sys_MessageBus;
  if (!nonce || !bus || typeof bus.subscribe !== 'function' || typeof bus.publish !== 'function') {
    return { active: false, close() {} };
  }

  const tasks = [];
  const pingTask = bus.subscribe(PANEL_PING_TOPIC, (message) => {
    const requestId = message && message.requestId ? String(message.requestId) : '';
    try {
      bus.publish(PANEL_PONG_TOPIC, {
        requestId,
        nonce,
        tab: typeof handlers.getTab === 'function' ? handlers.getTab() : '',
      });
    } catch (_) {
      /* ignore */
    }
  });
  if (pingTask) tasks.push(pingTask);

  const ctrlTask = bus.subscribe(PANEL_CONTROL_TOPIC, (message) => {
    if (!message || typeof message !== 'object') return;
    if (message.nonce && message.nonce !== nonce) return;
    if (message.action === 'switchTab' && message.tab) {
      if (typeof handlers.onSwitchTab === 'function') handlers.onSwitchTab(message.tab);
      return;
    }
    if (message.action === 'wake') {
      if (typeof handlers.onWake === 'function') handlers.onWake(message);
      return;
    }
    if (message.action === 'ibomProgress') {
      if (typeof handlers.onIbomProgress === 'function') handlers.onIbomProgress(message);
    }
  });
  if (ctrlTask) tasks.push(ctrlTask);

  return {
    active: true,
    close() {
      for (const task of tasks) {
        try {
          if (task && typeof task.cancel === 'function') task.cancel();
        } catch (_) {
          /* ignore */
        }
      }
    },
  };
}
