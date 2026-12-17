/**
 * EDA Pro API adapters. Only documented SDK methods are used:
 *   sch_PrimitiveComponent.getAll('part'[, allSchematicPages])
 *   sch_SelectControl.getAllSelectedPrimitives()
 *   dmt_Schematic.getAllSchematicPagesInfo()
 *   getState_Designator / Name / SupplierId / ManufacturerId /
 *   AddIntoBom / OtherProperty / Footprint / PrimitiveType
 */

import { ApiError, ERROR_CODES } from '../shared/jsonrpc.js';
import { firstCatalogCode, normalizeCatalogCode } from '../shared/codes.js';
import { parseBomCsv } from '../shared/bom.js';
import { hidePanelWindow, showPanelWindow } from './panel.js';

/**
 * Resolve the EDA extension API object.
 *
 * JLCEDA Pro runs the extension entry as
 *   new Function('sandbox', 'with (sandbox) { <bundle> }')
 * and passes the API object as the bare `eda` binding of that with-scope. The
 * host explicitly shadows window/document/self to undefined inside the scope
 * and does NOT define window.eda / globalThis.eda for the entry script. It only
 * assigns `eda` to the panel iframe's contentWindow, which is why the iframe
 * side may use window.eda.
 *
 * Therefore the injected binding must be preferred; globalThis.eda stays only
 * as a fallback for unit tests and standalone/browser harnesses.
 */
export function resolveEda() {
  try {
    /* eslint-disable-next-line no-undef -- injected by the EDA host with-scope */
    if (typeof eda !== 'undefined' && eda) return eda;
  } catch (_) {
    /* not executed inside the host with-scope */
  }
  try {
    if (typeof globalThis !== 'undefined' && globalThis.eda) return globalThis.eda;
  } catch (_) {
    /* ignore */
  }
  return null;
}

export function getEda() {
  const eda = resolveEda();
  if (!eda) {
    throw new ApiError(ERROR_CODES.EDA_CONTEXT, '未检测到 EDA 扩展 API，请在嘉立创 EDA 专业版中运行本插件。');
  }
  return eda;
}

export function safeCall(fn, fallback) {
  try {
    const value = fn();
    return value === undefined ? fallback : value;
  } catch (_) {
    return fallback;
  }
}

export function toast(message, type = 'info', seconds = 3, edaOverride = null) {
  const map = { error: 'error', warning: 'warn', info: 'info', success: 'success', question: 'question' };
  const t = map[type] || 'info';
  const eda = edaOverride || resolveEda();
  if (!eda) return;
  try {
    if (eda.sys_Message && typeof eda.sys_Message.showToastMessage === 'function') {
      eda.sys_Message.showToastMessage(String(message), t, seconds);
      return;
    }
    if (eda.sys_ToastMessage && typeof eda.sys_ToastMessage.showMessage === 'function') {
      eda.sys_ToastMessage.showMessage(String(message), t, seconds);
    }
  } catch (_) {
    /* a toast failure must not break a command */
  }
}

function lookupPropCaseInsensitive(map, key) {
  if (!map || typeof map !== 'object') return '';
  if (map[key] !== undefined && map[key] !== null && String(map[key]).trim()) {
    return String(map[key]);
  }
  const lower = key.toLowerCase();
  for (const candidate of Object.keys(map)) {
    if (candidate.toLowerCase() === lower && String(map[candidate] ?? '').trim()) {
      return String(map[candidate]);
    }
  }
  return '';
}

export function resolveTemplateName(rawName, otherProps, manufacturerId, extraProps = {}) {
  const raw = String(rawName || '');
  const trimmed = raw.trim();
  const singleMatch = /^=\{([^}]+)\}$/.exec(trimmed);
  if (singleMatch) {
    const key = singleMatch[1].trim();
    const hit = lookupPropCaseInsensitive(otherProps, key) || lookupPropCaseInsensitive(extraProps, key);
    if (hit) return hit;
    return String(manufacturerId || raw);
  }
  if (!/=\{[^}]+\}/.test(raw)) return raw;
  let replacedAny = false;
  const expanded = raw.replace(/=\{([^}]+)\}/g, (_, keyText) => {
    const key = String(keyText || '').trim();
    const hit = lookupPropCaseInsensitive(otherProps, key) || lookupPropCaseInsensitive(extraProps, key);
    if (hit) {
      replacedAny = true;
      return hit;
    }
    return '';
  }).replace(/\s{2,}/g, ' ').trim();
  if (replacedAny && expanded) return expanded;
  return String(manufacturerId || raw);
}

