/* ==========================================================================
 * 2D 交互式 BOM（iBOM）查看器（window.LC_IBOM_VIEWER）
 * --------------------------------------------------------------------------
 * 特性：
 *   * 基于 <canvas> 的 60fps 2D 板图渲染：板框（含挖空）、可选铜皮/丝印底图、
 *     器件焊盘（rect/oval/ellipse/polygon + 钻孔）与位号；
 *   * 顶层 / 底层（自动水平镜像）/ 双面视图切换，滚轮缩放，拖拽平移，适应窗口；
 *   * 左侧按「立创编号 + 值 + 封装」分组的 BOM 表，支持搜索、仅看缺料、展开位号；
 *   * 画布 ↔ BOM 双向高亮与平滑对焦；
 *   * 右侧联动 Odoo stock_index（在库可用量、主库位、实物袋追溯码、占用、缺料），
 *     绝不混入供应商库存；
 *   * 「已备料 / 已焊接」进度按 projectId:boardId:ibomSha256 存 localStorage。
 * 安全约束：零 eval、零 innerHTML、零 fetch 直连，SVG 仅通过 DOMParser XML
 * 解析安全几何图元后在 Canvas 绘制。
 * ========================================================================== */
(function () {
  'use strict';

  if (!window.LC) return;

  var STORAGE_PREFIX = 'lc_ibom_progress:';

  function normCode(value) {
    if (!value) return '';
    var text = String(value).trim().toUpperCase().replace(/\s+/g, '');
    var m = /^C0*([0-9]+)$/.exec(text);
    return m ? ('C' + m[1]) : text;
  }

  function showText(value) {
    return value === null || value === undefined || value === '' ? '—' : String(value);
  }

  function qtyText(value) {
    return window.LC.fmt ? window.LC.fmt.quantity(value) : String(value || 0);
  }

  function itemHref(itemKey) {
    var base = (window.LC.urls && window.LC.urls.item) || '/lab/items/';
    return base + encodeURIComponent(String(itemKey)).replace(/%3A/gi, ':');
  }

  function bagHref(bagId) {
    var base = (window.LC.urls && window.LC.urls.bag) || '/lab/bags/';
    return base + encodeURIComponent(String(bagId));
  }

  /* ------------------------------------------------------------- 安全 SVG 解析 */
  var ALLOWED_SVG_TAGS = {
    svg: true, g: true, path: true, circle: true,
    rect: true, polygon: true, polyline: true, line: true
  };

  function parseTransformAttr(attr) {
    if (!attr) return null;
    var mats = [];
    var re = /(matrix|translate|scale|rotate)\s*\(([^)]+)\)/g;
    var match;
    while ((match = re.exec(attr)) !== null) {
      var kind = match[1];
      var nums = match[2].trim().split(/[\s,]+/).map(Number).filter(isFinite);
      if (kind === 'translate' && nums.length >= 1) {
        mats.push([1, 0, 0, 1, nums[0], nums[1] || 0]);
      } else if (kind === 'scale' && nums.length >= 1) {
        mats.push([nums[0], 0, 0, nums.length >= 2 ? nums[1] : nums[0], 0, 0]);
      } else if (kind === 'rotate' && nums.length >= 1) {
        var rad = (nums[0] * Math.PI) / 180;
        var c = Math.cos(rad);
        var s = Math.sin(rad);
        if (nums.length >= 3) {
          var rx = nums[1];
          var ry = nums[2];
          mats.push([c, s, -s, c, rx - c * rx + s * ry, ry - s * rx - c * ry]);
        } else {
          mats.push([c, s, -s, c, 0, 0]);
        }
      } else if (kind === 'matrix' && nums.length === 6) {
        mats.push(nums);
      }
    }
    return mats.length ? mats : null;
  }

  function parsePointsList(raw) {
    if (!raw) return [];
    var nums = String(raw).trim().split(/[\s,]+/).map(Number).filter(isFinite);
    var pts = [];
    for (var i = 0; i + 1 < nums.length; i += 2) {
      pts.push([nums[i], nums[i + 1]]);
    }
    return pts;
  }

  function parseSvgToDrawOps(svgText) {
    if (!svgText || typeof svgText !== 'string' || typeof DOMParser !== 'function') {
      return [];
    }
    var doc;
    try {
      doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
    } catch (err) {
      return [];
    }
    if (!doc || !doc.documentElement || doc.documentElement.nodeName.toLowerCase() !== 'svg') {
      return [];
    }
    var ops = [];

    function walk(node, inherited) {
      if (!node || node.nodeType !== 1) return;
      var tag = node.localName ? node.localName.toLowerCase() : node.nodeName.toLowerCase();
      if (!ALLOWED_SVG_TAGS[tag]) return;

      var style = {
        stroke: node.getAttribute('stroke') || inherited.stroke,
        fill: node.getAttribute('fill') || inherited.fill,
        strokeWidth: parseFloat(node.getAttribute('stroke-width')) || inherited.strokeWidth,
        opacity: node.getAttribute('opacity') !== null
          ? Math.max(0, Math.min(1, parseFloat(node.getAttribute('opacity')) || 1))
          : inherited.opacity,
        cls: node.getAttribute('class') || inherited.cls,
        transforms: inherited.transforms.concat(parseTransformAttr(node.getAttribute('transform')) || [])
      };

      if (tag === 'svg' || tag === 'g') {
        var children = node.children || node.childNodes;
        for (var i = 0; i < children.length; i += 1) {
          walk(children[i], style);
        }
        return;
      }

      var op = {
        tag: tag,
        stroke: style.stroke,
        fill: style.fill,
        strokeWidth: style.strokeWidth,
        opacity: style.opacity,
        cls: style.cls,
        transforms: style.transforms
      };

      if (tag === 'path') {
        var d = node.getAttribute('d') || '';
        if (!d) return;
        op.d = d;
        if (typeof Path2D === 'function') {
          try { op.path2d = new Path2D(d); } catch (e) { op.path2d = null; }
        }
      } else if (tag === 'circle') {
        op.cx = parseFloat(node.getAttribute('cx')) || 0;
        op.cy = parseFloat(node.getAttribute('cy')) || 0;
        op.r = parseFloat(node.getAttribute('r')) || 0;
      } else if (tag === 'rect') {
        op.x = parseFloat(node.getAttribute('x')) || 0;
        op.y = parseFloat(node.getAttribute('y')) || 0;
        op.w = parseFloat(node.getAttribute('width')) || 0;
        op.h = parseFloat(node.getAttribute('height')) || 0;
      } else if (tag === 'line') {
        op.x1 = parseFloat(node.getAttribute('x1')) || 0;
        op.y1 = parseFloat(node.getAttribute('y1')) || 0;
        op.x2 = parseFloat(node.getAttribute('x2')) || 0;
        op.y2 = parseFloat(node.getAttribute('y2')) || 0;
      } else if (tag === 'polygon' || tag === 'polyline') {
        op.points = parsePointsList(node.getAttribute('points'));
      }
      ops.push(op);
    }

    walk(doc.documentElement, {
      stroke: '',
      fill: 'none',
      strokeWidth: 0.15,
      opacity: 1,
      cls: '',
      transforms: []
    });
    return ops;
  }

  /* --------------------------------------------------------------- 主实例 */
  function createViewer() {
    var modal = null;
    var els = {};
    var initialized = false;

    var state = {
      projectId: null,
      board: null,
      ibom: null,
      ibomSha256: '',
      stockIndex: {},
      groups: [],
      groupById: {},
      compByDesignator: {},
      topSurfaceOps: [],
      bottomSurfaceOps: [],
      bounds: { min_x: 0, min_y: 0, max_x: 80, max_y: 50 },
      cx: 40,
      cy: 25,
      viewLayer: 'top', // 'top' | 'bottom' | 'both'
      showSurfaces: true,
      showLabels: true,
      onlyShortage: false,
      searchQuery: '',
      selectedGroupId: null,
      selectedDesignator: null,
      expandedGroups: {},
      progress: { prepped: {}, soldered: {} },
      cam: { scale: 8, panX: 0, panY: 0 },
      cssW: 600,
      cssH: 400,
      hoverCoord: null,
      dragging: false,
      dragMoved: false,
      dragStartX: 0,
      dragStartY: 0,
      panStartX: 0,
      panStartY: 0,
      pointers: {},
      pinch: null,
      pinchUsed: false,
      bomScrollTop: 0,
      animFrame: 0,
      camAnimFrame: 0,
      restoreFocus: null,
      resizeObserver: null
    };

    function bindDom() {
      if (initialized) return;
      modal = document.querySelector('[data-lc-ibom-modal]');
      if (!modal) return;
      initialized = true;

      els = {
        modal: modal,
        title: modal.querySelector('#lc-ibom-viewer-title'),
        meta: modal.querySelector('[data-lc-ibom="meta"]'),
        layerBtns: Array.prototype.slice.call(modal.querySelectorAll('[data-lc-ibom-layer]')),
        toggleSurfaces: modal.querySelector('[data-lc-ibom-toggle="surfaces"]'),
        toggleLabels: modal.querySelector('[data-lc-ibom-toggle="labels"]'),
        search: modal.querySelector('[data-lc-ibom="search"]'),
        filterShortage: modal.querySelector('[data-lc-ibom-filter="shortage"]'),
        progressText: modal.querySelector('[data-lc-ibom="progress-text"]'),
        progressFill: modal.querySelector('[data-lc-ibom="progress-fill"]'),
        bomList: modal.querySelector('[data-lc-ibom="bom-list"]'),
        bomEmpty: modal.querySelector('[data-lc-ibom="bom-empty"]'),
        stage: modal.querySelector('.lc-ibom-stage'),
        canvas: modal.querySelector('[data-lc-ibom="canvas"]'),
        hud: modal.querySelector('[data-lc-ibom="hud"]'),
        inspectorBody: modal.querySelector('[data-lc-ibom="inspector-body"]'),
        workspace: modal.querySelector('.lc-ibom-workspace')
      };

      function setPaneCollapsed(pane, collapsed) {
        var btn = modal.querySelector('[data-lc-ibom-toggle-pane="' + pane + '"]');
        if (btn) btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
        if (els.workspace) {
          els.workspace.classList.toggle('lc-ibom-' + pane + '-collapsed', !!collapsed);
        }
        if (pane === 'bom' && els.bomList) {
          if (collapsed) {
            state.bomScrollTop = els.bomList.scrollTop;
          } else {
            window.requestAnimationFrame(function () {
              if (els.bomList) els.bomList.scrollTop = state.bomScrollTop;
            });
          }
        }
        scheduleDraw();
      }

      // 工具栏事件
      modal.addEventListener('click', function (event) {
        var paneBtn = event.target.closest('[data-lc-ibom-toggle-pane]');
        if (paneBtn) {
          var pane = paneBtn.getAttribute('data-lc-ibom-toggle-pane');
          var wasExpanded = paneBtn.getAttribute('aria-expanded') !== 'false';
          setPaneCollapsed(pane, wasExpanded);
          return;
        }
        var layerBtn = event.target.closest('[data-lc-ibom-layer]');
        if (layerBtn) {
          setViewLayer(layerBtn.getAttribute('data-lc-ibom-layer'));
          return;
        }
        var toggleBtn = event.target.closest('[data-lc-ibom-toggle]');
        if (toggleBtn) {
          var t = toggleBtn.getAttribute('data-lc-ibom-toggle');
          if (t === 'surfaces') {
            state.showSurfaces = !state.showSurfaces;
            toggleBtn.setAttribute('aria-pressed', state.showSurfaces ? 'true' : 'false');
          } else if (t === 'labels') {
            state.showLabels = !state.showLabels;
            toggleBtn.setAttribute('aria-pressed', state.showLabels ? 'true' : 'false');
          }
          scheduleDraw();
          return;
        }
        var filterBtn = event.target.closest('[data-lc-ibom-filter="shortage"]');
        if (filterBtn) {
          state.onlyShortage = !state.onlyShortage;
          filterBtn.setAttribute('aria-pressed', state.onlyShortage ? 'true' : 'false');
          renderBomList({ resetScroll: true });
          return;
        }
        var actionBtn = event.target.closest('[data-lc-ibom-action]');
        if (actionBtn) {
          var action = actionBtn.getAttribute('data-lc-ibom-action');
          if (action === 'close') close();
          else if (action === 'fit') fitToView(true);
          else if (action === 'zoom-in') zoomBy(1.25);
          else if (action === 'zoom-out') zoomBy(0.8);
          else if (action === 'reset-progress') resetProgress();
        }
      });

      if (els.search) {
        els.search.addEventListener('input', function () {
          state.searchQuery = els.search.value.trim().toLowerCase();
          renderBomList({ resetScroll: true });
        });
      }

      if (els.bomList) {
        els.bomList.addEventListener('scroll', function () {
          state.bomScrollTop = els.bomList.scrollTop;
        }, { passive: true });
      }

      document.addEventListener('keydown', function (event) {
        if (event.key === 'Escape' && modal && !modal.hasAttribute('hidden')) {
          event.preventDefault();
          close();
        }
      });

      bindCanvasEvents();
    }

    /* ----------------------------------------------------------- 进度持久化 */
    function storageKey() {
      var pid = state.projectId === null || state.projectId === undefined ? '0' : String(state.projectId);
      var bid = state.board && state.board.board_id ? String(state.board.board_id) : '0';
      var sha = state.ibomSha256 || 'nosha';
      return STORAGE_PREFIX + pid + ':' + bid + ':' + sha;
    }

    function loadProgress() {
      state.progress = { prepped: {}, soldered: {} };
      try {
        var raw = window.localStorage.getItem(storageKey());
        if (!raw) return;
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          if (parsed.prepped && typeof parsed.prepped === 'object') state.progress.prepped = parsed.prepped;
          if (parsed.soldered && typeof parsed.soldered === 'object') state.progress.soldered = parsed.soldered;
        }
      } catch (err) {
        // localStorage 不可用时仅内存维护
      }
    }

    function saveProgress() {
      try {
        window.localStorage.setItem(storageKey(), JSON.stringify(state.progress));
      } catch (err) {
        // 忽略配额或隐私模式异常
      }
    }

    function resetProgress() {
      state.progress = { prepped: {}, soldered: {} };
      saveProgress();
      updateProgressBar();
      syncBomProgressState();
      renderInspector();
      scheduleDraw();
    }

    function toggleDesignatorFlag(designator, kind, checked) {
      if (!designator) return;
      if (checked) state.progress[kind][designator] = true;
      else delete state.progress[kind][designator];
      saveProgress();
      updateProgressBar();
      syncBomProgressState();
      renderInspector();
      scheduleDraw();
    }

    function toggleGroupFlag(groupId, kind, checked) {
      var group = state.groupById[groupId];
      if (!group) return;
      group.components.forEach(function (comp) {
        if (checked) state.progress[kind][comp.designator] = true;
        else delete state.progress[kind][comp.designator];
      });
      saveProgress();
      updateProgressBar();
      syncBomProgressState();
      renderInspector();
      scheduleDraw();
    }

    function syncBomProgressState() {
      if (!els.bomList) return;
      var inputs = els.bomList.querySelectorAll('input[data-lc-ibom-flag]');
      Array.prototype.forEach.call(inputs, function (cb) {
        var kind = cb.getAttribute('data-lc-ibom-flag');
        if (!kind || !state.progress[kind]) return;
        var designator = cb.getAttribute('data-lc-ibom-designator');
        var checked;
        if (designator) {
          checked = !!state.progress[kind][designator];
        } else {
          var group = state.groupById[cb.getAttribute('data-lc-ibom-group-id')];
          if (!group) return;
          var count = 0;
          group.components.forEach(function (comp) {
            if (state.progress[kind][comp.designator]) count += 1;
          });
          checked = count === group.components.length && group.components.length > 0;
          cb.indeterminate = count > 0 && !checked;
        }
        cb.checked = checked;
        var label = cb.parentNode;
        if (label && label.classList) label.classList.toggle('is-checked', checked);
      });
    }

    function updateProgressBar() {
      var comps = (state.ibom && state.ibom.components) || [];
      var total = comps.length;
      var preppedCount = 0;
      var solderedCount = 0;
      comps.forEach(function (c) {
        if (state.progress.prepped[c.designator]) preppedCount += 1;
        if (state.progress.soldered[c.designator]) solderedCount += 1;
      });
      if (els.progressText) {
        els.progressText.textContent = '已备料 ' + preppedCount + '/' + total +
          ' · 已焊接 ' + solderedCount + '/' + total;
      }
      if (els.progressFill) {
        var pct = total > 0 ? Math.round((solderedCount / total) * 100) : 0;
        els.progressFill.style.width = pct + '%';
      }
    }

    /* ----------------------------------------------------------- 分组索引 */
    function buildGroups() {
      state.groups = [];
      state.groupById = {};
      state.compByDesignator = {};

      var comps = (state.ibom && state.ibom.components) || [];
      var buckets = {};
      var order = [];

      comps.forEach(function (comp) {
        state.compByDesignator[comp.designator] = comp;
        var code = normCode(comp.lcsc_code);
        var val = comp.value || '';
        var fp = comp.footprint || '';
        var key = code + '|' + val + '|' + fp;
        if (!buckets[key]) {
          buckets[key] = {
            id: 'grp-' + order.length,
            key: key,
            lcscCode: code,
            value: val,
            footprint: fp,
            components: [],
            designators: []
          };
          order.push(buckets[key]);
        }
        buckets[key].components.push(comp);
        buckets[key].designators.push(comp.designator);
      });

      order.forEach(function (grp) {
        grp.components.sort(function (a, b) {
          return String(a.designator).localeCompare(String(b.designator), 'en', { numeric: true });
        });
        grp.designators = grp.components.map(function (c) { return c.designator; });
        grp.components.forEach(function (c) { c._groupId = grp.id; });
        state.groups.push(grp);
        state.groupById[grp.id] = grp;
      });
    }

    function stockForGroup(group) {
      if (!group || !group.lcscCode) return null;
      return state.stockIndex[group.lcscCode] || null;
    }

    function isTemplateText(value) {
      return /\=\{[\s\S]*\}/.test(String(value || ''));
    }

    function groupDisplayValue(group) {
      if (!group) return '—';
      if (group.value && !isTemplateText(group.value)) return group.value;
      var stock = stockForGroup(group);
      if (stock && stock.name && !isTemplateText(stock.name)) return stock.name;
      return group.lcscCode || group.designators[0] || '—';
    }

    function stockBadgeInfo(stock, lcscCode) {
      if (!lcscCode) return { text: '未编 C 码', tone: '' };
      if (!stock) return { text: '未关联库存', tone: '' };
      if (Number(stock.shortage_qty) > 0) {
        return { text: '缺 ' + qtyText(stock.shortage_qty), tone: 'danger' };
      }
      if (Number(stock.available_qty) > 0) {
        return { text: '在库 ' + qtyText(stock.available_qty), tone: 'success' };
      }
      return { text: '无可用库存', tone: 'warning' };
    }

    function groupMatchesFilter(group) {
      if (state.onlyShortage) {
        var st = stockForGroup(group);
        if (!st || !(Number(st.shortage_qty) > 0)) return false;
      }
      if (!state.searchQuery) return true;
      var q = state.searchQuery;
      if ((group.value || '').toLowerCase().indexOf(q) !== -1) return true;
      if (groupDisplayValue(group).toLowerCase().indexOf(q) !== -1) return true;
      if ((group.footprint || '').toLowerCase().indexOf(q) !== -1) return true;
      if ((group.lcscCode || '').toLowerCase().indexOf(q) !== -1) return true;
      for (var i = 0; i < group.designators.length; i += 1) {
        if (group.designators[i].toLowerCase().indexOf(q) !== -1) return true;
      }
      return false;
    }

    /* ----------------------------------------------------------- 渲染 BOM 表 */
    function renderBomList(options) {
      if (!els.bomList) return;
      var opts = options || {};
      var previousScrollTop = els.bomList.scrollTop;
      window.LC.clear(els.bomList);

      var filtered = state.groups.filter(groupMatchesFilter);
      if (els.bomEmpty) {
        window.LC.show(els.bomEmpty, filtered.length === 0);
      }

      filtered.forEach(function (group) {
        var isSelectedGroup = state.selectedGroupId === group.id;
        var expanded = !!state.expandedGroups[group.id];

        var preppedN = 0;
        var solderedN = 0;
        group.components.forEach(function (c) {
          if (state.progress.prepped[c.designator]) preppedN += 1;
          if (state.progress.soldered[c.designator]) solderedN += 1;
        });
        var allPrepped = preppedN === group.components.length && group.components.length > 0;
        var allSoldered = solderedN === group.components.length && group.components.length > 0;

        var box = window.LC.el('div', {
          class: 'lc-ibom-bom-group' + (isSelectedGroup ? ' is-selected' : ''),
          'data-group-id': group.id,
          role: 'listitem'
        });

        var row = window.LC.el('div', { class: 'lc-ibom-bom-row' });

        // 备 / 焊复选框
        var checks = window.LC.el('div', { class: 'lc-ibom-checks' });
        var prepCb = window.LC.el('input', {
          type: 'checkbox',
          checked: allPrepped,
          'data-lc-ibom-flag': 'prepped',
          'data-lc-ibom-group-id': group.id,
          'aria-label': '已备料 ' + (groupDisplayValue(group) || group.designators.join(','))
        });
        prepCb.indeterminate = preppedN > 0 && !allPrepped;
        prepCb.addEventListener('click', function (e) { e.stopPropagation(); });
        prepCb.addEventListener('change', function () {
          toggleGroupFlag(group.id, 'prepped', prepCb.checked);
        });
        checks.appendChild(window.LC.el('label', {
          class: 'lc-ibom-check-label' + (allPrepped ? ' is-checked' : '')
        }, [prepCb, '备']));

        var soldCb = window.LC.el('input', {
          type: 'checkbox',
          checked: allSoldered,
          'data-lc-ibom-flag': 'soldered',
          'data-lc-ibom-group-id': group.id,
          'aria-label': '已焊接 ' + (groupDisplayValue(group) || group.designators.join(','))
        });
        soldCb.indeterminate = solderedN > 0 && !allSoldered;
        soldCb.addEventListener('click', function (e) { e.stopPropagation(); });
        soldCb.addEventListener('change', function () {
          toggleGroupFlag(group.id, 'soldered', soldCb.checked);
        });
        checks.appendChild(window.LC.el('label', {
          class: 'lc-ibom-check-label' + (allSoldered ? ' is-checked' : '')
        }, [soldCb, '焊']));
        row.appendChild(checks);

        // 主体信息
        var stock = stockForGroup(group);
        var badge = stockBadgeInfo(stock, group.lcscCode);
        var main = window.LC.el('div', { class: 'lc-ibom-bom-main' });
        main.appendChild(window.LC.el('div', { class: 'lc-ibom-bom-top' }, [
          window.LC.el('span', {
            class: 'lc-ibom-bom-val',
            text: groupDisplayValue(group)
          }),
          window.LC.el('span', {
            class: 'lc-ibom-bom-qty',
            text: '×' + group.components.length
          })
        ]));

        var sub = window.LC.el('div', { class: 'lc-ibom-bom-sub' });
        if (group.footprint) sub.appendChild(window.LC.el('span', { text: group.footprint }));
        if (group.lcscCode) sub.appendChild(window.LC.el('span', { class: 'lc-mono', text: group.lcscCode }));
        sub.appendChild(window.LC.el('span', {
          class: 'lc-ibom-pill',
          'data-tone': badge.tone || null,
          text: badge.text
        }));
        main.appendChild(sub);
        main.appendChild(window.LC.el('div', {
          class: 'lc-ibom-bom-sub lc-mono',
          text: group.designators.slice(0, 6).join(', ') +
            (group.designators.length > 6 ? ' +' + (group.designators.length - 6) : '')
        }));
        row.appendChild(main);

        // 展开位号按钮
        var expBtn = window.LC.el('button', {
          type: 'button',
          class: 'lc-ibom-expand-btn',
          'aria-expanded': expanded ? 'true' : 'false',
          'aria-label': '展开或收起位号',
          text: expanded ? '▾' : '▸'
        });
        expBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          state.expandedGroups[group.id] = !state.expandedGroups[group.id];
          renderBomList();
        });
        row.appendChild(expBtn);

        row.addEventListener('click', function () {
          selectGroup(group.id, { focusCanvas: true, scrollBom: false });
        });

        box.appendChild(row);

        if (expanded) {
          var desList = window.LC.el('div', { class: 'lc-ibom-des-list' });
          group.components.forEach(function (comp) {
            var isDesSel = state.selectedDesignator === comp.designator;
            var dItem = window.LC.el('div', {
              class: 'lc-ibom-des-item' + (isDesSel ? ' is-selected' : ''),
              'data-designator': comp.designator
            });
            var left = window.LC.el('div', { class: 'lc-ibom-bom-sub' }, [
              window.LC.el('span', { class: 'lc-ibom-des-name', text: comp.designator }),
              window.LC.el('span', {
                class: 'lc-ibom-pill',
                'data-tone': 'accent',
                text: comp.layer === 'bottom' ? '底层' : '顶层'
              })
            ]);

            var dChecks = window.LC.el('div', { class: 'lc-ibom-checks' });
            var dPrep = window.LC.el('input', {
              type: 'checkbox',
              checked: !!state.progress.prepped[comp.designator],
              'data-lc-ibom-flag': 'prepped',
              'data-lc-ibom-designator': comp.designator,
              'aria-label': comp.designator + ' 已备料'
            });
            dPrep.addEventListener('click', function (e) { e.stopPropagation(); });
            dPrep.addEventListener('change', function () {
              toggleDesignatorFlag(comp.designator, 'prepped', dPrep.checked);
            });
            dChecks.appendChild(window.LC.el('label', {
              class: 'lc-ibom-check-label' + (dPrep.checked ? ' is-checked' : '')
            }, [dPrep, '备']));

            var dSold = window.LC.el('input', {
              type: 'checkbox',
              checked: !!state.progress.soldered[comp.designator],
              'data-lc-ibom-flag': 'soldered',
              'data-lc-ibom-designator': comp.designator,
              'aria-label': comp.designator + ' 已焊接'
            });
            dSold.addEventListener('click', function (e) { e.stopPropagation(); });
            dSold.addEventListener('change', function () {
              toggleDesignatorFlag(comp.designator, 'soldered', dSold.checked);
            });
            dChecks.appendChild(window.LC.el('label', {
              class: 'lc-ibom-check-label' + (dSold.checked ? ' is-checked' : '')
            }, [dSold, '焊']));

            dItem.appendChild(left);
            dItem.appendChild(dChecks);
            dItem.addEventListener('click', function (e) {
              e.stopPropagation();
              selectComponent(comp.designator, { focusCanvas: true, scrollBom: false });
            });
            desList.appendChild(dItem);
          });
          box.appendChild(desList);
        }

        els.bomList.appendChild(box);
      });

      if (opts.resetScroll) {
        els.bomList.scrollTop = 0;
      } else if (previousScrollTop > 0) {
        els.bomList.scrollTop = previousScrollTop;
      }
    }

    function scrollBomToGroup(groupId) {
      if (!els.bomList || !groupId) return;
      var node = els.bomList.querySelector('[data-group-id="' + groupId + '"]');
      if (node && typeof node.scrollIntoView === 'function') {
        try {
          node.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        } catch (err) {
          node.scrollIntoView(false);
        }
      }
    }

    /* ------------------------------------------------------- 右侧实时库存面板 */
    function renderInspector() {
      if (!els.inspectorBody) return;
      window.LC.clear(els.inspectorBody);

      var group = state.selectedGroupId ? state.groupById[state.selectedGroupId] : null;
      if (!group) {
        els.inspectorBody.appendChild(window.LC.el('p', {
          class: 'lc-hint',
          text: '点击左侧 BOM 行或画布焊盘，查看该器件的实验室实时库存、主库位、实物袋追溯码与缺料情况。'
        }));
        return;
      }

      // 1. 器件信息卡
      var infoCard = window.LC.el('div', { class: 'lc-ibom-inv-card' });
      infoCard.appendChild(window.LC.el('strong', {
        text: (groupDisplayValue(group) || '未命名器件') + (group.footprint ? ' · ' + group.footprint : '')
      }));
      var kv = window.LC.el('dl', { class: 'lc-proj-board-meta' });
      kv.appendChild(window.LC.el('dt', { text: '立创编号' }));
      kv.appendChild(window.LC.el('dd', { class: 'lc-mono', text: group.lcscCode || '未填写' }));
      kv.appendChild(window.LC.el('dt', { text: '位号（' + group.components.length + ' 颗）' }));
      kv.appendChild(window.LC.el('dd', { class: 'lc-mono', text: group.designators.join(', ') }));
      if (state.selectedDesignator && state.compByDesignator[state.selectedDesignator]) {
        var sc = state.compByDesignator[state.selectedDesignator];
        kv.appendChild(window.LC.el('dt', { text: '当前选中位号' }));
        kv.appendChild(window.LC.el('dd', {
          class: 'lc-mono',
          text: sc.designator + ' (' + (sc.layer === 'bottom' ? '底层' : '顶层') + ')'
        }));
      }
      infoCard.appendChild(kv);
      els.inspectorBody.appendChild(infoCard);

      // 2. Odoo 实时库存联查卡
      var stockCard = window.LC.el('div', { class: 'lc-ibom-inv-card' });
      stockCard.appendChild(window.LC.el('strong', { text: '实验室实时库存（Odoo）' }));

      if (!group.lcscCode) {
        stockCard.appendChild(window.LC.el('p', {
          class: 'lc-hint',
          text: '该组器件未标注立创 C 编号，无法自动匹配实验室物料档案。'
        }));
      } else {
        var stock = stockForGroup(group);
        if (!stock) {
          stockCard.appendChild(window.LC.el('p', {
            class: 'lc-hint',
            text: '本地未查询到 ' + group.lcscCode + ' 的库存记录。'
          }));
        } else {
          if (stock.name) {
            stockCard.appendChild(window.LC.el('div', { class: 'lc-proj-sub', text: stock.name }));
          }
          var kpis = window.LC.el('div', { class: 'lc-ibom-kpis' });
          kpis.appendChild(makeKpi('可用库存', qtyText(stock.available_qty),
            Number(stock.available_qty) > 0 ? 'success' : 'warning'));
          kpis.appendChild(makeKpi('主库位', stock.primary_location_code || stock.primary_location_name || '—'));
          kpis.appendChild(makeKpi('项目占用', qtyText(stock.occupied_qty)));
          kpis.appendChild(makeKpi('项目缺料', qtyText(stock.shortage_qty),
            Number(stock.shortage_qty) > 0 ? 'danger' : 'success'));
          stockCard.appendChild(kpis);

          if (stock.primary_location_name) {
            stockCard.appendChild(window.LC.el('div', {
              class: 'lc-proj-sub',
              text: '主库位名称：' + stock.primary_location_name
            }));
          }

          var bags = Array.isArray(stock.bags) ? stock.bags : [];
          stockCard.appendChild(window.LC.el('div', {
            class: 'lc-proj-sub',
            text: '在库实物袋（' + bags.length + ' 袋）'
          }));
          if (bags.length) {
            var bagList = window.LC.el('div', { class: 'lc-ibom-bags' });
            bags.forEach(function (bag) {
              var bRow = window.LC.el('div', { class: 'lc-ibom-bag-row' });
              var label = bag.trace_code || ('#' + String(bag.bag_id || ''));
              if (bag.bag_id) {
                bRow.appendChild(window.LC.el('a', {
                  class: 'lc-ibom-bag-link',
                  href: bagHref(bag.bag_id),
                  target: '_blank',
                  rel: 'noopener noreferrer',
                  text: label
                }));
              } else {
                bRow.appendChild(window.LC.el('span', { class: 'lc-mono', text: label }));
              }
              bRow.appendChild(window.LC.el('span', {
                class: 'lc-mono',
                text: qtyText(bag.qty) + (bag.location_code ? ' · ' + bag.location_code : '')
              }));
              bagList.appendChild(bRow);
            });
            stockCard.appendChild(bagList);
          } else {
            stockCard.appendChild(window.LC.el('p', {
              class: 'lc-hint',
              text: '当前没有在库实物袋。'
            }));
          }

          if (stock.item_key) {
            stockCard.appendChild(window.LC.el('a', {
              class: 'lc-btn lc-btn-outline',
              href: itemHref(stock.item_key),
              target: '_blank',
              rel: 'noopener noreferrer',
              text: '查看器件详情'
            }));
          }
        }
      }

      stockCard.appendChild(window.LC.el('p', {
        class: 'lc-hint',
        text: '数据来自实验室实物台账与库位可用库存，不含立创商城现货。'
      }));
      els.inspectorBody.appendChild(stockCard);
    }

    function makeKpi(label, value, tone) {
      var valStyle = tone === 'danger' ? 'var(--red)'
        : (tone === 'success' ? 'var(--success)'
          : (tone === 'warning' ? 'var(--gold)' : 'var(--text)'));
      var valEl = window.LC.el('span', { class: 'lc-ibom-kpi-val', text: value });
      valEl.style.color = valStyle;
      return window.LC.el('div', { class: 'lc-ibom-kpi' }, [
        window.LC.el('span', { class: 'lc-ibom-kpi-label', text: label }),
        valEl
      ]);
    }

    /* ----------------------------------------------------------- 选择与对焦 */
    function isHighlighted(comp) {
      if (state.selectedDesignator) {
        return comp.designator === state.selectedDesignator;
      }
      if (state.selectedGroupId) {
        return comp._groupId === state.selectedGroupId;
      }
      return false;
    }

    function selectGroup(groupId, options) {
      var opts = options || {};
      var group = state.groupById[groupId];
      if (!group) return;
      state.selectedGroupId = groupId;
      state.selectedDesignator = null;
      renderBomList();
      renderInspector();
      if (opts.scrollBom) scrollBomToGroup(groupId);
      if (opts.focusCanvas) focusComponents(group.components);
      else scheduleDraw();
    }

    function selectComponent(designator, options) {
      var opts = options || {};
      var comp = state.compByDesignator[designator];
      if (!comp) return;
      state.selectedDesignator = designator;
      state.selectedGroupId = comp._groupId;
      if (opts.scrollBom && comp._groupId) {
        state.expandedGroups[comp._groupId] = true;
      }
      renderBomList();
      renderInspector();
      if (opts.scrollBom && comp._groupId) scrollBomToGroup(comp._groupId);
      if (opts.focusCanvas) focusComponents([comp]);
      else scheduleDraw();
    }

    function setViewLayer(layer) {
      if (layer !== 'top' && layer !== 'bottom' && layer !== 'both') return;
      state.viewLayer = layer;
      (els.layerBtns || []).forEach(function (btn) {
        var active = btn.getAttribute('data-lc-ibom-layer') === layer;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      updateHud();
      scheduleDraw();
    }

    /* ----------------------------------------------------------- 相机与坐标 */
    function syncCanvasSize() {
      if (!els.canvas || !els.stage) return;
      var rect = els.stage.getBoundingClientRect();
      var w = Math.max(120, Math.floor(rect.width));
      var h = Math.max(120, Math.floor(rect.height));
      var dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      state.cssW = w;
      state.cssH = h;
      els.canvas.width = Math.floor(w * dpr);
      els.canvas.height = Math.floor(h * dpr);
      scheduleDraw();
    }

    function fitToView(animate) {
      var bw = Math.max(2, state.bounds.max_x - state.bounds.min_x);
      var bh = Math.max(2, state.bounds.max_y - state.bounds.min_y);
      var padPx = 28;
      var availW = Math.max(40, state.cssW - padPx * 2);
      var availH = Math.max(40, state.cssH - padPx * 2);
      var targetScale = Math.max(0.5, Math.min(120, Math.min(availW / bw, availH / bh)));
      if (animate) animateCameraTo(targetScale, 0, 0);
      else {
        state.cam.scale = targetScale;
        state.cam.panX = 0;
        state.cam.panY = 0;
        updateHud();
        scheduleDraw();
      }
    }

    function focusComponents(comps) {
      if (!comps || !comps.length) {
        scheduleDraw();
        return;
      }
      // 自动切到器件所在面（仅当当前面完全看不到时）
      if (state.viewLayer !== 'both') {
        var hasOnCurrent = comps.some(function (c) { return c.layer === state.viewLayer; });
        if (!hasOnCurrent) {
          setViewLayer(comps[0].layer === 'bottom' ? 'bottom' : 'top');
        }
      }

      var minX = Infinity;
      var minY = Infinity;
      var maxX = -Infinity;
      var maxY = -Infinity;
      comps.forEach(function (comp) {
        minX = Math.min(minX, comp.x - 1.5);
        maxX = Math.max(maxX, comp.x + 1.5);
        minY = Math.min(minY, comp.y - 1.5);
        maxY = Math.max(maxY, comp.y + 1.5);
        (comp.pads || []).forEach(function (p) {
          var r = Math.max(p.width || 0.5, p.height || 0.5) / 2 + 0.8;
          minX = Math.min(minX, p.x - r);
          maxX = Math.max(maxX, p.x + r);
          minY = Math.min(minY, p.y - r);
          maxY = Math.max(maxY, p.y + r);
        });
      });

      var midX = (minX + maxX) / 2;
      var midY = (minY + maxY) / 2;
      var wxEff = state.viewLayer === 'bottom' ? (2 * state.cx - midX) : midX;

      var spanW = Math.max(4, maxX - minX);
      var spanH = Math.max(4, maxY - minY);
      var idealScale = Math.min(state.cssW * 0.6 / spanW, state.cssH * 0.6 / spanH);
      var targetScale = Math.max(state.cam.scale, Math.min(45, Math.max(6, idealScale)));
      var targetPanX = -(wxEff - state.cx) * targetScale;
      var targetPanY = (midY - state.cy) * targetScale;

      animateCameraTo(targetScale, targetPanX, targetPanY);
    }

    function animateCameraTo(targetScale, targetPanX, targetPanY) {
      if (state.camAnimFrame) window.cancelAnimationFrame(state.camAnimFrame);
      var startScale = state.cam.scale;
      var startPanX = state.cam.panX;
      var startPanY = state.cam.panY;
      var t0 = performance.now();
      var duration = 220;

      function step(now) {
        var u = Math.min(1, (now - t0) / duration);
        var ease = 1 - Math.pow(1 - u, 3);
        state.cam.scale = startScale + (targetScale - startScale) * ease;
        state.cam.panX = startPanX + (targetPanX - startPanX) * ease;
        state.cam.panY = startPanY + (targetPanY - startPanY) * ease;
        updateHud();
        drawNow();
        if (u < 1) {
          state.camAnimFrame = window.requestAnimationFrame(step);
        } else {
          state.camAnimFrame = 0;
        }
      }
      state.camAnimFrame = window.requestAnimationFrame(step);
    }

    function zoomBy(factor, anchorX, anchorY) {
      var ax = anchorX === undefined ? state.cssW / 2 : anchorX;
      var ay = anchorY === undefined ? state.cssH / 2 : anchorY;
      var nextScale = Math.max(0.4, Math.min(200, state.cam.scale * factor));
      var ratio = nextScale / state.cam.scale;
      state.cam.panX = ax - state.cssW / 2 - (ax - state.cssW / 2 - state.cam.panX) * ratio;
      state.cam.panY = ay - state.cssH / 2 - (ay - state.cssH / 2 - state.cam.panY) * ratio;
      state.cam.scale = nextScale;
      updateHud();
      scheduleDraw();
    }

    function worldToScreen(wx, wy) {
      var wxEff = state.viewLayer === 'bottom' ? (2 * state.cx - wx) : wx;
      return {
        x: state.cssW / 2 + state.cam.panX + (wxEff - state.cx) * state.cam.scale,
        y: state.cssH / 2 + state.cam.panY - (wy - state.cy) * state.cam.scale
      };
    }

    function screenToWorld(sx, sy) {
      var wxEff = state.cx + (sx - state.cssW / 2 - state.cam.panX) / state.cam.scale;
      var wx = state.viewLayer === 'bottom' ? (2 * state.cx - wxEff) : wxEff;
      var wy = state.cy - (sy - state.cssH / 2 - state.cam.panY) / state.cam.scale;
      return { x: wx, y: wy };
    }

    /* ----------------------------------------------------------- 拾取命中测试 */
    function pointInPad(wx, wy, pad, slopMm) {
      var dx = wx - pad.x;
      var dy = wy - pad.y;
      var ang = -((pad.rotation || 0) * Math.PI) / 180;
      var cosA = Math.cos(ang);
      var sinA = Math.sin(ang);
      var lx = dx * cosA - dy * sinA;
      var ly = dx * sinA + dy * cosA;

      if (pad.shape === 'polygon' && Array.isArray(pad.points) && pad.points.length >= 3) {
        var inside = false;
        for (var i = 0, j = pad.points.length - 1; i < pad.points.length; j = i++) {
          var xi = pad.points[i][0];
          var yi = pad.points[i][1];
          var xj = pad.points[j][0];
          var yj = pad.points[j][1];
          var intersect = ((yi > ly) !== (yj > ly)) &&
            (lx < ((xj - xi) * (ly - yi)) / ((yj - yi) || 1e-9) + xi);
          if (intersect) inside = !inside;
        }
        return inside;
      }

      var hw = (pad.width || 0.4) / 2 + slopMm;
      var hh = (pad.height || 0.4) / 2 + slopMm;
      if (pad.shape === 'ellipse') {
        return (lx * lx) / (hw * hw) + (ly * ly) / (hh * hh) <= 1;
      }
      return Math.abs(lx) <= hw && Math.abs(ly) <= hh;
    }

    function hitTestAtScreen(sx, sy) {
      var wPt = screenToWorld(sx, sy);
      var slopMm = Math.max(0.25, 5 / state.cam.scale);
      var comps = (state.ibom && state.ibom.components) || [];

      var preferred = [];
      var secondary = [];
      comps.forEach(function (comp) {
        if (state.viewLayer === 'top' && comp.layer !== 'top') secondary.push(comp);
        else if (state.viewLayer === 'bottom' && comp.layer !== 'bottom') secondary.push(comp);
        else preferred.push(comp);
      });

      function checkList(list) {
        for (var i = 0; i < list.length; i += 1) {
          var comp = list[i];
          var pads = comp.pads || [];
          for (var p = 0; p < pads.length; p += 1) {
            if (pointInPad(wPt.x, wPt.y, pads[p], slopMm)) return comp;
          }
        }
        for (var j = 0; j < list.length; j += 1) {
          var c = list[j];
          var dist = Math.hypot(wPt.x - c.x, wPt.y - c.y);
          if (dist <= Math.max(0.9, slopMm * 2)) return c;
        }
        return null;
      }

      return checkList(preferred) || (state.viewLayer === 'both' ? checkList(secondary) : null);
    }

    /* ----------------------------------------------------------- 画布交互 */
    function bindCanvasEvents() {
      var canvas = els.canvas;
      if (!canvas) return;

      canvas.addEventListener('wheel', function (event) {
        event.preventDefault();
        var rect = canvas.getBoundingClientRect();
        var sx = event.clientX - rect.left;
        var sy = event.clientY - rect.top;
        var factor = event.deltaY < 0 ? 1.18 : 0.85;
        zoomBy(factor, sx, sy);
      }, { passive: false });

      function activePointers() {
        return Object.keys(state.pointers).map(function (key) {
          return state.pointers[key];
        });
      }

      function startPinch() {
        var points = activePointers();
        if (points.length < 2) return;
        var dx = points[0].x - points[1].x;
        var dy = points[0].y - points[1].y;
        state.pinch = {
          lastDist: Math.hypot(dx, dy),
          lastMid: {
            x: (points[0].x + points[1].x) / 2,
            y: (points[0].y + points[1].y) / 2
          }
        };
        state.dragging = false;
        state.dragMoved = true;
        state.pinchUsed = true;
        canvas.classList.remove('is-dragging');
      }

      function trackPointer(event) {
        state.pointers[String(event.pointerId)] = {
          x: event.clientX, y: event.clientY
        };
      }

      function forgetPointer(event) {
        delete state.pointers[String(event.pointerId)];
      }

      canvas.addEventListener('pointerdown', function (event) {
        if (event.button !== 0 && event.pointerType === 'mouse') return;
        if (event.pointerType === 'touch') event.preventDefault();
        if (state.camAnimFrame) {
          window.cancelAnimationFrame(state.camAnimFrame);
          state.camAnimFrame = 0;
        }
        trackPointer(event);
        if (canvas.setPointerCapture) {
          try { canvas.setPointerCapture(event.pointerId); } catch (e) { /* 忽略 */ }
        }
        if (activePointers().length >= 2) {
          startPinch();
          return;
        }
        state.pinch = null;
        state.pinchUsed = false;
        state.dragging = true;
        state.dragMoved = false;
        state.dragStartX = event.clientX;
        state.dragStartY = event.clientY;
        state.panStartX = state.cam.panX;
        state.panStartY = state.cam.panY;
        canvas.classList.add('is-dragging');
      });

      canvas.addEventListener('pointermove', function (event) {
        if (Object.prototype.hasOwnProperty.call(state.pointers, String(event.pointerId))) {
          trackPointer(event);
        }
        var rect = canvas.getBoundingClientRect();
        var sx = event.clientX - rect.left;
        var sy = event.clientY - rect.top;
        state.hoverCoord = screenToWorld(sx, sy);

        if (state.pinch) {
          var points = activePointers();
          if (points.length >= 2) {
            var pdx = points[0].x - points[1].x;
            var pdy = points[0].y - points[1].y;
            var dist = Math.hypot(pdx, pdy);
            var mid = {
              x: (points[0].x + points[1].x) / 2,
              y: (points[0].y + points[1].y) / 2
            };
            if (dist > 0 && state.pinch.lastDist > 0) {
              var factor = dist / state.pinch.lastDist;
              var midLocal = { x: mid.x - rect.left, y: mid.y - rect.top };
              zoomBy(factor, midLocal.x, midLocal.y);
              state.cam.panX += mid.x - state.pinch.lastMid.x;
              state.cam.panY += mid.y - state.pinch.lastMid.y;
              scheduleDraw();
            }
            state.pinch.lastDist = dist;
            state.pinch.lastMid = mid;
          }
        } else if (state.dragging) {
          var dx = event.clientX - state.dragStartX;
          var dy = event.clientY - state.dragStartY;
          if (Math.hypot(dx, dy) > 4) state.dragMoved = true;
          state.cam.panX = state.panStartX + dx;
          state.cam.panY = state.panStartY + dy;
          scheduleDraw();
        }
        updateHud();
      });

      function endPointer(event) {
        forgetPointer(event);
        var remaining = activePointers().length;
        if (state.pinch) {
          if (remaining < 2) {
            state.pinch = null;
            state.dragging = false;
            canvas.classList.remove('is-dragging');
          }
          if (remaining === 0) state.pinchUsed = false;
          return;
        }
        if (!state.dragging) {
          if (remaining === 0) state.pinchUsed = false;
          return;
        }
        var moved = state.dragMoved;
        state.dragging = false;
        canvas.classList.remove('is-dragging');
        if (!moved && !state.pinchUsed && event) {
          var rect = canvas.getBoundingClientRect();
          var hit = hitTestAtScreen(event.clientX - rect.left, event.clientY - rect.top);
          if (hit) {
            selectComponent(hit.designator, { focusCanvas: false, scrollBom: true });
          } else {
            state.selectedDesignator = null;
            state.selectedGroupId = null;
            renderBomList();
            renderInspector();
            scheduleDraw();
          }
        }
        if (remaining === 0) state.pinchUsed = false;
      }

      canvas.addEventListener('pointerup', endPointer);
      canvas.addEventListener('pointercancel', function (event) {
        forgetPointer(event);
        if (activePointers().length < 2) state.pinch = null;
        state.dragging = false;
        canvas.classList.remove('is-dragging');
        if (activePointers().length === 0) state.pinchUsed = false;
      });
      canvas.addEventListener('pointerleave', function () {
        state.hoverCoord = null;
        updateHud();
      });
    }

    function updateHud() {
      if (!els.hud) return;
      var layerLabel = state.viewLayer === 'bottom' ? '底层（水平镜像）'
        : (state.viewLayer === 'both' ? '双面' : '顶层');
      var zoomPct = Math.round((state.cam.scale / 8) * 100);
      var coordTxt = state.hoverCoord
        ? ('X ' + state.hoverCoord.x.toFixed(2) + ' mm · Y ' + state.hoverCoord.y.toFixed(2) + ' mm')
        : 'X — · Y —';
      els.hud.textContent = layerLabel + ' · ' + zoomPct + '% · ' + coordTxt;
    }

    /* ----------------------------------------------------------- 2D 绘制 */
    function scheduleDraw() {
      if (state.animFrame) return;
      state.animFrame = window.requestAnimationFrame(function () {
        state.animFrame = 0;
        drawNow();
      });
    }

    function drawSurfaceOps(ctx, ops, alpha) {
      if (!ops || !ops.length) return;
      ctx.save();
      for (var i = 0; i < ops.length; i += 1) {
        var op = ops[i];
        ctx.save();
        ctx.globalAlpha = alpha * op.opacity;
        if (op.transforms && op.transforms.length) {
          for (var t = 0; t < op.transforms.length; t += 1) {
            var m = op.transforms[t];
            ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
          }
        }
        var hasStroke = op.stroke && op.stroke !== 'none';
        var hasFill = op.fill && op.fill !== 'none';
        if (hasStroke) {
          ctx.strokeStyle = op.stroke;
          ctx.lineWidth = Math.max(op.strokeWidth || 0.12, 0.9 / state.cam.scale);
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
        }
        if (hasFill) ctx.fillStyle = op.fill;

        if (op.tag === 'path' && op.path2d) {
          if (hasFill) ctx.fill(op.path2d);
          if (hasStroke) ctx.stroke(op.path2d);
        } else if (op.tag === 'circle') {
          ctx.beginPath();
          ctx.arc(op.cx, op.cy, op.r, 0, Math.PI * 2);
          if (hasFill) ctx.fill();
          if (hasStroke) ctx.stroke();
        } else if (op.tag === 'rect') {
          if (hasFill) ctx.fillRect(op.x, op.y, op.w, op.h);
          if (hasStroke) ctx.strokeRect(op.x, op.y, op.w, op.h);
        } else if (op.tag === 'line') {
          ctx.beginPath();
          ctx.moveTo(op.x1, op.y1);
          ctx.lineTo(op.x2, op.y2);
          if (hasStroke) ctx.stroke();
        } else if ((op.tag === 'polygon' || op.tag === 'polyline') && op.points && op.points.length) {
          ctx.beginPath();
          ctx.moveTo(op.points[0][0], op.points[0][1]);
          for (var p = 1; p < op.points.length; p += 1) {
            ctx.lineTo(op.points[p][0], op.points[p][1]);
          }
          if (op.tag === 'polygon') ctx.closePath();
          if (hasFill && op.tag === 'polygon') ctx.fill();
          if (hasStroke) ctx.stroke();
        }
        ctx.restore();
      }
      ctx.restore();
    }

    function traceRoundedRect(ctx, x, y, w, h, r) {
      var rad = Math.min(r, w / 2, h / 2);
      ctx.beginPath();
      ctx.moveTo(x + rad, y);
      ctx.lineTo(x + w - rad, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
      ctx.lineTo(x + w, y + h - rad);
      ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
      ctx.lineTo(x + rad, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
      ctx.lineTo(x, y + rad);
      ctx.quadraticCurveTo(x, y, x + rad, y);
      ctx.closePath();
    }

    function drawPad(ctx, pad, fillStyle, strokeStyle, highlighted) {
      ctx.save();
      ctx.translate(pad.x, pad.y);
      ctx.rotate(((pad.rotation || 0) * Math.PI) / 180);

      var w = Math.max(0.12, pad.width || 0.4);
      var h = Math.max(0.12, pad.height || 0.4);

      if (pad.shape === 'polygon' && Array.isArray(pad.points) && pad.points.length >= 3) {
        ctx.beginPath();
        ctx.moveTo(pad.points[0][0], pad.points[0][1]);
        for (var i = 1; i < pad.points.length; i += 1) {
          ctx.lineTo(pad.points[i][0], pad.points[i][1]);
        }
        ctx.closePath();
      } else if (pad.shape === 'ellipse') {
        ctx.beginPath();
        ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
      } else if (pad.shape === 'oval') {
        traceRoundedRect(ctx, -w / 2, -h / 2, w, h, Math.min(w, h) / 2);
      } else {
        ctx.beginPath();
        ctx.rect(-w / 2, -h / 2, w, h);
      }

      ctx.fillStyle = fillStyle;
      ctx.fill();
      if (strokeStyle) {
        ctx.strokeStyle = strokeStyle;
        ctx.lineWidth = (highlighted ? 2.2 : 1) / state.cam.scale;
        ctx.stroke();
      }

      if (pad.hole && pad.hole > 0) {
        ctx.beginPath();
        ctx.arc(0, 0, pad.hole / 2, 0, Math.PI * 2);
        ctx.fillStyle = '#070809';
        ctx.fill();
      }
      ctx.restore();
    }

    function drawNow() {
      if (!els.canvas || !state.ibom) return;
      var ctx = els.canvas.getContext('2d');
      if (!ctx) return;

      var dpr = els.canvas.width / Math.max(1, state.cssW);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#070809';
      ctx.fillRect(0, 0, state.cssW, state.cssH);

      var mirrorX = state.viewLayer === 'bottom';
      ctx.save();
      ctx.translate(state.cssW / 2 + state.cam.panX, state.cssH / 2 + state.cam.panY);
      ctx.scale(mirrorX ? -state.cam.scale : state.cam.scale, -state.cam.scale);
      ctx.translate(-state.cx, -state.cy);

      // 1. 板框（含挖空 evenodd）
      var outline = state.ibom.outline || [];
      if (outline.length) {
        ctx.beginPath();
        outline.forEach(function (ring) {
          if (!ring || ring.length < 3) return;
          ctx.moveTo(ring[0][0], ring[0][1]);
          for (var i = 1; i < ring.length; i += 1) {
            ctx.lineTo(ring[i][0], ring[i][1]);
          }
          ctx.closePath();
        });
        ctx.fillStyle = '#11161c';
        ctx.fill('evenodd');
        ctx.strokeStyle = '#d9b46a';
        ctx.lineWidth = Math.max(0.15, 1.4 / state.cam.scale);
        ctx.stroke();
      }

      // 2. 铜皮/丝印底图 SVG
      if (state.showSurfaces) {
        if (state.viewLayer === 'top') {
          drawSurfaceOps(ctx, state.topSurfaceOps, 0.72);
        } else if (state.viewLayer === 'bottom') {
          drawSurfaceOps(ctx, state.bottomSurfaceOps, 0.72);
        } else {
          drawSurfaceOps(ctx, state.bottomSurfaceOps, 0.28);
          drawSurfaceOps(ctx, state.topSurfaceOps, 0.65);
        }
      }

      // 3. 器件框与焊盘分层（先画背面，再画正面，最后画高亮）
      var comps = state.ibom.components || [];
      var backComps = [];
      var frontComps = [];
      var hiComps = [];

      comps.forEach(function (comp) {
        if (isHighlighted(comp)) {
          hiComps.push(comp);
          return;
        }
        if (state.viewLayer === 'top') {
          if (comp.layer === 'top') frontComps.push(comp);
          else backComps.push(comp);
        } else if (state.viewLayer === 'bottom') {
          if (comp.layer === 'bottom') frontComps.push(comp);
          else backComps.push(comp);
        } else {
          if (comp.layer === 'bottom') backComps.push(comp);
          else frontComps.push(comp);
        }
      });

      function renderComponentLayer(list, dimmed, highlighted) {
        list.forEach(function (comp) {
          var soldered = !!state.progress.soldered[comp.designator];
          var prepped = !!state.progress.prepped[comp.designator];
          var pads = comp.pads || [];

          // 器件外框（由焊盘外接矩形估算）
          if (pads.length) {
            var bx0 = Infinity;
            var by0 = Infinity;
            var bx1 = -Infinity;
            var by1 = -Infinity;
            pads.forEach(function (p) {
              var rw = (p.width || 0.4) / 2 + 0.15;
              var rh = (p.height || 0.4) / 2 + 0.15;
              bx0 = Math.min(bx0, p.x - rw);
              by0 = Math.min(by0, p.y - rh);
              bx1 = Math.max(bx1, p.x + rw);
              by1 = Math.max(by1, p.y + rh);
            });
            ctx.strokeStyle = highlighted ? '#c9ff3f'
              : (soldered ? 'rgba(127, 231, 176, 0.7)'
                : (prepped ? 'rgba(217, 180, 106, 0.55)'
                  : (dimmed ? 'rgba(242, 244, 238, 0.10)' : 'rgba(242, 244, 238, 0.28)')));
            ctx.lineWidth = (highlighted ? 2.0 : 1.0) / state.cam.scale;
            ctx.strokeRect(bx0, by0, bx1 - bx0, by1 - by0);
          }

          pads.forEach(function (pad) {
            var fill;
            var stroke = null;
            if (highlighted) {
              fill = '#c9ff3f';
              stroke = '#f2f4ee';
            } else if (dimmed) {
              fill = 'rgba(154, 161, 153, 0.22)';
            } else if (soldered) {
              fill = '#7fe7b0';
              stroke = 'rgba(10, 13, 6, 0.7)';
            } else if (pad.layer === 'multi' || pad.hole > 0) {
              fill = '#d9b46a';
            } else if (pad.layer === 'bottom') {
              fill = '#5aa9e6';
            } else {
              fill = '#d46a4e';
            }
            drawPad(ctx, pad, fill, stroke, highlighted);
          });
        });
      }

      if (state.viewLayer === 'both') {
        renderComponentLayer(backComps, false, false);
        renderComponentLayer(frontComps, false, false);
      } else {
        renderComponentLayer(backComps, true, false);
        renderComponentLayer(frontComps, false, false);
      }
      renderComponentLayer(hiComps, false, true);

      ctx.restore();

      // 4. 屏幕空间绘制清晰位号标签
      if (state.showLabels) {
        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = '600 11px "Cascadia Mono", Consolas, monospace';

        comps.forEach(function (comp) {
          var hi = isHighlighted(comp);
          if (!hi) {
            if (state.cam.scale < 5) return;
            if (state.viewLayer === 'top' && comp.layer !== 'top') return;
            if (state.viewLayer === 'bottom' && comp.layer !== 'bottom') return;
          }
          var pt = worldToScreen(comp.x, comp.y);
          if (pt.x < -40 || pt.x > state.cssW + 40 || pt.y < -20 || pt.y > state.cssH + 20) return;

          var label = comp.designator;
          var tw = ctx.measureText(label).width;
          if (hi) {
            ctx.fillStyle = '#c9ff3f';
            ctx.fillRect(pt.x - tw / 2 - 4, pt.y - 8, tw + 8, 16);
            ctx.fillStyle = '#0a0d06';
            ctx.fillText(label, pt.x, pt.y);
          } else {
            ctx.fillStyle = 'rgba(7, 8, 9, 0.72)';
            ctx.fillRect(pt.x - tw / 2 - 2, pt.y - 7, tw + 4, 14);
            ctx.fillStyle = '#f2f4ee';
            ctx.fillText(label, pt.x, pt.y);
          }
        });
        ctx.restore();
      }
    }

    /* ----------------------------------------------------------- 打开 / 关闭 */
    function open(payload) {
      bindDom();
      if (!modal) return;
      var opts = payload || {};
      var res = opts.data || {};
      var ibom = res.ibom || opts.ibom;
      if (!ibom) return;

      state.projectId = opts.projectId !== undefined ? opts.projectId : res.project_id;
      state.board = opts.board || { board_id: res.board_id, name: res.board_name };
      state.ibom = ibom;
      state.ibomSha256 = res.ibom_sha256 || (res.summary && res.summary.sha256) || '';
      state.stockIndex = res.stock_index || {};
      state.bounds = ibom.bounds || { min_x: 0, min_y: 0, max_x: 80, max_y: 50 };
      state.cx = (state.bounds.min_x + state.bounds.max_x) / 2;
      state.cy = (state.bounds.min_y + state.bounds.max_y) / 2;
      state.selectedGroupId = null;
      state.selectedDesignator = null;
      state.expandedGroups = {};
      state.searchQuery = '';
      state.onlyShortage = false;
      if (els.search) els.search.value = '';
      if (els.filterShortage) els.filterShortage.setAttribute('aria-pressed', 'false');

      var surfaces = ibom.surfaces || {};
      state.topSurfaceOps = parseSvgToDrawOps(surfaces.top_svg);
      state.bottomSurfaceOps = parseSvgToDrawOps(surfaces.bottom_svg);

      buildGroups();
      loadProgress();

      if (els.title) {
        els.title.textContent = (state.board && state.board.name ? state.board.name : '子板') + ' · 2D 交互式 BOM';
      }
      if (els.meta) {
        var w = Math.max(0, state.bounds.max_x - state.bounds.min_x).toFixed(1);
        var h = Math.max(0, state.bounds.max_y - state.bounds.min_y).toFixed(1);
        var compN = (ibom.components || []).length;
        els.meta.textContent = w + ' × ' + h + ' mm · ' + compN + ' 颗器件' +
          (res.ibom_updated_at ? ' · 更新于 ' + window.LC.fmt.datetime(res.ibom_updated_at) : '');
      }

      state.restoreFocus = document.activeElement;
      modal.removeAttribute('hidden');
      document.body.style.overflow = 'hidden';

      setViewLayer('top');
      updateProgressBar();
      renderBomList({ resetScroll: true });
      renderInspector();

      if (typeof ResizeObserver === 'function' && !state.resizeObserver && els.stage) {
        state.resizeObserver = new ResizeObserver(function () {
          syncCanvasSize();
        });
        state.resizeObserver.observe(els.stage);
      }

      window.requestAnimationFrame(function () {
        syncCanvasSize();
        fitToView(false);
        if (modal.focus) modal.focus();
      });
    }

    function close() {
      if (!modal) return;
      state.pointers = {};
      state.pinch = null;
      state.pinchUsed = false;
      state.dragging = false;
      if (els.canvas) els.canvas.classList.remove('is-dragging');
      if (state.animFrame) {
        window.cancelAnimationFrame(state.animFrame);
        state.animFrame = 0;
      }
      if (state.camAnimFrame) {
        window.cancelAnimationFrame(state.camAnimFrame);
        state.camAnimFrame = 0;
      }
      modal.setAttribute('hidden', 'hidden');
      document.body.style.overflow = '';
      if (state.restoreFocus && typeof state.restoreFocus.focus === 'function') {
        try { state.restoreFocus.focus(); } catch (e) { /* 忽略 */ }
      }
    }

    return {
      open: open,
      close: close
    };
  }

  window.LC_IBOM_VIEWER = createViewer();
})();
