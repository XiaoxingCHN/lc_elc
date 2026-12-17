/**
 * Read-only BOM grouping and stock comparison.
 *
 * Identity is always the C code (lcsc:C123). A component without a valid C
 * code is reported as unmapped and is never merged into another line.
 * Unknown stock is `null`, never 0.
 */

import { normalizeCatalogCode } from './codes.js';

export const BOM_STATUS = Object.freeze({
  OK: 'ok',
  SHORT: 'short',
  UNKNOWN: 'unknown',
  NOT_IN_CATALOG: 'not_in_catalog',
  NO_CODE: 'no_code',
});

function clean(value) {
  return value === null || value === undefined ? '' : String(value).trim();
}

/**
 * Pieces represented by one component record.
 *
 * Schematic primitives are one piece each, so the default is 1. PCB BOM rows
 * carry an aggregated quantity (e.g. R1–R5 as quantity 5) that must be kept.
 */
function componentQuantity(component) {
  const quantity = Number(component && component.quantity);
  return Number.isFinite(quantity) && quantity > 0 ? quantity : 1;
}

export function groupBom(components, options = {}) {
  const bomOnly = options.bomOnly !== false;
  const lines = new Map();
  const unmapped = [];
  const excluded = [];
  let bomComponents = 0;

  for (const component of components || []) {
    if (!component || typeof component !== 'object') continue;
    const inBom = component.addIntoBom !== false;
    if (bomOnly && !inBom) {
      excluded.push(component);
      continue;
    }
    const code = normalizeCatalogCode(component.code);
    if (!code) {
      unmapped.push(component);
      continue;
    }
    bomComponents += 1;
    const key = 'lcsc:' + code;
    if (!lines.has(key)) {
      lines.set(key, {
        itemKey: key,
        code,
        name: clean(component.name),
        searchValue: clean(component.value),
        mpn: clean(component.mpn),
        // 封装必须带出来：资料库里没有这个 C 编号时，服务端要靠
        // 「值 + 封装」去实验室库存找等效候选。
        footprint: normalizePackage(component.footprint),
        manufacturerId: clean(component.manufacturerId),
        quantity: 0,
        designators: [],
        pages: [],
      });
    }
    const line = lines.get(key);
    line.quantity += componentQuantity(component);
    if (component.designator) {
      for (const designator of String(component.designator).split(/[,，\s]+/)) {
        if (designator) line.designators.push(designator);
      }
    }
    if (component.page && !line.pages.includes(component.page)) line.pages.push(component.page);
    if (!line.name && component.name) line.name = clean(component.name);
    if (!line.searchValue && component.value) line.searchValue = clean(component.value);
    if (!line.footprint && component.footprint) line.footprint = normalizePackage(component.footprint);
    if (!line.mpn && component.mpn) line.mpn = clean(component.mpn);
  }

  return {
    lines: Array.from(lines.values()).sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true })),
    unmapped,
    excluded,
    bomComponents,
    totalComponents: (components || []).length,
  };
}

/* ------------------------------------------------------------------------- */
/* 无 C 编号器件的「值 + 封装」检索                                             */
/* ------------------------------------------------------------------------- */

/**
 * 拼检索词：``100nF 0402``。
 *
 * 原理图里很多器件只填了值和封装、没填立创编号。以前它们全被丢进「未并入
 * 库存」，用户看到一屏「禁止猜测或合并」却毫无帮助。这里按值和封装去器件库
 * 搜候选，**只展示、不自动合并**——最终用哪个由用户判断。
 */
// 芯片封装：C0603 / R0603 / L0805 这类 EDA 写法，实验室库里统一是 0603。
const CHIP_FOOTPRINT = /^[CRL]?(\d{4})$/i;
const DIMENSIONED_CHIP_FOOTPRINT = /^[CRL](\d{4})_L\d+(?:\.\d+)?-W\d+(?:\.\d+)?$/i;

/**
 * 把 EDA 的封装名归一化成实验室库里的写法。
 *
 * EDA 原理图里电容写 ``C0603``、电阻写 ``R0603``、电感写 ``L0805``，
 * 而实验室登记的是 ``0603``/``0805``。不归一化就一条也匹配不上。
 *
 * 其它封装（``SOT-23``、``TO-252-2(DPAK)``、``RES-ARRAY-SMD_0603-...``）
 * 原样返回——那些写法两边是一致的，动了反而错。
 */
