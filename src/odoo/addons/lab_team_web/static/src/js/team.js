/* ==========================================================================
 * lab_team_web · 客户端脚本（原生 ES2019，无框架）
 * --------------------------------------------------------------------------
 * 本文件不依赖 Odoo WebClient / OWL / jQuery，只读取 body 上的 data-* 契约：
 *   data-base         挂载前缀（"" 或 "/team"）
 *   data-authenticated "1" | "0"
 *   data-api-search   /lab/api/catalog/search
 *
 * 关键决策：
 * 1. 登录只调用 Odoo 原生 /web/session/authenticate（或模板给出的 endpoint），
 *    不自己保存任何凭据，也不写浏览器持久存储。
 * 2. 仓库检索采用"序号 + AbortController"双重防竞态：旧的响应即使回来也会被
 *    序号丢弃；新请求会主动中止旧请求，避免慢响应覆盖新结果。
 * 3. 检索失败时只显示 .lc-alert-error，**不清空**已有卡片；只有成功响应才替换
 *    或追加列表，这样网络抖动不会让用户丢掉当前结果。
 * 4. URL 在检索成功后才同步（q / category_id / stock_only）：地址栏始终对应
 *    屏幕上真实可见的结果。打字触发的自动检索用 replaceState，避免每个字符
 *    都生成一条历史记录；表单提交、分类、只看库存用 pushState。
 * 5. 渲染一律使用 createElement + textContent，不拼接 HTML 字符串，服务端
 *    返回的文本不会被当作 HTML 执行。
 * 6. 图片优先直连白名单 CDN，失败后回退站内代理，再失败才替换为
 *    .lc-item-noimg 占位，不伪造图片。
 * ========================================================================== */
