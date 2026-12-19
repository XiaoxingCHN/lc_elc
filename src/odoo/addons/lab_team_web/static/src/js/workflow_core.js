/* ==========================================================================
 * lab_team_web · 业务页面共享运行时（window.LC）
 * --------------------------------------------------------------------------
 * 原生 ES2019，无框架、无打包器、无内联脚本（CSP script-src 'self'）。
 * 加载顺序：workflow_core.js -> team.js -> pages/<page_id>.js，全部 defer。
 *
 * 职责（只做"外壳级"的公共事，不含任何业务规则）：
 *   1. 解析 body[data-workflow-config]（服务端下发的地址/权限/上限）；
 *   2. 统一 JSON-RPC 调用与错误收敛（按 error.code 分支，不解析 message）；
 *   3. 幂等提交：一次新提交 = 一个 request_key；**结果未知时同 payload 同 key 重试**，
 *      确认失败或用户改输入时换新 key；不自动重试、不在加载时自动提交；
 *   4. 状态区六态（loading/empty/denied/error/unknown/success）；
 *   5. 表单工具（防重复提交、字段错误、值读取）；
 *   6. DOM/格式化/扫码预判等小工具（一律 textContent，禁止 HTML 拼接）。
 *
 * 不做的事：
 *   * 不读写 localStorage 存业务数据/凭据；幂等键只存 sessionStorage（30 分钟）；
 *   * 不接管登录/退出（登录页由 team.js + 原生 /web/session/authenticate 完成，
 *     退出是原生 POST 表单 + CSRF）；
 *   * 不实现任何页面交互（那是 pages/*.js 与三路 UI 子任务的事）。
 * ========================================================================== */
