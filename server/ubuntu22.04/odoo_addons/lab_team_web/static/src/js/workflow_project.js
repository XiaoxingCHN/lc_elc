/* ==========================================================================
 * 项目用料 P0 · project 域共享渲染器（loaded only when workflow_project.js exists）
 * --------------------------------------------------------------------------
 * 只在 lc_domain == 'project' 的页面加载（layout 按内容哈希输出）。
 * 加载顺序：workflow_core.js -> team.js -> workflow_project.js -> pages/*.js。
 *
 * 职责：把「我的用料单」和「管理员队列」两个页面共用的只读渲染、分页、
 * 明细展开与取消逻辑收敛到一处；页面脚本只声明端点与行容器后缀。
 *
 * 契约（PROJECT_MATERIALS_P0_CONTRACT.md）：
 *   * 读：LA.rpc(requisitionsMine|requisitionsList / requisitionsDetail)
 *   * 写：LC.submit(requisitionsCancel)，request_key 由 core 生成，页面不手写；
 *   * 行字段：qty_required / qty_issued / qty_cancelled / state；
 *   * 不调用供应商检索，不写 stock.move / stock.quant；
 *   * 全部 DOM 用 LC.el/textContent 创建，无 innerHTML、无内联事件。
 * ========================================================================== */
(function () {
  'use strict';

  if (!window.LC) return;

  var REQ_STATES = [
    { key: 'submitted', label: '待处理', tone: 'warn' },
    { key: 'processing', label: '处理中', tone: 'warn' },
    { key: 'partial', label: '部分发料', tone: 'warn' },
    { key: 'done', label: '已完成', tone: 'ok' },
    { key: 'cancelled', label: '已取消', tone: '' }
  ];

  var LINE_STATES = [
    { key: 'pending', label: '待发', tone: 'warn' },
    { key: 'partial', label: '部分发料', tone: 'warn' },
    { key: 'done', label: '已发完', tone: 'ok' },
    { key: 'short', label: '缺料', tone: 'bad' },
    { key: 'cancelled', label: '已取消', tone: '' }
  ];

  function indexByKey(list) {
    var map = {};
    list.forEach(function (item) { map[item.key] = item; });
    return map;
  }

  var REQ_INDEX = indexByKey(REQ_STATES);
  var LINE_INDEX = indexByKey(LINE_STATES);

  function stateMeta(map, key) {
    return map[key] || { key: key, label: key || '—', tone: '' };
  }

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

  function badge(meta) {
    return LC.el('span', {
      'class': 'lc-badge',
      'data-tone': meta.tone || null,
      'text': meta.label || '—'
    });
  }

  function describeError(error) {
    if (!error) return '操作失败。';
    if (error.unknown) return '结果未知（网络中断或超时）。';
    if (error.code === 'INTERNAL_ERROR') return LC.errorText(error);
    if (error.code === 'VALIDATION_ERROR' || error.code === 'PRECONDITION_FAILED' ||
        error.code === 'CONFLICT' || error.code === 'DUPLICATE_REQUEST' ||
        error.code === 'AMBIGUOUS_MATERIAL') {
      return error.message || LC.errorText(error);
    }
    return LC.errorText(error);
  }

  function fieldDetail(error) {
    if (!error || error.unknown) return '';
    var messages = LC.fieldMessages(error);
    return messages.map(function (item) {
      return item.field + '：' + item.message;
    }).join('；');
  }

  function requisitionId(row) {
    if (!row) return null;
    if (row.requisition_id !== undefined && row.requisition_id !== null) {
      return row.requisition_id;
    }
    return row.id === undefined ? null : row.id;
  }

  function rowProject(row) {
    if (row.project_name) return row.project_name;
    if (row.project && row.project.name) return row.project.name;
    return '';
  }

  function cancellable(row) {
    if (!row) return false;
    return row.state !== 'done' && row.state !== 'cancelled';
  }

  /** 明细响应带 can_cancel（含“仍有未发数量”）；旧响应按状态判断。 */
  function canCancelRequest(row) {
    if (!row) return false;
    if (row.can_cancel !== undefined) return !!row.can_cancel;
    return cancellable(row);
  }

  function shortageOf(line) {
    var required = toNumber(line && line.qty_required, 0);
    var issued = toNumber(line && line.qty_issued, 0);
    var cancelled = toNumber(line && line.qty_cancelled, 0);
    return Math.max(0, required - issued - cancelled);
  }

  /** 列表响应兼容：数组或 {requisitions|items|rows, next_cursor, state_counts}。 */
  function normalizeList(data) {
    if (Array.isArray(data)) {
      return { items: data, counts: null, cursor: null };
    }
    var body = data || {};
    var items = body.requisitions || body.items || body.rows;
    return {
      items: Array.isArray(items) ? items : [],
      counts: body.state_counts || body.counts || null,
      cursor: body.next_cursor || null
    };
  }

  /** 明细响应兼容：{requisition, lines} 或直接 requisition + line_ids。 */
  function normalizeDetail(data) {
    var body = data || {};
    var req = body.requisition || body.req || body;
    var lines = body.lines || (req && (req.lines || req.line_ids)) || [];
    return {
      requisition: req || {},
      lines: Array.isArray(lines) ? lines : [],
      bom: body.bom || null,
      can_cancel: body.can_cancel,
      can_issue: body.can_issue
    };
  }

  function createPage(options) {
    var opts = options || {};
    var suffix = opts.rowsKey || 'mine';
    var listEndpoint = opts.listEndpoint;
    var emptyText = opts.emptyText || '没有符合条件的用料单。';

    return function (ctx) {
      var root = ctx.root || document.getElementById('workflow-root');
      if (!root || !listEndpoint) return;

      var els = {
        filter: LC.qs('[data-lc-form="req-filter-' + suffix + '"]', root),
        stateFilter: LC.qs('[data-lc-form="req-filter-' + suffix + '"] [name="state"]', root),
        tbody: LC.qs('[data-lc-rows="req-' + suffix + '"]', root),
        empty: LC.qs('[data-lc-empty="req-' + suffix + '"]', root),
        loading: LC.qs('[data-lc-loading="req-' + suffix + '"]', root),
        more: LC.qs('[data-lc-action="req-more"]', root),
        note: LC.qs('[data-lc-req="breakdown-note"]', root),
        panel: LC.qs('[data-lc-panel="req-detail"]', root),
        detailTitle: LC.qs('[data-lc-req="detail-title"]', root),
        summary: LC.qs('[data-lc-summary="req-detail"]', root),
        linesBody: LC.qs('[data-lc-rows="req-lines"]', root),
        linesEmpty: LC.qs('[data-lc-empty="req-lines"]', root),
        linesLoading: LC.qs('[data-lc-loading="req-lines"]', root),
        cancelBtn: LC.qs('[data-lc-action="req-cancel"]', root)
      };

      var state = {
        items: [],
        cursor: null,
        loading: false,
        selected: null,
        detail: null,
        detailLoading: false,
        canceling: false
      };

      /* ---------------------------------------------------------- 状态统计 */
      function renderBreakdown(items, counts) {
        var values = {};
        REQ_STATES.forEach(function (meta) { values[meta.key] = 0; });
        var fromServer = counts && typeof counts === 'object';
        if (fromServer) {
          Object.keys(counts).forEach(function (key) {
            if (values[key] !== undefined) values[key] = toNumber(counts[key], 0);
          });
        } else {
          (items || []).forEach(function (row) {
            if (values[row.state] !== undefined) values[row.state] += 1;
          });
        }
        REQ_STATES.forEach(function (meta) {
          var node = LC.qs('[data-lc-count="' + meta.key + '"]', root);
          if (node) LC.setText(node, String(values[meta.key]));
        });
        if (els.note) {
          LC.setText(els.note, fromServer
            ? '状态统计由服务端按本公司队列汇总。'
            : '状态统计按当前已加载的 ' + (items || []).length + ' 张单据汇总。');
        }
      }

      /* -------------------------------------------------------------- 列表 */
      function currentStateFilter() {
        return els.stateFilter ? els.stateFilter.value : '';
      }

      function setLoading(active) {
        state.loading = active;
        LC.show(els.loading, active);
      }

      function load(reset) {
        if (state.loading) return Promise.resolve();
        setLoading(true);
        LC.show(els.more, false);
        var params = { limit: 50 };
        var filter = currentStateFilter();
        if (filter) params.state = filter;
        if (!reset && state.cursor) params.cursor = state.cursor;

        return LC.rpc(listEndpoint, params).then(function (data) {
          setLoading(false);
          var page = normalizeList(data);
          if (reset) state.items = [];
          state.items = state.items.concat(page.items);
          state.cursor = page.cursor;
          renderAll();
          renderBreakdown(state.items, page.counts);
          LC.show(els.more, !!state.cursor);
          if (reset && !page.items.length) {
            LC.status.show({ kind: 'empty', message: emptyText });
          } else if (reset) {
            LC.status.clear();
          }
        }).catch(function (error) {
          setLoading(false);
          LC.status.show({
            kind: 'error',
            code: error && error.code,
            message: describeError(error),
            detail: fieldDetail(error),
            retry: function () { load(reset); }
          });
        });
      }

      function renderAll() {
        if (!els.tbody) return;
        LC.clear(els.tbody);
        state.items.forEach(function (row) {
          els.tbody.appendChild(renderRow(row));
        });
        var isEmpty = state.items.length === 0;
        if (els.empty) {
          LC.show(els.empty, isEmpty && !state.loading);
          if (isEmpty) LC.setText(els.empty, emptyText);
        }
        syncExpanded();
      }

      function cell(label, content) {
        var td = LC.el('td', { 'data-label': label });
        if (content === null || content === undefined) {
          td.textContent = '—';
        } else if (typeof content === 'string') {
          td.textContent = content;
        } else {
          td.appendChild(content);
        }
        return td;
      }

      /** 发料进度：服务端 progress 汇总（已发 / 需求），未发给缺料徽标。 */
      function progressCell(row) {
        var td = LC.el('td', { 'data-label': '发料进度' });
        var progress = row.progress || null;
        if (!progress || progress.total_required === undefined) {
          td.textContent = '—';
          return td;
        }
        var required = toNumber(progress.total_required, 0);
        var issued = toNumber(progress.total_issued, 0);
        var outstanding = progress.total_outstanding !== undefined
          ? toNumber(progress.total_outstanding, 0)
          : Math.max(0, required - issued - toNumber(progress.total_cancelled, 0));
        td.appendChild(LC.el('span', {
          'class': 'lc-mono',
          text: qtyText(issued) + ' / ' + qtyText(required)
        }));
        td.appendChild(badge({
          label: outstanding > 0 ? ('未发 ' + qtyText(outstanding)) : '已齐',
          tone: outstanding > 0 ? 'bad' : 'ok'
        }));
        return td;
      }

      function renderRow(row) {
        var id = requisitionId(row);
        var meta = stateMeta(REQ_INDEX, row.state);
        var tr = LC.el('tr', {
          'data-requisition-id': id === null ? '' : String(id),
          'data-state': row.state || ''
        });

        tr.appendChild(LC.el('td', {
          'data-label': '单号', 'class': 'lc-mono',
          text: showText(row.name || row.number || (id === null ? '' : ('#' + id)))
        }));
        tr.appendChild(cell('项目', rowProject(row)));
        tr.appendChild(cell('套数', qtyText(row.sets)));

        var stateCell = LC.el('td', { 'data-label': '状态' });
        stateCell.appendChild(badge(meta));
        tr.appendChild(stateCell);

        tr.appendChild(progressCell(row));

        tr.appendChild(cell('提交人', row.submitted_by_name || row.submitted_by || ''));
        tr.appendChild(cell('领用人', row.borrower_name || row.borrower || ''));
        tr.appendChild(cell('提交时间',
          LC.fmt.datetime(row.submitted_at || row.create_date || row.date)));

        var actions = LC.el('td', { 'data-label': '操作' });
        var box = LC.el('div', { 'class': 'lc-req-row-actions' });
        var detail = LC.el('button', {
          'class': 'lc-btn lc-btn-ghost',
          'type': 'button',
          'data-lc-action': 'req-detail',
          'data-requisition-id': id === null ? '' : String(id),
          'aria-expanded': 'false',
          'aria-controls': 'lc-req-detail-panel-' + suffix,
          'text': '明细'
        });
        box.appendChild(detail);
        if (cancellable(row)) {
          box.appendChild(LC.el('button', {
            'class': 'lc-btn lc-btn-ghost',
            'type': 'button',
            'data-lc-action': 'req-cancel-row',
            'data-requisition-id': id === null ? '' : String(id),
            'text': '取消未发'
          }));
        }
        actions.appendChild(box);
        tr.appendChild(actions);
        return tr;
      }

      /* -------------------------------------------------------------- 明细 */
      function syncExpanded() {
        LC.qsa('[data-lc-action="req-detail"]', root).forEach(function (button) {
          var match = button.getAttribute('data-requisition-id') === String(state.selected);
          button.setAttribute('aria-expanded', match && state.selected !== null ? 'true' : 'false');
        });
      }

      function closeDetail() {
        state.selected = null;
        state.detail = null;
        syncExpanded();
        LC.show(els.panel, false);
        if (els.cancelBtn) els.cancelBtn.hidden = true;
      }

      function openDetail(id) {
        if (id === null) return;
        if (state.selected === id) {
          closeDetail();
          return;
        }
        state.selected = id;
        state.detail = null;
        syncExpanded();
        LC.show(els.panel, true);
        if (els.detailTitle) LC.setText(els.detailTitle, '用料单明细');
        if (els.summary) LC.clear(els.summary);
        if (els.linesBody) LC.clear(els.linesBody);
        if (els.linesEmpty) LC.show(els.linesEmpty, false);
        if (els.linesLoading) LC.show(els.linesLoading, true);
        if (els.cancelBtn) els.cancelBtn.hidden = true;
        if (els.panel && els.panel.focus) els.panel.focus();

        state.detailLoading = true;
        LC.rpc('requisitionsDetail', { requisition_id: id }).then(function (data) {
          if (state.selected !== id) return;
          state.detailLoading = false;
          if (els.linesLoading) LC.show(els.linesLoading, false);
          var detail = normalizeDetail(data);
          state.detail = detail;
          renderDetail(detail);
        }).catch(function (error) {
          if (state.selected !== id) return;
          state.detailLoading = false;
          if (els.linesLoading) LC.show(els.linesLoading, false);
          if (els.linesEmpty) {
            LC.show(els.linesEmpty, true);
            LC.setText(els.linesEmpty, '明细读取失败：' + describeError(error));
          }
          LC.status.show({
            kind: 'error',
            code: error && error.code,
            message: describeError(error),
            detail: fieldDetail(error),
            retry: function () { state.selected = null; openDetail(id); }
          });
        });
      }

      function summaryRow(label, value) {
        if (!els.summary) return;
        els.summary.appendChild(LC.el('dt', { text: label }));
        els.summary.appendChild(LC.el('dd', { text: showText(value) }));
      }

      function renderDetail(detail) {
        var req = detail.requisition || {};
        var meta = stateMeta(REQ_INDEX, req.state);
        if (els.detailTitle) {
          LC.setText(els.detailTitle, '用料单 ' + showText(req.name || req.number));
        }
        if (els.summary) {
          LC.clear(els.summary);
          summaryRow('项目', rowProject(req));
          summaryRow('套数', qtyText(req.sets));
          summaryRow('状态', meta.label);
          summaryRow('提交人', req.submitted_by_name || req.submitted_by || '');
          summaryRow('领用人', req.borrower_name || req.borrower || '');
          summaryRow('提交时间', LC.fmt.datetime(req.submitted_at || req.create_date || req.date));
          if (detail.bom && detail.bom.version !== undefined && detail.bom.version !== null) {
            summaryRow('BOM 版本', detail.bom.version);
            summaryRow('BOM 来源', [detail.bom.source, detail.bom.source_ref].filter(Boolean).join(' · '));
          }
          summaryRow('备注', req.note || '');
        }

        if (els.linesBody) {
          LC.clear(els.linesBody);
          detail.lines.forEach(function (line) {
            els.linesBody.appendChild(renderLine(line));
          });
        }
        var empty = detail.lines.length === 0;
        if (els.linesEmpty) {
          LC.show(els.linesEmpty, empty);
          if (empty) LC.setText(els.linesEmpty, '该单据没有明细行。');
        }

        if (els.cancelBtn) {
          // Server decides identity + outstanding quantity + role; state alone
          // would show a button that always returns FORBIDDEN for read-only users.
          els.cancelBtn.hidden = !(detail.can_cancel !== undefined
            ? !!detail.can_cancel : canCancelRequest(req));
          els.cancelBtn.disabled = !!state.canceling;
        }
      }

      function renderLine(line) {
        var meta = stateMeta(LINE_INDEX, line.state);
        var tr = LC.el('tr', { 'data-state': line.state || '' });
        var name = LC.el('div');
        name.appendChild(LC.el('span', {
          text: showText(line.mpn || line.name || line.item_key)
        }));
        if (line.item_key) {
          name.appendChild(LC.el('div', { 'class': 'lc-req-sub lc-mono', text: String(line.item_key) }));
        }
        tr.appendChild(cell('器件', name));
        if (line.sn || line.product_template_name) {
          tr.appendChild(cell('选定档案',
            [line.sn, line.product_template_name].filter(Boolean).join(' · ')));
        } else {
          tr.appendChild(cell('选定档案', '未确认'));
        }
        if (line.substitute_note) tr.appendChild(cell('替代说明', line.substitute_note));
        if (line.source_row) tr.appendChild(cell('来源行', line.source_row));
        tr.appendChild(cell('立创编号', line.catalog_code || ''));
        tr.appendChild(cell('封装', line.package || ''));
        tr.appendChild(cell('需求', qtyText(line.qty_required)));

        var issuedCell = LC.el('td', { 'data-label': '已发' });
        issuedCell.appendChild(badge({
          label: qtyText(line.qty_issued),
          tone: toNumber(line.qty_issued, 0) > 0 ? 'ok' : ''
        }));
        tr.appendChild(issuedCell);

        var shortage = line.qty_outstanding !== undefined
          ? toNumber(line.qty_outstanding, 0) : shortageOf(line);
        var shortCell = LC.el('td', { 'data-label': '未发（缺料）' });
        shortCell.appendChild(badge({
          label: qtyText(shortage),
          tone: shortage > 0 ? 'bad' : 'ok'
        }));
        tr.appendChild(shortCell);

        tr.appendChild(cell('已取消', qtyText(line.qty_cancelled)));

        var stateCell = LC.el('td', { 'data-label': '状态' });
        stateCell.appendChild(badge(meta));
        tr.appendChild(stateCell);

        var actionCell = LC.el('td', { 'data-label': '操作' });
        if (state.detail && state.detail.can_issue && shortage > 0) {
          actionCell.appendChild(LC.el('button', {
            'class': 'lc-btn lc-btn-outline',
            'type': 'button',
            'data-lc-action': 'req-issue-line',
            'data-requisition-line-id': String(line.requisition_line_id || line.id || ''),
            'text': '发袋'
          }));
        }
        tr.appendChild(actionCell);
        return tr;
      }

      /* -------------------------------------------------------------- 发料 */
      function lineRemaining(line) {
        return Math.max(0, toNumber(line.qty_required, 0)
          - toNumber(line.qty_issued, 0) - toNumber(line.qty_cancelled, 0));
      }

      function openIssueDialog(detail, line) {
        var req = detail.requisition || {};
        var reqId = requisitionId(req);
        var lineId = line.requisition_line_id || line.id;
        var remaining = lineRemaining(line);
        if (!reqId || !lineId || remaining <= 0) return;

        var dialog = LC.el('dialog', { 'class': 'lc-req-dialog' });
        var form = LC.el('form', { 'class': 'lc-req-dialog-form', 'method': 'dialog' });
        form.appendChild(LC.el('h2', { 'class': 'lc-section-title', 'text': '按用料单发袋' }));
        form.appendChild(LC.el('p', { 'class': 'lc-hint', 'text':
          (line.mpn || line.name || line.item_key) + ' · 未发 ' + qtyText(remaining) }));
        var field = LC.el('label', { 'class': 'lc-field' });
        field.appendChild(LC.el('span', { 'class': 'lc-field-label', 'text': '实物袋' }));
        var select = LC.el('select', { 'class': 'lc-input' });
        select.appendChild(LC.el('option', { 'value': '', 'text': '正在读取可用袋…' }));
        field.appendChild(select);
        var qtyField = LC.el('label', { 'class': 'lc-field' });
        qtyField.appendChild(LC.el('span', { 'class': 'lc-field-label', 'text': '本次发料数量' }));
        var qty = LC.el('input', { 'class': 'lc-input', 'type': 'number',
          'min': '0.001', 'step': 'any', 'max': String(remaining), 'value': String(remaining) });
        qtyField.appendChild(qty);
        var whole = LC.el('button', {
          'class': 'lc-btn lc-btn-outline', 'type': 'button',
          'data-lc-action': 'req-issue-whole', 'text': '整袋'
        });
        qtyField.appendChild(whole);
        var wholeHint = LC.el('p', { 'class': 'lc-hint' });
        var status = LC.el('p', { 'class': 'lc-form-error', 'role': 'alert', 'hidden': 'hidden' });
        var actions = LC.el('div', { 'class': 'lc-actions' });
        var confirm = LC.el('button', { 'class': 'lc-btn lc-btn-primary', 'type': 'submit', 'text': '确认发料' });
        var cancel = LC.el('button', { 'class': 'lc-btn lc-btn-ghost', 'type': 'button', 'text': '取消' });
        actions.appendChild(confirm); actions.appendChild(cancel);
        form.appendChild(field); form.appendChild(qtyField); form.appendChild(wholeHint);
        form.appendChild(status); form.appendChild(actions);
        dialog.appendChild(form);
        document.body.appendChild(dialog);

        function setStatus(message, kind) {
          status.textContent = message || '';
          status.setAttribute('data-kind', kind || 'error');
          if (message) status.removeAttribute('hidden'); else status.setAttribute('hidden', '');
        }
        function close() {
          if (dialog.open) dialog.close();
          dialog.remove();
        }
        cancel.addEventListener('click', close);
        dialog.addEventListener('cancel', function (event) { event.preventDefault(); close(); });
        dialog.addEventListener('close', function () { dialog.remove(); });

        var bags = [];
        var frozen = false;
        var wholeMode = false;

        function chosenBag() {
          return bags.filter(function (bag) { return String(bag.id) === select.value; })[0];
        }

        function updateWholeHint() {
          var chosen = chosenBag();
          if (!chosen) { wholeHint.textContent = ''; return; }
          var available = toNumber(chosen.available_quantity, 0);
          wholeHint.textContent = available - remaining > 1e-9
            ? '整袋可用 ' + qtyText(available) + '，超过本行未发 ' + qtyText(remaining)
              + '；按整袋交付时多出的 ' + qtyText(available - remaining)
              + ' 会记入已发（可走原单归还）。'
            : '整袋可用 ' + qtyText(available) + '，不超过本行未发。';
        }

        select.addEventListener('change', function () {
          if (frozen) return;
          var chosen = chosenBag();
          if (chosen) {
            var available = toNumber(chosen.available_quantity, remaining);
            qty.setAttribute('max', String(available));
            qty.value = String(Math.min(remaining, available));
            wholeMode = false;
            updateWholeHint();
          }
        });
        whole.addEventListener('click', function () {
          if (frozen) return;
          var chosen = chosenBag();
          if (!chosen) { setStatus('请选择实物袋。'); return; }
          var available = toNumber(chosen.available_quantity, 0);
          qty.setAttribute('max', String(available));
          qty.value = String(available);
          wholeMode = true;
          updateWholeHint();
        });
        qty.addEventListener('input', function () {
          if (!frozen) wholeMode = false;
        });
        LC.rpc('bags', { item_key: line.item_key, has_stock: true, limit: 100 })
          .then(function (data) {
            bags = (data && (data.bags || data.items)) || [];
            bags = bags.filter(function (bag) { return toNumber(bag.available_quantity, 0) > 0; });
            select.textContent = '';
            if (!bags.length) {
              select.appendChild(LC.el('option', { 'value': '', 'text': '没有可领的实物袋' }));
              confirm.disabled = true;
              return;
            }
            bags.forEach(function (bag) {
              select.appendChild(LC.el('option', {
                'value': String(bag.id),
                'text': [bag.trace_code, bag.location_code, '可用 ' + qtyText(bag.available_quantity)]
                  .filter(Boolean).join(' · ')
              }));
            });
            select.selectedIndex = 0;
            if (bags[0]) {
              var firstAvailable = toNumber(bags[0].available_quantity, remaining);
              qty.setAttribute('max', String(firstAvailable));
              qty.value = String(Math.min(remaining, firstAvailable));
              wholeMode = false;
              updateWholeHint();
            }
          }).catch(function (error) {
            select.textContent = '';
            select.appendChild(LC.el('option', { 'value': '', 'text': '读取实物袋失败' }));
            setStatus('读取实物袋失败：' + describeError(error));
          });

        form.addEventListener('submit', function (event) {
          event.preventDefault();
          var bagId = LC.parse.int(select.value, null);
          var amount = Number(qty.value);
          if (!bagId) { setStatus('请选择实物袋。'); return; }
          var chosen = chosenBag();
          var chosenAvailable = chosen ? toNumber(chosen.available_quantity, 0) : 0;
          if (!isFinite(amount) || amount <= 0) {
            setStatus('本次数量必须大于 0。'); return;
          }
          if (amount - remaining > 1e-9 &&
              Math.abs(amount - chosenAvailable) > 1e-9) {
            setStatus('超过未发数量时只能按整袋交付：该袋可用 '
              + qtyText(chosenAvailable) + '，本次填了 ' + qtyText(amount) + '。');
            return;
          }
          if (amount - chosenAvailable > 1e-9) {
            setStatus('本次数量超过该袋实时可用 ' + qtyText(chosenAvailable) + '。');
            return;
          }
          setStatus('');
          confirm.disabled = true;
          LC.submit({
            scope: 'requisitions-issue-' + String(reqId) + '-' + String(lineId),
            endpoint: 'requisitionsIssue',
            params: { requisition_id: reqId,
              lines: [wholeMode
                ? { requisition_line_id: lineId, bag_id: bagId, whole_bag: true }
                : { requisition_line_id: lineId, bag_id: bagId, quantity: amount }] },
            button: confirm
          }).then(function (res) {
            close();
            var replayed = !!(res && res.replayed) ||
              !!(res && res.data && res.data.replayed);
            LC.status.show({
              kind: 'success',
              message: replayed ? '该发料请求此前已执行，本次未重复扣减。' : '已按实物袋发料。',
              detail: '实际库存移动已记录；页面按服务端最新进度刷新。'
            });
            var selected = state.selected;
            state.selected = null;
            return load(true).then(function () {
              if (selected !== null) openDetail(selected);
            });
          }).catch(function (error) {
            confirm.disabled = false;
            if (error && error.unknown) {
              frozen = true;
              select.disabled = true;
              qty.disabled = true;
              setStatus('结果未知（网络中断或超时）。本页保留本次请求，重新提交会使用同一请求号，不会重复领用。', 'unknown');
              return;
            }
            setStatus(describeError(error) + (fieldDetail(error) ? '（' + fieldDetail(error) + '）' : ''));
          });
        });

        dialog.showModal();
      }

      /* -------------------------------------------------------------- 取消 */
      function findRow(id) {
        for (var i = 0; i < state.items.length; i += 1) {
          if (requisitionId(state.items[i]) === id) return state.items[i];
        }
        return null;
      }

      function submitCancel(id, button) {
        if (id === null) return;
        state.canceling = true;
        if (els.cancelBtn) els.cancelBtn.disabled = true;
        LC.submit({
          scope: 'requisitions-cancel-' + String(id),
          endpoint: 'requisitionsCancel',
          params: { requisition_id: id },
          button: button || els.cancelBtn
        }).then(function (res) {
          state.canceling = false;
          if (els.cancelBtn) els.cancelBtn.disabled = false;
          var replayed = !!(res && res.replayed);
          LC.status.show({
            kind: 'success',
            message: replayed
              ? '该取消请求此前已处理过，本次未重复执行。'
              : '已取消该单据尚未发出的数量。',
            detail: '已发记录和原领用行保持不变；列表将按服务端最新状态刷新。'
          });
          state.cursor = null;
          var selected = state.selected;
          // 先清空选中再按最新状态重新展开：openDetail 对“当前已选中”的
          // 同一 id 是收起语义，不复位会误关面板。
          state.selected = null;
          return load(true).then(function () {
            if (selected !== null) openDetail(selected);
          });
        }).catch(function (error) {
          state.canceling = false;
          if (els.cancelBtn) els.cancelBtn.disabled = false;
          if (error && error.unknown) {
            LC.status.show({
              kind: 'unknown',
              message: '取消结果未知（网络中断或超时）：单据状态可能已变化。',
              detail: '本页不会自动重发。请刷新队列核对；或点重试，用同一取消请求重发。',
              retry: function () { submitCancel(id, button); }
            });
            return;
          }
          LC.status.show({
            kind: 'error',
            code: error && error.code,
            message: describeError(error),
            detail: fieldDetail(error)
          });
        });
      }

      function cancelById(id, button) {
        if (!id && id !== 0) return;
        var row = findRow(id) || (state.detail && state.detail.requisition) || null;
        // 列表行只有 state；详情带 can_cancel（含剩余数量判断）。
        if (row && !canCancelRequest(row)) {
          LC.status.show({
            kind: 'denied',
            message: '该单据已完成或已取消，没有可取消的未发数量。'
          });
          return;
        }
        if (!LC.confirmAction('取消该用料单尚未发出的数量？\n已发记录和原领用行不会改变。')) return;
        submitCancel(id, button);
      }

      /* -------------------------------------------------------------- 事件 */
      LC.on(root, '[data-lc-action]', 'click', function (event, element) {
        var action = element.getAttribute('data-lc-action');
        if (action === 'req-search' || action === 'req-reload') {
          event.preventDefault();
          state.cursor = null;
          closeDetail();
          load(true);
        } else if (action === 'req-more') {
          event.preventDefault();
          if (!state.cursor) return;
          load(false);
        } else if (action === 'req-detail') {
          event.preventDefault();
          openDetail(LC.parse.int(element.getAttribute('data-requisition-id'),
            null));
        } else if (action === 'req-detail-close') {
          event.preventDefault();
          closeDetail();
        } else if (action === 'req-issue-line') {
          event.preventDefault();
          var issueLineId = LC.parse.int(element.getAttribute('data-requisition-line-id'), null);
          var issueLine = (state.detail.lines || []).filter(function (line) {
            return String(line.requisition_line_id || line.id) === String(issueLineId);
          })[0];
          if (issueLine) openIssueDialog(state.detail, issueLine);
        } else if (action === 'req-cancel') {
          event.preventDefault();
          cancelById(state.selected, element);
        } else if (action === 'req-cancel-row') {
          event.preventDefault();
          cancelById(LC.parse.int(element.getAttribute('data-requisition-id'),
            null), element);
        }
      });

      if (els.filter) {
        els.filter.addEventListener('submit', function (event) {
          event.preventDefault();
          state.cursor = null;
          closeDetail();
          load(true);
        });
      }

      /* -------------------------------------------------------------- 初始化 */
      if (els.panel) els.panel.id = 'lc-req-detail-panel-' + suffix;
      load(true);
    };
  }

  window.LCReq = {
    createPage: createPage,
    REQ_STATES: REQ_STATES,
    LINE_STATES: LINE_STATES,
    cancellable: cancellable,
    shortageOf: shortageOf
  };
})();