const CODE_PROPERTY_KEYS = [
  'Supplier Part',
  'SupplierPart',
  'LCSC Part',
  'LCSC Part #',
  'LCSC',
  'LCSC Part Number',
  '立创编号',
  '立创编号(C)',
  '供应商编号',
  'SupplierId',
];

function isBlockSymbolType(typeText) {
  return /^(block_symbol|cbb_symbol|cbbsymbol)$/i.test(String(typeText || '').trim());
}

function isNormalComponentType(typeText) {
  const norm = String(typeText || '').trim().toLowerCase();
  return !norm || norm === 'component' || norm === 'part';
}

export function readPrimitive(primitive, context = {}) {
  if (!primitive || typeof primitive !== 'object') return null;
  const primitiveType = safeCall(() => primitive.getState_PrimitiveType(), undefined);
  const componentType = safeCall(() => primitive.getState_ComponentType(), undefined);
  if (isBlockSymbolType(primitiveType) || isBlockSymbolType(componentType)) return null;
  if (!isNormalComponentType(primitiveType)) return null;

  const properties = safeCall(() => primitive.getState_OtherProperty(), {}) || {};
  const manufacturerId = safeCall(() => primitive.getState_ManufacturerId(), '') || '';
  const supplierPartNumber = safeCall(() => primitive.getState_SupplierId(), '') || '';
  const supplierName = safeCall(() => primitive.getState_Supplier(), '') || '';
  const manufacturer = safeCall(() => primitive.getState_Manufacturer(), '') || '';
  const subPartName = safeCall(() => primitive.getState_SubPartName(), '') || '';
  const candidates = [supplierPartNumber];
  for (const key of CODE_PROPERTY_KEYS) candidates.push(properties[key]);
  const code = firstCatalogCode(candidates);
  const rawName = safeCall(() => primitive.getState_Name(), '') || '';
  const extraProps = {
    'Manufacturer Part': manufacturerId,
    MPN: manufacturerId,
    'Supplier Part': supplierPartNumber,
    Manufacturer: manufacturer,
    Supplier: supplierName,
  };
  const name = resolveTemplateName(rawName, properties, manufacturerId, extraProps);
  const value = resolveTemplateName('={Value}', properties, '', extraProps);
  const addIntoBom = safeCall(() => primitive.getState_AddIntoBom(), undefined);
  const footprint = safeCall(() => primitive.getState_Footprint(), undefined);

  return {
    primitiveId: safeCall(() => primitive.getState_PrimitiveId(), '') || '',
    designator: safeCall(() => primitive.getState_Designator(), '') || '',
    subPartName: String(subPartName || ''),
    code: code || '',
    itemKey: code ? 'lcsc:' + code : '',
    supplierPartNumber: String(supplierPartNumber || ''),
    supplierName: String(supplierName || ''),
    manufacturerId: String(manufacturerId || ''),
    mpn: String(manufacturerId || properties['Manufacturer Part'] || properties.MPN || ''),
    name: String(name || ''),
    value: value === '={Value}' ? '' : value,
    footprint: String((footprint && typeof footprint === 'object' ? footprint.name : footprint)
      || properties.Footprint || properties.Package || ''),
    addIntoBom: typeof addIntoBom === 'boolean' ? addIntoBom : null,
    page: context.page || '',
    pageUuid: context.pageUuid || '',
    rawProperties: properties,
  };
}

function isComponentPrimitive(primitive) {
  if (!primitive || typeof primitive !== 'object') return false;
  const type = safeCall(() => primitive.getState_PrimitiveType(), 'Component');
  const compType = safeCall(() => primitive.getState_ComponentType(), undefined);
  if (isBlockSymbolType(type) || isBlockSymbolType(compType)) return false;
  return isNormalComponentType(type);
}

function uniqueStrings(list) {
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const text = String(item || '').trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out;
}

/**
 * Collect all 4 dirty-design issues in one pass:
 * - blockSymbol: unflattened reuse block symbols (`block_symbol` / `CBB_SYMBOL`)
 * - unannotated: empty or `?`-containing designators
 * - duplicate: duplicate designator (+ same sub-part) across primitives
 * - unitMismatch: multi-unit sub-parts sharing a base designator with mismatched identity
 */
