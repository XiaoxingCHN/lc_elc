import {
  call,
  isActive,
  nav,
  render,
  savePendingPick,
  savePendingRequisition,
  state,
} from './state.js';
import {
  confirmModal,
  copyText,
  el,
  errorBox,
  field,
  fmtBytes,
  fmtDate,
  fmtQty,
  loginGate,
  pendingLockBanner,
  radioField,
  section,
  selectBox,
  shortKey,
  stat,
  table,
  toast,
} from './ui.js';
import { beginSubmit, markFailure, markSuccess } from '../shared/idempotency.js';
import {
  REQUISITION_OUTCOME,
  buildRequisitionRows,
  classifyRequisitionError,
  classifyRequisitionResponse,
  defaultSourceRef,
  freezeRequisitionAttempt,
  requisitionNotice,
  requisitionNumber,
  requisitionOf,
  requisitionRequestParams,
  requisitionToast,
} from '../shared/requisition.js';
import {
  ASSET_KIND_LABELS,
  archiveFileName,
  assetResultText,
  bomCsv,
  bomFileName,
  matchBoard,
  pdfFileName,
  pnpCsv,
  pnpFileName,
  summarizeAssets,
  textToBase64,
} from '../shared/assets.js';
import {
  PICK_OUTCOME,
  classifyPickError,
  classifyPickResponse,
  directionLabel,
  freezePickAttempt,
  modeLabel,
  pickLines,
  pickNotice,
  pickOrderExpiresAt,
  pickOrderNumber,
  pickOrderState,
  pickRequestParams,
  pickToast,
  shortageNumbers,
  uncoveredRows,
  uncoveredSummaryText,
} from '../shared/picks.js';

function boardIdOf(board) {
  if (!board || typeof board !== 'object') return '';
  return board.board_id !== undefined ? board.board_id : (board.id !== undefined ? board.id : '');
}

function boardLabel(board) {
  const id = boardIdOf(board);
  const name = (board && (board.name || board.code)) || ('子板 #' + id);
  const code = board && board.code && board.name ? '（' + board.code + '）' : '';
  return name + code;
}

function pendingPickBanner(pending) {
  const attempt = (pending && pending.attempt) || {};
  return pendingLockBanner({
    title: '有一张拣货单结果未知',
    description: '服务器没有返回明确的拣货结果：这次请求可能已生成，也可能没有。本页不会显示已生成，也不会自动重发。',
    meta:
      '项目 #' + (attempt.project_id || '—') +
      ' · ' + directionLabel(attempt.direction) +
      ' / ' + modeLabel(attempt.mode) +
      ' · 请求号 ' + shortKey(pending.requestKey),
    requestKey: pending.requestKey,
    copyOkMessage: '已复制请求号',
    confirmTitle: '放弃未决拣货单？',
    confirmBody: '请先在「我的拣货单」或请求记账里按请求号核对。只有确认它没有生成，才能放弃；放弃后再次生成会使用新的请求号。',
    onRetry: () => retryPick(),
    onDiscard: () => discardPendingPick(),
  });
}

function pendingRequisitionBanner(pending) {
  const attempt = (pending && pending.attempt) || {};
  const project = attempt.project_name || (attempt.project_id ? '#' + attempt.project_id : '—');
  return pendingLockBanner({
    title: '有一张用料单结果未知',
    description: '服务器没有返回明确的用料单：这次提交可能已经创建，也可能没有。本页不会显示已提交，也不会开始新的提交。',
    meta: '项目 ' + project + ' · ' + fmtQty(attempt.sets || 0) + ' 套 · 请求号 ' + shortKey(pending.requestKey),
    requestKey: pending.requestKey,
    copyOkMessage: '已复制请求号',
    confirmTitle: '放弃未决用料单？',
    confirmBody: '请先在库存账号的「我的用料单」或请求记账里按请求号核对。只有确认它没有创建，才能放弃；放弃后再次提交会使用新的请求号。',
    onRetry: () => retryRequisition(),
    onDiscard: () => discardPendingRequisition(),
  });
}

function stampNow() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return (
    now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) +
    '-' + pad(now.getHours()) + pad(now.getMinutes())
  );
}

function assetsBoardOf(m) {
  const boards = m.boards || [];
  return boards.find((board) => String(boardIdOf(board)) === String(m.assetsBoardId)) || null;
}

function renderAssetsPanel(m) {
  const boards = m.boards || [];
  const boardSelect = selectBox(
    {
      class: 'grow',
      'aria-label': '资料归属子板',
      onChange: (value) => {
        m.assetsBoardId = value;
        render();
        if (m.projectId) void loadProjectAssets(m.projectId);
      },
    },
    [
      el('option', { value: '' }, '项目级（不指定子板）'),
      ...boards.map((board) =>
        el(
          'option',
          {
            value: String(boardIdOf(board)),
            selected: String(m.assetsBoardId) === String(boardIdOf(board)),
          },
          boardLabel(board),
        ),
      ),
    ],
  );

  const pcb = (state.bom.pcbs || []).find((item) => item.uuid === state.bom.pcbUuid) || null;
  const matched = pcb ? matchBoard(boards, pcb) : null;
  const canUpload = Boolean(m.projectId) && !m.assetsSubmitting;

  let hint = '先在上方选择项目。';
  if (m.projectId) hint = '资料只存到服务器项目，不参与库存、不扣料、不生成领用单。';
  if (pcb && boards.length) {
    hint = matched
      ? '当前 PCB「' + (pcb.name || pcb.uuid) + '」匹配子板「' + boardLabel(matched) + '」。'
      : '当前 PCB「' + (pcb.name || pcb.uuid) + '」在服务器项目里还没有子板，可勾选「没有匹配时建立子板」。';
  } else if (boards.length) {
    hint = '当前没有选中的 PCB；BOM / 坐标 / PDF 需要先在「原理图库存」选中板卡。';
  }

  const createBoard = el('input', {
    type: 'checkbox',
    checked: Boolean(m.assetsCreateBoard),
    onchange: (event) => {
      m.assetsCreateBoard = event.target.checked;
    },
  });

  const panel = el('section', { class: 'panel' }, [
    el('h2', {}, '同步工程资料'),
    el('p', { class: 'muted' },
      '把当前工程的整工程备份、PCB BOM、位号坐标和 PCB PDF 备份到服务器项目。只做资料归档：不改变库存，不生成领用单，也不替代实物发料。'),
    el('div', { class: 'grid-2 mt-3' }, [
      field('资料归属子板（可选）', boardSelect, hint),
      field(
        '没有匹配时建立子板',
        el('label', { class: 'row', style: 'gap:6px;flex-direction:row;align-items:center' }, [createBoard, '按当前 PCB 名称建立子板']),
        '仅在 EDA 板卡在服务器项目里找不到同名子板时使用',
      ),
    ]),
    el('div', { class: 'row mt-3', style: 'flex-wrap:wrap' }, [
      el('button', {
        class: 'btn primary',
        type: 'button',
        disabled: !canUpload,
        onclick: () => syncAssets('all'),
      }, m.assetsSubmitting ? '同步中…' : '同步全部资料'),
      el('button', {
        class: 'btn',
        type: 'button',
        disabled: !canUpload,
        onclick: () => syncAssets('project_archive'),
      }, '只传整工程备份'),
      el('button', {
        class: 'btn',
        type: 'button',
        disabled: !canUpload || !pcb,
        onclick: () => syncAssets('pcb'),
      }, '只传 PCB 资料'),
      el('button', {
        class: 'btn',
        type: 'button',
        disabled: m.assetsLoading || !m.projectId,
        onclick: () => loadProjectAssets(m.projectId),
      }, m.assetsLoading ? '读取中…' : '刷新已存资料'),
    ]),
    el('p', { class: 'muted mt-2' },
      '重复上传同一份文件会按内容哈希去重，不会产生副本。整工程备份需要 EDA 扩展的「工程管理 > 下载工程」权限。'),
  ]);

  if (m.assetsError) {
    panel.appendChild(
      el('div', { class: 'mt-2' }, errorBox(m.assetsError, {
        retry: () => syncAssets(m.assetsRetryKind || 'all'),
        retryLabel: '重试同步',
      })),
    );
  }
  if ((m.assetsExisting || []).length) {
    panel.appendChild(el('h3', { class: 'mt-3' }, '已存资料'));
    panel.appendChild(
      table(
        [{ label: '类型' }, { label: '名称' }, { label: '大小', num: true }, { label: '上传时间' }],
        m.assetsExisting.map((asset) => [
          ASSET_KIND_LABELS[asset.kind] || asset.kind || '—',
          asset.name || '—',
          fmtBytes(asset.size),
          fmtDate(asset.create_date || asset.uploaded_at || ''),
        ]),
      ),
    );
  }
  return panel;
}

