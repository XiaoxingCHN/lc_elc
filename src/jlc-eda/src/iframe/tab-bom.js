import {
  call,
  emptyBomOutbound,
  isActive,
  render,
  resetMaterialsDraft,
  savePendingOutbound,
  state,
} from './state.js';
import {
  codeOf,
  confirmModal,
  copyText,
  dropdown,
  el,
  errorBox,
  field,
  fmtDate,
  fmtQty,
  loginGate,
  pendingLockBanner,
  section,
  selectBox,
  shortKey,
  stat,
  table,
  toast,
} from './ui.js';
import { beginSubmit, markFailure, markSuccess } from '../shared/idempotency.js';
import {
  BOM_BUCKET,
  BOM_BUCKET_LABEL,
  BOM_STATUS,
  alternateBasisLabel,
  attachEquivalents,
  attachValueMatches,
  bagTraceSummary,
  bomTsv,
  classifyBomBuckets,
  compareLine,
  equivalentsRequestLines,
  groupBom,
  groupUnmappedByValue,
  pickValueCandidate,
  substituteLines,
  substitutionNote,
  summarize,
  valueSubstituteLines,
  valueSubstitutionNote,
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
  classifyOutboundError,
  classifyOutboundResponse,
  freezeOutboundAttempt,
  outboundNotice,
  outboundRequestParams,
  outboundToast,
} from '../shared/outbound.js';
import { locationSummary } from '../shared/detail.js';

export const BOM_STATUS_LABEL = {
  ok: '充足',
  short: '缺料',
  unknown: '库存未知',
  not_in_catalog: '资料未收录',
  no_code: '无 C 编号',
};

const BOM_COLUMNS = 10;

function bomBucketChip(bucket) {
  const cls =
    bucket === BOM_BUCKET.STOCKED || bucket === BOM_BUCKET.ALTERNATE_SATISFIED
      ? 'ok'
      : bucket === BOM_BUCKET.SELF_SUPPLIED
        ? 'warn'
        : 'danger';
  return el('span', { class: 'chip ' + cls }, BOM_BUCKET_LABEL[bucket] || bucket);
}

function toggleSelfSupplied(key) {
  if (!key) return;
  if (!(state.bom.selfSuppliedKeys instanceof Set)) {
    state.bom.selfSuppliedKeys = new Set();
  }
  if (state.bom.selfSuppliedKeys.has(key)) state.bom.selfSuppliedKeys.delete(key);
  else state.bom.selfSuppliedKeys.add(key);
  render();
}

function bomStatusChip(status) {
  const cls =
    status === BOM_STATUS.OK
      ? 'ok'
      : status === BOM_STATUS.SHORT
        ? 'danger'
        : status === BOM_STATUS.UNKNOWN
          ? 'warn'
          : '';
  return el('span', { class: 'chip ' + cls }, BOM_STATUS_LABEL[status] || status);
}

function bomStatusCell(row) {
  if (row.bucket) {
    const subNotes = [];
    if (row.bucket === BOM_BUCKET.ALTERNATE_SATISFIED && row.alternateUsed) {
      subNotes.push(el('div', { class: 'mono muted mt-1' }, row.alternateUsed.code));
    } else if (row.substitute) {
      subNotes.push(
        el('div', { class: 'mono muted mt-1' }, row.substitute.sn || codeOf(row.substitute) || row.substitute.item_key),
      );
    } else if (row.bucket === BOM_BUCKET.SHORTAGE && row.status && row.status !== BOM_STATUS.SHORT) {
      subNotes.push(el('div', { class: 'muted mt-1', style: 'font-size:11px' }, BOM_STATUS_LABEL[row.status] || row.status));
    }
    return el('div', {}, [bomBucketChip(row.bucket), ...subNotes]);
  }
  if (row.substitute) {
    return el('div', {}, [
      el('span', { class: 'chip ok' }, '已选替代'),
      el('div', { class: 'mono muted mt-1' }, row.substitute.sn || codeOf(row.substitute) || row.substitute.item_key),
    ]);
  }
  return bomStatusChip(row.status);
}

function renderSelfSuppliedToggle(key, isSelf) {
  return el('button', {
    class: 'btn small',
    type: 'button',
    onclick: () => toggleSelfSupplied(key),
  }, isSelf ? '取消需另购' : '标记需另购');
}

