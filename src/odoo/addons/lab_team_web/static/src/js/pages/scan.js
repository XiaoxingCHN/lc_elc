/* ==========================================================================
 * lab_team_web · P3 扫码页（page_id = scan）
 * --------------------------------------------------------------------------
 * 扫一次 → resolve_code → 按 kind 分派（frontend-contract.md §7.1、ui-audit §4.4）：
 *   bag      → 袋摘要 + 袋追溯 / 领用 / 归还有未还行
 *   location → 库位摘要 + 该库位实物袋
 *   lcsc/jlc/sn → 器件摘要；同一 C 多档案给候选，**绝不取 first**
 *   unknown  → 中性提示 + 可识别前缀说明（不猜成袋）
 *
 * 摄像头：只做能力检测（BarcodeDetector），不加载任何第三方识码库、不用 CDN；
 * 不支持/被拒绝时明确提示，扫码枪（键盘回车）与手工粘贴始终可用。
 * V5：首屏展示服务端 detail 与 capabilities；快捷归还 / 快捷借出只在服务端
 * 明确允许时启用，并统一走 LC.submit（幂等、未决锁与服务端权限校验）。
 * ========================================================================== */
(function () {
  'use strict';

  if (!window.LC) return;

  var KIND_TEXT = {
    bag: '本系统袋追溯码（LABB:）',
    location: '库位库码（LABL:）',
    sn: '物料 SN',
    lcsc: '立创 C 编号',
    jlc: '立创原厂物料袋二维码',
    unknown: '未识别'
  };

  var camera = {
    supported: null,
    stream: null,
    detector: null,
    running: false,
    timer: 0
  };

  var quick = {
    data: null,
    raw: '',
    returnLines: [],
    issueBagId: null,
    borrowers: null,
    borrowersLoading: false,
    returnLocked: false,
    issueLocked: false,
    submitting: false
  };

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

  function notify(message, kind) {
    LC.status.show({ kind: kind || 'error', message: message });
  }

  function showError(err, retryFn) {
    if (!err) return;
    if (err.unknown) {
      LC.status.show({
        kind: 'unknown',
        code: err.code,
        message: '结果未知（网络中断或超时）。请核对记录后再操作，避免重复入账。',
        retry: retryFn
      });
      return;
    }
    if (err.code === 'UNAUTHORIZED') return;
    LC.status.show({
      kind: err.code === 'FORBIDDEN' ? 'denied' : 'error',
      code: err.code,
      message: LC.errorText(err),
      retry: retryFn
    });
  }

  function scanInput() {
    return LC.qs('[data-lc-scan="scan"]');
  }

  function readRaw() {
    var input = scanInput();
    return input ? String(input.value || '').trim() : '';
  }

  function showText(value) {
    return value === null || value === undefined || value === '' ? '—' : String(value);
  }

  function qty(value) {
    return LC.fmt.quantity(value);
  }

  function setScanField(name, value) {
    var node = q('data-lc-scan-field', name);
    if (node) node.textContent = showText(value);
  }

  /* ------------------------------------------------------------------ 结果渲染 */
  function resetQuickForm() {
    var returnSelect = q('data-lc-scan-input', 'return-line');
    var returnQty = q('data-lc-scan-input', 'return-qty');
    var borrower = q('data-lc-scan-input', 'borrower');
    var project = q('data-lc-scan-input', 'project');
    if (returnSelect) LC.clear(returnSelect);
    if (returnQty) returnQty.value = '';
    if (borrower) LC.clear(borrower);
    if (project) project.value = '';
    var returnReason = q('data-lc-quick-reason', 'return');
    var issueReason = q('data-lc-quick-reason', 'issue');
    if (returnReason) returnReason.textContent = '—';
    if (issueReason) issueReason.textContent = '—';
    var returnBtn = q('data-lc-action', 'quick-return');
    var issueBtn = q('data-lc-action', 'quick-issue');
    if (returnBtn) returnBtn.disabled = true;
    if (issueBtn) issueBtn.disabled = true;
    var borrowerField = q('data-lc-quick-field', 'borrower');
    if (borrowerField) LC.show(borrowerField, false);
  }

  function clearResultAreas() {
    LC.show(q('data-lc-result', 'scan'), false);
    LC.show(q('data-lc-scan-detail', 'scan'), false);
    LC.show(q('data-lc-quick', 'scan'), false);
    LC.show(q('data-lc-candidates', 'scan'), false);
    LC.show(q('data-lc-location-bags', 'scan'), false);
    LC.show(q('data-lc-item-bags', 'scan'), false);
    LC.clear(q('data-lc-actions', 'scan'));
    LC.clear(q('data-lc-rows', 'scan-issues'));
    quick.data = null;
    quick.raw = '';
    quick.returnLines = [];
    quick.issueBagId = null;
    quick.returnLocked = false;
    quick.issueLocked = false;
    quick.submitting = false;
    quick._lastLine = '';
    resetQuickForm();
  }

  function renderScanDetail(data) {
    var detail = data && data.detail;
    if (!detail) return;
    quick.data = data;
    var material = (data && data.material) || {};
    var caps = (data && data.capabilities) || {};
    setScanField('trace', detail.trace_code || detail.item_key || detail.catalog_code ||
      detail.code || '—');
    setScanField('name', detail.name || material.name || '—');
    var meta = [];
    if (detail.mpn) meta.push('型号 ' + detail.mpn);
    if (detail.package) meta.push('封装 ' + detail.package);
    if (detail.catalog_code) meta.push('立创 ' + detail.catalog_code);
    if (detail.sn) meta.push('SN ' + detail.sn);
    setScanField('meta', meta.join(' · ') || '—');
    var loc = detail.location || null;
    var locText = loc ? [loc.path || loc.name, loc.code ? ('库码 ' + loc.code) : '']
      .filter(Boolean).join(' · ') : '';
    setScanField('location', locText || '—');
    setScanField('quantity',
      '在库 ' + qty(detail.on_hand_quantity) +
      ' / 可用 ' + qty(detail.available_quantity) +
      ' / 未还 ' + qty(detail.outstanding_total));
    var projects = detail.projects || [];
    var projectNames = projects.map(function (project) {
      return project && (project.name || project.project_name || project.project_id);
    }).filter(function (name) { return name !== null && name !== undefined && name !== ''; });
    setScanField('projects', projectNames.join('、') || '—');

    var state = q('data-lc-scan-state', 'scan');
    if (state) {
      var labels = { bag: '实物袋', material: '器件', location: '库位',
        material_candidates: '多档案候选' };
      state.textContent = labels[detail.entity_type] || detail.entity_type || '—';
      state.setAttribute('data-tone',
        detail.entity_type === 'bag' || detail.entity_type === 'material' ? 'ok' : 'warn');
    }

    var issues = Array.isArray(detail.outstanding_issues) ? detail.outstanding_issues : [];
    quick.returnLines = issues.filter(function (line) {
      return Number(line && line.outstanding_quantity) > 0;
    });
    var tbody = q('data-lc-rows', 'scan-issues');
    LC.renderRows(tbody, issues, function (line) {
      var tr = LC.el('tr', {
        'data-issue-line-id': line.issue_line_id === undefined ? '' : String(line.issue_line_id)
      });
      tr.appendChild(LC.el('td', {
        class: 'lc-mono',
        text: line.issue_operation_name || (line.issue_operation_id ? '#' + line.issue_operation_id : '—')
      }));
      tr.appendChild(LC.el('td', { text: showText(line.borrower_name) }));
      tr.appendChild(LC.el('td', { text: showText(line.project) }));
      tr.appendChild(LC.el('td', { text: qty(line.outstanding_quantity) }));
      tr.appendChild(LC.el('td', { text: LC.fmt.date(line.date) }));
      return tr;
    });
    var empty = q('data-lc-empty', 'scan-issues');
    if (empty) LC.show(empty, issues.length === 0);
    LC.show(q('data-lc-scan-detail', 'scan'), true);

    if (!data.capabilities || !data.capability_reasons) {
      LC.show(q('data-lc-quick', 'scan'), false);
      return;
    }
    renderQuickActions(data, caps, data.capability_reasons || {});
    LC.show(q('data-lc-quick', 'scan'), true);
  }

  function renderQuickActions(data, caps, reasons) {
    var detail = data.detail || {};
    var returnSelect = q('data-lc-scan-input', 'return-line');
    var returnQty = q('data-lc-scan-input', 'return-qty');
    var returnReason = q('data-lc-quick-reason', 'return');
    var issueReason = q('data-lc-quick-reason', 'issue');
    var returnBtn = q('data-lc-action', 'quick-return');
    var issueBtn = q('data-lc-action', 'quick-issue');
    var returnField = q('data-lc-quick-field', 'return-line');
    var borrowerField = q('data-lc-quick-field', 'borrower');

    var lines = quick.returnLines;
    var canReturn = caps.can_return === true && lines.length > 0;
    if (returnSelect) {
      LC.clear(returnSelect);
      lines.forEach(function (line) {
        returnSelect.appendChild(LC.el('option', {
          value: String(line.issue_line_id),
          text: '#' + line.issue_line_id + ' · ' +
            showText(line.borrower_name) + ' · ' +
            showText(line.project) + ' · 未还 ' + qty(line.outstanding_quantity)
        }));
      });
      if (lines.length) returnSelect.value = String(lines[0].issue_line_id);
    }
    if (returnField) LC.show(returnField, lines.length > 0);
    if (returnReason) {
      if (canReturn) {
        returnReason.textContent = '选择一笔未归还记录，按未还上限提交；仍由系统校验归属与数量。';
      } else {
        returnReason.textContent = (reasons.return && reasons.return.message) ||
          (lines.length ? '当前结果不能快捷归还。' : '没有未归还的领用记录。');
      }
    }
    if (returnBtn) returnBtn.disabled = !canReturn;
    syncReturnQty();

    quick.issueBagId = null;
    if (detail.entity_type === 'bag' && detail.bag_id) {
      quick.issueBagId = detail.bag_id;
    } else if (detail.unique_bag) {
      quick.issueBagId = detail.unique_bag.bag_id || detail.unique_bag.id || null;
    }
    var canIssue = caps.can_issue === true && !!quick.issueBagId;
    if (issueReason) {
      if (canIssue) {
        issueReason.textContent = '默认整袋领给当前登录账号；可填写项目，不填记「个人领用」。';
      } else {
        issueReason.textContent = (reasons.issue && reasons.issue.message) ||
          (!quick.issueBagId ? '需要扫描唯一确定的具体实物袋后才能快捷借出。'
            : '当前结果不能快捷借出。');
      }
    }
    if (issueBtn) issueBtn.disabled = !canIssue;
    if (borrowerField) {
      LC.show(borrowerField, caps.can_issue_for_others === true && !!quick.issueBagId);
    }
    if (caps.can_issue_for_others === true && quick.issueBagId) loadBorrowers();
    syncQuickLocks();
  }

  function selectedReturnLine() {
    var select = q('data-lc-scan-input', 'return-line');
    if (!select || !select.value) return null;
    var wanted = select.value;
    for (var i = 0; i < quick.returnLines.length; i += 1) {
      if (String(quick.returnLines[i].issue_line_id) === wanted) return quick.returnLines[i];
    }
    return null;
  }

  function syncReturnQty() {
    var line = selectedReturnLine();
    var input = q('data-lc-scan-input', 'return-qty');
    if (!input) return;
    if (line) {
      input.max = String(line.outstanding_quantity);
      if (!input.value || quick._lastLine !== String(line.issue_line_id)) {
        input.value = String(line.outstanding_quantity);
        quick._lastLine = String(line.issue_line_id);
      }
    }
    syncQuickLocks();
  }

  function syncQuickLocks() {
    var caps = (quick.data && quick.data.capabilities) || {};
    var returnSelect = q('data-lc-scan-input', 'return-line');
    var returnQty = q('data-lc-scan-input', 'return-qty');
    var project = q('data-lc-scan-input', 'project');
    var borrower = q('data-lc-scan-input', 'borrower');
    if (returnSelect) returnSelect.disabled = quick.returnLocked || quick.submitting;
    if (returnQty) returnQty.disabled = quick.returnLocked || quick.submitting;
    if (project) project.disabled = quick.issueLocked || quick.submitting;
    if (borrower) borrower.disabled = quick.issueLocked || quick.submitting;
    var returnBtn = q('data-lc-action', 'quick-return');
    var issueBtn = q('data-lc-action', 'quick-issue');
    if (returnBtn) {
      var line = selectedReturnLine();
      var qtyValue = returnQty ? LC.parse.float(returnQty.value, 0) : 0;
      var maxValue = line ? LC.parse.float(line.outstanding_quantity, 0) : 0;
      var returnValid = caps.can_return === true && !!line && qtyValue > 0 &&
        qtyValue <= maxValue + 1e-9;
      returnBtn.disabled = !returnValid || quick.returnLocked || quick.submitting;
    }
    if (issueBtn) {
      var issueDisabled = caps.can_issue !== true || !quick.issueBagId ||
        quick.issueLocked || quick.submitting;
      issueBtn.disabled = issueDisabled;
    }
  }

  function loadBorrowers() {
    if (quick.borrowers !== null || quick.borrowersLoading) return;
    quick.borrowersLoading = true;
    LC.rpc('bootstrap', {}).then(function (data) {
      quick.borrowersLoading = false;
      quick.borrowers = (data && data.borrowers) || [];
      fillBorrowers();
    }).catch(function () {
      quick.borrowersLoading = false;
      quick.borrowers = [];
      fillBorrowers();
    });
  }

  function fillBorrowers() {
    var select = q('data-lc-scan-input', 'borrower');
    if (!select) return;
    LC.clear(select);
    select.appendChild(LC.el('option', { value: '', text: '本人（当前登录账号）' }));
    (quick.borrowers || []).forEach(function (user) {
      if (!user || user.id === undefined) return;
      var label = user.name || user.login || ('#' + user.id);
      if (user.login) label += '（' + user.login + '）';
      if (user.is_self) label += ' · 本人';
      select.appendChild(LC.el('option', { value: String(user.id), text: label }));
    });
    select.value = '';
  }

  function quickError(error, retryFn) {
    if (!error) return;
    if (error.unknown) {
      LC.status.show({
        kind: 'unknown',
        code: error.code,
        message: '结果未知（网络中断或超时）：本次操作是否入账不确定。',
        detail: '已锁定快捷操作。请用同一个请求重试，或到「作业流水」核对后再刷新页面。',
        retry: retryFn
      });
      return;
    }
    if (error.code === 'UNAUTHORIZED') return;
    LC.status.show({
      kind: error.code === 'FORBIDDEN' ? 'denied' : 'error',
      code: error.code,
      message: error.message || LC.errorText(error),
      retry: retryFn
    });
  }

  function lockQuick(which) {
    if (which === 'return') quick.returnLocked = true;
    else quick.issueLocked = true;
    syncQuickLocks();
  }

  function runQuickReturn() {
    var line = selectedReturnLine();
    var input = q('data-lc-scan-input', 'return-qty');
    var button = q('data-lc-action', 'quick-return');
    var caps = (quick.data && quick.data.capabilities) || {};
    if (!caps.can_return || !line) return;
    var quantity = LC.parse.float(input && input.value, null);
    var maximum = LC.parse.float(line.outstanding_quantity, 0);
    if (quantity === null || !(quantity > 0)) {
      LC.status.show({ kind: 'error', message: '归还数量必须大于 0。' });
      return;
    }
    if (quantity - maximum > 1e-9) {
      LC.status.show({ kind: 'error',
        message: '归还数量不能超过该记录的未还数量 ' + qty(maximum) + '。' });
      return;
    }
    var params = { issue_line_id: line.issue_line_id, quantity: quantity };
    var detail = quick.data.detail || {};
    if (detail.entity_type === 'bag' && detail.bag_id) params.bag_id = detail.bag_id;
    var raw = quick.raw || readRaw();
    quick.submitting = true;
    syncQuickLocks();
    LC.submit({
      scope: 'scan/return', endpoint: 'return', params: params, button: button
    }).then(function (res) {
      quick.submitting = false;
      quick.returnLocked = false;
      syncQuickLocks();
      var data = (res && res.data) || {};
      var remaining = data.outstanding_quantity;
      var operation = data.operation || {};
      var message = '归还成功' +
        (operation.name ? ('：单号 ' + operation.name) : '') +
        (remaining === undefined || remaining === null ? '' : ('，剩余未还 ' + qty(remaining))) + '。';
      if (res && res.replayed) message += '（该请求此前已处理过，本次未重复入账）';
      LC.status.show({ kind: 'success', message: message });
      if (raw) resolve(raw);
    }).catch(function (error) {
      quick.submitting = false;
      var pendingUnknown = error && error.code === 'CONFLICT' && error.fields &&
        error.fields.submit === 'pending_unknown';
      if (error && (error.unknown || pendingUnknown)) {
        lockQuick('return');
        quickError(error, runQuickReturn);
      } else {
        syncQuickLocks();
        quickError(error, null);
      }
    });
  }

  function submitQuickReturn() {
    if (quick.submitting || quick.returnLocked) return;
    var line = selectedReturnLine();
    var input = q('data-lc-scan-input', 'return-qty');
    if (!line || !input) return;
    var message = '确认归还 ' + showText(line.borrower_name) + ' 的未还记录，数量 ' +
      showText(input.value) + '？';
    if (!LC.confirmAction(message)) return;
    runQuickReturn();
  }

  function runQuickIssue() {
    var caps = (quick.data && quick.data.capabilities) || {};
    var button = q('data-lc-action', 'quick-issue');
    if (!caps.can_issue || !quick.issueBagId) return;
    var projectInput = q('data-lc-scan-input', 'project');
    var borrowerSelect = q('data-lc-scan-input', 'borrower');
    var project = projectInput ? String(projectInput.value || '').trim() : '';
    var params = {
      lines: [{ bag_id: quick.issueBagId, whole_bag: true }],
      project: project || '个人领用'
    };
    if (caps.can_issue_for_others && borrowerSelect && borrowerSelect.value) {
      var borrowerId = LC.parse.int(borrowerSelect.value, null);
      if (borrowerId) params.borrower_id = borrowerId;
    }
    var raw = quick.raw || readRaw();
    quick.submitting = true;
    syncQuickLocks();
    LC.submit({
      scope: 'scan/issue', endpoint: 'issue', params: params, button: button
    }).then(function (res) {
      quick.submitting = false;
      quick.issueLocked = false;
      syncQuickLocks();
      var data = (res && res.data) || {};
      var operation = data.operation || {};
      var message = '领用成功' + (operation.name ? ('：单号 ' + operation.name) : '') + '。';
      if (res && res.replayed) message += '（该请求此前已处理过，本次未重复入账）';
      LC.status.show({ kind: 'success', message: message });
      if (raw) resolve(raw);
    }).catch(function (error) {
      quick.submitting = false;
      var pendingUnknown = error && error.code === 'CONFLICT' && error.fields &&
        error.fields.submit === 'pending_unknown';
      if (error && (error.unknown || pendingUnknown)) {
        lockQuick('issue');
        quickError(error, runQuickIssue);
      } else {
        syncQuickLocks();
        quickError(error, null);
      }
    });
  }

  function submitQuickIssue() {
    if (quick.submitting || quick.issueLocked) return;
    var caps = (quick.data && quick.data.capabilities) || {};
    if (!caps.can_issue || !quick.issueBagId) return;
    var projectInput = q('data-lc-scan-input', 'project');
    var project = projectInput ? String(projectInput.value || '').trim() : '';
    var message = '确认按整袋领用？项目：' + (project || '个人领用') + '。';
    if (!LC.confirmAction(message)) return;
    runQuickIssue();
  }

  function setKindBadge(kind) {
    var badge = slot('kind-badge');
    if (!badge) return;
    badge.textContent = KIND_TEXT[kind] || kind || '—';
    badge.setAttribute('data-tone', kind === 'unknown' ? 'warn' : 'ok');
  }

  function addAction(node) {
    var holder = q('data-lc-actions', 'scan');
    if (holder && node) holder.appendChild(node);
  }

  function addLink(text, href, outline) {
    if (!href) return;
    addAction(LC.el('a', {
      class: 'lc-btn ' + (outline ? 'lc-btn-outline' : 'lc-btn-ghost'),
      href: href,
      text: text
    }));
  }

  function bagsTable(rows, container) {
    var tbody = q('data-lc-rows', container);
    LC.renderRows(tbody, rows || [], function (bag) {
      var tr = LC.el('tr');
      tr.appendChild(LC.el('td', { class: 'lc-mono' }, [
        LC.el('a', { href: LC.urls.bag + bag.id, text: bag.trace_code })
      ]));
      tr.appendChild(LC.el('td', {
        text: [bag.name, bag.mpn, bag.package].filter(Boolean).join(' · ') || '—'
      }));
      tr.appendChild(LC.el('td', { text: LC.fmt.quantity(bag.quantity) }));
      tr.appendChild(LC.el('td', { text: LC.fmt.quantity(bag.available_quantity) }));
      tr.appendChild(LC.el('td', { text: LC.fmt.quantity(bag.outstanding_quantity) }));
      return tr;
    });
    LC.show(q('data-lc-empty', container), !(rows && rows.length));
  }

  function renderBag(data) {
    var bag = data.bag || {};
    setKindBadge('bag');
    setSlot('summary', '袋 ' + bag.trace_code + '：' + (bag.name || '—') +
      '，库位 ' + (bag.location_path || bag.location_code || '—') +
      '，在库 ' + LC.fmt.quantity(bag.quantity) +
      '，可用 ' + LC.fmt.quantity(bag.available_quantity) +
      '，未还 ' + LC.fmt.quantity(bag.outstanding_quantity));
    addLink('打开袋追溯', LC.urls.bag + bag.id, true);
    if (LC.has('can_issue')) {
      addLink('再建一条同料号待入库', LC.urls.receipts + '?tab=prepare&item_key=' +
        encodeURIComponent(bag.item_key || ''));
    }
  }

  function renderLocation(data) {
    var location = data.location || {};
    setKindBadge('location');
    setSlot('summary', '库位 ' + (location.code || '—') + '：' +
      (location.path || location.name || '—') + '。下面是该库位（含子库位）的在库袋。');
    addLink('看库位管理页', LC.urls.locations, true);
    LC.show(q('data-lc-location-bags', 'scan'), true);
    areaLoading('location-bags', true);
    LC.rpc('bags', {
      location_id: location.id,
      has_stock: true,
      limit: LC.limits.pageSize
    }).then(function (result) {
      areaLoading('location-bags', false);
      var rows = (result && result.bags) || [];
      bagsTable(rows, 'location-bags');
      var count = q('data-lc-count', 'location-bags');
      if (count) count.textContent = '本页 ' + rows.length + ' 个袋';
    }).catch(function (err) {
      areaLoading('location-bags', false);
      LC.show(q('data-lc-location-bags', 'scan'), false);
      showError(err, function () { resolve(readRaw()); });
    });
  }

  function renderCandidates(candidates, itemKey) {
    LC.show(q('data-lc-candidates', 'scan'), true);
    var tbody = q('data-lc-rows', 'candidates');
    LC.renderRows(tbody, candidates, function (candidate) {
      var tr = LC.el('tr');
      var radio = LC.el('input', {
        type: 'radio',
        name: 'candidate',
        value: String(candidate.product_template_id),
        'aria-label': '选择档案 ' + candidate.product_template_id
      });
      radio.addEventListener('change', function () {
        var target = q('data-lc-action', 'candidate-receipt');
        if (!target) return;
        target.disabled = false;
        target.setAttribute('data-template-id', String(candidate.product_template_id));
      });
      tr.appendChild(LC.el('td', {}, [radio]));
      tr.appendChild(LC.el('td', { class: 'lc-mono', text: candidate.sn || '—' }));
      tr.appendChild(LC.el('td', { text: candidate.name || '—' }));
      tr.appendChild(LC.el('td', { text: candidate.mpn || '—' }));
      tr.appendChild(LC.el('td', { text: candidate.package || '—' }));
      return tr;
    });
    var button = q('data-lc-action', 'candidate-receipt');
    if (button) {
      button.setAttribute('data-item-key', itemKey || '');
      button.disabled = true;
    }
    setSlot('summary', '同一编号在本地有 ' + candidates.length + ' 个档案：必须在下方表格里选一个，' +
      '系统不会自动选择，避免把新袋绑错档案。');
  }

  function renderItem(data) {
    var material = data.material || {};
    var supplier = data.supplier_metadata || {};
    var kind = data.kind || (supplier.order_no ? 'jlc' : 'lcsc');
    setKindBadge(kind);
    var lines = [];
    lines.push((material.item_key || data.item_key || '—'));
    if (material.name) lines.push(material.name);
    if (material.mpn) lines.push('型号 ' + material.mpn);
    if (material.package) lines.push('封装 ' + material.package);
    if (material.sn) lines.push('SN ' + material.sn);
    lines.push('实验室库存 ' + LC.fmt.quantity(material.lab_quantity) +
      '（袋 ' + (material.bag_count === undefined ? '—' : material.bag_count) + ' 个）');
    if (supplier.order_no || supplier.mpn) {
      lines.push('原厂袋：订单 ' + (supplier.order_no || '—') +
        ' · 型号 ' + (supplier.mpn || '—') +
        ' · 数量 ' + (supplier.quantity === undefined || supplier.quantity === null ? '—' : supplier.quantity));
      if (supplier.is_valid === false) {
        lines.push('原厂袋二维码缺少立创编号，无法直接对应本地档案；请补扫 C 编号标签。');
      }
    }
    setSlot('summary', lines.join('；'));

    if (data.item_key) {
      addLink('去建待入库袋', LC.urls.receipts + '?tab=prepare&item_key=' +
        encodeURIComponent(data.item_key), true);
    }
    if (material.product_template_id) {
      addLink('看该器件实物袋', LC.urls.bags + '?q=' +
        encodeURIComponent(material.mpn || material.name || ''));
    }

    var bags = data.bags || [];
    LC.show(q('data-lc-item-bags', 'scan'), true);
    bagsTable(bags, 'item-bags');
  }

  /* ------------------------------------------------------------------ 解析 */
  function resolve(raw) {
    var value = raw === undefined ? readRaw() : String(raw || '').trim();
    if (!value) {
      areaError('resolve', '请先扫码或粘贴编码。');
      return;
    }
    areaError('resolve', '');
    areaLoading('resolve', true);
    LC.rpc('resolve', { raw: value }).then(function (data) {
      areaLoading('resolve', false);
      clearResultAreas();
      LC.show(q('data-lc-result', 'scan'), true);
      LC.show(q('data-lc-empty', 'result'), false);
      setSlot('raw', data.raw || value);
      setSlot('normalized', data.normalized || '—');
      quick.raw = data.raw || value;
      var kind = data.kind || 'unknown';

      renderScanDetail(data);
      if (kind === 'bag' && data.bag) {
        renderBag(data);
        return;
      }
      if (kind === 'location' && data.location) {
        renderLocation(data);
        return;
      }
      if (data.candidates && data.candidates.length > 1) {
        setKindBadge(kind);
        renderCandidates(data.candidates, data.item_key);
        return;
      }
      if (data.material) {
        renderItem(data);
        return;
      }
      setKindBadge(kind);
      setSlot('summary', '已识别为' + (KIND_TEXT[kind] || kind) + '，但没有对应的本地记录。');
      if (data.item_key) {
        addLink('去建待入库袋', LC.urls.receipts + '?tab=prepare&item_key=' +
          encodeURIComponent(data.item_key), true);
      }
    }).catch(function (err) {
      areaLoading('resolve', false);
      var fields = (err && err.fields) || {};
      if (err && err.code === 'VALIDATION_ERROR' && fields.raw === 'unknown') {
        clearResultAreas();
        LC.show(q('data-lc-empty', 'result'), true);
        areaError('resolve', '');
        notify('无法识别该编码：可识别 LABB: 袋追溯码、LABL: 库位库码、C 开头的立创编号、' +
          '物料 SN（形如 LAB-000123）或立创原厂物料袋二维码。系统不会猜成某个袋。', 'empty');
        return;
      }
      clearResultAreas();
      if (err && err.code === 'PRECONDITION_FAILED') {
        // 典型：扫到本人待入库袋（尚未入库）——明确引导去「扫码上架」
        areaError('resolve', '');
        LC.status.show({
          kind: 'error',
          code: err.code,
          message: err.message || LC.errorText(err)
        });
        LC.show(q('data-lc-result', 'scan'), true);
        setKindBadge('bag');
        setSlot('raw', value);
        setSlot('normalized', '—');
        setSlot('summary', '这是尚未入库（或已取消）的待入库袋：需要到「采购入库 → 扫码上架」确认入库。');
        addLink('去扫码上架', LC.urls.receipts + '?tab=shelve&scan=' +
          encodeURIComponent(value), true);
        return;
      }
      if (err && err.code === 'NOT_FOUND') {
        areaError('resolve', '找不到对应记录：可能已删除或不属于当前公司。');
        return;
      }
      areaError('resolve', '解析失败：' + LC.errorText(err));
      showError(err, function () { resolve(value); });
    });
  }

  /* ------------------------------------------------------------------ 摄像头 */
  function cameraNote(message, kind) {
    var node = q('data-lc-camera-note', 'scan');
    if (!node) return;
    node.textContent = message;
    node.classList.toggle('lc-alert-error', kind === 'error');
  }

  function cameraStatus(message) {
    var node = q('data-lc-camera-status', 'scan');
    if (node) node.textContent = message || '';
  }

  function stopCamera() {
    camera.running = false;
    if (camera.timer) {
      window.clearTimeout(camera.timer);
      camera.timer = 0;
    }
    var video = LC.qs('.lc-camera-video');
    if (video) {
      try { video.pause(); } catch (error) { /* 忽略 */ }
      video.srcObject = null;
    }
    if (camera.stream) {
      try {
        camera.stream.getTracks().forEach(function (track) { track.stop(); });
      } catch (error) { /* 忽略 */ }
      camera.stream = null;
    }
    LC.show(q('data-lc-camera', 'scan'), false);
    var toggle = q('data-lc-action', 'camera-toggle');
    if (toggle) toggle.textContent = '打开摄像头';
  }

  function detectSupported() {
    if (camera.supported !== null) return Promise.resolve(camera.supported);
    if (typeof window.BarcodeDetector !== 'function') {
      camera.supported = false;
      return Promise.resolve(false);
    }
    var formats = window.BarcodeDetector.getSupportedFormats;
    if (typeof formats !== 'function') {
      camera.supported = true;
      return Promise.resolve(true);
    }
    return window.BarcodeDetector.getSupportedFormats().then(function (list) {
      var values = list || [];
      camera.supported = values.indexOf('qr_code') !== -1;
      return camera.supported;
    }).catch(function () {
      camera.supported = false;
      return false;
    });
  }

  function tick() {
    if (!camera.running) return;
    var video = LC.qs('.lc-camera-video');
    if (!video || !camera.detector) return;
    if (video.readyState < 2) {
      camera.timer = window.setTimeout(tick, 300);
      return;
    }
    camera.detector.detect(video).then(function (codes) {
      if (!camera.running) return;
      if (codes && codes.length && codes[0].rawValue) {
        var value = String(codes[0].rawValue).trim();
        stopCamera();
        var input = scanInput();
        if (input && value) input.value = value;
        cameraStatus('已识别：' + value);
        resolve(value);
        return;
      }
      camera.timer = window.setTimeout(tick, 400);
    }).catch(function () {
      if (!camera.running) return;
      camera.timer = window.setTimeout(tick, 800);
    });
  }

  function startCamera() {
    detectSupported().then(function (supported) {
      if (!supported) {
        cameraNote('当前浏览器不支持 BarcodeDetector（或缺少 qr_code 格式），无法用摄像头识码。' +
          '请用扫码枪（键盘输入 + 回车）或手工粘贴编码；也可以到「扫码枪」模式继续。', 'error');
        cameraStatus('');
        return;
      }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        cameraNote('当前页面不是安全来源（需 https 或 localhost），浏览器不提供摄像头能力。' +
          '请用扫码枪或手工粘贴编码。', 'error');
        return;
      }
      LC.show(q('data-lc-camera', 'scan'), true);
      cameraStatus('正在打开摄像头…');
      navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
        .then(function (stream) {
          camera.stream = stream;
          var video = LC.qs('.lc-camera-video');
          if (!video) return;
          video.srcObject = stream;
          var played = video.play();
          if (played && typeof played.catch === 'function') {
            played.catch(function () { /* 自动播放被拒绝时用户仍可手工输入 */ });
          }
          camera.detector = new window.BarcodeDetector({
            formats: ['qr_code', 'code_128', 'ean_13']
          });
          camera.running = true;
          cameraStatus('已打开摄像头，对准二维码；识别到内容会自动解析。');
          var toggle = q('data-lc-action', 'camera-toggle');
          if (toggle) toggle.textContent = '关闭摄像头';
          tick();
        })
        .catch(function (error) {
          LC.show(q('data-lc-camera', 'scan'), false);
          var name = error && error.name ? error.name : '';
          if (name === 'NotAllowedError' || name === 'SecurityError') {
            cameraNote('摄像头权限被拒绝：请在浏览器地址栏重新允许本站使用摄像头，' +
              '或改用扫码枪 / 手工粘贴编码。', 'error');
          } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
            cameraNote('没有找到可用摄像头；请改用扫码枪或手工粘贴编码。', 'error');
          } else {
            cameraNote('摄像头打开失败（' + (name || '未知错误') + '）；请改用扫码枪或手工粘贴编码。', 'error');
          }
          cameraStatus('');
        });
    });
  }

  function toggleCamera() {
    if (camera.running) stopCamera();
    else startCamera();
  }

  /* ------------------------------------------------------------------ 事件 */
  function wireActions(root) {
    LC.on(root, '[data-lc-action]', 'click', function (ev, node) {
      var action = node.getAttribute('data-lc-action');
      if (action === 'resolve') {
        ev.preventDefault();
        resolve(readRaw());
        return;
      }
      if (action === 'camera-toggle') { ev.preventDefault(); toggleCamera(); return; }
      if (action === 'camera-stop') { ev.preventDefault(); stopCamera(); return; }
      if (action === 'quick-return') {
        ev.preventDefault();
        submitQuickReturn();
        return;
      }
      if (action === 'quick-issue') {
        ev.preventDefault();
        submitQuickIssue();
        return;
      }
      if (action === 'candidate-receipt') {
        ev.preventDefault();
        var itemKey = node.getAttribute('data-item-key') || '';
        var templateId = node.getAttribute('data-template-id') || '';
        if (!templateId) {
          notify('请先在表格里选择一个本地档案。');
          return;
        }
        LC.navigate(LC.urls.receipts + '?tab=prepare&item_key=' +
          encodeURIComponent(itemKey) + '&product_template_id=' + encodeURIComponent(templateId));
        return;
      }
    });
  }

  function wireScanInput(root) {
    LC.on(root, '[data-lc-scan]', 'keydown', function (ev) {
      if (ev.key !== 'Enter') return;
      ev.preventDefault();
      resolve(readRaw());
    });
    LC.on(root, '[data-lc-scan-input="return-line"]', 'change', function () {
      syncReturnQty();
    });
    LC.on(root, '[data-lc-scan-input="return-qty"]', 'input', function () {
      syncQuickLocks();
    });
  }

  /* ------------------------------------------------------------------ 初始化 */
  LC.register('scan', function (ctx) {
    var root = ctx.root;
    wireActions(root);
    wireScanInput(root);

    LC.show(q('data-lc-empty', 'result'), true);
    LC.show(q('data-lc-result', 'scan'), false);

    detectSupported().then(function (supported) {
      var toggle = q('data-lc-action', 'camera-toggle');
      if (!supported) {
        if (toggle) {
          toggle.disabled = true;
          toggle.setAttribute('aria-disabled', 'true');
          toggle.textContent = '摄像头不可用';
        }
        cameraNote('当前浏览器不支持 BarcodeDetector，摄像头识码不可用；' +
          '扫码枪（键盘输入 + 回车）与手工粘贴编码可以正常使用。', 'error');
        return;
      }
      cameraNote('摄像头识码已就绪：点「打开摄像头」后对准二维码。' +
        '也可以随时改用扫码枪或手工粘贴（回车即解析）。');
    });

    window.addEventListener('focus', function () {
      var input = scanInput();
      if (input && !camera.running && !input.value) input.focus();
    }, { once: true });

    var raw = ctx.page.query.get('raw') || ctx.page.query.get('scan') || readRaw();
    if (raw) resolve(raw);
  });
})();