function ibomBoardStatusChip(status) {
  if (!status) return el('span', { class: 'chip weak' }, '未查询状态');
  if (status.has_ibom) return el('span', { class: 'chip ok' }, 'iBOM 已同步');
  return el('span', { class: 'chip weak' }, '尚未同步 iBOM');
}

function renderIbomPanel(m) {
  const boards = m.boards || [];
  const pcbs = m.ibomPcbs || [];
  const boardSelect = selectBox(
    {
      class: 'grow',
      'aria-label': '目标子板',
      onChange: (value) => {
        m.ibomBoardId = value;
        m.ibomStatus = null;
        m.ibomError = null;
        render();
        if (m.projectId && value) {
          void loadBoardIbomStatus(m.projectId, value);
        }
      },
    },
    [
      el('option', { value: '' }, boards.length ? '请选择已有子板（绝不自动建板）' : '该项目暂无子板，请先在项目页建立'),
      ...boards.map((board) =>
        el(
          'option',
          {
            value: String(boardIdOf(board)),
            selected: String(m.ibomBoardId) === String(boardIdOf(board)),
          },
          boardLabel(board),
        ),
      ),
    ],
  );

  const pcbSelect = selectBox(
    {
      class: 'grow',
      'aria-label': '源 PCB 板图',
      onChange: (value) => {
        m.ibomPcbUuid = value;
        render();
      },
    },
    [
      el('option', { value: '' }, pcbs.length ? '使用当前打开的 PCB' : '未检测到打开的 PCB（请点击刷新）'),
      ...pcbs.map((pcb) =>
        el(
          'option',
          {
            value: String(pcb.uuid),
            selected: String(m.ibomPcbUuid) === String(pcb.uuid),
          },
          (pcb.name || pcb.uuid) + (pcb.isCurrent ? '（当前）' : ''),
        ),
      ),
    ],
  );

  const importBomCheck = el('input', {
    type: 'checkbox',
    checked: Boolean(m.ibomImportBom),
    onchange: (event) => {
      m.ibomImportBom = event.target.checked;
    },
  });

  const canSync = Boolean(m.projectId) && Boolean(m.ibomBoardId) && !m.ibomSyncing;
  let boardHint = '先在下方选择已有项目，再选择该项目下已有的子板；插件绝不自动新建子板。';
  if (m.projectId && !boards.length) {
    boardHint = '当前项目还没有子板，请先在项目页建立子板后再同步 PCB 板图。';
  } else if (m.projectId && m.ibomBoardId) {
    const selectedBoard = boards.find((b) => String(boardIdOf(b)) === String(m.ibomBoardId));
    boardHint = '将上传板图到已有子板「' + boardLabel(selectedBoard || { id: m.ibomBoardId }) + '」。';
  }

  const panel = el('section', { class: 'panel' }, [
    el('div', { class: 'row', style: 'justify-content:space-between;align-items:center' }, [
      el('h2', { style: 'margin:0' }, '从 PCB 同步板图（iBOM）'),
      ibomBoardStatusChip(m.ibomStatus),
    ]),
    el('p', { class: 'muted mt-2' },
      '读取当前 PCB 板框（含挖空）、器件焊盘几何与顶/底丝印矢量 SVG，同步到 Odoo 已有子板，供网页与客户端直接查看 2D 交互式 BOM。'),
    el('div', { class: 'grid-2 mt-3' }, [
      field('绑定已有子板（必选）', boardSelect, boardHint),
      field(
        '源 PCB 文档' + (pcbs.length > 1 ? '（多 PCB 请确认）' : ''),
        pcbSelect,
        pcbs.length > 1
          ? '工程中存在多个 PCB，可在下拉框切换后自动打开并读取'
          : '优先使用交互式 iBOM HTML，不可用时自动回退 PCB 原语 API',
      ),
    ]),
    el('div', { class: 'mt-2' }, [
      el('label', { class: 'row', style: 'gap:6px;flex-direction:row;align-items:center' }, [
        importBomCheck,
        '若该子板暂无已确认 BOM，同步板图时顺带导入 BOM（含 C 编号器件）',
      ]),
    ]),
    el('div', { class: 'row mt-3', style: 'flex-wrap:wrap' }, [
      el('button', {
        class: 'btn primary',
        type: 'button',
        disabled: !canSync,
        onclick: () => syncBoardIbom(),
      }, m.ibomSyncing ? '同步中…' : '从 PCB 同步板图（iBOM）'),
      el('button', {
        class: 'btn',
        type: 'button',
        disabled: m.ibomPcbsLoading || m.ibomSyncing,
        onclick: () => loadIbomPcbs(),
      }, m.ibomPcbsLoading ? '扫描 PCB…' : '刷新 PCB 列表'),
      el('button', {
        class: 'btn',
        type: 'button',
        disabled: !m.projectId || !m.ibomBoardId || m.ibomStatusLoading || m.ibomSyncing,
        onclick: () => loadBoardIbomStatus(m.projectId, m.ibomBoardId),
      }, m.ibomStatusLoading ? '查询中…' : '查询子板 iBOM 状态'),
    ]),
  ]);

  if (m.ibomSyncing && m.ibomProgress) {
    const done = Number(m.ibomProgress.done || 0);
    const total = Math.max(1, Number(m.ibomProgress.total || 1));
    const pct = Math.min(100, Math.max(6, Math.round((done / total) * 100)));
    panel.appendChild(
      el('div', { class: 'mt-3' }, [
        el('div', { class: 'row', style: 'justify-content:space-between;font-size:12px' }, [
          el('span', { class: 'muted' }, m.ibomProgress.message || '正在读取 PCB…'),
          el('span', { class: 'mono muted' }, m.ibomProgress.total ? done + '/' + m.ibomProgress.total : ''),
        ]),
        el('div', { class: 'ibom-progress' }, [
          el('div', { class: 'ibom-progress-fill', style: 'width:' + pct + '%' }),
        ]),
      ]),
    );
  }

  if (m.ibomError) {
    panel.appendChild(
      el('div', { class: 'mt-2' }, errorBox(m.ibomError, {
        retry: canSync ? () => syncBoardIbom() : null,
        retryLabel: '重试同步',
      })),
    );
  }

  if (m.ibomStatus && m.ibomStatus.has_ibom) {
    const sum = m.ibomStatus.summary || {};
    const compCount = sum.component_count !== undefined ? sum.component_count : (sum.components || 0);
    const padCount = sum.pad_count !== undefined ? sum.pad_count : '—';
    const shaPrefix = m.ibomStatus.ibom_sha256 ? String(m.ibomStatus.ibom_sha256).slice(0, 12) : '—';
    let bomNote = '未导入 BOM';
    if (m.ibomStatus.bom_imported) {
      bomNote = '已顺带导入 BOM v' + (m.ibomStatus.bom_version || '?') + (m.ibomStatus.bom_reused ? '（复用同快照）' : '');
    } else if (m.ibomStatus.bom_skipped_reason === 'confirmed_bom_exists') {
      bomNote = '子板已有已确认 BOM（未覆盖）';
    }
    panel.appendChild(
      el('dl', { class: 'kv mt-3' }, [
        el('dt', {}, '子板'), el('dd', {}, m.ibomStatus.board_name || ('#' + m.ibomStatus.board_id)),
        el('dt', {}, '更新时间'), el('dd', {}, m.ibomStatus.ibom_updated_at ? fmtDate(m.ibomStatus.ibom_updated_at) : '—'),
        el('dt', {}, '校验摘要'), el('dd', { class: 'mono' }, shaPrefix),
        el('dt', {}, '器件 / 焊盘'), el('dd', {}, String(compCount) + ' 颗器件 / ' + String(padCount) + ' 焊盘'),
        el('dt', {}, 'BOM 同步'), el('dd', {}, bomNote),
      ]),
    );
    if (Array.isArray(m.ibomStatus.warnings) && m.ibomStatus.warnings.length) {
      panel.appendChild(
        el('div', { class: 'notice warn mt-2' }, m.ibomStatus.warnings.join('；')),
      );
    }
  }

  return panel;
}