function renderBomAlternateCell(row) {
  if (row.unmappedGroup) {
    const group = row.unmappedGroup;
    return el('div', { class: 'bom-alt-cell' }, [
      renderValueCandidates(group),
      el('div', {}, [renderSelfSuppliedToggle(group.key, Boolean(row.isSelfSupplied))]),
    ]);
  }

  const key = row.itemKey || ('lcsc:' + row.code);
  const eq = row.equivalents;
  const candidates = eq && Array.isArray(eq.candidates) ? eq.candidates : [];

  if (row.status === BOM_STATUS.OK && !row.isSelfSupplied && !candidates.length) {
    return '—';
  }

  const parts = [];
  if (row.alternateUsed) {
    parts.push(
      el('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap;align-items:center' }, [
        el('span', { class: 'mono' }, row.alternateUsed.code),
        el('span', { class: 'chip ok' }, alternateBasisLabel(row.alternateUsed.source)),
      ]),
    );
    parts.push(
      el('span', { class: 'muted', style: 'font-size:11px' }, '可用 ' + fmtQty(row.alternateUsed.available)),
    );
  } else if (candidates.length) {
    const top = candidates[0];
    const topCode = top.sn || codeOf(top) || top.item_key || '—';
    parts.push(
      el('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap;align-items:center' }, [
        el('span', { class: 'mono' }, topCode),
        el('span', { class: 'chip weak' }, alternateBasisLabel(eq && eq.basis)),
      ]),
    );
    parts.push(
      el('span', { class: 'muted', style: 'font-size:11px' }, '可用 ' + fmtQty(top.available) + (candidates.length > 1 ? ' · 等 ' + candidates.length + ' 项' : '')),
    );
  } else if (row.status !== BOM_STATUS.OK) {
    parts.push(el('span', { class: 'muted' }, eq ? '无可用替代' : '—'));
  }

  const actions = [];
  if (candidates.length) {
    const expanded = state.bom.equivalentsExpanded.has(key);
    actions.push(
      el('button', {
        class: 'btn small',
        type: 'button',
        onclick: () => toggleBomEquivalents(row),
      }, expanded ? '收起候选' : '选用 (' + candidates.length + ')'),
    );
  }
  if (row.status !== BOM_STATUS.OK) {
    actions.push(renderSelfSuppliedToggle(key, Boolean(row.isSelfSupplied)));
  }
  if (actions.length) {
    parts.push(el('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' }, actions));
  }

  return parts.length ? el('div', { class: 'bom-alt-cell' }, parts) : '—';
}

function toggleBomEquivalents(row) {
  const key = row.itemKey || 'lcsc:' + row.code;
  if (state.bom.equivalentsExpanded.has(key)) state.bom.equivalentsExpanded.delete(key);
  else state.bom.equivalentsExpanded.add(key);
  render();
}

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
    el('span', { class: 'bom-equivalent-name' }, [candidate.name, candidate.package].filter(Boolean).join(' · ') || '—'),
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