export function normalizePackage(raw) {
  const text = clean(raw);
  if (!text) return '';
  const match = CHIP_FOOTPRINT.exec(text) || DIMENSIONED_CHIP_FOOTPRINT.exec(text);
  return match ? match[1] : text;
}

export function buildValueQuery(component) {
  if (!component || typeof component !== 'object') return '';
  const value = clean(component.name);
  if (value) {
    const footprint = normalizePackage(component.footprint);
    return footprint ? value + ' ' + footprint : value;
  }
  // 连接器这类器件没有「值」，只有型号（PAD_S_2.54_2*6）。
  // 用户说「按照实际的型号进行查找，没有就显示无」——所以型号当检索词，
  // 查不到就是查不到，不做特殊处理。
  const mpn = clean(component.mpn);
  if (mpn) return mpn;
  return '';
}

/**
 * 把无编号器件按「值 + 封装」归组，同组的设计号合并。
 *
 * 返回 ``[{value, footprint, query, quantity, designators}]``，按 query 排序，
 * 保证同样输入得到同样顺序（便于对比与测试）。
 */
export function groupUnmappedByValue(unmapped) {
  const groups = new Map();
  for (const component of unmapped || []) {
    if (!component || typeof component !== 'object') continue;
    const value = clean(component.name);
    const footprint = normalizePackage(component.footprint);
    const mpn = clean(component.mpn);
    // 无值时按型号分组，避免所有连接器挤进同一个空组。
    const key = value
      ? value + '\u0000' + footprint
      : 'mpn\u0000' + mpn;
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        value,
        footprint,
        query: buildValueQuery(component),
        quantity: 0,
        designators: [],
      };
      groups.set(key, group);
    }
    group.quantity += componentQuantity(component);
    const designators = clean(component.designator).split(/[,，;；\s]+/);
    for (const designator of designators) {
      if (designator && !group.designators.includes(designator)) {
        group.designators.push(designator);
      }
    }
  }
  return Array.from(groups.values()).sort((a, b) => a.query.localeCompare(b.query, 'en'));
}

/**
 * 把批量检索结果按 query 合回分组。
 *
 * ``response`` 形如 ``{results: [{query, items}]}``；缺结果的分组拿到空数组，
 * 而不是 undefined —— 渲染层不必再判空。
 */
export function attachValueMatches(groups, response) {
  const byQuery = new Map();
  const results = response && Array.isArray(response.results) ? response.results : [];
  for (const entry of results) {
    if (entry && typeof entry.query === 'string') {
      byQuery.set(entry.query, Array.isArray(entry.items) ? entry.items : []);
    }
  }
  return (groups || []).map((group) =>
    Object.assign({}, group, { candidates: byQuery.get(group.query) || [] }));
}

/**
 * 给某个分组选一个替代料（传 null 清除）。
 *
 * 用户要求「能选择并确定替代料」——勾选是**唯一**的入口，插件绝不自动选。
 */
export function pickValueCandidate(groups, key, itemKey) {
  return (groups || []).map((group) => {
    if (group.key !== key) return group;
    const next = Object.assign({}, group);
    if (!itemKey) {
      delete next.substitute;
      return next;
    }
    const candidate = (group.candidates || [])
      .find((item) => item && item.item_key === itemKey);
    if (!candidate) return group;          // 不在候选里的不能选
    next.substitute = candidate;
    return next;
  });
}

/** 已勾选的分组 -> 出库行。数量取该组的设计号个数。 */
export function valueSubstituteLines(groups) {
  const lines = [];
  for (const group of groups || []) {
    const candidate = group && group.substitute;
    if (!candidate || !candidate.item_key) continue;
    const quantity = Math.max(1, Number(group.quantity) || 1);
    lines.push({ item_key: String(candidate.item_key), quantity });
  }
  return lines;
}

/** 领用备注里写明替代关系：`100nF 0402(C12,C4) → C1525 ×2`。 */
export function valueSubstitutionNote(groups) {
  const parts = [];
  for (const group of groups || []) {
    const candidate = group && group.substitute;
    if (!candidate || !candidate.item_key) continue;
    const to = String(candidate.item_key).replace(/^lcsc:/, '');
    const what = group.query || group.value || '—';
    const designators = (group.designators || []).join(',');
    const label = designators ? what + '(' + designators + ')' : what;
    parts.push(label + ' → ' + to + ' ×' + Math.max(1, Number(group.quantity) || 1));
  }
  return parts.join('；');
}