async function loadIbomPcbs() {
  const m = state.materials;
  if (m.ibomPcbsLoading) return;
  m.ibomPcbsLoading = true;
  render();
  try {
    const data = await call('pcb.ibom.list', {}, 15000);
    const list = (data && Array.isArray(data.pcbs)) ? data.pcbs : [];
    m.ibomPcbs = list;
    m.ibomPcbsLoaded = true;
    if (!m.ibomPcbUuid) {
      if (data && data.currentUuid) m.ibomPcbUuid = String(data.currentUuid);
      else if (list.length === 1) m.ibomPcbUuid = String(list[0].uuid);
    } else if (list.length && !list.some((p) => String(p.uuid) === String(m.ibomPcbUuid))) {
      m.ibomPcbUuid = data && data.currentUuid ? String(data.currentUuid) : '';
    }
  } catch (_) {
    m.ibomPcbsLoaded = true;
  } finally {
    m.ibomPcbsLoading = false;
    render();
  }
}

async function loadBoardIbomStatus(projectId, boardId) {
  const m = state.materials;
  const pid = Number(projectId);
  const bid = Number(boardId);
  if (!pid || !bid || m.ibomStatusLoading) return;
  m.ibomStatusLoading = true;
  m.ibomError = null;
  render();
  try {
    const status = await call('projects.board.ibom_get', {
      project_id: pid,
      board_id: bid,
      include_layout: false,
    });
    if (String(m.projectId) === String(projectId) && String(m.ibomBoardId) === String(boardId)) {
      m.ibomStatus = status;
    }
  } catch (error) {
    if (String(m.projectId) === String(projectId) && String(m.ibomBoardId) === String(boardId)) {
      m.ibomError = error;
    }
  } finally {
    m.ibomStatusLoading = false;
    render();
  }
}

async function syncBoardIbom() {
  const m = state.materials;
  if (m.ibomSyncing) return;
  if (!m.projectId || !m.ibomBoardId) {
    toast('请先选择已有项目与已有子板。', 'error');
    return;
  }
  m.ibomSyncing = true;
  m.ibomError = null;
  m.ibomProgress = { stage: 'start', done: 0, total: 1, message: '正在准备读取 PCB…' };
  render();
  try {
    const res = await call('pcb.ibom.sync', {
      project_id: Number(m.projectId),
      board_id: Number(m.ibomBoardId),
      pcbUuid: m.ibomPcbUuid || undefined,
      importBom: Boolean(m.ibomImportBom),
    }, 180000);
    m.ibomStatus = res;
    const compCount = (res && res.summary && res.summary.component_count)
      || (res && res.meta && res.meta.componentCount)
      || 0;
    toast('iBOM 已同步（' + compCount + ' 颗器件）', 'ok');
  } catch (error) {
    m.ibomError = error;
    toast('iBOM 同步失败：' + ((error && error.message) || '未知错误'), 'error');
  } finally {
    m.ibomSyncing = false;
    m.ibomProgress = null;
    render();
  }
}

function assetsResultSection(result) {
  const items = (result && result.items) || [];
  return section('资料同步结果', [
    el('p', {}, assetResultText(result)),
    items.length
      ? table(
          [{ label: '资料' }, { label: '结果' }, { label: '说明' }],
          items.map((item) => [
            item.name || ASSET_KIND_LABELS[item.kind] || item.kind || '—',
            item.status === 'ok' ? (item.duplicated ? '已存在' : '已上传') : item.status === 'skip' ? '跳过' : '失败',
            item.message || '—',
          ]),
        )
      : el('p', { class: 'muted' }, '没有可同步的资料。'),
  ]);
}

async function loadProjectAssets(projectId) {
  const m = state.materials;
  const id = String(projectId || m.projectId || '');
  if (!id) return;
  m.assetsLoading = true;
  m.assetsError = null;
  render();
  try {
    const data = await call('projects.assets.list', {
      projectId: Number(id),
      boardId: m.assetsBoardId ? Number(m.assetsBoardId) : null,
    });
    if (String(m.projectId) !== id) return;
    m.assetsLoadedProject = id;
    m.assetsExisting = Array.isArray(data && data.assets) ? data.assets : [];
  } catch (error) {
    m.assetsError = error;
  } finally {
    m.assetsLoading = false;
    render();
  }
}

