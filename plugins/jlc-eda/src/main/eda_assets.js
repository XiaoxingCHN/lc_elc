/**
 * PCB manufacture-data layer (board list, BOM, pick & place, PDF).
 *
 * All `pcb_ManufactureData.*` calls are documented as @beta. Every export is
 * therefore time-boxed and a failure is reported as an ApiError (BOM/PnP) or as
 * an explicit `{error}` result (PDF). No empty/zero data is invented when the
 * host fails to answer.
 *
 * Every function accepts `options.eda` so unit tests can inject a fake host
 * without the real嘉立创 EDA runtime.
 */

import { ApiError, ERROR_CODES } from '../shared/jsonrpc.js';
import { normalizeCatalogCode } from '../shared/codes.js';
import { parseCsvRows } from '../shared/bom.js';
import { fileToText, getEda, withTimeout } from './eda.js';

const DEFAULT_TIMEOUT_MS = 10000;
const PDF_TIMEOUT_MS = 30000;
/** Above this size the PDF metadata is returned without an inline base64 copy. */
const MAX_INLINE_PDF_BYTES = 16 * 1024 * 1024;

function clean(value) {
  return value === null || value === undefined ? '' : String(value).trim();
}

function errorMessage(error) {
  return String((error && error.message) || error);
}

/** Accept either an options object (`{eda, pcbUuid}`) or a bare pcbUuid. */
function asOptions(input) {
  if (typeof input === 'string') return { pcbUuid: input };
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  return input;
}

function wrapEdaError(error, prefix) {
  if (error instanceof ApiError) return error;
  return new ApiError(ERROR_CODES.EDA_CONTEXT, prefix + errorMessage(error), { cause: error });
}

/* ------------------------------------------------------------------------- */
/* CSV helpers                                                                */
/* ------------------------------------------------------------------------- */

/**
 * Detect whether the exported sheet is comma- or tab-delimited by counting
 * delimiters in the first line, ignoring any separator inside quotes.
 */
export function detectDelimiter(text) {
  const source = String(text === null || text === undefined ? '' : text).replace(/^﻿/, '');
  let quoted = false;
  let commas = 0;
  let tabs = 0;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"') {
        if (source[i + 1] === '"') i += 1;
        else quoted = false;
      }
      continue;
    }
    if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      commas += 1;
    } else if (ch === '\t') {
      tabs += 1;
    } else if (ch === '\n') {
      break;
    } else if (ch === '\r') {
      if (source[i + 1] === '\n') i += 1;
      break;
    }
  }
  return tabs > commas ? '\t' : ',';
}

/** Parse comma/tab CSV, tolerating BOM, CRLF, quoted commas/newlines, blank lines. */
export function parseDelimitedRows(text) {
  const delimiter = detectDelimiter(text);
  return { rows: parseCsvRows(text, { delimiter }), delimiter };
}

const BOM_COLUMNS = [
  ['designators', /位号|designator|reference|设计号/i],
  ['quantity', /数量|quantity|qty/i],
  ['catalog_code', /立创编号|lcsc|supplier\s*part|供应商编号|supplierid|c\s*编号/i],
  ['name', /名称|comment|^value$|器件名称|^name$/i],
  ['footprint', /封装|footprint|package/i],
  ['mpn', /manufacturer\s*part|^mpn$|型号|规格/i],
];

const PNP_COLUMNS = [
  ['designator', /designator|reference|^ref$|位号/i],
  ['x', /mid\s*x|ref\s*x|^x$|x\s*坐标/i],
  ['y', /mid\s*y|ref\s*y|^y$|y\s*坐标/i],
  ['layer', /layer|层/i],
  ['rotation', /rotation|rotate|旋转|角度/i],
];

/**
 * Map header labels to canonical fields. Each header is assigned to the first
 * matching field only (so "Designator Name" cannot silently become both).
 */
