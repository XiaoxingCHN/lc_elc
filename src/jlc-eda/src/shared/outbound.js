/**
 * V5 EDA boundary: design-time lookup and material requests only.
 *
 * Earlier 4.x builds exposed a one-click BOM outbound path that called the
 * server's inventory issue endpoint. V5 removes that write path entirely;
 * this guard keeps old panel/host calls from silently reaching Odoo and
 * returns a clear message pointing users to Web or Flutter.
 */

import { ApiError, ERROR_CODES } from './jsonrpc.js';

export const OUTBOUND_DISABLED_MESSAGE =
  'V5 的 EDA 插件只做设计期查询与项目用料申请，不直接领用、出库或写库存。请在网页端或 Flutter 客户端办理领用、归还与追溯。';

export function outboundDisabledError() {
  return new ApiError(ERROR_CODES.FORBIDDEN, OUTBOUND_DISABLED_MESSAGE, {
    fields: { capability: 'eda_read_only' },
  });
}

const LEGACY_WRITE_METHODS = new Set([
  'picks.dispatch',
  'picks.cancel',
  'picks.reserve',
  'picks.confirm',
]);

const READ_ONLY_INVENTORY_METHODS = new Set([
  'inventory.bootstrap',
  'inventory.locations',
]);

/**
 * 旧版面板、缓存菜单或外部调用可能仍会请求库存写方法。
 * 主模块在 dispatch 默认分支统一给出可理解的中文拒绝。
 */
export function isLegacyInventoryWrite(method) {
  const name = String(method || '');
  if (READ_ONLY_INVENTORY_METHODS.has(name)) return false;
  return name.startsWith('inventory.') || LEGACY_WRITE_METHODS.has(name);
}

/**
 * Legacy dispatch guard. Always rejects before touching the API client.
 */
export async function handleOutbound() {
  throw outboundDisabledError();
}