async function syncAssets(scope) {
  const m = state.materials;
  if (m.assetsSubmitting) return;
  if (!m.projectId) {
    toast('请先选择项目。', 'error');
    return;
  }
  m.assetsSubmitting = true;
  m.assetsError = null;
  m.assetsRetryKind = scope;
  m.assetsNotice = null;
  m.assetsResult = null;
  render();

  const items = [];
  const stamp = stampNow();
  const project = (m.projects || []).find((row) => String(row.id) === String(m.projectId)) || {};
  const projectName = project.name || ('project-' + m.projectId);
  const boards = m.boards || [];
  const pcb = (state.bom.pcbs || []).find((item) => item.uuid === state.bom.pcbUuid) || null;
  let boardId = m.assetsBoardId ? Number(m.assetsBoardId) : null;
  let boardError = null;

  try {
    if (scope === 'all' || scope === 'pcb') {
      if (pcb) {
        const matched = matchBoard(boards, pcb);
        if (matched) {
          boardId = Number(boardIdOf(matched)) || null;
        } else if (m.assetsCreateBoard) {
          try {
            const created = await call('projects.board_create', {
              project_id: Number(m.projectId),
              name: pcb.name || ('PCB ' + String(pcb.uuid || '').slice(0, 8)),
              code: pcb.uuid || '',
            });
            const newId = boardIdOf(created);
            if (newId) {
              boards.push(created);
              m.boards = boards;
              boardId = Number(newId);
            }
          } catch (error) {
            boardError = error;
            items.push({ kind: 'board', status: 'fail', name: '建立子板', message: String(error.message || error) });
          }
        }
      }
    }

    if (scope === 'all' || scope === 'project_archive') {
      try {
        const archive = await call('pcb.archive', {}, 180000);
        if (archive && archive.error) {
          items.push({
            kind: 'project_archive',
            status: 'fail',
            name: ASSET_KIND_LABELS.project_archive,
            message: archive.error.message || 'EDA 未返回工程备份',
          });
        } else if (archive && archive.base64) {
          await uploadAsset(m, {
            kind: 'project_archive',
            name: archive.name || archiveFileName(projectName, stamp),
            type: archive.type || 'application/octet-stream',
            base64: archive.base64,
            edaProjectUuid: (archive.project && archive.project.uuid) || '',
          }, items);
        } else if (archive && archive.tooLarge) {
          items.push({
            kind: 'project_archive',
            status: 'skip',
            name: ASSET_KIND_LABELS.project_archive,
            message: '文件超过 32 MB，未内联上传；请在 EDA 中手动导出后上传。',
          });
        } else {
          items.push({
            kind: 'project_archive',
            status: 'fail',
            name: ASSET_KIND_LABELS.project_archive,
            message: 'EDA 没有返回工程备份文件。',
          });
        }
      } catch (error) {
        items.push({
          kind: 'project_archive',
          status: 'fail',
          name: ASSET_KIND_LABELS.project_archive,
          message: String(error.message || error),
        });
      }
    }

    if (scope === 'all' || scope === 'pcb') {
      if (!pcb) {
        items.push({
          kind: 'bom_csv',
          status: 'skip',
          name: 'PCB BOM / 坐标 / PDF',
          message: '当前没有选中的 PCB；请到「原理图库存」选择板卡后再同步。',
        });
      } else {
        const pcbUuid = pcb.uuid;
        const pcbName = pcb.name || 'pcb';

        try {
          const bom = await call('pcb.bom', { pcbUuid }, 30000);
          const csv = bomCsv((bom && bom.rows) || []);
          await uploadAsset(m, {
            kind: 'bom_csv',
            name: bomFileName(pcbName, stamp),
            type: 'text/csv',
            base64: textToBase64(csv),
            boardId,
            edaBoardUuid: pcbUuid,
            note: 'EDA PCB BOM 导出（' + ((bom && bom.rows && bom.rows.length) || 0) + ' 行）',
          }, items);
        } catch (error) {
          items.push({ kind: 'bom_csv', status: 'fail', name: ASSET_KIND_LABELS.bom_csv, message: String(error.message || error) });
        }

        try {
          const pnp = await call('pcb.pnp', { pcbUuid }, 30000);
          const csv = pnpCsv((pnp && pnp.rows) || []);
          await uploadAsset(m, {
            kind: 'pnp_csv',
            name: pnpFileName(pcbName, stamp),
            type: 'text/csv',
            base64: textToBase64(csv),
            boardId,
            edaBoardUuid: pcbUuid,
            note: 'EDA 位号坐标导出（' + ((pnp && pnp.rows && pnp.rows.length) || 0) + ' 行）',
          }, items);
        } catch (error) {
          items.push({ kind: 'pnp_csv', status: 'fail', name: ASSET_KIND_LABELS.pnp_csv, message: String(error.message || error) });
        }

        try {
          const pdf = await call('pcb.pdf', { pcbUuid }, 60000);
          if (pdf && pdf.error) {
            items.push({ kind: 'pcb_pdf', status: 'fail', name: ASSET_KIND_LABELS.pcb_pdf, message: pdf.error.message || 'EDA 未返回 PDF' });
          } else if (pdf && pdf.base64) {
            await uploadAsset(m, {
              kind: 'pcb_pdf',
              name: pdf.name || pdfFileName(pcbName, stamp),
              type: pdf.type || 'application/pdf',
              base64: pdf.base64,
              boardId,
              edaBoardUuid: pcbUuid,
              note: 'EDA PCB PDF 导出',
            }, items);
          } else {
            items.push({ kind: 'pcb_pdf', status: 'skip', name: ASSET_KIND_LABELS.pcb_pdf, message: 'PDF 超过 16 MB 或未返回内容。' });
          }
        } catch (error) {
          items.push({ kind: 'pcb_pdf', status: 'fail', name: ASSET_KIND_LABELS.pcb_pdf, message: String(error.message || error) });
        }
      }
    }
  } finally {
    m.assetsSubmitting = false;
  }

  const summary = summarizeAssets(items);
  m.assetsResult = summary;
  m.assetsNotice = {
    tone: summary.failed ? (summary.ok ? 'warn' : 'error') : 'ok',
    title: summary.failed ? '部分资料未同步' : '资料同步完成',
    text: assetResultText(summary) + (boardError ? ' 子板建立失败：' + String(boardError.message || boardError) : ''),
  };
  render();
  if (m.projectId) void loadProjectAssets(m.projectId);
}

async function uploadAsset(m, input, items) {
  try {
    const result = await call('assets.upload', {
      projectId: Number(m.projectId),
      boardId: input.boardId || null,
      kind: input.kind,
      name: input.name,
      type: input.type,
      base64: input.base64,
      edaProjectUuid: input.edaProjectUuid || '',
      edaBoardUuid: input.edaBoardUuid || '',
      note: input.note || '',
    }, 200000);
    items.push({
      kind: input.kind,
      status: 'ok',
      name: input.name,
      duplicated: Boolean(result && result.duplicated),
      message: result && result.duplicated ? '服务器已有相同内容，未重复保存。' : fmtBytes(result && result.size),
    });
    return result;
  } catch (error) {
    items.push({
      kind: input.kind,
      status: 'fail',
      name: input.name,
      message: String(error.message || error),
    });
    return null;
  }
}

function renderPickPanel(m, borrowers) {
  const projects = m.projects || [];
  const projectSelect = selectBox(
    { class: 'grow', 'aria-label': '拣货项目', onChange: (value) => { onMaterialsProjectChange(value); } },
    [
      el('option', { value: '' }, projects.length ? '请选择项目（必选）' : '暂无可选项目'),
      ...projects.map((project) =>
        el(
          'option',
          {
            value: String(project.id),
            selected: String(m.projectId) === String(project.id),
          },
          project.name || ('项目 #' + project.id),
        ),
      ),
    ],
  );

  const boardSelect = selectBox(
    { class: 'grow', 'aria-label': '子板', onChange: (value) => { m.pickBoardId = value; } },
    [
      el('option', { value: '' }, m.boardsLoading ? '子板读取中…' : '项目级 / 不指定'),
      ...(m.boards || []).map((board) =>
        el(
          'option',
          {
            value: String(boardIdOf(board)),
            selected: String(m.pickBoardId) === String(boardIdOf(board)),
          },
          boardLabel(board),
        ),
      ),
    ],
  );

  const borrowerSelect = selectBox(
    { class: 'grow', 'aria-label': '拣货领用人', onChange: (value) => { m.pickBorrowerId = value; } },
    [
      el('option', { value: '' }, '本人（按提交账号记录）'),
      ...(borrowers || []).map((borrower) =>
        el(
          'option',
          {
            value: String(borrower.id),
            selected: String(m.pickBorrowerId) === String(borrower.id),
          },
          (borrower.name || borrower.login || String(borrower.id)) + (borrower.is_self ? '（本人）' : ''),
        ),
      ),
    ],
  );

  let boardHint = '先选择项目，再读取子板。';
  if (m.boardsLoading) boardHint = '正在读取子板…';
  else if (m.boardsError) boardHint = '子板读取失败，可按项目级继续。' + ' ' + ((m.boardsError && m.boardsError.message) || '');
  else if (m.projectId && m.boardsProjectId === String(m.projectId)) {
    boardHint = (m.boards || []).length
      ? '不选子板时按项目级 BOM 计算。'
      : '该项目没有子板，将按项目级 BOM 拣货。';
  }

  const generateButton = el('button', {
    class: 'btn primary',
    type: 'button',
    disabled: !m.projectId || m.pickSubmitting || Boolean(m.pickPending),
    onclick: () => openPickDispatch(),
  }, m.pickPending ? '先处理未决拣货单' : m.pickSubmitting ? '生成中…' : '生成拣货单');

  const panel = el('section', { class: 'panel' }, [
    el('h2', {}, '拣货方向（生成拣货单）'),
    el('p', { class: 'muted' },
      '按项目 BOM 的差额生成软预占拣货单；整项目出库会对未被库存覆盖的缺口另建缺料单。只生成单据，不扣库存；到货架扫码确认后才出库。'),
    el('div', { class: 'grid-2 mt-3' }, [
      field('项目（必选）', projectSelect, '与下方「提交用料单」共用同一项目选择'),
      field('子板（可选）', boardSelect, boardHint),
      radioField('领取方向', 'pick-direction', [
        { value: 'refill', label: '需求补领' },
        { value: 'whole', label: '整项目出库' },
      ], m.pickDirection, (value) => {
        m.pickDirection = value;
        render();
      }),
      radioField('领取方式', 'pick-mode', [
        { value: 'bag', label: '按袋' },
        { value: 'exact', label: '按实际数量' },
      ], m.pickMode, (value) => {
        m.pickMode = value;
        render();
      }),
      field('领用人（可选）', borrowerSelect, '复用账号可见人员；不填按提交账号记录'),
    ]),
    el('div', { class: 'row mt-3' }, [generateButton]),
    el('p', { class: 'muted mt-2' },
      '本面板不会写库存，也不替代实发；到货架扫码确认后才过账。下方「提交用料单」保留为回退入口。'),
  ]);

  if (m.boardsError) {
    panel.appendChild(
      el('div', { class: 'mt-2' }, errorBox(m.boardsError, {
        retry: () => loadProjectBoards(m.projectId),
        retryLabel: '重试读取子板',
      })),
    );
  }
  if (m.pickError) panel.appendChild(el('div', { class: 'mt-2' }, errorBox(m.pickError)));

  return panel;
}