function mapColumns(header, spec) {
  const columns = {};
  header.forEach((raw, index) => {
    const label = clean(raw);
    if (!label) return;
    for (const [field, pattern] of spec) {
      if (columns[field] !== undefined) continue;
      if (pattern.test(label)) {
        columns[field] = index;
        break;
      }
    }
  });
  return columns;
}

function rawFromCells(header, cells) {
  const raw = {};
  header.forEach((label, index) => {
    const key = clean(label);
    if (key) raw[key] = clean(cells[index]);
  });
  return raw;
}

function splitDesignators(text) {
  return clean(text)
    .split(/[,，;；\s]+/)
    .map((value) => value.trim())
    .filter(Boolean);
}

function parseNumber(raw) {
  const text = clean(raw).replace(/,/g, '');
  if (!text) return null;
  const digits = text.replace(/[^0-9.+-]/g, '');
  if (!digits) return null;
  const number = Number(digits);
  return Number.isFinite(number) ? number : null;
}

/** Parse the PCB BOM CSV exported by `pcb_ManufactureData.getBomFile`. */
export function parsePcbBomCsv(text) {
  const { rows, delimiter } = parseDelimitedRows(text);
  const warnings = [];
  if (!rows.length) {
    return { columns: [], rows: [], warnings: ['PCB BOM 文件为空。'], delimiter };
  }

  const header = rows[0].map(clean);
  const columns = mapColumns(header, BOM_COLUMNS);
  if (!Object.keys(columns).length) {
    warnings.push(
      '无法识别 PCB BOM 表头（' + header.slice(0, 8).join(' | ') +
        '），请检查导出模板是否包含位号/数量/立创编号列。',
    );
    return { columns: header, rows: [], warnings, delimiter };
  }
  if (columns.quantity === undefined) warnings.push('PCB BOM 缺少数量列，所有行按数量 0 处理。');
  if (columns.designators === undefined) warnings.push('PCB BOM 缺少位号列。');

  const cellAt = (cells, field) => (columns[field] === undefined ? '' : clean(cells[columns[field]]));
  const parsedRows = [];
  for (let index = 1; index < rows.length; index += 1) {
    const cells = rows[index];
    const designators = splitDesignators(cellAt(cells, 'designators'));
    const rawQuantity = cellAt(cells, 'quantity');
    const quantity = parseNumber(rawQuantity);
    const safeQuantity = quantity !== null && quantity > 0 ? quantity : 0;
    if (columns.quantity !== undefined && safeQuantity <= 0) {
      warnings.push(
        'PCB BOM 第 ' + (index + 1) + ' 行数量为 0 或无法识别（' + (rawQuantity || '空') + '），请核对。',
      );
    }
    const catalogRaw = cellAt(cells, 'catalog_code');
    parsedRows.push({
      designators,
      quantity: safeQuantity,
      name: cellAt(cells, 'name'),
      footprint: cellAt(cells, 'footprint'),
      catalog_code: normalizeCatalogCode(catalogRaw) || catalogRaw,
      mpn: cellAt(cells, 'mpn'),
      raw: rawFromCells(header, cells),
    });
  }
  return { columns: header, rows: parsedRows, warnings, delimiter };
}

