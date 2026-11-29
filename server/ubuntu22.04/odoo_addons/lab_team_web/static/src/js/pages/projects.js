/* ==========================================================================
 * 项目管理中心（page_id = projects，/lab/projects）
 * --------------------------------------------------------------------------
 * 职责：项目列表 + 项目详情（子板卡片、新增子板、用料单摘要、占用、缺料）。
 *
 * 契约：
 *   * 只读走 LC.rpc：projectsList / projectsDetail / projectsBoards /
 *     projectsOccupancy / projectsShortage；
 *   * 唯一写操作「新增子板」走 LC.submit(projectsBoardCreate)，request_key
 *     由 core 生成，页面不手写；提交只写项目记录，不生成 BOM、不写库存；
 *   * 全部 DOM 用 LC.el / textContent 创建，无 innerHTML、无内联事件、无 fetch；
 *   * 列表、明细、占用、缺料分别渲染，任一块读取失败只影响该块；
 *   * 表格单元格带 data-label，窄屏由 CSS 卡片化。
 * ========================================================================== */
(function () {
  'use strict';

  if (!window.LC) return;

  var REQ_STATES = [
    { key: 'submitted', label: '待处理' },
    { key: 'processing', label: '处理中' },
    { key: 'partial', label: '部分发料' },
    { key: 'done', label: '已完成' },
    { key: 'cancelled', label: '已取消' }
  ];

  function showText(value) {
    return value === null || value === undefined || value === '' ? '—' : String(value);
  }

  function toNumber(value, fallback) {
    var number = Number(value);
    return isFinite(number) ? number : (fallback === undefined ? 0 : fallback);
  }

  function qtyText(value) {
    return LC.fmt.quantity(value);
  }

  function badge(label, tone) {
    return LC.el('span', {
      'class': 'lc-badge',
      'data-tone': tone || null,
      'text': label
    });
  }

  function describeError(error) {
    if (!error) return '操作失败。';
    if (error.unknown) return '结果未知（网络中断或超时）。';
    if (error.code === 'INTERNAL_ERROR') return LC.errorText(error);
    if (error.code === 'VALIDATION_ERROR' || error.code === 'PRECONDITION_FAILED' ||
        error.code === 'CONFLICT' || error.code === 'DUPLICATE_REQUEST' ||
        error.code === 'NOT_FOUND' || error.code === 'FORBIDDEN') {
      return error.message || LC.errorText(error);
    }
    return LC.errorText(error);
  }

  function fieldDetail(error) {
    if (!error || error.unknown) return '';
    return LC.fieldMessages(error).map(function (item) {
      return item.field + '：' + item.message;
    }).join('；');
  }

  function cell(label, content) {
    var td = LC.el('td', { 'data-label': label });
    if (content === null || content === undefined) {
      td.textContent = '—';
    } else if (typeof content === 'string' || typeof content === 'number') {
      td.textContent = String(content);
    } else {
      td.appendChild(content);
    }
    return td;
  }

  function metaRow(list, label, value) {
    list.appendChild(LC.el('dt', { text: label }));
    list.appendChild(LC.el('dd', { text: showText(value) }));
  }

  function projectIdOf(row) {
    if (!row) return null;
    if (row.project_id !== undefined && row.project_id !== null) {
      return row.project_id;
    }
    return row.id === undefined ? null : row.id;
  }

  function normalizeList(data) {
    var body = data || {};
    var items = body.projects || body.items || body.rows;
    return {
      items: Array.isArray(items) ? items : [],
      cursor: body.next_cursor || null
    };
  }

  function wrap(promise) {
    return promise.then(function (data) {
      return { ok: true, data: data || {} };
    }, function (error) {
      return { ok: false, error: error };
    });
  }

  LC.register('projects', function (ctx) {
    var root = ctx.root || document.getElementById('workflow-root');
    if (!root) return;

    var els = {
      filter: LC.qs('[data-lc-form="proj-filter"]', root),
      query: LC.qs('[data-lc-form="proj-filter"] [name="query"]', root),
      listBody: LC.qs('[data-lc-rows="proj-list"]', root),
      listEmpty: LC.qs('[data-lc-empty="proj-list"]', root),
      listLoading: LC.qs('[data-lc-loading="proj-list"]', root),
      more: LC.qs('[data-lc-action="proj-more"]', root),
      panel: LC.qs('[data-lc-panel="proj-detail"]', root),
      detailTitle: LC.qs('[data-lc-proj="detail-title"]', root),
      summary: LC.qs('[data-lc-summary="proj-detail"]', root),
      detailLoading: LC.qs('[data-lc-loading="proj-detail"]', root),
      reqSummary: LC.qs('[data-lc-proj="req-summary"]', root),
      boardCount: LC.qs('[data-lc-proj="board-count"]', root),
      boardsEmpty: LC.qs('[data-lc-empty="proj-boards"]', root),
      boards: LC.qs('[data-lc-cards="proj-boards"]', root),
      boardForm: LC.qs('[data-lc-form="proj-board-create"]', root),
      occLoading: LC.qs('[data-lc-loading="proj-occupancy"]', root),
      occEmpty: LC.qs('[data-lc-empty="proj-occupancy"]', root),
      occBody: LC.qs('[data-lc-rows="proj-occupancy"]', root),
      occTotal: LC.qs('[data-lc-proj="occupancy-total"]', root),
      shortLoading: LC.qs('[data-lc-loading="proj-shortage"]', root),
      shortEmpty: LC.qs('[data-lc-empty="proj-shortage"]', root),
      shortBody: LC.qs('[data-lc-rows="proj-shortage"]', root),
      shortTotal: LC.qs('[data-lc-proj="shortage-total"]', root),
      shortBoms: LC.qs('[data-lc-proj="shortage-boms"]', root),
      missingBom: LC.qs('[data-lc-proj="missing-bom"]', root),
      /* 工程资料 */
      assetCount: LC.qs('[data-lc-proj="asset-count"]', root),
      assetBoard: LC.qs('[data-lc-asset-field="board"]', root),
      assetLoading: LC.qs('[data-lc-loading="proj-assets"]', root),
      assetEmpty: LC.qs('[data-lc-empty="proj-assets"]', root),
      assetBody: LC.qs('[data-lc-rows="proj-assets"]', root),
      /* 拣货单 */
      pickSummary: LC.qs('[data-lc-pick="summary"]', root),
      pickLoading: LC.qs('[data-lc-loading="pick-list"]', root),
      pickEmpty: LC.qs('[data-lc-empty="pick-list"]', root),
      pickBody: LC.qs('[data-lc-rows="pick-list"]', root),
      pickMore: LC.qs('[data-lc-action="pick-more"]', root),
      pickPanel: LC.qs('[data-lc-panel="pick-detail"]', root),
      pickTitle: LC.qs('[data-lc-pick="detail-title"]', root),
      pickSummaryDetail: LC.qs('[data-lc-summary="pick-detail"]', root),
      pickLinesLoading: LC.qs('[data-lc-loading="pick-lines"]', root),
      pickLinesEmpty: LC.qs('[data-lc-empty="pick-lines"]', root),
      pickLinesBody: LC.qs('[data-lc-rows="pick-lines"]', root),
      pickCancel: LC.qs('[data-lc-action="pick-cancel"]', root)
    };

    var state = {
      items: [],
      cursor: null,
      loading: false,
      selected: null,
      creating: false,
      assets: [],
      assetsLoading: false,
      assetBoardId: '',
      pickOrders: [],
      pickCursor: null,
      pickLoading: false,
      pickSelected: null,
      pickBusy: false
    };

    var ASSET_KIND_LABELS = {
      project_archive: '整工程备份',
      bom_csv: 'BOM CSV',
      pnp_csv: '位号坐标 CSV',
      pcb_pdf: 'PCB 图纸',
      ibom_html: '交互式 BOM',
      thumbnail: '缩略图',
      other: '其他'
    };

    var PICK_STATE_LABELS = {
      reserved: '已预占',
      picking: '拣货中',
      partial: '部分完成',
      picked: '已完成',
      expired: '已过期',
      cancelled: '已取消'
    };

    function assetKindLabel(kind) {
      return ASSET_KIND_LABELS[kind] || kind || '—';
    }

    function pickStateLabel(value) {
      return PICK_STATE_LABELS[value] || value || '—';
    }

    function bytesText(value) {
      var size = toNumber(value, 0);
      if (size <= 0) return '—';
      if (size < 1024) return size + ' B';
      if (size < 1024 * 1024) return (size / 1024).toFixed(1) + ' KB';
      return (size / 1024 / 1024).toFixed(1) + ' MB';
    }

    /* -------------------------------------------------------------- 列表 */
    function setListLoading(active) {
      state.loading = active;
      LC.show(els.listLoading, active);
    }

    function renderList() {
      if (!els.listBody) return;
      LC.clear(els.listBody);
      state.items.forEach(function (row) {
        els.listBody.appendChild(renderProjectRow(row));
      });
      var empty = state.items.length === 0;
      if (els.listEmpty) {
        LC.show(els.listEmpty, empty && !state.loading);
        if (empty) LC.setText(els.listEmpty, '还没有项目。');
      }
    }

    function renderProjectRow(row) {
      var id = projectIdOf(row);
      var tr = LC.el('tr', {
        'data-project-id': id === null ? '' : String(id),
        'data-active': row.active === false ? '0' : '1'
      });

      var nameBox = LC.el('div');
      nameBox.appendChild(LC.el('span', { text: showText(row.name) }));
      if (row.description) {
        nameBox.appendChild(LC.el('div', {
          'class': 'lc-proj-sub',
          text: String(row.description)
        }));
      }
      tr.appendChild(cell('项目', nameBox));
      tr.appendChild(cell('负责人', row.owner_name || ''));
      tr.appendChild(cell('计划套数', qtyText(row.planned_sets)));
      tr.appendChild(cell('子板数', qtyText(row.board_count)));
      tr.appendChild(cell('BOM 版本数', qtyText(row.bom_count)));
      tr.appendChild(cell('用料单', qtyText(row.requisition_count)));

      var stateCell = LC.el('td', { 'data-label': '状态' });
      stateCell.appendChild(badge(row.active === false ? '停用' : '启用',
        row.active === false ? '' : 'ok'));
      tr.appendChild(stateCell);

      var actions = LC.el('td', { 'data-label': '操作' });
      actions.appendChild(LC.el('button', {
        'class': 'lc-btn lc-btn-outline',
        'type': 'button',
        'data-lc-action': 'proj-open',
        'data-project-id': id === null ? '' : String(id),
        'text': '查看'
      }));
      tr.appendChild(actions);
      return tr;
    }

    function loadList(reset) {
      if (state.loading) return Promise.resolve();
      setListLoading(true);
      LC.show(els.more, false);
      var params = { limit: 24 };
      var query = els.query ? els.query.value.trim() : '';
      if (query) params.query = query;
      if (!reset && state.cursor) params.cursor = state.cursor;

      return LC.rpc('projectsList', params).then(function (data) {
        setListLoading(false);
        var page = normalizeList(data);
        if (reset) state.items = [];
        state.items = state.items.concat(page.items);
        state.cursor = page.cursor;
        renderList();
        LC.show(els.more, !!state.cursor);
        if (reset && !page.items.length) {
          LC.status.show({ kind: 'empty', message: '还没有项目。' });
        }
      }).catch(function (error) {
        setListLoading(false);
        LC.status.show({
          kind: 'error',
          code: error && error.code,
          message: describeError(error),
          detail: fieldDetail(error),
          retry: function () { loadList(reset); }
        });
      });
    }

    /* -------------------------------------------------------------- 详情 */
    function resetDetailBody() {
      if (els.summary) LC.clear(els.summary);
      if (els.boards) LC.clear(els.boards);
      if (els.occBody) LC.clear(els.occBody);
      if (els.shortBody) LC.clear(els.shortBody);
      if (els.reqSummary) LC.setText(els.reqSummary, '—');
      if (els.boardCount) LC.setText(els.boardCount, '—');
      if (els.occTotal) LC.setText(els.occTotal, '合计 —');
      if (els.shortTotal) LC.setText(els.shortTotal, '合计缺口 —');
      if (els.shortBoms) LC.setText(els.shortBoms, 'BOM 版本：—');
      if (els.missingBom) {
        LC.setText(els.missingBom, '');
        LC.show(els.missingBom, false);
      }
      if (els.assetCount) LC.setText(els.assetCount, '—');
      if (els.assetBody) LC.clear(els.assetBody);
      if (els.assetEmpty) LC.show(els.assetEmpty, false);
    }

    function openProject(id, options) {
      if (id === null || id === undefined) return;
      state.selected = id;
      LC.show(els.panel, true);
      if (!options || !options.keepFocus) {
        if (els.panel && els.panel.focus) els.panel.focus();
      }
      loadDetail(id);
    }

    function closeProject() {
      state.selected = null;
      LC.show(els.panel, false);
    }

    function loadDetail(id) {
      resetDetailBody();
      LC.show(els.detailLoading, true);
      LC.show(els.boardsEmpty, false);
      LC.show(els.occEmpty, false);
      LC.show(els.shortEmpty, false);
      LC.show(els.occLoading, true);
      LC.show(els.shortLoading, true);

      var detailReq = wrap(LC.rpc('projectsDetail', { project_id: id }));
      var boardsReq = wrap(LC.rpc('projectsBoards', { project_id: id }));
      var occReq = wrap(LC.rpc('projectsOccupancy', { project_id: id }));
      var shortReq = wrap(LC.rpc('projectsShortage', { project_id: id }));

      return Promise.all([detailReq, boardsReq, occReq, shortReq])
        .then(function (results) {
          if (state.selected !== id) return;
          LC.show(els.detailLoading, false);
          renderDetail(results[0]);
          renderBoards(results[1]);
          renderOccupancy(results[2]);
          renderShortage(results[3]);
          fillAssetBoards(results[1]);
          loadAssets(id);
        });
    }

    /* ---------------------------------------------------------- 工程资料 */
    function fillAssetBoards(result) {
      if (!els.assetBoard) return;
      var boards = result && result.ok ? ((result.data && result.data.boards) || []) : [];
      LC.clear(els.assetBoard);
      els.assetBoard.appendChild(LC.el('option', { value: '', text: '全部子板' }));
      boards.forEach(function (board) {
        els.assetBoard.appendChild(LC.el('option', {
          value: board.board_id === undefined || board.board_id === null
            ? '' : String(board.board_id),
          text: showText(board.name)
        }));
      });
      els.assetBoard.value = state.assetBoardId || '';
    }

    function loadAssets(projectId) {
      if (!els.assetBody) return;
      var id = projectId === undefined ? state.selected : projectId;
      if (id === null || id === undefined) return;
      state.assetsLoading = true;
      LC.show(els.assetLoading, true);
      LC.show(els.assetEmpty, false);
      var params = { project_id: id };
      if (state.assetBoardId) params.board_id = LC.parse.int(state.assetBoardId, null);
      return LC.rpc('projectsAssetsList', params).then(function (data) {
        state.assetsLoading = false;
        LC.show(els.assetLoading, false);
        state.assets = (data && data.assets) || [];
        renderAssets();
      }).catch(function (error) {
        state.assetsLoading = false;
        LC.show(els.assetLoading, false);
        if (els.assetEmpty) {
          LC.show(els.assetEmpty, true);
          LC.setText(els.assetEmpty, '工程资料读取失败：' + describeError(error));
        }
      });
    }

    function renderAssets() {
      if (!els.assetBody) return;
      LC.clear(els.assetBody);
      if (els.assetCount) {
        LC.setText(els.assetCount, qtyText(state.assets.length) + ' 份');
      }
      if (els.assetEmpty) {
        LC.show(els.assetEmpty, state.assets.length === 0);
        if (state.assets.length === 0) {
          LC.setText(els.assetEmpty, '该项目还没有工程资料。可在 EDA 插件「项目用料 > 同步工程资料」上传。');
        }
      }
      state.assets.forEach(function (asset) {
        var tr = LC.el('tr', { 'data-asset-id': String(asset.asset_id || '') });
        tr.appendChild(cell('类型', assetKindLabel(asset.kind)));

        var nameBox = LC.el('div');
        nameBox.appendChild(LC.el('span', { text: showText(asset.name) }));
        if (asset.board_id) {
          nameBox.appendChild(LC.el('div', {
            'class': 'lc-proj-sub',
            text: '子板 #' + String(asset.board_id)
          }));
        }
        tr.appendChild(cell('文件名', nameBox));
        tr.appendChild(cell('大小', bytesText(asset.size)));
        tr.appendChild(cell('来源/上传人',
          (asset.source || '—') + ' · ' + showText(asset.uploaded_by_name)));
        tr.appendChild(cell('时间', LC.fmt.datetime(asset.create_date)));

        var actions = LC.el('td', { 'data-label': '操作' });
        actions.appendChild(LC.el('button', {
          'class': 'lc-btn lc-btn-outline',
          'type': 'button',
          'data-lc-action': 'asset-download',
          'data-asset-id': String(asset.asset_id || ''),
          'text': '下载'
        }));
        tr.appendChild(actions);
        els.assetBody.appendChild(tr);
      });
    }

    function base64ToBlob(base64, mime) {
      var binary = window.atob(String(base64 || ''));
      var bytes = new Uint8Array(binary.length);
      for (var i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      return new Blob([bytes], { type: mime || 'application/octet-stream' });
    }

    function downloadAsset(assetId) {
      if (!assetId) return;
      LC.rpc('projectsAssetsDetail', { asset_id: assetId, content: true })
        .then(function (data) {
          var body = data || {};
          if (!body.file_base64) {
            LC.status.show({ kind: 'error', message: '服务器没有返回文件内容。' });
            return;
          }
          var url = window.URL.createObjectURL(base64ToBlob(body.file_base64, body.mimetype));
          var link = document.createElement('a');
          link.href = url;
          link.download = body.name || ('asset-' + String(assetId));
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          window.setTimeout(function () { window.URL.revokeObjectURL(url); }, 10000);
        })
        .catch(function (error) {
          LC.status.show({
            kind: 'error',
            code: error && error.code,
            message: describeError(error),
            detail: fieldDetail(error)
          });
        });
    }

    function renderDetail(result) {
      if (!els.summary) return;
      if (!result.ok) {
        if (els.detailTitle) LC.setText(els.detailTitle, '项目详情');
        metaRow(els.summary, '状态', '读取失败：' + describeError(result.error));
        LC.status.show({
          kind: 'error',
          code: result.error && result.error.code,
          message: describeError(result.error),
          detail: fieldDetail(result.error),
          retry: function () { if (state.selected !== null) loadDetail(state.selected); }
        });
        return;
      }
      var body = result.data || {};
      var project = body.project || {};
      if (els.detailTitle) {
        LC.setText(els.detailTitle, '项目：' + showText(project.name));
      }
      LC.clear(els.summary);
      metaRow(els.summary, '名称', project.name);
      metaRow(els.summary, '负责人', project.owner_name);
      metaRow(els.summary, '计划套数', qtyText(project.planned_sets));
      var members = (project.member_ids || []).map(function (member) {
        return member.name;
      }).filter(Boolean);
      metaRow(els.summary, '成员', members.length ? members.join('、') : '—');
      metaRow(els.summary, '创建时间', LC.fmt.datetime(project.create_date));
      metaRow(els.summary, '子板数', qtyText(project.board_count));
      metaRow(els.summary, 'BOM 版本数', qtyText(project.bom_count));
      metaRow(els.summary, '用料单数', qtyText(project.requisition_count));
      var latest = body.latest_bom;
      if (latest) {
        var latestText = 'v' + showText(latest.version) +
          (latest.source ? ' · ' + latest.source : '') +
          (latest.source_ref ? ' · ' + latest.source_ref : '');
        metaRow(els.summary, '最新 BOM', latestText);
      } else {
        metaRow(els.summary, '最新 BOM', '—');
      }
      metaRow(els.summary, '说明', project.description || '—');

      var summary = body.requisitions_summary || {};
      if (els.reqSummary) {
        var parts = ['共 ' + qtyText(summary.total || 0) + ' 张'];
        var byState = summary.by_state || {};
        REQ_STATES.forEach(function (meta) {
          var count = toNumber(byState[meta.key], 0);
          if (count > 0) parts.push(meta.label + ' ' + qtyText(count));
        });
        LC.setText(els.reqSummary, parts.join(' · '));
      }
    }

    function renderBoards(result) {
      if (!els.boards) return;
      LC.clear(els.boards);
      if (!result.ok) {
        if (els.boardCount) LC.setText(els.boardCount, '—');
        if (els.boardsEmpty) {
          LC.show(els.boardsEmpty, true);
          LC.setText(els.boardsEmpty, '子板读取失败：' + describeError(result.error));
        }
        return;
      }
      var boards = (result.data && result.data.boards) || [];
      if (els.boardCount) {
        LC.setText(els.boardCount, qtyText(boards.length) + ' 块');
      }
      if (els.boardsEmpty) {
        LC.show(els.boardsEmpty, boards.length === 0);
        if (boards.length === 0) LC.setText(els.boardsEmpty, '该项目还没有子板。');
      }
      boards.forEach(function (board) {
        els.boards.appendChild(renderBoardCard(board));
      });
    }

    function renderBoardCard(board) {
      var card = LC.el('article', {
        'class': 'lc-proj-board',
        'data-board-id': board.board_id === undefined || board.board_id === null
          ? '' : String(board.board_id)
      });
      var head = LC.el('div', { 'class': 'lc-proj-board-head' });
      head.appendChild(LC.el('h4', {
        'class': 'lc-proj-board-title',
        text: showText(board.name)
      }));
      if (board.active === false) head.appendChild(badge('停用', ''));
      card.appendChild(head);

      card.appendChild(LC.el('p', {
        'class': 'lc-proj-board-code lc-mono',
        text: board.code ? String(board.code) : 'EDA 标识未填写'
      }));

      var meta = LC.el('dl', { 'class': 'lc-proj-board-meta' });
      metaRow(meta, '单机倍率', '×' + qtyText(board.multiplier));
      metaRow(meta, 'BOM 版本数', qtyText(board.bom_count));
      if (board.note) metaRow(meta, '备注', board.note);
      card.appendChild(meta);

      card.appendChild(LC.el('div', {
        'class': 'lc-proj-thumb',
        text: board.has_thumbnail ? '缩略图已上传' : '缩略图待上传'
      }));
      card.appendChild(LC.el('div', {
        'class': 'lc-proj-ibom',
        text: board.has_ibom ? 'iBOM 已就绪' : 'iBOM 待生成'
      }));
      return card;
    }

    function renderOccupancy(result) {
      if (els.occLoading) LC.show(els.occLoading, false);
      if (els.occBody) LC.clear(els.occBody);
      if (!result.ok) {
        if (els.occTotal) LC.setText(els.occTotal, '合计 —');
        if (els.occEmpty) {
          LC.show(els.occEmpty, true);
          LC.setText(els.occEmpty, '占用读取失败：' + describeError(result.error));
        }
        return;
      }
      var body = result.data || {};
      var items = body.items || [];
      if (els.occTotal) {
        LC.setText(els.occTotal, '合计 ' + qtyText(body.total_outstanding || 0));
      }
      if (els.occEmpty) {
        LC.show(els.occEmpty, items.length === 0);
        if (items.length === 0) LC.setText(els.occEmpty, '当前没有未归还领用。');
      }
      items.forEach(function (item) {
        var tr = LC.el('tr', { 'data-state': 'outstanding' });

        var nameBox = LC.el('div');
        nameBox.appendChild(LC.el('span', { text: showText(item.name || item.item_key) }));
        var sub = [item.item_key, item.catalog_code].filter(Boolean).join(' · ');
        if (sub) {
          nameBox.appendChild(LC.el('div', {
            'class': 'lc-proj-sub lc-mono', text: sub
          }));
        }
        tr.appendChild(cell('器件', nameBox));
        tr.appendChild(cell('SN', item.sn || ''));

        var qtyCell = LC.el('td', { 'data-label': '未归还数量' });
        qtyCell.appendChild(badge(qtyText(item.outstanding_quantity), 'bad'));
        tr.appendChild(qtyCell);

        var bags = (item.bags || []).map(function (bag) {
          return (bag.trace_code || ('#' + bag.bag_id)) + ' × '
            + qtyText(bag.quantity);
        });
        tr.appendChild(cell('袋码明细', bags.length ? bags.join('；') : '—'));
        els.occBody.appendChild(tr);
      });
    }

    function renderShortage(result) {
      if (els.shortLoading) LC.show(els.shortLoading, false);
      if (els.shortBody) LC.clear(els.shortBody);
      if (!result.ok) {
        if (els.shortTotal) LC.setText(els.shortTotal, '合计缺口 —');
        if (els.shortEmpty) {
          LC.show(els.shortEmpty, true);
          LC.setText(els.shortEmpty, '缺料读取失败：' + describeError(result.error));
        }
        return;
      }
      var body = result.data || {};
      var items = body.items || [];
      var boms = body.boms || [];
      var versions = [];
      boms.forEach(function (bom) {
        var text = 'v' + showText(bom.bom_version);
        if (bom.board_name) text += ' · ' + bom.board_name;
        if (bom.multiplier && toNumber(bom.multiplier, 1) !== 1) {
          text += ' ×' + qtyText(bom.multiplier);
        }
        versions.push(text);
      });
      if (!versions.length && body.bom_version !== undefined) {
        versions.push('v' + showText(body.bom_version));
      }
      var versionText = versions.length ? versions.join('；') : '—';
      if (els.shortBoms) LC.setText(els.shortBoms, 'BOM 版本：' + versionText);
      if (els.shortTotal) {
        LC.setText(els.shortTotal,
          '合计缺口 ' + qtyText(body.total_shortage || 0));
      }
      if (els.missingBom) {
        var missing = body.missing_bom_boards || [];
        LC.show(els.missingBom, missing.length > 0);
        if (missing.length) {
          LC.setText(els.missingBom, '以下子板还没有 BOM：' + missing.join('、'));
        }
      }
      if (els.shortEmpty) {
        LC.show(els.shortEmpty, items.length === 0);
        if (items.length === 0) {
          LC.setText(els.shortEmpty, toNumber(body.planned_sets, 0) === 0
            ? '计划套数为 0，暂无需求。'
            : '当前没有缺料。');
        }
      }
      items.forEach(function (item) {
        var tr = LC.el('tr', {});
        var nameBox = LC.el('div');
        nameBox.appendChild(LC.el('span', { text: showText(item.name || item.item_key) }));
        if (item.item_key) {
          nameBox.appendChild(LC.el('div', {
            'class': 'lc-proj-sub lc-mono', text: String(item.item_key)
          }));
        }
        tr.appendChild(cell('器件', nameBox));
        tr.appendChild(cell('需求', qtyText(item.required_quantity)));
        tr.appendChild(cell('已领', qtyText(item.issued_quantity)));

        var shortCell = LC.el('td', { 'data-label': '缺口' });
        var shortage = toNumber(item.shortage_quantity, 0);
        shortCell.appendChild(badge(qtyText(shortage), shortage > 0 ? 'bad' : 'ok'));
        tr.appendChild(shortCell);

        tr.appendChild(cell('BOM 版本', versionText));
        els.shortBody.appendChild(tr);
      });
    }

    /* ------------------------------------------------------------ 拣货单 */
    function loadPicks(reset) {
      if (!els.pickBody) return;
      if (state.pickLoading) return;
      state.pickLoading = true;
      LC.show(els.pickLoading, true);
      LC.show(els.pickEmpty, false);
      if (reset) state.pickCursor = null;
      var params = { limit: 20 };
      if (!reset && state.pickCursor) params.cursor = state.pickCursor;
      return LC.rpc('picksList', params).then(function (data) {
        state.pickLoading = false;
        LC.show(els.pickLoading, false);
        var body = data || {};
        var rows = body.pick_orders || [];
        if (reset) state.pickOrders = [];
        state.pickOrders = state.pickOrders.concat(rows);
        state.pickCursor = body.next_cursor || null;
        renderPicks();
      }).catch(function (error) {
        state.pickLoading = false;
        LC.show(els.pickLoading, false);
        if (els.pickEmpty) {
          LC.show(els.pickEmpty, true);
          LC.setText(els.pickEmpty, '拣货单读取失败：' + describeError(error));
        }
      });
    }

    function renderPicks() {
      if (!els.pickBody) return;
      LC.clear(els.pickBody);
      var active = 0;
      state.pickOrders.forEach(function (order) {
        if (order.state === 'reserved' || order.state === 'picking') active += 1;
      });
      if (els.pickSummary) {
        LC.setText(els.pickSummary,
          '共 ' + qtyText(state.pickOrders.length) + ' 张 · 待处理 ' + qtyText(active));
      }
      if (els.pickEmpty) {
        LC.show(els.pickEmpty, state.pickOrders.length === 0);
        if (state.pickOrders.length === 0) LC.setText(els.pickEmpty, '当前没有拣货单。');
      }
      LC.show(els.pickMore, !!state.pickCursor);

      state.pickOrders.forEach(function (order) {
        var id = order.pick_order_id;
        var tr = LC.el('tr', { 'data-pick-id': String(id || '') });
        tr.appendChild(cell('单号', order.name || ('#' + String(id))));

        var where = LC.el('div');
        where.appendChild(LC.el('span', { text: showText(order.project_name) }));
        if (order.board_name) {
          where.appendChild(LC.el('div', { 'class': 'lc-proj-sub', text: order.board_name }));
        }
        tr.appendChild(cell('项目/子板', where));

        var stateCell = LC.el('td', { 'data-label': '状态' });
        stateCell.appendChild(badge(pickStateLabel(order.state),
          order.state === 'picked' ? 'ok'
            : order.state === 'expired' || order.state === 'cancelled' ? ''
              : 'bad'));
        tr.appendChild(stateCell);

        tr.appendChild(cell('过期时间', LC.fmt.datetime(order.expires_at)));
        tr.appendChild(cell('行数', qtyText(order.line_count)));
        tr.appendChild(cell('来源', order.source_ref || order.channel || '—'));

        var actions = LC.el('td', { 'data-label': '操作' });
        actions.appendChild(LC.el('button', {
          'class': 'lc-btn lc-btn-outline',
          'type': 'button',
          'data-lc-action': 'pick-open',
          'data-pick-id': String(id || ''),
          'text': '查看'
        }));
        tr.appendChild(actions);
        els.pickBody.appendChild(tr);
      });
    }

    function openPick(id) {
      if (!id) return;
      state.pickSelected = id;
      LC.show(els.pickPanel, true);
      LC.show(els.pickLinesLoading, true);
      LC.show(els.pickLinesEmpty, false);
      LC.show(els.pickCancel, false);
      if (els.pickSummaryDetail) LC.clear(els.pickSummaryDetail);
      if (els.pickLinesBody) LC.clear(els.pickLinesBody);
      LC.rpc('picksDetail', { pick_order_id: id }).then(function (data) {
        if (state.pickSelected !== id) return;
        LC.show(els.pickLinesLoading, false);
        renderPickDetail(data || {});
      }).catch(function (error) {
        LC.show(els.pickLinesLoading, false);
        if (els.pickLinesEmpty) {
          LC.show(els.pickLinesEmpty, true);
          LC.setText(els.pickLinesEmpty, '拣货单明细读取失败：' + describeError(error));
        }
      });
    }

    function renderPickDetail(order) {
      if (els.pickTitle) {
        LC.setText(els.pickTitle, '拣货单：' + showText(order.name));
      }
      if (els.pickSummaryDetail) {
        metaRow(els.pickSummaryDetail, '项目', order.project_name);
        metaRow(els.pickSummaryDetail, '子板', order.board_name || '项目级');
        metaRow(els.pickSummaryDetail, '状态', pickStateLabel(order.state));
        metaRow(els.pickSummaryDetail, '过期时间', LC.fmt.datetime(order.expires_at));
        metaRow(els.pickSummaryDetail, '来源', order.source_ref || order.channel);
      }
      var lines = order.lines || [];
      if (els.pickLinesEmpty) {
        LC.show(els.pickLinesEmpty, lines.length === 0);
        if (lines.length === 0) LC.setText(els.pickLinesEmpty, '该拣货单没有明细行。');
      }
      lines.forEach(function (line) {
        var tr = LC.el('tr', { 'data-pick-line-id': String(line.pick_line_id || '') });
        tr.appendChild(cell('袋码', line.trace_code || ('#' + String(line.bag_id))));
        tr.appendChild(cell('库位', line.location_path || line.location_code || '—'));
        tr.appendChild(cell('数量', qtyText(line.quantity)));
        var stateCell = LC.el('td', { 'data-label': '行状态' });
        stateCell.appendChild(badge(pickStateLabel(line.state),
          line.state === 'picked' ? 'ok' : line.state === 'reserved' ? 'bad' : ''));
        tr.appendChild(stateCell);
        els.pickLinesBody.appendChild(tr);
      });
      var cancellable = order.state === 'reserved' || order.state === 'picking' || order.state === 'partial';
      LC.show(els.pickCancel, cancellable);
    }

    function cancelPick() {
      var id = state.pickSelected;
      if (!id || state.pickBusy) return;
      state.pickBusy = true;
      // 取消不是请求号幂等写：服务端按状态机拒绝重复取消。因此结果未知时
      // 只提示刷新核对，不自动重发，也不占用 LC.submit 的未决记录。
      LC.rpc('picksCancel', { pick_order_id: id }).then(function () {
        state.pickBusy = false;
        LC.status.show({
          kind: 'success',
          message: '已取消拣货单，预占已释放。',
          detail: '取消只释放软预占，不改变库存数量。'
        });
        openPick(id);
        loadPicks(true);
      }).catch(function (error) {
        state.pickBusy = false;
        LC.status.show({
          kind: 'error',
          code: error && error.code,
          message: describeError(error),
          detail: fieldDetail(error) || '若网络中断，请刷新拣货单核对状态。'
        });
        loadPicks(true);
      });
    }

    /* ---------------------------------------------------------- 新增子板 */
    function setFieldError(field, message) {
      LC.clearFormErrors(els.boardForm);
      LC.formError(els.boardForm, field, message);
    }

    function submitBoard(button) {
      if (!els.boardForm || state.creating) return;
      if (state.selected === null || state.selected === undefined) return;
      var values = LC.formValues(els.boardForm);
      var name = String(values.name || '').trim();
      if (!name) {
        setFieldError('name', '请填写子板名称。');
        return;
      }
      var multiplier = LC.parse.int(values.multiplier, null);
      if (!multiplier || multiplier < 1 || multiplier > 1000) {
        setFieldError('multiplier', '单机倍率必须是 1 到 1000 的整数。');
        return;
      }
      var projectId = state.selected;
      state.creating = true;
      LC.clearFormErrors(els.boardForm);
      return LC.submit({
        scope: 'project-board-create-' + String(projectId),
        endpoint: 'projectsBoardCreate',
        params: {
          project_id: projectId,
          name: name,
          code: String(values.code || '').trim(),
          multiplier: multiplier,
          note: String(values.note || '').trim()
        },
        button: button
      }).then(function (res) {
        state.creating = false;
        var replayed = !!(res && res.replayed);
        LC.status.show({
          kind: 'success',
          message: replayed
            ? '该新增子板请求此前已执行，本次未重复创建。'
            : '已新增子板。',
          detail: '只写入项目记录，不生成 BOM、不改变库存。'
        });
        els.boardForm.reset();
        var multiplierInput = LC.qs('[data-lc-field="multiplier"]', els.boardForm);
        if (multiplierInput) multiplierInput.value = '1';
        if (state.selected === projectId) loadDetail(projectId);
        loadList(true);
      }).catch(function (error) {
        state.creating = false;
        if (error && error.unknown) {
          LC.status.show({
            kind: 'unknown',
            message: '新增子板结果未知（网络中断或超时）。',
            detail: '请先用「刷新」核对项目详情；不要修改内容后再提交。',
            retry: function () { submitBoard(button); }
          });
          return;
        }
        LC.fieldMessages(error).forEach(function (item) {
          LC.formError(els.boardForm, item.field, item.message);
        });
        LC.status.show({
          kind: 'error',
          code: error && error.code,
          message: describeError(error),
          detail: fieldDetail(error)
        });
      });
    }

    /* -------------------------------------------------------------- 事件 */
    LC.on(root, '[data-lc-action]', 'click', function (event, element) {
      var action = element.getAttribute('data-lc-action');
      if (action === 'proj-search' || action === 'proj-reload') {
        event.preventDefault();
        state.cursor = null;
        loadList(true);
      } else if (action === 'proj-more') {
        event.preventDefault();
        if (!state.cursor) return;
        loadList(false);
      } else if (action === 'proj-open') {
        event.preventDefault();
        openProject(LC.parse.int(element.getAttribute('data-project-id'), null));
      } else if (action === 'proj-close') {
        event.preventDefault();
        closeProject();
      } else if (action === 'proj-refresh-detail') {
        event.preventDefault();
        if (state.selected !== null) openProject(state.selected, { keepFocus: true });
      } else if (action === 'asset-refresh') {
        event.preventDefault();
        loadAssets();
      } else if (action === 'asset-download') {
        event.preventDefault();
        downloadAsset(LC.parse.int(element.getAttribute('data-asset-id'), null));
      } else if (action === 'pick-reload') {
        event.preventDefault();
        loadPicks(true);
      } else if (action === 'pick-more') {
        event.preventDefault();
        loadPicks(false);
      } else if (action === 'pick-open') {
        event.preventDefault();
        openPick(LC.parse.int(element.getAttribute('data-pick-id'), null));
      } else if (action === 'pick-detail-close') {
        event.preventDefault();
        state.pickSelected = null;
        LC.show(els.pickPanel, false);
      } else if (action === 'pick-cancel') {
        event.preventDefault();
        cancelPick();
      }
    });

    if (els.assetBoard) {
      els.assetBoard.addEventListener('change', function () {
        state.assetBoardId = els.assetBoard.value || '';
        loadAssets();
      });
    }

    if (els.filter) {
      els.filter.addEventListener('submit', function (event) {
        event.preventDefault();
        state.cursor = null;
        loadList(true);
      });
    }

    if (els.boardForm) {
      els.boardForm.addEventListener('submit', function (event) {
        event.preventDefault();
        var button = els.boardForm.querySelector('button[type="submit"]') ||
          els.boardForm.querySelector('button:not([type])');
        submitBoard(button);
      });
    }

    /* -------------------------------------------------------------- 初始化 */
    loadList(true);
    loadPicks(true);
    var initial = LC.parse.int(ctx.page && ctx.page.query
      ? ctx.page.query.project_id : null, null);
    if (initial) openProject(initial);
  });
})();