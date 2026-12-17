import { ERROR_HINTS, dom, nav, state } from './state.js';

export function el(tag, props = {}, children = []) {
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

export function append(node, children) {
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child === undefined || child === null || child === false) continue;
    if (Array.isArray(child)) append(node, child);
    else if (child instanceof Node) node.appendChild(child);
    else node.appendChild(document.createTextNode(String(child)));
  }
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

export function fmtQty(value) {
  if (value === null || value === undefined || value === '') return '未知';
  const number = Number(value);
  if (!Number.isFinite(number)) return String(value);
  if (Math.abs(number - Math.round(number)) < 1e-9) return String(Math.round(number));
  return String(Math.round(number * 1000) / 1000);
}

export function fmtDate(value) {
  if (!value) return '';
  return String(value).replace('T', ' ').slice(0, 19);
}

export function fmtBytes(value) {
  const size = Number(value);
  if (!Number.isFinite(size) || size <= 0) return '—';
  if (size < 1024) return size + ' B';
  if (size < 1024 * 1024) return (size / 1024).toFixed(1) + ' KB';
  return (size / 1024 / 1024).toFixed(1) + ' MB';
}

export function shortKey(key) {
  if (!key) return '';
  return key.length <= 14 ? key : key.slice(0, 8) + '…' + key.slice(-4);
}

export function codeOf(item) {
  return (item && (item.catalog_code || (item.item_key || '').replace(/^lcsc:/, ''))) || '';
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

export function copyText(text, okMessage = '已复制') {
  const value = String(text ?? '');
  const done = () => toast(okMessage, 'ok');
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    navigator.clipboard.writeText(value).then(done).catch(() => fallbackCopy(value, done));
  } else {
    fallbackCopy(value, done);
  }
}

export function toast(message, kind = 'info', ms = 4200) {
  if (!dom.toasts) return;
  const item = el(
    'div',
    { class: 'toast ' + (kind === 'error' ? 'error' : kind === 'warn' ? 'warn' : kind === 'ok' ? 'ok' : '') },
    message,
  );
  dom.toasts.appendChild(item);
  setTimeout(() => {
    if (item.parentNode) item.parentNode.removeChild(item);
  }, ms);
}

export function hintFor(error) {
  return (error && ERROR_HINTS[error.code]) || (error && error.action === 'relogin' ? ERROR_HINTS.SESSION_EXPIRED : '');
}

export function errorBox(error, options = {}) {
  const box = el('div', { class: 'error-box' });
  append(box, [
    el('div', { class: 'code' }, (error && error.code) || 'UNKNOWN'),
    el('div', { class: 'msg' }, (error && error.message) || String(error || '未知错误')),
  ]);
  const hint = hintFor(error);
  if (hint) box.appendChild(el('div', { class: 'hint' }, hint));
  if (error && error.fields && Object.keys(error.fields).length) {
    box.appendChild(
      el('details', {}, [el('summary', {}, '错误字段'), el('pre', {}, JSON.stringify(error.fields, null, 2))]),
    );
  }
  if (options.retry) {
    box.appendChild(
      el('div', { class: 'row mt-2' }, [
        el('button', { class: 'btn', type: 'button', onclick: options.retry }, options.retryLabel || '重试'),
      ]),
    );
  }
  return box;
}

export function hasOpenModal() {
  return Boolean(dom.modalRoot && dom.modalRoot.childElementCount > 0);
}

export function confirmModal(titleText, content, confirmText = '确认提交') {
  return new Promise((resolve) => {
    const mask = el('div', { class: 'modal-mask' });
    const previouslyFocused = document.activeElement;
    const titleId = 'lab-modal-title';
    const close = (value) => {
      if (mask.parentNode) mask.parentNode.removeChild(mask);
      document.removeEventListener('keydown', onKey);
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
      Array.from(modal.querySelectorAll('button, input, textarea, a[href]'))
        .filter((node) => !node.disabled && node.offsetParent !== null);
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close(false);
        return;
      }
      if (event.key !== 'Tab') return;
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
    const firstField = modal.querySelector('input, textarea');
    (firstField || cancel).focus();
  });
}

/**
 * Modal picker for choosing one device candidate when multiple schematic
 * symbols/footprints match a part. Returns the selected candidate or null.
 */