(function () {
  'use strict';

  var body = document.body;
  if (!body || !body.classList.contains('lc-body')) return;

  var BASE = normalizeBase(body.getAttribute('data-base'));
  var AUTHENTICATED = body.getAttribute('data-authenticated') === '1';
  var SEARCH_ENDPOINT = body.getAttribute('data-api-search') || '/lab/api/catalog/search';
  var SUPPLIER_ENDPOINT = body.getAttribute('data-api-supplier') ||
    '/lab/api/catalog/supplier_search';
  var SUPPLIER_LIMIT = 10;
  var SUPPLIER_TIMEOUT_MS = 8000;
  var PAGE_SIZE = 24;
  var DIRECT_IMAGE_HOSTS = {
    'alimg.szlcsc.com': true,
    'atta.szlcsc.com': true
  };

  // ------------------------------------------------------------------ 基础工具
  function normalizeBase(value) {
    var base = typeof value === 'string' ? value.trim() : '';
    if (!base) return '';
    while (base.length > 1 && base.charAt(base.length - 1) === '/') {
      base = base.slice(0, -1);
    }
    if (base.charAt(0) !== '/') base = '/' + base;
    return base === '/' ? '' : base;
  }

  function $(selector, root) {
    return (root || document).querySelector(selector);
  }

  function $all(selector, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(selector));
  }

  function setHidden(element, hidden) {
    if (!element) return;
    if (hidden) element.setAttribute('hidden', '');
    else element.removeAttribute('hidden');
  }

  function requestError(message) {
    var error = new Error(message);
    error.userMessage = message;
    return error;
  }

  /**
   * 深链接回跳安全校验：与后端 tools/paths.normalize_next 同一套判定。
   *
   * 历史缺陷：旧实现用 value.split('?')[0].indexOf(':') 拒绝任何冒号，
   * 导致 /lab/items/lcsc:C123 这类合法业务路径被改写成仓库首页，登录后回不到详情。
   * 现在只做同源判断：单斜杠开头、非协议相对、无反斜杠/控制字符，
   * 并对百分号编码最多解码 3 轮后再校验，拦截 %2f%2f、%5C 这类绕过。
   */
  function safeNext(raw) {
    var fallback = BASE + '/lab';
    var value = typeof raw === 'string' ? raw.trim() : '';
    if (!value || value.charAt(0) !== '/') return fallback;

    function safeShape(text) {
      if (!text || text.charAt(0) !== '/') return false;
      if (text.charAt(1) === '/') return false;
      if (text.indexOf('\\') !== -1) return false;
      if (/[\u0000-\u001f\u007f]/.test(text)) return false;
      if (text.indexOf('://') !== -1) return false;
      return true;
    }

    function decodeOnce(text) {
      try {
        return decodeURIComponent(text);
      } catch (error) {
        return null;
      }
    }

    var probe = value;
    for (var i = 0; i < 3; i += 1) {
      if (!safeShape(probe)) return fallback;
      var decoded = decodeOnce(probe);
      if (decoded === null) return fallback;
      if (decoded === probe) break;
      probe = decoded;
    }
    if (!safeShape(probe)) return fallback;
    return value;
  }

  function itemHref(itemKey) {
    // 与后端 quote_item_key 对齐：保留 [A-Za-z0-9:._-]，其余百分号编码，
    // 这样地址栏是 /lab/items/lcsc:C123，而不是 lcsc%3AC123。
    var raw = String(itemKey == null ? '' : itemKey);
    var out = '';
    for (var i = 0; i < raw.length; i += 1) {
      var ch = raw.charAt(i);
      if (/[A-Za-z0-9:._-]/.test(ch)) out += ch;
      else out += encodeURIComponent(ch);
    }
    return BASE + '/lab/items/' + out;
  }

  /** 站内代理地址；站内相对路径原样使用。 */
  function proxyImageSrc(url) {
    var value = typeof url === 'string' ? url.trim() : '';
    if (!value) return '';
    if (value.charAt(0) === '/' && value.charAt(1) !== '/') return value;
    return '/lab/api/asset?url=' + encodeURIComponent(value);
  }

  /** 仅精确白名单内 HTTPS CDN 可直连；其他来源返回空串，继续走代理。 */
  function directImageSrc(url) {
    var value = typeof url === 'string' ? url.trim() : '';
    if (!value || value.charAt(0) === '/') return '';
    var parsed;
    try {
      parsed = new URL(value, window.location.origin);
    } catch (error) {
      return '';
    }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return '';
    if (parsed.port && parsed.port !== '443') return '';
    if (!DIRECT_IMAGE_HOSTS[parsed.hostname.toLowerCase()]) return '';
    return value;
  }

  function imageSrc(url) {
    return directImageSrc(url) || proxyImageSrc(url);
  }

  function formatQuantity(value) {
    if (value === null || value === undefined || value === '') return '—';
    var number = Number(value);
    if (!isFinite(number)) return '—';
    if (Number.isInteger(number)) return String(number);
    return number.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
  }

  function formatPrice(item) {
    var raw = item.price;
    if (raw === null || raw === undefined || raw === '') return '价格待询';
    var number = Number(raw);
    if (!isFinite(number)) return '价格待询';
    var currency = (item.currency || 'CNY').toUpperCase();
    var symbols = { CNY: '¥', RMB: '¥', USD: '$', EUR: '€' };
    var text = Number.isInteger(number) ? String(number) : number.toFixed(2);
    return (symbols[currency] || currency + ' ') + text;
  }

  /**
   * 统一的 JSON-RPC POST。
   * Odoo 的 /web/session/authenticate 与 /lab/api/* 都使用同一套会话 cookie，
   * 因此必须带 credentials: same-origin；不手工塞任何 token 到 URL 或日志。
   */
  async function postJson(url, params, signal) {
    var options = {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        method: 'call',
        params: params || {},
      }),
    };
    if (signal) options.signal = signal;

    var response;
    try {
      response = await fetch(url, options);
    } catch (error) {
      if (error && error.name === 'AbortError') throw error;
      throw requestError('网络异常，请重试');
    }

    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw requestError('登录状态已失效，请重新登录。');
      }
      throw requestError('请求失败（' + response.status + '），请稍后重试。');
    }

    var contentType = response.headers.get('Content-Type') || '';
    if (contentType.indexOf('json') === -1) {
      // 会话过期时 Odoo 可能 303 到登录页，fetch 跟随重定向后拿到的是 HTML。
      throw requestError('登录状态已失效，请重新登录。');
    }

    try {
      return await response.json();
    } catch (error) {
      throw requestError('服务器返回异常，请稍后重试。');
    }
  }

  // ------------------------------------------------------------------ 登录页
  function initLogin() {
    var form = document.getElementById('lc-login-form');
    if (!form) return;

    var errorEl = $('.lc-form-error', form);
    var button = $('[data-lc-login-submit]', form) || $('button', form);
    var defaultLabel = button
      ? (button.getAttribute('data-lc-label') || button.textContent.trim() || '登录')
      : '登录';
    var busy = false;

    function showError(message) {
      if (!errorEl) return;
      if (message) {
        errorEl.textContent = message;
        setHidden(errorEl, false);
      } else {
        errorEl.textContent = '';
        setHidden(errorEl, true);
      }
    }

    function setBusy(on) {
      busy = on;
      form.setAttribute('aria-busy', on ? 'true' : 'false');
      if (button) {
        button.disabled = on;
        button.textContent = on ? '登录中…' : defaultLabel;
      }
    }

    /** Odoo 认证失败通常包在 error.data.message；AccessDenied 为英文时转中文。 */
    function loginErrorMessage(payload) {
      var error = payload && payload.error;
      var message = '';
      if (error && error.data && typeof error.data.message === 'string') {
        message = error.data.message.trim();
      }
      if (!message && error && typeof error.message === 'string') {
        message = error.message.trim();
      }
      if (!message) return '账号或密码不正确，请重试。';
      if (/access\s*denied|accessdenied|invalid\s+credentials|odoo\s+server\s+error/i.test(message)) {
        return '账号或密码不正确，请重试。';
      }
      return message;
    }

    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      if (busy) return;

      var loginInput = $('input[name="login"]', form);
      var passwordInput = $('input[name="password"]', form);
      var login = loginInput ? loginInput.value.trim() : '';
      var password = passwordInput ? passwordInput.value : '';
      var db = form.getAttribute('data-db') || '';
      var endpoint = form.getAttribute('data-endpoint') || '/web/session/authenticate';
      var next = safeNext(form.getAttribute('data-next'));

      showError('');
      if (!login) {
        showError('请输入用户名。');
        if (loginInput) loginInput.focus();
        return;
      }
      if (!password) {
        showError('请输入密码。');
        if (passwordInput) passwordInput.focus();
        return;
      }

      setBusy(true);
      try {
        var payload = await postJson(endpoint, {
          db: db,
          login: login,
          password: password,
        });

        if (payload && payload.error) {
          showError(loginErrorMessage(payload));
          if (passwordInput) {
            passwordInput.value = '';
            passwordInput.focus();
          }
          return;
        }

        var result = payload && payload.result;
        if (result && result.uid) {
          // 成功密码立即从 DOM 清掉，再跳转；不需要也不允许保存凭据。
          if (passwordInput) passwordInput.value = '';
          window.location.assign(next);
          return;
        }

        showError('账号或密码不正确，请重试。');
        if (passwordInput) {
          passwordInput.value = '';
          passwordInput.focus();
        }
      } catch (error) {
        if (error && error.name === 'AbortError') return;
        showError(error && error.userMessage ? error.userMessage : '网络异常，请重试');
      } finally {
        setBusy(false);
      }
    });

    // The HTML button starts inert so a slow/failed script can never submit the
    // form natively: /login requires a CSRF token bound to the session. Only
    // after the submit handler above is attached do we make it submittable.
    if (button) {
      button.type = 'submit';
      button.disabled = false;
      button.textContent = defaultLabel;
    }
  }

  // ------------------------------------------------------------------ 图片失败占位
  function makeImagePlaceholder() {
    var placeholder = document.createElement('div');
    placeholder.className = 'lc-item-noimg';
    placeholder.textContent = '无图';
    placeholder.setAttribute('role', 'img');
    placeholder.setAttribute('aria-label', '无图');
    return placeholder;
  }

  function isTrackedImage(image) {
    if (!image || image.tagName !== 'IMG') return false;
    if (image.classList.contains('lc-item-img') ||
        image.classList.contains('lc-overview-img')) return true;
    return !!image.closest('.lc-detail-media');
  }

  function replaceBrokenImage(image) {
    if (!image || !image.parentNode) return;
    var holder = image.closest('.lc-item-media, .lc-detail-media, .lc-overview-thumb');
    if (!holder) return;
    if (holder.querySelector('.lc-item-noimg')) {
      image.parentNode.removeChild(image);
      return;
    }
    holder.replaceChild(makeImagePlaceholder(), image);
  }

  function tryImageFallback(image) {
    if (!image) return false;
    var failed = image.getAttribute('src');
    var fallback = image.getAttribute('data-proxy-src');
    if (!failed || !fallback || failed === fallback) return false;
    if (image.getAttribute('data-fallback-tried') === failed) return false;
    image.setAttribute('data-fallback-tried', failed);
    image.src = fallback;
    return true;
  }

  function initImageFallbacks() {
    // 资源加载失败不会冒泡，但可以在捕获阶段到达 document。
    document.addEventListener('error', function (event) {
      if (!isTrackedImage(event.target)) return;
      if (tryImageFallback(event.target)) return;
      replaceBrokenImage(event.target);
    }, true);

    // 处理脚本执行前就已经加载失败（命中缓存）的图片。
    $all('img.lc-item-img, img.lc-overview-img, .lc-detail-media img').forEach(function (image) {
      if (image.complete && image.naturalWidth === 0) {
        if (!tryImageFallback(image)) replaceBrokenImage(image);
      }
    });
  }

  /** 让粘性搜索栏与分类侧栏跟随可变高度的顶栏，不依赖某个固定屏宽。 */
  function initStickySearchOffsets() {
    var header = $('.lc-header');
    var searchbar = $('.lc-searchbar');
    if (!header) return;

    function sync() {
      var headerHeight = Math.ceil(header.getBoundingClientRect().height) || 72;
      document.body.style.setProperty('--lc-header-h', headerHeight + 'px');
      if (searchbar) {
        var searchHeight = Math.ceil(searchbar.getBoundingClientRect().height) || 72;
        document.body.style.setProperty('--lc-search-h', searchHeight + 'px');
      }
    }

    sync();
    if (typeof ResizeObserver === 'function') {
      var observer = new ResizeObserver(sync);
      observer.observe(header);
      if (searchbar) observer.observe(searchbar);
    } else {
      window.addEventListener('resize', sync);
    }
    if (searchbar && window.requestAnimationFrame) {
      window.requestAnimationFrame(sync);
    }
  }

  // ------------------------------------------------------------------ 详情页（阈值覆盖 + 器件笔记）
  function initDetailPage() {
    if (!AUTHENTICATED) return;
    var LC = window.LC;

    // 1) 单件低库存阈值覆盖（仅管理员）
    var thrForm = $('[data-lc-item-threshold-form="1"]');
    if (thrForm && LC && typeof LC.dropdown === 'function') {
      var modeMount = $('[data-lc-item-threshold-mode="1"]', thrForm);
      var customWrap = $('[data-lc-item-threshold-custom-wrap="1"]', thrForm);
      var customInput = $('[data-lc-item-threshold-custom="1"]', thrForm);
      var msgEl = $('[data-lc-item-threshold-msg="1"]');
      var tmplId = parseInt(thrForm.getAttribute('data-template-id') || '0', 10);
      var defaultThr = parseInt(thrForm.getAttribute('data-default-threshold') || '0', 10) || 0;
      var curThr = parseInt(thrForm.getAttribute('data-item-threshold') || '-1', 10);
      if (!isFinite(curThr)) curThr = -1;
      var initMode = curThr < 0 ? '-1' : (curThr === 0 ? '0' : 'custom');

      var modeDd = LC.dropdown({
        container: modeMount,
        value: initMode,
        label: '低库存阈值模式',
        options: [
          { value: '-1', label: '继承全局默认（' + defaultThr + '）' },
          { value: '0', label: '关闭该件预警（0）' },
          { value: 'custom', label: '自定义阈值（> 0）' }
        ],
        onChange: function (val) {
          setHidden(customWrap, val !== 'custom');
        }
      });
      setHidden(customWrap, initMode !== 'custom');

      thrForm.addEventListener('submit', function (event) {
        event.preventDefault();
        if (!tmplId) return;
        var mode = modeDd.getValue();
        var nextThr = -1;
        if (mode === '0') {
          nextThr = 0;
        } else if (mode === 'custom') {
          nextThr = parseInt(customInput ? customInput.value : '0', 10);
          if (!isFinite(nextThr) || nextThr <= 0) {
            if (msgEl) msgEl.textContent = '自定义阈值必须是大于 0 的整数。';
            return;
          }
        }
        var btn = $('button[type="submit"]', thrForm);
        if (btn) btn.disabled = true;
        LC.rpc('inventoryThresholdSet', {
          scope: 'product',
          product_template_id: tmplId,
          threshold: nextThr
        }).then(function (data) {
          if (btn) btn.disabled = false;
          var eff = data && data.effective_threshold !== undefined ? data.effective_threshold : nextThr;
          if (msgEl) {
            msgEl.textContent = '已保存：当前生效阈值为 ' + String(eff) +
              (nextThr === -1 ? '（继承全局默认）' : (nextThr === 0 ? '（已关闭预警）' : '（单件自定义）'));
          }
        }).catch(function (err) {
          if (btn) btn.disabled = false;
          if (msgEl) msgEl.textContent = (err && err.message) || '保存失败，请重试。';
        });
      });
    }

    // 2) 器件团队笔记（避坑 / 平替 / 资料）
    var notesSection = $('[data-lc-notes-section="1"]');
    if (!notesSection || !LC) return;

    var itemKey = (notesSection.getAttribute('data-item-key') || '').trim();
    var catalogCode = (notesSection.getAttribute('data-catalog-code') || '').trim();
    var noteTmplId = parseInt(notesSection.getAttribute('data-template-id') || '0', 10) || null;
    var listEl = $('[data-lc-notes-list="1"]', notesSection);
    var loadingEl = $('[data-lc-notes-loading="1"]', notesSection);
    var errorEl = $('[data-lc-notes-error="1"]', notesSection);
    var emptyEl = $('[data-lc-notes-empty="1"]', notesSection);
    var filterBtns = $all('[data-lc-note-filter]', notesSection);
    var activeKind = '';

    var KIND_LABELS = { pitfall: '避坑', substitute: '平替', doc: '资料' };
    var KIND_TONES = { pitfall: 'bad', substitute: 'ok', doc: '' };

    function renderNotes(data) {
      var notes = (data && Array.isArray(data.notes)) ? data.notes : [];
      var counts = (data && data.counts) || {};
      filterBtns.forEach(function (btn) {
        var k = btn.getAttribute('data-lc-note-filter') || '';
        var baseLabel = k ? (KIND_LABELS[k] || k) : '全部';
        var cnt = k ? (counts[k] || 0) : (counts.total || 0);
        btn.textContent = baseLabel + ' (' + String(cnt) + ')';
        var selected = k === activeKind;
        btn.classList.toggle('is-active', selected);
        btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
      });

      if (listEl) LC.clear(listEl);
      setHidden(emptyEl, notes.length > 0);
      notes.forEach(function (note) {
        var card = document.createElement('article');
        card.className = 'lc-note-card';
        card.setAttribute('data-note-id', String(note.id || note.note_id || ''));

        var head = document.createElement('div');
        head.className = 'lc-note-head';
        var kindBadge = document.createElement('span');
        kindBadge.className = 'lc-badge';
        if (KIND_TONES[note.kind]) kindBadge.setAttribute('data-tone', KIND_TONES[note.kind]);
        kindBadge.textContent = note.kind_label || KIND_LABELS[note.kind] || note.kind || '';
        head.appendChild(kindBadge);

        if (note.title) {
          var titleNode = document.createElement('strong');
          titleNode.className = 'lc-note-title';
          titleNode.textContent = note.title;
          head.appendChild(titleNode);
        }

        if (note.substitute_code) {
          var subLink = document.createElement('a');
          subLink.className = 'lc-badge lc-note-sub-link';
          subLink.href = itemHref('lcsc:' + String(note.substitute_code).toUpperCase());
          subLink.textContent = '平替 ' + String(note.substitute_code).toUpperCase();
          head.appendChild(subLink);
        }
        card.appendChild(head);

        var bodyNode = document.createElement('p');
        bodyNode.className = 'lc-note-body';
        bodyNode.textContent = note.body || '';
        card.appendChild(bodyNode);

        var foot = document.createElement('div');
        foot.className = 'lc-note-foot';
        var metaSpan = document.createElement('span');
        metaSpan.className = 'lc-hint';
        var dateText = note.create_date ? LC.fmt.datetime(note.create_date).slice(0, 16) : '';
        metaSpan.textContent = [note.author_name || '成员', dateText].filter(Boolean).join(' · ');
        foot.appendChild(metaSpan);

        if (note.can_archive) {
          var archiveBtn = document.createElement('button');
          archiveBtn.type = 'button';
          archiveBtn.className = 'lc-btn lc-btn-ghost lc-note-archive-btn';
          archiveBtn.textContent = '归档';
          archiveBtn.addEventListener('click', function () {
            if (!window.confirm('确认归档这条笔记？归档后不再在器件详情展示。')) return;
            archiveBtn.disabled = true;
            LC.rpc('catalogNotesArchive', { note_id: note.id || note.note_id })
              .then(function () { loadNotes(); })
              .catch(function (err) {
                archiveBtn.disabled = false;
                if (errorEl) {
                  errorEl.textContent = (err && err.message) || '归档失败。';
                  setHidden(errorEl, false);
                }
              });
          });
          foot.appendChild(archiveBtn);
        }
        card.appendChild(foot);
        if (listEl) listEl.appendChild(card);
      });
    }

    function loadNotes() {
      if (!itemKey && !catalogCode && !noteTmplId) return;
      setHidden(loadingEl, false);
      setHidden(errorEl, true);
      LC.rpc('catalogNotesList', {
        item_key: itemKey || undefined,
        catalog_code: catalogCode || undefined,
        product_tmpl_id: noteTmplId || undefined,
        kind: activeKind || undefined,
        limit: 50
      }).then(function (data) {
        setHidden(loadingEl, true);
        renderNotes(data);
      }).catch(function (err) {
        setHidden(loadingEl, true);
        if (errorEl) {
          errorEl.textContent = (err && err.message) || '读取器件笔记失败。';
          setHidden(errorEl, false);
        }
      });
    }

    filterBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        activeKind = btn.getAttribute('data-lc-note-filter') || '';
        loadNotes();
      });
    });

    var notesForm = $('[data-lc-notes-form="1"]', notesSection);
    if (notesForm && typeof LC.dropdown === 'function') {
      var kindMount = $('[data-lc-note-kind-dd="1"]', notesForm);
      var kindDd = LC.dropdown({
        container: kindMount,
        value: 'pitfall',
        label: '笔记类型',
        options: [
          { value: 'pitfall', label: '避坑' },
          { value: 'substitute', label: '平替' },
          { value: 'doc', label: '资料' }
        ]
      });
      var noteMsg = $('[data-lc-notes-msg="1"]', notesForm);
      notesForm.addEventListener('submit', function (event) {
        event.preventDefault();
        var titleInput = $('input[name="title"]', notesForm);
        var subInput = $('input[name="substitute_code"]', notesForm);
        var bodyInput = $('textarea[name="body"]', notesForm);
        var bodyText = bodyInput ? bodyInput.value.trim() : '';
        if (!bodyText) {
          if (noteMsg) noteMsg.textContent = '请填写笔记正文。';
          if (bodyInput) bodyInput.focus();
          return;
        }
        var btn = $('button[type="submit"]', notesForm);
        if (btn) btn.disabled = true;
        if (noteMsg) noteMsg.textContent = '正在发布…';
        LC.rpc('catalogNotesCreate', {
          item_key: itemKey || undefined,
          catalog_code: catalogCode || undefined,
          product_tmpl_id: noteTmplId || undefined,
          kind: kindDd.getValue() || 'pitfall',
          title: titleInput ? titleInput.value.trim() : '',
          substitute_code: subInput ? subInput.value.trim() : '',
          body: bodyText
        }).then(function () {
          if (btn) btn.disabled = false;
          if (titleInput) titleInput.value = '';
          if (subInput) subInput.value = '';
          if (bodyInput) bodyInput.value = '';
          if (noteMsg) noteMsg.textContent = '笔记已发布。';
          loadNotes();
        }).catch(function (err) {
          if (btn) btn.disabled = false;
          if (noteMsg) noteMsg.textContent = (err && err.message) || '发布失败，请检查输入。';
        });
      });
    }

    loadNotes();
  }

  // ------------------------------------------------------------------ 仓库页
  function initWarehouse() {
    if (!AUTHENTICATED) return; // 未登录绝不发检索请求

    var form = document.getElementById('lc-search-form');
    var input = document.getElementById('lc-q');
    var packageInput = document.getElementById('lc-package');
    var packageMount = $('[data-lc-package-dd="1"]');
    var stockOnlyInput = document.getElementById('lc-stock-only');
    var results = document.getElementById('lc-results');
    var grid = document.getElementById('lc-grid');
    if (!results || !grid) return;

    // 实际 QWeb 模板把检索表单放在 .lc-results 内部、分类侧栏之后。
    // 增强模式下把它提升到 .lc-lab 的第一个子元素，既符合"检索优先"的
    // 视觉顺序，也让键盘 Tab 顺序与视觉顺序一致；无 JS 时仍按模板顺序可用。
    if (form && form.parentNode === results) {
      var labWrapper = results.parentNode;
      if (labWrapper && labWrapper.classList.contains('lc-lab')) {
        labWrapper.insertBefore(form, labWrapper.firstChild);
      }
    }

    var more = document.getElementById('lc-more');
    var metaEl = $('.lc-results-meta', results);
    var pagePath = window.location.pathname;
    var initialStage = (results.getAttribute('data-stage') || '').trim();
    if (initialStage !== 'stock' && initialStage !== 'stock-only') {
      initialStage = (stockOnlyInput && stockOnlyInput.checked) ? 'stock-only' : 'stock';
    }
    var initialTotal = parseInt(results.getAttribute('data-total') || '0', 10);
    var initialStockTotal = parseInt(results.getAttribute('data-stock-total') || '0', 10);

    var state = {
      categoryId: '',
      stage: initialStage,
      stockCursor: more ? (more.getAttribute('data-cursor') || '').trim() || null : null,
      unstockCursor: null,
      unstockStarted: false,
      stockTotal: isFinite(initialStockTotal) ? initialStockTotal : 0,
      allTotal: isFinite(initialTotal) ? initialTotal : 0,
      total: isFinite(initialTotal) ? initialTotal : 0,
      hasUnstocked: results.getAttribute('data-has-unstocked') === '1',
      loading: false,
      sequence: 0,
      supplierSequence: 0,
      controller: null,
      supplierController: null,
      localItems: [],
      supplierItems: [],
      supplierStatus: 'idle',
      lastKey: '',
      lastFilters: null,
    };

    var initialParams = new URLSearchParams(window.location.search);
    var initialCategory = (initialParams.get('category_id') || '').trim();
    if (!initialCategory) {
      var initialActive = $('.lc-cats a.lc-cat.is-active');
      initialCategory = initialActive ? (initialActive.getAttribute('data-category-id') || '').trim() : '';
    }
    state.categoryId = initialCategory;

    var initialPackage = (initialParams.get('package') ||
      (packageInput ? packageInput.value : '') || '').trim();
    if (packageInput) packageInput.value = initialPackage;
    state.package = initialPackage;

    var packageDropdown = null;
    function buildPackageOptions(rows, selectedPkg) {
      var opts = [{ value: '', label: '全部封装' }];
      var seen = { '': true };
      (rows || []).forEach(function (entry) {
        var val = entry && entry.value ? String(entry.value).trim() : '';
        if (!val || seen[val]) return;
        seen[val] = true;
        var count = entry.count !== undefined ? ' (' + String(entry.count) + ')' : '';
        opts.push({ value: val, label: val + count });
      });
      if (selectedPkg && !seen[selectedPkg]) {
        opts.push({ value: selectedPkg, label: selectedPkg });
      }
      return opts;
    }

    if (packageMount && window.LC && typeof window.LC.dropdown === 'function') {
      var initialPkgList = [];
      try {
        initialPkgList = JSON.parse(packageMount.getAttribute('data-packages') || '[]');
      } catch (e) { initialPkgList = []; }
      packageDropdown = window.LC.dropdown({
        container: packageMount,
        value: state.package,
        label: '按封装筛选',
        className: 'lc-dd-pkg',
        options: buildPackageOptions(initialPkgList, state.package),
        onChange: function (val) {
          state.package = val || '';
          if (packageInput) packageInput.value = state.package;
          cancelDebounce();
          performSearch(true, 'push', true);
        }
      });
    }

    function refreshPackageFacets(filters) {
      if (!packageDropdown || !window.LC || typeof window.LC.rpc !== 'function') return;
      var catNum = parseInt(filters.categoryId, 10);
      window.LC.rpc('catalogFacets', {
        query: filters.query || '',
        category_id: isFinite(catNum) ? catNum : null
      }).then(function (data) {
        var list = (data && data.packages) || [];
        packageDropdown.setOptions(buildPackageOptions(list, state.package), state.package);
      }).catch(function () { /* 忽略 facet 失败，保持当前列表 */ });
    }

    function moreLabelText() {
      if (state.stage === 'stock-only') return '加载更多';
      if (state.stage === 'unstock') return '加载更多无库存';
      if (state.stockCursor) return '加载更多有库存';
      return '加载更多无库存';
    }

    function hasMore() {
      if (state.stage === 'stock-only') return !!state.stockCursor;
      if (state.stage === 'stock') return !!state.stockCursor || !!state.hasUnstocked;
      if (state.stage === 'unstock') return !!state.unstockCursor;
      return false;
    }

    // ---------------------------------------------------------- 状态区元素
    function insertBeforeGrid(element) {
      if (grid.parentNode === results) results.insertBefore(element, grid);
      else results.appendChild(element);
    }

    function ensureAlert() {
      var element = $('.lc-alert.lc-alert-error', results);
      if (!element) {
        element = document.createElement('div');
        element.className = 'lc-alert lc-alert-error';
        element.setAttribute('role', 'alert');
        element.setAttribute('aria-live', 'assertive');
        setHidden(element, true);
        insertBeforeGrid(element);
      }
      return element;
    }

    function ensureLoading() {
      var element = $('.lc-loading', results);
      if (!element) {
        element = document.createElement('div');
        element.className = 'lc-loading';
        element.textContent = '加载中…';
        element.setAttribute('role', 'status');
        element.setAttribute('aria-live', 'polite');
        setHidden(element, true);
        insertBeforeGrid(element);
      }
      return element;
    }

    function ensureEmpty() {
      var element = $('.lc-empty', results);
      if (!element) {
        element = document.createElement('div');
        element.className = 'lc-empty';
        element.textContent = '没有匹配的器件，试试其他关键词或调整筛选条件。';
        setHidden(element, true);
        results.appendChild(element);
      }
      return element;
    }

    function bindMoreButton(button) {
      if (!button || button.getAttribute('data-lc-bound') === '1') return;
      button.setAttribute('data-lc-bound', '1');
      button.addEventListener('click', function () {
        if (state.loading || !hasMore()) return;
        performSearch(false, 'none', false);
      });
    }

    /**
     * 服务端模板只在初始检索有下一页时才渲染 #lc-more。若初始为空、
     * JS 重新检索后才有 next_cursor，就需要在这里补一个按钮，
     * 否则"加载更多"能力只对首屏恰好有多页的情况生效。
     */
    function ensureMoreButton() {
      if (more) return more;
      more = document.createElement('button');
      more.type = 'button';
      more.id = 'lc-more';
      more.className = 'lc-btn lc-load-more';
      more.textContent = moreLabelText();
      setHidden(more, true);
      results.appendChild(more);
      bindMoreButton(more);
      return more;
    }

    function syncMoreButton() {
      if (!hasMore()) {
        if (more) {
          more.removeAttribute('data-cursor');
          setHidden(more, true);
        }
        return;
      }
      var button = ensureMoreButton();
      var label = moreLabelText();
      var cursor = state.stage === 'unstock' ? state.unstockCursor : state.stockCursor;
      button.textContent = label;
      button.setAttribute('data-label', label);
      if (cursor) button.setAttribute('data-cursor', cursor);
      else button.removeAttribute('data-cursor');
      setHidden(button, false);
    }

    function syncResultAttributes() {
      results.setAttribute('data-total', String(state.total));
      results.setAttribute('data-stock-total', String(state.stockTotal));
      results.setAttribute('data-stage', state.stage);
      results.setAttribute('data-has-unstocked', state.hasUnstocked ? '1' : '0');
    }

    function syncEmptyState() {
      if (!emptyEl) return;
      if (grid.children.length > 0 || state.supplierStatus === 'loading') {
        setHidden(emptyEl, true);
        return;
      }
      if (alertEl && !alertEl.hasAttribute('hidden') && alertEl.textContent.trim()) {
        setHidden(emptyEl, true);
        return;
      }
      var filters = state.lastFilters || readFilters();
      var message = '没有匹配的器件，试试其他关键词或调整筛选条件。';
      if (filters.stockOnly) {
        message = '没有匹配的有库存器件，试试取消「只看有库存」或调整关键词。';
      } else if (state.stage === 'stock' && !state.stockCursor && state.hasUnstocked) {
        message = '当前没有有库存的匹配器件，点击下方「加载更多无库存」查看无库存器件。';
      } else if (state.unstockStarted && !hasMore()) {
        message = '没有匹配的无库存器件。';
      }
      emptyEl.textContent = message;
      setHidden(emptyEl, false);
    }

    var alertEl = ensureAlert();
    var loadingEl = ensureLoading();
    var emptyEl = ensureEmpty();
    setHidden(loadingEl, true);
    // 服务端首次检索失败时会直接渲染 .lc-alert-error。有内容时必须保留，
    // 否则会把"真实错误"显示成"空结果"；用户发起新请求时再清掉。
    var hasServerAlert = !!(alertEl && alertEl.textContent.trim());
    if (!hasServerAlert) setHidden(alertEl, true);
    // 有服务端错误时不要再叠加"没有匹配"的空状态，两者互相矛盾。
    setHidden(emptyEl, hasServerAlert || grid.children.length > 0);
    syncMoreButton();

    // ---------------------------------------------------------- 读 / 写界面
    function readFilters() {
      var query = input ? input.value.trim() : '';
      var categoryId = state.categoryId;
      if (!categoryId) {
        var active = $('.lc-cats a.lc-cat.is-active');
        categoryId = active ? (active.getAttribute('data-category-id') || '').trim() : '';
      }
      var pkg = packageDropdown ? packageDropdown.getValue()
        : (packageInput ? packageInput.value.trim() : (state.package || ''));
      return {
        query: query,
        categoryId: categoryId,
        package: String(pkg || '').trim(),
        stockOnly: !!(stockOnlyInput && stockOnlyInput.checked),
      };
    }

    function filtersKey(filters) {
      return JSON.stringify([
        filters.query,
        filters.categoryId,
        filters.package || '',
        filters.stockOnly ? '1' : '0'
      ]);
    }

    function setActiveCategory(categoryId) {
      var target = String(categoryId || '').trim();
      $all('.lc-cats a.lc-cat').forEach(function (link) {
        var value = (link.getAttribute('data-category-id') || '').trim();
        var active = value === target;
        link.classList.toggle('is-active', active);
        if (active) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
      });
    }

    // 服务端只给 .is-active，这里补齐 aria-current，屏幕阅读器可识别当前分类。
    setActiveCategory(state.categoryId);

    /**
     * 服务端模板的 .lc-results-meta 还带「只看有库存 / 关键词」后缀，
     * 只改 <b> 会让筛选条件变化后仍显示旧后缀。这里按当前 filters 重建，
     * 全部用 textContent，避免把用户输入当 HTML。
     */
    /** 分类链接保持与当前筛选一致，支持 Ctrl/中键新标签打开。 */
    function categoryHref(categoryId, filters) {
      var params = new URLSearchParams();
      if (filters.query) params.set('q', filters.query);
      if (categoryId) params.set('category_id', String(categoryId));
      if (filters.package) params.set('package', filters.package);
      if (filters.stockOnly) params.set('stock_only', '1');
      var queryString = params.toString();
      return BASE + '/lab' + (queryString ? '?' + queryString : '');
    }

    function syncCategoryLinks(filters) {
      $all('.lc-cats a.lc-cat').forEach(function (link) {
        var categoryId = (link.getAttribute('data-category-id') || '').trim();
        link.href = categoryHref(categoryId, filters);
      });
    }

    function setMetaTotal(total, filters, supplierOnly) {
      if (!metaEl) return;
      metaEl.textContent = '';
      var onlyStock = !!(filters && filters.stockOnly);

      metaEl.appendChild(document.createTextNode('实验室 '));
      var bold = document.createElement('b');
      bold.textContent = String(total);
      metaEl.appendChild(bold);
      metaEl.appendChild(document.createTextNode(' 件'));
      if (!onlyStock) {
        var stockTotal = document.createElement('span');
        stockTotal.textContent = ' · 有库存 ' + String(state.stockTotal) + ' 件';
        metaEl.appendChild(stockTotal);
      }
      var shown = document.createElement('span');
      shown.textContent = ' · 已显示 ' + String(grid.children.length) + ' 件';
      metaEl.appendChild(shown);
      if (supplierOnly > 0) {
        var extra = document.createElement('span');
        extra.className = 'lc-supplier-count';
        extra.textContent = ' · 立创另有 ' + String(supplierOnly) + ' 件';
        metaEl.appendChild(extra);
      }

      if (onlyStock) {
        var stockMeta = document.createElement('span');
        stockMeta.textContent = ' · 只看有库存';
        metaEl.appendChild(stockMeta);
      } else {
        var stageMeta = document.createElement('span');
        stageMeta.textContent = ' · 先显示有库存';
        metaEl.appendChild(stageMeta);
      }
      if (filters && filters.package) {
        var pkgMeta = document.createElement('span');
        pkgMeta.textContent = ' · 封装：' + filters.package;
        metaEl.appendChild(pkgMeta);
      }
      if (filters && filters.query) {
        var queryMeta = document.createElement('span');
        queryMeta.textContent = ' · 关键词：' + filters.query;
        metaEl.appendChild(queryMeta);
      }
    }

    function showAlert(message) {
      alertEl.textContent = message;
      setHidden(alertEl, false);
    }

    function hideAlert() {
      alertEl.textContent = '';
      setHidden(alertEl, true);
    }

    function setBusy(on, isMore) {
      results.classList.toggle('is-loading', on);
      results.setAttribute('aria-busy', on ? 'true' : 'false');
      setHidden(loadingEl, !on);
      if (more) {
        more.disabled = !!on;
        more.textContent = on && isMore ? '加载中…' : moreLabelText();
      }
    }

    // ---------------------------------------------------------- 卡片渲染
    function buildCard(item) {
      if (!item || !item.item_key) return null;
      var key = String(item.item_key);

      var card = document.createElement('article');
      card.className = 'lc-item';
      card.setAttribute('data-item-key', key);
      card.setAttribute('data-catalog-code',
        item.catalog_code ? String(item.catalog_code) : '');

      var supplierOnly = item.supplier_status === 'ready' &&
        (item.lab_quantity === null || item.lab_quantity === undefined);
      if (supplierOnly) card.setAttribute('data-supplier-only', '1');
      var link = document.createElement('a');
      link.className = 'lc-item-link';
      if (supplierOnly) {
        link.href = typeof item.source_url === 'string' ? item.source_url : '';
        if (!link.href) link.removeAttribute('href');
        else {
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
        }
      } else {
        link.href = itemHref(key);
      }

      var media = document.createElement('div');
      media.className = 'lc-item-media';
      var imageUrl = typeof item.image_url === 'string' ? item.image_url.trim() : '';
      if (imageUrl) {
        var image = document.createElement('img');
        image.className = 'lc-item-img';
        image.src = imageSrc(imageUrl);
        var proxySrc = proxyImageSrc(imageUrl);
        if (proxySrc && proxySrc !== image.getAttribute('src')) {
          image.setAttribute('data-proxy-src', proxySrc);
        }
        image.setAttribute('referrerpolicy', 'no-referrer');
        image.alt = item.name ? String(item.name) : '器件图片';
        image.loading = 'lazy';
        image.decoding = 'async';
        media.appendChild(image);
      } else {
        media.appendChild(makeImagePlaceholder());
      }

      var bodyEl = document.createElement('div');
      bodyEl.className = 'lc-item-body';

      var code = document.createElement('div');
      code.className = 'lc-item-code';
      // 与服务端模板一致：没有 C 编号时直接显示 item_key（lab:<id>）。
      code.textContent = item.catalog_code ? String(item.catalog_code) : key;

      var name = document.createElement('h3');
      name.className = 'lc-item-name';
      name.textContent = item.name ? String(item.name) : '未命名器件';

      var meta = document.createElement('div');
      meta.className = 'lc-item-meta';
      var metaParts = [];
      // 顺序与服务端模板保持一致：MPN、品牌、封装。
      if (item.mpn) metaParts.push(String(item.mpn));
      if (item.brand) metaParts.push(String(item.brand));
      if (item.package) metaParts.push(String(item.package));
      if (!metaParts.length && item.category_name) metaParts.push(String(item.category_name));
      meta.textContent = metaParts.length ? metaParts.join(' · ') : '—';
      if (item.supplier_status === 'ready') {
        var badge = document.createElement('span');
        badge.className = 'lc-source-badge';
        badge.textContent = supplierOnly ? '立创资料' : '含立创资料';
        meta.appendChild(document.createTextNode(' '));
        meta.appendChild(badge);
      }

      var foot = document.createElement('div');
      foot.className = 'lc-item-foot';

      var quantity = Number(item.lab_quantity);
      var hasStock = !!item.has_stock || (isFinite(quantity) && quantity > 0);

      var stock = document.createElement('span');
      stock.className = 'lc-stock ' + (hasStock ? 'lc-in-stock' : 'lc-no-stock');
      // 与服务端模板一致：显示实验室总库存；可用量放在 title 里，
      // 避免初次渲染和 JS 追加卡片出现两套措辞。
      stock.textContent = supplierOnly
        ? '实验室无库存'
        : hasStock
          ? '库存 ' + formatQuantity(item.lab_quantity)
          : '无库存';
      stock.title = supplierOnly
        ? '该行仅来自立创资料，未进入实验室库存'
        : '实验室库存 ' + formatQuantity(item.lab_quantity) +
          '，可用 ' + formatQuantity(item.lab_available_quantity);

      foot.appendChild(stock);
      if (item.catalog_stock !== null && item.catalog_stock !== undefined) {
        var supplierStock = document.createElement('span');
        supplierStock.className = 'lc-supplier-stock';
        supplierStock.textContent = '立创商城 ' + formatQuantity(item.catalog_stock);
        foot.appendChild(supplierStock);
      }

      // 契约要求卡片脚注带 .lc-item-price。当前 pages.xml 的服务端卡片
      // 还没有价格节点，建议模板同步补上；JS 追加卡片先按契约输出，
      // 价格缺失时显示"价格待询"，不伪造数值。
      var price = document.createElement('span');
      price.className = 'lc-item-price';
      price.textContent = formatPrice(item);
      foot.appendChild(price);

      bodyEl.appendChild(code);
      bodyEl.appendChild(name);
      bodyEl.appendChild(meta);
      bodyEl.appendChild(foot);

      link.appendChild(media);
      link.appendChild(bodyEl);
      card.appendChild(link);
      if (!supplierOnly) {
        var cmpRow = document.createElement('div');
        cmpRow.className = 'lc-item-compare-row';
        var cmpBtn = document.createElement('button');
        cmpBtn.type = 'button';
        cmpBtn.className = 'lc-btn lc-btn-ghost lc-item-compare-btn';
        cmpBtn.setAttribute('data-lc-action', 'compare-toggle');
        cmpBtn.setAttribute('data-item-key', key);
        cmpBtn.setAttribute('data-item-name', item.name ? String(item.name) : key);
        var selected = isCompared(key);
        cmpBtn.setAttribute('aria-pressed', selected ? 'true' : 'false');
        cmpBtn.textContent = selected ? '已选对比' : '加入对比';
        if (selected) cmpBtn.classList.add('is-selected');
        cmpRow.appendChild(cmpBtn);
        card.appendChild(cmpRow);
      }
      return card;
    }

    /** reset=true 时替换整个列表；false 时按 item_key / C 编号去重后追加。 */
    function appendItems(items, reset) {
      var seen = Object.create(null);
      var seenCodes = Object.create(null);
      if (!reset) {
        $all('.lc-item', grid).forEach(function (card) {
          var key = card.getAttribute('data-item-key');
          if (key) seen[key] = true;
          var code = (card.getAttribute('data-catalog-code') || '').trim().toUpperCase();
          if (code) seenCodes[code] = true;
        });
      } else {
        grid.textContent = '';
      }

      var fragment = document.createDocumentFragment();
      (items || []).forEach(function (item) {
        var key = item && item.item_key ? String(item.item_key) : '';
        if (!key || seen[key]) return;
        var code = canonicalC(item);
        if (code && seenCodes[code]) return;
        seen[key] = true;
        if (code) seenCodes[code] = true;
        var card = buildCard(item);
        if (card) fragment.appendChild(card);
      });
      grid.appendChild(fragment);
    }

    // -------------------------------------------------- 双源结果与来源状态
    /** Canonical C code; only a valid C + positive digits may join two rows. */
    function canonicalC(item) {
      var code = item && item.catalog_code ? String(item.catalog_code).trim().toUpperCase() : '';
      if (!/^C[1-9][0-9]*$/.test(code)) {
        var key = item && item.item_key ? String(item.item_key) : '';
        code = key.indexOf('lcsc:') === 0 ? key.slice(5).toUpperCase() : '';
      }
      return /^C[1-9][0-9]*$/.test(code) ? code : '';
    }

    /**
     * Merge once by C code. Laboratory identity, quantity and templates always
     * win; supplier fields only fill blanks. A supplier-only row is omitted
     * under "stock only" because it is not laboratory stock.
     */
    function mergeCatalogResults(localItems, supplierItems, stockOnly) {
      var out = [];
      var byCode = Object.create(null);
      var seenLocalKeys = Object.create(null);
      (localItems || []).forEach(function (item) {
        var key = item && item.item_key ? String(item.item_key) : '';
        if (key && seenLocalKeys[key]) return;
        var copy = Object.assign({}, item);
        var code = canonicalC(copy);
        if (code && byCode[code]) return;
        if (key) seenLocalKeys[key] = true;
        out.push(copy);
        if (code) byCode[code] = copy;
      });
      (supplierItems || []).forEach(function (supplier) {
        var code = canonicalC(supplier);
        var local = code ? byCode[code] : null;
        if (local) {
          Object.keys(supplier).forEach(function (field) {
            if (['name', 'lab_quantity', 'lab_available_quantity', 'lab_template_ids',
                 'has_stock', 'item_key', 'catalog_code'].indexOf(field) !== -1) return;
            var value = supplier[field];
            if (value !== null && value !== '' && !(Array.isArray(value) && !value.length) &&
                (local[field] === null || local[field] === undefined || local[field] === '')) {
              local[field] = value;
            }
          });
          local.supplier_status = 'ready';
          local.supplier_sources = [supplier.source || 'lcsc'];
          return;
        }
        if (stockOnly) return;
        var copy = Object.assign({}, supplier);
        copy.supplier_status = 'ready';
        copy.supplier_sources = [supplier.source || 'lcsc'];
        out.push(copy);
        if (code) byCode[code] = copy;
      });
      return out;
    }

    function supplierStatusText() {
      if (state.supplierStatus === 'loading') return '正在合并立创资料…';
      if (state.supplierStatus === 'unavailable') return '立创暂时不可用，当前只显示本地结果';
      if (state.supplierStatus === 'not_found') return '立创没有匹配资料，当前只显示本地结果';
      if (state.supplierStatus === 'found') return '已合并立创资料';
      return '';
    }

    function renderSupplierStatus() {
      var element = $('.lc-supplier-status', results);
      var text = supplierStatusText();
      if (!text) {
        if (element) element.remove();
        return;
      }
      if (!element) {
        element = document.createElement('div');
        element.className = 'lc-supplier-status';
        element.setAttribute('role', 'status');
        insertBeforeGrid(element);
      }
      element.textContent = text;
    }

    /** Redraw the merged snapshot; a late supplier response never appends a twin card. */
    function renderMergedResults() {
      var filters = state.lastFilters || readFilters();
      var items = mergeCatalogResults(state.localItems, state.supplierItems, filters.stockOnly);
      var localCodes = Object.create(null);
      state.localItems.forEach(function (item) {
        var code = canonicalC(item);
        if (code) localCodes[code] = true;
      });
      var supplierOnly = filters.stockOnly ? 0 : state.supplierItems.filter(function (item) {
        var code = canonicalC(item);
        return !code || !localCodes[code];
      }).length;
      appendItems(items, true);
      setMetaTotal(state.total, filters, supplierOnly);
      // While the supplier is still running, an empty local grid is not yet
      // "not found": the final message waits for both sources.
      syncEmptyState();
      renderSupplierStatus();
    }

    async function performSupplierSearch(filters) {
      if (state.supplierController) {
        try { state.supplierController.abort(); } catch (error) { /* ignore */ }
      }
      var controller = typeof AbortController === 'function' ? new AbortController() : null;
      var sequence = ++state.supplierSequence;
      state.supplierController = controller;
      state.supplierItems = [];
      state.supplierStatus = filters.query ? 'loading' : 'idle';
      renderSupplierStatus();
      if (!filters.query) return;

      var timeout = controller ? window.setTimeout(function () {
        try { controller.abort(); } catch (error) { /* ignore */ }
      }, SUPPLIER_TIMEOUT_MS) : 0;
      try {
        var payload = await postJson(SUPPLIER_ENDPOINT, {
          query: filters.query,
          limit: SUPPLIER_LIMIT,
        }, controller ? controller.signal : undefined);
        if (sequence !== state.supplierSequence) return;
        var result = payload && payload.result;
        if (!result || result.error) {
          state.supplierStatus = 'unavailable';
        } else {
          state.supplierItems = Array.isArray(result.items) ? result.items : [];
          state.supplierStatus = result.status === 'unavailable' ? 'unavailable'
            : result.status === 'not_found' ? 'not_found'
            : state.supplierItems.length ? 'found' : result.status || 'not_found';
        }
        renderMergedResults();
      } catch (error) {
        if (sequence !== state.supplierSequence) return;
        if (error && error.name === 'AbortError') {
          if (state.supplierController !== controller) return;
          state.supplierStatus = 'unavailable';
        } else {
          state.supplierStatus = 'unavailable';
        }
        renderMergedResults();
      } finally {
        if (timeout) window.clearTimeout(timeout);
        if (state.supplierController === controller) state.supplierController = null;
      }
    }

    // ---------------------------------------------------------- URL 同步
    function syncUrl(mode, filters) {
      if (mode !== 'push' && mode !== 'replace') return;
      try {
        var url = new URL(window.location.href);
        if (filters.query) url.searchParams.set('q', filters.query);
        else url.searchParams.delete('q');
        if (filters.categoryId) url.searchParams.set('category_id', String(filters.categoryId));
        else url.searchParams.delete('category_id');
        if (filters.package) url.searchParams.set('package', filters.package);
        else url.searchParams.delete('package');
        if (filters.stockOnly) url.searchParams.set('stock_only', '1');
        else url.searchParams.delete('stock_only');
        // 游标属于"加载更多"的内部状态，不写进地址栏。
        url.searchParams.delete('cursor');

        var target = url.pathname + url.search + url.hash;
        var current = window.location.pathname + window.location.search + window.location.hash;
        if (target === current) return;

        var historyState = { lcTeamSearch: true };
        if (mode === 'replace') window.history.replaceState(historyState, '', target);
        else window.history.pushState(historyState, '', target);
      } catch (error) {
        // 地址栏同步失败不影响检索本身（例如受限的嵌入环境）。
      }
    }

    // ---------------------------------------------------------- 检索主流程
    function unwrapSearchData(payload) {
      var result = payload && payload.result;
      if (result && result.ok === true) return { data: result.data || {} };
      if (result && Array.isArray(result.items)) return { data: result };
      var message = '';
      if (result && result.error && typeof result.error.message === 'string') {
        message = result.error.message;
      }
      if (!message && payload && payload.error && payload.error.data &&
          typeof payload.error.data.message === 'string') {
        message = payload.error.data.message;
      }
      if (!message && payload && payload.error && typeof payload.error.message === 'string') {
        message = payload.error.message;
      }
      if (!message || /odoo\s+server\s+error/i.test(message)) {
        message = '检索失败，请稍后重试。';
      }
      return { error: message };
    }

    async function performSearch(reset, historyMode, force) {
      if (!AUTHENTICATED) return;

      var filters = !reset && state.lastFilters ? state.lastFilters : readFilters();
      var requestKey = filtersKey(filters);

      // 打字触发的重复检索直接跳过；显式提交 / 分类切换 / popstate 则强制刷新。
      if (reset && !force && requestKey === state.lastKey && !hasMore()) return;
      if (!reset && !hasMore()) return;

      var categoryNumber = parseInt(filters.categoryId, 10);
      if (!isFinite(categoryNumber)) categoryNumber = null;

      var sequence = ++state.sequence;
      if (reset) {
        // 新一轮检索开始时让旧供应商响应失效，避免旧查询的结果覆盖新界面。
        state.supplierSequence += 1;
        if (state.supplierController) {
          try { state.supplierController.abort(); } catch (error) { /* ignore */ }
          state.supplierController = null;
        }
      }
      if (state.controller) {
        try {
          state.controller.abort();
        } catch (error) {
          // 某些旧实现没有 abort，忽略即可；序号校验仍然兜底。
        }
      }
      var controller = typeof AbortController === 'function' ? new AbortController() : null;
      state.controller = controller;
      state.loading = true;
      setBusy(true, !reset);
      hideAlert();
      var signal = controller ? controller.signal : undefined;

      try {
        if (reset) {
          var baseBody = {
            query: filters.query,
            category_id: categoryNumber,
            packages: filters.package ? [filters.package] : [],
            cursor: null,
          };
          var stockPromise = postJson(SEARCH_ENDPOINT, Object.assign({}, baseBody, {
            stock_only: true,
            limit: PAGE_SIZE,
          }), signal).then(function (payload) {
            return { payload: payload };
          }, function (error) {
            return { error: error };
          });
          var allPromise = filters.stockOnly ? Promise.resolve({ skipped: true })
            : postJson(SEARCH_ENDPOINT, Object.assign({}, baseBody, {
              stock_only: false,
              limit: 1,
            }), signal).then(function (payload) {
              return { payload: payload };
            }, function (error) {
              return { error: error };
            });

          var batch = await Promise.all([stockPromise, allPromise]);
          if (sequence !== state.sequence) return;
          if (batch[0].error) throw batch[0].error;

          var stockResult = unwrapSearchData(batch[0].payload);
          if (stockResult.error) {
            showAlert(stockResult.error);
            syncEmptyState();
            return;
          }
          var stockData = stockResult.data || {};
          var allData = null;
          if (!filters.stockOnly && batch[1].payload && !batch[1].error) {
            var allResult = unwrapSearchData(batch[1].payload);
            if (!allResult.error) allData = allResult.data || {};
          }

          var items = Array.isArray(stockData.items) ? stockData.items : [];
          var stockTotal = Number(stockData.total) || 0;
          var allTotal = filters.stockOnly
            ? stockTotal
            : (allData ? (Number(allData.total) || 0) : stockTotal);
          if (allTotal < stockTotal) allTotal = stockTotal;

          state.localItems = items.slice();
          state.stockCursor = stockData.next_cursor ? String(stockData.next_cursor) : null;
          state.unstockCursor = null;
          state.unstockStarted = false;
          state.stage = filters.stockOnly ? 'stock-only' : 'stock';
          state.stockTotal = stockTotal;
          state.allTotal = allTotal;
          state.total = filters.stockOnly ? stockTotal : allTotal;
          state.hasUnstocked = !filters.stockOnly && allTotal > stockTotal;
          state.lastKey = requestKey;
          state.lastFilters = filters;
          performSupplierSearch(filters);
          renderMergedResults();
          hideAlert();
          syncResultAttributes();
          syncMoreButton();
          syncCategoryLinks(filters);
          syncUrl(historyMode, filters);
          refreshPackageFacets(filters);
          return;
        }

        var mode = state.stage === 'unstock' ? 'unstock' : 'stock';
        if (state.stage === 'stock' && !state.stockCursor && state.hasUnstocked) {
          mode = 'unstock';
        }
        var cursor = mode === 'unstock' ? state.unstockCursor : state.stockCursor;
        var pageBody = {
          query: filters.query,
          category_id: categoryNumber,
          packages: filters.package ? [filters.package] : [],
          cursor: cursor || null,
          limit: PAGE_SIZE,
        };
        if (mode === 'unstock') pageBody.without_stock = true;
        else pageBody.stock_only = true;

        var payload = await postJson(SEARCH_ENDPOINT, pageBody, signal);
        if (sequence !== state.sequence) return;
        var pageResult = unwrapSearchData(payload);
        if (pageResult.error) {
          showAlert(pageResult.error);
          syncEmptyState();
          return;
        }
        var data = pageResult.data || {};
        var pageItems = Array.isArray(data.items) ? data.items : [];
        var moreItems = [];
        state.lastKey = requestKey;
        state.lastFilters = filters;
        if (mode === 'unstock') {
          state.stage = 'unstock';
          state.unstockStarted = true;
          state.unstockCursor = data.next_cursor ? String(data.next_cursor) : null;
          state.localItems = state.localItems.concat(pageItems);
          moreItems = pageItems;
        } else {
          state.stockCursor = data.next_cursor ? String(data.next_cursor) : null;
          if (filters.stockOnly) {
            state.stockTotal = Number(data.total) || state.stockTotal;
            state.total = state.stockTotal;
          }
          state.localItems = state.localItems.concat(pageItems);
          moreItems = pageItems;
        }
        if (state.supplierItems.length) {
          renderMergedResults();
        } else {
          appendItems(moreItems, false);
          setMetaTotal(state.total, filters, 0);
          syncEmptyState();
        }
        hideAlert();
        syncResultAttributes();
        syncMoreButton();
        syncCategoryLinks(filters);
        syncUrl(historyMode, filters);
      } catch (error) {
        if (error && error.name === 'AbortError') return;
        if (sequence !== state.sequence) return;
        showAlert(error && error.userMessage ? error.userMessage : '网络异常，请重试。');
        syncEmptyState();
      } finally {
        // 旧请求不能清掉新请求的加载态，所以只在序号仍是最新时收尾。
        if (sequence === state.sequence) {
          state.loading = false;
          state.controller = null;
          setBusy(false, false);
        }
      }
    }

    // ---------------------------------------------------------- 事件绑定
    var debounceTimer = 0;
    var composing = false;

    function cancelDebounce() {
      if (debounceTimer) {
        window.clearTimeout(debounceTimer);
        debounceTimer = 0;
      }
    }

    function queueDebouncedSearch() {
      cancelDebounce();
      debounceTimer = window.setTimeout(function () {
        debounceTimer = 0;
        var filters = readFilters();
        if (filtersKey(filters) === state.lastKey && !hasMore()) return;
        performSearch(true, 'replace', false);
      }, 450);
    }

    if (form) {
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        cancelDebounce();
        performSearch(true, 'push', true);
      });
    }

    if (input) {
      input.addEventListener('compositionstart', function () {
        composing = true;
      });
      input.addEventListener('compositionend', function () {
        composing = false;
        queueDebouncedSearch(); // 中文输入法组合结束后再检索
      });
      input.addEventListener('input', function () {
        if (composing) return;
        queueDebouncedSearch();
      });
    }

    if (stockOnlyInput) {
      stockOnlyInput.addEventListener('change', function () {
        cancelDebounce();
        performSearch(true, 'push', true);
      });
    }

    var cats = $('.lc-cats');
    if (cats) {
      cats.addEventListener('click', function (event) {
        var link = event.target && event.target.closest ? event.target.closest('a.lc-cat') : null;
        if (!link || !cats.contains(link)) return;
        if (link.getAttribute('href')) event.preventDefault();

        var categoryId = (link.getAttribute('data-category-id') || '').trim();
        state.categoryId = categoryId;
        setActiveCategory(categoryId);
        cancelDebounce();
        performSearch(true, 'push', true);
      });
    }

    // ---------------------------------------------------------- 多选对比（2-4 颗）+ 导出 CSV
    var compareItems = []; // [{ key, name }]
    var compareBar = $('[data-lc-compare-bar="1"]');
    var compareChips = $('[data-lc-compare-chips="1"]');
    var compareOpenBtn = $('[data-lc-action="compare-open"]');
    var compareClearBtn = $('[data-lc-action="compare-clear"]');
    var compareModal = $('[data-lc-compare-modal="1"]');
    var compareCloseBtn = $('[data-lc-action="compare-close"]');
    var compareLoading = $('[data-lc-compare-loading="1"]');
    var compareError = $('[data-lc-compare-error="1"]');
    var compareHead = $('[data-lc-compare-head="1"]');
    var compareBody = $('[data-lc-compare-body="1"]');
    var exportBtn = $('[data-lc-action="export-inventory"]');

    function isCompared(key) {
      return compareItems.some(function (it) { return it.key === key; });
    }

    function syncCompareUi() {
      $all('[data-lc-action="compare-toggle"]', grid).forEach(function (btn) {
        var key = btn.getAttribute('data-item-key') || '';
        var on = isCompared(key);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        btn.classList.toggle('is-selected', on);
        btn.textContent = on ? '已选对比' : '加入对比';
      });
      if (!compareBar) return;
      setHidden(compareBar, compareItems.length === 0);
      if (compareChips) {
        compareChips.textContent = '';
        compareItems.forEach(function (it) {
          var chip = document.createElement('span');
          chip.className = 'lc-badge lc-compare-chip';
          chip.textContent = it.name || it.key;
          var rm = document.createElement('button');
          rm.type = 'button';
          rm.className = 'lc-compare-chip-rm';
          rm.setAttribute('aria-label', '移除 ' + (it.name || it.key));
          rm.textContent = '×';
          rm.addEventListener('click', function () {
            compareItems = compareItems.filter(function (row) { return row.key !== it.key; });
            syncCompareUi();
          });
          chip.appendChild(rm);
          compareChips.appendChild(chip);
        });
      }
      if (compareOpenBtn) {
        compareOpenBtn.disabled = compareItems.length < 2 || compareItems.length > 4;
        compareOpenBtn.textContent = '参数横排对比 (' + String(compareItems.length) + '/4)';
      }
    }

    function toggleCompare(key, name) {
      if (!key) return;
      if (isCompared(key)) {
        compareItems = compareItems.filter(function (it) { return it.key !== key; });
        syncCompareUi();
        return;
      }
      if (compareItems.length >= 4) {
        showAlert('最多同时对比 4 颗器件，请先移除一颗再添加。');
        return;
      }
      hideAlert();
      compareItems.push({ key: key, name: name || key });
      syncCompareUi();
    }

    function renderCompareTable(details) {
      if (!compareHead || !compareBody) return;
      compareHead.textContent = '';
      compareBody.textContent = '';

      var headRow = document.createElement('tr');
      var thAttr = document.createElement('th');
      thAttr.setAttribute('scope', 'col');
      thAttr.textContent = '对比项';
      headRow.appendChild(thAttr);
      details.forEach(function (d) {
        var th = document.createElement('th');
        th.setAttribute('scope', 'col');
        var item = (d && d.item) || {};
        var a = document.createElement('a');
        a.className = 'lc-compare-col-link';
        a.href = itemHref(item.item_key || '');
        a.textContent = (item.catalog_code ? item.catalog_code + ' · ' : '') + (item.name || item.item_key || '—');
        th.appendChild(a);
        headRow.appendChild(th);
      });
      compareHead.appendChild(headRow);

      var rows = [
        { label: '制造商型号 (MPN)', values: details.map(function (d) { return (d.item && d.item.mpn) || '—'; }) },
        { label: '品牌', values: details.map(function (d) { return (d.item && d.item.brand) || '—'; }) },
        { label: '封装', values: details.map(function (d) { return (d.item && d.item.package) || '—'; }) },
        { label: '实验室可用', values: details.map(function (d) { return formatQuantity(d.item && d.item.lab_available_quantity); }) },
        { label: '参考单价', values: details.map(function (d) { return formatPrice((d && d.item) || {}); }) }
      ];

      var paramNames = [];
      var seenParams = Object.create(null);
      var paramMaps = details.map(function (d) {
        var map = Object.create(null);
        ((d && d.parameters) || []).forEach(function (p) {
          var pName = p && (p.name || p.code);
          if (!pName) return;
          if (!seenParams[pName]) {
            seenParams[pName] = true;
            paramNames.push(pName);
          }
          map[pName] = p.value || '—';
        });
        return map;
      });
      paramNames.forEach(function (pName) {
        rows.push({
          label: pName,
          values: paramMaps.map(function (map) { return map[pName] || '—'; })
        });
      });

      rows.forEach(function (row) {
        var first = row.values[0];
        var differs = row.values.some(function (val) { return val !== first; });
        var tr = document.createElement('tr');
        if (differs) tr.className = 'is-diff';
        var th = document.createElement('th');
        th.setAttribute('scope', 'row');
        th.textContent = row.label + (differs ? ' *' : '');
        tr.appendChild(th);
        row.values.forEach(function (val) {
          var td = document.createElement('td');
          td.textContent = val;
          tr.appendChild(td);
        });
        compareBody.appendChild(tr);
      });
    }

    function openCompareDrawer() {
      if (!compareModal || compareItems.length < 2) return;
      setHidden(compareModal, false);
      if (compareModal.focus) compareModal.focus();
      setHidden(compareLoading, false);
      setHidden(compareError, true);
      if (compareHead) compareHead.textContent = '';
      if (compareBody) compareBody.textContent = '';

      Promise.all(compareItems.map(function (it) {
        return postJson('/lab/api/catalog/detail', { item_key: it.key }).then(function (payload) {
          var res = payload && payload.result;
          if (res && res.ok === true && res.data) return res.data;
          if (res && res.item) return res;
          throw requestError((res && res.error && res.error.message) || '读取器件详情失败');
        });
      })).then(function (details) {
        setHidden(compareLoading, true);
        renderCompareTable(details);
      }).catch(function (err) {
        setHidden(compareLoading, true);
        if (compareError) {
          compareError.textContent = (err && err.userMessage) || (err && err.message) || '加载对比参数失败。';
          setHidden(compareError, false);
        }
      });
    }

    function closeCompareDrawer() {
      if (!compareModal) return;
      setHidden(compareModal, true);
    }

    grid.addEventListener('click', function (event) {
      var btn = event.target && event.target.closest ? event.target.closest('[data-lc-action="compare-toggle"]') : null;
      if (!btn || !grid.contains(btn)) return;
      event.preventDefault();
      event.stopPropagation();
      toggleCompare(btn.getAttribute('data-item-key'), btn.getAttribute('data-item-name'));
    });

    if (compareOpenBtn) compareOpenBtn.addEventListener('click', openCompareDrawer);
    if (compareClearBtn) {
      compareClearBtn.addEventListener('click', function () {
        compareItems = [];
        syncCompareUi();
      });
    }
    if (compareCloseBtn) compareCloseBtn.addEventListener('click', closeCompareDrawer);
    if (compareModal) {
      compareModal.addEventListener('click', function (event) {
        if (event.target === compareModal) closeCompareDrawer();
      });
      document.addEventListener('keydown', function (event) {
        if (event.key === 'Escape' && !compareModal.hasAttribute('hidden')) {
          event.preventDefault();
          closeCompareDrawer();
        }
      });
    }

    if (exportBtn && window.LC && typeof window.LC.confirmExport === 'function') {
      exportBtn.addEventListener('click', function () {
        var filters = readFilters();
        var catNum = parseInt(filters.categoryId, 10);
        window.LC.confirmExport({
          title: '导出仓库器件库存 CSV',
          endpointKey: 'exportInventoryCsv',
          filename: 'lab-inventory.csv',
          params: {
            q: filters.query || '',
            category_id: isFinite(catNum) ? catNum : '',
            package: filters.package || '',
            stock_only: filters.stockOnly ? '1' : ''
          },
          includes: [
            '立创编号、名称、制造商型号(MPN)、封装',
            '实验室可用数量（严格来自 stock.quant）、主库位码、实物袋数',
            '生效低库存阈值、立创参考单价与币种'
          ],
          excludes: [
            '供应商实时可售库存（不混入实验室台账）',
            '账号信息、操作流水与历史价格记录'
          ]
        });
      });
    }

    bindMoreButton(more);

    window.addEventListener('popstate', function () {
      // 只有仍停留在仓库页时才按 URL 重新检索；跨文档导航交给浏览器。
      if (window.location.pathname !== pagePath) return;

      var params = new URLSearchParams(window.location.search);
      var query = params.get('q') || '';
      var categoryId = (params.get('category_id') || '').trim();
      var pkg = (params.get('package') || '').trim();
      var stockFlag = (params.get('stock_only') || '').toLowerCase();
      var onlyStock = stockFlag === '1' || stockFlag === 'true' ||
        stockFlag === 'on' || stockFlag === 'yes';

      if (input) input.value = query;
      if (stockOnlyInput) stockOnlyInput.checked = onlyStock;
      state.package = pkg;
      if (packageInput) packageInput.value = pkg;
      if (packageDropdown) packageDropdown.setValue(pkg, false);
      state.categoryId = categoryId;
      setActiveCategory(categoryId);

      // popstate 是"地址栏已经变了"，必须按 URL 重查，不做相同参数短路。
      state.lastKey = '';
      state.lastFilters = null;
      performSearch(true, 'none', true);
    });

    // A deep link with q was rendered server-side from local rows only. Run
    // the same dual-source path once so that query gets the supplier half too.
    if ((initialParams.get('q') || '').trim()) {
      performSearch(true, 'none', true);
    }
  }

  // ------------------------------------------------------------------ 账号菜单
  function initAccountMenu() {
    var trigger = $('[data-lc-action="account-toggle"]');
    var menu = $('[data-lc-account-menu]');
    if (!trigger || !menu) return;

    function setOpen(open) {
      setHidden(menu, !open);
      trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
    }

    trigger.addEventListener('click', function (event) {
      event.preventDefault();
      var isOpen = trigger.getAttribute('aria-expanded') === 'true';
      setOpen(!isOpen);
    });

    document.addEventListener('click', function (event) {
      if (trigger.getAttribute('aria-expanded') !== 'true') return;
      var target = event.target;
      if (menu.contains(target) || trigger.contains(target)) return;
      setOpen(false);
    });

    document.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape') return;
      if (trigger.getAttribute('aria-expanded') !== 'true') return;
      event.preventDefault();
      setOpen(false);
      if (trigger.focus) trigger.focus();
    });
  }

  // ------------------------------------------------------------------ 导航抽屉
  /* 窄屏（≤1100px）把桌面左侧栏换成可开合抽屉（断点与 team.css 的 .lc-shell 一致）。
   * 契约：默认关闭（visibility:hidden，链接不进 Tab 序列）；Escape / 遮罩 / 点链接
   * / 视口变宽 都关闭；打开时焦点进第一个链接，关闭时还回菜单按钮。
   * 宽屏不参与：按钮 display:none，nav 就是左侧栏里的纵向列表。
   * 窄屏抽屉盖在 sticky 顶栏之上（见 team.css 的层级取舍），顶栏菜单按钮被遮罩
   * 覆盖，所以触控关闭用抽屉内的 .lc-nav-close 手柄；关闭后焦点仍回菜单按钮。 */
  function initNavDrawer() {
    var toggle = $('[data-lc-action="nav-toggle"]');
    var nav = document.getElementById('lc-nav');
    if (!toggle || !nav) return;
    var scrim = $('.lc-nav-scrim');
    var closeHandle = $('.lc-nav-close', nav);

    /* 无障碍契约：窄屏关闭时侧栏加 inert + aria-hidden，链接不进 Tab 序列与无障碍树
     * （只靠 translateX 移到屏外不够）；打开时把背景（顶栏与正文）设为 inert，
     * 焦点只能在抽屉内，Esc/遮罩关闭后还回菜单按钮；视口变宽恢复为普通侧栏。 */
    var narrowQuery = window.matchMedia ? window.matchMedia('(max-width: 1100px)') : null;
    /* 背景 = 抽屉之外所有可交互区域：正文、"跳到主要内容"、页脚、账号区（退出/登录）、
     * 品牌链接，以及顶栏菜单按钮（抽屉盖在顶栏之上，它已被遮罩覆盖，不能再被读屏
     * 找到或 Tab 到；关闭时先解除 inert 再把焦点还给它）。逐个 inert 而不是把整个
     * 顶栏 inert，是为了不牵连将来可能加在顶栏里的其它元素——目前它们都已列出。 */
    var backdrop = [
      document.getElementById('lc-main'),
      document.querySelector('.lc-skip'),
      document.querySelector('.lc-footer'),
      document.querySelector('.lc-account'),
      document.querySelector('.lc-brand'),
      toggle
    ].filter(Boolean);

    function isNarrow() {
      return narrowQuery ? narrowQuery.matches : false;
    }

    function setInert(node, on) {
      if (!node) return;
      if (on) node.setAttribute('inert', '');
      else node.removeAttribute('inert');
    }

    function syncDrawer() {
      var narrow = isNarrow();
      var opened = isOpen();
      var hiddenNav = narrow && !opened;
      nav.setAttribute('aria-hidden', hiddenNav ? 'true' : 'false');
      setInert(nav, hiddenNav);
      backdrop.forEach(function (node) { setInert(node, narrow && opened); });
      toggle.setAttribute('aria-expanded', opened ? 'true' : 'false');
    }

    function isOpen() {
      return body.classList.contains('lc-nav-open');
    }

    function open() {
      body.classList.add('lc-nav-open');
      toggle.setAttribute('aria-expanded', 'true');
      toggle.setAttribute('aria-label', '关闭主导航');
      if (scrim) setHidden(scrim, false);
      syncDrawer();
      focusFirstLink(0);
    }

    /* 抽屉刚加上 .lc-nav-open 时样式还没重算，此时 focus() 会被 visibility:hidden 拒绝，
     * 所以在下一帧重试几次，直到焦点真的进了抽屉。
     * 目标是第一条导航链接（不是顶部的关闭手柄）：打开抽屉的意图是去某个页面。 */
    function focusFirstLink(attempt) {
      var first = nav.querySelector('.lc-nav a[href]');
      if (!first || !first.focus) return;
      first.focus();
      var inside = document.activeElement && nav.contains(document.activeElement);
      if (!inside && attempt < 4 && window.requestAnimationFrame) {
        window.requestAnimationFrame(function () { focusFirstLink(attempt + 1); });
      }
    }

    function close(returnFocus) {
      if (!isOpen()) return;
      body.classList.remove('lc-nav-open');
      toggle.setAttribute('aria-expanded', 'false');
      toggle.setAttribute('aria-label', '打开主导航');
      if (scrim) setHidden(scrim, true);
      syncDrawer();
      if (returnFocus && toggle.focus) toggle.focus();
    }

    toggle.addEventListener('click', function () {
      if (isOpen()) close(true);
      else open();
    });
    if (scrim) {
      scrim.addEventListener('click', function () { close(true); });
    }
    /* 抽屉内关闭手柄：窄屏抽屉在顶栏之上，菜单按钮被遮罩盖住，触控关闭走这里。 */
    if (closeHandle) {
      closeHandle.addEventListener('click', function () { close(true); });
    }
    /* 焦点循环：抽屉打开时能 Tab 到的只有「抽屉内关闭手柄 + 侧栏链接」。
     * 顶栏菜单按钮此时被遮罩覆盖、不可见，不放进循环，否则 Tab 会落到看不见的
     * 元素上；关闭时仍把焦点还给它（用户下次打开/收起都从同一入口继续）。
     * 到最后一项回第一个，Shift+Tab 到第一项回最后一个；焦点若跑到别处也拉回来。 */
    function trapTargets() {
      var list = [];
      // 桌面侧栏不渲染手柄（display:none），不能把不可见节点放进 Tab 循环
      if (closeHandle && closeHandle.getClientRects().length) list.push(closeHandle);
      Array.prototype.forEach.call(
        nav.querySelectorAll('a[href], button:not([disabled]):not(.lc-nav-close)'),
        function (node) {
          if (node.getClientRects().length) list.push(node);
        });
      return list;
    }

    document.addEventListener('keydown', function (event) {
      if (event.key !== 'Tab' || !isOpen()) return;
      var list = trapTargets();
      if (!list.length) return;
      var active = document.activeElement;
      var index = list.indexOf(active);
      if (event.shiftKey) {
        if (index <= 0) {
          event.preventDefault();
          list[list.length - 1].focus();
        }
        return;
      }
      if (index < 0 || index === list.length - 1) {
        event.preventDefault();
        list[0].focus();
      }
    });

    document.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape' || !isOpen()) return;
      event.preventDefault();
      close(true);
    });
    // 抽屉里点任何链接即关闭（同页锚点也关，避免遮住目标内容）
    nav.addEventListener('click', function (event) {
      var link = event.target && event.target.closest ? event.target.closest('a') : null;
      if (link && isOpen()) close(false);
    });
    if (window.matchMedia) {
      var mq = window.matchMedia('(max-width: 1100px)');
      var onChange = function (event) {
        if (!event.matches) close(false);
        syncDrawer();
      };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    }
    syncDrawer();
  }

  // ------------------------------------------------------------------ 启动
  function init() {
    var main = document.getElementById('lc-main');
    if (main && !main.hasAttribute('tabindex')) {
      // 让 skip link 跳到正文后，键盘焦点真正落在 main 上。
      main.setAttribute('tabindex', '-1');
    }
    initImageFallbacks();
    initAccountMenu();
    initNavDrawer();
    initLogin();
    // 退出刻意不接管：表单是原生 POST + CSRF 隐藏域（模板 t-att-action 已带基址），
    // 浏览器自己完成 303 跳转。用 fetch 代提交会吞掉 303/网络错误并硬编码跳转目标，
    // 既绕过 CSRF 语义，也会掩盖服务端 origin 问题。
    initWarehouse();
    initDetailPage();
    initStickySearchOffsets();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
