/**
 * 检查插件是否有新版本。
 *
 * 端点 `/lab/api/eda/plugin/latest` 是**公开**的（不带 Authorization）：
 * 密钥过期、被吊销、或者还没配密钥的用户，同样需要知道该升级了。
 *
 * 任何失败都只记一条 debug 日志并当作「没有更新」——更新提示不该成为
 * 打开面板时的报错来源。真正的错误留给用户主动点「检查更新」时看。
 */

import { joinUrl } from './transport.js';
import { evaluateUpdate } from '../shared/update.js';

export const UPDATE_PATH = '/lab/api/eda/plugin/latest';
const CHECK_TIMEOUT_MS = 8000;

function noUpdate() {
  return { available: false, version: null, url: null, sha256: null, notes: '' };
}

export function createUpdateChecker(options = {}) {
  const transport = options.transport;
  const logger = options.logger;
  const version = String(options.version || '');

  /** 原始请求；失败时抛错（供「检查更新」按钮把原因报给用户）。 */
  async function fetchLatest(serverUrl) {
    if (!transport || typeof transport.request !== 'function') {
      throw new Error('网络接口不可用');
    }
    const response = await transport.request({
      url: joinUrl(serverUrl, UPDATE_PATH),
      method: 'GET',
      headers: { Accept: 'application/json' },
      timeoutMs: CHECK_TIMEOUT_MS,
    });
    if (!response || !response.ok) {
      throw new Error('服务器返回 HTTP ' + String((response && response.status) || 0));
    }
    const text = typeof response.text === 'string' ? response.text : '';
    if (!text) throw new Error('服务器没有返回内容');
    return JSON.parse(text);
  }

  /** 静默检查：永不抛错。 */
  async function check(serverUrl) {
    try {
      const payload = await fetchLatest(serverUrl);
      const result = evaluateUpdate(version, payload);
      if (logger) {
        logger.debug('update.checked', {
          current: version,
          latest: result.version,
          available: result.available,
        });
      }
      return result;
    } catch (error) {
      if (logger) {
        logger.debug('update.check_failed', {
          message: String((error && error.message) || error),
        });
      }
      return noUpdate();
    }
  }

  return { check, fetchLatest, version };
}