(function () {
  'use strict';

  var body = document.body;
  if (!body || !body.classList.contains('lc-body')) return;

  /* ------------------------------------------------------------------ 配置 */
  var DEFAULT_CONFIG = {
    version: 1,
    base: '',
    page: '',
    domain: '',
    authenticated: false,
    // 身份命名空间（uid + company）：未决提交按"人 + 公司"隔离存储，
    // 换账号/公司后绝不会看到别人的未决操作（server 在 data-workflow-config 下发）。
    identity: { uid: null, company_id: null },
    endpoints: {
      workbenchSummary: '/lab/api/workbench/summary',
      bagVoid: '/lab/api/inventory/bag_void',
      pendingImportPreview: '/lab/api/inventory/pending/import_preview',
      pendingImportCommit: '/lab/api/inventory/pending/import_commit',
      boardIbomGet: '/lab/api/projects/board/ibom_get',
      boardIbomSave: '/lab/api/projects/board/ibom_save',
      catalogFacets: '/lab/api/catalog/facets',
      catalogEquivalents: '/lab/api/catalog/equivalents',
      catalogNotesList: '/lab/api/catalog/notes/list',
      catalogNotesCreate: '/lab/api/catalog/notes/create',
      catalogNotesArchive: '/lab/api/catalog/notes/archive',
      inventoryHealthSummary: '/lab/api/inventory/health_summary',
      inventoryThresholdSet: '/lab/api/inventory/threshold_set',
      projectsBomLineUpdate: '/lab/api/projects/bom_line/update',
      exportInventoryCsv: '/lab/api/export/inventory.csv',
      exportProjectShortageCsv: '/lab/api/export/project_shortage.csv',
      exportHistoryCsv: '/lab/api/export/history.csv'
    },
    urls: {},
    permissions: {},
    // 用户时区相对 UTC 的分钟偏移（东八区 +480）；null 时回退浏览器本地时区。
    tz_offset_minutes: null,
    limits: { pageSize: 24, maxPageSize: 100, maxIssueLines: 100,
              maxPendingCount: 100, labelMaxIds: 200, labelMaxCopies: 200,
              labelMinMm: 5 },
    attempt: { prefix: 'lc-wf-attempt:', ttlMs: 1800000 },
    timeouts: { submitMs: 30000, readMs: 20000 }
  };

  function parseConfig(raw) {
    var parsed = null;
    if (typeof raw === 'string' && raw) {
      try {
        parsed = JSON.parse(raw);
      } catch (error) {
        parsed = null;
      }
    }
    var config = parsed && typeof parsed === 'object' ? parsed : {};
    var merged = {};
    Object.keys(DEFAULT_CONFIG).forEach(function (key) {
      if (key === 'endpoints') {
        var mergedEndpoints = {};
        Object.keys(DEFAULT_CONFIG.endpoints).forEach(function (ep) {
          mergedEndpoints[ep] = DEFAULT_CONFIG.endpoints[ep];
        });
        if (config.endpoints && typeof config.endpoints === 'object') {
          Object.keys(config.endpoints).forEach(function (ep) {
            mergedEndpoints[ep] = config.endpoints[ep];
          });
        }
        merged.endpoints = mergedEndpoints;
        return;
      }
      merged[key] = config[key] === undefined ? DEFAULT_CONFIG[key] : config[key];
    });
    // 服务端渲染的兜底（配置缺失时仍能工作）
    if (!merged.base) merged.base = normalizeBase(body.getAttribute('data-base'));
    if (!merged.authenticated) {
      merged.authenticated = body.getAttribute('data-authenticated') === '1';
    }
    if (!merged.page) merged.page = body.getAttribute('data-active-page') || '';
    return merged;
  }

  function normalizeBase(value) {
    var base = typeof value === 'string' ? value.trim() : '';
    if (!base) return '';
    while (base.length > 1 && base.charAt(base.length - 1) === '/') {
      base = base.slice(0, -1);
    }
    if (base.charAt(0) !== '/') base = '/' + base;
    return base === '/' ? '' : base;
  }

  var CONFIG = parseConfig(body.getAttribute('data-workflow-config'));
  var BASE = CONFIG.base;

  /* ------------------------------------------------------------------ 小工具 */
  function qs(selector, root) {
    return (root || document).querySelector(selector);
  }

  function qsa(selector, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(selector));
  }

  function setHidden(node, hidden) {
    if (!node) return;
    if (hidden) node.setAttribute('hidden', 'hidden');
    else node.removeAttribute('hidden');
  }

  function setText(node, text) {
    if (node) node.textContent = text === null || text === undefined ? '' : String(text);
  }

  function clear(node) {
    if (!node) return;
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  /** 建元素：只接受安全的属性名，永不设置 on* 事件属性，也永不注入原始 HTML。 */
  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    var map = attrs || {};
    Object.keys(map).forEach(function (name) {
      var value = map[name];
      if (value === null || value === undefined || value === false) return;
      if (/^on/i.test(name)) return;                       // 内联事件一律忽略
      if (name === 'text') {
        node.textContent = String(value);
        return;
      }
      if (name === 'class' || name === 'className') {
        node.className = String(value);
        return;
      }
      // 明确拒绝 HTML/脚本相关属性名（防止有人把 HTML 注入当捷径）
      if (name === 'html' || name === 'innerHTML' || name === 'outerHTML') return;
      if (name === 'disabled' || name === 'checked' || name === 'hidden' ||
          name === 'required' || name === 'readOnly') {
        node[name === 'readOnly' ? 'readOnly' : name] = !!value;
        return;
      }
      node.setAttribute(name, String(value));
    });
    appendChildren(node, children);
    return node;
  }

  function appendChildren(node, children) {
    if (children === null || children === undefined) return;
    if (Array.isArray(children)) {
      children.forEach(function (child) { appendChildren(node, child); });
      return;
    }
    node.appendChild(children instanceof Node ? children
      : document.createTextNode(String(children)));
  }

  function on(root, selector, type, handler) {
    var scope = root || document;
    scope.addEventListener(type, function (event) {
      var target = event.target;
      if (!target || !target.closest) return;
      var match = target.closest(selector);
      if (!match || !scope.contains(match)) return;
      handler.call(match, event, match);
    });
  }

  function debounce(fn, ms) {
    var timer = 0;
    return function () {
      var args = arguments;
      var self = this;
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(function () {
        timer = 0;
        fn.apply(self, args);
      }, Math.max(0, ms || 0));
    };
  }

  function query() {
    try {
      return new URLSearchParams(window.location.search);
    } catch (error) {
      return new URLSearchParams('');
    }
  }

  function setQuery(patch) {
    try {
      var url = new URL(window.location.href);
      Object.keys(patch || {}).forEach(function (key) {
        var value = patch[key];
        if (value === null || value === undefined || value === '') url.searchParams.delete(key);
        else url.searchParams.set(key, String(value));
      });
      var target = url.pathname + url.search + url.hash;
      var current = window.location.pathname + window.location.search + window.location.hash;
      if (target !== current) window.history.replaceState({ lcWorkflow: true }, '', target);
    } catch (error) {
      // 地址栏同步失败不影响业务（例如受限嵌入环境）
    }
  }

  function navigate(url, options) {
    var target = String(url || '');
    if (!target || target.charAt(0) !== '/' || target.charAt(1) === '/') {
      // 只允许站内相对路径；绝对 origin 会丢端口并被 CSP form-action 拦
      LC.status.show({ kind: 'error', code: 'VALIDATION_ERROR', message: '目标地址不合法。' });
      return;
    }
    if (options && options.replace) window.location.replace(target);
    else window.location.assign(target);
  }

  /* ------------------------------------------------------------------ UUID / 指纹 */
  function newRequestKey() {
    try {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') {
        return window.crypto.randomUUID();
      }
    } catch (error) {
      // 老浏览器/非安全上下文：走下面的兜底
    }
    var rand = '';
    try {
      var bytes = new Uint8Array(16);
      if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
      else for (var i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
      for (var j = 0; j < bytes.length; j += 1) rand += (bytes[j] + 256).toString(16).slice(1);
    } catch (error) {
      rand = String(Math.random()).slice(2) + String(Math.random()).slice(2);
    }
    return 'lc-' + Date.now().toString(36) + '-' + rand.slice(0, 24);
  }

  /** 稳定序列化（键排序），用于幂等键与"输入是否变化"的判定。 */
  function stableStringify(value) {
    if (value === null || typeof value !== 'object') {
      if (typeof value === 'number' && !isFinite(value)) return 'null';
      return JSON.stringify(value);
    }
    if (Array.isArray(value)) {
      return '[' + value.map(stableStringify).join(',') + ']';
    }
    var keys = Object.keys(value).sort();
    return '{' + keys.map(function (key) {
      return JSON.stringify(key) + ':' + stableStringify(value[key]);
    }).join(',') + '}';
  }

  /** FNV-1a 32 位；只用于本地去重，不作为安全摘要。 */
  function fingerprint(text) {
    var hash = 0x811c9dc5;
    for (var i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = (hash + ((hash << 1) + (hash << 4) + (hash << 7) +
        (hash << 8) + (hash << 24))) >>> 0;
    }
    return ('0000000' + hash.toString(16)).slice(-8);
  }

  function payloadFingerprint(endpoint, params) {
    var filtered = {};
    Object.keys(params || {}).forEach(function (key) {
      if (key === 'request_key') return;      // key 不参与指纹
      filtered[key] = params[key];
    });
    return fingerprint(String(endpoint) + '|' + stableStringify(filtered));
  }

  /* ------------------------------------------------------------------ 未决提交锁（S2-1）
   *
   * 为什么按 scope+endpoint 锁定，而不按 payload 指纹分桶：
   * 按 payload 分桶时，用户在"结果未知"之后把数量从 2 改成 3，就会落到新桶、
   * 拿到新 request_key 并直接发出——服务端如果其实已经记账，就变成两笔
   * （security-round2 S2-1 实测路径）。正确做法是：
   *   * 一个 (user, company, scope, endpoint) 只允许存在一条未决记录；
   *   * 未决期间只有"完全相同的 payload"可以重试，且必须复用原 key；
   *   * payload 变了 → 本地拒绝，不发出请求；只能
   *     (a) 用原 payload 重试，或 (b) 用户核对流水后显式 resolveUnknown()。
   * 记录在**发送之前**落盘：页面刷新/崩溃后仍是"未决"，不会静默丢失。
   */
  var attemptMemory = {};

  function attemptPrefix() {
    return (CONFIG.attempt && CONFIG.attempt.prefix) || 'lc-wf-attempt:';
  }

  function attemptNamespace() {
    var identity = CONFIG.identity || {};
    var uid = identity.uid === null || identity.uid === undefined || identity.uid === ''
      ? 'anon' : String(identity.uid);
    var companyId = identity.company_id === null || identity.company_id === undefined ||
      identity.company_id === '' ? '0' : String(identity.company_id);
    return uid + ':' + companyId;
  }

  function attemptKey(scope, endpoint) {
    var clean = function (value) {
      return String(value === null || value === undefined ? '' : value)
        .replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80);
    };
    return attemptPrefix() + attemptNamespace() + ':' + clean(scope) + ':' + clean(endpoint);
  }

  function attemptRead(storageKey) {
    var ttl = (CONFIG.attempt && CONFIG.attempt.ttlMs) || 1800000;
    var record = attemptMemory[storageKey] || null;
    try {
      var raw = window.sessionStorage.getItem(storageKey);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && parsed.key && typeof parsed.at === 'number') record = parsed;
      }
    } catch (error) {
      // sessionStorage 不可用（隐私模式/被禁用）：只用内存
    }
    if (!record) return null;
    if (Date.now() - record.at > ttl) {
      attemptClear(storageKey);
      return null;
    }
    return record;
  }

  function attemptWrite(storageKey, record) {
    attemptMemory[storageKey] = record;
    try {
      window.sessionStorage.setItem(storageKey, JSON.stringify(record));
    } catch (error) {
      // 忽略：内存里仍然有效（此时跨刷新无法恢复，但不影响不重复提交）
    }
  }

  function attemptClear(storageKey) {
    delete attemptMemory[storageKey];
    try {
      window.sessionStorage.removeItem(storageKey);
    } catch (error) {
      // 忽略
    }
  }

  /** 读出未决记录（不带副作用，供页面在加载时判断是否需要横幅/禁用表单）。 */
  function pendingAttempt(scope, endpoint) {
    var record = attemptRead(attemptKey(scope, endpoint));
    if (!record) return null;
    var payload = null;
    try {
      payload = record.payload ? JSON.parse(record.payload) : null;
    } catch (error) {
      payload = null;
    }
    return {
      scope: scope,
      endpoint: endpoint,
      key: record.key,
      fingerprint: record.fingerprint,
      payload: payload,
      at: record.at,
      ageMs: Date.now() - record.at
    };
  }

  /**
   * 显式解除未决提交。**必须**由"已核对记录"的人发起：
   *   resolveUnknown(scope, endpoint, {confirmed: true, verification: 'absent'|'present'})
   * verification 语义：
   *   'absent'  = 已核对流水，确认上一次**没有**入账（页面可放心重新提交）
   *   'present' = 已核对流水，确认上一次**已经**入账（页面不要重发）
   * 缺 confirmed 或 verification 非法 → 拒绝（不允许"点一下就清"）。
   */
  function resolveUnknown(scope, endpoint, options) {
    var opts = options || {};
    var verification = opts.verification;
    if (opts.confirmed !== true ||
        (verification !== 'absent' && verification !== 'present')) {
      return Promise.reject(new ApiError({
        code: 'VALIDATION_ERROR',
        fields: { confirmed: 'required', verification: 'absent|present' },
        message: '解除未决提交前必须先核对作业流水/领用记录，并明确说明'
          + '“已确认未入账（absent）”或“已确认已入账（present）”。'
      }));
    }
    var pending = pendingAttempt(scope, endpoint);
    if (!pending) {
      return Promise.resolve({ cleared: false, verification: verification });
    }
    attemptClear(attemptKey(scope, endpoint));
    return Promise.resolve({
      cleared: true,
      verification: verification,
      requestKey: pending.key
    });
  }

  /* ------------------------------------------------------------------ 错误 */
  var ERROR_TEXT = {
    UNAUTHORIZED: '登录状态已失效，请重新登录。',
    FORBIDDEN: '当前账号没有该操作权限，请联系库存管理员。',
    NOT_FOUND: '找不到该对象（可能已删除或不属于当前公司）。',
    VALIDATION_ERROR: '请检查填写的参数。',
    PRECONDITION_FAILED: '当前条件不满足，无法完成该操作。',
    CONFLICT: '请求内容已变化或系统繁忙，请刷新后重新提交。',
    DUPLICATE_REQUEST: '该请求已处理，没有重复入账。',
    INTERNAL_ERROR: '服务器处理失败，请把错误编号提供给管理员。',
    AMBIGUOUS_MATERIAL: '同一立创编号存在多个本地档案，请先选择具体档案。'
  };

  //: 只有"服务端明确拒绝、且在写入前回滚"的业务码才允许丢弃未决记录。
  //: UNAUTHORIZED / INTERNAL_ERROR / 未知结果**不在**此列——它们不能证明
  //: 上一次没有提交成功（例如 401 可能发生在写入之后）。
  var CLEARABLE_CODES = {
    VALIDATION_ERROR: true,
    FORBIDDEN: true,
    NOT_FOUND: true,
    PRECONDITION_FAILED: true,
    CONFLICT: true,
    DUPLICATE_REQUEST: true,
    AMBIGUOUS_MATERIAL: true
  };

  function ApiError(options) {
    var opts = options || {};
    this.name = 'LC.ApiError';
    this.code = opts.code || 'INTERNAL_ERROR';
    this.message = opts.message || ERROR_TEXT[this.code] || '操作失败。';
    this.fields = opts.fields && typeof opts.fields === 'object' ? opts.fields : {};
    this.status = opts.status || 0;
    this.unknown = !!opts.unknown;     // true = 结果未知，必须同 key 重试
    this.errorId = this.fields.error_id || '';
  }
  ApiError.prototype = Object.create(Error.prototype);
  ApiError.prototype.constructor = ApiError;

  //: 业务校验/前置条件是"人话在服务端、通用句只是兜底"的一类：
  //: 例如 legacy_untracked_stock 的可执行指引（「请先使用「历史库存分袋适配」…」）
  //: 只存在于服务端 message，用通用句盖掉它等于让用户无从下手。
  var SERVER_TEXT_CODES = {
    VALIDATION_ERROR: true,
    PRECONDITION_FAILED: true,
    CONFLICT: true,
    DUPLICATE_REQUEST: true,
    AMBIGUOUS_MATERIAL: true
  };
  //: 只放行真正写给人的中文说明；纯英文/代码片段（field 名、异常类名）退回通用句。
  var HAS_HUMAN_TEXT = /[\u4e00-\u9fa5]/;

  function errorText(error) {
    if (!error) return ERROR_TEXT.INTERNAL_ERROR;
    if (error.unknown) return '结果未知（网络中断或超时），可以用同一请求安全重试。';
    var base = ERROR_TEXT[error.code] || '';
    if (error.code === 'INTERNAL_ERROR' && error.errorId) {
      return base + '（错误编号 ' + error.errorId + '）';
    }
    var detail = typeof error.message === 'string' ? error.message.trim() : '';
    if (SERVER_TEXT_CODES[error.code] === true && detail && detail !== base && HAS_HUMAN_TEXT.test(detail)) {
      return detail;
    }
    return base || detail || '操作失败。';
  }

  /* 服务端 fields 里混着两种值：给用户看的说明（中文），和机器码（legacy_untracked_stock、
     not_owner、last_manager 之类）。页面把 field 名和值拼成「item_key：legacy_untracked_stock」
     展示给用户时就是实现词泄漏，对用户没有任何指导意义（真正的解释在服务端 message 里），
     所以这里只保留人类可读的说明，机器码直接丢掉。 */
  var MACHINE_VALUE = /^[A-Za-z0-9_.:-]+$/;

  function fieldMessages(error) {
    var out = [];
    var fields = error && error.fields ? error.fields : {};
    Object.keys(fields).forEach(function (key) {
      var value = fields[key];
      if (key === 'error_id') return;
      var message = typeof value === 'string' ? value : String(value);
      var trimmed = message.trim();
      if (!trimmed) return;
      if (MACHINE_VALUE.test(trimmed)) return;
      out.push({ field: key, message: message });
    });
    return out;
  }

  /* ------------------------------------------------------------------ HTTP */
  function rawPost(url, params, options) {
    var opts = options || {};
    var timeoutMs = opts.timeoutMs || (CONFIG.timeouts && CONFIG.timeouts.submitMs) || 30000;
    var controller = null;
    var timer = 0;
    if (typeof AbortController === 'function') controller = new AbortController();

    var requestOptions = {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'call', params: params || {} })
    };
    if (controller) {
      requestOptions.signal = controller.signal;
      timer = window.setTimeout(function () {
        try { controller.abort(); } catch (error) { /* 忽略 */ }
      }, timeoutMs);
    }

    return fetch(url, requestOptions).then(function (response) {
      if (timer) window.clearTimeout(timer);
      var contentType = response.headers.get('Content-Type') || '';
      if (response.status === 401 || response.status === 403) {
        throw new ApiError({ code: 'UNAUTHORIZED', status: response.status });
      }
      if (!response.ok) {
        if (response.status >= 500 || response.status === 429) {
          throw new ApiError({
            code: 'INTERNAL_ERROR', status: response.status, unknown: true,
            message: '服务器暂时不可用（' + response.status + '），结果未知。'
          });
        }
        throw new ApiError({
          code: 'INTERNAL_ERROR', status: response.status,
          message: '接口不可用（' + response.status + '），请联系管理员。'
        });
      }
      if (contentType.indexOf('json') === -1) {
        // 会话过期时 Odoo 会 303 到登录页，fetch 跟随重定向后拿到 HTML
        throw new ApiError({ code: 'UNAUTHORIZED', status: response.status });
      }
      return response.json();
    }).then(function (payload) {
      if (!payload || typeof payload !== 'object') {
        throw new ApiError({ code: 'INTERNAL_ERROR', unknown: true,
                             message: '服务器返回内容无法解析，结果未知。' });
      }
      if (payload.error) {
        // JSON-RPC 级错误：控制器信封之外的异常，按"结果未知"处理以免丢幂等键
        var detail = payload.error.data && payload.error.data.message;
        throw new ApiError({
          code: 'INTERNAL_ERROR', unknown: true,
          message: detail ? String(detail) : '服务器异常，结果未知。'
        });
      }
      var result = payload.result;
      if (!result || typeof result !== 'object') {
        throw new ApiError({ code: 'INTERNAL_ERROR', unknown: true,
                             message: '服务器返回内容不完整，结果未知。' });
      }
      if (result.ok === false) {
        var info = result.error || {};
        throw new ApiError({
          code: info.code || 'INTERNAL_ERROR',
          message: info.message || '',
          fields: info.fields || {}
        });
      }
      return result.data === undefined ? {} : result.data;
    }).catch(function (error) {
      if (timer) window.clearTimeout(timer);
      if (error instanceof ApiError) {
        if (error.code === 'UNAUTHORIZED') {
          LC.status.show({ kind: 'denied', code: 'UNAUTHORIZED',
                           message: ERROR_TEXT.UNAUTHORIZED, relogin: true });
        }
        throw error;
      }
      // 网络异常 / AbortError / 解析异常 -> 结果未知
      throw new ApiError({
        code: 'INTERNAL_ERROR', unknown: true,
        message: '网络异常或超时，结果未知。'
      });
    });
  }

  function rpc(name, params, options) {
    var url = CONFIG.endpoints && CONFIG.endpoints[name];
    if (!url) {
      return Promise.reject(new ApiError({
        code: 'INTERNAL_ERROR',
        message: '接口未登记：' + name + '（前端契约缺少该端点）。'
      }));
    }
    var opts = options || {};
    return rawPost(url, params || {}, {
      timeoutMs: opts.timeoutMs || (CONFIG.timeouts && CONFIG.timeouts.readMs) || 20000
    });
  }

  /* ------------------------------------------------------------------ 幂等提交（未决锁） */
  function submit(options) {
    var opts = options || {};
    var endpoint = opts.endpoint;
    if (!endpoint) {
      return Promise.reject(new ApiError({
        code: 'INTERNAL_ERROR', message: '提交缺少 endpoint。'
      }));
    }
    var params = {};
    Object.keys(opts.params || {}).forEach(function (key) {
      if (key === 'request_key') return;    // key 只能由本函数生成
      params[key] = opts.params[key];
    });
    var url = CONFIG.endpoints && CONFIG.endpoints[endpoint];
    if (!url) {
      return Promise.reject(new ApiError({
        code: 'INTERNAL_ERROR',
        message: '接口未登记：' + endpoint + '（前端契约缺少该端点）。'
      }));
    }
    var scope = opts.scope || ((CONFIG.page || 'page') + ':' + endpoint);
    var storageKey = attemptKey(scope, endpoint);
    var fingerprintNow = payloadFingerprint(endpoint, params);
    var pending = attemptRead(storageKey);
    var requestKey;

    if (pending) {
      if (pending.fingerprint !== fingerprintNow) {
        // 关键：未决期间**绝不**因为"改了内容"就换新 key 发出去。
        // 用户只能 (a) 用原内容重试，或 (b) 核对记录后 resolveUnknown()。
        return Promise.reject(new ApiError({
          code: 'CONFLICT',
          fields: {
            submit: 'pending_unknown',
            scope: scope,
            endpoint: endpoint,
            request_key: pending.key
          },
          message: '上一次提交结果未知（可能已经入账）。不能修改内容后再次提交；'
            + '请先用原内容重试，或核对作业流水后显式解除未决提交。'
        }));
      }
      requestKey = pending.key;    // 同 payload：复用原 key（跨刷新也成立）
    } else {
      requestKey = newRequestKey();
    }

    // 先落盘再发送：中途崩溃/刷新后仍是"未决"，页面可恢复而不是静默重发。
    attemptWrite(storageKey, {
      key: requestKey,
      fingerprint: fingerprintNow,
      payload: stableStringify(params),
      at: Date.now()
    });

    var body = {};
    Object.keys(params).forEach(function (key) { body[key] = params[key]; });
    body.request_key = requestKey;

    var button = opts.button || null;
    setBusy(button, true, opts.busyLabel);
    LC.status.busy(true, opts.busyLabel || '提交中…');

    return rawPost(url, body, {
      timeoutMs: opts.timeoutMs || (CONFIG.timeouts && CONFIG.timeouts.submitMs) || 30000
    }).then(function (data) {
      // 已确认成功：该逻辑操作的 key 用完了，下一次提交必须换新 key
      attemptClear(storageKey);
      setBusy(button, false);
      LC.status.busy(false);
      return { data: data, replayed: !!(data && data.replayed), requestKey: requestKey };
    }).catch(function (error) {
      setBusy(button, false);
      LC.status.busy(false);
      // 只有"服务端明确拒绝且已回滚"的业务码才清除未决；
      // unknown、UNAUTHORIZED、INTERNAL_ERROR 一律保留（无法推断未提交）。
      if (error instanceof ApiError && !error.unknown && CLEARABLE_CODES[error.code]) {
        attemptClear(storageKey);
      }
      throw error;
    });
  }

  /* ------------------------------------------------------------------ 状态区 */
  var statusNode = null;

  function ensureStatusNode() {
    if (statusNode && document.contains(statusNode)) return statusNode;
    statusNode = qs('[data-lc-status]');
    if (statusNode) return statusNode;
    var root = qs('#workflow-root') || qs('#lc-main') || body;
    var region = qs('[data-lc-status-region]', root);
    statusNode = el('div', { class: 'lc-status', 'data-lc-status': '', role: 'status',
                             'aria-live': 'polite', hidden: true });
    (region || root).insertBefore(statusNode, (region || root).firstChild);
    return statusNode;
  }

  var KIND_ICON = {
    loading: '…', empty: '·', denied: '!', error: '×', unknown: '?', success: '✓'
  };

  var status = {
    mount: function (node) {
      if (node) statusNode = node;
      return statusNode;
    },
    show: function (options) {
      var opts = options || {};
      var kind = opts.kind || 'error';
      var node = ensureStatusNode();
      clear(node);
      node.setAttribute('data-kind', kind);
      node.setAttribute('role', kind === 'error' || kind === 'denied' ? 'alert' : 'status');
      node.setAttribute('aria-live', kind === 'error' || kind === 'denied' ? 'assertive' : 'polite');
      setHidden(node, false);

      var mark = el('span', { class: 'lc-status-mark', 'aria-hidden': 'true',
                              text: KIND_ICON[kind] || '·' });
      var text = el('span', { class: 'lc-status-text', text: opts.message || '' });
      node.appendChild(mark);
      node.appendChild(text);

      if (opts.detail) {
        node.appendChild(el('p', { class: 'lc-status-detail', text: opts.detail }));
      }
      if (opts.relogin && CONFIG.urls && CONFIG.urls.login) {
        var next = window.location.pathname + window.location.search;
        node.appendChild(el('a', {
          class: 'lc-btn lc-btn-primary lc-status-action',
          href: CONFIG.urls.login + (next ? ('?next=' + encodeURIComponent(next)) : ''),
          text: '重新登录'
        }));
      }
      if (typeof opts.retry === 'function') {
        var retry = el('button', { class: 'lc-btn lc-btn-outline lc-status-action',
                                   type: 'button', text: opts.retryLabel || '重试' });
        retry.addEventListener('click', function () {
          status.clear();
          opts.retry();
        });
        node.appendChild(retry);
      }
      return node;
    },
    clear: function () {
      if (!statusNode) return;
      clear(statusNode);
      statusNode.removeAttribute('data-kind');
      setHidden(statusNode, true);
    },
    busy: function (active, label) {
      body.setAttribute('aria-busy', active ? 'true' : 'false');
      var root = qs('#workflow-root');
      if (root) root.classList.toggle('is-busy', !!active);
      if (active && label) {
        status.show({ kind: 'loading', message: label });
      } else if (!active && statusNode && statusNode.getAttribute('data-kind') === 'loading') {
        status.clear();
      }
    }
  };

  /* ------------------------------------------------------------------ 表单 */
  function setBusy(node, active, label) {
    if (!node) return;
    if (active) {
      if (!node.getAttribute('data-lc-label')) {
        node.setAttribute('data-lc-label', node.textContent || '');
      }
      node.disabled = true;
      node.setAttribute('aria-busy', 'true');
      if (label) node.textContent = label;
    } else {
      node.disabled = false;
      node.removeAttribute('aria-busy');
      var original = node.getAttribute('data-lc-label');
      if (original) node.textContent = original;
    }
  }

  function formValues(form) {
    var values = {};
    var nodes = form && form.elements ? Array.prototype.slice.call(form.elements) : [];
    nodes.forEach(function (node) {
      var name = node.getAttribute('name');
      if (!name || node.disabled) return;
      var type = (node.getAttribute('type') || '').toLowerCase();
      if (type === 'submit' || type === 'button' || type === 'reset') return;
      if (type === 'checkbox') {
        if (node.checked) values[name] = node.value;
        else if (!(name in values)) values[name] = '';
        return;
      }
      if (type === 'radio') {
        if (node.checked) values[name] = node.value;
        else if (!(name in values)) values[name] = '';
        return;
      }
      if (type === 'select-multiple' || node.tagName === 'SELECT' && node.multiple) {
        values[name] = Array.prototype.filter.call(node.options, function (opt) {
          return opt.selected;
        }).map(function (opt) { return opt.value; });
        return;
      }
      values[name] = node.value;
    });
    return values;
  }

  function fieldControl(form, field) {
    if (!form) return null;
    return form.querySelector('[data-lc-field="' + field + '"]') ||
      form.querySelector('[name="' + field + '"]');
  }

  function formError(form, field, message) {
    var control = fieldControl(form, field);
    if (!control) return;
    control.setAttribute('data-lc-invalid', 'true');
    var holder = control.closest('.lc-field') || control.parentNode;
    if (!holder) return;
    var note = holder.querySelector('.lc-field-error');
    if (!note) {
      note = el('p', { class: 'lc-field-error', role: 'alert' });
      holder.appendChild(note);
    }
    note.textContent = message || '请检查该项。';
  }

  function clearFormErrors(form) {
    if (!form) return;
    qsa('[data-lc-invalid]', form).forEach(function (node) {
      node.removeAttribute('data-lc-invalid');
    });
    qsa('.lc-field-error', form).forEach(function (node) {
      if (node.parentNode) node.parentNode.removeChild(node);
    });
  }

  function showFieldErrors(form, error) {
    if (!form || !error || error.unknown) return;
    var messages = fieldMessages(error);
    var shown = 0;
    messages.forEach(function (item) {
      if (fieldControl(form, item.field)) {
        formError(form, item.field, item.message);
        shown += 1;
      }
    });
    if (!shown) {
      status.show({ kind: 'error', code: error.code, message: errorText(error) });
    }
  }

  function guard(form, handler) {
    if (!form || form.getAttribute('data-lc-guard') === '1') return;
    form.setAttribute('data-lc-guard', '1');
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      if (form.getAttribute('aria-busy') === 'true') return;   // 防重复提交
      form.setAttribute('aria-busy', 'true');
      form.removeAttribute('data-lc-invalid');
      clearFormErrors(form);
      var button = form.querySelector('button[type="submit"]') ||
        form.querySelector('button:not([type])');
      setBusy(button, true, '提交中…');
      var finished = false;
      var done = function (error) {
        if (finished) return;
        finished = true;
        form.setAttribute('aria-busy', 'false');
        setBusy(button, false);
        if (error) showFieldErrors(form, error);
      };
      try {
        handler(formValues(form), done);
      } catch (error) {
        done(error);
      }
    });
  }

  function setFieldValue(form, name, value) {
    var control = fieldControl(form, name);
    if (!control) return;
    control.value = value === null || value === undefined ? '' : String(value);
  }

  /* ------------------------------------------------------------------ 格式化 / 解析 */
  function fmtQuantity(value) {
    if (value === null || value === undefined || value === '') return '—';
    var number = Number(value);
    if (!isFinite(number)) return '—';
    if (Number.isInteger(number)) return String(number);
    return number.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
  }

  function fmtPrice(value, currency) {
    if (value === null || value === undefined || value === '') return '价格待询';
    var number = Number(value);
    if (!isFinite(number)) return '价格待询';
    var code = String(currency || 'CNY').toUpperCase();
    var symbols = { CNY: '¥', RMB: '¥', USD: '$', EUR: '€' };
    var text = Number.isInteger(number) ? String(number) : number.toFixed(2);
    return (symbols[code] || code + ' ') + text;
  }

  function pad2(value) {
    return value < 10 ? '0' + value : String(value);
  }

  /* 展示时区偏移（分钟）。优先使用服务端下发的用户时区；账号未配置时区时，
   * 回退到浏览器本地时区，避免 Odoo Datetime（UTC）原样显示成 UTC 时间。 */
  function displayTzOffsetMinutes() {
    var configured = CONFIG.tz_offset_minutes;
    if (configured !== null && configured !== undefined && configured !== '') {
      var number = Number(configured);
      if (isFinite(number)) return number;
    }
    try {
      var local = -new Date().getTimezoneOffset();
      if (isFinite(local)) return local;
    } catch (error) {
      // 极端环境拿不到时区时按 UTC 显示
    }
    return 0;
  }

  /* Odoo 的 Datetime 是 UTC 无时区字符串；带 Z / ±HH:MM 的值先换算为 UTC 时间戳。
   * 纯日期（YYYY-MM-DD）是日历日期，不做时区平移。 */
  function parseTemporalText(value) {
    var text = value === null || value === undefined ? '' : String(value).trim();
    if (!text) return null;
    var match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i.exec(text);
    if (!match) return { raw: text, valid: false };
    if (match[4] === undefined) {
      return { raw: text, valid: true, dateOnly: true,
               year: +match[1], month: +match[2], day: +match[3] };
    }
    var sourceOffset = 0;
    var zone = match[8] ? match[8].toUpperCase() : '';
    if (zone && zone !== 'Z') {
      var sign = zone.charAt(0) === '-' ? -1 : 1;
      var digits = zone.slice(1).replace(':', '');
      sourceOffset = sign * (parseInt(digits.slice(0, 2), 10) * 60 +
                             parseInt(digits.slice(2, 4), 10));
    }
    var millis = match[7] ? Math.floor(Number('0.' + match[7]) * 1000) : 0;
    var utcMs = Date.UTC(+match[1], +match[2] - 1, +match[3],
      +match[4], +match[5], match[6] === undefined ? 0 : +match[6], millis);
    return { raw: text, valid: true, dateOnly: false,
             utcMs: utcMs - sourceOffset * 60000 };
  }

  function localDateParts(utcMs) {
    var date = new Date(utcMs + displayTzOffsetMinutes() * 60000);
    return {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
      hour: date.getUTCHours(),
      minute: date.getUTCMinutes(),
      second: date.getUTCSeconds()
    };
  }

  function fmtDateTime(value) {
    var parsed = parseTemporalText(value);
    if (!parsed) return '—';
    if (!parsed.valid) return parsed.raw.replace('T', ' ').slice(0, 19);
    if (parsed.dateOnly) {
      return parsed.year + '-' + pad2(parsed.month) + '-' + pad2(parsed.day);
    }
    var parts = localDateParts(parsed.utcMs);
    return parts.year + '-' + pad2(parts.month) + '-' + pad2(parts.day) +
      ' ' + pad2(parts.hour) + ':' + pad2(parts.minute) + ':' + pad2(parts.second);
  }

  function fmtDate(value) {
    var parsed = parseTemporalText(value);
    if (!parsed) return '—';
    if (!parsed.valid) return parsed.raw.slice(0, 10);
    if (parsed.dateOnly) {
      return parsed.year + '-' + pad2(parsed.month) + '-' + pad2(parsed.day);
    }
    var parts = localDateParts(parsed.utcMs);
    return parts.year + '-' + pad2(parts.month) + '-' + pad2(parts.day);
  }

  function parseScan(raw) {
    var value = typeof raw === 'string' ? raw : (raw === null || raw === undefined ? '' : String(raw));
    var trimmed = value.trim();
    var folded = '';
    for (var i = 0; i < trimmed.length; i += 1) {
      var code = trimmed.charCodeAt(i);
      folded += (code >= 0xFF01 && code <= 0xFF5E)
        ? String.fromCharCode(code - 0xFEE0) : trimmed.charAt(i);
    }
    folded = folded.toUpperCase();
    var out = { kind: 'unknown', raw: value, normalized: folded };
    if (!folded) return out;
    if (folded.indexOf('LABB:') === 0 || folded.indexOf('LABB-') === 0) {
      out.kind = 'bag';
      return out;
    }
    if (folded.indexOf('LABL:') === 0 || folded.indexOf('LABL-') === 0) {
      out.kind = 'location';
      return out;
    }
    if (/^C[0-9]+$/.test(folded)) {
      out.kind = 'lcsc';
      return out;
    }
    if (/^SN[\s:：-]/.test(folded)) {
      out.kind = 'sn';
      return out;
    }
    return out;
  }

  /* ------------------------------------------------------------------ 会话 */
  var sessionPromise = null;

  /** 原地替换对象内容：LC.permissions 与 CONFIG.permissions 必须保持同一引用。 */
  function replaceInPlace(target, source) {
    if (!target || typeof target !== 'object') return target;
    Object.keys(target).forEach(function (key) { delete target[key]; });
    Object.keys(source || {}).forEach(function (key) { target[key] = source[key]; });
    return target;
  }

  /** 把会话接口返回的权限位/身份合入本地配置（S2-6：刷新必须真的生效）。 */
  function applySession(data) {
    if (!data || typeof data !== 'object') return data;
    if (data.permissions && typeof data.permissions === 'object') {
      replaceInPlace(CONFIG.permissions, data.permissions);
      // LC.permissions 就是 CONFIG.permissions 这个对象，原地替换后引用仍有效
      LC.permissions = CONFIG.permissions;
    }
    if (!CONFIG.identity) CONFIG.identity = { uid: null, company_id: null };
    replaceInPlace(CONFIG.identity, {
      uid: data.uid === undefined ? null : data.uid,
      company_id: data.company && data.company.id !== undefined ? data.company.id : null
    });
    LC.identity = CONFIG.identity;
    return data;
  }

  function session() {
    if (!sessionPromise) {
      sessionPromise = rpc('session', {}).then(applySession).catch(function (error) {
        sessionPromise = null;      // 失败不缓存，下次重试
        throw error;
      });
    }
    return sessionPromise;
  }

  function refreshSession() {
    sessionPromise = null;
    return session();
  }

  function has(permission) {
    if (!permission) return false;
    return !!(CONFIG.permissions && CONFIG.permissions[permission]);
  }

  function requirePermission(permission) {
    if (has(permission)) return true;
    status.show({
      kind: 'denied',
      code: 'FORBIDDEN',
      message: '当前账号没有该操作权限（' + permission + '），请联系库存管理员。'
    });
    return false;
  }

  /* ------------------------------------------------------------------ 初始化 / 页面注册 */
  var initializers = [];
  var pageListeners = [];
  var readyCallbacks = [];
  var domReady = false;
  var initsRan = false;

  function rootNode() {
    return qs('#workflow-root') || qs('#lc-main') || body;
  }

  function pageInfo() {
    var root = qs('#workflow-root');
    return {
      id: (root && root.getAttribute('data-workflow-page')) || CONFIG.page || '',
      domain: (root && root.getAttribute('data-domain')) || CONFIG.domain || '',
      query: query()
    };
  }

  function runInits() {
    if (initsRan) return;
    initsRan = true;
    enhanceSelects(document);
    var info = pageInfo();
    var ctx = { root: rootNode(), page: info, config: CONFIG, permissions: CONFIG.permissions || {} };
    var all = pageListeners.concat(initializers);
    all.forEach(function (fn) {
      try {
        fn(ctx);
      } catch (error) {
        status.show({
          kind: 'error',
          code: 'INTERNAL_ERROR',
          message: '页面脚本初始化失败，请刷新重试（详情见控制台）。'
        });
        if (window.console && console.error) console.error('[LC] init failed', error);
      }
    });
    enhanceSelects(document);
  }

  function onReady(fn) {
    if (typeof fn !== 'function') return;
    if (domReady) fn();
    else readyCallbacks.push(fn);
  }

  document.addEventListener('DOMContentLoaded', function () {
    domReady = true;
    readyCallbacks.splice(0).forEach(function (fn) {
      try { fn(); } catch (error) { if (window.console) console.error(error); }
    });
    runInits();
  }, { once: true });

  /* ------------------------------------------------------------ 搜索下拉（combobox）
   * 共用组件：输入即时候选 + 键盘/触控选择 + 明确的加载/空/失败反馈。
   * 由页面注入检索函数（组件自己不拼 URL、不写业务规则）。
   *
   * 行为契约：
   *   * 每次输入/清空/失焦/选择都递增内部 seq：晚到的响应一律丢弃，
   *     既不覆盖当前输入，也不会把已经关掉的面板重新打开；
   *   * IME 组字期间不检索，compositionend 后按最终文本检索一次；
   *   * Enter 只在面板打开且有高亮项时消费（选择候选），否则不拦截；
   *   * 候选文本一律 textContent（无 innerHTML），不新增网络依赖；
   *   * 开启时立即给出"搜索中"反馈，不等 250ms 防抖结束才反馈。
   */
  var comboboxSeq = 0;

  function createCombobox(options) {
    var opts = options || {};
    var input = opts.input;
    if (!input) return null;
    var container = opts.container || input.parentNode;
    if (!container) return null;

    var minLength = Math.max(1, opts.minLength || 2);
    var limit = Math.max(1, opts.limit || 8);
    var debounceMs = opts.debounceMs === undefined ? 250 : opts.debounceMs;
    var uid = 'lc-cb-' + (++comboboxSeq);

    var pop = el('div', { class: 'lc-combobox-pop', id: uid + '-pop' });
    var list = el('ul', { class: 'lc-combobox-list', role: 'listbox', id: uid + '-list' });
    var note = el('p', { class: 'lc-combobox-note', role: 'status', 'aria-live': 'polite' });
    var footer = null;
    pop.appendChild(list);
    pop.appendChild(note);
    setHidden(pop, true);
    container.appendChild(pop);

    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-controls', uid + '-list');
    if (!input.getAttribute('autocomplete')) input.setAttribute('autocomplete', 'off');

    var items = [];
    var active = -1;
    var seq = 0;
    var timer = null;
    var composing = false;
    var isOpen = false;
    // 请求预算（方案 §3.1）：在途候选请求最多 maxInflight 个，
    // 超出的查询只保留"最新一条待发"，其余直接丢弃；关闭/清空/锁定/销毁也丢待发。
    var maxInflight = Math.max(1, opts.maxInflight || 2);
    var inflight = 0;
    var pending = null;         // {text, seq}：唯一待发查询
    var lastFailed = null;      // 上次失败的关键词，供"重试检索"校验输入未变

    function bump() {
      seq += 1;
      return seq;
    }

    function query() {
      return String(input.value || '').trim();
    }

    function disabled() {
      return (typeof opts.disabled === 'function' && opts.disabled()) || !!input.disabled;
    }

    function dropPending() {
      pending = null;
    }

    function close() {
      if (timer) { clearTimeout(timer); timer = null; }
      dropPending();          // 面板关闭后不再补发排队中的查询
      active = -1;
      isOpen = false;
      setHidden(pop, true);
      hideFooter();
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
      Array.prototype.forEach.call(list.children || [], function (node) {
        node.classList.remove('is-active');
      });
    }

    function hideFooter() {
      if (footer) setHidden(footer, true);
    }

    function showFooter(text) {
      if (typeof opts.viewAllHref !== 'function') return;
      var href = opts.viewAllHref(text);
      if (!href) return;
      if (!footer) {
        footer = el('p', { class: 'lc-combobox-note lc-combobox-viewall' });
        pop.insertBefore(footer, note);
      }
      clear(footer);
      footer.appendChild(el('a', {
        class: 'lc-card-link',
        href: href,
        text: opts.viewAllLabel || '查看全部结果'
      }));
      setHidden(footer, false);
    }

    function setNote(text, kind) {
      note.textContent = text || '';
      note.setAttribute('data-kind', kind || '');
      if (!text) setHidden(note, true);
      else {
        hideFooter();
        setHidden(note, false);
        open();
      }
    }

    // 视口内定位：默认向下展开；下方空间不足且上方更宽裕时翻到上方，
    // 并把弹层最大高度压到可用空间，避免窄屏（375）或软键盘场景把候选裁掉。
    function place() {
      if (typeof pop.getBoundingClientRect !== 'function' ||
          typeof container.getBoundingClientRect !== 'function') return;
      var viewportH = (typeof window !== 'undefined' && typeof window.innerHeight === 'number')
        ? window.innerHeight : 0;
      if (!viewportH) return;
      var box = container.getBoundingClientRect();
      var below = Math.max(0, viewportH - box.bottom - 12);
      var above = Math.max(0, box.top - 12);
      var up = below < 220 && above > below;
      pop.setAttribute('data-placement', up ? 'up' : 'down');
      if (pop.style) pop.style.maxHeight = Math.max(120, Math.floor(up ? above : below)) + 'px';
    }

    function open() {
      isOpen = true;
      setHidden(pop, false);
      input.setAttribute('aria-expanded', 'true');
      place();
    }

    function render(rows) {
      clear(list);
      items = rows;
      active = -1;
      input.removeAttribute('aria-activedescendant');
      rows.forEach(function (item, index) {
        var view = typeof opts.describe === 'function'
          ? (opts.describe(item) || {})
          : { primary: String(item) };
        var option = el('li', {
          class: 'lc-combobox-option',
          role: 'option',
          id: uid + '-opt-' + index,
          'aria-selected': 'false'
        }, [
          el('span', { class: 'lc-combobox-primary', text: view.primary || '—' }),
          view.meta ? el('span', { class: 'lc-combobox-meta', text: view.meta }) : null,
          view.badge ? el('span', { class: 'lc-combobox-badge', text: view.badge }) : null
        ]);
        option.setAttribute('data-lc-index', String(index));
        list.appendChild(option);
      });
      if (rows.length) showFooter(query());
      else hideFooter();
      open();
      place();
    }

    function setActive(index) {
      var nodes = list.children || [];
      if (!nodes.length) return;
      var next = index;
      if (next < 0) next = nodes.length - 1;
      if (next >= nodes.length) next = 0;
      active = next;
      Array.prototype.forEach.call(nodes, function (node, i) {
        var on = i === next;
        node.classList.toggle('is-active', on);
        node.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      input.setAttribute('aria-activedescendant', uid + '-opt-' + next);
      var current = nodes[next];
      if (current && typeof current.scrollIntoView === 'function') {
        try { current.scrollIntoView({ block: 'nearest' }); } catch (error) { /* 忽略 */ }
      }
    }

    function pick(index) {
      var item = items[index];
      if (!item) return;
      if (typeof opts.onPick === 'function') opts.onPick(item, { query: query() });
      bump();
      close();
    }

    function busy() {
      return inflight >= maxInflight;
    }

    function release() {
      inflight = Math.max(0, inflight - 1);
      if (!pending) return;
      var next = pending;
      pending = null;
      if (next.seq !== seq || disabled()) return;      // 期间有更新输入/锁定 -> 旧待发作废
      if (query() !== next.text) return;
      setNote(opts.loadingText || '正在检索器件…', 'loading');
      run(next.text, next.seq);
    }

    function handleRows(rows, text, mySeq) {
      if (mySeq !== seq || disabled()) return;
      if (query() !== text) return;
      lastFailed = null;
      var list2 = (rows || []).slice(0, limit);
      if (!list2.length) {
        items = [];
        clear(list);
        showEmptyNote();
        return;
      }
      setNote('');
      setHidden(note, true);
      render(list2);
    }

    // 空结果：文案 + 页面可选的一个下一步动作（例如"立即从立创商城抓取"）。
    // 组件自己不判断业务、不自动触发任何写操作；动作是否出现由 emptyAction
    // 针对**当前输入**决定，点一下才执行，且执行前先关掉面板。
    function showEmptyNote() {
      note.textContent = '';
      note.setAttribute('data-kind', 'empty');
      note.appendChild(el('span', {
        class: 'lc-combobox-empty-text',
        text: opts.emptyText || '没有匹配的器件。'
      }));
      var action = null;
      try {
        action = typeof opts.emptyAction === 'function' ? opts.emptyAction(query()) : null;
      } catch (error) {
        action = null;
      }
      if (action && action.label && typeof action.onClick === 'function') {
        var button = el('button', {
          type: 'button',
          class: 'lc-combobox-retry',
          text: action.label
        });
        button.addEventListener('click', function (event) {
          if (event && event.preventDefault) event.preventDefault();
          if (event && event.stopPropagation) event.stopPropagation();
          if (disabled()) return;
          bump();
          close();
          action.onClick();
        });
        note.appendChild(button);
      }
      setHidden(note, false);
      open();
      place();
    }

    function handleError(error, text, mySeq) {
      if (mySeq !== seq || disabled()) return;
      if (query() !== text) return;
      items = [];
      clear(list);
      hideFooter();
      lastFailed = text;
      var text2 = typeof opts.errorText === 'function'
        ? opts.errorText(error)
        : '候选加载失败，请稍后重试。';
      setErrorNote(text2);
    }

    // 失败文案 + 可点的"重试检索"：同一关键词重发 catalogSearch，
    // 保持输入不变、不改选中、不写库存；输入已变时按新输入重新检索。
    function setErrorNote(text) {
      note.textContent = '';
      note.setAttribute('data-kind', 'error');
      note.appendChild(el('span', { class: 'lc-combobox-error-text', text: text }));
      var retry = el('button', {
        type: 'button',
        class: 'lc-combobox-retry',
        text: opts.retryText || '重试检索'
      });
      retry.addEventListener('click', function (event) {
        if (event && event.preventDefault) event.preventDefault();
        if (event && event.stopPropagation) event.stopPropagation();
        retryNow();
      });
      note.appendChild(retry);
      setHidden(note, false);
      open();
    }

    function retryNow() {
      if (disabled()) return;
      var text = query();
      if (text.length < minLength) return;
      if (lastFailed && lastFailed !== text && query() !== lastFailed) {
        // 输入已改：走正常检索，不硬用旧关键词
        schedule();
        return;
      }
      if (timer) { clearTimeout(timer); timer = null; }
      var mySeq = bump();
      setNote(opts.loadingText || '正在检索器件…', 'loading');
      run(text, mySeq);
    }

    function run(text, mySeq) {
      timer = null;
      if (busy()) {
        pending = { text: text, seq: mySeq };   // 只保留最新待发，旧待发被覆盖
        return;
      }
      inflight += 1;
      var promise;
      try {
        promise = opts.fetch(text, { seq: mySeq });
      } catch (error) {
        promise = Promise.reject(error);
      }
      Promise.resolve(promise).then(function (rows) {
        try { handleRows(rows, text, mySeq); } finally { release(); }
      }, function (error) {
        try { handleError(error, text, mySeq); } finally { release(); }
      });
    }

    function schedule() {
      if (composing) return;
      if (typeof opts.onQuery === 'function') opts.onQuery(query());
      if (disabled()) {
        bump();
        close();
        return;
      }
      var text = query();
      var mySeq = bump();
      if (timer) { clearTimeout(timer); timer = null; }
      if (text.length < minLength) {
        items = [];
        clear(list);
        setHidden(note, true);
        close();
        return;
      }
      // 立即反馈（"搜索中"），防抖只延迟请求本身
      setNote(opts.loadingText || '正在检索器件…', 'loading');
      timer = setTimeout(function () { run(text, mySeq); }, debounceMs);
    }

    input.addEventListener('input', function () { schedule(); });
    input.addEventListener('compositionstart', function () { composing = true; });
    input.addEventListener('compositionend', function () {
      composing = false;
      schedule();
    });
    input.addEventListener('keydown', function (event) {
      var key = event.key || '';
      if (key === 'ArrowDown') {
        if (!isOpen && (items.length || note.textContent)) {
          open();
          event.preventDefault();
          return;
        }
        if (!items.length) return;
        event.preventDefault();
        setActive(active + 1);
        return;
      }
      if (key === 'ArrowUp') {
        if (!isOpen || !items.length) return;
        event.preventDefault();
        setActive(active - 1);
        return;
      }
      if (key === 'Enter') {
        // 只有"面板打开 + 有高亮项"才消费 Enter；否则交给页面/表单默认行为
        if (isOpen && active >= 0) {
          event.preventDefault();
          pick(active);
        }
        return;
      }
      if (key === 'Escape') {
        if (!isOpen) return;
        event.preventDefault();
        if (typeof event.stopPropagation === 'function') event.stopPropagation();
        bump();
        close();
        return;
      }
      if (key === 'Tab') {
        bump();
        close();
      }
    });
    input.addEventListener('focusout', function (event) {
      var next = event && event.relatedTarget;
      if (next && container.contains && container.contains(next)) return;
      bump();
      close();
    });
    container.addEventListener('mousedown', function (event) {
      var option = event.target && event.target.closest
        ? event.target.closest('.lc-combobox-option') : null;
      if (!option) return;
      event.preventDefault();   // 保持输入焦点，避免 blur 先关面板
    });
    container.addEventListener('click', function (event) {
      var option = event.target && event.target.closest
        ? event.target.closest('.lc-combobox-option') : null;
      if (!option) return;
      var index = parseInt(option.getAttribute('data-lc-index'), 10);
      if (!isFinite(index) || index < 0) return;
      event.preventDefault();
      pick(index);
    });
    document.addEventListener('mousedown', function (event) {
      if (!isOpen) return;
      var target = event && event.target;
      if (target && container.contains && container.contains(target)) return;
      bump();
      close();
    });

    return {
      input: input,
      container: container,
      isOpen: function () { return isOpen; },
      query: query,
      close: function () { bump(); close(); },
      refresh: schedule,
      retry: retryNow,
      // 便于单测断言"在途请求上界"与"待发只有一条"
      stats: function () {
        return { inflight: inflight, pending: pending ? pending.text : null, maxInflight: maxInflight };
      },
      destroy: function () { bump(); close(); }
    };
  }

  /* ------------------------------------------------------------ 自绘下拉（LC.dropdown / enhanceSelects）
   * PRINCIPLES.md §3 & §4：不用原生 <select> 弹出层；弹层底色采用 --dd-bg（约 90% 不透明）
   * + backdrop-filter，支持键盘方向键 / Home / End / Enter / Space / Esc 与外部点击关闭。
   */
  var dropdownSeq = 0;

  function createDropdown(options) {
    var opts = options || {};
    var uid = 'lc-dd-' + (++dropdownSeq);
    var items = Array.isArray(opts.options) ? opts.options.slice() : [];
    var currentVal = opts.value === undefined || opts.value === null ? '' : String(opts.value);
    var isDisabled = !!opts.disabled;
    var isOpen = false;
    var activeIndex = -1;

    var root = el('div', {
      class: 'lc-dd' + (opts.className ? ' ' + opts.className : '')
    });
    var trigger = el('button', {
      type: 'button',
      class: 'lc-dd-trigger lc-input',
      id: uid + '-btn',
      'aria-haspopup': 'listbox',
      'aria-expanded': 'false',
      'aria-controls': uid + '-list',
      'aria-label': opts.label || null,
      disabled: isDisabled
    });
    var labelSpan = el('span', { class: 'lc-dd-label' });
    var caretSpan = el('span', { class: 'lc-dd-caret', 'aria-hidden': 'true', text: '▾' });
    trigger.appendChild(labelSpan);
    trigger.appendChild(caretSpan);

    var pop = el('div', {
      class: 'lc-dd-pop',
      id: uid + '-pop',
      hidden: true
    });
    var list = el('ul', {
      class: 'lc-dd-list',
      id: uid + '-list',
      role: 'listbox',
      tabindex: '-1',
      'aria-labelledby': uid + '-btn'
    });
    pop.appendChild(list);
    root.appendChild(trigger);
    root.appendChild(pop);
    if (opts.container) opts.container.appendChild(root);

    function findItem(val) {
      var target = String(val === undefined || val === null ? '' : val);
      for (var i = 0; i < items.length; i += 1) {
        if (String(items[i].value === undefined || items[i].value === null ? '' : items[i].value) === target) {
          return { item: items[i], index: i };
        }
      }
      return null;
    }

    function syncTriggerLabel() {
      var found = findItem(currentVal);
      if (found) {
        labelSpan.textContent = found.item.label || found.item.value || '';
        labelSpan.classList.remove('is-placeholder');
      } else if (items.length && (currentVal === '' || currentVal === undefined)) {
        labelSpan.textContent = opts.placeholder || items[0].label || '请选择';
        labelSpan.classList.toggle('is-placeholder', !!opts.placeholder);
      } else {
        labelSpan.textContent = opts.placeholder || '请选择';
        labelSpan.classList.add('is-placeholder');
      }
      trigger.disabled = isDisabled;
      root.classList.toggle('is-disabled', isDisabled);
    }

    function renderList() {
      clear(list);
      activeIndex = -1;
      items.forEach(function (item, idx) {
        var val = item.value === undefined || item.value === null ? '' : String(item.value);
        var selected = val === currentVal;
        if (selected) activeIndex = idx;
        var li = el('li', {
          class: 'lc-dd-item' + (selected ? ' is-selected' : '') + (item.disabled ? ' is-disabled' : ''),
          id: uid + '-opt-' + idx,
          role: 'option',
          'data-lc-dd-index': String(idx),
          'aria-selected': selected ? 'true' : 'false',
          'aria-disabled': item.disabled ? 'true' : null,
          text: item.label || val
        });
        list.appendChild(li);
      });
      if (activeIndex >= 0) {
        list.setAttribute('aria-activedescendant', uid + '-opt-' + activeIndex);
      } else {
        list.removeAttribute('aria-activedescendant');
      }
    }

    function place() {
      if (typeof trigger.getBoundingClientRect !== 'function' || !pop.style) return;
      var rect = trigger.getBoundingClientRect();
      var vw = window.innerWidth || 0;
      var vh = window.innerHeight || 0;
      if (!rect || (!rect.width && !rect.height && !vh)) {
        pop.removeAttribute('data-fixed');
        return;
      }
      var below = Math.max(0, vh - rect.bottom - 10);
      var above = Math.max(0, rect.top - 10);
      var up = below < 180 && above > below;
      var maxH = Math.max(120, Math.min(320, Math.floor(up ? above : below)));
      var left = Math.max(8, Math.min(rect.left, Math.max(8, vw - Math.max(rect.width, 180) - 8)));
      pop.style.position = 'fixed';
      pop.style.left = left + 'px';
      pop.style.width = Math.max(rect.width, 160) + 'px';
      pop.style.maxHeight = maxH + 'px';
      if (up) {
        pop.style.top = 'auto';
        pop.style.bottom = Math.max(8, vh - rect.top + 6) + 'px';
        pop.setAttribute('data-placement', 'up');
      } else {
        pop.style.bottom = 'auto';
        pop.style.top = Math.min(vh - 40, rect.bottom + 6) + 'px';
        pop.setAttribute('data-placement', 'down');
      }
    }

    function highlight(index) {
      var nodes = list.children || [];
      if (!nodes.length) return;
      var len = nodes.length;
      var step = index >= activeIndex ? 1 : -1;
      if (index < 0) index = len - 1;
      if (index >= len) index = 0;
      var probe = index;
      for (var tries = 0; tries < len; tries += 1) {
        if (!items[probe] || !items[probe].disabled) break;
        probe = (probe + step + len) % len;
      }
      if (items[probe] && items[probe].disabled) return;
      activeIndex = probe;
      Array.prototype.forEach.call(nodes, function (node, i) {
        node.classList.toggle('is-active', i === activeIndex);
      });
      list.setAttribute('aria-activedescendant', uid + '-opt-' + activeIndex);
      var activeNode = nodes[activeIndex];
      if (activeNode && typeof activeNode.scrollIntoView === 'function') {
        try { activeNode.scrollIntoView({ block: 'nearest' }); } catch (e) { /* ignore */ }
      }
    }

    function open() {
      if (isDisabled || isOpen) return;
      renderList();
      isOpen = true;
      root.classList.add('is-open');
      trigger.setAttribute('aria-expanded', 'true');
      setHidden(pop, false);
      place();
    }

    function close(restoreFocus) {
      if (!isOpen) return;
      isOpen = false;
      root.classList.remove('is-open');
      trigger.setAttribute('aria-expanded', 'false');
      setHidden(pop, true);
      if (restoreFocus && trigger.focus) trigger.focus();
    }

    function commit(index, fire) {
      var item = items[index];
      if (!item || item.disabled) return;
      var nextVal = item.value === undefined || item.value === null ? '' : String(item.value);
      var changed = nextVal !== currentVal;
      currentVal = nextVal;
      syncTriggerLabel();
      close(true);
      if (fire && typeof opts.onChange === 'function') {
        opts.onChange(currentVal, item, changed);
      }
    }

    trigger.addEventListener('click', function (event) {
      event.preventDefault();
      if (isOpen) close(false);
      else open();
    });

    trigger.addEventListener('keydown', function (event) {
      var key = event.key || '';
      if (key === 'ArrowDown') {
        event.preventDefault();
        if (!isOpen) open();
        else highlight(activeIndex + 1);
      } else if (key === 'ArrowUp') {
        event.preventDefault();
        if (!isOpen) open();
        else highlight(activeIndex - 1);
      } else if (key === 'Home' && isOpen) {
        event.preventDefault();
        highlight(0);
      } else if (key === 'End' && isOpen) {
        event.preventDefault();
        highlight(items.length - 1);
      } else if (key === 'Enter' || key === ' ') {
        if (isOpen && activeIndex >= 0) {
          event.preventDefault();
          commit(activeIndex, true);
        }
      } else if (key === 'Escape' && isOpen) {
        event.preventDefault();
        if (typeof event.stopPropagation === 'function') event.stopPropagation();
        close(true);
      } else if (key === 'Tab' && isOpen) {
        close(false);
      }
    });

    pop.addEventListener('mousedown', function (event) {
      event.preventDefault();
    });

    pop.addEventListener('click', function (event) {
      var li = event.target && event.target.closest ? event.target.closest('.lc-dd-item') : null;
      if (!li) return;
      var idx = parseInt(li.getAttribute('data-lc-dd-index'), 10);
      if (!isFinite(idx)) return;
      event.preventDefault();
      commit(idx, true);
    });

    var onDocMouseDown = function (event) {
      if (!isOpen) return;
      var target = event && event.target;
      if (target && root.contains && root.contains(target)) return;
      close(false);
    };
    var onWinReposition = function () { if (isOpen) place(); };
    document.addEventListener('mousedown', onDocMouseDown);
    if (window.addEventListener) {
      window.addEventListener('scroll', onWinReposition, true);
      window.addEventListener('resize', onWinReposition);
    }

    syncTriggerLabel();

    return {
      root: root,
      button: trigger,
      pop: pop,
      list: list,
      isOpen: function () { return isOpen; },
      open: open,
      close: function () { close(false); },
      getValue: function () { return currentVal; },
      setValue: function (val, fire) {
        currentVal = val === undefined || val === null ? '' : String(val);
        syncTriggerLabel();
        if (isOpen) renderList();
        if (fire && typeof opts.onChange === 'function') {
          var found = findItem(currentVal);
          opts.onChange(currentVal, found ? found.item : null, true);
        }
      },
      setOptions: function (nextOptions, nextVal) {
        items = Array.isArray(nextOptions) ? nextOptions.slice() : [];
        if (nextVal !== undefined) currentVal = nextVal === null ? '' : String(nextVal);
        syncTriggerLabel();
        if (isOpen) renderList();
      },
      setDisabled: function (disabled) {
        isDisabled = !!disabled;
        if (isDisabled) close(false);
        syncTriggerLabel();
      },
      destroy: function () {
        close(false);
        document.removeEventListener('mousedown', onDocMouseDown);
        if (window.removeEventListener) {
          window.removeEventListener('scroll', onWinReposition, true);
          window.removeEventListener('resize', onWinReposition);
        }
        if (root.parentNode) root.parentNode.removeChild(root);
      }
    };
  }

  function readSelectOptions(selectEl) {
    var out = [];
    var children = selectEl && selectEl.options ? Array.prototype.slice.call(selectEl.options) : [];
    children.forEach(function (opt) {
      out.push({
        value: opt.value,
        label: opt.textContent || opt.label || opt.value || '',
        disabled: !!opt.disabled
      });
    });
    return out;
  }

  function enhanceSelect(selectEl) {
    if (!selectEl || selectEl.tagName !== 'SELECT') return null;
    if (selectEl.multiple || selectEl.getAttribute('data-lc-native') === '1') return null;
    if (selectEl.getAttribute('data-lc-enhanced') === '1') {
      return selectEl._lcDropdown || null;
    }
    selectEl.setAttribute('data-lc-enhanced', '1');
    if (selectEl.classList) selectEl.classList.add('lc-select-native');
    selectEl.tabIndex = -1;
    selectEl.setAttribute('aria-hidden', 'true');

    var dd = createDropdown({
      options: readSelectOptions(selectEl),
      value: selectEl.value,
      disabled: !!selectEl.disabled,
      label: selectEl.getAttribute('aria-label') || '',
      onChange: function (val) {
        if (selectEl.value !== val) selectEl.value = val;
        if (typeof window.Event === 'function' && selectEl.dispatchEvent) {
          selectEl.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
    });

    if (selectEl.parentNode) {
      selectEl.parentNode.insertBefore(dd.root, selectEl.nextSibling);
    }

    function syncFromSelect() {
      dd.setOptions(readSelectOptions(selectEl), selectEl.value);
      dd.setDisabled(!!selectEl.disabled);
    }

    selectEl._lcDropdown = dd;
    selectEl.addEventListener('change', syncFromSelect);

    if (typeof window.HTMLSelectElement === 'function' && Object.getOwnPropertyDescriptor) {
      var protoDesc = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value');
      if (protoDesc && protoDesc.get && protoDesc.set) {
        try {
          Object.defineProperty(selectEl, 'value', {
            configurable: true,
            get: function () { return protoDesc.get.call(this); },
            set: function (val) {
              protoDesc.set.call(this, val);
              syncFromSelect();
            }
          });
        } catch (e) { /* 忽略不可重定义场景 */ }
      }
    }

    if (typeof window.MutationObserver === 'function') {
      var obs = new window.MutationObserver(syncFromSelect);
      obs.observe(selectEl, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
    }
    return dd;
  }

  function enhanceSelects(root) {
    var nodes = qsa('select', root || document);
    nodes.forEach(function (node) { enhanceSelect(node); });
  }

  /* ------------------------------------------------------------ 导出确认弹层 */
  function confirmExport(options) {
    var opts = options || {};
    var targetUrl = opts.url || '';
    if (!targetUrl && opts.endpointKey && CONFIG.endpoints && CONFIG.endpoints[opts.endpointKey]) {
      targetUrl = CONFIG.endpoints[opts.endpointKey];
    }
    if (!targetUrl || targetUrl.charAt(0) !== '/' || targetUrl.charAt(1) === '/') {
      status.show({ kind: 'error', code: 'VALIDATION_ERROR', message: '导出地址未登记或不合法。' });
      return;
    }
    if (opts.params && typeof opts.params === 'object') {
      var search = new URLSearchParams();
      Object.keys(opts.params).forEach(function (key) {
        var val = opts.params[key];
        if (val !== null && val !== undefined && val !== '') search.set(key, String(val));
      });
      var qsText = search.toString();
      if (qsText) targetUrl += (targetUrl.indexOf('?') === -1 ? '?' : '&') + qsText;
    }

    var previousFocus = document.activeElement;
    var includes = Array.isArray(opts.includes) ? opts.includes : [];
    var excludes = Array.isArray(opts.excludes) ? opts.excludes : [];

    var backdrop = el('div', {
      class: 'lc-modal-backdrop',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'lc-export-modal-title'
    });
    var dialog = el('div', { class: 'lc-modal-dialog', tabindex: '-1' });
    var titleEl = el('h2', {
      class: 'lc-modal-title',
      id: 'lc-export-modal-title',
      text: opts.title || '确认导出 CSV'
    });
    dialog.appendChild(titleEl);

    if (includes.length) {
      dialog.appendChild(el('p', { class: 'lc-modal-label', text: '本次导出包含以下字段：' }));
      var incList = el('ul', { class: 'lc-modal-list' });
      includes.forEach(function (line) {
        incList.appendChild(el('li', { text: line }));
      });
      dialog.appendChild(incList);
    }
    if (excludes.length) {
      dialog.appendChild(el('p', { class: 'lc-modal-label', text: '本次导出不包含以下内容：' }));
      var excList = el('ul', { class: 'lc-modal-list' });
      excludes.forEach(function (line) {
        excList.appendChild(el('li', { text: line }));
      });
      dialog.appendChild(excList);
    }
    dialog.appendChild(el('p', {
      class: 'lc-hint',
      text: opts.note || '格式：UTF-8 with BOM（兼容 Excel），已启用公式注入转义；单次最多 10,000 行。'
    }));

    var cancelBtn = el('button', { class: 'lc-btn lc-btn-ghost', type: 'button', text: '取消' });
    var confirmBtn = el('button', { class: 'lc-btn lc-btn-primary', type: 'button', text: opts.confirmLabel || '确认导出 CSV' });
    dialog.appendChild(el('div', { class: 'lc-actions lc-modal-actions' }, [cancelBtn, confirmBtn]));
    backdrop.appendChild(dialog);
    document.body.appendChild(backdrop);

    function cleanup() {
      document.removeEventListener('keydown', onKeyDown);
      if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
      if (previousFocus && previousFocus.focus) previousFocus.focus();
    }

    function onKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        cleanup();
      }
    }

    cancelBtn.addEventListener('click', cleanup);
    backdrop.addEventListener('click', function (event) {
      if (event.target === backdrop) cleanup();
    });
    confirmBtn.addEventListener('click', function () {
      cleanup();
      var link = document.createElement('a');
      link.href = targetUrl;
      if (opts.filename) link.setAttribute('download', String(opts.filename));
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    });
    document.addEventListener('keydown', onKeyDown);
    if (confirmBtn.focus) confirmBtn.focus();
  }

  /* ------------------------------------------------------------------ 导出 */
  var LC = {
    version: 1,
    config: CONFIG,
    base: BASE,
    endpoints: CONFIG.endpoints || {},
    urls: CONFIG.urls || {},
    permissions: CONFIG.permissions || {},
    identity: CONFIG.identity || { uid: null, company_id: null },
    limits: CONFIG.limits || DEFAULT_CONFIG.limits,
    page: pageInfo(),

    ApiError: ApiError,
    errorText: errorText,
    fieldMessages: fieldMessages,

    rpc: rpc,
    postJson: function (url, params, options) {
      return rawPost(url, params || {}, options || {});
    },
    submit: submit,
    newRequestKey: newRequestKey,
    fingerprint: payloadFingerprint,
    // 未决提交（S2-1）：页面加载时先查，再决定渲染"结果未知"横幅/禁用表单
    pendingAttempt: pendingAttempt,
    resolveUnknown: resolveUnknown,

    session: session,
    refreshSession: refreshSession,
    has: has,
    require: requirePermission,

    status: status,
    setBusy: setBusy,

    guard: guard,
    formValues: formValues,
    formError: formError,
    clearFormErrors: clearFormErrors,
    setFieldValue: setFieldValue,

    el: el,
    clear: clear,
    // 搜索下拉（输入即候选）：页面注入 fetch/describe/onPick，组件只管状态机与可访问性
    combobox: createCombobox,
    dropdown: createDropdown,
    enhanceSelect: enhanceSelect,
    enhanceSelects: enhanceSelects,
    confirmExport: confirmExport,
    qs: qs,
    qsa: qsa,
    show: function (node, visible) { setHidden(node, !visible); },
    setText: setText,
    on: on,
    renderRows: function (container, rows, rowFn) {
      if (!container) return;
      clear(container);
      (rows || []).forEach(function (row, index) {
        var node = rowFn ? rowFn(row, index) : null;
        if (node) container.appendChild(node);
      });
    },

    fmt: {
      quantity: fmtQuantity,
      price: fmtPrice,
      date: fmtDate,
      datetime: fmtDateTime,
      bool: function (value) { return value ? '是' : '否'; }
    },
    parse: {
      int: function (value, fallback) {
        var number = parseInt(value, 10);
        return isFinite(number) ? number : (fallback === undefined ? null : fallback);
      },
      float: function (value, fallback) {
        var number = parseFloat(value);
        return isFinite(number) ? number : (fallback === undefined ? null : fallback);
      },
      scan: parseScan
    },

    debounce: debounce,
    navigate: navigate,
    query: query,
    setQuery: setQuery,
    confirmAction: function (message) {
      return window.confirm(message || '确认执行该操作？');
    },

    register: function (pageIds, fn) {
      if (typeof fn !== 'function') return;
      var ids = Array.isArray(pageIds) ? pageIds : [pageIds];
      var current = pageInfo().id;
      if (ids.indexOf(current) !== -1) pageListeners.push(fn);
    },
    init: function (fn) {
      if (typeof fn === 'function') initializers.push(fn);
    },
    ready: onReady
  };

  window.LC = LC;
})();