function pickResultSection(m) {
  const response = m.pickResult || {};
  const number = pickOrderNumber(response);
  const lines = pickLines(response);
  const uncovered = uncoveredRows(response);
  const shortages = shortageNumbers(response);
  const children = [
    el('dl', { class: 'kv' }, [
      el('dt', {}, '拣货单'), el('dd', {}, number || '—（本轮没有可预占的袋）'),
      el('dt', {}, '状态'), el('dd', {}, pickOrderState(response) || '—'),
      el('dt', {}, '过期时间'), el('dd', {}, fmtDate(pickOrderExpiresAt(response)) || '—'),
      el('dt', {}, '方向'), el('dd', {}, directionLabel(response.direction || (m.pickAttempt && m.pickAttempt.direction) || m.pickDirection)),
      el('dt', {}, '方式'), el('dd', {}, modeLabel(response.mode || (m.pickAttempt && m.pickAttempt.mode) || m.pickMode)),
    ]),
  ];
  if (lines.length) {
    children.push(
      table(
        [
          { label: '袋追溯码' },
          { label: '名称' },
          { label: '库位' },
          { label: '预占数量', num: true },
          { label: '状态' },
        ],
        lines.map((line) => [
          el('span', { class: 'mono' }, line.trace_code || ('#' + line.bag_id)),
          line.name || '—',
          line.location_path || line.location_code || '—',
          fmtQty(line.quantity),
          line.state || '—',
        ]),
      ),
    );
  } else {
    children.push(el('p', { class: 'muted' }, '本轮没有可预占的实物袋。'));
  }
  children.push(el('h3', {}, '未覆盖缺口'));
  children.push(el('p', { class: 'muted' }, uncoveredSummaryText(uncovered)));
  if (uncovered.length) {
    children.push(
      table(
        [
          { label: '子板' },
          { label: '物料' },
          { label: '需求', num: true },
          { label: '已占', num: true },
          { label: '缺口', num: true },
        ],
        uncovered.map((row) => [
          row.board_name || '项目级',
          (row.name || row.item_key || '—') + (row.item_key && row.name ? ' · ' + row.item_key : ''),
          fmtQty(row.required_quantity),
          fmtQty(row.issued_quantity),
          fmtQty(row.shortage_quantity),
        ]),
      ),
    );
  }
  children.push(el('h3', {}, '本轮缺料单'));
  children.push(
    shortages.length
      ? el('p', {}, '缺料单：' + shortages.join('、'))
      : el('p', { class: 'muted' }, '本轮没有生成缺料单。'),
  );
  children.push(
    el('p', { class: 'muted mt-2' }, '拣货单只是软预占。请到货架按袋扫码确认，确认后才会实际出库。'),
  );
  return section('拣货结果', children);
}

function onMaterialsProjectChange(value) {
  const m = state.materials;
  const id = String(value || '');
  if (String(m.projectId) === id) {
    render();
    return;
  }
  m.projectId = id;
  m.boards = [];
  m.boardsProjectId = '';
  m.boardsError = null;
  m.pickBoardId = '';
  m.assetsBoardId = '';
  m.assetsExisting = [];
  m.assetsResult = null;
  m.assetsNotice = null;
  m.assetsError = null;
  m.ibomBoardId = '';
  m.ibomStatus = null;
  m.ibomError = null;
  m.ibomProgress = null;
  if (!m.pickPending) {
    m.pickAttempt = null;
    m.pickResult = null;
    m.pickOutcome = null;
    m.pickNotice = null;
    m.pickError = null;
  }
  render();
  if (id) void loadProjectBoards(id);
}

async function loadProjectBoards(projectId) {
  const m = state.materials;
  const id = String(projectId || '');
  if (!id) {
    m.boards = [];
    m.boardsProjectId = '';
    m.boardsError = null;
    return;
  }
  if (m.boardsLoading) return;
  m.boardsLoading = true;
  m.boardsError = null;
  m.boardsProjectId = id;
  render();
  try {
    const data = await call('projects.boards', { project_id: Number(id) });
    if (String(m.projectId) !== id) return;
    const list = data && Array.isArray(data.boards) ? data.boards : [];
    m.boards = list.filter(Boolean);
    if (m.pickBoardId && !m.boards.some((board) => String(boardIdOf(board)) === String(m.pickBoardId))) {
      m.pickBoardId = '';
    }
    if (m.ibomBoardId && !m.boards.some((board) => String(boardIdOf(board)) === String(m.ibomBoardId))) {
      m.ibomBoardId = '';
      m.ibomStatus = null;
    }
  } catch (error) {
    if (String(m.projectId) === id) {
      m.boards = [];
      m.boardsError = error;
    }
  } finally {
    m.boardsLoading = false;
    render();
  }
}

function applyPickOutcome(materials, outcome, options = {}) {
  materials.pickOutcome = outcome;
  materials.pickNotice = pickNotice(outcome, options);
  if (outcome !== PICK_OUTCOME.SUCCESS) materials.pickResult = null;
}

async function openPickDispatch() {
  const m = state.materials;
  if (m.pickPending) {
    toast('有一张拣货单结果未知。请先用「原样重试」以同一请求号重发，或核对后放弃。', 'warn', 8000);
    return;
  }
  if (m.pickSubmitting) return;
  if (!m.projectId) {
    toast('请先选择项目。', 'error');
    return;
  }
  let attempt;
  try {
    attempt = freezePickAttempt({
      project_id: Number(m.projectId),
      board_id: m.pickBoardId ? Number(m.pickBoardId) : null,
      direction: m.pickDirection,
      mode: m.pickMode,
      borrower_id: m.pickBorrowerId ? Number(m.pickBorrowerId) : null,
      source_ref: state.bom.scan ? materialSourceRef() : '',
      note: '',
    });
  } catch (error) {
    m.pickError = error;
    render();
    toast(String(error.message || error), 'error', 6000);
    return;
  }
  m.pickAttempt = attempt;
  m.pickError = null;
  m.pickResult = null;
  m.pickOutcome = null;
  m.pickNotice = null;
  await submitPick(attempt);
}

