/**
 * 自更新检查：判断服务端公布的版本是否比当前新。
 *
 * 这里刻意**不用** `new URL()` —— EDA 宿主的 `with (sandbox)` 把全局 `URL`
 * 置为 `undefined`（见 `config.js` 的长注释）。地址校验用与
 * `normalizeBaseUrl` 同一套自包含写法。
 *
 * 服务端返回的数据一律当作不可信输入：版本号必须是一串数字段，
 * 下载地址必须是 http(s) 且不含内嵌凭据，否则宁可返回 `null` 让调用方
 * 只提示"有新版本"而不给可点击的地址。
 */

const VERSION_SHAPE = /^(\d+(?:\.\d+)*)(?:[-+][\s\S]*)?$/;
const HTTP_URL_SHAPE = /^(https?):\/\/([^/?#@\s\\]+)(?:[/?#][^\s\\]*)?$/i;
/** 与网页端一致：提示文案只留一小段，避免被服务端灌满界面。 */
const NOTES_MAX = 300;
const SHA256_SHAPE = /^[0-9a-fA-F]{64}$/;

/**
 * `"4.4.2"` → `[4, 4, 2]`；带后缀时只取数字段。
 * 不是字符串或不以数字开头时返回 `null`。
 */
export function parseVersion(value) {
  if (typeof value !== 'string') return null;
  const match = VERSION_SHAPE.exec(value.trim());
  if (!match) return null;
  return match[1].split('.').map((part) => Number(part));
}

/** 比较两个版本号；缺的段按 0 处理。无法解析时返回 0（当作相同）。 */
export function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) return 0;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const x = a[index] || 0;
    const y = b[index] || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

/** 只接受无凭据、无空白、无控制字符的 http(s) 绝对地址。 */
function safeDownloadUrl(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text) return null;
  for (const char of text) {
    const code = char.codePointAt(0);
    if (code < 0x21 || code === 0x7f) return null;
  }
  const match = HTTP_URL_SHAPE.exec(text);
  if (!match) return null;
  const protocol = match[1].toLowerCase();
  if (protocol !== 'http' && protocol !== 'https') return null;
  return text;
}

function safeSha256(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim().toLowerCase();
  return SHA256_SHAPE.test(text) ? text : null;
}

function safeNotes(value) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, NOTES_MAX);
}

/** 服务端可能直接给数据，也可能给 `{ok, data}` 信封。 */
function unwrap(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  if (Object.prototype.hasOwnProperty.call(payload, 'data')) {
    return payload.data && typeof payload.data === 'object' ? payload.data : null;
  }
  return payload;
}

/**
 * @param {string} current 当前版本（`VERSION`）
 * @param {unknown} payload 服务端 `/plugin/latest` 的响应
 * @returns {{available:boolean, version:string|null, url:string|null,
 *            sha256:string|null, notes:string}}
 */
export function evaluateUpdate(current, payload) {
  const empty = { available: false, version: null, url: null, sha256: null, notes: '' };
  const data = unwrap(payload);
  if (!data) return empty;
  const version = typeof data.version === 'string' ? data.version.trim() : '';
  if (!parseVersion(version)) return empty;
  if (compareVersions(version, current) <= 0) return empty;
  return {
    available: true,
    version,
    url: safeDownloadUrl(data.url),
    sha256: safeSha256(data.sha256),
    notes: safeNotes(data.notes),
  };
}