/** Parse the pick & place CSV exported by `pcb_ManufactureData.getPickAndPlaceFile`. */
export function parsePickAndPlaceCsv(text) {
  const { rows, delimiter } = parseDelimitedRows(text);
  const warnings = [];
  if (!rows.length) {
    return { columns: [], rows: [], warnings: ['PCB 坐标文件为空。'], delimiter };
  }

  const header = rows[0].map(clean);
  const columns = mapColumns(header, PNP_COLUMNS);
  if (!Object.keys(columns).length) {
    warnings.push(
      '无法识别 PCB 坐标文件表头（' + header.slice(0, 8).join(' | ') +
        '），请检查导出模板是否包含 Designator/X/Y 列。',
    );
    return { columns: header, rows: [], warnings, delimiter };
  }
  if (columns.designator === undefined) warnings.push('PCB 坐标文件缺少位号列。');
  if (columns.x === undefined || columns.y === undefined) {
    warnings.push('PCB 坐标文件缺少 X/Y 坐标列，坐标将为空。');
  }

  const cellAt = (cells, field) => (columns[field] === undefined ? '' : clean(cells[columns[field]]));
  const parsedRows = [];
  for (let index = 1; index < rows.length; index += 1) {
    const cells = rows[index];
    const designator = cellAt(cells, 'designator');
    const rawX = cellAt(cells, 'x');
    const rawY = cellAt(cells, 'y');
    const x = parseNumber(rawX);
    const y = parseNumber(rawY);
    if (columns.x !== undefined && x === null) {
      warnings.push('PCB 坐标文件第 ' + (index + 1) + ' 行 X 坐标无法识别（' + (rawX || '空') + '）。');
    }
    if (columns.y !== undefined && y === null) {
      warnings.push('PCB 坐标文件第 ' + (index + 1) + ' 行 Y 坐标无法识别（' + (rawY || '空') + '）。');
    }
    parsedRows.push({
      designator,
      x,
      y,
      layer: cellAt(cells, 'layer'),
      rotation: cellAt(cells, 'rotation'),
      raw: rawFromCells(header, cells),
    });
  }
  return { columns: header, rows: parsedRows, warnings, delimiter };
}

/* ------------------------------------------------------------------------- */
/* PCB selection / opening                                                    */
/* ------------------------------------------------------------------------- */

function requirePcbApi(eda) {
  const api = eda && eda.dmt_Pcb;
  const usable = api && (
    typeof api.getAllPcbsInfo === 'function' ||
    typeof api.getPcbInfo === 'function' ||
    typeof api.getCurrentPcbInfo === 'function'
  );
  if (!usable) {
    throw new ApiError(
      ERROR_CODES.EDA_CONTEXT,
      '当前 EDA 环境不支持读取 PCB 信息（dmt_Pcb.getAllPcbsInfo / getPcbInfo / getCurrentPcbInfo）。',
    );
  }
  return api;
}

function pcbRef(pcb) {
  return { uuid: clean(pcb && pcb.uuid), name: clean(pcb && pcb.name) };
}

/**
 * List every PCB in the current project and mark the one that is open/current.
 * `parentBoardName` is optional in `IDMT_PcbItem`, so it is normalised to ''.
 */
export async function listProjectPcbs(options = {}) {
  const eda = options.eda || getEda();
  const api = requirePcbApi(eda);
  if (typeof api.getAllPcbsInfo !== 'function') {
    throw new ApiError(ERROR_CODES.EDA_CONTEXT, '当前 EDA 环境不支持读取工程 PCB 列表。');
  }
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;

  let infos;
  try {
    infos = await withTimeout(api.getAllPcbsInfo(), timeoutMs, 'dmt_Pcb.getAllPcbsInfo');
  } catch (error) {
    throw wrapEdaError(error, '读取工程 PCB 列表失败：');
  }

  let current = null;
  if (typeof api.getCurrentPcbInfo === 'function') {
    try {
      current = await withTimeout(api.getCurrentPcbInfo(), timeoutMs, 'dmt_Pcb.getCurrentPcbInfo');
    } catch (_) {
      // No PCB open / editor not focused: the list still has value.
      current = null;
    }
  }
  const currentUuid = clean(current && current.uuid);

  return (Array.isArray(infos) ? infos : [])
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({
      uuid: clean(item.uuid),
      name: clean(item.name),
      parentProjectUuid: clean(item.parentProjectUuid),
      parentBoardName: clean(item.parentBoardName),
      isCurrent: Boolean(currentUuid) && clean(item.uuid) === currentUuid,
    }));
}