export function collectDirtyIssues(records) {
  const blockSymbol = [];
  const unannotated = [];
  const duplicate = [];
  const unitMismatch = [];

  const byExactKey = new Map();
  const byDotOrSubPartBase = new Map();
  const byLetterSuffixBase = new Map();

  for (const record of records || []) {
    if (!record) continue;
    if (record.isBlockSymbol) {
      blockSymbol.push({
        designator: record.designator || record.name || record.primitiveId || '复用块',
        name: record.name || '',
        page: record.page || '',
        primitiveId: record.primitiveId || '',
      });
      continue;
    }
    const comp = record.component;
    if (!comp || comp.addIntoBom === false) continue;

    const des = String(comp.designator || '').trim();
    const subPart = String(comp.subPartName || '').trim();
    if (!des || /\?/.test(des)) {
      unannotated.push({
        designator: des || '(空位号)',
        name: comp.name || '',
        code: comp.code || '',
        page: comp.page || '',
        primitiveId: comp.primitiveId || '',
      });
      continue;
    }

    const exactKey = des + '\u0000' + subPart;
    if (!byExactKey.has(exactKey)) byExactKey.set(exactKey, []);
    byExactKey.get(exactKey).push(comp);

    const dotMatch = /^([A-Za-z]+\d+)\.([A-Za-z0-9]+)$/.exec(des);
    if (dotMatch) {
      const base = dotMatch[1];
      if (!byDotOrSubPartBase.has(base)) byDotOrSubPartBase.set(base, []);
      byDotOrSubPartBase.get(base).push(comp);
    } else if (subPart) {
      if (!byDotOrSubPartBase.has(des)) byDotOrSubPartBase.set(des, []);
      byDotOrSubPartBase.get(des).push(comp);
    } else {
      const letterMatch = /^([A-Za-z]+\d+)([A-Z])$/.exec(des);
      if (letterMatch) {
        const base = letterMatch[1];
        if (!byLetterSuffixBase.has(base)) byLetterSuffixBase.set(base, []);
        byLetterSuffixBase.get(base).push(comp);
      }
    }
  }

  for (const entries of byExactKey.values()) {
    if (entries.length <= 1) continue;
    const first = entries[0];
    duplicate.push({
      designator: first.designator + (first.subPartName ? ' (' + first.subPartName + ')' : ''),
      count: entries.length,
      pages: uniqueStrings(entries.map((item) => item.page)),
      names: uniqueStrings(entries.map((item) => item.name)),
    });
  }

  const checkUnitGroup = (base, entries) => {
    if (entries.length <= 1) return;
    const reasons = [];
    const codes = new Set(entries.map((item) => String(item.code || '').trim()));
    const names = new Set(entries.map((item) => String(item.name || '').trim()));
    const footprints = new Set(entries.map((item) => String(item.footprint || '').trim()));
    const bomFlags = new Set(entries.map((item) => item.addIntoBom));
    if (codes.size > 1) reasons.push('C 编号不一致');
    if (names.size > 1) reasons.push('名称不一致');
    if (footprints.size > 1) reasons.push('封装不一致');
    if (bomFlags.size > 1) reasons.push('BOM 标志不一致');
    if (reasons.length) {
      unitMismatch.push({
        designator: base,
        reason: reasons.join('、'),
        units: entries.map((item) => item.designator + (item.subPartName ? '.' + item.subPartName : '')),
        pages: uniqueStrings(entries.map((item) => item.page)),
      });
    }
  };

  for (const [base, entries] of byDotOrSubPartBase.entries()) {
    checkUnitGroup(base, entries);
  }
  for (const [base, entries] of byLetterSuffixBase.entries()) {
    const distinctUnits = new Set(entries.map((item) => item.designator));
    if (distinctUnits.size > 1 && !byDotOrSubPartBase.has(base)) {
      checkUnitGroup(base, entries);
    }
  }

  return { blockSymbol, unannotated, duplicate, unitMismatch };
}

async function readPageInfo(eda) {
  try {
    if (!eda.dmt_Schematic || typeof eda.dmt_Schematic.getAllSchematicPagesInfo !== 'function') {
      return { total: null, names: [] };
    }
    const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
    const list = Array.isArray(pages) ? pages : [];
    return {
      total: list.length,
      names: list.map((page) => String((page && page.name) || '')).filter(Boolean).slice(0, 100),
    };
  } catch (_) {
    return { total: null, names: [] };
  }
}

