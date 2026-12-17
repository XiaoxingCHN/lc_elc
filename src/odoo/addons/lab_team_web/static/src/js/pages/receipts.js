/* ==========================================================================
 * lab_team_web · P3 采购入库页（page_id = receipts）
 * --------------------------------------------------------------------------
 * 两阶段入库（frontend-contract.md §7.2）：
 *   ① 选料号 → 建待入库袋（不增库存）→ 打印追溯标签 PDF
 *   ② 扫待入库码 → 选库位 → 确认入库（这时才产生 stock.move）
 *
 * 硬约束：
 *   * 只用 window.LC（不写 fetch、不拼 JSON-RPC 外壳、不写 innerHTML）；
 *   * 一切写操作走 LC.submit：新提交=新 key；结果未知保留同 body 同 key 显式重试；
 *   * 数量一律展示服务端返回值（stock.quant 实时），本页不维护任何库存台账；
 *   * 只读角色（无 can_receipt）不渲染任何写按钮；
 *   * 错误只按 code 分支，message 直接用服务端中文。
 * ========================================================================== */
(function () {
  'use strict';

  if (!window.LC) return;

  var LABEL_FIELDS_PENDING = ['trace_code', 'name', 'mpn'];
  var LABEL_FIELDS_BAG = ['trace_code', 'name', 'mpn', 'location'];

  /* 未决提交锁（core v1.2：粒度 = (uid, company, scope, endpoint)）
   * scope 必须一对一到"一个逻辑操作"，否则用户改一个字段就能落到新桶绕锁。
   * 这里 4 个 scope 各自独立，且都只对应单一 endpoint。 */
  var LOCKS = {
    create: { scope: 'receipts/create', endpoint: 'pendingCreate', label: '建待入库袋' },
    material: { scope: 'receipts/create-material', endpoint: 'pendingCreate', label: '建档并建待入库袋' },
    'import': { scope: 'receipts/import-commit', endpoint: 'pendingImportCommit', label: '立创订单批量建袋' },
    confirm: { scope: 'receipts/confirm', endpoint: 'pendingConfirm', label: '确认入库' },
    update: { scope: 'receipts/pending-update', endpoint: 'pendingUpdate', label: '打印选择/取消' },
    enter: { scope: 'receipts/pending-enter', endpoint: 'pendingEnter', label: '确定录入系统' }
  };

  /* 未决期间必须禁用的可编辑控件：否则"改料号/数量再提交"会撞 CONFLICT，
   * 更糟的是用户不知道上一次可能已入账。 */
  var LOCK_TARGETS = {
    create: [
      '[data-lc-field="item_key"]',
      // 本地档案下拉在建袋表单之外（workflow_receipt.xml），必须单独锁定：
      // 否则未知结果期间用户改档案会误以为原请求已变。
      '[data-slot="material-select"]',
      '[data-lc-action="resolve-item"]',
      '[data-lc-action="clear-item"]',
      '[data-lc-form="pending-create"] input',
      '[data-lc-form="pending-create"] select',
      '[data-lc-form="pending-create"] button'
    ],
    material: [
      '[data-lc-form="material-create"] input',
      '[data-lc-form="material-create"] button'
    ],
    'import': [
      '[data-lc-field="order_file"]',
      '[data-lc-field="import_order_no"]',
      '[data-lc-field="import_fetch_missing"]',
      '[data-lc-field="import_note"]',
      '[data-lc-action="import-preview"]',
      '[data-lc-action="import-reset"]',
      '[data-lc-action="import-select-all"]',
      '[data-lc-action="import-select-none"]',
      '[data-lc-action="import-commit"]',
      '[data-lc-rows="import-preview"] input',
      '[data-lc-rows="import-preview"] button'
    ],
    confirm: [
      '[data-lc-form="pending-confirm"] input',
      '[data-lc-form="pending-confirm"] select',
      '[data-lc-form="pending-confirm"] button',
      '[data-lc-action="resolve-pending"]',
      '[data-lc-scan="shelve"]'
    ],
    update: [],
    enter: []
  };

  var ORDER_FILE_MAX_BYTES = 5 * 1024 * 1024;

  var state = {
    locations: [],
    selected: null,        // {raw, item_key, product_template_id, name, mpn, package, sn, candidates}
    pending: [],
    pendingTotal: 0,
    pendingQuery: '',
    pendingState: 'open',
    cursor: null,
    confirm: null,         // {record, recommendations}
    locks: { create: null, material: null, 'import': null, confirm: null, update: null, enter: null },
    highlightedPendingIds: {},
    importOrder: {
      file: null,          // { name, size, base64 }
      preview: null,       // 预演响应
      lines: [],           // 可编辑行状态
      lastCreatedIds: [],  // 最近一次批量生成的新待入库袋 id
      openDropdownLine: null
    },
    // 解析请求序号：输入/选择一变就递增，晚到的响应据此丢弃（不覆盖当前输入与选择）
    resolveSeq: 0,
    // 多档案里出现"事实完全相同"的档案时为 true：不许自动选，也不许拿 id 冒充区分依据
    ambiguousInsufficient: false,
    searchBox: null,       // 候选组件句柄：锁定出现时立即收起面板
    searchContainer: null, // 候选组件容器：抓取候选面板挂在它下面
    fetchPanel: null,      // 立创候选面板（关键词抓取返回多行时使用）
    fetchSuggestion: null, // 最近一次零结果检索的服务端建议，只对应当前输入
    fetching: false,       // 抓取进行中：不允许重复触发
    autoFetchTimer: null,  // 无感抓取的静默计时器：输入一变立刻取消
    autoFetchPending: null,// 上一笔抓取还没结束时被推迟的关键词：结束后补一次自动接续
    autoFetched: {},       // 本次页面内已自动抓过的关键词（小写）：同一输入不反复打立创
    searchDenied: false,  // 目录检索无权限时不再重复请求候选（编号/SN 扫码路径仍可用）
    pendingPick: null     // 刚从候选点选的器件事实：解析回来没有名称时用它兜底，别把已选器件说成"未命名档案"

  };

  /* ------------------------------------------------------------------ 小工具 */
  function q(attr, value) {
    return LC.qs('[' + attr + '="' + value + '"]');
  }

  function slot(name) {
    return q('data-slot', name);
  }

  function setSlot(name, text) {
    var node = slot(name);
    if (node) node.textContent = text === null || text === undefined || text === '' ? '—' : String(text);
  }

  function areaError(name, message) {
    var node = q('data-lc-error', name);
    if (!node) return;
    node.textContent = message || '';
    LC.show(node, !!message);
  }

  function areaLoading(name, on) {
    var node = q('data-lc-loading', name);
    if (node) LC.show(node, on);
  }

  function canReceipt() {
    return LC.has('can_receipt');
  }

  /* 页面自造的中文提示（不是服务端错误，直接展示文字，不套 errorText） */
  function notify(message, kind) {
    LC.status.show({ kind: kind || 'error', message: message });
  }

  /* ------------------------------------------------------------------ 未决提交锁 */
  function lockBox(name) {
    return q('data-lc-lock', name);
  }

  function payloadSummary(name, payload) {
    var data = payload || {};
    if (name === 'create') {
      return '料号 ' + (data.item_key || '—') + '、数量 ' + data.quantity +
        '、袋数 ' + data.count;
    }
    if (name === 'material') {
      var material = data.material || {};
      return '器件 ' + (material.name || '—') + '、数量 ' + data.quantity;
    }
    if (name === 'import') {
      var count = Array.isArray(data.lines) ? data.lines.length : 0;
      return (data.order_no ? ('订单 ' + data.order_no + '、') : '') + '共 ' + count + ' 行';
    }
    if (name === 'confirm') {
      return '待入库 #' + data.pending_id + ' → 库位 #' + data.location_id +
        '、数量 ' + data.quantity;
    }
    if (name === 'enter') {
      return '待入库 #' + data.pending_id + '：确定录入系统';
    }
    if (data.action) {
      return '记录 #' + data.pending_id + '：' +
        (data.action === 'cancel' ? '取消' : ('打印选择=' + (data.selected ? '选' : '不选')));
    }
    return '原提交内容已保留';
  }

  function applyLockState(name, locked) {
    (LOCK_TARGETS[name] || []).forEach(function (selector) {
      LC.qsa(selector).forEach(function (node) {
        node.disabled = locked;
      });
    });
    if (name === 'update' || name === 'enter') renderPending();
  }

  /* 读 core 的未决记录并同步 UI（不在加载时提交任何东西）。 */
  function refreshLock(name) {
    var spec = LOCKS[name];
    if (!spec) return null;
    var pending = null;
    if (typeof LC.pendingAttempt === 'function') {
      pending = LC.pendingAttempt(spec.scope, spec.endpoint);
    }
    state.locks[name] = pending || null;
    var box = lockBox(name);
    if (box) {
      LC.show(box, !!pending);
      var meta = LC.qs('[data-lc-lock-meta]', box);
      if (meta) {
        if (pending) {
          var tail = String(pending.key || '').slice(-6);
          var ageSec = Math.max(0, Math.round((pending.ageMs || 0) / 1000));
          meta.textContent = '请求号 …' + tail + ' · ' + ageSec + ' 秒前 · 原内容：' +
            payloadSummary(name, pending.payload);
        } else {
          meta.textContent = '';
        }
      }
    }
    applyLockState(name, !!pending);
    if (pending) {
      // 锁定出现：作废在途的解析响应、收起候选面板，但保留原请求卡片与内容
      state.resolveSeq += 1;
      if (state.searchBox && typeof state.searchBox.close === 'function') {
        state.searchBox.close();
      }
    }
    return pending;
  }

  function refreshAllLocks() {
    Object.keys(LOCKS).forEach(refreshLock);
  }

  function isPendingConflict(err) {
    return !!(err && err.code === 'CONFLICT' && err.fields && err.fields.submit === 'pending_unknown');
  }

  /* 提交失败后的统一收尾：未知结果 / 未决冲突都只保留锁，绝不自动重发、不换 key。 */
  function afterSubmitFailure(name, err) {
    if (!err) return false;
    var locked = !!(err.unknown || isPendingConflict(err));
    refreshLock(name);
    return locked;
  }

  function notifyLocked(name, err) {
    var spec = LOCKS[name];
    var message = isPendingConflict(err)
      ? '上一次「' + spec.label + '」结果未知：不能改内容再次提交。请用原内容重试，或核对作业流水后显式解除。'
      : '「' + spec.label + '」结果未知（网络中断或超时）：请用原内容重试，或核对后显式解除；系统不会自动重发。';
    LC.status.show({ kind: 'unknown', code: err && err.code, message: message });
  }

  function lockRetry(name, button) {
    var spec = LOCKS[name];
    var pending = state.locks[name] ||
      (typeof LC.pendingAttempt === 'function' ? LC.pendingAttempt(spec.scope, spec.endpoint) : null);
    if (!pending) {
      refreshLock(name);
      notify('没有找到未决提交记录（可能已过期）。请刷新页面后核对作业流水。');
      return;
    }
    if (!pending.payload) {
      notify('浏览器没有保存原提交内容（sessionStorage 不可用）：请到作业流水核对后再决定是否重新提交。');
      return;
    }
    LC.submit({
      scope: spec.scope,
      endpoint: spec.endpoint,
      params: pending.payload,
      button: button
    }).then(function (res) {
      refreshLock(name);
      onLockRetrySuccess(name, res);
    }).catch(function (err) {
      if (afterSubmitFailure(name, err)) notifyLocked(name, err);
      else showError(err, function () { lockRetry(name, button); });
    });
  }

  function onLockRetrySuccess(name, res) {
    var data = (res && res.data) || {};
    if (name === 'create' || name === 'material') {
      var records = data.records || [];
      LC.status.show({
        kind: 'success',
        message: '未决提交已确认：' + records.length + ' 条待入库袋（' +
          records.map(function (record) { return record.trace_code; }).join('、') +
          '）。库存未变化。' + (res.replayed ? '（服务端判定为重放，未重复建袋）' : '')
      });
      state.cursor = null;
      loadPending(true);
      return;
    }
    if (name === 'import') {
      onImportCommitSuccess(res);
      return;
    }
    if (name === 'confirm') {
      onConfirmSuccess(res);
      return;
    }
    if (name === 'update') {
      LC.status.show({ kind: 'success', message: '未决的打印选择/取消已确认生效，列表已刷新。' });
      state.cursor = null;
      loadPending(true);
    }
    if (name === 'enter') {
      var entered = data.record || {};
      LC.status.show({
        kind: 'success',
        message: '未决的「确定录入系统」已确认生效：' + (entered.trace_code || '') +
          ' 已录入（库存仍为 0），列表已刷新。'
      });
      state.cursor = null;
      loadPending(true);
    }
  }

  /* 显式解除：必须先由人核对流水，再选"没有生效/已经生效"。不允许"点一下就清"。 */
  function lockResolve(name, verification) {
    var spec = LOCKS[name];
    var question = verification === 'absent'
      ? '请先到「作业流水 / 待入库列表」核对：确认上一次「' + spec.label + '」没有生效，可以重新提交？'
      : '确认上一次「' + spec.label + '」已经生效，不要再重复提交？';
    if (!LC.confirmAction(question)) return;
    LC.resolveUnknown(spec.scope, spec.endpoint, {
      confirmed: true,
      verification: verification
    }).then(function (result) {
      refreshLock(name);
      LC.status.show({
        kind: 'success',
        message: (verification === 'absent'
          ? '已解除未决提交（确认上次未生效）。重新提交会使用新的请求号。'
          : '已解除未决提交（确认上次已生效）。请不要重复提交，已刷新列表供核对。') +
          (result && result.cleared ? '' : '（本地没有未决记录，已被清理）')
      });
      state.cursor = null;
      loadPending(true);
    }).catch(function (err) {
      showError(err, null);
    });
  }

  function findPending(id) {
    var found = null;
    state.pending.forEach(function (record) {
      if (String(record.id) === String(id)) found = record;
    });
    return found;
  }

  /* 统一的错误呈现：只按 code 分支；unknown 必须给出显式重试入口。 */
  function showError(err, retryFn) {
    if (!err) return;
    if (err.unknown) {
      LC.status.show({
        kind: 'unknown',
        code: err.code,
        message: '结果未知（网络中断或超时）。请先刷新确认，再用完全相同的请求内容重试；' +
                 '系统不会自动重复提交。',
        retry: retryFn
      });
      return;
    }
    if (err.code === 'UNAUTHORIZED') return;          // core 已给「重新登录」
    var detail = '';
    var fields = LC.fieldMessages(err);
    if (fields.length) {
      detail = fields.map(function (item) {
        return item.field + '：' + item.message;
      }).join('；');
    }
    /* 业务前置条件的可执行说明由 LC.errorText 统一透出（见 workflow_core errorText）。 */
    LC.status.show({
      kind: err.code === 'FORBIDDEN' ? 'denied' : 'error',
      code: err.code,
      message: LC.errorText(err),
      detail: detail,
      retry: retryFn
    });
  }

  function offlineNote() {
    var online = navigator.onLine;
    if (online === false) {
      LC.status.show({
        kind: 'unknown',
        message: '当前浏览器处于离线状态：所有提交都会失败或结果未知，请恢复网络后再操作。'
      });
      return true;
    }
    return false;
  }

  /* ------------------------------------------------------------------ 权限渲染 */
  function applyPermissions(root) {
    var writable = canReceipt();
    [q('data-lc-write', 'prepare'), q('data-lc-write', 'confirm')].forEach(function (node) {
      LC.show(node, writable);
    });
    LC.show(LC.qs('[data-readonly-note]'), !writable);
    if (!writable) {
      // 只读角色：清掉可能存在的写入口，避免"看得见点不动"
      LC.qsa('[data-lc-action="print-pending"]', root).forEach(function (node) {
        LC.show(node, false);
      });
    }
  }

  /* ------------------------------------------------------------------ 库位 */
  function fillLocationSelect(select, locations, recommended) {
    if (!select) return;
    LC.clear(select);
    select.appendChild(LC.el('option', { value: '', text: '请选择库位' }));
    (recommended || []).forEach(function (item) {
      select.appendChild(LC.el('option', {
        value: String(item.id),
        text: (item.path || item.name || ('库位 #' + item.id)) + '（推荐：' + item.reason + '）'
      }));
    });
    var seen = {};
    (recommended || []).forEach(function (item) { seen[String(item.id)] = true; });
    (locations || []).forEach(function (item) {
      if (seen[String(item.id)]) return;
      seen[String(item.id)] = true;
      select.appendChild(LC.el('option', {
        value: String(item.id),
        text: (item.path || item.name || ('库位 #' + item.id))
      }));
    });
  }

  function loadBootstrap() {
    LC.rpc('bootstrap').then(function (data) {
      state.locations = (data && data.locations) || [];
      fillLocationSelect(slot('location-select'), state.locations, []);
    }).catch(function (err) {
      // 库位列表失败不阻塞建袋：只影响"无推荐时的手动兜底选项"
      if (err && err.code === 'UNAUTHORIZED') showError(err, loadBootstrap);
      else areaError('confirm', '库位列表加载失败：' + LC.errorText(err));
    });
  }

  /* ------------------------------------------------------------------ 待入库袋列表 */
  var pendingSeq = 0;

  function loadPending(reset) {
    var mySeq = ++pendingSeq;
    areaLoading('pending', true);
    areaError('pending', '');
    var params = { query: state.pendingQuery, state: state.pendingState };
    if (!reset && state.cursor) params.cursor = state.cursor;
    LC.rpc('pendingList', params).then(function (data) {
      if (mySeq !== pendingSeq) return;
      areaLoading('pending', false);
      var records = (data && data.records) || [];
      if (reset || !state.cursor) state.pending = records;
      else state.pending = state.pending.concat(records);
      state.cursor = (data && data.cursor) || null;
      state.pendingTotal = data && typeof data.total === 'number'
        ? data.total : state.pending.length;
      renderPending();
    }).catch(function (err) {
      if (mySeq !== pendingSeq) return;
      areaLoading('pending', false);
      areaError('pending', '待入库袋加载失败：' + LC.errorText(err));
      showError(err, function () { loadPending(reset); });
    });
  }

  function wirePendingFilters() {
    var input = q('data-lc-field', 'pending_query');
    var select = q('data-lc-field', 'pending_state');
    var apply = LC.debounce(function () {
      state.pendingQuery = input ? String(input.value || '').trim() : '';
      state.pendingState = select ? String(select.value || 'open') : 'open';
      state.cursor = null;
      loadPending(true);
    }, 250);
    if (input) input.addEventListener('input', apply);
    if (select) select.addEventListener('change', apply);
  }

  /* 状态文案的单一来源：「状态」徽标与「扫码上架」事实区共用，避免一处中文一处英文。 */
  var STATE_INFO = {
    pending: { text: '待入库', tone: '' },
    entered: { text: '已录入', tone: '' },
    done: { text: '已入库', tone: 'ok' },
    cancelled: { text: '已取消', tone: 'bad' }
  };

  function stateInfo(record) {
    return STATE_INFO[record.state] || { text: record.state || '—', tone: '' };
  }

  function stateBadge(record) {
    var info = stateInfo(record);
    var badge = LC.el('span', { class: 'lc-badge', text: info.text });
    if (info.tone) badge.setAttribute('data-tone', info.tone);
    return badge;
  }

  /* 「待入库」与「已录入」都可取消、也都可勾选打印；已入库 / 已取消不允许。 */
  function isActionable(record) {
    return !!record && (record.state === 'pending' || record.state === 'entered');
  }

  function pendingRow(record) {
    var tr = LC.el('tr', {
      'data-id': String(record.id),
      'class': state.highlightedPendingIds[String(record.id)] ? 'lc-pending-highlight' : ''
    });
    var writable = canReceipt() && isActionable(record);

    // 命中区是外层 label（44px，见 team.css .lc-check-cell）：表格里的裸 checkbox
    // 只有 13px，碰不到触控目标；input 自带的 data-lc-action / checked / disabled 不变。
    var cellCheck = LC.el('td', { class: 'lc-cell-check' });
    if (writable) {
      var box = LC.el('input', {
        type: 'checkbox',
        'data-lc-action': 'toggle-select',
        'data-id': String(record.id),
        'aria-label': '选择打印 ' + record.trace_code
      });
      box.checked = !!record.selected;
      box.disabled = !!state.locks.update;
      cellCheck.appendChild(LC.el('label', { class: 'lc-check lc-check-cell' }, [box]));
    } else {
      cellCheck.appendChild(LC.el('span', { class: 'lc-hint', text: '—' }));
    }

    var cellTrace = LC.el('td', { class: 'lc-mono', text: record.trace_code });

    var itemLine = LC.el('div', { text: record.name || '—' });
    var metaLine = LC.el('div', {
      class: 'lc-hint',
      text: [record.mpn, record.package, record.sn].filter(Boolean).join(' · ') || '—'
    });
    var cellItem = LC.el('td', {}, [itemLine, metaLine]);

    var cellQty = LC.el('td', { text: LC.fmt.quantity(record.quantity) });
    var cellState = LC.el('td', {}, [stateBadge(record)]);

    var cellBag = LC.el('td');
    if (record.bag_id) {
      cellBag.appendChild(LC.el('a', {
        class: 'lc-card-link',
        href: LC.urls.bag + record.bag_id,
        text: '查看袋'
      }));
    } else {
      cellBag.appendChild(LC.el('span', { class: 'lc-hint', text: '—' }));
    }

    var cellOps = LC.el('td');
    var ops = LC.el('div', { class: 'lc-inline' });
    var updateLocked = !!state.locks.update;
    if (canReceipt() && record.state !== 'cancelled') {
      ops.appendChild(LC.el('button', {
        class: 'lc-btn lc-btn-ghost', type: 'button',
        'data-lc-action': 'print-one', 'data-id': String(record.id),
        text: '打印标签'
      }));
    }
    if (canReceipt() && record.state === 'pending') {
      // 确定录入系统：袋进入个人持有，库存仍为 0；只有待入库记录能录入。
      ops.appendChild(LC.el('button', {
        class: 'lc-btn lc-btn-ghost', type: 'button',
        'data-lc-action': 'enter-pending', 'data-id': String(record.id),
        disabled: !!state.locks.enter,
        text: '确定录入系统'
      }));
    }
    if (writable) {
      // 追溯码在制袋时分配、标签印的就是它：改数量只能取消后按新码重建，
      // 页面**不提供**"换码"入口（见面板内的说明）。
      ops.appendChild(LC.el('button', {
        class: 'lc-btn lc-btn-ghost', type: 'button',
        'data-lc-action': 'cancel-pending', 'data-id': String(record.id),
        disabled: updateLocked,
        text: '取消'
      }));
    }
    if (!ops.firstChild) ops.appendChild(LC.el('span', { class: 'lc-hint', text: '—' }));
    cellOps.appendChild(ops);

    tr.appendChild(cellCheck);
    tr.appendChild(cellTrace);
    tr.appendChild(cellItem);
    tr.appendChild(cellQty);
    tr.appendChild(cellState);
    tr.appendChild(cellBag);
    tr.appendChild(cellOps);
    return tr;
  }

  function renderPending() {
    var tbody = q('data-lc-rows', 'pending');
    LC.renderRows(tbody, state.pending, pendingRow);
    LC.show(q('data-lc-empty', 'pending'), state.pending.length === 0);
    LC.show(q('data-lc-action', 'pending-more'), !!state.cursor);
    var count = q('data-lc-count', 'pending');
    if (count) {
      count.textContent = '共 ' + state.pendingTotal + ' 条';
    }
  }

  /* ------------------------------------------------------------------ 料号解析 */
  /* 档案可辨识事实：只用服务端真有的字段（SN/名称/型号/封装/在库/可用）。
   * 绝不补数据库 id、也不编造字段——信息不足就明确要求补资料。 */
  function candidateFacts(item) {
    var parts = [];
    if (item.sn) parts.push('SN ' + item.sn);
    if (item.name) parts.push(String(item.name));
    if (item.mpn) parts.push('型号 ' + item.mpn);
    if (item.package) parts.push('封装 ' + item.package);
    if (item.quantity !== undefined && item.quantity !== null) {
      parts.push('在库 ' + Number(item.quantity));
    }
    if (item.available_quantity !== undefined && item.available_quantity !== null) {
      parts.push('可用 ' + Number(item.available_quantity));
    }
    return parts;
  }

  function renderMaterialSelect(candidates) {
    var select = slot('material-select');
    if (!select) return;
    var rows = candidates || [];
    var counts = {};
    rows.forEach(function (item) {
      var key = candidateFacts(item).join('|') || '空档案';
      counts[key] = (counts[key] || 0) + 1;
    });
    var insufficient = false;
    LC.clear(select);
    select.appendChild(LC.el('option', {
      value: '',
      text: rows.length > 1 ? '请选择一个本地档案（共 ' + rows.length + ' 个）' : '请选择本地档案'
    }));
    rows.forEach(function (item) {
      var facts = candidateFacts(item);
      var key = facts.join('|') || '空档案';
      var label = facts.join(' · ') || '无名称/型号/SN 的本地档案';
      item.insufficient = false;
      if (rows.length > 1 && counts[key] > 1) {
        item.insufficient = true;
        insufficient = true;
        label += '（与其他档案信息相同，无法区分）';
      }
      select.appendChild(LC.el('option', { value: String(item.product_template_id), text: label }));
    });
    state.ambiguousInsufficient = insufficient;
  }

  /* 卡片上的"已选/待选"必须以控件值为准（select.value 是提交值的唯一来源），
   * 不能靠"记得选过一次"：用户改下拉、清空下拉、候选重渲染后都要跟着变。 */
  function renderMaterialCard() {
    var card = q('data-lc-selected', 'material');
    if (!card) return;
    var picked = state.selected;
    if (!picked) {
      LC.show(card, false);
      return;
    }
    LC.show(card, true);
    setSlot('material-key', picked.item_key || '—');
    // 名称缺失只说明"这个编号暂时读不到名称"，不能把整个器件说成未命名档案
    setSlot('material-name', picked.name || '（名称待补）');
    var detailBox = q('data-slot', 'material-detail');
    var detailLink = q('data-slot', 'material-detail-link');
    if (detailBox && detailLink) {
      var detailKey = picked.item_key || '';
      if (detailKey) {
        // 与 team.js itemHref / 后端 quote_item_key 对齐：保留冒号，
        // 地址栏是 /lab/items/lcsc:C123 而不是 lcsc%3AC123。
        var encodedKey = encodeURIComponent(detailKey).replace(/%3A/gi, ':');
        detailLink.href = (LC.urls && LC.urls.item ? LC.urls.item : '/lab/items/') + encodedKey;
        LC.show(detailBox, true);
      } else {
        detailLink.removeAttribute('href');
        LC.show(detailBox, false);
      }
    }

    var rows = picked.candidates || [];
    var multi = rows.length > 1;
    // 重建下拉会清空选项，先记住用户当前值，重建后若仍合法就保留
    var previous = '';
    var select = slot('material-select');
    if (select) previous = String(select.value || '');
    renderMaterialSelect(rows);
    select = slot('material-select');
    var chosen = null;
    if (select) {
      var value = '';
      if (rows.length === 1) {
        value = String(rows[0].product_template_id);
      } else if (previous) {
        value = rows.filter(function (c) {
          return String(c.product_template_id) === previous;
        }).length ? previous : '';
      }
      select.value = value;
      rows.forEach(function (c) {
        if (value && String(c.product_template_id) === value) chosen = c;
      });
    }
    // 有候选时，控件空就等于没选到档案：这时不允许拿默认档案去提交
    if (rows.length) {
      picked.product_template_id = chosen ? chosen.product_template_id : null;
      if (chosen) picked.sn = chosen.sn || null;
    }

    var meta = [];
    if (chosen) {
      var facts = candidateFacts(chosen);
      meta.push('已选档案：' + (facts.join(' · ') || '该档案暂无 SN/型号资料'));
      if (multi) meta.push('同一编号共 ' + rows.length + ' 个本地档案');
    } else {
      if (picked.mpn) meta.push('型号 ' + picked.mpn);
      if (picked.package) meta.push('封装 ' + picked.package);
      if (picked.sn) meta.push('SN ' + picked.sn);
      if (multi) meta.push('待选档案：同一编号有 ' + rows.length + ' 个本地档案，请按 SN/在库数量明确选择');
    }
    if (state.ambiguousInsufficient) {
      meta.push('其中存在名称/型号/SN/库存完全相同的档案，无法区分：请先在器件资料补齐 SN 或型号再入库');
    }
    setSlot('material-meta', meta.filter(Boolean).join(' · '));
  }

  /* 只清"已选"、不动输入框：输入一改旧选择必须立刻失效，避免拿旧选择提交新输入。 */
  function resetSelection() {
    state.resolveSeq += 1;        // 同时作废在途解析：晚到响应不得回填
    state.selected = null;
    state.pendingPick = null;     // 输入一变，上一候选的事实不许再兜底到新输入
    areaLoading('resolve', false);
    renderMaterialCard();
  }

  function clearSelection() {
    resetSelection();
    areaError('resolve', '');
    var input = q('data-lc-field', 'item_key');
    if (input) input.value = '';
  }

  /* 解析错误文案：**必须带真实 code**（不把失败说成"没数据"，也不造空成功）。 */
  function resolveErrorText(err) {
    var code = (err && err.code) || 'INTERNAL_ERROR';
    var base = err && err.code === 'VALIDATION_ERROR' && err.message
      ? err.message
      : LC.errorText(err);
    return base + '（' + code + '）';
  }

  /* 「解析料号」的输入契约：页面承诺两种 key，两条真实接口，各走各的。
   *
   *   lcsc:C123 / lcsc:C0…  → 剥前缀成裸 C 码，仍用扫码端点 resolve_code
   *                           （保留多档案候选 / 立创原厂码 / SN 逻辑不变）
   *   lab:42                → catalogDetail（后端明确支持 lab:<id>，含"仅本地"档案），
   *                           返回值适配成页面的 picked 形状，保持指定本地档案
   *   其余（LABB:/LABL:/SN/立创原厂 JSON/裸 C 码）→ 原路径原样发给 resolve_code
   */
  function resolveItem() {
    var input = q('data-lc-field', 'item_key');
    var typed = input ? String(input.value || '').trim() : '';
    if (!typed) {
      areaError('resolve', '请先扫码或粘贴统一料号。');
      return;
    }
    areaError('resolve', '');
    areaLoading('resolve', true);

    var lcscMatch = /^lcsc\s*:\s*(.+)$/i.exec(typed);
    if (lcscMatch) {
      var code = lcscMatch[1].trim();
      requestResolve(code, typed, 'lcsc:' + code);
      return;
    }
    var labMatch = /^lab\s*:\s*(\d+)$/i.exec(typed);
    if (labMatch) {
      requestLocalDetail('lab:' + labMatch[1], typed);
      return;
    }
    requestResolve(typed, typed, '');
  }

  /* 扫码端点：raw 是发给服务端的载荷，typed 是用户输入（用于"输入已改动"校验）。
   * assumeItemKey：仅当输入本身是 lcsc:Cxxx 且本地暂无档案时，用它作为待建档的 item_key
   * （pendingCreate 会在建袋时建最小档案；建袋结果仍以服务端返回为准）。 */
  function requestResolve(raw, typed, assumeItemKey) {
    if (state.locks.create) { areaLoading('resolve', false); return; }
    var mySeq = ++state.resolveSeq;
    LC.rpc('resolve', { raw: raw }).then(function (data) {
      if (mySeq !== state.resolveSeq || state.locks.create) return;  // 已变/已锁：丢弃晚到响应
      areaLoading('resolve', false);
      var kind = (data && data.kind) || '';
      if (kind === 'bag' || kind === 'location') {
        clearSelection();
        areaError('resolve', '解析结果是' + (kind === 'bag' ? '袋追溯码' : '库位库码') +
          '，不是料号；请在「扫码」页处理，或改为扫描统一料号（lcsc:C… / lab:…）。');
        return;
      }
      var candidates = (data && data.candidates) || [];
      var material = data && data.material ? data.material : null;
      var picked = {
        raw: typed,
        item_key: (data && data.item_key) || (material && material.item_key) || '',
        product_template_id: (data && data.product_template_id) || (material && material.product_template_id) || null,
        name: (material && material.name) || '',
        mpn: (material && material.mpn) || '',
        package: (material && material.package) || '',
        sn: (material && material.sn) || '',
        ambiguous: !!(data && data.ambiguous_material) || candidates.length > 1,
        candidates: candidates
      };
      // 点选候选后解析：扫码端点只回本地档案事实，名称常为空——先用刚才候选的事实兜底，
      // 不能让用户看到"名称待补"以为自己选错了器件。
      var hintPick = state.pendingPick;
      if (hintPick && (!picked.item_key || !hintPick.key || picked.item_key === hintPick.key)) {
        picked.name = picked.name || hintPick.name || '';
        picked.mpn = picked.mpn || hintPick.mpn || '';
        picked.package = picked.package || hintPick.package || '';
        if (!picked.catalog_code) picked.catalog_code = hintPick.code || '';
      }
      state.selected = picked;
      renderMaterialCard();
      fillItemName(picked);
      if (picked.candidates.length > 1) enrichCandidates(picked);
      if (!picked.item_key && assumeItemKey) {
        // 输入是 lcsc:Cxxx，但本地还没有档案：保留该编号本身，让建袋时由服务端建最小档案。
        // 这不是"空成功"——建袋仍是真实写操作，结果以服务端返回的 records 为准。
        picked.item_key = assumeItemKey;
        state.selected = picked;
        renderMaterialCard();
        areaError('resolve', '该 C 编号在本地还没有物料档案：可以直接建袋，服务端会按该编号建立最小档案（只建档、不写库存）。');
        return;
      }
      if (!picked.item_key) {
        areaError('resolve', '服务端没有返回统一料号，请确认扫码内容（可识别 LABB:/LABL:/C 编号/SN）。');
        return;
      }
      if (picked.ambiguous) {
        areaError('resolve', '同一编号在本地有多个档案：请在「本地档案」下拉里选一个，系统不会自动选择。');
      }
      var jlc = (data && data.supplier_metadata) || {};
      if (jlc && (jlc.order_no || jlc.mpn)) {
        LC.status.show({
          kind: 'success',
          message: '已识别立创原厂袋：订单 ' + (jlc.order_no || '—') +
                   '，型号 ' + (jlc.mpn || '—') + '，数量 ' + (jlc.quantity === undefined || jlc.quantity === null ? '—' : jlc.quantity) +
                   '。建袋后请在「扫码上架」时把原厂袋二维码一并提交，才会落库供应商信息。'
        });
      }
    }).catch(function (err) {
      if (mySeq !== state.resolveSeq || state.locks.create) return;
      areaLoading('resolve', false);
      areaError('resolve', '料号解析失败：' + resolveErrorText(err));
      if (err && err.code !== 'VALIDATION_ERROR') showError(err, resolveItem);
    });
  }

  /* 名称兜底：扫编号/SN 时服务端可能只回料号不回名称，用 catalogDetail 补一次真实名称。
   * 只补服务端真有的字段；失败静默保持"名称待补"，不编造。 */
  function fillItemName(picked) {
    if (!picked || picked.name || !picked.item_key || !LC.rpc) return;
    var mySeq = state.resolveSeq;
    LC.rpc('catalogDetail', { item_key: picked.item_key }).then(function (data) {
      if (mySeq !== state.resolveSeq || state.locks.create) return;
      if (state.selected !== picked || picked.name) return;
      var item = (data && data.item) || {};
      if (!item.name) return;
      picked.name = item.name;
      if (!picked.mpn) picked.mpn = item.mpn || '';
      if (!picked.package) picked.package = item.package || '';
      renderMaterialCard();
    }).catch(function () {
      // 补名称失败不影响解析结果：保持"名称待补"并继续
    });
  }

  /* 多档案时补真实"在库/可用/SN"事实：复用 catalogDetail（不新增接口）。
   * 只合并服务端真返回的字段；拿不到就保持原样并提示信息不足，绝不编造。 */
  function enrichCandidates(picked) {
    var key = picked.item_key || '';
    if (!key || !LC.rpc) return;
    var mySeq = state.resolveSeq;
    LC.rpc('catalogDetail', { item_key: key }).then(function (data) {
      if (mySeq !== state.resolveSeq || state.locks.create) return;
      if (!state.selected || state.selected !== picked) return;
      var tpls = (data && data.lab_templates) || [];
      if (!tpls.length) return;
      var byId = {};
      tpls.forEach(function (tpl) { byId[String(tpl && tpl.id)] = tpl; });
      (picked.candidates || []).forEach(function (cand) {
        var hit = byId[String(cand.product_template_id)];
        if (!hit) return;
        if (hit.sn && !cand.sn) cand.sn = hit.sn;
        if (!cand.name && hit.name) cand.name = hit.name;
        if (hit.quantity !== undefined && hit.quantity !== null) cand.quantity = hit.quantity;
        if (hit.available_quantity !== undefined && hit.available_quantity !== null) {
          cand.available_quantity = hit.available_quantity;
        }
      });
      renderMaterialCard();
    }).catch(function () {
      // 补充事实失败不影响主流程：继续按已有事实展示（并保留"信息不足"提示）
    });
  }

  /* 本地档案编号（lab:<id>）：复用 catalogDetail，不新增 route、不做 ORM 透传。
   * 适配成页面既有的 picked 形状，candidates 用 lab_templates + lab_template_ids 合并，
   * 多个档案时仍全部列出、不自动首选（只有唯一档案才带 product_template_id）。 */
  function requestLocalDetail(itemKey, typed) {
    if (state.locks.create) { areaLoading('resolve', false); return; }
    var mySeq = ++state.resolveSeq;
    LC.rpc('catalogDetail', { item_key: itemKey }).then(function (data) {
      if (mySeq !== state.resolveSeq || state.locks.create) return;
      areaLoading('resolve', false);
      var item = (data && data.item) || {};
      var templates = (data && data.lab_templates) || [];
      var candidates = [];
      var seen = {};
      templates.forEach(function (tpl) {
        var id = LC.parse.int(tpl && tpl.id, 0);
        if (!id || seen[String(id)]) return;
        seen[String(id)] = true;
        candidates.push({
          product_template_id: id,
          sn: (tpl && tpl.sn) || null,
          name: (tpl && tpl.name) || item.name || '',
          mpn: item.mpn || null,
          package: item.package || null,
          quantity: (tpl && tpl.quantity !== undefined) ? tpl.quantity : undefined,
          available_quantity: (tpl && tpl.available_quantity !== undefined)
            ? tpl.available_quantity : undefined
        });
      });
      (item.lab_template_ids || []).forEach(function (rawId) {
        var id = LC.parse.int(rawId, 0);
        if (!id || seen[String(id)]) return;
        seen[String(id)] = true;
        candidates.push({
          product_template_id: id,
          sn: null,
          name: item.name || '',
          mpn: item.mpn || null,
          package: item.package || null
        });
      });
      if (!candidates.length) {
        // 不造空成功：detail 没给出任何档案就明确说是服务端没返回，而不是"已选好"
        areaError('resolve', '该本地档案没有返回任何可入库的物料档案（catalogDetail 返回空 lab_templates）。');
        return;
      }
      var single = candidates.length === 1 ? candidates[0] : null;
      var picked = {
        raw: typed,
        item_key: item.item_key || itemKey,
        product_template_id: single ? single.product_template_id : null,
        name: item.name || (single && single.name) || '',
        mpn: item.mpn || '',
        package: item.package || '',
        sn: (single && single.sn) || '',
        ambiguous: candidates.length > 1,
        candidates: candidates
      };
      state.selected = picked;
      renderMaterialCard();
      if (picked.ambiguous) {
        areaError('resolve', '该料号在本地有多个档案：请在「本地档案」下拉里选一个，系统不会自动选择。');
      }
    }).catch(function (err) {
      if (mySeq !== state.resolveSeq || state.locks.create) return;
      areaLoading('resolve', false);
      var hint = '';
      if (err && err.code === 'FORBIDDEN') {
        hint = '；按本地档案解析需要器件资料读取权限，请改用该物料的 C 编号或 SN 扫码';
      } else if (err && err.code === 'NOT_FOUND') {
        hint = '；该本地档案不存在或不属于当前公司';
      }
      areaError('resolve', '按本地档案解析失败：' + resolveErrorText(err) + hint);
      showError(err, resolveItem);
    });
  }

  /* ------------------------------------------------------------------ 建袋（写） */
  function wireCreateForm(root) {
    var form = LC.qs('[data-lc-form="pending-create"]', root);
    if (!form) return;
    LC.guard(form, function (values, done) {
      if (state.locks.create) {
        done();
        areaError('resolve', '上一次建袋结果未知（已锁定）：请先按原内容重试确认结果，成功后才能改档案或数量。');
        return;
      }
      var input = q('data-lc-field', 'item_key');
      var typed = input ? String(input.value || '').trim() : '';
      var picked = state.selected;
      if (!typed) {
        // 空查询绝不能沿用旧选择提交（A2）
        resetSelection();
        done();
        areaError('resolve', '料号输入为空：请重新输入名称/编号并用候选或「解析料号」选定料号，不能沿用上一次的选择。');
        return;
      }
      if (!picked || !picked.item_key) {
        done();
        notify('请先解析并选择统一料号。');
        return;
      }
      if (typed && picked.raw && typed !== picked.raw) {
        done();
        areaError('resolve', '料号输入已改动，请重新点「解析料号」后再建袋。');
        return;
      }
      /* 本地档案下拉在 <form data-lc-form="pending-create"> 之外（同一个面板里），
       * formValues() 只收集 form.elements，所以 values.product_template_id 恒为空：
       * 卡片写着"已选 13"、下拉也显示 13，提交却按"没选档案"报错。提交值必须以
       * 控件本身为准（下拉是唯一真实选中状态），formValues 只作为兜底。 */
      var selectNode = slot('material-select');
      var templateId = LC.parse.int(
        (selectNode && selectNode.value) || values.product_template_id, 0);
      var candidates = picked.candidates || [];
      if (candidates.length > 1 && !templateId) {
        done();
        areaError('resolve', '同一编号有多个本地档案：请先在「本地档案」里选定一个。');
        return;
      }
      var chosen = templateId ? candidates.filter(function (c) {
        return c.product_template_id === templateId;
      })[0] : null;
      if (templateId && candidates.length && !chosen) {
        done();
        areaError('resolve', '所选本地档案已失效（料号或档案变了），请重新选择料号后再建袋。');
        return;
      }
      if (chosen && chosen.insufficient) {
        done();
        areaError('resolve', '所选本地档案与其他档案的名称/型号/SN/库存完全相同，无法确认是哪一个：请先在器件资料补齐 SN 或型号再入库。');
        return;
      }
      var quantity = LC.parse.float(values.quantity, 0);
      if (!quantity || quantity <= 0) {
        done();
        LC.formError(form, 'quantity', '数量必须大于 0。');
        return;
      }
      var count = LC.parse.int(values.count, 1);
      if (!count || count < 1 || count > 100) {
        done();
        LC.formError(form, 'count', '袋数必须是 1~100 的整数。');
        return;
      }
      if (offlineNote()) { done(); return; }

      var params = {
        item_key: picked.item_key,
        quantity: quantity,
        count: count,
        note: String(values.note || '').trim()
      };
      if (templateId) params.product_template_id = templateId;
      var button = form.querySelector('button[type="submit"]');
      submitCreate(params, button, function () { done(); }, function (err) { done(err); });
    });
  }

  function submitCreate(params, button, onOk, onFail) {
    if (state.locks.create) {
      notifyLocked('create', { code: 'CONFLICT', fields: { submit: 'pending_unknown' } });
      onFail({ code: 'CONFLICT', fields: { submit: 'pending_unknown' } });
      return;
    }
    LC.submit({
      scope: LOCKS.create.scope,
      endpoint: LOCKS.create.endpoint,
      params: params,
      button: button
    }).then(function (res) {
      refreshLock('create');
      var records = (res.data && res.data.records) || [];
      var codes = records.map(function (record) { return record.trace_code; });
      LC.status.show({
        kind: 'success',
        message: '已建 ' + records.length + ' 条待入库袋（未增加库存）：' + codes.join('、') +
                 '。下一步：勾选并打印标签，或到「扫码上架」扫码入库。'
      });
      onOk();
      state.cursor = null;
      loadPending(true);
    }).catch(function (err) {
      if (err && err.code === 'AMBIGUOUS_MATERIAL') {
        var candidates = (err.fields && err.fields.candidates) || [];
        if (candidates.length) {
          state.selected = state.selected || {};
          state.selected.candidates = candidates;
          state.selected.ambiguous = true;
          renderMaterialCard();
          areaError('resolve', err.message || '同一编号有多个本地档案，请选择。');
        }
      }
      onFail(err);
      if (afterSubmitFailure('create', err)) {
        notifyLocked('create', err);
        return;
      }
      showError(err, function () { submitCreate(params, button, onOk, onFail); });
    });
  }

  function wireMaterialCreateForm(root) {
    var form = LC.qs('[data-lc-form="material-create"]', root);
    if (!form) return;
    LC.guard(form, function (values, done) {
      var name = String(values.material_name || '').trim();
      if (!name) {
        done();
        LC.formError(form, 'material_name', '请填写器件名称。');
        return;
      }
      var quantity = LC.parse.float(values.quantity, 0);
      if (!quantity || quantity <= 0) {
        done();
        LC.formError(form, 'quantity', '数量必须大于 0。');
        return;
      }
      if (offlineNote()) { done(); return; }
      var params = {
        material: {
          name: name,
          mpn: String(values.material_mpn || '').trim(),
          package: String(values.material_package || '').trim(),
          brand: String(values.material_brand || '').trim(),
          specification: String(values.material_specification || '').trim()
        },
        quantity: quantity,
        count: 1
      };
      var button = form.querySelector('button[type="submit"]');
      if (state.locks.material) {
        done();
        notifyLocked('material', { code: 'CONFLICT', fields: { submit: 'pending_unknown' } });
        return;
      }
      LC.submit({
        scope: LOCKS.material.scope,
        endpoint: LOCKS.material.endpoint,
        params: params,
        button: button
      }).then(function (res) {
        done();
        refreshLock('material');
        var records = (res.data && res.data.records) || [];
        LC.status.show({
          kind: 'success',
          message: '已建档并建 ' + records.length + ' 条待入库袋（未增加库存）：' +
                   records.map(function (record) { return record.trace_code; }).join('、')
        });
        state.cursor = null;
        loadPending(true);
      }).catch(function (err) {
        done(err);
        if (afterSubmitFailure('material', err)) {
          notifyLocked('material', err);
          return;
        }
        showError(err, function () {
          LC.submit({
            scope: LOCKS.material.scope,
            endpoint: LOCKS.material.endpoint,
            params: params,
            button: button
          });
        });
      });
    });
  }

  /* ------------------------------------------------------------------ 待入库袋写操作
   *
   * 只做后端真实支持的两种 action（select / cancel）。**没有**"编辑数量"：
   * 追溯码在制袋时分配、标签印的就是它，前端不得用"新建 + 取消旧记录"换码
   * （那会让已打印的标签指向一条已取消记录）。需要原地改数量时由后端补
   * pending/update action=edit，页面再接入。
   *
   * 两个 action 共用一个 scope（receipts/pending-update）：未决期间不允许改到别的行，
   * 否则同一批状态变更会绕过本地未决锁。 */
  function updateLocked() {
    return !!state.locks.update;
  }

  function toggleSelect(node) {
    var recordId = node.getAttribute('data-id');
    var next = !!node.checked;
    if (updateLocked()) {
      node.checked = !next;
      notifyLocked('update', { code: 'CONFLICT', fields: { submit: 'pending_unknown' } });
      return;
    }
    LC.submit({
      scope: LOCKS.update.scope,
      endpoint: LOCKS.update.endpoint,
      params: { pending_id: LC.parse.int(recordId, 0), action: 'select', selected: next },
      button: node
    }).then(function (res) {
      var updated = (res.data && res.data.record) || null;
      state.pending = state.pending.map(function (record) {
        return updated && record.id === updated.id ? updated : record;
      });
      renderPending();
    }).catch(function (err) {
      node.checked = !next;
      if (afterSubmitFailure('update', err)) {
        notifyLocked('update', err);
        return;
      }
      showError(err, null);
    });
  }

  function cancelPending(node) {
    var recordId = node.getAttribute('data-id');
    var record = findPending(recordId);
    if (!record) return;
    if (updateLocked()) {
      notifyLocked('update', { code: 'CONFLICT', fields: { submit: 'pending_unknown' } });
      return;
    }
    var noun = record.state === 'entered' ? '已录入袋' : '待入库袋';
    if (!LC.confirmAction('确认取消' + noun + ' ' + record.trace_code + '？取消后不能恢复；' +
      '该追溯码已印在标签上，取消后标签作废，需要重新建袋并重打标签。')) return;
    LC.submit({
      scope: LOCKS.update.scope,
      endpoint: LOCKS.update.endpoint,
      params: { pending_id: record.id, action: 'cancel' },
      button: node
    }).then(function (res) {
      var updated = (res.data && res.data.record) || null;
      state.pending = state.pending.map(function (item) {
        return updated && item.id === updated.id ? updated : item;
      });
      renderPending();
      LC.status.show({
        kind: 'success',
        message: noun + ' ' + record.trace_code + ' 已取消（库存未变化，记录保留追溯）。'
      });
    }).catch(function (err) {
      if (afterSubmitFailure('update', err)) {
        notifyLocked('update', err);
        return;
      }
      showError(err, null);
    });
  }

  /* 确定录入系统：只把待入库记录推进到「已录入」，不写任何库存；
   * 领用人 = 制袋人（服务端 owner_id），入库前库存恒为 0。 */
  function enterPending(node) {
    var recordId = node.getAttribute('data-id');
    var record = findPending(recordId);
    if (!record || record.state !== 'pending') return;
    if (state.locks.enter) {
      notifyLocked('enter', { code: 'CONFLICT', fields: { submit: 'pending_unknown' } });
      return;
    }
    if (!LC.confirmAction('确认将待入库袋 ' + record.trace_code + ' 录入系统？' +
      '录入后领用人是你，库存仍为 0；需要时仍可取消。')) return;
    LC.submit({
      scope: LOCKS.enter.scope,
      endpoint: LOCKS.enter.endpoint,
      params: { pending_id: record.id },
      button: node
    }).then(function (res) {
      var updated = (res.data && res.data.record) || null;
      state.cursor = null;
      loadPending(true);
      LC.status.show({
        kind: 'success',
        message: '待入库袋 ' + (updated ? updated.trace_code : record.trace_code) +
          ' 已录入系统（领用人：' + ((updated && updated.owner_name) || '当前账号') +
          '；库存仍为 0）。'
      });
    }).catch(function (err) {
      if (afterSubmitFailure('enter', err)) {
        notifyLocked('enter', err);
        return;
      }
      showError(err, null);
    });
  }

  function selectAllPending(checked) {
    if (updateLocked()) {
      notifyLocked('update', { code: 'CONFLICT', fields: { submit: 'pending_unknown' } });
      return;
    }
    var targets = state.pending.filter(function (record) {
      return isActionable(record) && !!record.selected !== checked;
    });
    if (!targets.length) {
      LC.status.show({ kind: 'empty', message: '没有需要变更选择的待入库/已录入记录。' });
      return;
    }
    var queue = targets.slice();
    function step() {
      var record = queue.shift();
      if (!record) {
        state.cursor = null;
        loadPending(true);
        return;
      }
      LC.submit({
        scope: LOCKS.update.scope,
        endpoint: LOCKS.update.endpoint,
        params: { pending_id: record.id, action: 'select', selected: checked }
      }).then(step).catch(function (err) {
        if (afterSubmitFailure('update', err)) {
          notifyLocked('update', err);
          state.cursor = null;
          loadPending(true);
          return;
        }
        showError(err, null);
      });
    }
    step();
  }

  /* ------------------------------------------------------------------ PDF（真实表单 POST） */
  function submitPdf(kind, ids, copies, fields, widthMm, heightMm) {
    var form = LC.qs('[data-lc-pdf-form="labels"]');
    if (!form) {
      LC.status.show({ kind: 'error', message: '页面缺少标签表单，无法下载 PDF。' });
      return;
    }
    if (!ids || !ids.length) {
      LC.status.show({ kind: 'error', message: '请先选择要打印的对象。' });
      return;
    }
    if (ids.length > LC.limits.labelMaxIds) {
      LC.status.show({
        kind: 'error',
        message: '一次最多打印 ' + LC.limits.labelMaxIds + ' 个标签，请分批下载。'
      });
      return;
    }
    form.elements.kind.value = kind;
    form.elements.ids.value = ids.join(',');
    form.elements.copies.value = String(copies || 1);
    form.elements.width_mm.value = String(widthMm || 60);
    form.elements.height_mm.value = String(heightMm || 40);
    form.elements.margin_mm.value = '10';
    form.elements.gap_mm.value = '2';
    form.elements.fields.value = (fields || []).join(',');
    form.submit();
    LC.status.show({
      kind: 'success',
      message: '已提交 PDF 生成请求（新标签页打开）。若浏览器拦截了弹窗，请允许本站弹窗后重试。'
    });
  }

  function renderPlan(name, plan) {
    var node = q('data-lc-plan', name);
    if (!node) return;
    LC.clear(node);
    LC.show(node, true);
    var ready = plan && plan.ready !== false;
    node.appendChild(LC.el('p', {
      text: '标签 ' + (plan.label_count || 0) + ' 张 · 每页 ' + (plan.labels_per_page || 0) +
            ' 张 · 共 ' + (plan.page_count || 0) + ' 页'
    }));
    if (plan.preview_title_pt || plan.preview_body_pt) {
      node.appendChild(LC.el('p', {
        class: 'lc-hint',
        text: '预览字号：标题 ' + (plan.preview_title_pt || '—') + 'pt / 正文 ' +
              (plan.preview_body_pt || '—') + 'pt（下限 ' + (plan.min_title_pt || '—') + ' / ' +
              (plan.min_body_pt || '—') + 'pt）'
      }));
    }
    if (!ready) {
      node.appendChild(LC.el('p', {
        class: 'lc-alert lc-alert-error',
        role: 'alert',
        text: '当前参数不可排版：' + (plan.blocking_reason || '未知原因')
      }));
    } else if (plan.may_need_scaling) {
      node.appendChild(LC.el('p', {
        class: 'lc-hint',
        text: '文字可能放不下（估算 ' + (plan.estimated_text_height_mm || '—') + 'mm / 可用 ' +
              (plan.available_text_height_mm || '—') + 'mm），建议加大尺寸或减少字段。'
      }));
    }
  }

  function planPending() {
    var ids = selectedIds();
    if (!ids.length) {
      areaError('print', '请先勾选要打印的待入库袋。');
      return;
    }
    areaError('print', '');
    var copies = LC.parse.int(readCopies(), 1) || 1;
    LC.rpc('labelsPlan', {
      kind: 'pending',
      ids: ids,
      copies: copies,
      width_mm: 60,
      height_mm: 40,
      margin_mm: 10,
      gap_mm: 2,
      fields: LABEL_FIELDS_PENDING
    }).then(function (plan) {
      renderPlan('pending', plan);
    }).catch(function (err) {
      if (err && err.code === 'VALIDATION_ERROR') {
        var fields = LC.fieldMessages(err);
        areaError('print', (fields.length ? fields.map(function (item) {
          return item.field + '：' + item.message;
        }).join('；') : err.message) || LC.errorText(err));
        return;
      }
      areaError('print', '排版试算失败：' + LC.errorText(err));
      showError(err, planPending);
    });
  }

  function selectedIds() {
    return state.pending.filter(function (record) {
      return isActionable(record) && record.selected;
    }).map(function (record) { return record.id; });
  }

  function readCopies() {
    var node = q('data-lc-copies', 'pending');
    return node ? node.value : '1';
  }

  /* ------------------------------------------------------------------ 扫码上架 */
  function renderRecommendations(recommendations) {
    var list = q('data-lc-rows', 'recommend');
    LC.renderRows(list, recommendations, function (item) {
      return LC.el('li', {
        class: 'lc-recommend-item',
        text: (item.name || ('库位 #' + item.id)) + '（' + (item.reason || '推荐') + '）'
      });
    });
    LC.show(q('data-lc-empty', 'recommend'), recommendations.length === 0);
  }

  function resolvePending() {
    var input = LC.qs('[data-lc-scan="shelve"]');
    var raw = input ? String(input.value || '').trim() : '';
    if (!raw) {
      areaError('confirm', '请先扫描或输入待入库袋追溯码（LABB:…）。');
      return;
    }
    areaError('confirm', '');
    areaLoading('confirm', true);
    LC.rpc('pendingResolve', { raw: raw }).then(function (data) {
      areaLoading('confirm', false);
      var record = data && data.record ? data.record : null;
      var bag = data && data.bag ? data.bag : null;
      if (!record) {
        LC.show(q('data-lc-result', 'shelve'), false);
        if (bag) {
          LC.status.show({
            kind: 'success',
            message: '该袋已入库：' + bag.trace_code + '（库位 ' +
                     (bag.location_path || bag.location_code || '—') + '）。',
            detail: '已入库的袋不能再确认一次；如需查看追溯请打开袋详情。'
          });
          setSlot('success-trace', bag.trace_code);
          var link = slot('success-bag-link');
          if (link) {
            link.setAttribute('href', LC.urls.bag + bag.id);
            LC.show(link, true);
          }
          LC.show(q('data-lc-success', 'shelve'), true);
        } else {
          LC.status.show({ kind: 'empty', message: '没有解析到待入库袋。' });
        }
        return;
      }
      if (record.state === 'done') {
        LC.show(q('data-lc-result', 'shelve'), false);
        LC.status.show({
          kind: 'success',
          message: '该待入库袋已确认入库（' + record.trace_code + '）。重复确认不会重复记账。'
        });
        loadPending(true);
        return;
      }
      if (record.state === 'cancelled') {
        LC.show(q('data-lc-result', 'shelve'), false);
        LC.status.show({ kind: 'error', message: '该待入库袋已取消，不能入库；请重新建袋。' });
        return;
      }
      state.confirm = {
        record: record,
        recommendations: (data && data.recommendations) || [],
        retry: null
      };
      LC.show(q('data-lc-result', 'shelve'), true);
      LC.show(q('data-lc-success', 'shelve'), false);
      setSlot('pending-trace', record.trace_code);
      setSlot('pending-item', [record.name, record.mpn, record.package].filter(Boolean).join(' · '));
      setSlot('pending-quantity', LC.fmt.quantity(record.quantity) + '（初始 ' +
        LC.fmt.quantity(record.initial_quantity) + '）');
      setSlot('pending-state', stateInfo(record).text);
      setSlot('pending-parameters', (record.parameters || []).map(function (param) {
        var name = param.name || param.code || '';
        var value = param.value || '';
        return name && value ? name + '：' + value : (name || value);
      }).filter(Boolean).join('；'));
      setSlot('pending-sn', record.sn);
      setSlot('pending-owner', record.owner_name);
      setSlot('pending-zero-note', record.state === 'entered'
        ? '已录入个人持有：尚未入库，库存为 0。'
        : '尚未入库：库存为 0。');
      renderRecommendations(state.confirm.recommendations);
      fillLocationSelect(slot('location-select'), state.locations, state.confirm.recommendations);
      var confirmForm = LC.qs('[data-lc-form="pending-confirm"]');
      if (confirmForm) {
        LC.clearFormErrors(confirmForm);
        LC.setFieldValue(confirmForm, 'quantity', LC.fmt.quantity(record.quantity));
        LC.setFieldValue(confirmForm, 'sn', record.sn || '');
        LC.setFieldValue(confirmForm, 'supplier_qr', '');
      }
      var writeArea = q('data-lc-write', 'confirm');
      LC.show(writeArea, canReceipt());
      if (!canReceipt()) {
        LC.status.show({
          kind: 'denied',
          message: '当前账号没有入库权限：可以看到该待入库袋的事实，但确认入库按钮不会显示。'
        });
      }
    }).catch(function (err) {
      areaLoading('confirm', false);
      LC.show(q('data-lc-result', 'shelve'), false);
      if (err && err.code === 'NOT_FOUND') {
        areaError('confirm', '找不到该待入库袋：可能属于其他账号、已删除，或不是本系统的袋码。' +
          '（服务端按当前账号与公司过滤，不会泄露他人记录）');
        return;
      }
      areaError('confirm', '解析失败：' + LC.errorText(err));
      showError(err, resolvePending);
    });
  }

  function doConfirm(params, button, done) {
    if (state.locks.confirm) {
      if (done) done();
      notifyLocked('confirm', { code: 'CONFLICT', fields: { submit: 'pending_unknown' } });
      return;
    }
    LC.submit({
      scope: LOCKS.confirm.scope,
      endpoint: LOCKS.confirm.endpoint,
      params: params,
      button: button
    }).then(function (res) {
      refreshLock('confirm');
      if (done) done();
      onConfirmSuccess(res);
    }).catch(function (err) {
      if (done) done(err);
      onConfirmError(err);
    });
  }

  function onConfirmError(err) {
    if (afterSubmitFailure('confirm', err)) {
      notifyLocked('confirm', err);
      return;
    }
    showError(err, null);
    if (err && (err.code === 'PRECONDITION_FAILED' || err.code === 'VALIDATION_ERROR' ||
        err.code === 'NOT_FOUND' || err.code === 'FORBIDDEN')) {
      // 失败后刷新列表，让用户看到真实状态（不猜结果）
      state.cursor = null;
      loadPending(true);
    }
  }

  function onConfirmSuccess(res) {
    var data = res.data || {};
    var record = data.record || null;
    var bag = data.bag || null;
    var replayed = !!res.replayed;
    var trace = bag ? bag.trace_code : (record ? record.trace_code : '—');
    var location = bag ? (bag.location_path || bag.location_code || '—') : '—';
    var quantity = bag ? bag.quantity : (record ? record.quantity : '');

    LC.show(q('data-lc-result', 'shelve'), false);
    LC.show(q('data-lc-success', 'shelve'), true);
    setSlot('success-trace', trace);
    setSlot('success-location', location);
    setSlot('success-quantity', LC.fmt.quantity(quantity));
    setSlot('success-total', LC.fmt.quantity(data.lab_quantity));

    var bagId = bag ? bag.id : (record && record.bag_id ? record.bag_id : null);
    var link = slot('success-bag-link');
    if (link) {
      if (bagId) {
        link.setAttribute('href', LC.urls.bag + bagId);
        LC.show(link, true);
      } else {
        LC.show(link, false);
      }
    }

    LC.status.show({
      kind: 'success',
      message: (replayed ? '该袋此前已处理过（服务端未重复入账，replayed=true）：' : '入库成功：') +
               '袋 ' + trace + '，库位 ' + location + '，数量 ' + LC.fmt.quantity(quantity) +
               '，该物料实验室库存合计 ' + LC.fmt.quantity(data.lab_quantity) + '。'
    });
    state.confirm = null;
    state.cursor = null;
    loadPending(true);
  }

  function wireConfirmForm(root) {
    var form = LC.qs('[data-lc-form="pending-confirm"]', root);
    if (!form) return;
    LC.guard(form, function (values, done) {
      if (!state.confirm || !state.confirm.record) {
        done();
        areaError('confirm', '请先扫描待入库袋。');
        return;
      }
      var locationId = LC.parse.int(values.location_id, 0);
      if (!locationId) {
        done();
        LC.formError(form, 'location_id', '请选择入库库位（推荐只是顺序，必须由你选定）。');
        return;
      }
      var quantity = LC.parse.float(values.quantity, 0);
      if (!quantity || quantity <= 0) {
        done();
        LC.formError(form, 'quantity', '实收数量必须大于 0。');
        return;
      }
      if (offlineNote()) { done(); return; }
      var params = {
        pending_id: state.confirm.record.id,
        location_id: locationId,
        quantity: quantity
      };
      var supplier = String(values.supplier_qr || '').trim();
      if (supplier) params.supplier_qr = supplier;
      var sn = String(values.sn || '').trim();
      if (sn) params.sn = sn;
      var button = form.querySelector('button[type="submit"]');
      doConfirm(params, button, done);
    });
  }

  /* ------------------------------------------------------------------ 标签页 ---------- */
  /* 两步页签：激活只切面板与查询串，不碰已选料号、待入库勾选与未决锁。
   * ARIA：每个 tab 的 aria-controls 指向自己的 tabpanel（XML 里静态给出），
   * 这里维护 roving tabindex（选中项 0、其余 -1），方向键/Home/End 同步切换
   * 激活项并把焦点移过去（自动激活，见 WAI-ARIA tabs 的 recommended 模式）。 */
  function wireTabs(root) {
    var tabs = LC.qsa('[data-lc-action="tab"]', root);
    function activate(name, focusIt) {
      tabs.forEach(function (tab) {
        var active = tab.getAttribute('data-tab') === name;
        tab.classList.toggle('is-active', active);
        tab.setAttribute('aria-selected', active ? 'true' : 'false');
        tab.setAttribute('tabindex', active ? '0' : '-1');
        if (active && focusIt && tab.focus) tab.focus();
      });
      LC.show(q('data-lc-panel', 'prepare'), name === 'prepare');
      LC.show(q('data-lc-panel', 'shelve'), name === 'shelve');
      LC.setQuery({ tab: name });
    }
    function onTabKey(ev, list) {
      var key = ev.key;
      if (key !== 'ArrowRight' && key !== 'ArrowLeft' && key !== 'Home' && key !== 'End') return;
      var all = LC.qsa('[role="tab"]', list);
      if (!all.length) return;
      var doc = list.ownerDocument || document;
      var current = all.indexOf(doc.activeElement);
      if (current < 0) current = 0;
      var next = current;
      if (key === 'ArrowRight') next = (current + 1) % all.length;
      if (key === 'ArrowLeft') next = (current - 1 + all.length) % all.length;
      if (key === 'Home') next = 0;
      if (key === 'End') next = all.length - 1;
      ev.preventDefault();
      activate(all[next].getAttribute('data-tab'), true);
    }
    LC.on(root, '[role="tablist"]', 'keydown', onTabKey);
    return activate;
  }

  /* ------------------------------------------------------------------ 事件分发 */
  function wireActions(root, activateTab) {
    LC.on(root, '[data-lc-action]', 'click', function (ev, node) {
      var action = node.getAttribute('data-lc-action');
      if (action === 'tab') {
        ev.preventDefault();
        activateTab(node.getAttribute('data-tab'));
        return;
      }
      if (action === 'resolve-item') { ev.preventDefault(); resolveItem(); return; }
      if (action === 'clear-item') { ev.preventDefault(); clearSelection(); return; }
      if (action === 'select-all') { ev.preventDefault(); selectAllPending(true); return; }
      if (action === 'select-none') { ev.preventDefault(); selectAllPending(false); return; }
      if (action === 'plan-pending') { ev.preventDefault(); planPending(); return; }
      if (action === 'print-pending') {
        ev.preventDefault();
        var ids = selectedIds();
        if (!ids.length) { areaError('print', '请先勾选要打印的待入库袋。'); return; }
        if (!canReceipt()) { areaError('print', '当前账号没有标签打印权限。'); return; }
        var copies = LC.parse.int(readCopies(), 1) || 1;
        submitPdf('pending', ids, copies, LABEL_FIELDS_PENDING, 60, 40);
        return;
      }
      if (action === 'print-one') {
        ev.preventDefault();
        if (!canReceipt()) { areaError('print', '当前账号没有标签打印权限。'); return; }
        var oneId = LC.parse.int(node.getAttribute('data-id'), 0);
        if (!oneId) return;
        submitPdf('pending', [oneId], 1, LABEL_FIELDS_PENDING, 60, 40);
        return;
      }
      if (action === 'pending-more') { ev.preventDefault(); loadPending(false); return; }
      if (action === 'toggle-select') { toggleSelect(node); return; }
      if (action === 'cancel-pending') { ev.preventDefault(); cancelPending(node); return; }
      if (action === 'enter-pending') { ev.preventDefault(); enterPending(node); return; }
      if (action === 'resolve-pending') { ev.preventDefault(); resolvePending(); return; }
      if (action === 'lock-retry' || action === 'lock-absent' || action === 'lock-present') {
        ev.preventDefault();
        var box = node.closest ? node.closest('[data-lc-lock]') : null;
        var lockName = box ? box.getAttribute('data-lc-lock') : '';
        if (!lockName || !LOCKS[lockName]) return;
        if (action === 'lock-retry') lockRetry(lockName, node);
        else lockResolve(lockName, action === 'lock-absent' ? 'absent' : 'present');
        return;
      }
      if (action === 'scan-next') {
        ev.preventDefault();
        LC.show(q('data-lc-success', 'shelve'), false);
        LC.show(q('data-lc-result', 'shelve'), false);
        var input = LC.qs('[data-lc-scan="shelve"]');
        if (input) {
          input.value = '';
          if (input.focus) input.focus();
        }
        LC.status.clear();
        return;
      }
      if (action === 'import-preview') { ev.preventDefault(); runOrderPreview(); return; }
      if (action === 'import-reset') { ev.preventDefault(); resetOrderImport(); return; }
      if (action === 'import-select-all') { ev.preventDefault(); setAllImportLines(true); return; }
      if (action === 'import-select-none') { ev.preventDefault(); setAllImportLines(false); return; }
      if (action === 'import-commit') { ev.preventDefault(); commitOrderImport(node); return; }
      if (action === 'import-print-created') {
        ev.preventDefault();
        if (!canReceipt()) { areaError('import', '当前账号没有标签打印权限。'); return; }
        var createdIds = state.importOrder.lastCreatedIds || [];
        if (!createdIds.length) { areaError('import', '没有可打印的本批待入库袋。'); return; }
        var copies = LC.parse.int(readCopies(), 1) || 1;
        submitPdf('pending', createdIds, copies, LABEL_FIELDS_PENDING, 60, 40);
        return;
      }
    });
  }

  function wireScanInput(root) {
    LC.on(root, '[data-lc-scan]', 'keydown', function (ev, node) {
      if (ev.key !== 'Enter') return;
      ev.preventDefault();
      if (node.getAttribute('data-lc-scan') === 'shelve') resolvePending();
    });
  }

  /* --------------------------------------------------- 输入即候选（检索建议下拉）
   * 只做"检索建议"：不建档、不写库存、不代替扫码解析。
   * 选中候选后把输入收敛成统一 key（lcsc:C123 / lab:42），再走原有 resolveItem()
   * 的完整解析与校验路径 —— 扫码枪、粘贴、候选三种入口语义完全一致。
   */
  // 检索权限提示常驻在表单里（不依赖候选面板是否打开）
  function showSearchDenied(on) {
    var hint = q('data-lc-slot', 'search-denied');
    if (!hint) return;
    hint.hidden = !on;
    hint.textContent = on
      ? '当前账号没有器件资料检索权限：关键词候选已停用，请改用编号 / SN 扫码；需要关键词搜索请联系管理员。'
      : '';
  }

  function showParamIndexHint(on) {
    var hint = q('data-lc-slot', 'param-index');
    if (!hint) return;
    hint.hidden = !on;
    hint.textContent = on
      ? '参数索引尚未就绪：当前只能按名称/型号等身份字段搜索，参数值可能暂时搜不到；请联系管理员运行回填。'
      : '';
  }

  /* --------------------------------------------------- 按需抓取（立创官方通道）
   * 只在"本地零结果 + 服务端给出 fetch_suggestion"时出现入口，点一下才发请求。
   * 抓到的只是器件资料（名称/型号/品牌/封装/价格/参数），不写库存、不建袋。
   * 关键词只换候选（名称/型号/封装/C 码），人选定某个 C 码后才抓完整资料。
   */
  var FETCH_POLL_MS = 1500;
  var FETCH_POLL_LIMIT = 40;      // 约 60 秒后如实告知"后台仍在排队"

  function bareQuery(text) {
    return String(text || '').trim().replace(/^lcsc\s*:\s*/i, '');
  }

  /* 服务端把查询规范化成"去空白 + 大写"（normalize_mpn/normalize_query）。
   * 这里必须用同一口径比较，否则输入 "STM32 G437" 与服务端返回的
   * "STM32G437" 会被判成两个词：建议挂不上、自动抓取永远不触发。 */
  function normQuery(text) {
    var value = bareQuery(text);
    if (typeof value.normalize === 'function') {
      value = value.normalize('NFKC');
    }
    return value.replace(/\s+/g, '').toUpperCase();
  }

  function sameQuery(a, b) {
    return normQuery(a) === normQuery(b);
  }

  function currentInputValue() {
    var input = q('data-lc-field', 'item_key');
    return input ? String(input.value || '') : '';
  }

  function rememberSuggestion(bare, suggestion) {
    // 晚到的响应不能给新关键词挂旧按钮：只记与当前输入一致的建议
    state.fetchSuggestion = (suggestion && sameQuery(bare, currentInputValue()))
      ? suggestion : null;
  }

  function ensureFetchPanel() {
    if (state.fetchPanel && document.contains(state.fetchPanel)) return state.fetchPanel;
    var host = state.searchContainer;
    if (!host || !host.parentNode) return null;
    var panel = LC.el('div', {
      class: 'lc-fetch-panel',
      'data-lc-slot': 'fetch-candidates',
      role: 'group',
      'aria-label': '立创商城候选'
    });
    panel.hidden = true;
    host.parentNode.insertBefore(panel, host.nextSibling);
    state.fetchPanel = panel;
    return panel;
  }

  function hideFetchCandidates() {
    var panel = state.fetchPanel;
    if (!panel) return;
    LC.clear(panel);
    panel.hidden = true;
  }

  function candidateLabel(row) {
    var code = row.catalog_code || '';
    var facts = [
      code,
      row.mpn ? '型号 ' + row.mpn : '',
      row.package ? '封装 ' + row.package : '',
      row.brand || ''
    ].filter(Boolean).join(' · ');
    return {
      primary: row.name || row.mpn || code || '未命名器件',
      meta: facts
    };
  }

  function renderCandidates(rows) {
    var panel = ensureFetchPanel();
    if (!panel) return;
    // 候选面板与"没有匹配的器件 / 立即抓取"按钮是互相矛盾的提示：
    // 候选一出现就收起下拉，只留下可点的候选列表。
    if (state.searchBox) state.searchBox.close();
    LC.clear(panel);
    panel.appendChild(LC.el('p', {
      class: 'lc-fetch-panel-title',
      text: '立创商城候选：选定一个之后才会抓取它的完整资料。'
    }));
    rows.forEach(function (row) {
      var view = candidateLabel(row);
      var button = LC.el('button', {
        type: 'button',
        class: 'lc-fetch-candidate'
      }, [
        LC.el('span', { class: 'lc-fetch-primary', text: view.primary }),
        LC.el('span', { class: 'lc-fetch-meta', text: view.meta })
      ]);
      button.addEventListener('click', function () {
        var code = row.catalog_code || '';
        if (!code) return;
        if (state.locks.create) {
          // 建袋结果未知时输入已被锁定：此时抓资料会改输入、也会让
          // finishFetch 把结果写到与提交内容不符的界面上。
          notify('上一次建袋结果未知：档案已锁定，请先重试查询结果。');
          return;
        }
        var input = q('data-lc-field', 'item_key');
        if (input) {
          input.value = 'lcsc:' + code;
          state.pendingPick = null;
        }
        hideFetchCandidates();
        startFetch(code, { kind: 'c_code' });
      });
      panel.appendChild(button);
    });
    panel.hidden = false;
    LC.status.show({
      kind: 'empty',
      message: '本地库尚未收录，已在立创商城找到 ' + rows.length + ' 个候选：请选定一个。'
    });
  }

  function startFetch(text, suggestion) {
    if (state.locks.create) return;
    if (state.fetching) {
      notify('上一笔抓取还在进行，请稍候再试。');
      return;
    }
    var query = bareQuery(text);
    if (!query) return;
    state.fetching = true;
    hideFetchCandidates();
    // 下拉里还留着"没有匹配的器件 / 立即抓取"的旧空态，和"正在抓取…"的
    // 状态条互相矛盾；抓取一开始就收起下拉，只留状态条。
    if (state.searchBox) state.searchBox.close();
    LC.status.show({
      kind: 'loading',
      message: (suggestion && suggestion.kind === 'keyword')
        ? '正在到立创商城查询候选…'
        : '正在从立创商城抓取资料，最多约 20 秒…'
    });
    LC.rpc('catalogFetch', { query: query, sync: true }, { timeoutMs: 30000 })
      .then(pollFetch)
      .then(function (result) { finishFetch(result, query); })
      .catch(function (err) {
        LC.status.show({
          kind: 'error',
          message: '抓取失败：' + resolveErrorText(err)
            + '。可以稍后重试，或继续用编号 / SN 扫码。'
        });
      })
      .then(function () {
        state.fetching = false;
        resumeAutoFetch();
      });
  }

  /* 无感接续：本地零结果、服务端又给出 fetch_suggestion 时，静默一小会儿就自动
   * 去立创查（关键词只列候选；精确 C 码/MPN 直接抓资料）。用户不再需要为了
   * "搜一下立创"专门点按钮，但**选择哪个候选仍然由人决定**。
   * 约束：
   *   - 输入一变立刻取消计时器，慢速打字不会在半截关键词上打接口；
   *   - 同一个关键词本次页面只自动打一次，失败后由页面按钮显式重试；
   *   - 抓取进行中或建袋锁定时不触发。 */
  var AUTO_FETCH_DELAY_MS = 800;

  function cancelAutoFetch() {
    if (state.autoFetchTimer) {
      window.clearTimeout(state.autoFetchTimer);
      state.autoFetchTimer = null;
    }
  }

  function scheduleAutoFetch(bare, suggestion) {
    cancelAutoFetch();
    if (!suggestion || !sameQuery(bare, currentInputValue())) return;
    var key = normQuery(bare);
    if (!key || state.autoFetched[key]) return;
    if (state.fetching) {
      // 上一笔抓取还在进行（可能正是用户刚改掉的那一词）：此刻把计时器丢掉，
      // 用户就只能再点一次按钮。记下来，等它结束后按"当时的输入 + 建议"重排。
      state.autoFetchPending = key;
      return;
    }
    if (state.locks.create) return;
    state.autoFetchTimer = window.setTimeout(function () {
      state.autoFetchTimer = null;
      if (state.fetching || state.locks.create) return;
      if (!sameQuery(bare, currentInputValue())) return;
      var current = state.fetchSuggestion;
      if (!current || !sameQuery(bare, current.query)) return;
      state.autoFetched[key] = true;
      startFetch(bare, current);
    }, AUTO_FETCH_DELAY_MS);
  }

  /* 上一笔抓取结束时补一次：期间用户可能已经停在另一个关键词上，而那次自动接续
   * 因为"抓取中"被推迟。仍然只查当前输入对应的建议，且同一关键词不重复。 */
  function resumeAutoFetch() {
    if (!state.autoFetchPending) return;
    state.autoFetchPending = null;
    if (state.fetching || state.locks.create) return;
    var current = state.fetchSuggestion;
    if (!current) return;
    scheduleAutoFetch(current.query, current);
  }

  /* 同步预算（15 秒）内没抓完时退回轮询：cron 每分钟接手，前端不假装成功。
   * 只有"仍在处理"的三个状态才继续等；done/failed/not_found/candidates 等
   * 已经是终态（或需要人选择），立刻停。 */
  var FETCH_ACTIVE_STATES = { queued: 1, resolving: 1, fetching: 1 };

  function pollFetch(result) {
    if (!result) return Promise.resolve(result);
    var status = String(result.state || '');
    var requestId = result.request_id;
    if (!requestId || !FETCH_ACTIVE_STATES[status]) return Promise.resolve(result);
    var waits = 0;
    return new Promise(function (resolve) {
      function tick() {
        waits += 1;
        if (waits > FETCH_POLL_LIMIT) { resolve(result); return; }
        window.setTimeout(function () {
          LC.rpc('catalogFetchStatus', { request_id: requestId }, { timeoutMs: 8000 })
            .then(function (next) {
              var name = String((next && next.state) || '');
              if (!FETCH_ACTIVE_STATES[name]) resolve(next);
              else tick();
            }, function () { tick(); });
        }, FETCH_POLL_MS);
      }
      tick();
    });
  }

  function finishFetch(result, query) {
    // 抓取可能持续十几秒；期间用户已经改了输入时，旧结果既不覆盖输入，
    // 也不弹出属于旧关键词的候选/错误。
    if (!sameQuery(query, currentInputValue())) return;
    var status = String((result && result.state) || '');
    if (status === 'done') {
      var itemKey = result.item_key || '';
      var input = q('data-lc-field', 'item_key');
      if (!itemKey || !input || state.locks.create) {
        // 输入已被锁定或服务端没给 item_key：只如实提示，不拿旧输入
        // 去解析（否则会把上一个器件的结果当成这一次的）。
        LC.status.show({
          kind: 'success',
          message: result.message || '已抓到资料。'
        });
        return;
      }
      input.value = itemKey;
      LC.status.show({
        kind: 'success',
        message: result.message || '已抓到资料，正在重新检索…'
      });
      if (state.searchBox) state.searchBox.refresh();
      resolveItem();
      return;
    }
    if (status === 'candidates' && result.candidates && result.candidates.length) {
      renderCandidates(result.candidates);
      return;
    }
    if (status === 'not_found' || status === 'skipped_non_electronic' || status === 'review') {
      LC.status.show({
        kind: 'empty',
        message: (result && result.message) || '立创没有可用资料，请改用完整型号或 C 编号。'
      });
      return;
    }
    LC.status.show({
      kind: status === 'failed' ? 'error' : 'unknown',
      message: (result && result.message)
        || '这条资料还没有抓完，后台会继续处理；稍后再搜一次即可。'
    });
  }

  function wireItemSearch(root) {
    var input = q('data-lc-field', 'item_key');
    if (!input || !LC.combobox) return null;
    var container = root.querySelector('.lc-combobox');
    if (!container) {
      container = LC.el('div', { class: 'lc-combobox' });
      if (input.parentNode) input.parentNode.insertBefore(container, input);
      container.appendChild(input);
    }
    state.searchContainer = container;
    var box = LC.combobox({
      input: input,
      container: container,
      minLength: 2,
      limit: 8,
      debounceMs: 250,
      maxInflight: 2,          // 候选请求最多 2 个在途，其余只留最新待发
      retryText: '重试检索',
      viewAllLabel: '查看全部结果',
      viewAllHref: function (text) {
        var bare = String(text || '').trim().replace(/^lcsc\s*:\s*/i, '');
        return (LC.urls.lab || '/team/lab') + '?q=' + encodeURIComponent(bare);
      },
      disabled: function () {
        return !canReceipt() || state.searchDenied || !!state.locks.create;
      },
      loadingText: '正在检索器件资料…',
      emptyText: '没有匹配的器件。可以继续用编号 / SN 扫码，或直接填下方「新建器件档案」。',
      // 零结果时的下一步：只有服务端确认"这条能抓"才给按钮，且点一下才发请求
      emptyAction: function (text) {
        var suggestion = state.fetchSuggestion;
        if (!suggestion || !sameQuery(text, suggestion.query)) return null;
        return {
          label: suggestion.kind === 'keyword' ? '到立创商城查候选' : '立即从立创商城抓取',
          onClick: function () { startFetch(text, suggestion); }
        };
      },
      errorText: function (err) {
        if (err && (err.code === 'ACCESS_ERROR' || err.code === 'FORBIDDEN')) {
          state.searchDenied = true;
          // 权限原因要常驻：面板一关就消失会让用户以为是临时故障
          showSearchDenied(true);
          return '当前账号没有器件资料检索权限：请改用编号 / SN 扫码；需要关键词搜索请联系管理员分配目录读取权限。';
        }
        return '候选检索失败：' + resolveErrorText(err) + '。点「重试检索」用同一个关键词重发，或继续用编号扫码。';
      },
      // 候选请求是省钱查询：显式 8s 超时，不沿用 read 的 20s（方案 §3.1）
      fetch: function (query) {
        var text = String(query || '').trim();
        // 袋码 / 库位码不是料号关键词，不查目录
        if (!text || /^(LABB|LABL)\s*:/i.test(text)) return Promise.resolve([]);
        var bare = text.replace(/^lcsc\s*:\s*/i, '');
        return LC.rpc('catalogSearch', { query: bare, limit: 8 },
          { timeoutMs: 8000 }).then(function (data) {
          showParamIndexHint(!!(data && data.param_index_ready === false));
          rememberSuggestion(bare, data && data.fetch_suggestion);
          var rows = (data && data.items) || [];
          if (!rows.length) scheduleAutoFetch(bare, data && data.fetch_suggestion);
          return rows;
        });
      },
      describe: function (item) {
        // 后端 catalog_code 已含 C 前缀（lab_catalog_item._norm 返回 'C123'），
        // 这里只做兜底，避免出现 "CC123"
        var code = item.catalog_code || '';
        if (code && !/^C/i.test(code)) code = 'C' + code;
        var local = (item.lab_template_ids || []).length;
        var stock = Number(item.lab_quantity || 0);
        var facts = [
          code || '',                     // 立创编号必须可见：候选里没有编号等于没法核对
          item.mpn ? '型号 ' + item.mpn : '',
          item.package ? '封装 ' + item.package : '',
          item.brand || ''
        ].filter(Boolean).join(' · ');
        var tags = [
          item.has_stock ? '本地库存 ' + stock : '本地无库存',
          local ? '已有档案 ' + local + ' 个' : '暂无档案'
        ];
        if (item.catalog_stock !== null && item.catalog_stock !== undefined && item.catalog_stock !== '') {
          tags.push('供货 ' + item.catalog_stock + '（非本地库存）');
        }
        return {
          primary: item.name || code || item.item_key || '未命名器件',
          meta: facts,
          badge: tags.join(' · ')
        };
      },
      onPick: function (item) {
        if (state.locks.create) return;      // 锁定期间不换料号
        var key = item.catalog_code ? 'lcsc:' + item.catalog_code : (item.item_key || '');
        if (!key) return;
        var code = item.catalog_code || '';
        if (code && !/^C/i.test(code)) code = 'C' + code;
        // 记住候选事实：解析回来的本地档案可能没有名称，用它兜底显示已选器件
        state.pendingPick = {
          key: key,
          code: code,
          name: item.name || '',
          mpn: item.mpn || '',
          package: item.package || ''
        };
        input.value = key;
        resolveItem();
      },
      onQuery: function (text) {
        // 锁定期间保留原请求卡片与内容（不清选择、不报错），避免误以为请求已变
        if (state.locks.create) return;
        // 输入一改，旧的"已选"必须立刻作废：不能让旧档案跟着新关键词提交
        if (state.selected) resetSelection();
        // 抓取按钮与候选只对原关键词有效，输入一变立刻作废
        state.fetchSuggestion = null;
        cancelAutoFetch();
        hideFetchCandidates();
        areaError('resolve', '');
      }
    });

    state.searchBox = box;   // 锁定出现时用它收起候选面板

    // 扫码枪 / 手工回车：组件没消费（面板未开且无高亮）时才整串解析，
    // 保持原有完整解析路径不退化；defaultPrevented 表示候选已处理，不再重复提交。
    input.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Enter' || ev.defaultPrevented) return;
      ev.preventDefault();
      resolveItem();
    });

    // 本地档案下拉是提交值的唯一来源：控件改了 state 跟着改（不再"下拉变、state 不变"）
    var select = slot('material-select');
    if (select) {
      select.addEventListener('change', function () {
        if (state.locks.create) {
          // 锁定期间改档案必须立即回滚：不能让用户以为原请求内容已经变了
          select.value = (state.selected && state.selected.product_template_id)
            ? String(state.selected.product_template_id) : '';
          notify('上一次建袋结果未知：档案已锁定，请先重试查询结果。');
          return;
        }
        if (!state.selected) return;
        // 直接按控件值重渲染：卡片文案、state 里的 product_template_id/sn 一起更新，
        // 不让"下拉已改、卡片还写待选"这种不一致存在。
        renderMaterialCard();
      });
    }

    // 挂载即聚焦料号输入（扫码枪免点一次）；已有深链内容时不抢焦点
    if (canReceipt() && !input.value) {
      try { input.focus(); } catch (e) { /* 焦点失败不影响功能 */ }
    }
    return box;
  }

  /* ------------------------------------------------------------------ 立创订单批量导入 */
  var IMPORT_STATUS_BADGE = {
    matched_local: { text: '已绑本地档案', tone: 'success' },
    matched_catalog: { text: '目录待建档', tone: 'ok' },
    missing_catalog: { text: '未收录将抓取', tone: 'warn' },
    invalid: { text: '需修正', tone: 'bad' }
  };

  function importBadge(status) {
    var info = IMPORT_STATUS_BADGE[status] || { text: status || '—', tone: '' };
    var badge = LC.el('span', { class: 'lc-badge', text: info.text });
    if (info.tone) badge.setAttribute('data-tone', info.tone);
    return badge;
  }

  function readFileAsBase64(file) {
    return new Promise(function (resolve, reject) {
      if (typeof FileReader !== 'function') {
        reject(new Error('当前浏览器不支持读取本地文件。'));
        return;
      }
      var reader = new FileReader();
      reader.onload = function () {
        var res = String(reader.result || '');
        var idx = res.indexOf(';base64,');
        resolve(idx >= 0 ? res.slice(idx + 8) : res);
      };
      reader.onerror = function () {
        reject(new Error('读取文件失败，请重试。'));
      };
      reader.readAsDataURL(file);
    });
  }

  function handleSelectedOrderFile(file) {
    if (state.locks['import']) {
      notifyLocked('import', { code: 'CONFLICT', fields: { submit: 'pending_unknown' } });
      return;
    }
    areaError('import', '');
    if (!file) return;
    var name = String(file.name || '').trim();
    if (!/\.(csv|xlsx)$/i.test(name)) {
      areaError('import', '不支持的文件格式：请选择立创商城导出的 .csv 或 .xlsx 文件。');
      return;
    }
    if (typeof file.size === 'number' && file.size > ORDER_FILE_MAX_BYTES) {
      areaError('import', '文件大小超过 5 MB 上限，请拆分后导入。');
      return;
    }
    if (typeof file.size === 'number' && file.size <= 0) {
      areaError('import', '所选文件为空，请重新选择。');
      return;
    }
    setSlot('import-filename', name + '（' + Math.max(1, Math.round((file.size || 0) / 1024)) + ' KB）');
    readFileAsBase64(file).then(function (b64) {
      state.importOrder.file = { name: name, size: file.size || 0, base64: b64 };
      runOrderPreview();
    }).catch(function (err) {
      areaError('import', (err && err.message) || '读取文件失败。');
    });
  }

  function updateImportSelectedCount() {
    var count = state.importOrder.lines.filter(function (ln) {
      return ln.include && ln.status !== 'invalid';
    }).length;
    setSlot('import-selected-count', '已选 ' + count + ' 行');
  }

  function closeImportDropdowns() {
    state.importOrder.openDropdownLine = null;
    LC.qsa('.lc-import-dd-list').forEach(function (node) {
      LC.show(node, false);
    });
    LC.qsa('.lc-import-dd-btn').forEach(function (btn) {
      btn.setAttribute('aria-expanded', 'false');
    });
  }

  function buildTemplatePicker(line) {
    var wrap = LC.el('div', { class: 'lc-import-dd' });
    var chosen = null;
    (line.candidates || []).forEach(function (c) {
      if (line.product_template_id && Number(c.product_template_id) === Number(line.product_template_id)) {
        chosen = c;
      }
    });
    var btnText = chosen
      ? ((chosen.sn ? ('SN ' + chosen.sn + ' · ') : '') + (chosen.name || chosen.mpn || ('档案 #' + chosen.product_template_id)))
      : ('请选择本地档案（共 ' + (line.candidates || []).length + ' 个）');
    var btn = LC.el('button', {
      type: 'button',
      class: 'lc-btn lc-btn-outline lc-import-dd-btn',
      'aria-haspopup': 'listbox',
      'aria-expanded': 'false',
      disabled: !!state.locks['import'],
      text: btnText
    });
    var list = LC.el('ul', {
      class: 'lc-import-dd-list',
      role: 'listbox',
      hidden: true
    });
    (line.candidates || []).forEach(function (cand) {
      var label = [
        cand.sn ? ('SN ' + cand.sn) : '',
        cand.name || '',
        cand.mpn || '',
        cand.package || ''
      ].filter(Boolean).join(' · ') || ('本地档案 #' + cand.product_template_id);
      var itemBtn = LC.el('button', {
        type: 'button',
        role: 'option',
        class: 'lc-import-dd-item',
        'aria-selected': (chosen && chosen.product_template_id === cand.product_template_id) ? 'true' : 'false',
        text: label
      });
      itemBtn.addEventListener('click', function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        line.product_template_id = cand.product_template_id;
        closeImportDropdowns();
        renderImportPreview();
      });
      list.appendChild(LC.el('li', {}, [itemBtn]));
    });
    btn.addEventListener('click', function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      if (state.locks['import']) return;
      var wasOpen = !list.hidden;
      closeImportDropdowns();
      if (!wasOpen) {
        state.importOrder.openDropdownLine = line.line_index;
        LC.show(list, true);
        btn.setAttribute('aria-expanded', 'true');
      }
    });
    wrap.appendChild(btn);
    wrap.appendChild(list);
    return wrap;
  }

  function importPreviewRow(line) {
    var tr = LC.el('tr', { 'data-line-index': String(line.line_index) });
    var invalid = line.status === 'invalid';
    var locked = !!state.locks['import'];

    var cellCheck = LC.el('td', { class: 'lc-cell-check', 'data-label': '导入' });
    var check = LC.el('input', {
      type: 'checkbox',
      'aria-label': '导入第 ' + line.row_number + ' 行 ' + (line.lcsc_code || '')
    });
    check.checked = !invalid && !!line.include;
    check.disabled = invalid || locked;
    check.addEventListener('change', function () {
      line.include = !!check.checked;
      updateImportSelectedCount();
    });
    cellCheck.appendChild(LC.el('label', { class: 'lc-check lc-check-cell' }, [check]));

    var cellCode = LC.el('td', { class: 'lc-mono', 'data-label': '立创编号', text: line.lcsc_code || '—' });

    var itemChildren = [
      LC.el('div', { text: line.name || line.mpn || '（未提供名称）' }),
      LC.el('div', {
        class: 'lc-hint',
        text: [line.mpn, line.package, line.brand].filter(Boolean).join(' · ') || '—'
      })
    ];
    if (line.ambiguous && line.candidates && line.candidates.length > 1) {
      itemChildren.push(buildTemplatePicker(line));
    }
    if (line.errors && line.errors.length) {
      itemChildren.push(LC.el('div', {
        class: 'lc-import-row-err',
        text: line.errors.join('；')
      }));
    }
    var cellItem = LC.el('td', { 'data-label': '器件 / 型号 / 封装' }, itemChildren);

    var cellQty = LC.el('td', { 'data-label': '数量' });
    var qtyInput = LC.el('input', {
      type: 'text',
      class: 'lc-input lc-import-qty',
      inputmode: 'decimal',
      'aria-label': '数量 ' + (line.lcsc_code || ('第' + line.row_number + '行')),
      value: (line.quantity !== null && line.quantity !== undefined)
        ? String(line.quantity)
        : String(line.raw_quantity || ''),
      disabled: invalid || locked
    });
    qtyInput.addEventListener('input', function () {
      var parsed = LC.parse.float(qtyInput.value, NaN);
      line.quantity = (isFinite(parsed) && parsed > 0) ? parsed : null;
    });
    cellQty.appendChild(qtyInput);

    var priceText = (line.unit_price !== null && line.unit_price !== undefined)
      ? LC.fmt.price(line.unit_price)
      : '—';
    var cellPrice = LC.el('td', { class: 'lc-mono', 'data-label': '参考单价', text: priceText });

    var cellStatus = LC.el('td', { 'data-label': '匹配状态' }, [importBadge(line.status)]);

    tr.appendChild(cellCheck);
    tr.appendChild(cellCode);
    tr.appendChild(cellItem);
    tr.appendChild(cellQty);
    tr.appendChild(cellPrice);
    tr.appendChild(cellStatus);
    return tr;
  }

  function renderImportPreview() {
    var preview = state.importOrder.preview;
    var box = q('data-lc-import-preview', '1');
    if (!box) return;
    if (!preview) {
      LC.show(box, false);
      return;
    }
    LC.show(box, true);

    var dupBox = q('data-lc-import-dup', '1');
    var dup = preview.duplicate_order || {};
    if (dupBox) {
      LC.show(dupBox, !!dup.detected);
      setSlot('import-dup-text', dup.message || '');
    }

    var warnBox = q('data-lc-import-warnings', '1');
    var warnList = q('data-lc-rows', 'import-warnings');
    var warnings = preview.warnings || [];
    if (warnBox && warnList) {
      LC.show(warnBox, warnings.length > 0);
      setSlot('import-warnings-title', '解析告警（' + warnings.length + ' 条）');
      LC.renderRows(warnList, warnings.slice(0, 20), function (w) {
        return LC.el('li', { text: w.message || '' });
      });
    }

    var summary = preview.summary || {};
    var parts = [
      preview.order_no ? ('订单号：' + preview.order_no) : '未检测到订单号',
      '共 ' + (summary.total_rows || 0) + ' 行',
      '已绑本地 ' + (summary.matched_local || 0),
      '目录待建档 ' + (summary.matched_catalog || 0),
      '未收录将抓取 ' + (summary.missing_catalog || 0),
      '异常 ' + (summary.invalid || 0)
    ];
    setSlot('import-summary', parts.join(' · '));

    var orderInput = q('data-lc-field', 'import_order_no');
    if (orderInput && !String(orderInput.value || '').trim() && preview.order_no) {
      orderInput.value = preview.order_no;
    }

    var tbody = q('data-lc-rows', 'import-preview');
    LC.renderRows(tbody, state.importOrder.lines, importPreviewRow);
    updateImportSelectedCount();
  }

  function runOrderPreview() {
    if (state.locks['import']) {
      notifyLocked('import', { code: 'CONFLICT', fields: { submit: 'pending_unknown' } });
      return;
    }
    var fileObj = state.importOrder.file;
    if (!fileObj || !fileObj.base64) {
      areaError('import', '请先选择 .csv 或 .xlsx 格式的立创订单文件。');
      return;
    }
    areaError('import', '');
    LC.show(q('data-lc-import-done', '1'), false);
    areaLoading('import', true);

    var orderInput = q('data-lc-field', 'import_order_no');
    var orderNo = orderInput ? String(orderInput.value || '').trim() : '';

    LC.rpc('pendingImportPreview', {
      filename: fileObj.name,
      file_content: fileObj.base64,
      order_no: orderNo
    }, { timeoutMs: 30000 }).then(function (data) {
      areaLoading('import', false);
      state.importOrder.preview = data;
      state.importOrder.lines = (data && data.lines ? data.lines : []).map(function (ln) {
        return Object.assign({}, ln);
      });
      renderImportPreview();
    }).catch(function (err) {
      areaLoading('import', false);
      areaError('import', '订单解析预演失败：' + LC.errorText(err));
      showError(err, runOrderPreview);
    });
  }

  function resetOrderImport() {
    if (state.locks['import']) {
      notifyLocked('import', { code: 'CONFLICT', fields: { submit: 'pending_unknown' } });
      return;
    }
    state.importOrder.file = null;
    state.importOrder.preview = null;
    state.importOrder.lines = [];
    state.importOrder.lastCreatedIds = [];
    var fileInput = q('data-lc-field', 'order_file');
    if (fileInput) fileInput.value = '';
    var orderInput = q('data-lc-field', 'import_order_no');
    if (orderInput) orderInput.value = '';
    var noteInput = q('data-lc-field', 'import_note');
    if (noteInput) noteInput.value = '';
    setSlot('import-filename', '尚未选择文件（也可将文件拖入此区域）');
    areaError('import', '');
    areaLoading('import', false);
    LC.show(q('data-lc-import-done', '1'), false);
    renderImportPreview();
  }

  function setAllImportLines(checked) {
    if (state.locks['import']) return;
    state.importOrder.lines.forEach(function (ln) {
      if (ln.status !== 'invalid') ln.include = !!checked;
    });
    renderImportPreview();
  }

  function onImportCommitSuccess(res) {
    var data = (res && res.data) || {};
    var ids = data.ids || [];
    var codes = data.trace_codes || [];
    var queued = data.queued_fetch_codes || [];
    state.importOrder.lastCreatedIds = ids;
    state.highlightedPendingIds = {};
    ids.forEach(function (id) { state.highlightedPendingIds[String(id)] = true; });

    var doneBox = q('data-lc-import-done', '1');
    if (doneBox) {
      var msg = '已批量生成 ' + (data.created_count || ids.length) + ' 个待入库袋（库存仍为 0）：' +
        codes.slice(0, 8).join('、') + (codes.length > 8 ? (' 等共 ' + codes.length + ' 袋') : '') + '。';
      if (queued.length) {
        msg += ' 已为 ' + queued.length + ' 个未收录 C 码提交后台资料抓取。';
      }
      setSlot('import-done-text', msg);
      LC.show(doneBox, ids.length > 0);
    }

    LC.status.show({
      kind: 'success',
      message: '立创订单批量建袋成功：已生成 ' + (data.created_count || ids.length) +
        ' 个待入库袋（未增加库存）。' +
        (res && res.replayed ? '（服务端判定为重放，未重复建袋）' : '')
    });
    state.cursor = null;
    loadPending(true);
  }

  function commitOrderImport(button) {
    if (!canReceipt()) {
      areaError('import', '当前账号没有入库权限。');
      return;
    }
    if (state.locks['import']) {
      notifyLocked('import', { code: 'CONFLICT', fields: { submit: 'pending_unknown' } });
      return;
    }
    if (offlineNote()) return;

    var selected = state.importOrder.lines.filter(function (ln) {
      return ln.include && ln.status !== 'invalid';
    });
    if (!selected.length) {
      areaError('import', '请至少勾选一行有效器件后再生成待入库袋。');
      return;
    }

    var commitLines = [];
    for (var i = 0; i < selected.length; i += 1) {
      var ln = selected[i];
      if (!ln.quantity || !isFinite(Number(ln.quantity)) || Number(ln.quantity) <= 0) {
        areaError('import', '第 ' + ln.row_number + ' 行（' + ln.lcsc_code + '）的数量必须大于 0。');
        return;
      }
      if (ln.ambiguous && !ln.product_template_id) {
        areaError('import', '第 ' + ln.row_number + ' 行（' + ln.lcsc_code + '）在本地有多个档案，请先在下拉里选定一个。');
        return;
      }
      var row = {
        lcsc_code: ln.lcsc_code,
        quantity: Number(ln.quantity),
        name: ln.name || '',
        mpn: ln.mpn || '',
        brand: ln.brand || '',
        package: ln.package || ''
      };
      if (ln.unit_price !== null && ln.unit_price !== undefined) row.unit_price = ln.unit_price;
      if (ln.product_template_id) row.product_template_id = ln.product_template_id;
      commitLines.push(row);
    }

    areaError('import', '');
    var orderInput = q('data-lc-field', 'import_order_no');
    var orderNo = orderInput ? String(orderInput.value || '').trim() : '';
    if (!orderNo && state.importOrder.preview && state.importOrder.preview.order_no) {
      orderNo = state.importOrder.preview.order_no;
    }
    var noteInput = q('data-lc-field', 'import_note');
    var batchNote = noteInput ? String(noteInput.value || '').trim() : '';
    var fetchBox = q('data-lc-field', 'import_fetch_missing');
    var fetchMissing = fetchBox ? !!fetchBox.checked : true;

    var params = {
      order_no: orderNo,
      note: batchNote,
      fetch_missing: fetchMissing,
      lines: commitLines
    };

    LC.submit({
      scope: LOCKS['import'].scope,
      endpoint: LOCKS['import'].endpoint,
      params: params,
      button: button,
      busyLabel: '批量建袋中…'
    }).then(function (res) {
      refreshLock('import');
      onImportCommitSuccess(res);
    }).catch(function (err) {
      if (afterSubmitFailure('import', err)) {
        notifyLocked('import', err);
        return;
      }
      areaError('import', '批量生成失败：' + LC.errorText(err));
      showError(err, function () { commitOrderImport(button); });
    });
  }

  function wireOrderImport(root) {
    var fileInput = q('data-lc-field', 'order_file');
    if (fileInput) {
      fileInput.addEventListener('change', function () {
        var f = fileInput.files && fileInput.files[0];
        if (f) handleSelectedOrderFile(f);
      });
    }
    var dropzone = q('data-lc-import-drop', '1');
    if (dropzone) {
      dropzone.addEventListener('dragover', function (ev) {
        ev.preventDefault();
        dropzone.classList.add('is-dragover');
      });
      dropzone.addEventListener('dragleave', function () {
        dropzone.classList.remove('is-dragover');
      });
      dropzone.addEventListener('drop', function (ev) {
        ev.preventDefault();
        dropzone.classList.remove('is-dragover');
        var files = ev.dataTransfer && ev.dataTransfer.files;
        if (files && files[0]) handleSelectedOrderFile(files[0]);
      });
    }
    document.addEventListener('click', function () {
      closeImportDropdowns();
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') closeImportDropdowns();
    });
  }

  /* ------------------------------------------------------------------ 初始化 */
  LC.register('receipts', function (ctx) {
    var root = ctx.root;
    var activateTab = wireTabs(root);
    applyPermissions(root);
    wireCreateForm(root);
    wireMaterialCreateForm(root);
    wireOrderImport(root);
    wireConfirmForm(root);
    wireActions(root, activateTab);
    wirePendingFilters();
    wireScanInput(root);
    wireItemSearch(root);

    window.addEventListener('online', function () { LC.status.clear(); });
    window.addEventListener('offline', function () { offlineNote(); });

    // 未决提交恢复：只读 core 本地记录并渲染横幅，**不做任何提交**（不在加载时重发）。
    refreshAllLocks();

    loadBootstrap();
    loadPending(true);

    var query = ctx.page.query;
    var tab = query.get('tab') || '';
    if (tab === '2' || tab === 'shelve') {
      activateTab('shelve');
      var deepRaw = query.get('scan') || query.get('raw') || '';
      if (deepRaw) {
        var input = LC.qs('[data-lc-scan="shelve"]');
        if (input) {
          input.value = deepRaw;
          resolvePending();
        }
      }
    }
    var searchText = ctx.page.query.get('q') || '';
    var itemKey = ctx.page.query.get('item_key') || '';
    var keyInput = q('data-lc-field', 'item_key');
    if (keyInput && (itemKey || searchText)) keyInput.value = itemKey || searchText;
  });
})();
