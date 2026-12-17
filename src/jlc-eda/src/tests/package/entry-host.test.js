/**
 * Regression: the extension entry must run inside the JLCEDA Pro host wrapper.
 *
 * The real host (pro-api) executes the entry bundle as
 *
 *   new Function('sandbox', 'with (sandbox) { <bundle> ... }')
 *
 * and injects the API object as the bare `eda` binding of that with-scope. It
 * shadows window/document/self to undefined inside the scope and does NOT set
 * window.eda / globalThis.eda for the entry script. Release 3.0.0 read
 * globalThis.eda, so every menu click failed with "未检测到 EDA 扩展 API" and the
 * panel never opened in a real EDA install.
 *
 * This test executes the built dist/index.js exactly like the host does and
 * asserts that the menu handler opens the panel and that the private
 * MessageBus bridge serves requests.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOST_SHADOWED_NAMES = [
  "document", "getDirectory", "indexedDB", "localStorage", "location",
  "navigator", "postMessage", "self", "sessionStorage", "showOpenFilePicker",
  "showSaveFilePicker", "showDirectoryPicker", "window", "$", "eval",
  "Function", "queueMicrotask", "structuredClone", "AbortController", "AbortSignal",
  "Event", "EventTarget", "CustomEvent", "Headers", "Request",
  "Response", "WebSocket", "WebSocketError", "WebSocketStream", "WebTransport",
  "WebTransportBidirectionalStream", "WebTransportDatagramDuplexStream", "WebTransportReceiveStream", "WebTransportSendStream", "WebTransportError",
  "XMLHttpRequest", "XMLHttpRequestEventTarget", "XMLHttpRequestUpload", "BroadcastChannel", "Worker",
  "SharedWorker", "CookieStore", "CookieStoreManager", "CookieChangeEvent", "FileSystem",
  "FileSystemDirectoryEntry", "FileSystemDirectoryHandle", "FileSystemDirectoryReader", "FileSystemEntry", "FileSystemFileEntry",
  "FileSystemFileHandle", "FileSystemHandle", "FileSystemWritableFileStream", "IDBCursor", "IDBCursorWithValue",
  "IDBDatabase", "IDBFactory", "IDBIndex", "IDBKeyRange", "IDBObjectStore",
  "IDBOpenDBRequest", "IDBRequest", "IDBTransaction", "IDBVersionChangeEvent", "MessageChannel",
  "MessageEvent", "MessagePort", "Storage", "StorageBucket", "StorageBucketManager",
  "StorageEvent", "StorageManager", "Cache", "CacheStorage", "ClipboardEvent",
  "Credential", "CredentialsContainer", "ExtendableCookieChangeEvent", "FederatedCredential", "PasswordCredential",
  "PublicKeyCredential", "PaymentAddress", "PaymentManager", "PaymentMethodChangeEvent", "PaymentRequest",
  "PaymentRequestUpdateEvent", "PaymentResponse", "PushManager", "PushSubscription", "PushSubscriptionOptions",
  "ServiceWorkerGlobalScope", "ServiceWorkerRegistration", "Window", "WorkerGlobalScope", "WorkerNavigator",
  "Navigator", "NetworkInformation", "URL", "URLSearchParams", "XMLDocument",
  "HTMLElement", "HTMLDocument", "HTMLInputElement", "HTMLCanvasElement", "CanvasRenderingContext2D",
  "WebGLRenderingContext", "Image", "Audio", "FontFace", "MutationObserver",
  "ResizeObserver", "IntersectionObserver", "PerformanceObserver", "CSSStyleSheet", "CSSStyleDeclaration",
  "BarcodeDetector",
];

const ROOT = path.resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const BUNDLE = path.join(ROOT, 'dist', 'index.js');
const TOPIC = 'lab.odoo.v3.rpc';

function createFakeEda(events) {
  const storage = new Map();
  const services = new Map();
  const eda = {
    sys_Storage: {
      getExtensionUserConfig: (key) => storage.get(key),
      async setExtensionUserConfig(key, value) {
        storage.set(key, value);
        return true;
      },
    },
    sys_IFrame: {
      async openIFrame(htmlFileName, width, height, id, props) {
        events.opened.push({ htmlFileName, width, height, id, title: props && props.title });
        return true;
      },
      async closeIFrame(id) {
        events.closed.push(id);
        return true;
      },
    },
    sys_MessageBus: {
      rpcService(topic, callback) {
        services.set(topic, callback);
        events.topics.push(topic);
      },
      async rpcCall(topic, message) {
        const callback = services.get(topic);
        if (!callback) throw new Error('no rpc service for ' + topic);
        return callback(message);
      },
      removePrivateMessageBus() {
        services.clear();
        events.removedBuses += 1;
      },
    },
    sys_Message: {
      showToastMessage(message, type, seconds) {
        events.toasts.push({ message, type, seconds });
      },
    },
    sys_ClientUrl: {
      async request() {
        throw new Error('network is not available in this test');
      },
    },
    sch_PrimitiveComponent: { getAll: async () => [] },
  };
  return { eda, storage, services };
}

async function runHost(options = {}) {
  const code = await fs.readFile(BUNDLE, 'utf8');
  const events = { opened: [], closed: [], toasts: [], topics: [], removedBuses: 0 };
  const { eda, storage, services } = createFakeEda(events);

  // Sandbox base exactly like pro-api 0.3.93's `fc()`: every name the host
  // shadows is undefined here too, `eda` is injected, enum placeholders present.
  // 只挡 13 个名字是不够的——宿主实际挡掉 116 个（structuredClone、
  // queueMicrotask、AbortController、Headers、Response…），少挡一个，
  // 测试就会放行一个在真机上必然抛错的全局。
  const sandbox = {
    fetch: () => Promise.reject(new Error('fetch() is disabled by the EDA host')),
    alert: () => {},
    console,
    eda,
    ESYS_ToastMessageType: { info: 'info', error: 'error', warn: 'warn', success: 'success' },
  };
  for (const name of HOST_SHADOWED_NAMES) {
    if (!(name in sandbox)) sandbox[name] = undefined;
  }

  const menu = options.menu || 'showInventoryPanel';
  const invocation =
    '\n/**/\nif (typeof ' +
    menu +
    " === 'function') { " +
    menu +
    '(); } else if (edaEsbuildExportName && typeof edaEsbuildExportName.' +
    menu +
    " === 'function') { edaEsbuildExportName." +
    menu +
    '(); }';

  delete globalThis.eda;
  const wrapper = new Function('sandbox', 'with (sandbox) { ' + code + invocation + ' }');
  wrapper(sandbox);
  await new Promise((resolve) => setTimeout(resolve, 50));
  return { events, storage, services, sandbox };
}

