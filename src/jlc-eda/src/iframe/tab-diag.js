import { VERSION, call, render, state } from './state.js';
import { copyText, el, errorBox, toast } from './ui.js';

export function renderDiagnostics(view) {
  const diag = state.diagnostics;
  const panel = el('section', { class: 'panel' }, [
    el('h2', {}, '诊断'),
    el('p', { class: 'muted' }, '日志会脱敏 password/token/session_id/cookie/authorization；仍建议只把必要片段交给管理员。'),
  ]);
  if (diag.error) panel.appendChild(errorBox(diag.error, { retry: () => loadDiagnostics() }));
  panel.appendChild(
    el('div', { class: 'row mt-3' }, [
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
        el('dt', {}, '系统库/放件'), el('dd', {}, (sdk.libDevice ? 'lib_Device' : '无') + ' / ' + (sdk.placeComponent ? 'placeComponent' : '无')),
      ]),
    );
    panel.appendChild(el('h3', {}, '接口'));
    panel.appendChild(
      el('pre', {}, [
        'POST /lab/api/eda/bootstrap',
        'POST /lab/api/catalog/search|detail|categories|facets',
        'POST /lab/api/catalog/equivalents|value_match',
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

  view.appendChild(panel);
  if (!diag.data && !diag.loading) void loadDiagnostics();
}

export async function loadDiagnostics() {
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