/** Resolve `pcbUuid` (or the current PCB) to an `IDMT_PcbItem`-like object. */
async function resolvePcb(eda, pcbUuid, timeoutMs) {
  const api = requirePcbApi(eda);
  const wanted = clean(pcbUuid);

  if (wanted) {
    if (typeof api.getPcbInfo === 'function') {
      try {
        const info = await withTimeout(api.getPcbInfo(wanted), timeoutMs, 'dmt_Pcb.getPcbInfo');
        if (info && clean(info.uuid || wanted)) return info.uuid ? info : Object.assign({}, info, { uuid: wanted });
      } catch (_) {
        // The project tree may still be loading; fall back to getAllPcbsInfo.
      }
    }
    if (typeof api.getAllPcbsInfo === 'function') {
      try {
        const list = await withTimeout(api.getAllPcbsInfo(), timeoutMs, 'dmt_Pcb.getAllPcbsInfo');
        const found = (Array.isArray(list) ? list : []).find((item) => clean(item && item.uuid) === wanted);
        if (found) return found;
      } catch (_) {
        /* fall through to a clear NOT_FOUND error */
      }
    }
    throw new ApiError(ERROR_CODES.NOT_FOUND, '工程中找不到 PCB：' + wanted + '。');
  }

  if (typeof api.getCurrentPcbInfo !== 'function') {
    throw new ApiError(ERROR_CODES.EDA_CONTEXT, '当前 EDA 环境不支持读取当前 PCB 信息。');
  }
  let info;
  try {
    info = await withTimeout(api.getCurrentPcbInfo(), timeoutMs, 'dmt_Pcb.getCurrentPcbInfo');
  } catch (error) {
    throw wrapEdaError(
      error,
      '读取当前 PCB 失败（请先在 EDA 中打开 PCB，或传入 pcbUuid）：',
    );
  }
  if (!info || !clean(info.uuid)) {
    throw new ApiError(
      ERROR_CODES.EDA_CONTEXT,
      '当前没有打开的 PCB。请先在 EDA 中打开 PCB，或传入 pcbUuid。',
    );
  }
  return info;
}

/**
 * Open the PCB document and wait for its project tree. Only used when the
 * caller named an explicit `pcbUuid`; the current PCB is already open.
 */
async function openPcbIfNeeded(eda, pcb, options, warnings) {
  const uuid = clean(pcb && pcb.uuid);
  if (!uuid) throw new ApiError(ERROR_CODES.EDA_CONTEXT, 'PCB 缺少 uuid，无法打开文档。');
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const editor = eda && eda.dmt_EditorControl;
  if (!editor || typeof editor.openDocument !== 'function') return;
  try {
    await withTimeout(editor.openDocument(uuid), timeoutMs, 'dmt_EditorControl.openDocument');
  } catch (error) {
    throw wrapEdaError(error, '打开 PCB 文档失败：');
  }
  const project = eda && eda.dmt_Project;
  const projectUuid = clean(pcb && pcb.parentProjectUuid);
  if (project && typeof project.waitForReady === 'function' && projectUuid) {
    const readyTimeoutMs = options.readyTimeoutMs || timeoutMs;
    try {
      await withTimeout(
        project.waitForReady(projectUuid, readyTimeoutMs),
        readyTimeoutMs + 1000,
        'dmt_Project.waitForReady',
      );
    } catch (error) {
      warnings.push('等待 PCB 工程就绪失败：' + errorMessage(error));
    }
  }
}

/* ------------------------------------------------------------------------- */
/* Manufacture data                                                           */
/* ------------------------------------------------------------------------- */

function requireManufacture(eda, method, label) {
  const api = eda && eda.pcb_ManufactureData;
  if (!api || typeof api[method] !== 'function') {
    throw new ApiError(
      ERROR_CODES.EDA_CONTEXT,
      '当前 EDA 环境没有 PCB ' + label + '导出接口（pcb_ManufactureData.' + method + '）。',
    );
  }
  return api;
}

/**
 * Read the PCB BOM (only components with "Add into BOM" = yes).
 * Returns `{pcb:{uuid,name}, columns, rows, warnings, source:'pcb-bom-csv'}`.
 */