test('retained menu handlers open the panel through the injected bare `eda` binding', async () => {
  const extension = JSON.parse(await fs.readFile(path.join(ROOT, 'extension.json'), 'utf8'));
  for (const menu of ['showInventoryPanel', 'bomCompare', 'openSettings', 'showDebugLog']) {
    const { events } = await runHost({ menu });
    assert.equal(events.opened.length, 1, menu + ' must open exactly one iframe window');
    assert.equal(events.opened[0].htmlFileName, '/iframe/app.html');
    assert.equal(events.opened[0].id, 'labOdooV3Panel');
    assert.ok(events.opened[0].width > 0 && events.opened[0].height > 0);
    assert.ok(events.opened[0].title && events.opened[0].title.length > 0);
    assert.deepEqual(events.toasts, [], menu + ' must not report an error toast in the real host sandbox');
    assert.ok(events.topics.includes(TOPIC), 'private MessageBus service must be registered');
  }
  assert.equal(extension.version, JSON.parse(await fs.readFile(path.join(ROOT, 'package.json'), 'utf8')).version);
});

test('removed menu handlers no longer exist in the built bundle', async () => {
  const code = await fs.readFile(BUNDLE, 'utf8');
  for (const menu of ['openReceipt', 'openIssue', 'openReturn', 'openTrace']) {
    assert.equal(code.includes('function ' + menu + '('), false, 'bundle still defines ' + menu);
    assert.equal(code.includes(menu + ' = menuAction'), false, 'bundle still exports ' + menu);
  }
  for (const menu of ['showInventoryPanel', 'bomCompare', 'openSettings', 'showDebugLog']) {
    assert.ok(code.includes(menu + ' = menuAction'), 'bundle missing export ' + menu);
  }
});