export function compareLine(line, detail, error) {
  const need = Number(line.quantity) || 0;
  if (error) {
    const notFound = error.code === 'NOT_FOUND';
    return {
      ...line,
      need,
      available: null,
      total: null,
      gap: null,
      status: notFound ? BOM_STATUS.NOT_IN_CATALOG : BOM_STATUS.UNKNOWN,
      detailError: { code: error.code, message: error.message },
      locations: [],
      bags: [],
      localTemplateCount: 0,
    };
  }
  if (!detail || !detail.item) {
    return {
      ...line,
      need,
      available: null,
      total: null,
      gap: null,
      status: BOM_STATUS.UNKNOWN,
      detailError: null,
      locations: [],
      bags: [],
      localTemplateCount: 0,
    };
  }
  const item = detail.item;
  const availableRaw = item.lab_available_quantity;
  const totalRaw = item.lab_quantity;
  const available = Number.isFinite(Number(availableRaw)) && availableRaw !== null ? Number(availableRaw) : null;
  const total = Number.isFinite(Number(totalRaw)) && totalRaw !== null ? Number(totalRaw) : null;
  const gap = available === null ? null : Math.max(0, need - available);
  return {
    ...line,
    need,
    name: clean(item.name) || line.name,
    mpn: clean(item.mpn) || line.mpn,
    available,
    total,
    gap,
    status: available === null ? BOM_STATUS.UNKNOWN : gap > 0 ? BOM_STATUS.SHORT : BOM_STATUS.OK,
    detailError: null,
    locations: Array.isArray(detail.locations) ? detail.locations : [],
    bags: Array.isArray(detail.bags) ? detail.bags : [],
    localTemplateCount: Array.isArray(detail.lab_templates) ? detail.lab_templates.length : 0,
  };
}

export function summarize(rows) {
  const result = {
    lineCount: rows.length,
    need: 0,
    available: 0,
    gap: 0,
    shortLines: 0,
    unknownLines: 0,
    notInCatalogLines: 0,
    okLines: 0,
  };
  for (const row of rows) {
    result.need += Number(row.need) || 0;
    if (row.available !== null && row.available !== undefined) result.available += Number(row.available) || 0;
    if (row.gap !== null && row.gap !== undefined) result.gap += Number(row.gap) || 0;
    if (row.status === BOM_STATUS.SHORT) result.shortLines += 1;
    else if (row.status === BOM_STATUS.UNKNOWN) result.unknownLines += 1;
    else if (row.status === BOM_STATUS.NOT_IN_CATALOG) result.notInCatalogLines += 1;
    else if (row.status === BOM_STATUS.OK) result.okLines += 1;
  }
  return result;
}

/* ------------------------------------------------------------------------- */
/* BOM equivalents (S5)                                                       */
/* ------------------------------------------------------------------------- */

/**
 * How many pieces a substitute has to cover: the gap when stock is known,
 * otherwise the full demand (a not-in-catalog line has no stock at all).
 */
function equivalentQuantity(row) {
  const gap = row.gap === null || row.gap === undefined ? null : Number(row.gap);
  if (gap !== null && Number.isFinite(gap) && gap > 0) return gap;
  return Number(row.need) || 0;
}

/**
 * Request payload for `/lab/api/catalog/equivalents`: only lines whose stock is
 * actually missing. The main table's exact C-code match is never replaced.
 */
export function equivalentsRequestLines(rows) {
  const lines = [];
  for (const row of rows || []) {
    if (!row || !row.code) continue;
    // UNKNOWN 也要请求：它表示「详情接口没返回数据」（编号未采集），
    // 不是「库存为 0」。这类行恰恰最需要按值+封装去实验室库存找候选。
    if (row.status !== BOM_STATUS.SHORT
        && row.status !== BOM_STATUS.NOT_IN_CATALOG
        && row.status !== BOM_STATUS.UNKNOWN) continue;
    const quantity = equivalentQuantity(row);
    if (quantity <= 0) continue;
    // 带上值 + 封装：资料库里没有这个 C 编号时，服务端要靠它们去实验室
    // 库存找候选（C51376376 这种未采集编号很常见）。
    const line = { item_key: 'lcsc:' + row.code, quantity };
    const name = clean(row.searchValue) || clean(row.mpn) || clean(row.name);
    if (name) line.name = name.replace(/^(\d+(?:\.\d+)?)\s+([pnuµμmkKMG]?(?:[FfHhVvΩRr]|ohms?))$/, '$1$2');
    const footprint = normalizePackage(row.footprint);
    if (footprint) line.footprint = footprint;
    lines.push(line);
  }
  return lines;
}