export async function readPcbBom(options = {}) {
  options = asOptions(options);
  const eda = options.eda || getEda();
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const warnings = [];
  const pcb = await resolvePcb(eda, options.pcbUuid, timeoutMs);
  if (clean(options.pcbUuid)) await openPcbIfNeeded(eda, pcb, options, warnings);

  const manufacture = requireManufacture(eda, 'getBomFile', 'BOM ');
  const exportBom = async (filter) => {
    const args = filter
      ? ['pcb-bom', 'csv', undefined, filter]
      : ['pcb-bom', 'csv', undefined];
    return withTimeout(
      manufacture.getBomFile(...args),
      timeoutMs,
      'pcb_ManufactureData.getBomFile',
    );
  };
  let file;
  try {
    file = await exportBom([{ property: 'Add into BOM', includeValue: 'yes' }]);
  } catch (error) {
    throw wrapEdaError(error, '导出 PCB BOM 失败：');
  }
  if (!file) {
    throw new ApiError(
      ERROR_CODES.EDA_CONTEXT,
      'PCB BOM 导出没有返回文件。请确认 PCB 已打开，且存在“加入 BOM”的元件。',
    );
  }

  let parsed = parsePcbBomCsv(await fileToText(file));
  if (!parsed.rows.length) {
    // 有的 EDA 版本不认 "Add into BOM" 这个过滤条件，只回一份带表头的空文件。
    // 项目 BOM 那条路径一直有「不带过滤再试一次」的兜底（见 eda.js 的
    // readProjectBomText）；这里补上同样的兜底，否则面板会安静地显示一份空对比。
    try {
      const retry = await exportBom(undefined);
      if (retry) {
        const retryParsed = parsePcbBomCsv(await fileToText(retry));
        if (retryParsed.rows.length) {
          warnings.push('带「加入 BOM」过滤的导出没有数据，已改用完整导出。');
          parsed = retryParsed;
        }
      }
    } catch (_) {
      /* 兜底失败时保留第一次的结果；首次调用的错误已经报过 */
    }
  }
  return {
    pcb: pcbRef(pcb),
    columns: parsed.columns,
    rows: parsed.rows,
    warnings: warnings.concat(parsed.warnings),
    source: 'pcb-bom-csv',
  };
}

/**
 * Read the PCB pick & place file in millimetres.
 * Returns `{pcb, columns, rows:[{designator,x,y,layer,rotation,raw}], warnings, source}`.
 */
export async function readPcbPickAndPlace(options = {}) {
  options = asOptions(options);
  const eda = options.eda || getEda();
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const warnings = [];
  const pcb = await resolvePcb(eda, options.pcbUuid, timeoutMs);
  if (clean(options.pcbUuid)) await openPcbIfNeeded(eda, pcb, options, warnings);

  const manufacture = requireManufacture(eda, 'getPickAndPlaceFile', '坐标文件');
  const unit = resolveMillimeterUnit(eda);
  let file;
  try {
    file = await withTimeout(
      manufacture.getPickAndPlaceFile('pcb-pnp', 'csv', unit),
      timeoutMs,
      'pcb_ManufactureData.getPickAndPlaceFile',
    );
  } catch (error) {
    throw wrapEdaError(error, '导出 PCB 坐标文件失败：');
  }
  if (!file) {
    throw new ApiError(ERROR_CODES.EDA_CONTEXT, 'PCB 坐标导出没有返回文件。请确认 PCB 已打开。');
  }

  const text = await fileToText(file);
  const parsed = parsePickAndPlaceCsv(text);
  return {
    pcb: pcbRef(pcb),
    columns: parsed.columns,
    rows: parsed.rows,
    warnings: warnings.concat(parsed.warnings),
    source: 'pcb-pnp-csv',
    unit: unit === undefined ? null : unit,
  };
}

/**
 * Resolve the millimetre unit token. `eda.sys_Unit.MILLIMETER` is preferred;
 * the in-scope `ESYS_Unit.MILLIMETER` is the documented fallback.
 */
