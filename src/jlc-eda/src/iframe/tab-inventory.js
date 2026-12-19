import { call, isActive, render, state } from './state.js';
import {
  candidatePickerModal,
  codeOf,
  copyText,
  dropdown,
  el,
  errorBox,
  fmtDate,
  fmtQty,
  loginGate,
  stat,
  table,
  toast,
} from './ui.js';
import { getIframeEda } from './bridge-client.js';
import { focusEditorCanvas, foldHostDialog, unfoldHostDialog } from './host-ui.js';
import { bagAvailableQuantity, bagLocationName, bagLotName, issueBagName, issueBorrowerName } from '../shared/detail.js';

export async function placeInventoryItem(item) {
  if (!item) return;
  const inv = state.inventory;
  const code = codeOf(item);
  const mpn = String(item.mpn || '').trim();
  const name = String(item.name || mpn || code || '').trim();
  const itemKey = String(item.item_key || code || mpn);
  if (!code && !mpn) {
    toast('该器件缺少立创 C 编号与型号（MPN），无法匹配系统库。', 'warn');
    return;
  }
  if (inv.placingKey) return;
  inv.placingKey = itemKey;
  render();

  let didFold = false;
  try {
    const resolved = await call('eda.resolveDevice', { lcscCode: code, mpn, name });
    const candidates = Array.isArray(resolved && resolved.candidates) ? resolved.candidates : [];
    const placeable = candidates.filter((c) => c && c.canPlace !== false);
    if (!placeable.length) {
      toast('未在系统库中找到可放置的原理图符号（' + (code || mpn || name) + '）。', 'warn', 5000);
      return;
    }

    let chosen = placeable[0];
    if (placeable.length > 1) {
      chosen = await candidatePickerModal('选择放到原理图的器件（' + (code || mpn || name) + '）', placeable);
      if (!chosen) return;
    }

    let currentTabId = '';
    const eda = getIframeEda();
    if (eda && eda.dmt_SelectControl && typeof eda.dmt_SelectControl.getCurrentDocumentInfo === 'function') {
      const doc = await eda.dmt_SelectControl.getCurrentDocumentInfo().catch(() => null);
      if (!doc || (doc.documentType !== 1 && doc.documentType !== 'SCHEMATIC_PAGE')) {
        toast('当前不是原理图图页，请先打开原理图后再点击「放到原理图」。', 'error', 5000);
        return;
      }
      currentTabId = doc.tabId || '';
    }

    const foldResult = await foldHostDialog();
    didFold = Boolean(foldResult && foldResult.folded);
    if (currentTabId) focusEditorCanvas(currentTabId);

    const placed = await call('eda.placeDevice', {
      uuid: chosen.uuid,
      libraryUuid: chosen.libraryUuid,
      name: chosen.name || name,
      alreadyFolded: didFold,
    });
    if (placed && placed.tabId) focusEditorCanvas(placed.tabId);
  } catch (error) {
    if (didFold) await unfoldHostDialog();
    toast((error && error.message) || '放到原理图失败。', 'error', 6000);
  } finally {
    inv.placingKey = '';
    render();
  }
}