function bomEquivalentsExtraRow(row, columnCount) {
  if (!row || row.unmappedGroup) return null;
  const eq = row.equivalents;
  if (!eq) return null;
  if (!eq.candidates.length) {
    const message = eq.basis === 'none' ? '规格不足，无法查询替代料' : '未找到有可用库存的替代料';
    return el('tr', { class: 'bom-equivalents-row' }, el('td', { colspan: String(columnCount), class: 'muted' }, message));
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

/** Kept as named symbol for package contract & readability. */
export function pendingOutboundBanner(pending) {
  const keys = (pending.attempt && pending.attempt.lines ? pending.attempt.lines : [])
    .map((line) => '袋#' + line.bag_id + '×' + fmtQty(line.quantity))
    .join(' ');
  return pendingLockBanner({
    title: '有一笔出库结果未知',
    description: '服务器没有返回明确结果：这笔出库可能已生效，也可能没有。本页不会显示已扣减，也不会开始新的出库。',
    meta:
      '领用人 #' + String(pending.borrowerId || '—') +
      ' · 项目 ' + (pending.project || '—') +
      ' · 请求号 ' + shortKey(pending.requestKey) +
      (keys ? ' · ' + keys : ''),
    requestKey: pending.requestKey,
    copyOkMessage: '已复制请求号',
    confirmTitle: '放弃未决出库？',
    confirmBody: '请先在 Odoo「领用」或请求记账里核对这笔请求号。只有确认它没有生效，才能放弃；放弃后再次出库会使用新的请求号。',
    onRetry: () => retryBomOutbound(),
    onDiscard: () => discardPendingOutbound(),
  });
}

function currentBomSourceText(scan) {
  if (!scan) return '尚未读取';
  if (scan.source === 'pcb') {
    return 'PCB BOM' + (scan.pcb && scan.pcb.name ? '（' + scan.pcb.name + '）' : '');
  }
  if (scan.source === 'bom') {
    return '原理图工程 BOM 导出' + (scan.provider ? '（' + String(scan.provider).replace('_ManufactureData', '') + '）' : '');
  }
  if (scan.source === 'schematic') return '原理图扫描';
  if (scan.pageInfo && scan.pageInfo.traversed) {
    return '多页原理图逐页读取（共 ' + fmtQty(scan.pageInfo.total) + ' 页）';
  }
  return scan.scope === 'selected' ? '原理图选中器件' : '原理图读取';
}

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
    label: '全部图页（逐页扫描）',
    hint: '多页原理图会自动逐页切换读取并恢复原图页，同步展开 ={Attr} 模板名并完成脏设计体检。',
  },
  {
    value: 'project',
    label: '当前工程 BOM',
    hint: '优先使用 EDA 制造数据导出（sch_/pcb_ManufactureData.getBomFile）读取全工程 BOM；若不可用自动回退多页原理图扫描。',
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

function renderDirtyIssuesPanel(dirtyIssues) {
  if (!dirtyIssues || typeof dirtyIssues !== 'object') return null;
  const groups = [
    {
      key: 'blockSymbol',
      title: '复用模块未打散（blockSymbol）',
      hint: '检测到未打散的复用模块符号，BOM 统计会漏掉其中器件，请在原理图右键打散或展开后重扫：',
      items: (dirtyIssues.blockSymbol || []).map((item) =>
        item.designator + (item.name ? ' (' + item.name + ')' : '') + (item.page ? ' @' + item.page : ''),
      ),
    },
    {
      key: 'unannotated',
      title: '位号未编号（unannotated）',
      hint: '以下器件位号为空或包含「?」，请先在原理图完成自动/手动编号：',
      items: (dirtyIssues.unannotated || []).map((item) =>
        item.designator + (item.name ? ' (' + item.name + ')' : '') + (item.page ? ' @' + item.page : ''),
      ),
    },
    {
      key: 'duplicate',
      title: '位号重复（duplicate）',
      hint: '以下位号在同一原理图中出现多次，请检查并消除冲突位号：',
      items: (dirtyIssues.duplicate || []).map((item) =>
        item.designator + ' ×' + fmtQty(item.count) + ((item.pages || []).length ? ' @' + item.pages.join(',') : ''),
      ),
    },
    {
      key: 'unitMismatch',
      title: '多子件属性不一致（unitMismatch）',
      hint: '同一多子件器件的各分部存在 C 编号、名称或封装不一致，请统一属性：',
      items: (dirtyIssues.unitMismatch || []).map((item) =>
        item.designator + '（' + item.reason + '；' + (item.units || []).join('/') + '）' +
        ((item.pages || []).length ? ' @' + item.pages.join(',') : ''),
      ),
    },
  ].filter((group) => group.items.length > 0);

  if (!groups.length) return null;

  const totalCount = groups.reduce((sum, group) => sum + group.items.length, 0);
  const copySummary = groups
    .map((group) => group.title + '：' + group.items.join('；'))
    .join('\n');

  return el('section', { class: 'panel dirty-issues', role: 'region', 'aria-label': '原理图脏设计体检' }, [
    el('div', { class: 'row', style: 'justify-content:space-between;align-items:center' }, [
      el('h2', { style: 'margin:0' }, '原理图设计体检：发现 ' + fmtQty(totalCount) + ' 项待修正'),
      el('button', {
        class: 'btn small',
        type: 'button',
        onclick: () => copyText(copySummary, '已复制待修正位号清单'),
      }, '复制问题清单'),
    ]),
    el('p', { class: 'muted mt-2' }, '以下问题可能影响 BOM 准确性与后续生产贴片，建议在原理图修正后重新读取：'),
    el('div', { class: 'stack mt-2' }, groups.map((group) =>
      el('div', { class: 'dirty-issue-group' }, [
        el('div', { class: 'dirty-issue-head' }, [
          el('span', { class: 'chip warn' }, group.title + ' · ' + fmtQty(group.items.length)),
        ]),
        el('p', { class: 'muted' }, group.hint),
        el('div', { class: 'dirty-issue-list' }, group.items.map((text) =>
          el('span', { class: 'chip mono' }, text),
        )),
      ]),
    )),
  ]);
}

function renderBomControls(bom) {
  const scope = bom.scope;
  const source = dropdown(
    BOM_SOURCES.map((item) => ({ value: item.value, label: item.label })),
    {
      value: scope,
      ariaLabel: '对比来源',
      onChange: (next) => {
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
        state.bom.selfSuppliedKeys = new Set();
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
    el('div', { class: 'row mt-3', style: 'align-items:flex-end;flex-wrap:wrap;gap:10px' }, [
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
      ? el('p', { class: 'muted mt-2' }, '正在加载 PCB 列表…')
      : null,
    scope === 'pcb' && bom.pcbsLoaded && !bom.pcbError && !bom.pcbs.length
      ? el('div', { class: 'notice warn mt-2' },
          '当前工程没有可读取的 PCB。请在嘉立创 EDA 中打开包含 PCB 的工程后点击「重新加载板卡」。')
      : null,
    el('div', { class: 'row mt-3', style: 'justify-content:flex-end;gap:8px' }, [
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
    hint ? el('p', { class: 'notice mt-3' }, hint) : null,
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

export function renderBom(view) {
  if (!isActive()) {
    view.appendChild(loginGate('原理图库存'));
    return;
  }
  const bom = state.bom;
  if (bom.scope === 'pcb') ensurePcbs();

  view.appendChild(renderBomControls(bom));

  if (bom.pending) view.appendChild(pendingOutboundBanner(bom.pending));
  if (bom.error) view.appendChild(errorBox(bom.error, { retry: () => runBom() }));

  if (bom.loading) {
    view.appendChild(el('div', { class: 'panel muted' }, '正在读取原理图器件并查询 Odoo 实时库存…'));
    return;
  }

  if (!bom.scan) {
    view.appendChild(el('div', { class: 'empty' }, '选择范围后点击「读取并对比」。'));
    return;
  }

  const dirtyPanel = renderDirtyIssuesPanel(bom.scan.dirtyIssues);
  if (dirtyPanel) view.appendChild(dirtyPanel);

  for (const warning of bom.warnings || []) {
    view.appendChild(el('div', { class: 'notice warn mt-3' }, warning));
  }

  const bucketed = classifyBomBuckets(bom.rows || [], bom.unmappedGroups || [], {
    selfSuppliedKeys: bom.selfSuppliedKeys,
  });

  if (bom.summary) {
    const noCodeQty = (bom.unmappedGroups || []).reduce(
      (sum, group) => sum + (Number(group.quantity) || 0),
      0,
    );
    const bc = bucketed.bucketCounts;
    view.appendChild(
      el('section', { class: 'panel' }, [
        el('div', { class: 'bom-bucket-chips' }, [
          el('span', { class: 'chip ok' }, '充足 ' + fmtQty(bc.stocked)),
          el('span', { class: 'chip ok' }, '替代满足 ' + fmtQty(bc.alternate_satisfied)),
          el('span', { class: 'chip danger' }, '缺料 ' + fmtQty(bc.shortage)),
          el('span', { class: 'chip warn' }, '需另购 ' + fmtQty(bc.self_supplied)),
        ]),
        el('div', { class: 'grid-3 mt-3' }, [
          stat('BOM 行数', fmtQty(bom.summary.lineCount)),
          stat('无 C 编号', fmtQty(noCodeQty)),
          stat('需求总数', fmtQty(bom.summary.need + noCodeQty)),
          stat('缺口总数', fmtQty(bom.summary.gap)),
          stat('缺料行', fmtQty(bom.summary.shortLines)),
          stat('库存未知行', fmtQty(bom.summary.unknownLines)),
          stat('资料库无器件', fmtQty(bom.summary.notInCatalogLines)),
        ]),
        noCodeQty
          ? el('p', { class: 'muted mt-2' },
              '无 C 编号的器件按「值 + 封装」列出：需求已计入总数，但不计入可用量与缺口。')
          : null,
      ]),
    );
    if (!(bom.rows || []).length && !(bom.unmappedGroups || []).length) {
      view.appendChild(
        el('div', { class: 'notice warn mt-3' },
          '这次读取没有返回任何可用于对比的器件。请确认 EDA 导出的 BOM 里有位号、名称或立创编号；' +
          '若导出本身是空的，多半是元件没有勾选「加入 BOM」。'),
      );
    }
  }

  if (bom.outbound.notice) {
    const notice = bom.outbound.notice;
    view.appendChild(
      el('div', { class: 'notice ' + notice.tone + ' mt-3' }, [
        el('strong', {}, notice.title + '：'),
        notice.text,
      ]),
    );
  }
  if (bom.outbound.outcome === OUTBOUND_OUTCOME.UNKNOWN && bom.outbound.attempt) {
    const key = bom.outbound.attempt.draft.key;
    view.appendChild(
      el('div', { class: 'mt-2' }, [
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
  if (bom.outbound.error) view.appendChild(errorBox(bom.outbound.error));
  if ((bom.outbound.shortage || []).length) {
    view.appendChild(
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
    view.appendChild(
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
        el('p', { class: 'muted mt-2' }, '归还需使用上面的 issue_line_id，可在 Odoo 网页端或 Flutter 客户端的领用记录中办理。'),
      ]),
    );
  }

  if (bom.equivalentsLoading) {
    view.appendChild(el('p', { class: 'muted mt-2' }, '正在检索等效候选…'));
  }
  if (bom.equivalentsError) {
    view.appendChild(
      el('div', { class: 'notice warn mt-2' }, [
        '等效候选检索失败：' + ((bom.equivalentsError && bom.equivalentsError.message) || '未知错误') + '（主表库存对比不受影响）',
      ]),
    );
  }

  const rows = bucketed.rows || [];
  const unmappedRows = (bucketed.unmappedGroups || []).map((group) => ({
    unmappedGroup: group,
    bucket: group.bucket,
    alternateUsed: group.alternateUsed,
    isSelfSupplied: group.isSelfSupplied,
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
        return [
          bomStatusCell(row),
          el('span', { class: 'muted' }, '无'),
          el('span', {}, (row.unmappedGroup.value || '—') +
            (row.unmappedGroup.footprint ? ' · ' + row.unmappedGroup.footprint : '')),
          (row.designators || []).join(', '),
          fmtQty(row.need),
          '—',
          '—',
          renderBomAlternateCell(row),
          '—',
          '—',
        ];
      }
      const isNotInCatalog = row.status === BOM_STATUS.NOT_IN_CATALOG;
      return [
        bomStatusCell(row),
        el('span', { class: 'mono' }, row.code),
        row.name || '—',
        (row.designators || []).join(', '),
        fmtQty(row.need),
        row.available === null ? '未知' : fmtQty(row.available),
        row.gap === null ? '未知' : fmtQty(row.gap),
        renderBomAlternateCell(row),
        isNotInCatalog
          ? '—'
          : ((row.locations || [])
              .map((location) => locationSummary(location))
              .join(' ') || '—'),
        isNotInCatalog ? '—' : bagTraceSummary(row.bags),
      ];
    });
    view.appendChild(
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
            { label: '替代料' },
            { label: '库位' },
            { label: '袋' },
          ],
          tableRows,
          { class: 'bom-table', rowAfter: (cells, index) => bomEquivalentsExtraRow(allRows[index], BOM_COLUMNS) },
        ),
        el('div', { class: 'row mt-3' }, [
          el('button', { class: 'btn', type: 'button', onclick: () => copyText(bomTsv(rows), '已复制对比表') }, '复制对比表'),
          el('button', { class: 'btn', type: 'button', onclick: () => exportBomCsv(rows) }, '导出 CSV'),
        ]),
      ]),
    );
  }

  if (bom.valueMatchError) {
    view.appendChild(
      section('值 + 封装检索失败', [
        errorBox(bom.valueMatchError, { retry: () => loadValueMatches() }),
        el('p', { class: 'muted' }, '主表里「无 C 编号」的行暂时没有候选，但库存对比不受影响。'),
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
              : bom.scan.pageInfo && bom.scan.pageInfo.traversed
                ? '多页原理图（' + fmtQty(bom.scan.pageInfo.total) + ' 页）'
                : '已加载图页';
  view.appendChild(
    el('p', { class: 'footer-note' }, [
      '来源：' + sourceLabel +
        '，器件 ' + fmtQty((bom.scan.totals && (bom.scan.totals.components || bom.scan.totals.lines)) || 0) +
        (excluded ? '，未加入 BOM ' + excluded : '') +
        (unknownFlag ? '，BOM 标志未知 ' + unknownFlag : '') +
        (bom.scannedAt ? '，时间 ' + fmtDate(bom.scannedAt) : ''),
    ]),
  );
}

function buildOutboundNote() {
  const parts = [substitutionNote(state.bom.rows)];
  const valueNote = valueSubstitutionNote(state.bom.unmappedGroups);
  if (valueNote) parts.push('无编号替代：' + valueNote);
  return parts.filter(Boolean).join('；').slice(0, 500);
}

function bomOutboundSourceLines(rows) {
  const selfSet = state.bom.selfSuppliedKeys instanceof Set ? state.bom.selfSuppliedKeys : new Set();
  const activeRows = (rows || []).filter((r) => !selfSet.has(r.itemKey || ('lcsc:' + r.code)));
  const activeGroups = (state.bom.unmappedGroups || []).filter((g) => !selfSet.has(g.key));
  const lines = substituteLines(activeRows);
  const valueLines = valueSubstituteLines(activeGroups);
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
  const borrowerSelect = selectBox(
    { class: 'grow', onChange: (value) => { borrowerId = value; } },
    borrowers.map((borrower) =>
      el(
        'option',
        { value: String(borrower.id), selected: String(borrower.id) === borrowerId },
        (borrower.name || borrower.login || String(borrower.id)) + (borrower.is_self ? '（本人）' : ''),
      ),
    ),
  );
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
    el('div', { class: 'grid-2' }, [
      field('领用人', borrowerSelect, '必须是已建立的系统账号'),
      field('项目/用途', projectInput, '会写入领用单'),
    ]),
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
      state.bom.outbound.result = out.result;
      state.bom.outbound.outcome = OUTBOUND_OUTCOME.SUCCESS;
      state.bom.outbound.notice = out.notice;
      render();
      return;
    }
    if (outcome === OUTBOUND_OUTCOME.RECONFIRM) {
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

function renderValueCandidates(group) {
  const candidates = Array.isArray(group && group.candidates) ? group.candidates : [];
  if (!candidates.length) {
    return el(
      'span',
      { class: 'muted' },
      group && group.query ? '实验室没有这个规格的现货' : '缺少值或封装，无法检索',
    );
  }
  const chosen = group.substitute && group.substitute.item_key;
  return el(
    'div',
    {},
    candidates.map((item) => {
      const picked = chosen === item.item_key;
      const box = el('input', { type: 'checkbox', checked: picked });
      box.addEventListener('change', () => {
        state.bom.unmappedGroups = pickValueCandidate(
          state.bom.unmappedGroups,
          group.key,
          box.checked ? item.item_key : null,
        );
        render();
      });
      const label = item.sn
        ? item.sn + '  ' + (item.name || '') + '  可用 ' + fmtQty(item.available)
        : (item.catalog_code || item.item_key || '—') +
          '  ' +
          (item.name || '') +
          '  可用 ' +
          fmtQty(item.lab_available_quantity);
      return el('label', { class: 'check', style: 'line-height:1.7' }, [box, el('span', { class: 'mono' }, label)]);
    }),
  );
}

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

function ensurePcbs() {
  const bom = state.bom;
  if (!isActive() || bom.pcbsLoading || bom.pcbsLoaded) return;
  void loadPcbs();
}

async function loadPcbs() {
  const bom = state.bom;
  if (bom.pcbsLoading) return;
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
    bom.selfSuppliedKeys = new Set();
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

export async function runBom() {
  const bom = state.bom;
  if (bom.scope === 'pcb') {
    await readSelectedPcbBom();
    return;
  }
  bom.loading = true;
  bom.error = null;
  render();
  try {
    const scan =
      bom.scope === 'project'
        ? await call('eda.bom', {}, 45000)
        : await call('eda.scan', { scope: bom.scope }, 45000);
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
    bom.selfSuppliedKeys = new Set();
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
