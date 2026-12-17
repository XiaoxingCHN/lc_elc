/**
 * 工程资料同步：CSV 重建、文件命名、结果归并（纯逻辑，可单测）。
 *
 * 只负责把已读取的数据转成可上传的 File 描述与结果摘要；网络与 EDA 宿主
 * 调用留在 iframe/main 层。所有内容来自本机 EDA，不写入任何库存字段。
 */

const CSV_BOM_HEADER = ['Designator', 'Quantity', 'Name', 'Footprint', 'LCSC', 'MPN'];
const CSV_PNP_HEADER = ['Designator', 'X', 'Y', 'Layer', 'Rotation'];

/** RFC4180 风格转义：含逗号/引号/换行时加引号，内部引号双写。 */
export function csvCell(value) {
  const text = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(text)) return '"' + text.replace(/"/g, '""') + '"';
  return text;
}

export function toCsv(header, rows) {
  const lines = [header.map(csvCell).join(',')];
  for (const row of rows || []) {
    lines.push(row.map(csvCell).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

/** 位号可能是数组（PCB BOM 解析结果）或字符串，统一成逗号分隔。 */
export function designatorText(value) {
  if (Array.isArray(value)) return value.map((item) => String(item).trim()).filter(Boolean).join(',');
  return String(value ?? '').trim();
}

export function bomCsv(rows) {
  return toCsv(CSV_BOM_HEADER, (rows || []).map((row) => [
    designatorText(row.designators),
    row.quantity === null || row.quantity === undefined ? '' : row.quantity,
    row.name || '',
    row.footprint || '',
    row.catalog_code || '',
    row.mpn || '',
  ]));
}

export function pnpCsv(rows) {
  return toCsv(CSV_PNP_HEADER, (rows || []).map((row) => [
    designatorText(row.designator),
    row.x === null || row.x === undefined ? '' : row.x,
    row.y === null || row.y === undefined ? '' : row.y,
    row.layer || '',
    row.rotation === null || row.rotation === undefined ? '' : row.rotation,
  ]));
}

export function safeFileStem(name) {
  const text = String(name || '').trim() || 'pcb';
  return text.replace(/[\\/:*?"<>|\r\n]+/g, '_').slice(0, 80);
}

export function bomFileName(pcbName, stamp) {
  return safeFileStem(pcbName) + '-bom-' + (stamp || 'export') + '.csv';
}

export function pnpFileName(pcbName, stamp) {
  return safeFileStem(pcbName) + '-pnp-' + (stamp || 'export') + '.csv';
}

export function archiveFileName(projectName, stamp) {
  return safeFileStem(projectName) + '-' + (stamp || 'project') + '.epro';
}

export function pdfFileName(pcbName, stamp) {
  return safeFileStem(pcbName) + '-' + (stamp || 'pcb') + '.pdf';
}

/** Text → base64（UTF-8），供 CSV 等由面板生成的资料使用。 */
export function textToBase64(text) {
  const bytes = new TextEncoder().encode(String(text ?? ''));
  if (typeof btoa === 'function') {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }
  return Buffer.from(bytes).toString('base64');
}

/**
 * 上传描述符。桥接只传 JSON，所以文件以 base64 传递，主模块再还原成 Blob。
 * 这里只构造描述符，不做网络调用。
 */
export function assetFile(name, type, base64) {
  return {
    name: String(name || 'file'),
    type: String(type || 'application/octet-stream'),
    base64: String(base64 || ''),
  };
}

/** base64 → Uint8Array（不依赖 atob 之外的环境）。 */
export function base64ToBytes(base64) {
  const text = String(base64 || '').replace(/\s+/g, '');
  if (!text) return new Uint8Array(0);
  if (typeof atob === 'function') {
    const raw = atob(text);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
    return out;
  }
  const buffer = Buffer.from(text, 'base64');
  return new Uint8Array(buffer);
}

/**
 * 子板匹配：优先 EDA 板卡 uuid 等于子板 code，其次名称相同（忽略大小写）。
 * 找不到返回 null；不自动创建。
 */
export function matchBoard(boards, pcb) {
  const list = Array.isArray(boards) ? boards : [];
  if (!pcb) return null;
  const uuid = String(pcb.uuid || '');
  if (uuid) {
    const byCode = list.find((board) => String(board.code || '') === uuid);
    if (byCode) return byCode;
  }
  const name = String(pcb.name || '').trim().toLowerCase();
  if (!name) return null;
  return list.find((board) => String(board.name || '').trim().toLowerCase() === name) || null;
}

export const ASSET_KIND_LABELS = {
  project_archive: '整工程备份',
  bom_csv: 'BOM CSV',
  pnp_csv: '位号坐标 CSV',
  pcb_pdf: 'PCB PDF',
  ibom_html: '交互式 BOM',
  thumbnail: 'PCB 缩略图',
  other: '其他',
};

/**
 * 归并逐项上传结果。
 * items: [{kind, status: 'ok'|'skip'|'fail', name?, size?, duplicated?, message?}]
 */
export function summarizeAssets(items) {
  const list = Array.isArray(items) ? items : [];
  const count = { ok: 0, skip: 0, fail: 0 };
  for (const item of list) {
    if (item && count[item.status] !== undefined) count[item.status] += 1;
  }
  return {
    items: list,
    ok: count.ok,
    skipped: count.skip,
    failed: count.fail,
    total: list.length,
    allOk: list.length > 0 && count.fail === 0 && count.skip === 0,
  };
}

export function assetResultText(summary) {
  if (!summary || !summary.total) return '没有可同步的资料。';
  const parts = ['成功 ' + summary.ok];
  if (summary.skipped) parts.push('跳过 ' + summary.skipped);
  if (summary.failed) parts.push('失败 ' + summary.failed);
  return '同步结果：' + parts.join(' / ') + '。资料只备份，不扣库存。';
}