test('the private bridge answers app.init without window.eda/globalThis.eda', async () => {
  const extension = JSON.parse(await fs.readFile(path.join(ROOT, 'extension.json'), 'utf8'));
  const { events, storage, services } = await runHost();
  assert.equal(events.opened.length, 1);

  const panelKey = [...storage.keys()].find((key) => key.includes('panel_payload'));
  assert.ok(panelKey, 'panel payload must be written to sys_Storage');
  const payload = JSON.parse(storage.get(panelKey));
  assert.equal(payload.protocol, 'lab-odoo-v3');
  assert.equal(payload.tab, 'inventory');
  assert.ok(payload.nonce && payload.nonce.length >= 8);

  const callback = services.get(TOPIC);
  assert.equal(typeof callback, 'function');

  const reply = await callback({ nonce: payload.nonce, method: 'app.init', params: {} });
  assert.equal(reply.ok, true);
  assert.equal(reply.data.version, extension.version);
  assert.equal(reply.data.sdk.available, true);
  assert.equal(reply.data.sdk.iframe, true);
  assert.equal(reply.data.sdk.messageBus, true);
  assert.equal(reply.data.session.active, false);

  const rejected = await callback({ nonce: 'wrong-nonce', method: 'app.init', params: {} });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.error.code, 'BRIDGE');
});

test('config.save accepts an http base URL inside the host sandbox (URL shadowed)', async () => {
  // 真机现象：面板填 http://192.168.31.105:8069 点「保存并连接」，反复得到
  // CONFIG / 服务器地址必须是完整的 http(s) URL / {serverUrl:"invalid"}。
  // 原因是宿主把 URL 置为 undefined，new URL() 抛 TypeError。
  const { storage, services } = await runHost();
  const panelKey = [...storage.keys()].find((key) => key.includes('panel_payload'));
  const payload = JSON.parse(storage.get(panelKey));
  const callback = services.get(TOPIC);
  const reply = await callback({
    nonce: payload.nonce,
    method: 'config.save',
    params: { serverUrl: 'http://192.168.31.105:8069', token: 'eda_' + 'A'.repeat(43) },
  });
  // 这个假宿主没有网络，所以 connect 会以 NETWORK 失败——但地址校验必须先通过，
  // 并且规范化后的地址必须已经写进 sys_Storage。
  assert.notEqual(reply.error && reply.error.code, 'CONFIG', JSON.stringify(reply.error || {}));
  const storedUrl = [...storage.entries()]
    .find(([key]) => key.includes('server_url'));
  assert.ok(storedUrl, 'config.save must persist the server URL');
  assert.equal(storedUrl[1], 'http://192.168.31.105:8069');
  const storedToken = [...storage.entries()].find(([key]) => key.includes('token'));
  assert.ok(storedToken && storedToken[1].startsWith('eda_'), 'config.save must persist the token');
});

/**
 * 去掉注释和字符串字面量，只留下会被执行的代码。
 *
 * 不做这一步，`// new URL()` 这类说明性注释会让下面的守卫误报。
 */
