import { createBridge, installPanelKeepalive, readPanelPayload } from './bridge-client.js';
import {
  DEFAULT_TAB,
  TABS,
  VERSION,
  call,
  dom,
  ensureBootstrap,
  isActive,
  loadBootstrap,
  loadPendingRequisition,
  nav,
  refreshSession,
  registerRender,
  resolveTab,
  state,
} from './state.js';
import { clear, el, hasOpenModal } from './ui.js';
import { installFoldEscPassthrough, syncHostTheme, unfoldHostDialog } from './host-ui.js';
import { renderInventory } from './tab-inventory.js';
import { renderBom } from './tab-bom.js';
import { renderMaterials } from './tab-materials.js';
import { renderSettings } from './tab-settings.js';
import { renderDiagnostics } from './tab-diag.js';

function renderSubtabs(container, label, items, current, onSelect) {
  container.appendChild(
    el(
      'nav',
      { class: 'subtabs', role: 'tablist', 'aria-label': label },
      items.map((item) =>
        el(
          'button',
          {
            class: 'subtab' + (current === item.id ? ' active' : ''),
            type: 'button',
            role: 'tab',
            'aria-selected': current === item.id ? 'true' : 'false',
            onclick: () => onSelect(item.id),
          },
          item.label,
        ),
      ),
    ),
  );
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

function renderProjectsTab(view) {
  renderSubtabs(
    view,
    '项目与备料视图',
    [
      { id: 'materials', label: '项目与用料' },
      { id: 'bom', label: '原理图/BOM 体检' },
    ],
    state.projectsView,
    (viewId) => {
      state.projectsView = viewId;
      render();
    },
  );
  if (state.projectsView === 'bom') renderBom(view);
  else renderMaterials(view);
}

function renderInventoryTab(view) {
  renderInventory(view);
}

function renderConnectionTab(view) {
  renderSubtabs(
    view,
    '连接与诊断视图',
    [
      { id: 'settings', label: '连接与更新' },
      { id: 'diagnostics', label: '诊断日志' },
    ],
    state.connectionView,
    (viewId) => {
      state.connectionView = viewId;
      render();
    },
  );
  if (state.connectionView === 'diagnostics') renderDiagnostics(view);
  else renderSettings(view);
}

function render() {
  if (!dom.view) return;
  clear(dom.view);
  renderTabs();
  renderStatus();
  switch (state.tab) {
    case 'projects':
      renderProjectsTab(dom.view);
      break;
    case 'inventory':
      renderInventoryTab(dom.view);
      break;
    case 'connection':
      renderConnectionTab(dom.view);
      break;
    default:
      state.tab = DEFAULT_TAB;
      state.projectsView = 'materials';
      renderProjectsTab(dom.view);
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
  {
    const target = resolveTab(payload.tab || DEFAULT_TAB);
    state.tab = target.tab;
    if (target.tab === 'projects' && target.view) state.projectsView = target.view;
    if (target.tab === 'connection' && target.view) state.connectionView = target.view;
  }

  try {
    state.bridge = createBridge(payload);
  } catch (error) {
    fatal((error && error.message) || '桥接初始化失败。');
    return;
  }

  state.keepalive = installPanelKeepalive(payload, {
    getTab: () => state.tab,
    onSwitchTab: (tab) => {
      const target = resolveTab(tab);
      if (state.tab !== target.tab) {
        nav(tab);
      } else if (target.tab === 'projects' && target.view && state.projectsView !== target.view) {
        nav(tab);
      } else if (target.tab === 'connection' && target.view && state.connectionView !== target.view) {
        nav(tab);
      }
    },
    onWake: (message) => {
      void unfoldHostDialog();
      void syncHostTheme(state.init && state.init.theme);
      if (message && message.tab) {
        const target = resolveTab(message.tab);
        const needsSwitch =
          state.tab !== target.tab ||
          (target.tab === 'projects' && target.view && state.projectsView !== target.view) ||
          (target.tab === 'connection' && target.view && state.connectionView !== target.view);
        if (needsSwitch) nav(message.tab);
      }
    },
    onIbomProgress: (message) => {
      state.materials.ibomProgress = {
        stage: message.stage || '',
        done: Number(message.done || 0),
        total: Number(message.total || 0),
        message: message.message || '',
      };
      if (state.tab === 'projects' && state.projectsView === 'materials') render();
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
    state.materials.pending = loadPendingRequisition();
    if (state.materials.pending) render();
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