async function submitPick(attempt) {
  const m = state.materials;
  let submitted;
  try {
    submitted = beginSubmit(attempt.draft);
  } catch (error) {
    m.pickError = error;
    toast(error.message, 'warn');
    render();
    return;
  }
  attempt.draft = submitted;
  m.pickAttempt = attempt;
  m.pickSubmitting = true;
  m.pickError = null;
  m.pickOutcome = null;
  m.pickNotice = null;
  render();
  try {
    const response = await call('picks.dispatch', pickRequestParams(attempt), 120000);
    const outcome = classifyPickResponse(response);
    m.pickSubmitting = false;
    if (outcome === PICK_OUTCOME.SUCCESS) {
      savePendingPick(null);
      attempt.draft = markSuccess(submitted, response);
      m.pickResult = response;
      const number = pickOrderNumber(response);
      applyPickOutcome(m, PICK_OUTCOME.SUCCESS, {
        number,
        count: pickLines(response).length,
        uncoveredCount: uncoveredRows(response).length,
        shortageCount: shortageNumbers(response).length,
        replayed: Boolean(response && response.replayed),
      });
      const done = pickToast(PICK_OUTCOME.SUCCESS, { number });
      toast(done.text, done.tone);
      render();
      return;
    }
    attempt.draft = markFailure(submitted, { code: 'TIMEOUT_AMBIGUOUS', mayHaveBeenSent: true });
    savePendingPick({ requestKey: attempt.draft.key, attempt });
    applyPickOutcome(m, PICK_OUTCOME.UNKNOWN);
    const unknown = pickToast(PICK_OUTCOME.UNKNOWN);
    toast(unknown.text, unknown.tone, 6000);
    render();
  } catch (error) {
    const outcome = classifyPickError(error);
    attempt.draft = markFailure(submitted, error);
    m.pickSubmitting = false;
    m.pickError = error;
    if (outcome === PICK_OUTCOME.UNKNOWN) {
      savePendingPick({ requestKey: attempt.draft.key, attempt });
    } else {
      savePendingPick(null);
    }
    applyPickOutcome(m, outcome);
    const failed = pickToast(outcome);
    toast(failed.text + ' ' + String(error.message || error.code || error), failed.tone, 6000);
    render();
  }
}

async function retryPick() {
  const m = state.materials;
  if (m.pickSubmitting) return;
  const pending = m.pickPending;
  const attempt = m.pickAttempt || (pending && pending.attempt) || null;
  if (!attempt) {
    toast('没有可重试的拣货记录。请重新选择项目后生成。', 'error');
    return;
  }
  m.pickAttempt = attempt;
  await submitPick(attempt);
}

function discardPendingPick() {
  if (!state.materials.pickPending) return;
  savePendingPick(null);
  state.materials.pickAttempt = null;
  state.materials.pickResult = null;
  state.materials.pickOutcome = null;
  state.materials.pickNotice = null;
  state.materials.pickError = null;
  toast('已放弃未决拣货单。请先核对确实没有生成，再重新生成。', 'warn', 8000);
  render();
}