export async function candidatePickerModal(titleText, candidates) {
  let chosenIndex = 0;
  const listEl = el('div', { class: 'candidate-list' });

  const renderChoices = () => {
    clear(listEl);
    candidates.forEach((candidate, idx) => {
      const selected = idx === chosenIndex;
      const metaParts = [
        candidate.symbol ? '符号：' + candidate.symbol : '',
        candidate.footprint ? '封装：' + candidate.footprint : '',
        candidate.manufacturer || '',
        candidate.mpn || '',
        candidate.lcscPartNumber || '',
      ].filter(Boolean);
      const btn = el(
        'button',
        {
          class: 'candidate-item' + (selected ? ' is-selected' : ''),
          type: 'button',
          onclick: () => {
            chosenIndex = idx;
            renderChoices();
          },
        },
        [
          el('strong', {}, candidate.name || candidate.mpn || candidate.uuid),
          el('span', { class: 'muted' }, metaParts.join(' · ') || 'UUID ' + candidate.uuid),
        ],
      );
      listEl.appendChild(btn);
    });
  };

  renderChoices();
  const content = el('div', {}, [
    el('p', { class: 'muted' }, '在系统库找到多个匹配候选，请确认符号与封装后放置：'),
    listEl,
  ]);
  const confirmed = await confirmModal(titleText, content, '放置到原理图');
  return confirmed ? candidates[chosenIndex] || null : null;
}

export function section(title, children) {
  return el('section', { class: 'panel' }, [el('h2', {}, title)].concat(children));
}

export function table(headers, rows, options = {}) {
  const head = el(
    'tr',
    {},
    headers.map((header) =>
      el('th', { class: header.num ? 'num' : '' }, typeof header === 'object' ? (header.label ?? '') : header),
    ),
  );
  const body = [];
  rows.forEach((row, index) => {
    body.push(
      el(
        'tr',
        {},
        row.map((cell, column) =>
          el('td', { class: headers[column] && headers[column].num ? 'num' : '' }, cell),
        ),
      ),
    );
    if (typeof options.rowAfter === 'function') {
      const extra = options.rowAfter(row, index);
      if (extra) body.push(extra);
    }
  });
  return el(
    'div',
    { class: 'table-wrap ' + (options.class || '') },
    el('table', {}, [el('thead', {}, head), el('tbody', {}, body)]),
  );
}

export function field(labelText, input, hint) {
  return el('label', {}, [el('span', {}, labelText), input, hint ? el('span', { class: 'muted' }, hint) : null]);
}

export function stat(label, value) {
  return el('div', { class: 'stat' }, [
    el('div', { class: 'label' }, label),
    el('div', { class: 'value' }, value),
  ]);
}

export function loginGate(what) {
  return el('div', { class: 'panel' }, [
    el('h2', {}, '需要连接实验室库存'),
    state.sessionError ? errorBox(state.sessionError) : null,
    el('p', {}, '要使用' + what + '，请先在「连接设置」填入 EDA 密钥并保存。插件不需要安装其他程序。'),
    el('button', { class: 'btn primary', type: 'button', onclick: () => nav('settings') }, '打开连接设置'),
  ]);
}

/**
 * Shared pending-lock banner renderer used across BOM outbound, picks and
 * requisitions so all three follow the exact same structure and 3 actions.
 */
export function pendingLockBanner({
  title,
  description,
  meta,
  requestKey,
  copyOkMessage,
  confirmTitle,
  confirmBody,
  onRetry,
  onDiscard,
}) {
  return el('section', { class: 'panel pending-outbound', role: 'alert' }, [
    el('h2', {}, title),
    el('p', {}, description),
    el('p', { class: 'muted' }, meta),
    el('div', { class: 'row' }, [
      el('button', { class: 'btn primary', type: 'button', onclick: onRetry }, '原样重试（同一请求号）'),
      el('button', {
        class: 'btn',
        type: 'button',
        onclick: () => copyText(requestKey, copyOkMessage || '已复制请求号'),
      }, '复制请求号'),
      el('button', {
        class: 'btn',
        type: 'button',
        onclick: async () => {
          const ok = await confirmModal(confirmTitle, el('p', {}, confirmBody), '核对后放弃');
          if (ok) onDiscard();
        },
      }, '核对后放弃'),
    ]),
  ]);
}

export function radioField(labelText, name, options, current, onChange) {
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

/**
 * 自绘下拉：不用原生下拉控件，颜色、层级和玻璃质感完全受控。
 */
export function dropdown(options, config = {}) {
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

export function selectBox(attrs = {}, optionEls = []) {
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