export function resolveMillimeterUnit(eda) {
  if (eda && eda.sys_Unit && eda.sys_Unit.MILLIMETER !== undefined) return eda.sys_Unit.MILLIMETER;
  try {
    /* eslint-disable-next-line no-undef -- injected by the EDA host with-scope */
    if (typeof ESYS_Unit !== 'undefined' && ESYS_Unit && ESYS_Unit.MILLIMETER !== undefined) {
      return ESYS_Unit.MILLIMETER;
    }
  } catch (_) {
    /* not running inside the EDA host with-scope */
  }
  return undefined;
}

export function normalizePdfPages(pages) {
  const raw = (Array.isArray(pages) ? pages.join(',') : clean(pages || 'top-bottom')).toLowerCase();
  const top = /top/.test(raw);
  const bottom = /bottom/.test(raw);
  if (top && !bottom) return { top: true, bottom: false };
  if (bottom && !top) return { top: false, bottom: true };
  return { top: true, bottom: true };
}

async function fileToBytes(file) {
  if (file && typeof file.arrayBuffer === 'function') {
    return new Uint8Array(await file.arrayBuffer());
  }
  throw new ApiError(ERROR_CODES.EDA_CONTEXT, 'PCB PDF 文件无法读取二进制内容。');
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  if (typeof globalThis.btoa === 'function') return globalThis.btoa(binary);
  throw new ApiError(ERROR_CODES.EDA_CONTEXT, '当前环境不支持 base64 编码。');
}

/**
 * Export the PCB PDF. Per the task contract this returns `{error}` instead of
 * throwing when the @beta manufacture API fails; no page content is fabricated.
 * On success it returns the file metadata plus an inline base64 copy (capped).
 */
export async function readPcbPdf(options = {}, pages) {
  if (typeof options === 'string') {
    options = { pcbUuid: options, pages: pages === undefined ? 'top-bottom' : pages };
  } else {
    options = asOptions(options);
  }
  const eda = options.eda || getEda();
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const warnings = [];
  let pcb = null;

  try {
    pcb = await resolvePcb(eda, options.pcbUuid, timeoutMs);
    if (clean(options.pcbUuid)) await openPcbIfNeeded(eda, pcb, options, warnings);
  } catch (error) {
    return {
      pcb: null,
      error: { code: (error && error.code) || ERROR_CODES.EDA_CONTEXT, message: errorMessage(error) },
      warnings,
    };
  }

  const manufacture = eda && eda.pcb_ManufactureData;
  if (!manufacture || typeof manufacture.getPdfFile !== 'function') {
    return {
      pcb: pcbRef(pcb),
      error: {
        code: ERROR_CODES.EDA_CONTEXT,
        message: '当前 EDA 环境没有 PCB PDF 导出接口（pcb_ManufactureData.getPdfFile）。',
      },
      warnings,
    };
  }

  const pageSelection = normalizePdfPages(options.pages);
  const requestedPages = clean(options.pages) || 'top-bottom';
  const contentConfig =
    pageSelection.top && pageSelection.bottom ? undefined : { top: pageSelection.top, bottom: pageSelection.bottom };
  // Graph page config field names are not documented; try the subset first and
  // fall back to the default export (which may contain both sides).
  const attempts = contentConfig ? [['pcb-pdf', undefined, contentConfig], ['pcb-pdf']] : [['pcb-pdf']];

  let file = null;
  let lastError = null;
  for (const args of attempts) {
    try {
      const candidate = await withTimeout(
        manufacture.getPdfFile(...args),
        PDF_TIMEOUT_MS,
        'pcb_ManufactureData.getPdfFile',
      );
      if (candidate) {
        file = candidate;
        break;
      }
      lastError = new ApiError(ERROR_CODES.EDA_CONTEXT, 'PCB PDF 导出没有返回文件。');
    } catch (error) {
      lastError = wrapEdaError(error, '导出 PCB PDF 失败：');
    }
  }

  if (!file) {
    return {
      pcb: pcbRef(pcb),
      error: {
        code: (lastError && lastError.code) || ERROR_CODES.EDA_CONTEXT,
        message: (lastError && lastError.message) || '导出 PCB PDF 失败。',
      },
      warnings,
    };
  }
  if (contentConfig) {
    warnings.push('EDA 的 PDF 顶层/底层页配置字段未公开，页范围“' + requestedPages + '”可能未生效。');
  }

  let bytes;
  try {
    bytes = await fileToBytes(file);
  } catch (error) {
    return {
      pcb: pcbRef(pcb),
      error: { code: ERROR_CODES.EDA_CONTEXT, message: 'PCB PDF 文件无法读取内容：' + errorMessage(error) },
      warnings,
    };
  }

  const size = Number(file.size) || bytes.byteLength;
  const result = {
    pcb: pcbRef(pcb),
    name: clean(file.name) || 'pcb-pdf.pdf',
    size,
    type: clean(file.type) || 'application/pdf',
    pages: requestedPages,
    warnings,
  };
  if (options.includeBase64 !== false) {
    if (size <= MAX_INLINE_PDF_BYTES) {
      try {
        result.base64 = bytesToBase64(bytes);
      } catch (error) {
        result.error = { code: ERROR_CODES.EDA_CONTEXT, message: errorMessage(error) };
      }
    } else {
      warnings.push(
        'PDF 超过 ' + Math.round(MAX_INLINE_PDF_BYTES / (1024 * 1024)) + ' MB，已省略 base64，仅返回元数据。',
      );
    }
  }
  return result;
}
/* ------------------------------------------------------------------------- */
/* Whole-project archive (.epro / .epro2)                                     */
/* ------------------------------------------------------------------------- */

