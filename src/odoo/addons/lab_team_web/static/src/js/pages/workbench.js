/* ==========================================================================
 * lab_team_web · V5 工作台（/lab/workbench）
 * --------------------------------------------------------------------------
 * 只读消费 POST /lab/api/workbench/summary：
 *   as_of / stats / todos
 * 统计、待办、阻塞原因与下一步全部由服务端按当前账号权限计算；本页不推测
 * 库存、不自行推断权限、不用占位数字冒充真实统计。
 * ========================================================================== */
(function () {
  'use strict';

  if (!window.LC) return;

  function text(value) {
    return value === null || value === undefined || value === '' ? '—' : String(value);
  }

  function linkBase(href) {
    if (!href) return '';
    if (href.charAt(0) === '/' && LC.base && href.indexOf(LC.base + '/') !== 0 &&
        href !== LC.base) {
      return LC.base + href;
    }
    return href;
  }

  function statusTone(item) {
    if (item && item.blocked_reason) return 'warn';
    var status = item && item.status ? String(item.status) : '';
    if (status === 'done' || status === 'completed' || status === 'healthy') return 'ok';
    if (status === 'blocked' || status === 'shortage' || status === 'low_stock') return 'danger';
    return 'neutral';
  }

  function renderTodoItem(item) {
    var card = LC.el('article', {
      class: 'lc-wb-item',
      'data-lc-wb-item': item.entity_type || '',
      'data-lc-wb-entity-id': item.entity_id === undefined ? '' : String(item.entity_id)
    });
    var head = LC.el('div', { class: 'lc-wb-item-head' });
    head.appendChild(LC.el('h3', {
      class: 'lc-wb-item-title',
      text: text(item.title || item.entity_type)
    }));
    if (item.status_label) {
      head.appendChild(LC.el('span', {
        class: 'lc-badge',
        'data-tone': statusTone(item),
        text: item.status_label
      }));
    }
    card.appendChild(head);

    var meta = [];
    if (item.owner && item.owner.name) meta.push('负责人：' + item.owner.name);
    if (item.blocked_reason && item.blocked_reason.message) {
      meta.push('阻塞：' + item.blocked_reason.message);
    }
    if (meta.length) {
      meta.forEach(function (line) {
        card.appendChild(LC.el('p', {
          class: item.blocked_reason ? 'lc-hint lc-wb-blocked' : 'lc-hint',
          text: line
        }));
      });
    }

    var next = item.next_action || null;
    if (next) {
      var actions = LC.el('div', { class: 'lc-wb-item-actions' });
      var label = next.label || next.code || '下一步';
      var target = linkBase(next.deep_link || '');
      if (next.enabled && target) {
        actions.appendChild(LC.el('a', {
          class: 'lc-btn lc-btn-primary',
          href: target,
          text: label,
          'data-lc-wb-next': next.code || ''
        }));
      } else {
        actions.appendChild(LC.el('button', {
          class: 'lc-btn lc-btn-outline',
          type: 'button',
          disabled: 'disabled',
          text: label,
          'aria-disabled': 'true',
          'data-lc-wb-next': (next && next.code) || ''
        }));
      }
      if (!next.enabled && next.reason && next.reason.message) {
        actions.appendChild(LC.el('p', {
          class: 'lc-hint', text: next.reason.message
        }));
      }
      card.appendChild(actions);
    }
    return card;
  }

  function renderGroup(group) {
    var section = LC.el('section', {
      class: 'lc-wb-group',
      'data-lc-wb-group': group.code || ''
    });
    var head = LC.el('div', { class: 'lc-wb-group-head' });
    head.appendChild(LC.el('h3', {
      class: 'lc-section-title',
      text: text(group.title || group.code)
    }));
    head.appendChild(LC.el('span', {
      class: 'lc-badge',
      text: String(group.count === undefined ? 0 : group.count)
    }));
    section.appendChild(head);
    var list = LC.el('div', { class: 'lc-wb-item-list' });
    var items = group.items || [];
    items.forEach(function (item) {
      list.appendChild(renderTodoItem(item || {}));
    });
    section.appendChild(list);
    if (group.has_more) {
      section.appendChild(LC.el('p', {
        class: 'lc-hint',
        text: '还有更多待办；请按当前列表先处理，刷新后查看剩余。'
      }));
    }
    return section;
  }

  LC.register('workbench', function (ctx) {
    var root = ctx.root || document.getElementById('workflow-root');
    if (!root) return;

    var els = {
      asOf: root.querySelector('[data-lc-wb="as-of"]'),
      unavailable: root.querySelector('[data-lc-wb="unavailable"]'),
      loading: root.querySelector('[data-lc-wb="loading"]'),
      empty: root.querySelector('[data-lc-wb="empty"]'),
      groups: root.querySelector('[data-lc-wb="groups"]'),
      refresh: root.querySelector('[data-lc-wb-action="refresh"]'),
      stats: Array.prototype.slice.call(root.querySelectorAll('[data-lc-wb-stat]'))
    };
    var loading = false;

    function setStats(stats) {
      els.stats.forEach(function (node) {
        var key = node.getAttribute('data-lc-wb-stat');
        if (!stats || !Object.prototype.hasOwnProperty.call(stats, key)) {
          node.textContent = '—';
          return;
        }
        var value = stats[key];
        node.textContent = value === null || value === undefined || value === ''
          ? '—' : LC.fmt.quantity(value);
      });
    }

    function clearDashboard() {
      setStats(null);
      if (els.groups) LC.clear(els.groups);
      if (els.empty) LC.show(els.empty, false);
      if (els.asOf) els.asOf.textContent = '—';
    }

    function load() {
      if (loading) return;
      loading = true;
      if (els.unavailable) LC.show(els.unavailable, false);
      if (els.loading) LC.show(els.loading, true);
      if (els.empty) LC.show(els.empty, false);
      if (els.refresh) els.refresh.disabled = true;

      LC.rpc('workbenchSummary', {}).then(function (data) {
        loading = false;
        if (els.loading) LC.show(els.loading, false);
        if (els.refresh) els.refresh.disabled = false;
        if (!data || typeof data !== 'object') {
          throw new Error('missing_summary');
        }
        if (els.asOf) {
          els.asOf.textContent = data.as_of ? ('统计时间：' + LC.fmt.datetime(data.as_of)) : '—';
        }
        setStats(data.stats || {});
        if (els.groups) LC.clear(els.groups);
        var groups = Array.isArray(data.todos) ? data.todos : [];
        var shown = 0;
        groups.forEach(function (group) {
          if (!group) return;
          var items = Array.isArray(group.items) ? group.items : [];
          if (!items.length && !(Number(group.count) > 0)) return;
          if (els.groups) els.groups.appendChild(renderGroup(group));
          shown += items.length;
        });
        if (els.empty) LC.show(els.empty, shown === 0);
        LC.status.clear();
      }).catch(function (error) {
        loading = false;
        if (els.loading) LC.show(els.loading, false);
        if (els.refresh) els.refresh.disabled = false;
        clearDashboard();
        if (els.unavailable) LC.show(els.unavailable, true);
        LC.status.show({
          kind: 'error',
          code: error && error.code,
          message: '工作台读取失败：' + LC.errorText(error),
          retry: load
        });
      });
    }

    if (els.refresh) {
      els.refresh.addEventListener('click', function () {
        LC.status.clear();
        load();
      });
    }
    load();
  });
})();