export function renderInventory(view) {
  if (!isActive()) {
    view.appendChild(loginGate('器件与库存'));
    return;
  }
  const inv = state.inventory;

  view.appendChild(
    el('section', { class: 'panel' }, [
      el('h2', {}, '器件与库存'),
      el('p', { class: 'muted' },
        '只读查询实验室实时库存、库位与袋追溯、战队笔记，并可将器件一键放到当前原理图。V5 不在 EDA 内直接领用、出库、归还或写库存；这些操作请在网页端或 Flutter 客户端办理。'),
    ]),
  );

  const searchInput = el('input', {
    type: 'search',
    placeholder: '搜索 C 编号 / 型号 / 名称 / 品牌',
    value: inv.query,
    style: 'width:100%',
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
      el('div', { class: 'grow', style: 'flex:1 1 220px;min-width:200px' }, searchInput),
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
    el('p', { class: 'muted mt-2' }, '库存数量实时从服务器读取；无权限、会话失效、网络错误会显示错误，不会当作 0 库存。'),
  ]);
  view.appendChild(searchPanel);

  if (inv.error) {
    view.appendChild(errorBox(inv.error, { retry: () => searchInventory(true) }));
  }

  if (inv.detailLoading) {
    view.appendChild(el('div', { class: 'panel muted' }, '正在读取器件详情与袋/库位追溯…'));
  } else if (inv.detailError) {
    view.appendChild(el('section', { class: 'panel' }, [el('h2', {}, '器件详情'), errorBox(inv.detailError)]));
  } else if (inv.detail) {
    view.appendChild(renderInventoryDetail(inv.detail));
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
    const list = el('div', { class: 'card-list mt-3' });
    for (const item of inv.items) list.appendChild(inventoryCard(item));
    resultPanel.appendChild(list);
    if (inv.next) {
      resultPanel.appendChild(
        el('div', { class: 'row mt-3', style: 'justify-content:center' }, [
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
  view.appendChild(resultPanel);

  if (!inv.initialized && !inv.loading && !inv.error) void initializeInventory();
}

export function inventoryCard(item) {
  const inv = state.inventory;
  const code = codeOf(item);
  const itemKey = String(item.item_key || code || item.mpn || '');
  const placing = Boolean(inv.placingKey && inv.placingKey === itemKey);
  const canAttemptPlace = Boolean(code || item.mpn);
  const title = el('div', { class: 'card-title' }, (code ? code + ' · ' : '') + (item.name || item.mpn || '未命名器件'));
  const sub = el('div', { class: 'card-sub' }, [item.mpn || '', item.brand || '', item.package || ''].filter(Boolean).join(' · ') || '无型号/品牌信息');
  const qty = Number(item.lab_quantity) || 0;
  const available = Number(item.lab_available_quantity) || 0;
  const placeBtn = el('button', {
    class: 'btn small primary',
    type: 'button',
    disabled: Boolean(inv.placingKey) || !canAttemptPlace,
    title: canAttemptPlace ? '从系统库匹配并放置到当前原理图' : '缺少 C 编号和型号，无法放件',
    onclick: (event) => {
      event.stopPropagation();
      void placeInventoryItem(item);
    },
  }, placing ? '放置中…' : '放到原理图');

  return el(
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
      el('div', { class: 'card-actions' }, [placeBtn]),
    ],
  );
}

export async function initializeInventory() {
  const inv = state.inventory;
  inv.loading = true;
  render();
  try {
    const categories = await call('catalog.categories');
    inv.categories = Array.isArray(categories.categories)
      ? categories.categories.filter((category) => category.parent_id === null || category.level <= 1).slice(0, 300)
      : [];
  } catch (_) {
    inv.categories = [];
  }
  inv.initialized = true;
  inv.loading = false;
  await searchInventory(true);
}

export async function searchInventory(reset) {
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

function isNotesMissingEndpointError(error) {
  if (!error) return false;
  if (error.code === 'NOT_FOUND') return true;
  const msg = String(error.message || '');
  return error.code === 'HTTP' && /\b404\b/.test(msg);
}

export async function loadInventoryNotes(itemKey) {
  const inv = state.inventory;
  if (!itemKey) return;
  inv.notesKey = String(itemKey);
  inv.notesLoading = true;
  inv.notesError = null;
  inv.notes = [];
  inv.notesCounts = null;
  try {
    const data = await call('catalog.notes.list', { item_key: String(itemKey) });
    if (inv.notesKey !== String(itemKey)) return;
    inv.notes = data && Array.isArray(data.notes) ? data.notes : [];
    inv.notesCounts = (data && data.counts) || null;
  } catch (error) {
    if (inv.notesKey !== String(itemKey)) return;
    if (isNotesMissingEndpointError(error)) {
      inv.notes = [];
      inv.notesError = null;
    } else {
      inv.notesError = error;
    }
  } finally {
    if (inv.notesKey === String(itemKey)) {
      inv.notesLoading = false;
      render();
    }
  }
}

function searchSubstituteCode(code) {
  const cleanCode = String(code || '').trim();
  if (!cleanCode) return;
  const inv = state.inventory;
  inv.query = cleanCode;
  inv.detail = null;
  inv.detailError = null;
  inv.notes = [];
  inv.notesCounts = null;
  inv.notesError = null;
  inv.notesKey = '';
  void searchInventory(true);
}

function partNoteKindChip(note) {
  const kind = String((note && note.kind) || '').toLowerCase();
  const label = (note && note.kind_label)
    || (kind === 'pitfall' ? '避坑' : kind === 'substitute' ? '平替' : kind === 'datasheet' ? '资料' : '备注');
  const cls = kind === 'pitfall' ? 'danger' : kind === 'substitute' ? 'ok' : '';
  return el('span', { class: 'chip ' + cls }, label);
}

function renderPartNotesBlock(inv) {
  const notes = Array.isArray(inv.notes) ? inv.notes : [];
  const pitfallCount = notes.filter((n) => n && n.kind === 'pitfall').length;

  const header = el('div', { class: 'row', style: 'justify-content:space-between;align-items:center;margin-top:var(--space-3)' }, [
    el('h3', { style: 'margin:0' }, '战队笔记（避坑 / 平替 / 资料）'),
    el('div', { class: 'chips' }, [
      pitfallCount > 0 ? el('span', { class: 'chip danger' }, '避坑 ' + fmtQty(pitfallCount)) : null,
      notes.length ? el('span', { class: 'chip' }, '共 ' + fmtQty(notes.length) + ' 条') : null,
    ]),
  ]);

  const block = el('div', { class: 'part-notes' }, [header]);
  if (inv.notesLoading) {
    block.appendChild(el('p', { class: 'muted mt-2' }, '正在读取战队笔记…'));
    return block;
  }
  if (inv.notesError) {
    block.appendChild(
      el('p', { class: 'muted mt-2' }, '战队笔记暂不可用：' + ((inv.notesError && inv.notesError.message) || '读取失败')),
    );
    return block;
  }
  if (!notes.length) {
    block.appendChild(el('p', { class: 'muted mt-2' }, '暂无战队笔记（可在网页端或手机端登记避坑、平替或资料备注）。'));
    return block;
  }

  const list = el('div', { class: 'part-notes-list mt-2' });
  for (const note of notes) {
    if (!note || typeof note !== 'object') continue;
    const isPitfall = note.kind === 'pitfall';
    const metaParts = [note.author_name || '', note.create_date ? fmtDate(note.create_date) : ''].filter(Boolean);
    const card = el('div', { class: 'part-note-card' + (isPitfall ? ' is-pitfall' : '') }, [
      el('div', { class: 'part-note-head' }, [
        el('div', { class: 'row', style: 'gap:6px;align-items:center' }, [
          partNoteKindChip(note),
          note.title ? el('strong', {}, String(note.title)) : null,
        ]),
        metaParts.length ? el('span', { class: 'muted part-note-meta' }, metaParts.join(' · ')) : null,
      ]),
      note.body ? el('div', { class: 'part-note-body' }, String(note.body)) : null,
      note.substitute_code
        ? el('div', { class: 'mt-2' }, [
            el('button', {
              class: 'btn small',
              type: 'button',
              onclick: () => searchSubstituteCode(note.substitute_code),
            }, '搜索平替：' + String(note.substitute_code)),
          ])
        : null,
    ]);
    list.appendChild(card);
  }
  block.appendChild(list);
  return block;
}

export async function openInventoryDetail(itemKey) {
  const inv = state.inventory;
  if (!itemKey) return;
  inv.detailLoading = true;
  inv.detailError = null;
  inv.detail = null;
  void loadInventoryNotes(itemKey);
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

export function renderInventoryDetail(detail) {
  const inv = state.inventory;
  const item = detail.item || {};
  const code = codeOf(item);
  const itemKey = String(item.item_key || code || item.mpn || '');
  const placing = Boolean(inv.placingKey && inv.placingKey === itemKey);
  const canAttemptPlace = Boolean(code || item.mpn);
  const imageBox = el('div', { class: 'image-box' }, item.image_url ? '图片加载中…' : '无图片');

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
    el('dl', { class: 'kv mt-3' }, [
      el('dt', {}, '型号'), el('dd', {}, item.mpn || '—'),
      el('dt', {}, '品牌 / 封装'), el('dd', {}, [item.brand, item.package].filter(Boolean).join(' / ') || '—'),
      el('dt', {}, '分类'), el('dd', {}, item.category_path || item.category_name || '—'),
      el('dt', {}, 'item_key'), el('dd', { class: 'mono' }, item.item_key || '—'),
      el('dt', {}, '资料库库存'), el('dd', {}, item.catalog_stock === null || item.catalog_stock === undefined ? '—' : fmtQty(item.catalog_stock)),
    ]),
    el('div', { class: 'row mt-3' }, [
      el('button', {
        class: 'btn primary',
        type: 'button',
        disabled: Boolean(inv.placingKey) || !canAttemptPlace,
        onclick: () => void placeInventoryItem(item),
      }, placing ? '放置中…' : '放到原理图'),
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
    el('div', { class: 'grid-3 mt-3' }, [
      stat('实时在库', fmtQty(item.lab_quantity)),
      stat('实时可用', fmtQty(item.lab_available_quantity)),
      stat('本地档案', fmtQty((detail.lab_templates || []).length)),
    ]),
  );

  panel.appendChild(renderPartNotesBlock(inv));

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
      el('p', { class: 'muted mt-3' }, '资料链接：' + [item.datasheet_url ? '数据手册' : '', item.source_url ? '来源页' : ''].filter(Boolean).join(' / ') + '（请在 Odoo 资料库中打开，插件不代理外部链接）'),
    );
  }

  return panel;
}