async function safeAsync(fn, fallback = null) {
  try {
    return await fn();
  } catch (_) {
    return fallback;
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function inspectPrimitiveRecord(primitive, context = {}) {
  if (!primitive || typeof primitive !== 'object') return null;
  const primitiveType = safeCall(() => primitive.getState_PrimitiveType(), undefined);
  const componentType = safeCall(() => primitive.getState_ComponentType(), undefined);
  if (isBlockSymbolType(primitiveType) || isBlockSymbolType(componentType)) {
    return {
      isBlockSymbol: true,
      primitiveId: safeCall(() => primitive.getState_PrimitiveId(), '') || '',
      designator: safeCall(() => primitive.getState_Designator(), '') || '',
      name: safeCall(() => primitive.getState_Name(), '') || '',
      page: context.page || '',
    };
  }
  const component = readPrimitive(primitive, context);
  if (!component) return null;
  return { isBlockSymbol: false, component };
}

export async function scanSchematic(options = {}) {
  const eda = options.eda || getEda();
  const scope = options.scope || 'page';
  const settleMs = options.settleMs !== undefined ? Math.max(0, Number(options.settleMs)) : 300;
  const pollMs = options.pollMs !== undefined ? Math.max(5, Number(options.pollMs)) : 30;
  const switchTimeoutMs = options.switchTimeoutMs !== undefined ? Math.max(100, Number(options.switchTimeoutMs)) : 3000;

  const warnings = [];
  const records = [];
  let rawPrimitivesCount = 0;
  let pageInfo = { total: null, names: [] };

  if (scope === 'selected') {
    const selection = eda.sch_SelectControl;
    if (!selection || typeof selection.getAllSelectedPrimitives !== 'function') {
      throw new ApiError(ERROR_CODES.EDA_CONTEXT, '当前 EDA 环境不支持读取选中图元，请在原理图编辑器中操作。');
    }
    const selected = await selection.getAllSelectedPrimitives();
    const filtered = (Array.isArray(selected) ? selected : []).filter((item) => {
      const t = safeCall(() => item.getState_PrimitiveType(), 'Component');
      const ct = safeCall(() => item.getState_ComponentType(), undefined);
      return isComponentPrimitive(item) || isBlockSymbolType(t) || isBlockSymbolType(ct);
    });
    for (const item of filtered) {
      const rec = inspectPrimitiveRecord(item, { page: '' });
      if (rec) {
        records.push(rec);
        if (!rec.isBlockSymbol) rawPrimitivesCount += 1;
      }
    }
    if (records.length === 0) warnings.push('没有选中器件。请先在原理图中选择器件，或改用当前图页。');
  } else {
    const api = eda.sch_PrimitiveComponent;
    if (!api || typeof api.getAll !== 'function') {
      throw new ApiError(ERROR_CODES.EDA_CONTEXT, '当前 EDA 环境没有原理图器件接口，请在原理图编辑器中操作。');
    }

    const hasSchInfo = Boolean(eda.dmt_Schematic && typeof eda.dmt_Schematic.getCurrentSchematicInfo === 'function');
    const schInfo = scope !== 'page' && hasSchInfo
      ? await safeAsync(() => eda.dmt_Schematic.getCurrentSchematicInfo())
      : null;
    const pages = schInfo && Array.isArray(schInfo.page) ? schInfo.page.filter((p) => p && p.uuid) : [];
    const canTraversePages = Boolean(
      scope !== 'page' &&
        pages.length > 1 &&
        eda.dmt_EditorControl &&
        typeof eda.dmt_EditorControl.openDocument === 'function' &&
        eda.dmt_SelectControl &&
        typeof eda.dmt_SelectControl.getCurrentDocumentInfo === 'function',
    );

    if (canTraversePages) {
      const originalDoc = await safeAsync(() => eda.dmt_SelectControl.getCurrentDocumentInfo());
      const originalPageUuid = (originalDoc && originalDoc.uuid) || '';
      const originalSchematicUuid = schInfo.uuid || '';
      const pageUuids = new Set(pages.map((p) => p.uuid));
      let lastOpenedPageUuid = originalPageUuid;

      try {
        for (const page of pages) {
          let cur = await safeAsync(() => eda.dmt_SelectControl.getCurrentDocumentInfo());
          if (!cur || cur.uuid !== page.uuid) {
            await eda.dmt_EditorControl.openDocument(page.uuid);
            const deadline = Date.now() + switchTimeoutMs;
            while (Date.now() < deadline) {
              cur = await safeAsync(() => eda.dmt_SelectControl.getCurrentDocumentInfo());
              if (cur && cur.uuid === page.uuid) break;
              await delay(pollMs);
            }
            if (settleMs > 0) await delay(settleMs);
          }
          lastOpenedPageUuid = page.uuid;
          const pagePrimitives = await api.getAll(undefined, false);
          const list = Array.isArray(pagePrimitives) ? pagePrimitives : [];
          rawPrimitivesCount += list.length;
          for (const primitive of list) {
            const rec = inspectPrimitiveRecord(primitive, {
              page: page.name || page.uuid || '',
              pageUuid: page.uuid,
            });
            if (rec) records.push(rec);
          }
        }
      } finally {
        const afterDoc = await safeAsync(() => eda.dmt_SelectControl.getCurrentDocumentInfo());
        const afterSch = await safeAsync(() => eda.dmt_Schematic.getCurrentSchematicInfo());
        const stayedInSameSchematic = Boolean(
          (afterSch && originalSchematicUuid && afterSch.uuid === originalSchematicUuid) ||
            (afterDoc && (
              afterDoc.uuid === lastOpenedPageUuid ||
              pageUuids.has(afterDoc.uuid) ||
              (originalSchematicUuid && afterDoc.parentSchematicUuid === originalSchematicUuid)
            )),
        );
        if (originalPageUuid && stayedInSameSchematic && (!afterDoc || afterDoc.uuid !== originalPageUuid)) {
          await safeAsync(() => eda.dmt_EditorControl.openDocument(originalPageUuid));
        }
      }

      pageInfo = {
        total: pages.length,
        names: pages.map((page) => String((page && page.name) || '')).filter(Boolean).slice(0, 100),
        traversed: true,
      };
    } else {
      const allSchematicPages = scope === 'loaded' || scope === 'all';
      const componentTypeArg = hasSchInfo ? undefined : 'part';
      const result = await api.getAll(componentTypeArg, allSchematicPages);
      const list = Array.isArray(result) ? result : [];
      rawPrimitivesCount = list.length;
      for (const primitive of list) {
        const rec = inspectPrimitiveRecord(primitive, { page: '' });
        if (rec) records.push(rec);
      }
      pageInfo = allSchematicPages ? await readPageInfo(eda) : { total: null, names: [] };
      if (allSchematicPages && pageInfo.total !== null && pageInfo.total > 1) {
        warnings.push(
          'EDA 只返回已加载图页中的器件（未打开图页不会被读取）。当前工程共 ' +
            pageInfo.total +
            ' 页；如需完整 BOM，请先在 EDA 中打开全部图页，或用「选中器件」核对局部。',
        );
      }
    }
  }

  const components = records.filter((rec) => !rec.isBlockSymbol && rec.component).map((rec) => rec.component);
  const dirtyIssues = collectDirtyIssues(records);
  const dirtyIssueCount =
    dirtyIssues.blockSymbol.length +
    dirtyIssues.unannotated.length +
    dirtyIssues.duplicate.length +
    dirtyIssues.unitMismatch.length;

  if (components.length === 0 && dirtyIssues.blockSymbol.length === 0) {
    warnings.push('没有读取到任何器件图元。');
  }

  const missingCode = components.filter((component) => !component.code).length;
  if (missingCode > 0) {
    warnings.push(missingCode + ' 个器件没有有效的立创 C 编号，已单独列出，不会并入库存款。');
  }

  return {
    scope,
    components,
    dirtyIssues,
    warnings,
    pageInfo,
    scannedAt: new Date().toISOString(),
    totals: {
      primitives: rawPrimitivesCount,
      components: components.length,
      missingCode,
      dirtyIssueCount,
    },
  };
}

/** Bounded export: a hanging @beta manufacture-data call must never block the panel. */
const BOM_EXPORT_TIMEOUT_MS = 7000;

export function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new ApiError(ERROR_CODES.EDA_CONTEXT, label + ' 超过 ' + Math.round(ms / 1000) + ' 秒没有返回'));
    }, ms);
    Promise.resolve(promise).then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function bomProviders(eda) {
  const list = [];
  const schematic = eda && eda.sch_ManufactureData;
  const pcb = eda && eda.pcb_ManufactureData;
  const inSchematic = Boolean(eda && eda.sch_PrimitiveComponent);
  const push = (name, api) => {
    if (api && typeof api.getBomFile === 'function') list.push([name, api]);
  };
  // The current editor decides which BOM source answers first; the other one is
  // still tried because EDA documents both and only one may exist per project.
  if (inSchematic) {
    push('sch_ManufactureData', schematic);
    push('pcb_ManufactureData', pcb);
  } else {
    push('pcb_ManufactureData', pcb);
    push('sch_ManufactureData', schematic);
  }
  return list;
}