/**
 * Merge the batch response back onto the comparison rows. Returns NEW row
 * objects; the input array and its rows are left untouched. Rows without a
 * response entry get `equivalents: null`. A previously chosen substitute is
 * kept only while the server still offers it — a vanished candidate must never
 * be issued silently.
 */
export function attachEquivalents(rows, response) {
  const byKey = new Map();
  for (const entry of response && Array.isArray(response.lines) ? response.lines : []) {
    if (entry && entry.item_key) byKey.set(String(entry.item_key), entry);
  }
  return (rows || []).map((row) => {
    if (!row) return row;
    const key = row.itemKey || (row.code ? 'lcsc:' + row.code : '');
    const entry = key ? byKey.get(key) : null;
    const candidates = entry && Array.isArray(entry.candidates) ? entry.candidates : [];
    const substitute =
      row.substitute && candidates.some((candidate) => candidate && candidate.item_key === row.substitute.item_key)
        ? row.substitute
        : null;
    const next = Object.assign({}, row, {
      equivalents: entry ? { basis: entry.basis || 'none', source: entry.source || null, candidates } : null,
    });
    if (substitute) next.substitute = substitute;
    else delete next.substitute;
    return next;
  });
}

/**
 * Outbound lines for `inventory.outbound`. A substituted line issues ONLY the
 * candidate's item_key (the original C code is never issued twice) for the gap.
 */
export function substituteLines(rows) {
  const lines = [];
  for (const row of rows || []) {
    if (!row || !row.code) continue;
    const candidate = row.substitute;
    if (candidate && candidate.item_key) {
      lines.push({ item_key: String(candidate.item_key), quantity: equivalentQuantity(row) });
    } else {
      lines.push({ item_key: 'lcsc:' + row.code, quantity: Number(row.need) || 0 });
    }
  }
  return lines;
}

const NOTE_PREFIX = 'BOM 一键出库';
const NOTE_MAX = 500; // matches optionalText(input.note, 'note', 500) in main/api.js

/** Issue note: `BOM 一键出库；替代：C14663 → C1525 ×2, C25804 → C7711 ×1`. */
export function substitutionNote(rows) {
  const parts = [];
  for (const row of rows || []) {
    const candidate = row && row.substitute;
    if (!candidate || !candidate.item_key || !row.code) continue;
    const to = candidate.sn || String(candidate.item_key).replace(/^lcsc:/, '');
    parts.push(row.code + ' → ' + to + ' ×' + equivalentQuantity(row));
  }
  if (!parts.length) return NOTE_PREFIX;
  const head = NOTE_PREFIX + '；替代：';
  let note = head;
  for (const part of parts) {
    const next = note === head ? head + part : note + ', ' + part;
    if (next.length > NOTE_MAX - 1) {
      note += '…';
      break;
    }
    note = next;
  }
  return note;
}

/* ------------------------------------------------------------------------- */
/* Project BOM import (EDA "Manufacture > BOM" CSV export)                    */
/* ------------------------------------------------------------------------- */

const COLUMN_MATCHERS = [
  ['designators', /位号|designator|reference/i],
  ['quantity', /数量|quantity|qty/i],
  ['code', /立创编号|lcsc|supplier\s*part|供应商编号|supplierid|c\s*编号/i],
  ['name', /名称|comment|value|器件名称/i],
  ['mpn', /型号|manufacturer\s*part|mpn|规格/i],
  ['footprint', /封装|footprint|package/i],
  ['addIntoBom', /add\s*into\s*bom|加入\s*bom/i],
];

export function parseCsvRows(text, options = {}) {
  const delimiter = options.delimiter === '\t' ? '\t' : ',';
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const source = String(text === null || text === undefined ? '' : text).replace(/^\ufeff/, '');
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && source[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length) rows.push(row.concat(cell));
  return rows.filter((cells) => cells.some((value) => String(value).trim() !== ''));
}