export function renderMaterials(view) {
  if (!isActive()) {
    view.appendChild(loginGate('项目用料'));
    return;
  }
  const m = state.materials;
  const bom = state.bom;
  const built = buildRequisitionRows(bom.rows || []);
  const borrowers = state.borrowers || [];

  view.appendChild(
    el('section', { class: 'panel' }, [
      el('h2', {}, '项目用料'),
      el('p', { class: 'muted' }, '在嘉立创 EDA 里选项目和套数，把当前读取并确认的 BOM 提交为一张用料单。提交只生成单据，不扣库存、不占料、不替代；实际发料仍由仓管按 Odoo 实物袋办理。'),
    ]),
  );

  if (m.pending) view.appendChild(pendingRequisitionBanner(m.pending));
  if (m.pickPending) view.appendChild(pendingPickBanner(m.pickPending));

  if (!bom.scan) {
    view.appendChild(
      el('section', { class: 'panel' }, [
        el('h2', {}, '先读取 BOM'),
        el('p', { class: 'muted' }, '还没有读取当前工程 BOM。请先到「原理图库存」选择范围并「读取并对比」，确认无误后再回到这里提交用料单。'),
        el('button', { class: 'btn primary', type: 'button', onclick: () => nav('bom') }, '去读取 BOM'),
      ]),
    );
  } else {
    const skipped = built.skipped;
    const noCode = Array.isArray(bom.unmappedGroups) ? bom.unmappedGroups.length : 0;
    const skippedTotal = skipped.length + noCode;
    const summaryPanel = el('section', { class: 'panel' }, [
      el('div', { class: 'grid-3' }, [
        stat('可提交行', fmtQty(built.rows.length)),
        stat('需求（单套）', fmtQty(built.rows.reduce((sum, row) => sum + (Number(row.qty_per_set) || 0), 0))),
        stat('未提交行', fmtQty(skippedTotal)),
      ]),
      el('p', { class: 'muted mt-2' },
        '来源：' + defaultSourceRef(bom.scan) + '（' + (bom.scan.source === 'bom' ? '工程 BOM 导出' : '原理图读取') + '）' +
        (bom.scannedAt ? ' · 读取时间 ' + fmtDate(bom.scannedAt) : '')),
    ]);
    if (skippedTotal) {
      summaryPanel.appendChild(
        el('div', { class: 'notice warn mt-2' },
          '有 ' + skippedTotal + ' 行没有可提交的物料身份（无 C 编号、未选档案或用量为 0），已跳过，不会提交。请在「原理图库存」核对后再提交。'),
      );
    }
    view.appendChild(summaryPanel);

    if (built.rows.length) {
      view.appendChild(
        section('将提交的 BOM 行（单套用量）', [
          table(
            [
              { label: 'C 编号' },
              { label: '名称' },
              { label: '单套用量', num: true },
              { label: '位号' },
            ],
            built.rows.map((row) => [
              el('span', { class: 'mono' }, row.catalog_code || row.item_key.replace('lcsc:', '')),
              row.name || '—',
              fmtQty(row.qty_per_set),
              row.designators || '—',
            ]),
          ),
        ]),
      );
    }
  }

  view.appendChild(renderPickPanel(m, borrowers));
  if (m.pickNotice) {
    view.appendChild(
      el('div', { class: 'notice ' + m.pickNotice.tone + ' mt-3' }, [
        el('strong', {}, m.pickNotice.title + '：'),
        m.pickNotice.text,
      ]),
    );
  }
  if (m.pickOutcome === PICK_OUTCOME.UNKNOWN && m.pickAttempt && !m.pickPending) {
    view.appendChild(
      el('div', { class: 'mt-2' }, [
        el('p', { class: 'muted' }, '本次请求号：' + shortKey(m.pickAttempt.draft.key) + '（原样重试会复用同一请求号）'),
        el('div', { class: 'row' }, [
          el('button', { class: 'btn primary', type: 'button', disabled: m.pickSubmitting, onclick: () => retryPick() }, m.pickSubmitting ? '重试中…' : '原样重试（同一请求号）'),
          el('button', { class: 'btn', type: 'button', onclick: () => copyText(m.pickAttempt.draft.key, '已复制请求号') }, '复制请求号'),
        ]),
      ]),
    );
  }
  if (m.pickOutcome === PICK_OUTCOME.SUCCESS && m.pickResult) {
    view.appendChild(pickResultSection(m));
  }

  view.appendChild(renderAssetsPanel(m));
  if (m.assetsNotice) {
    view.appendChild(
      el('div', { class: 'notice ' + m.assetsNotice.tone + ' mt-3' }, [
        el('strong', {}, m.assetsNotice.title + '：'),
        m.assetsNotice.text,
      ]),
    );
  }
  if (m.assetsResult) view.appendChild(assetsResultSection(m.assetsResult));

  view.appendChild(renderIbomPanel(m));

  const projects = m.projects || [];
  const projectSelect = selectBox(
    { class: 'grow', 'aria-label': '选择项目', onChange: (value) => { onMaterialsProjectChange(value); } },
    [
      el('option', { value: '' }, projects.length ? '请选择项目（不会自动选择）' : '暂无可选项目'),
      ...projects.map((project) =>
        el(
          'option',
          { value: String(project.id), selected: String(m.projectId) === String(project.id) },
          (project.name || ('项目 #' + project.id)) + (project.owner_name ? '（' + project.owner_name + '）' : ''),
        ),
      ),
    ],
  );

  const projectNameInput = el('input', {
    type: 'text',
    value: m.projectName,
    placeholder: '选中项目时忽略；没有项目时填新项目名称',
  });
  projectNameInput.addEventListener('input', () => {
    m.projectName = projectNameInput.value;
  });

  const setsInput = el('input', { type: 'number', min: '1', step: '1', value: m.sets, 'aria-label': '计划套数' });
  setsInput.addEventListener('input', () => {
    m.sets = setsInput.value;
  });

  const sourceRefInput = el('input', { type: 'text', value: m.sourceRef || defaultSourceRef(bom.scan || {}), class: 'mono' });
  sourceRefInput.addEventListener('input', () => {
    m.sourceRef = sourceRefInput.value;
  });

  const noteInput = el('input', { type: 'text', value: m.note, placeholder: '可选，写入用料单备注' });
  noteInput.addEventListener('input', () => {
    m.note = noteInput.value;
  });

  const borrowerSelect = selectBox(
    { class: 'grow', 'aria-label': '领用人', onChange: (value) => { m.borrowerId = value; } },
    [
      el('option', { value: '' }, '本人（服务器按提交账号记录）'),
      ...borrowers.map((borrower) =>
        el(
          'option',
          { value: String(borrower.id), selected: String(m.borrowerId) === String(borrower.id) },
          (borrower.name || borrower.login || String(borrower.id)) + (borrower.is_self ? '（本人）' : ''),
        ),
      ),
    ],
  );

  const form = el('section', { class: 'panel' }, [
    el('div', { class: 'row', style: 'justify-content:space-between' }, [
      el('h2', { style: 'margin:0' }, '提交用料单'),
      el('div', { class: 'row' }, [
        el('button', { class: 'btn', type: 'button', disabled: m.projectsLoading, onclick: () => loadProjects() }, m.projectsLoading ? '刷新中…' : '刷新项目'),
        el('button', { class: 'btn', type: 'button', onclick: () => createProjectFromName() }, '建立项目'),
      ]),
    ]),
    el('div', { class: 'grid-2 mt-3' }, [
      field('项目', projectSelect, '只显示当前账号有权限的项目'),
      field('或新建项目名称', projectNameInput, '没有合适项目时填写；选中项目后此项忽略'),
      field('计划套数', setsInput, '用料需求 = 单套用量 × 套数'),
      field('来源标识', sourceRefInput, '记录 EDA 来源；默认按本次读取范围生成'),
      field('领用人（可选）', borrowerSelect, '普通下单默认本人；代领需服务端权限'),
      field('备注（可选）', noteInput, '最多 500 字'),
    ]),
    el('div', { class: 'row mt-3' }, [
      el('button', {
        class: 'btn primary',
        type: 'button',
        disabled: !built.rows.length || m.submitting || Boolean(m.pending),
        onclick: () => openRequisitionSubmit(),
      }, m.pending ? '先处理未决用料单' : m.submitting ? '提交中…' : '提交用料单'),
    ]),
    el('p', { class: 'muted mt-2' }, '提交不会改变库存，也不代表已经发料；库存变动只在仓管实际发袋时发生。'),
  ]);

  if (m.projectsError) form.appendChild(el('div', { class: 'mt-3' }, errorBox(m.projectsError, { retry: () => loadProjects() })));
  view.appendChild(form);

  if (m.notice) {
    view.appendChild(
      el('div', { class: 'notice ' + m.notice.tone + ' mt-3' }, [
        el('strong', {}, m.notice.title + '：'),
        m.notice.text,
      ]),
    );
  }
  if (m.outcome === REQUISITION_OUTCOME.UNKNOWN && m.attempt) {
    view.appendChild(
      el('div', { class: 'mt-2' }, [
        el('p', { class: 'muted' }, '本次请求号：' + shortKey(m.attempt.draft.key) + '（原样重试会复用同一请求号）'),
        el('div', { class: 'row' }, [
          el('button', { class: 'btn primary', type: 'button', disabled: m.submitting, onclick: () => retryRequisition() }, m.submitting ? '重试中…' : '原样重试（同一请求号）'),
          el('button', { class: 'btn', type: 'button', onclick: () => copyText(m.attempt.draft.key, '已复制请求号') }, '复制请求号'),
        ]),
      ]),
    );
  }
  if (m.error) view.appendChild(el('div', { class: 'mt-2' }, errorBox(m.error)));

  if (m.outcome === REQUISITION_OUTCOME.SUCCESS && m.result) {
    const req = requisitionOf(m.result) || m.result || {};
    view.appendChild(
      section('用料单已提交', [
        el('dl', { class: 'kv' }, [
          el('dt', {}, '单号'), el('dd', {}, requisitionNumber(m.result) || '—'),
          el('dt', {}, '状态'), el('dd', {}, req.state || req.status || '—'),
          el('dt', {}, '项目'), el('dd', {}, req.project_name || (req.project_id ? '#' + req.project_id : (m.attempt && m.attempt.project_name) || '—')),
          el('dt', {}, '套数'), el('dd', {}, fmtQty(req.sets || (m.attempt && m.attempt.sets) || 0)),
        ]),
        el('p', { class: 'muted mt-2' }, '可在同一库存账号的「我的用料单」查看进度；实际发料按 Odoo 实时库存办理。'),
      ]),
    );
  }

  if (isActive() && !m.projectsLoaded && !m.projectsLoading && !m.projectsError) void loadProjects();
  if (isActive() && m.projectId && !m.boardsLoading && m.boardsProjectId !== String(m.projectId)) {
    void loadProjectBoards(m.projectId);
  }
  if (isActive() && m.projectId && !m.assetsLoading && m.assetsLoadedProject !== String(m.projectId)) {
    m.assetsLoadedProject = String(m.projectId);
    void loadProjectAssets(m.projectId);
  }
  if (isActive() && !m.ibomPcbsLoaded && !m.ibomPcbsLoading) {
    void loadIbomPcbs();
  }
}

function materialSourceRef() {
  const m = state.materials;
  return (m.sourceRef || '').trim() || defaultSourceRef(state.bom.scan || {});
}