export async function fileToText(file) {
  if (!file) return '';
  if (typeof file.text === 'function') return String(await file.text());
  if (typeof file.arrayBuffer === 'function') {
    return String(new globalThis.TextDecoder('utf-8').decode(await file.arrayBuffer()));
  }
  throw new ApiError(ERROR_CODES.EDA_CONTEXT, 'BOM 文件无法读取文本内容。');
}

/**
 * Export the whole-project BOM and return its CSV text.
 *
 * Uses `sch_ManufactureData.getBomFile` (schematic editor) or
 * `pcb_ManufactureData.getBomFile` (PCB editor); both are documented @beta
 * APIs, so every attempt is time-boxed and failures are reported instead of
 * silently hanging the bridge.
 */
async function readProjectBomText(eda, timeoutMs = BOM_EXPORT_TIMEOUT_MS) {
  const providers = bomProviders(eda);
  if (!providers.length) {
    throw new ApiError(
      ERROR_CODES.EDA_CONTEXT,
      '当前 EDA 环境没有 BOM 导出接口（sch_/pcb_ManufactureData.getBomFile）。',
    );
  }
  const failures = [];
  const attemptArgs = [
    ['lab_inventory_bom', 'csv', undefined, [{ property: 'Add into BOM', includeValue: 'yes' }]],
    ['lab_inventory_bom', 'csv'],
  ];
  for (const [name, api] of providers) {
    for (const args of attemptArgs) {
      try {
        const file = await withTimeout(api.getBomFile(...args), timeoutMs, name + '.getBomFile');
        const text = await fileToText(file);
        if (text) return { text, provider: name };
        failures.push(name + ' 返回空文件');
        break;
      } catch (error) {
        failures.push(name + '：' + String((error && error.message) || error));
        // Do not pay the timeout twice for the same provider.
        break;
      }
    }
  }
  const error = new ApiError(ERROR_CODES.EDA_CONTEXT, '导出工程 BOM 失败：' + failures.join('；'));
  error.failures = failures;
  throw error;
}