const ARCHIVE_TIMEOUT_MS = 120000;
/** Base64 inflates by 1/3; keep the bridge payload bounded. */
const MAX_INLINE_ARCHIVE_BYTES = 32 * 1024 * 1024;

function projectRef(info) {
  return { uuid: clean(info && info.uuid), name: clean(info && info.name) };
}

/**
 * Resolve the current project's metadata.
 *
 * The project APIs are not uniformly documented across EDA builds, so each
 * candidate is tried and every failure is recorded instead of guessed. A
 * project whose uuid does not match the requested one is never used.
 */
async function resolveProjectInfo(eda, projectUuid, timeoutMs) {
  const api = eda && eda.dmt_Project;
  const wanted = clean(projectUuid);
  const failures = [];
  if (!api) return { info: null, failures: ['当前 EDA 环境没有 dmt_Project 接口。'] };

  const attempts = [];
  if (wanted && typeof api.getProjectInfo === 'function') {
    attempts.push(['dmt_Project.getProjectInfo', () => api.getProjectInfo(wanted)]);
  }
  if (typeof api.getCurrentProjectInfo === 'function') {
    attempts.push(['dmt_Project.getCurrentProjectInfo', () => api.getCurrentProjectInfo()]);
  }
  if (typeof api.getAllProjectsInfo === 'function') {
    attempts.push(['dmt_Project.getAllProjectsInfo', () => api.getAllProjectsInfo()]);
  }
  if (!attempts.length) {
    return { info: null, failures: ['当前 EDA 环境没有可用的工程信息接口。'] };
  }

  for (const [label, fn] of attempts) {
    try {
      const value = await withTimeout(fn(), timeoutMs, label);
      const list = (Array.isArray(value) ? value : [value]).filter(
        (item) => item && typeof item === 'object',
      );
      const found = wanted
        ? list.find((item) => clean(item.uuid) === wanted)
        : list[0];
      if (found) return { info: found, failures };
    } catch (error) {
      failures.push(label + '：' + errorMessage(error));
    }
  }
  return { info: null, failures };
}

function archiveProviders(eda) {
  const list = [];
  if (eda && eda.sys_FileManager && typeof eda.sys_FileManager.getProjectFile === 'function') {
    list.push(['sys_FileManager.getProjectFile', eda.sys_FileManager]);
  }
  if (eda && eda.dmt_Project && typeof eda.dmt_Project.getProjectFile === 'function') {
    list.push(['dmt_Project.getProjectFile', eda.dmt_Project]);
  }
  return list;
}