/**
 * Parse the CSV exported by EDA (PCBoard manufacture data / schematic BOM).
 * Rows are grouped per C code so the result is directly comparable with stock.
 */
export function parseBomCsv(text) {
  const rows = parseCsvRows(text);
  const warnings = [];
  if (!rows.length) return { lines: [], unmapped: [], excluded: 0, warnings: ['BOM 文件为空。'], columns: [] };

  const header = rows[0].map((cell) => String(cell).trim());
  const columns = {};
  for (const [field, pattern] of COLUMN_MATCHERS) {
    const at = header.findIndex((cell) => cell && pattern.test(cell));
    if (at >= 0 && columns[field] === undefined) columns[field] = at;
  }
  const used = Object.keys(columns);
  if (!used.length) {
    const hint = header.slice(0, 6).join(' | ');
    return {
      lines: [],
      unmapped: [],
      excluded: 0,
      warnings: ['无法识别 BOM 表头（' + hint + '），请检查 BOM 模板是否包含位号/数量/立创编号列。'],
      columns: header,
    };
  }
  if (columns.code === undefined) warnings.push('BOM 没有「立创编号/Supplier Part」列，所有器件都会被列为未映射。');

  const cellAt = (cells, field) => (columns[field] === undefined ? '' : String(cells[columns[field]] ?? '').trim());
  const lines = new Map();
  const unmapped = [];
  let excluded = 0;

  for (const cells of rows.slice(1)) {
    const designators = cellAt(cells, 'designators')
      .split(/[,，;；\s]+/)
      .map((value) => value.trim())
      .filter(Boolean);
    const rawQuantity = cellAt(cells, 'quantity');
    const parsedQuantity = Number(String(rawQuantity).replace(/[^0-9.]/g, ''));
    const quantity = Number.isFinite(parsedQuantity) && parsedQuantity > 0 ? parsedQuantity : Math.max(1, designators.length);
    const addFlag = cellAt(cells, 'addIntoBom').toLowerCase();
    if (addFlag && /^(no|false|0|n|否)$/.test(addFlag)) {
      excluded += quantity;
      continue;
    }
    const code = normalizeCatalogCode(cellAt(cells, 'code'));
    const name = cellAt(cells, 'name');
    const mpn = cellAt(cells, 'mpn');
    const footprint = cellAt(cells, 'footprint');
    if (!code) {
      unmapped.push({ code: '', designator: designators.join(','), name, mpn, footprint, quantity });
      continue;
    }
    const key = 'lcsc:' + code;
    if (!lines.has(key)) {
      lines.set(key, {
        itemKey: key,
        code,
        name,
        mpn,
        manufacturerId: '',
        footprint,
        quantity: 0,
        designators: [],
        pages: [],
      });
    }
    const line = lines.get(key);
    line.quantity += quantity;
    for (const designator of designators) if (!line.designators.includes(designator)) line.designators.push(designator);
    if (!line.name && name) line.name = name;
    if (!line.mpn && mpn) line.mpn = mpn;
    if (!line.footprint && footprint) line.footprint = footprint;
  }

  if (unmapped.length) warnings.push(unmapped.length + ' 行没有有效的立创 C 编号，已单独列出，不会并入库存款。');
  return {
    lines: Array.from(lines.values()),
    unmapped,
    excluded,
    warnings,
    columns: header,
  };
}

/**
 * Pick bags for a BOM line (FIFO by bag id). Never invents stock: only bags with
 * a server-provided available quantity are used.
 */
export function allocateBags(bags, need) {
  const wanted = Math.max(0, Number(need) || 0);
  const candidates = (Array.isArray(bags) ? bags : [])
    .filter((bag) => bag && Number(bag.id) > 0 && Number(bag.available_quantity) > 0)
    .map((bag) => ({ ...bag, id: Number(bag.id), available: Number(bag.available_quantity) }))
    .sort((a, b) => a.id - b.id);
  let remaining = wanted;
  const picked = [];
  for (const bag of candidates) {
    if (remaining <= 0) break;
    const take = Math.min(bag.available, remaining);
    if (take <= 0) continue;
    picked.push({ bag_id: bag.id, quantity: take, available: bag.available, traceCode: bag.trace_code || '' });
    remaining -= take;
  }
  return {
    lines: picked.map((entry) => ({ bag_id: entry.bag_id, quantity: entry.quantity })),
    picked,
    need: wanted,
    shortfall: Math.max(0, remaining),
  };
}