/**
 * Read the project BOM (preferred) and fall back to the schematic scan when the
 * manufacture-data API is unavailable or refuses to answer.
 */
export async function scanProjectBom(options = {}) {
  const eda = options.eda || getEda();
  const warnings = [];
  let bomError = null;
  try {
    const exported = await readProjectBomText(eda, options.timeoutMs);
    const parsed = parseBomCsv(exported.text);
    if (parsed.lines.length) {
      return {
        scope: 'project',
        source: 'bom',
        provider: exported.provider,
        lines: parsed.lines,
        components: [],
        unmapped: parsed.unmapped,
        warnings: parsed.warnings,
        pageInfo: { total: null, names: [] },
        scannedAt: new Date().toISOString(),
        totals: {
          lines: parsed.lines.length,
          quantity: parsed.lines.reduce((sum, line) => sum + line.quantity, 0),
          missingCode: parsed.unmapped.length,
        },
      };
    }
    warnings.push((parsed.warnings[0] || '工程 BOM 没有解析出任何器件') + '，已改用原理图读取。');
  } catch (error) {
    bomError = error;
    warnings.push('读取工程 BOM 失败（' + String((error && error.message) || error) + '），已改用原理图读取。');
  }

  const fallback = await scanSchematic({ eda, scope: 'loaded' });
  return Object.assign({}, fallback, {
    scope: 'project',
    source: 'schematic',
    provider: 'schematic',
    lines: null,
    unmapped: [],
    bomError: bomError ? { code: bomError.code || 'EDA_BOM', message: bomError.message } : null,
    warnings: warnings.concat(fallback.warnings || []),
  });
}

/* ------------------------------------------------------------------------- */
/* One-click schematic device resolution & mouse placement                   */
/* ------------------------------------------------------------------------- */

const RESOLVED_CACHE_KEY = '__LAB_EDA_RESOLVED_DEVICES__';