/**
 * Export the whole project archive so it can be stored as a project asset.
 *
 * EDA exposes the archive through `getProjectFile(name, '', 'epro'|'epro2')`,
 * whose exact name argument varies between builds. Candidate names are tried in
 * order; the first non-empty file wins. Returns `{error}` (never throws) when
 * the host cannot produce one — no archive is fabricated.
 */
export async function readProjectArchive(options = {}) {
  options = asOptions(options);
  const eda = options.eda || getEda();
  const timeoutMs = options.timeoutMs || ARCHIVE_TIMEOUT_MS;
  const warnings = [];
  const failures = [];

  const providers = archiveProviders(eda);
  if (!providers.length) {
    return {
      project: null,
      error: {
        code: ERROR_CODES.EDA_CONTEXT,
        message:
          '当前 EDA 环境没有整工程导出接口（sys_FileManager.getProjectFile / dmt_Project.getProjectFile）。',
      },
      warnings,
    };
  }

  let project = null;
  const resolved = await resolveProjectInfo(eda, options.projectUuid, timeoutMs);
  failures.push(...resolved.failures);
  if (resolved.info) project = projectRef(resolved.info);
  const projectName = clean(project && project.name);
  const projectUuid = clean(project && project.uuid) || clean(options.projectUuid);

  const names = [];
  if (projectName) names.push(projectName);
  if (projectName) names.push(projectName + '.epro');
  if (projectUuid) names.push(projectUuid);
  if (!names.length) names.push('');

  const formats = ['epro2', 'epro'];
  let file = null;
  let format = '';
  for (const [label, api] of providers) {
    for (const formatName of formats) {
      for (const name of names) {
        let candidate = null;
        try {
          candidate = await withTimeout(
            api.getProjectFile(name, '', formatName),
            timeoutMs,
            label,
          );
        } catch (error) {
          failures.push(label + '(' + formatName + ')：' + errorMessage(error));
          continue;
        }
        if (candidate && (typeof candidate.arrayBuffer === 'function' || Number(candidate.size) > 0)) {
          file = candidate;
          format = formatName;
          break;
        }
        if (candidate) {
          failures.push(label + '(' + formatName + ') 返回空文件');
        }
      }
      if (file) break;
    }
    if (file) break;
  }

  if (!file) {
    return {
      project,
      error: {
        code: ERROR_CODES.EDA_CONTEXT,
        message:
          'EDA 没有返回整工程备份文件。请确认工程已保存，并在扩展管理器授予「工程管理 > 下载工程」权限。' +
          (failures.length ? '（' + failures.slice(0, 3).join('；') + '）' : ''),
      },
      warnings,
    };
  }

  let bytes;
  try {
    bytes = await fileToBytes(file);
  } catch (error) {
    return {
      project,
      error: { code: ERROR_CODES.EDA_CONTEXT, message: '工程备份文件无法读取内容：' + errorMessage(error) },
      warnings,
    };
  }
  if (!bytes.byteLength) {
    return {
      project,
      error: { code: ERROR_CODES.EDA_CONTEXT, message: 'EDA 返回的工程备份为空文件。' },
      warnings,
    };
  }

  const size = Number(file.size) || bytes.byteLength;
  const result = {
    project,
    name: clean(file.name) || (projectName || 'project') + '.' + format,
    size,
    type: clean(file.type) || 'application/octet-stream',
    format,
    warnings,
  };
  if (size <= MAX_INLINE_ARCHIVE_BYTES) {
    try {
      result.base64 = bytesToBase64(bytes);
    } catch (error) {
      result.error = { code: ERROR_CODES.EDA_CONTEXT, message: errorMessage(error) };
    }
  } else {
    warnings.push(
      '工程备份超过 ' + Math.round(MAX_INLINE_ARCHIVE_BYTES / (1024 * 1024)) +
        ' MB，未内联上传；请改用 EDA 的导出功能后手动上传。',
    );
    result.tooLarge = true;
  }
  return result;
}
