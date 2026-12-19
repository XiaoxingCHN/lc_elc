import { VERSION, call, loadBootstrap, render, resetMaterialsForAccount, state } from './state.js';
import { el, errorBox, field, table, toast } from './ui.js';

export function renderSettings(view) {
  const settings = state.settings;
  const session = state.session;
  const bootstrap = state.bootstrap;
  const permissions = (bootstrap && bootstrap.permissions) || {};

  const serverInput = el('input', {
    type: 'text',
    value: settings.serverUrl,
    placeholder: 'https://team.l-creation.club',
    class: 'mono',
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
    el('h2', {}, '连接与诊断 · 服务器与密钥'),
    el('p', { class: 'muted' }, 'EDA 插件用密钥直连服务器，不需要安装任何额外程序。密钥由库存管理员在网页端「管理 → EDA 插件密钥」里发放，绑定到你的账号。'),
    el('div', { class: 'grid-2' }, [
      field('服务器地址', serverInput, '默认 https://team.l-creation.club；内网可改为 http://192.168.31.105:8069。'),
      field('EDA 密钥', tokenInput, '形如 eda_xxxxxxxx。密钥明文保存在本机 EDA 配置里，与浏览器保存密码同一水位；离职时管理员可随时吊销。'),
    ]),
  ]);

  panel.appendChild(
    el('div', { class: 'row mt-3' }, [
      el('button', { class: 'btn primary', type: 'button', disabled: settings.busy, onclick: () => saveConnection() }, settings.busy ? '连接中…' : '保存并连接'),
      el('button', { class: 'btn danger', type: 'button', disabled: settings.busy || !session.active, onclick: () => logout() }, '断开并清除密钥'),
    ]),
  );

  if (settings.error) panel.appendChild(el('div', { class: 'mt-3' }, errorBox(settings.error)));
  if (settings.message) panel.appendChild(el('div', { class: 'notice ok mt-3' }, settings.message));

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
    panel.appendChild(el('h3', {}, '插件权限边界与账号权限'));
    panel.appendChild(
      table(
        [{ label: '能力' }, { label: '允许' }],
        [
          ['设计期查询与项目用料申请', '是（V5 固定）'],
          ['直接领用 / 入库 / 归还（EDA 内）', '否，请在网页端或 Flutter 客户端办理'],
          ['代他人提交用料单', permissions.can_issue_for_others ? '是' : '否'],
          ['管理员', permissions.is_manager ? '是' : '否'],
        ],
      ),
    );
    panel.appendChild(el('p', { class: 'muted mt-2' }, '权限以 Odoo 服务器校验为准；插件不能越权。V5 不再暴露库存扣减接口。'));
  } else if (session.active) {
    panel.appendChild(
      el('div', { class: 'row mt-3' }, [
        el('button', { class: 'btn', type: 'button', onclick: () => loadBootstrap() }, '刷新权限与库位'),
        state.bootstrapError ? errorBox(state.bootstrapError) : el('span', { class: 'muted' }, state.bootstrapLoading ? '正在读取…' : '尚未读取权限。'),
      ]),
    );
  }

  panel.appendChild(el('h3', {}, '使用提示'));
  panel.appendChild(
    el('ul', { class: 'list' }, [
      el('li', {}, '没有密钥时，请找库存管理员在网页端「管理」页发放；离职或换机时管理员可以吊销旧密钥。'),
      el('li', {}, 'V5 的 EDA 插件只做设计期查询、BOM 体检、iBOM 同步与项目用料申请；不直接领用、出库或写库存。'),
      el('li', {}, '实际入库、领用、归还与扫码追溯请在网页端或 Flutter 客户端办理。'),
      el('li', {}, '如果账号没有对应权限，界面会显示服务器返回的权限提示。'),
    ]),
  );

  const update = settings.update || (state.init && state.init.update) || null;
  const updatePanel = el('section', { class: 'panel' }, [
    el('h2', {}, '插件更新'),
    el('p', { class: 'muted' }, '当前版本 v' + VERSION + '。更新检查只读取公开版本信息，不需要密钥。'),
  ]);
  if (settings.updateError) {
    updatePanel.appendChild(errorBox(settings.updateError));
  } else if (update && update.available) {
    updatePanel.appendChild(
      el('dl', { class: 'kv mt-2' }, [
        el('dt', {}, '可用版本'), el('dd', {}, 'v' + update.version),
        update.sha256 ? el('dt', {}, 'SHA-256') : null,
        update.sha256 ? el('dd', { class: 'mono' }, update.sha256) : null,
        update.notes ? el('dt', {}, '更新说明') : null,
        update.notes ? el('dd', {}, update.notes) : null,
      ]),
    );
  } else if (update) {
    updatePanel.appendChild(el('p', { class: 'notice ok mt-2' }, '已是最新版本。'));
  }
  updatePanel.appendChild(
    el('div', { class: 'row mt-3' }, [
      el('button', {
        class: 'btn',
        type: 'button',
        disabled: settings.updateChecking,
        onclick: () => void checkPluginUpdate(),
      }, settings.updateChecking ? '检查中…' : '检查更新'),
      update && update.available && update.url
        ? el('button', {
            class: 'btn primary',
            type: 'button',
            onclick: () => void openPluginUpdate(),
          }, '打开下载页')
        : null,
    ]),
  );
  view.appendChild(panel);
  view.appendChild(updatePanel);
}

export async function checkPluginUpdate() {
  const settings = state.settings;
  if (settings.updateChecking) return;
  settings.updateChecking = true;
  settings.updateError = null;
  render();
  try {
    const result = await call('update.check');
    settings.update = result || null;
    if (state.init) state.init.update = settings.update;
    if (result && result.available) {
      toast('发现新版本 v' + result.version, 'info', 5000);
    } else {
      toast('已是最新版本', 'ok');
    }
  } catch (error) {
    settings.updateError = error;
  } finally {
    settings.updateChecking = false;
    render();
  }
}

export async function openPluginUpdate() {
  try {
    await call('update.open');
  } catch (error) {
    toast(String((error && error.message) || error), 'error', 6000);
  }
}

export async function saveConnection() {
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
    settings.message =
      '已连接：' + ((result.session && result.session.name) || '') +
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

export async function logout() {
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