/** Bag trace codes for one BOM row: up to 3 shown, the rest collapsed to +N. */
export const BAG_PREVIEW_LIMIT = 3;

export function bagTraceSummary(bags) {
  const codes = (Array.isArray(bags) ? bags : [])
    .map((bag) => String((bag && bag.trace_code) || '').trim())
    .filter(Boolean);
  if (!codes.length) return '—';
  const shown = codes.slice(0, BAG_PREVIEW_LIMIT).join(' ');
  return codes.length > BAG_PREVIEW_LIMIT ? shown + ' +' + (codes.length - BAG_PREVIEW_LIMIT) : shown;
}

export const BOM_BUCKET = Object.freeze({
  STOCKED: 'stocked',
  ALTERNATE_SATISFIED: 'alternate_satisfied',
  SHORTAGE: 'shortage',
  SELF_SUPPLIED: 'self_supplied',
});

export const BOM_BUCKET_LABEL = Object.freeze({
  stocked: '充足',
  alternate_satisfied: '替代满足',
  shortage: '缺料',
  self_supplied: '需另购',
});

export function alternateBasisLabel(basis, fallback = '等效匹配') {
  if (basis === 'parameters') return '参数等效';
  if (basis === 'package_category') return '同封装分类';
  if (basis === 'value_package') return '值+封装';
  if (basis === 'value_match') return '值+封装检索';
  if (basis === 'selected') return '人工指定';
  return fallback;
}