export function resolvedDeviceStore(customStore) {
  if (customStore) return customStore;
  if (!globalThis[RESOLVED_CACHE_KEY]) {
    globalThis[RESOLVED_CACHE_KEY] = new Map();
  }
  return globalThis[RESOLVED_CACHE_KEY];
}

export function clearResolvedDeviceCache() {
  if (globalThis[RESOLVED_CACHE_KEY]) {
    globalThis[RESOLVED_CACHE_KEY].clear();
  }
}

function deviceCacheKey(libraryUuid, uuid) {
  return String(libraryUuid || '') + ':' + String(uuid || '');
}

function toCandidateSummary(searchItem, fullItem) {
  const s = searchItem && typeof searchItem === 'object' ? searchItem : {};
  const f = fullItem && typeof fullItem === 'object' ? fullItem : {};
  const prop = (f.property && typeof f.property === 'object' ? f.property : {}) || {};
  const other = (s.otherProperty && typeof s.otherProperty === 'object' ? s.otherProperty : {}) || {};
  const assoc = (f.association && typeof f.association === 'object' ? f.association : null);

  const uuid = String(f.uuid || s.uuid || '').trim();
  const libraryUuid = String(f.libraryUuid || s.libraryUuid || '').trim();
  const symbol = String(
    (s.symbol && s.symbol.name) ||
      s.symbolName ||
      (assoc && assoc.symbol && (assoc.symbol.name || assoc.symbol.uuid)) ||
      assoc?.symbolUuid ||
      '',
  ).trim();
  const footprint = String(
    (s.footprint && s.footprint.name) ||
      s.footprintName ||
      (assoc && assoc.footprint && (assoc.footprint.name || assoc.footprint.uuid)) ||
      assoc?.footprintUuid ||
      '',
  ).trim();
  const hasSymbol = Boolean(
    (assoc && (assoc.symbol || assoc.symbolUuid)) ||
      s.symbol ||
      s.symbolUuid ||
      s.symbolName,
  );
  const canPlace = Boolean(uuid && libraryUuid && hasSymbol);

  return {
    uuid,
    libraryUuid,
    name: String(f.name || prop.name || s.name || '').trim(),
    symbol,
    footprint,
    manufacturer: String(prop.manufacturer || other.Manufacturer || '').trim(),
    mpn: String(prop.manufacturerId || other['Manufacturer Part'] || other.MPN || '').trim(),
    lcscPartNumber: String(prop.supplierId || other['Supplier Part'] || other['LCSC Part'] || '').trim(),
    canPlace,
  };
}

/**
 * Resolve EDA library device candidates by LCSC C-code (preferred) or MPN,
 * fetch full device items via `eda.lib_Device.get`, and cache them in
 * `resolvedItems` so placement does not re-fetch.
 */
export async function resolveDevice(params = {}, options = {}) {
  const eda = options.eda || getEda();
  const store = resolvedDeviceStore(options.cache);
  const lib = eda.lib_Device;
  if (!lib) {
    throw new ApiError(ERROR_CODES.EDA_CONTEXT, '当前 EDA 环境不支持器件库查询接口（lib_Device）。');
  }

  const code = normalizeCatalogCode(params.lcscCode || params.code || '');
  const mpn = String(params.mpn || '').trim();
  if (!code && !mpn) {
    throw new ApiError(ERROR_CODES.VALIDATION_ERROR, '缺少立创 C 编号或器件型号（MPN），无法匹配器件库。');
  }

  let searchItems = [];
  if (code && typeof lib.getByLcscIds === 'function') {
    const found = await lib.getByLcscIds([code], undefined, true);
    searchItems = Array.isArray(found) ? found : found ? [found] : [];
  }
  if (!searchItems.length && code && typeof lib.searchByProperties === 'function') {
    const found = await lib.searchByProperties({ supplierId: code }, undefined, undefined, undefined, 20, 1);
    searchItems = Array.isArray(found) ? found : [];
  }
  if (!searchItems.length && mpn && typeof lib.searchByProperties === 'function') {
    const found = await lib.searchByProperties({ partNumber: mpn }, undefined, undefined, undefined, 20, 1);
    searchItems = Array.isArray(found) ? found : [];
  }

  const seen = new Set();
  const candidates = [];
  for (const item of searchItems) {
    if (!item || !item.uuid || !item.libraryUuid) continue;
    const key = deviceCacheKey(item.libraryUuid, item.uuid);
    if (seen.has(key)) continue;
    seen.add(key);

    let full = null;
    if (typeof lib.get === 'function') {
      full = await safeAsync(() => lib.get(item.uuid, item.libraryUuid), null);
    }
    const merged = full
      ? Object.assign({}, full, {
          uuid: full.uuid || item.uuid,
          libraryUuid: full.libraryUuid || item.libraryUuid,
        })
      : item;
    store.set(key, merged);
    candidates.push(toCandidateSummary(item, full));
  }

  return {
    code,
    mpn,
    candidates,
  };
}

