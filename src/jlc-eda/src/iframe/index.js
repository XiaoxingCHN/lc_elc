import { createBridge, installPanelKeepalive, readPanelPayload } from './bridge-client.js';
import {
  TABS,
  VERSION,
  call,
  dom,
  ensureBootstrap,
  isActive,
  loadBootstrap,
  loadPendingOutbound,
  loadPendingPick,
  loadPendingRequisition,
  nav,
  refreshSession,
  registerRender,
  state,
} from './state.js';
import { clear, el, hasOpenModal } from './ui.js';
import { installFoldEscPassthrough, syncHostTheme, unfoldHostDialog } from './host-ui.js';
import { renderInventory } from './tab-inventory.js';
import { renderBom } from './tab-bom.js';
import { renderMaterials } from './tab-materials.js';
import { renderSettings } from './tab-settings.js';
import { renderDiagnostics } from './tab-diag.js';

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

function render() {
  if (!dom.view) return;
  clear(dom.view);
  renderTabs();
  renderStatus();
  switch (state.tab) {
    case 'inventory':
      renderInventory(dom.view);
      break;
    case 'bom':
      renderBom(dom.view);
      break;
    case 'materials':
      renderMaterials(dom.view);
      break;
    case 'settings':
      renderSettings(dom.view);
      break;
    case 'diagnostics':
      renderDiagnostics(dom.view);
      break;
    default:
      state.tab = 'inventory';
      renderInventory(dom.view);
  }
  ensureBootstrap();
}

registerRender(render);

function fatal(message) {
  if (!dom.view) return;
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

export async function init() {
  dom.version.textContent = 'v' + VERSION;
  void syncHostTheme();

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

  state.keepalive = installPanelKeepalive(payload, {
    getTab: () => state.tab,
    onSwitchTab: (tab) => {
      if (TABS.some((item) => item.id === tab) && state.tab !== tab) {
        nav(tab);
      }
    },
    onWake: (message) => {
      void unfoldHostDialog();
      void syncHostTheme(state.init && state.init.theme);
      if (message && message.tab && TABS.some((item) => item.id === message.tab) && state.tab !== message.tab) {
        nav(message.tab);
      }
    },
    onIbomProgress: (message) => {
      state.materials.ibomProgress = {
        stage: message.stage || '',
        done: Number(message.done || 0),
        total: Number(message.total || 0),
        message: message.message || '',
      };
      if (state.tab === 'materials') render();
    },
  });

  const removeEsc = installFoldEscPassthrough({ hasOpenModal });

  dom.statusLine.textContent = '已连接（' + state.bridge.mode + '），正在读取配置…';
  try {
    state.init = await call('app.init', {}, 8000);
  } catch (error) {
    fatal((error && error.message) || '读取扩展状态失败。');
    return;
  }

  void syncHostTheme(state.init && state.init.theme);
  state.session = state.init.session || { active: false, uid: null, sessionMode: 'none' };
  const config = state.init.config || {};
  state.settings.serverUrl = config.serverUrl || 'https://team.l-creation.club';
  state.settings.hasToken = Boolean(config.hasToken);
  render();

  if (isActive()) {
    await refreshSession();
    state.bom.pending = loadPendingOutbound();
    state.materials.pending = loadPendingRequisition();
    state.materials.pickPending = loadPendingPick();
    if (state.bom.pending || state.materials.pending || state.materials.pickPending) render();
    void loadBootstrap();
  }

  window.addEventListener('beforeunload', () => {
    removeEsc();
    if (state.keepalive) state.keepalive.close();
    if (state.bridge) state.bridge.close();
  });
}

if (dom.btnDiagnostics) {
  dom.btnDiagnostics.addEventListener('click', () => nav('diagnostics'));
}

init().catch((error) => fatal((error && error.message) || String(error)));
