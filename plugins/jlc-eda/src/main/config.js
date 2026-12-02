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

function validHost(host, ipv6) {
  if (!host) return false;
  if (ipv6) return /^[0-9A-Fa-f:.]+$/.test(host) && host.includes(':');
  if (host.startsWith('.') || host.endsWith('.') || host.includes('..')) return false;
  for (const char of host) if (isBadHostChar(char)) return false;
  return true;
}

export function normalizeBaseUrl(raw) {
  const text = String(raw ?? '').trim();
  if (!text) {
    throw new ApiError(ERROR_CODES.CONFIG, '服务器地址不能为空。',
      { fields: { serverUrl: 'required' } });
  }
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
  const path = (slash < 0 ? '' : rest.slice(slash)).replace(/\/+$/, '');
  if (!authority) throw invalidServerUrl();
  // 只检查 authority：路径里出现 @ 是合法的，不能误判成凭据。
  if (authority.includes('@')) {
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
