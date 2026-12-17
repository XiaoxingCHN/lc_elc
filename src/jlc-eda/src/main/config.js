/**
 * 插件配置：服务器地址 + EDA 密钥。
 *
 * **密钥是明文存在 sys_Storage 里的。** EDA 扩展拿不到 Windows DPAPI，
 * 所以这一点绕不过去——与浏览器保存密码同一水位。缓解手段在服务端：
 * 密钥绑定到具体账号、可随时吊销、有 last_used_at 可查。
 */

import { ApiError, ERROR_CODES } from '../shared/jsonrpc.js';

export const DEFAULT_SERVER_URL = 'https://team.l-creation.club';
export const STORAGE = Object.freeze({
  serverUrl: 'lab_eda_server_url',
  token: 'lab_eda_token',
  panel: 'lab_eda_panel_payload',
});

function getStorage(eda) {
  const storage = eda && eda.sys_Storage;
  if (!storage || typeof storage.getExtensionUserConfig !== 'function') {
    throw new ApiError(ERROR_CODES.CONFIG, 'EDA 本地配置接口不可用（sys_Storage 未加载）。');
  }
  return storage;
}

/*
 * 服务器地址解析。
 *
 * **不要用全局 `new URL()`。** EDA 专业版的扩展入口在
 * `with (sandbox) { ... }` 里执行，宿主沙箱对象把 `URL` / `URLSearchParams`
 * 显式置为 `undefined`（pro-api `fc()` 里的沙箱字面量），于是 `new URL(text)`
 * 在真实宿主里必然抛 `TypeError`，被 catch 误判成「地址格式非法」。
 * 下面用自包含解析，只依赖正则和字符串操作，覆盖本项目需要的那部分 URL 语义：
 * 协议白名单、禁止凭据/查询/锚点、主机小写、默认端口归一、保留路径前缀。
 */

const URL_SHAPE = /^([A-Za-z][A-Za-z0-9+.-]*):(?:\/\/([\s\S]*))?$/;
const DEFAULT_PORTS = Object.freeze({ 'http:': '80', 'https:': '443' });
const HOST_FORBIDDEN = '/?#@:[]\\';