async function currentSchematicDoc(eda) {
  if (eda.dmt_SelectControl && typeof eda.dmt_SelectControl.getCurrentDocumentInfo === 'function') {
    const doc = await safeAsync(() => eda.dmt_SelectControl.getCurrentDocumentInfo(), null);
    if (doc && (doc.documentType === 1 || doc.documentType === 'SCHEMATIC_PAGE')) {
      return doc;
    }
    return null;
  }
  if (eda.dmt_Schematic && typeof eda.dmt_Schematic.getCurrentSchematicPageInfo === 'function') {
    const page = await safeAsync(() => eda.dmt_Schematic.getCurrentSchematicPageInfo(), null);
    if (page && page.uuid) return { uuid: page.uuid, tabId: page.tabId || '', documentType: 1 };
  }
  return null;
}

/**
 * Arm the EDA mouse cursor with a resolved device (`placeComponentWithMouse`).
 * Verifies the active document is a schematic page (`NO_SCHEMATIC` otherwise),
 * folds/hides the panel unless already folded by the UI, focuses the canvas,
 * and shows a confirmation toast. Unfolds/shows the panel on error.
 */
export async function placeDevice(params = {}, options = {}) {
  const eda = options.eda || getEda();
  const store = resolvedDeviceStore(options.cache);
  const uuid = String(params.uuid || '').trim();
  const libraryUuid = String(params.libraryUuid || '').trim();
  if (!uuid || !libraryUuid) {
    throw new ApiError(ERROR_CODES.VALIDATION_ERROR, '缺少器件 uuid 或 libraryUuid，无法放置。');
  }

  const compApi = eda.sch_PrimitiveComponent;
  if (!compApi || typeof compApi.placeComponentWithMouse !== 'function') {
    throw new ApiError(ERROR_CODES.EDA_CONTEXT, '当前 EDA 环境不支持鼠标放件接口（placeComponentWithMouse）。');
  }

  const doc = await currentSchematicDoc(eda);
  if (!doc) {
    throw new ApiError(ERROR_CODES.NO_SCHEMATIC, '当前不是原理图图页，请先打开原理图后再点击「放到原理图」。');
  }

  const key = deviceCacheKey(libraryUuid, uuid);
  let item = store.get(key);
  if (!item && eda.lib_Device && typeof eda.lib_Device.get === 'function') {
    const fetched = await safeAsync(() => eda.lib_Device.get(uuid, libraryUuid), null);
    if (fetched) {
      item = Object.assign({}, fetched, {
        uuid: fetched.uuid || uuid,
        libraryUuid: fetched.libraryUuid || libraryUuid,
      });
      store.set(key, item);
    }
  }
  if (!item) {
    item = { uuid, libraryUuid };
  }

  let didHide = false;
  if (!params.alreadyFolded) {
    didHide = Boolean(await hidePanelWindow(eda));
  }

  try {
    if (doc.tabId && eda.dmt_EditorControl && typeof eda.dmt_EditorControl.activateDocument === 'function') {
      await safeAsync(() => eda.dmt_EditorControl.activateDocument(doc.tabId));
    }
    const placed = await compApi.placeComponentWithMouse(item, params.subPartName);
    if (placed === false) {
      throw new ApiError(ERROR_CODES.EDA_CONTEXT, 'EDA 拒绝启动器件放置（placeComponentWithMouse 返回 false）。');
    }
    const label = String(item.name || params.name || uuid);
    toast('已绑定鼠标放件：' + label + '，请在原理图画布点击放置（按 Esc 取消）', 'info', 4, eda);
    return {
      ok: true,
      uuid,
      libraryUuid,
      tabId: doc.tabId || '',
    };
  } catch (error) {
    if (didHide) {
      await showPanelWindow(eda);
    }
    throw error;
  }
}