function stripCommentsAndStrings(source) {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const char = source[i];
    const next = source[i + 1];
    if (char === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    if (char === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    if (char === '"' || char === "'" || char === '`') {
      const quote = char;
      i += 1;
      while (i < source.length) {
        if (source[i] === '\\') { i += 2; continue; }
        if (source[i] === quote) { i += 1; break; }
        i += 1;
      }
      out += ' ';
      continue;
    }
    out += char;
    i += 1;
  }
  return out;
}

/**
 * 裸调用形式的宿主屏蔽全局。
 *
 * 只列**不会**被误当成局部变量或属性名的名字：`location`、`storage` 之类
 * 在本项目里大量作为字段或局部变量出现（`bag.location_id`、`location.path`），
 * 静态匹配它们只会得到噪音。构造函数形式由下面统一的 `new X(` 覆盖。
 */
const SHADOWED_CALL_GLOBALS = ['structuredClone', 'queueMicrotask'];

test('no runtime module depends on a global the host shadows', async () => {
  // 宿主把 116 个全局置为 undefined；真机第一次暴露的正是 URL。
  // 这里静态扫一遍运行时代码，防止再引入 structuredClone / Response 之类。
  const offenders = [];
  const allowed = new Set(['URLSearchParams']);
  for (const dir of ['src/main', 'src/shared']) {
    for (const name of await fs.readdir(path.join(ROOT, dir))) {
      if (!name.endsWith('.js')) continue;
      const code = stripCommentsAndStrings(await fs.readFile(path.join(ROOT, dir, name), 'utf8'));
      for (const shadowed of HOST_SHADOWED_NAMES) {
        if (allowed.has(shadowed)) continue;
        if (code.includes('new ' + shadowed + '(')) {
          offenders.push(dir + '/' + name + ': new ' + shadowed + '()');
        }
      }
      for (const shadowed of SHADOWED_CALL_GLOBALS) {
        if (code.includes(shadowed + '(')) {
          offenders.push(dir + '/' + name + ': ' + shadowed + '()');
        }
      }
    }
  }
  assert.deepEqual(offenders, [], '运行时代码不得依赖宿主屏蔽的全局：' + offenders.join(', '));
});

test('the bundle never assumes globalThis.eda exists', async () => {
  const code = await fs.readFile(BUNDLE, 'utf8');
  assert.ok(code.includes('typeof eda !== "undefined"') || code.includes("typeof eda !== 'undefined'"));
  // Only the documented fallback may read globalThis.eda; the primary lookup
  // must be the host-injected binding.
  const primary = code.indexOf('typeof eda');
  const fallback = code.indexOf('globalThis.eda');
  assert.ok(primary >= 0 && (fallback === -1 || primary < fallback));
});

test('re-clicking bomCompare wakes an alive panel via ping/pong without reopening', async () => {
  const code = await fs.readFile(BUNDLE, 'utf8');
  const storage = new Map();
  const services = new Map();
  const subs = new Map();
  const opened = [];
  const closed = [];
  const shown = [];
  const switched = [];
  let panelAlive = false;
  let activeNonce = '';

  const eda = {
    sys_Storage: {
      getExtensionUserConfig: (key) => storage.get(key),
      async setExtensionUserConfig(key, value) {
        storage.set(key, value);
        if (key.includes('panel_payload')) {
          activeNonce = JSON.parse(value).nonce;
        }
        return true;
      },
    },
    sys_IFrame: {
      async isIFrameAlreadyExist() {
        return panelAlive;
      },
      async openIFrame(htmlFileName, width, height, id, props) {
        opened.push({ id, title: props && props.title });
        panelAlive = true;
        return true;
      },
      async closeIFrame(id) {
        closed.push(id);
        panelAlive = false;
        return true;
      },
      async showIFrame(id) {
        shown.push(id);
        return true;
      },
    },
    sys_MessageBus: {
      rpcService(topic, callback) {
        services.set(topic, callback);
      },
      subscribe(topic, fn) {
        if (!subs.has(topic)) subs.set(topic, new Set());
        subs.get(topic).add(fn);
        return {
          cancel() {
            subs.get(topic).delete(fn);
          },
        };
      },
      publish(topic, message) {
        const set = subs.get(topic);
        if (!set) return;
        for (const fn of [...set]) fn(message);
      },
      removePrivateMessageBus() {
        services.clear();
      },
    },
    sys_Message: { showToastMessage() {} },
    sys_ClientUrl: { async request() { throw new Error('offline'); } },
  };

  // Simulate an alive iframe subscribed to ping & control topics
  eda.sys_MessageBus.subscribe('lab.odoo.v3.panel.ping', (msg) => {
    if (!panelAlive) return;
    eda.sys_MessageBus.publish('lab.odoo.v3.panel.pong', {
      requestId: msg.requestId,
      nonce: activeNonce,
      tab: 'inventory',
    });
  });
  eda.sys_MessageBus.subscribe('lab.odoo.v3.panel.control', (msg) => {
    if (msg && msg.action === 'switchTab' && msg.nonce === activeNonce) {
      switched.push(msg.tab);
    }
  });

  const sandbox = {
    fetch: () => Promise.reject(new Error('disabled')),
    alert: () => {},
    console,
    eda,
    ESYS_ToastMessageType: { info: 'info', error: 'error', warn: 'warn', success: 'success' },
  };
  for (const name of HOST_SHADOWED_NAMES) {
    if (!(name in sandbox)) sandbox[name] = undefined;
  }

  delete globalThis.__LAB_EDA_V4_RUNTIME__;
  const runMenu = async (menu) => {
    const fn = new Function(
      'sandbox',
      'with (sandbox) { ' + code + '\nedaEsbuildExportName.' + menu + '(); }',
    );
    fn(sandbox);
    await new Promise((r) => setTimeout(r, 40));
  };

  try {
    await runMenu('showInventoryPanel');
    assert.equal(opened.length, 1);
    assert.equal(panelAlive, true);

    await runMenu('bomCompare');
    // Must reuse existing panel: no second openIFrame, no closeIFrame after first open
    assert.equal(opened.length, 1);
    assert.equal(closed.length, 1);
    assert.deepEqual(shown, ['labOdooV3Panel']);
    assert.deepEqual(switched, ['bom']);
  } finally {
    delete globalThis.__LAB_EDA_V4_RUNTIME__;
  }
});