/** 字符串里是否含 C0 控制字符或 DEL。用码点判断，避免在源码里写不可见字符。 */
function hasControlChar(value) {
  for (const char of value) {
    const code = char.codePointAt(0);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function invalidServerUrl() {
  return new ApiError(ERROR_CODES.CONFIG,
    '服务器地址必须是完整的 http(s) URL，例如 https://team.l-creation.club。',
    { fields: { serverUrl: 'invalid' } });
}

function isBadHostChar(char) {
  const code = char.charCodeAt(0);
  return code <= 0x20 || code === 0x7f || HOST_FORBIDDEN.includes(char);
}

/** authority → { host, port, ipv6 }；host 不含方括号。 */
function splitHostPort(authority) {
  if (authority.startsWith('[')) {
    const close = authority.indexOf(']');
    if (close < 0) throw invalidServerUrl();
    const host = authority.slice(1, close);
    const rest = authority.slice(close + 1);
    if (rest && !rest.startsWith(':')) throw invalidServerUrl();
    return { host, port: rest.slice(1), ipv6: true };
  }
  const colon = authority.lastIndexOf(':');
  if (colon < 0) return { host: authority, port: '', ipv6: false };
  const host = authority.slice(0, colon);
  if (host.includes(':')) throw invalidServerUrl();
  return { host, port: authority.slice(colon + 1), ipv6: false };
}

/**
 * 点分数字主机必须是合法 IPv4。
 *
 * WHATWG URL 会拒绝 `1.2.3.999`、`1.2.3.4.5` 这类输入；自包含解析若只按
 * 字符集判断就会放过它们，存下一个永远连不上的地址。
 */
function validIpv4(host) {
  const parts = host.split('.');
  if (parts.length !== 4) return false;
  return parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

function validHost(host, ipv6) {
  if (!host) return false;
  if (ipv6) return /^[0-9A-Fa-f:.]+$/.test(host) && host.includes(':');
  if (host.startsWith('.') || host.endsWith('.') || host.includes('..')) return false;
  for (const char of host) if (isBadHostChar(char)) return false;
  if (/^[0-9.]+$/.test(host) && !validIpv4(host)) return false;
  return true;
}

/** 折叠 `.` / `..` 路径段，与 WHATWG URL 的 pathname 归一一致。 */
function collapseDotSegments(path) {
  if (!path.includes('.')) return path;
  const absolute = path.startsWith('/');
  const out = [];
  const segments = path.split('/');
  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i];
    const last = i === segments.length - 1;
    if (segment === '.') {
      if (last) out.push('');
      continue;
    }
    if (segment === '..') {
      // WHATWG 在这里连空段一起回退：`//..//x` 得到 `//x`，不是 `///x`。
      if (out.length) out.pop();
      else if (!absolute) out.push('..');
      if (last) out.push('');
      continue;
    }
    out.push(segment);
  }
  let result = out.join('/');
  if (absolute && !result.startsWith('/')) result = '/' + result;
  return result;
}

export function normalizeBaseUrl(raw) {
  const text = String(raw ?? '').trim();
  if (!text) {
    throw new ApiError(ERROR_CODES.CONFIG, '服务器地址不能为空。',
      { fields: { serverUrl: 'required' } });
  }
  // 控制字符（含内部换行/制表符）与内部空白一律拒绝：它们会被原样拼进
  // 请求 URL，浏览器/宿主可能悄悄截断或转义，存下来只会得到一个打不通的地址。
  if (hasControlChar(text)) throw invalidServerUrl();
  const shape = URL_SHAPE.exec(text);
  if (!shape || shape[2] === undefined) throw invalidServerUrl();
  const protocol = shape[1].toLowerCase() + ':';
  if (!Object.prototype.hasOwnProperty.call(DEFAULT_PORTS, protocol)) {
    throw new ApiError(ERROR_CODES.CONFIG, '服务器地址只允许 http 或 https。',
      { fields: { serverUrl: 'protocol' } });
  }

  const rest = shape[2];
  if (/[?#]/.test(rest)) {
    throw new ApiError(ERROR_CODES.CONFIG, '服务器地址不要带查询参数或锚点。',
      { fields: { serverUrl: 'query_not_allowed' } });
  }
  const slash = rest.indexOf('/');
  const authority = slash < 0 ? rest : rest.slice(0, slash);
  const rawPath = slash < 0 ? '' : rest.slice(slash);
  const path = collapseDotSegments(rawPath).replace(/\/+$/, '');
  if (!authority) throw invalidServerUrl();
  // 只检查 authority：路径里出现 @ 是合法的，不能误判成凭据。
  // 先解码百分号再判断——'%40' 就是 '@'，不先解码等于放过了
  // http://user%3Apass%40host 这类内嵌凭据。
  let decodedAuthority = authority;
  try {
    decodedAuthority = decodeURIComponent(authority);
  } catch (_) {
    throw invalidServerUrl();
  }
  if (decodedAuthority.includes('@') || authority.includes('@')) {
    throw new ApiError(ERROR_CODES.CONFIG, '服务器地址不能包含用户名或密码。',
      { fields: { serverUrl: 'credentials_not_allowed' } });
  }

  const { host, port, ipv6 } = splitHostPort(authority);
  if (!validHost(host, ipv6)) throw invalidServerUrl();
  if (port && !/^\d+$/.test(port)) throw invalidServerUrl();
  if (port && Number(port) > 65535) throw invalidServerUrl();

  const lowerHost = host.toLowerCase();
  const bracketed = ipv6 ? '[' + lowerHost + ']' : lowerHost;
  const keepPort = port && port !== DEFAULT_PORTS[protocol] ? ':' + String(Number(port)) : '';
  return protocol + '//' + bracketed + keepPort + path;
}

/**
 * EDA 密钥格式：``eda_`` + base64url。
 *
 * 只做**形状**校验——真正的有效性只有服务端知道。这里挡掉明显是粘贴错误的输入，
 * 让用户立刻看到提示，而不是等到请求失败。
 */
export function normalizeToken(raw) {
  const text = String(raw ?? '').trim();
  if (!text) {
    throw new ApiError(ERROR_CODES.CONFIG, '请填写 EDA 密钥。',
      { fields: { token: 'required' } });
  }
  if (!/^eda_[A-Za-z0-9_-]{20,}$/.test(text)) {
    throw new ApiError(ERROR_CODES.CONFIG,
      'EDA 密钥格式不正确，应形如 eda_xxxxxxxx。请向库存管理员索取。',
      { fields: { token: 'invalid' } });
  }
  return text;
}

export function loadConfig(eda) {
  const storage = getStorage(eda);
  const read = (key) => {
    try {
      const value = storage.getExtensionUserConfig(key);
      return typeof value === 'string' ? value : '';
    } catch (_) {
      return '';
    }
  };
  let serverUrl = DEFAULT_SERVER_URL;
  try {
    serverUrl = normalizeBaseUrl(read(STORAGE.serverUrl) || DEFAULT_SERVER_URL);
  } catch (_) {
    serverUrl = DEFAULT_SERVER_URL;
  }
  let token = '';
  try {
    token = normalizeToken(read(STORAGE.token));
  } catch (_) {
    token = '';
  }
  return { serverUrl, token };
}

export async function saveConfig(eda, input) {
  const storage = getStorage(eda);
  const config = {
    serverUrl: normalizeBaseUrl(input.serverUrl),
    token: normalizeToken(input.token),
  };
  const write = async (key, value) => {
    if (typeof storage.setExtensionUserConfig !== 'function') return;
    await storage.setExtensionUserConfig(key, value);
  };
  await write(STORAGE.serverUrl, config.serverUrl);
  await write(STORAGE.token, config.token);
  return config;
}

export async function clearToken(eda) {
  const storage = getStorage(eda);
  if (typeof storage.setExtensionUserConfig === 'function') {
    await storage.setExtensionUserConfig(STORAGE.token, '');
  }
}

export async function writePanelPayload(eda, payload) {
  const storage = getStorage(eda);
  if (typeof storage.setExtensionUserConfig !== 'function') {
    throw new ApiError(ERROR_CODES.CONFIG, 'EDA 本地配置接口不支持写入。');
  }
  await storage.setExtensionUserConfig(STORAGE.panel, JSON.stringify(payload));
}

export function readPanelPayload(eda) {
  const storage = getStorage(eda);
  const raw = storage.getExtensionUserConfig(STORAGE.panel);
  if (typeof raw !== 'string' || !raw) return null;
  try {
    return JSON.parse(raw);
  } catch (_) {
    return null;
  }
}