function candidateAvailQty(candidate, stockByItemKey) {
  if (!candidate || !candidate.item_key) return 0;
  const key = String(candidate.item_key);
  if (stockByItemKey && stockByItemKey[key] !== undefined) {
    return Math.max(0, Number(stockByItemKey[key]) || 0);
  }
  const raw = candidate.available !== undefined && candidate.available !== null
    ? candidate.available
    : candidate.lab_available_quantity;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function roundQty(value) {
  return Math.round((Number(value) + Number.EPSILON) * 1e6) / 1e6;
}

/**
 * Classify BOM rows and unmapped value-match groups into the 4 operational
 * buckets (stocked / alternate_satisfied / shortage / self_supplied), using a
 * shared global alternate stock pool so an alternate is never double-counted
 * across multiple BOM rows.
 */
export function classifyBomBuckets(rows, unmappedGroups = [], options = {}) {
  const selfSet = new Set(
    Array.isArray(options.selfSuppliedKeys)
      ? options.selfSuppliedKeys
      : options.selfSuppliedKeys instanceof Set
        ? Array.from(options.selfSuppliedKeys)
        : [],
  );
  const stockByItemKey = options.stockByItemKey || null;
  const alternatePool = new Map();

  const poolAvailFor = (candidate) => {
    const key = String(candidate.item_key);
    if (!alternatePool.has(key)) {
      alternatePool.set(key, candidateAvailQty(candidate, stockByItemKey));
    }
    return alternatePool.get(key);
  };

  const tryAllocateAlternate = (candidates, needQty, defaultSource) => {
    if (!(needQty > 0)) return null;
    for (const candidate of candidates || []) {
      if (!candidate || !candidate.item_key) continue;
      const avail = poolAvailFor(candidate);
      if (avail + 1e-9 >= needQty) {
        const remainingAfter = Math.max(0, roundQty(avail - needQty));
        alternatePool.set(String(candidate.item_key), remainingAfter);
        return {
          item_key: String(candidate.item_key),
          code: String(candidate.sn || candidate.catalog_code || String(candidate.item_key).replace(/^lcsc:/, '')),
          name: String(candidate.name || ''),
          package: String(candidate.package || ''),
          available: candidateAvailQty(candidate, stockByItemKey),
          consumed: needQty,
          remainingAfter,
          source: defaultSource,
          confidence: candidate.confidence || 'normal',
        };
      }
    }
    return null;
  };

  const bucketCounts = {
    stocked: 0,
    alternate_satisfied: 0,
    shortage: 0,
    self_supplied: 0,
  };

  const classifiedRows = (rows || []).map((row) => {
    const key = row.itemKey || (row.code ? 'lcsc:' + row.code : '');
    const isSelf = Boolean(row.isSelfSupplied || row.is_self_supplied || (key && selfSet.has(key)));
    if (isSelf) {
      bucketCounts.self_supplied += 1;
      return { ...row, bucket: BOM_BUCKET.SELF_SUPPLIED, alternateUsed: null, isSelfSupplied: true };
    }
    if (row.status === BOM_STATUS.OK) {
      bucketCounts.stocked += 1;
      return { ...row, bucket: BOM_BUCKET.STOCKED, alternateUsed: null, isSelfSupplied: false };
    }
    const gapNeed = equivalentQuantity(row);
    const eq = row.equivalents;
    const eqCandidates = eq && Array.isArray(eq.candidates) ? eq.candidates : [];
    const altSource = row.substitute
      ? 'selected'
      : (eq && eq.basis) || 'equivalents';
    const candidatePoolList = row.substitute ? [row.substitute] : eqCandidates;
    const allocated = tryAllocateAlternate(candidatePoolList, gapNeed, altSource);
    if (allocated) {
      bucketCounts.alternate_satisfied += 1;
      return { ...row, bucket: BOM_BUCKET.ALTERNATE_SATISFIED, alternateUsed: allocated, isSelfSupplied: false };
    }
    bucketCounts.shortage += 1;
    return { ...row, bucket: BOM_BUCKET.SHORTAGE, alternateUsed: null, isSelfSupplied: false };
  });

  const classifiedUnmapped = (unmappedGroups || []).map((group) => {
    const key = group && group.key ? String(group.key) : '';
    const isSelf = Boolean(group && (group.isSelfSupplied || group.is_self_supplied || (key && selfSet.has(key))));
    if (isSelf) {
      bucketCounts.self_supplied += 1;
      return { ...group, bucket: BOM_BUCKET.SELF_SUPPLIED, alternateUsed: null, isSelfSupplied: true };
    }
    const need = Math.max(0, Number(group && group.quantity) || 0);
    const candidates = group && group.substitute
      ? [group.substitute]
      : (group && Array.isArray(group.candidates) ? group.candidates : []);
    const allocated = tryAllocateAlternate(
      candidates,
      need,
      group && group.substitute ? 'selected' : 'value_match',
    );
    if (allocated) {
      bucketCounts.alternate_satisfied += 1;
      return { ...group, bucket: BOM_BUCKET.ALTERNATE_SATISFIED, alternateUsed: allocated, isSelfSupplied: false };
    }
    bucketCounts.shortage += 1;
    return { ...group, bucket: BOM_BUCKET.SHORTAGE, alternateUsed: null, isSelfSupplied: false };
  });

  return {
    rows: classifiedRows,
    unmappedGroups: classifiedUnmapped,
    bucketCounts,
    total: classifiedRows.length + classifiedUnmapped.length,
  };
}

export function bomTsv(rows) {
  const header = ['状态', 'C 编号', '名称', '型号', '位号', '需求', '可用', '缺口', '替代料', '库位', '袋'];
  const body = rows.map((row) => {
    const locations = (row.locations || [])
      .map((location) => {
        const name = location.location || location.name || location.path || '';
        const qty = location.available_quantity ?? location.quantity;
        return name + (qty === undefined ? '' : '(' + qty + ')');
      })
      .join(' ');
    const altText = row.alternateUsed
      ? row.alternateUsed.code + '（' + alternateBasisLabel(row.alternateUsed.source) + '·可用' + row.alternateUsed.available + '）'
      : row.substitute
        ? (row.substitute.sn || String(row.substitute.item_key || '').replace(/^lcsc:/, ''))
        : (row.equivalents && Array.isArray(row.equivalents.candidates) && row.equivalents.candidates.length)
          ? row.equivalents.candidates
            .slice(0, 2)
            .map((c) => (c.sn || String(c.item_key || '').replace(/^lcsc:/, '')) + '(' + (c.available ?? 0) + ')')
            .join(', ')
          : '';
    return [
      row.bucket ? (BOM_BUCKET_LABEL[row.bucket] || row.bucket) : row.status,
      row.code,
      row.name || '',
      row.mpn || '',
      (row.designators || []).join(','),
      row.need,
      row.available === null ? '未知' : row.available,
      row.gap === null ? '未知' : row.gap,
      altText,
      locations,
      bagTraceSummary(row.bags),
    ]
      .map((value) => String(value).replace(/[\t\r\n]+/g, ' '))
      .join('\t');
  });
  return [header.join('\t')].concat(body).join('\n');
}