async function loadProjects() {
  const m = state.materials;
  if (m.projectsLoading) return;
  m.projectsLoading = true;
  m.projectsError = null;
  render();
  try {
    const collected = [];
    let cursor = null;
    for (let page = 0; page < 20; page += 1) {
      const data = await call('projects.list', { query: '', limit: 100, cursor });
      const list = Array.isArray(data && data.projects)
        ? data.projects
        : Array.isArray(data) ? data : [];
      for (const project of list) {
        if (!project) continue;
        const id = project.project_id !== undefined ? project.project_id : project.id;
        if (id) collected.push({ ...project, id });
      }
      cursor = data && data.next_cursor ? data.next_cursor : null;
      if (!cursor) break;
    }
    m.projects = collected;
    m.projectsLoaded = true;
    if (m.projectId && !m.projects.some((project) => String(project.id) === String(m.projectId))) {
      m.projectId = '';
    }
  } catch (error) {
    m.projectsError = error;
  } finally {
    m.projectsLoading = false;
    render();
  }
}

async function createProjectFromName() {
  const m = state.materials;
  const name = String(m.projectName || '').trim();
  if (!name) {
    toast('请先在「或新建项目名称」里填写项目名。', 'warn');
    return;
  }
  try {
    const data = await call('projects.create', { name });
    const project = (data && data.project) || data || {};
    m.projectName = '';
    await loadProjects();
    const id = project.project_id !== undefined ? project.project_id : project.id;
    if (id) m.projectId = String(id);
    toast('项目已建立：' + (project.name || name), 'ok');
    render();
  } catch (error) {
    toast('建立项目失败：' + ((error && (error.message || error.code)) || String(error)), 'error', 6000);
  }
}

async function openRequisitionSubmit() {
  const m = state.materials;
  if (m.pending) {
    toast('有一张用料单结果未知。请先用「原样重试」以同一请求号重发，或核对后放弃。', 'warn', 8000);
    return;
  }
  if (m.submitting) return;
  const built = buildRequisitionRows(state.bom.rows || []);
  if (!built.rows.length) {
    toast('没有可提交的 BOM 行，请先在「原理图库存」读取并对比。', 'error');
    return;
  }
  const projectId = m.projectId ? Number(m.projectId) : null;
  const projectName = (m.projectName || '').trim();
  if (!projectId && !projectName) {
    toast('请选择项目，或填写新项目名称。', 'error');
    return;
  }
  const sets = Number(m.sets);
  if (!Number.isInteger(sets) || sets <= 0) {
    toast('套数必须是大于 0 的整数。', 'error');
    return;
  }

  const content = el('div', {}, [
    el('div', { class: 'grid-2' }, [
      field('项目', el('span', {}, projectId ? (m.projects.find((p) => String(p.id) === String(projectId)) || {}).name || ('#' + projectId) : projectName)),
      field('计划套数', el('span', {}, fmtQty(sets))),
      field('来源标识', el('span', { class: 'mono' }, materialSourceRef())),
      field('领用人', el('span', {}, m.borrowerId ? '#' + m.borrowerId : '本人（提交账号）')),
    ]),
    (built.skipped.length + (Array.isArray(state.bom.unmappedGroups) ? state.bom.unmappedGroups.length : 0))
      ? el('div', { class: 'notice warn mt-2' },
        '有 ' + (built.skipped.length + (Array.isArray(state.bom.unmappedGroups) ? state.bom.unmappedGroups.length : 0)) +
        ' 行没有物料身份（无 C 编号或用量为 0），将被跳过，不会提交。')
      : null,
    table(
      [
        { label: 'C 编号' },
        { label: '名称' },
        { label: '单套用量', num: true },
        { label: '总需求', num: true },
      ],
      built.rows.map((row) => [
        el('span', { class: 'mono' }, row.catalog_code || row.item_key.replace('lcsc:', '')),
        row.name || '—',
        fmtQty(row.qty_per_set),
        fmtQty((Number(row.qty_per_set) || 0) * sets),
      ]),
    ),
    el('p', { class: 'muted mt-2' }, '确认后只创建用料单，不扣库存、不占料；相同请求号重试返回原单号，不会生成第二张。'),
  ]);

  const ok = await confirmModal('提交项目用料单（' + built.rows.length + ' 行）', content, '确认提交');
  if (!ok) return;

  let attempt;
  try {
    attempt = freezeRequisitionAttempt({
      projectId,
      projectName: projectId ? '' : projectName,
      sets,
      rows: built.rows,
      sourceRef: materialSourceRef(),
      borrowerId: m.borrowerId ? Number(m.borrowerId) : null,
      note: m.note,
    });
  } catch (error) {
    m.error = error;
    render();
    toast(String(error.message || error), 'error', 6000);
    return;
  }
  m.attempt = attempt;
  m.error = null;
  m.result = null;
  m.outcome = null;
  m.notice = null;
  await submitRequisition(attempt);
}

function applyRequisitionOutcome(materials, outcome, options = {}) {
  materials.outcome = outcome;
  materials.notice = requisitionNotice(outcome, options);
  if (outcome !== REQUISITION_OUTCOME.SUCCESS) materials.result = null;
}

async function submitRequisition(attempt) {
  const m = state.materials;
  let submitted;
  try {
    submitted = beginSubmit(attempt.draft);
  } catch (error) {
    m.error = error;
    toast(error.message, 'warn');
    return;
  }
  attempt.draft = submitted;
  m.attempt = attempt;
  m.submitting = true;
  m.error = null;
  m.outcome = null;
  m.notice = null;
  render();
  try {
    const response = await call('requisitions.submit', requisitionRequestParams(attempt), 120000);
    const outcome = classifyRequisitionResponse(response);
    m.submitting = false;
    if (outcome === REQUISITION_OUTCOME.SUCCESS) {
      savePendingRequisition(null);
      attempt.draft = markSuccess(submitted, response);
      m.result = requisitionOf(response) || response;
      const number = requisitionNumber(m.result);
      const status = (m.result && (m.result.state || m.result.status)) || '';
      applyRequisitionOutcome(m, REQUISITION_OUTCOME.SUCCESS, {
        number,
        status,
        count: attempt.rows.length,
        replayed: Boolean(m.result && m.result.replayed),
      });
      const done = requisitionToast(REQUISITION_OUTCOME.SUCCESS, { number });
      toast(done.text, done.tone);
      render();
      return;
    }
    attempt.draft = markFailure(submitted, { code: 'TIMEOUT_AMBIGUOUS', mayHaveBeenSent: true });
    savePendingRequisition({ requestKey: attempt.draft.key, attempt });
    applyRequisitionOutcome(m, REQUISITION_OUTCOME.UNKNOWN);
    const unknown = requisitionToast(REQUISITION_OUTCOME.UNKNOWN);
    toast(unknown.text, unknown.tone, 6000);
    render();
  } catch (error) {
    const outcome = classifyRequisitionError(error);
    attempt.draft = markFailure(submitted, error);
    m.submitting = false;
    m.error = error;
    if (outcome === REQUISITION_OUTCOME.UNKNOWN) {
      savePendingRequisition({ requestKey: attempt.draft.key, attempt });
    } else {
      savePendingRequisition(null);
    }
    applyRequisitionOutcome(m, outcome);
    const failed = requisitionToast(outcome);
    toast(failed.text + ' ' + String(error.message || error.code || error), failed.tone, 6000);
    render();
  }
}

async function retryRequisition() {
  const m = state.materials;
  if (m.submitting) return;
  const pending = m.pending;
  const attempt = m.attempt || (pending && pending.attempt) || null;
  if (!attempt) {
    toast('没有可重试的用料单记录。请先重新读取 BOM 再提交。', 'error');
    return;
  }
  m.attempt = attempt;
  await submitRequisition(attempt);
}

function discardPendingRequisition() {
  if (!state.materials.pending) return;
  savePendingRequisition(null);
  state.materials.attempt = null;
  state.materials.result = null;
  state.materials.outcome = null;
  state.materials.notice = null;
  toast('已放弃未决用料单。请先在库存账号核对确实没有创建，再重新提交。', 'warn', 8000);
  render();
}
