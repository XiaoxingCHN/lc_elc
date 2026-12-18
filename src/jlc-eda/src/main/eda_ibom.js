/**
 * PCB iBOM reader (EasyEDA sandbox safe).
 *
 * Primary path:
 *   eda.pcb_ManufactureData.getInteractiveBomFile('board') -> static parseInteractiveBomHtml()
 *
 * Fallback path (when getInteractiveBomFile is absent or fails):
 *   eda.pcb_PrimitivePolyline.getAll() (layer BOARD_OUTLINE = 11)
 *   + eda.pcb_PrimitiveComponent.getAll() (AddIntoBom !== false)
 *   + eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(compId)
 *   with measured EasyEDA Pro SDK unit fixes:
 *   - canvas coords in mil (* 0.0254 -> mm)
 *   - pad dimensions mm/mil mixed heuristic
 *   - hole drill in 10-mil (* 0.254 -> mm) with mil sanity guard
 *   - polygon pad board coords -> pad-relative mm coords
 */

import { ApiError, ERROR_CODES } from '../shared/jsonrpc.js';
import {
  IBOM_SCHEMA_VERSION,
  enforceIbomLimits,
  normalizeLcscCode,
  parseInteractiveBomHtml,
} from '../shared/ibom_parser.js';
import {
  computeBounds,
  discretizePolygonSource,
  roundCoord,
  stitchOutlineSegments,
} from '../shared/polygon.js';
import { fileToText, getEda, resolveTemplateName, withTimeout } from './eda.js';

const DEFAULT_TIMEOUT_MS = 15000;
const PCB_SETTLE_MS = 500;
const POLL_INTERVAL_MS = 50;
const MIL_TO_MM = 0.0254;
const TEN_MIL_TO_MM = 0.254;

const LAYER_TOP = 1;
const LAYER_BOTTOM = 2;
const LAYER_TOP_SILK = 3;
const LAYER_BOTTOM_SILK = 4;
const LAYER_BOARD_OUTLINE = 11;
const LAYER_MULTI = 12;

function clean(value) {
  return value === null || value === undefined ? '' : String(value).trim();
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
}

function readProp(obj, getterName, propNames = []) {
  if (!obj || typeof obj !== 'object') return undefined;
  if (typeof obj[getterName] === 'function') {
    try {
      return obj[getterName]();
    } catch {
      return undefined;
    }
  }
  for (const key of propNames) {
    if (obj[key] !== undefined) return obj[key];
  }
  return undefined;
}

function normalizePcbRecord(item, currentUuid) {
  if (!item || typeof item !== 'object') return null;
  const uuid = clean(item.uuid || item.pcbUuid || item.boardUuid || item.id);
  if (!uuid) return null;
  return {
    uuid,
    name: clean(item.name || item.title || item.boardName || item.fileName) || uuid,
    parentProjectUuid: clean(item.parentProjectUuid || item.projectUuid),
    isCurrent: Boolean(currentUuid && uuid === currentUuid),
  };
}

/**
 * List available PCB / Board documents across dmt_Board, dmt_Pcb, and current PCB.
 */
export async function listAvailablePcbs(options = {}) {
  const eda = options.eda || getEda();
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const byUuid = new Map();
  let currentUuid = '';

  const pcbApi = eda && eda.dmt_Pcb;
  const boardApi = eda && eda.dmt_Board;

  if (pcbApi && typeof pcbApi.getCurrentPcbInfo === 'function') {
    try {
      const current = await withTimeout(pcbApi.getCurrentPcbInfo(), timeoutMs, 'dmt_Pcb.getCurrentPcbInfo');
      if (current && clean(current.uuid)) {
        currentUuid = clean(current.uuid);
        const norm = normalizePcbRecord(current, currentUuid);
        if (norm) byUuid.set(norm.uuid, norm);
      }
    } catch {
      // No active PCB open
    }
  }

  const sources = [];
  if (boardApi && typeof boardApi.getAllBoardsInfo === 'function') {
    sources.push(withTimeout(boardApi.getAllBoardsInfo(), timeoutMs, 'dmt_Board.getAllBoardsInfo'));
  }
  if (pcbApi && typeof pcbApi.getAllPcbsInfo === 'function') {
    sources.push(withTimeout(pcbApi.getAllPcbsInfo(), timeoutMs, 'dmt_Pcb.getAllPcbsInfo'));
  }

  for (const promise of sources) {
    try {
      const list = await promise;
      for (const item of Array.isArray(list) ? list : []) {
        const norm = normalizePcbRecord(item, currentUuid);
        if (!norm) continue;
        const existing = byUuid.get(norm.uuid);
        if (!existing) {
          byUuid.set(norm.uuid, norm);
        } else if (!existing.name || existing.name === existing.uuid) {
          byUuid.set(norm.uuid, { ...existing, name: norm.name, isCurrent: existing.isCurrent || norm.isCurrent });
        }
      }
    } catch {
      // Try other listing APIs
    }
  }

  const pcbs = Array.from(byUuid.values()).sort((a, b) => {
    if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return { pcbs, currentUuid };
}

async function getCurrentDocUuid(eda, timeoutMs) {
  const pcbApi = eda && eda.dmt_Pcb;
  if (pcbApi && typeof pcbApi.getCurrentPcbInfo === 'function') {
    try {
      const info = await withTimeout(pcbApi.getCurrentPcbInfo(), timeoutMs, 'dmt_Pcb.getCurrentPcbInfo');
      if (info && clean(info.uuid)) return clean(info.uuid);
    } catch {
      // fallback to select control
    }
  }
  const sel = eda && eda.dmt_SelectControl;
  if (sel && typeof sel.getCurrentDocumentInfo === 'function') {
    try {
      const info = await withTimeout(sel.getCurrentDocumentInfo(), timeoutMs, 'dmt_SelectControl.getCurrentDocumentInfo');
      if (info && clean(info.uuid)) return clean(info.uuid);
    } catch {
      return '';
    }
  }
  return '';
}

async function ensurePcbActive(eda, pcbUuid, options = {}) {
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const settleMs = options.settleMs !== undefined ? options.settleMs : PCB_SETTLE_MS;
  const pollMs = options.pollMs !== undefined ? options.pollMs : POLL_INTERVAL_MS;

  const currentBefore = await getCurrentDocUuid(eda, timeoutMs);
  const { pcbs } = await listAvailablePcbs({ eda, timeoutMs });
  let targetUuid = clean(pcbUuid) || currentBefore;

  if (!targetUuid && pcbs.length === 1) {
    targetUuid = pcbs[0].uuid;
  }
  if (!targetUuid) {
    throw new ApiError(
      ERROR_CODES.EDA_CONTEXT,
      pcbs.length > 1
        ? '当前未打开 PCB，请在 PCB 选择器中选择要同步的板图。'
        : '当前没有打开的 PCB，请先在嘉立创 EDA 中打开 PCB 文档。',
    );
  }

  const matched = pcbs.find((p) => p.uuid === targetUuid);
  const boardName = (matched && matched.name) || targetUuid;

  if (currentBefore !== targetUuid) {
    const editor = eda && eda.dmt_EditorControl;
    if (!editor || typeof editor.openDocument !== 'function') {
      throw new ApiError(ERROR_CODES.EDA_CONTEXT, '当前 EDA 环境不支持切换 PCB 文档。');
    }
    await withTimeout(editor.openDocument(targetUuid), timeoutMs, 'dmt_EditorControl.openDocument');

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const active = await getCurrentDocUuid(eda, timeoutMs);
      if (active === targetUuid) break;
      await delay(pollMs);
    }
    const finalActive = await getCurrentDocUuid(eda, timeoutMs);
    if (finalActive && finalActive !== targetUuid) {
      throw new ApiError(ERROR_CODES.EDA_CONTEXT, '切换 PCB 文档超时，请手动打开目标 PCB 后重试。');
    }
    if (settleMs > 0) await delay(settleMs);
  }

  return { pcbUuid: targetUuid, boardName };
}

/**
 * Heuristic conversion for EasyEDA Pro pad width/height:
 * SDK docs specify mil, but measured PCB footprints sometimes return mm directly.
 */
export function normalizePadSizeMm(rawWidth, rawHeight) {
  const w = Math.abs(Number(rawWidth) || 0);
  const h = Math.abs(Number(rawHeight) || 0);
  if (w === 0 && h === 0) return { width: 0, height: 0, unit: 'mm' };

  const minDim = Math.min(w || h, h || w);
  const maxDim = Math.max(w, h);
  // Real SMD pads are >= ~0.15mm (~5.9 mil). Values <= 6.5 (or narrow pads < 4.5 x <= 12)
  // are already in mm; larger values are in mil.
  const looksLikeMm = maxDim <= 6.5 || (minDim > 0 && minDim < 4.5 && maxDim <= 12);
  if (looksLikeMm) {
    return { width: roundCoord(w), height: roundCoord(h), unit: 'mm' };
  }
  return {
    width: roundCoord(w * MIL_TO_MM),
    height: roundCoord(h * MIL_TO_MM),
    unit: 'mil',
  };
}

/**
 * EasyEDA Pro pad hole is reported in 10-mil units (* 0.254 -> mm) on measured boards,
 * with a sanity fallback if a mock/version passes mil directly.
 */
export function normalizePadHoleMm(rawHole, padWidthMm = 0, padHeightMm = 0) {
  if (!rawHole) return 0;
  let val = 0;
  if (Array.isArray(rawHole)) {
    // ['ROUND', diameter] or ['SLOT', diameter, length]
    val = Math.max(0, Number(rawHole[1]) || 0);
  } else {
    val = Math.max(0, Number(rawHole) || 0);
  }
  if (!val) return 0;

  const as10Mil = val * TEN_MIL_TO_MM;
  const asMil = val * MIL_TO_MM;
  const padMax = Math.max(Number(padWidthMm) || 0, Number(padHeightMm) || 0);

  if (padMax > 0 && as10Mil > padMax * 1.25 && asMil >= 0.15 && asMil <= padMax * 1.05) {
    return roundCoord(asMil);
  }
  return roundCoord(as10Mil);
}

function resolveCompLayer(rawLayer) {
  if (rawLayer === LAYER_BOTTOM || rawLayer === '2') return 'bottom';
  const s = clean(rawLayer).toLowerCase();
  if (s === 'bottom' || s === 'b' || s === 'bot' || s === 'back') return 'bottom';
  return 'top';
}

function resolvePadLayer(rawLayer, holeMm, compLayer) {
  if (rawLayer === LAYER_MULTI || rawLayer === '12') return 'multi';
  if (rawLayer === LAYER_BOTTOM || rawLayer === '2') return 'bottom';
  if (rawLayer === LAYER_TOP || rawLayer === '1') return 'top';
  const s = clean(rawLayer).toLowerCase();
  if (s === 'multi' || s === 'all' || s === 'both') return 'multi';
  if (s === 'bottom' || s === 'b' || s === 'back') return 'bottom';
  if (s === 'top' || s === 'f' || s === 'front') return 'top';
  if (holeMm > 0) return 'multi';
  return compLayer === 'bottom' ? 'bottom' : 'top';
}

function convertFallbackPad(pin, compLayer, coordScale = MIL_TO_MM) {
  const rawX = Number(readProp(pin, 'getState_X', ['x']) ?? 0) || 0;
  const rawY = Number(readProp(pin, 'getState_Y', ['y']) ?? 0) || 0;
  const padX = roundCoord(rawX * coordScale);
  const padY = roundCoord(rawY * coordScale);
  const rotation = roundCoord(Number(readProp(pin, 'getState_Rotation', ['rotation']) ?? 0) || 0);

  const shapeArr = readProp(pin, 'getState_Pad', ['pad', 'shape']);
  let shape = 'rect';
  let width = 0.5;
  let height = 0.5;
  let points;

  if (Array.isArray(shapeArr) && shapeArr.length) {
    const kind = clean(shapeArr[0]).toUpperCase();
    if (kind === 'ELLIPSE' || kind === 'CIRCLE') {
      shape = 'ellipse';
      const sz = normalizePadSizeMm(shapeArr[1], shapeArr[2] ?? shapeArr[1]);
      width = sz.width;
      height = sz.height;
    } else if (kind === 'OVAL' || kind === 'OBLONG') {
      shape = 'oval';
      const sz = normalizePadSizeMm(shapeArr[1], shapeArr[2] ?? shapeArr[1]);
      width = sz.width;
      height = sz.height;
    } else if (kind === 'RECT' || kind === 'RECTANGLE') {
      shape = 'rect';
      const sz = normalizePadSizeMm(shapeArr[1], shapeArr[2] ?? shapeArr[1]);
      width = sz.width;
      height = sz.height;
    } else if (kind === 'NGON' || kind === 'REGULAR_POLYGON') {
      const sz = normalizePadSizeMm(shapeArr[1], shapeArr[1]);
      width = sz.width;
      height = sz.height;
      const sides = Math.max(3, Math.round(Number(shapeArr[2]) || 6));
      const r = width / 2;
      if (r > 0) {
        shape = 'polygon';
        points = [];
        for (let k = 0; k < sides; k++) {
          const a = (2 * Math.PI * k) / sides;
          points.push([roundCoord(r * Math.cos(a)), roundCoord(r * Math.sin(a))]);
        }
      }
    } else if (kind === 'POLYGON' || kind === 'POLYLINE_COMPLEX_POLYGON') {
      const polySrc = shapeArr[1];
      const absPts = discretizePolygonSource(polySrc);
      if (absPts.length >= 3) {
        shape = 'polygon';
        points = absPts.map(([px, py]) => [
          roundCoord(px * coordScale - padX),
          roundCoord(py * coordScale - padY),
        ]);
        const b = computeBounds(points);
        width = roundCoord(Math.max(0, b.max_x - b.min_x));
        height = roundCoord(Math.max(0, b.max_y - b.min_y));
      }
    }
  }

  const rawHole = readProp(pin, 'getState_Hole', ['hole']);
  const hole = normalizePadHoleMm(rawHole, width, height);
  const rawLayer = readProp(pin, 'getState_Layer', ['layer']);
  const layer = resolvePadLayer(rawLayer, hole, compLayer);

  if (shape !== 'polygon' && width === 0 && height === 0) {
    width = 0.5;
    height = 0.5;
  }

  const pad = { x: padX, y: padY, width, height, shape, rotation, layer, hole };
  if (points && points.length >= 3) pad.points = points;
  return pad;
}

function buildSvgSurfaceFromPolylines(polylines, bounds, layerId, coordScale, strokeColor) {
  const paths = [];
  for (const poly of polylines || []) {
    const layer = readProp(poly, 'getState_Layer', ['layer']);
    if (layer !== layerId) continue;
    const polygonObj = readProp(poly, 'getState_Polygon', ['polygon']);
    const source = polygonObj && typeof polygonObj.getSource === 'function'
      ? polygonObj.getSource()
      : readProp(poly, 'getSource', ['source']);
    const pts = discretizePolygonSource(source || []);
    if (pts.length < 2) continue;
    const cmds = pts.map((pt, idx) =>
      `${idx === 0 ? 'M' : 'L'}${roundCoord(pt[0] * coordScale)} ${roundCoord(pt[1] * coordScale)}`,
    );
    paths.push(`<path d="${cmds.join(' ')}" fill="none" stroke="${strokeColor}" stroke-width="0.15"/>`);
  }
  if (!paths.length) return null;
  const w = Math.max(1, roundCoord(bounds.max_x - bounds.min_x));
  const h = Math.max(1, roundCoord(bounds.max_y - bounds.min_y));
  const viewBox = `${roundCoord(bounds.min_x)} ${roundCoord(bounds.min_y)} ${w} ${h}`;
  return `<svg viewBox="${viewBox}">${paths.join('')}</svg>`;
}

function extractCompOtherProperty(comp, keys, properties) {
  const other = properties && typeof properties === 'object'
    ? properties
    : readProp(comp, 'getState_OtherProperty', ['otherProperty']);
  if (!other || typeof other !== 'object') return '';
  for (const k of keys) {
    const v = other[k];
    if (v !== undefined && v !== null && String(v).trim()) return String(v).trim();
    const actualKey = Object.keys(other).find((key) => key.toLowerCase() === k.toLowerCase());
    if (actualKey !== undefined) {
      const value = other[actualKey];
      if (value !== undefined && value !== null && String(value).trim()) {
        return String(value).trim();
      }
    }
  }
  return '';
}

function resolveComponentIdentity(comp) {
  const properties = readProp(comp, 'getState_OtherProperty', ['otherProperty']);
  const otherProperties = properties && typeof properties === 'object' ? properties : {};
  const rawName = clean(readProp(comp, 'getState_Name', ['name', 'value']));
  const rawSupplierId = clean(readProp(comp, 'getState_SupplierId', ['supplierId', 'lcsc']));
  const rawManufacturer = clean(readProp(comp, 'getState_Manufacturer', ['manufacturer']));
  const rawManufacturerId = clean(readProp(comp, 'getState_ManufacturerId', ['manufacturerId', 'mpn']));
  const otherValue = extractCompOtherProperty(comp, ['Value', 'value', 'Comment', 'Name'], otherProperties);
  const otherMpn = extractCompOtherProperty(comp, ['Manufacturer Part', 'MPN'], otherProperties);
  const extraProps = {
    'Manufacturer Part': otherMpn,
    MPN: otherMpn,
    'Supplier Part': rawSupplierId,
    Manufacturer: rawManufacturer,
  };

  const resolveOrFallback = (rawValue, fallbackValue, template) => {
    let resolved = clean(
      rawValue ? resolveTemplateName(rawValue, otherProperties, '', extraProps) : template,
    );
    if (!resolved || /\=\{/.test(resolved)) {
      resolved = clean(resolveTemplateName(template, otherProperties, '', extraProps));
    }
    if (!resolved || /\=\{/.test(resolved)) resolved = clean(fallbackValue);
    return /\=\{/.test(resolved) ? '' : resolved;
  };

  let manufacturer = clean(
    rawManufacturer ? resolveTemplateName(rawManufacturer, otherProperties, '', extraProps) : '',
  );
  if (/\=\{/.test(manufacturer)) manufacturer = '';

  return {
    value: resolveOrFallback(rawName, otherValue, '={Value}'),
    supplierId: rawSupplierId
      || extractCompOtherProperty(comp, ['Supplier Part', 'LCSC Part', 'LCSC', 'lcsc_code'], otherProperties),
    manufacturer,
    mpn: resolveOrFallback(rawManufacturerId, otherMpn, '={Manufacturer Part}'),
  };
}

function buildBomRowsFromComponents(compMetaList) {
  const groups = new Map();
  for (const item of compMetaList) {
    const key = [item.lcsc_code || '', item.value || '', item.footprint || '', item.mpn || ''].join('|');
    let group = groups.get(key);
    if (!group) {
      group = {
        name: item.value || item.mpn || item.lcsc_code || item.footprint || item.designator,
        value: item.value || '',
        footprint: item.footprint || '',
        lcsc_code: item.lcsc_code || '',
        manufacturer: item.manufacturer || '',
        mpn: item.mpn || '',
        quantity: 0,
        designators: [],
      };
      groups.set(key, group);
    }
    group.quantity += 1;
    group.designators.push(item.designator);
  }
  return Array.from(groups.values());
}

async function readViaPrimitiveApi(eda, { pcbUuid, boardName }, options = {}) {
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const coordScale = options.coordUnit === 'mm' ? 1 : MIL_TO_MM;
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : () => {};

  const compApi = eda && eda.pcb_PrimitiveComponent;
  if (!compApi || typeof compApi.getAll !== 'function') {
    throw new ApiError(ERROR_CODES.EDA_CONTEXT, '当前 EDA 环境不支持读取 PCB 器件原语。');
  }

  onProgress({ stage: 'outline', done: 0, total: 1, message: '正在读取 PCB 板框与原语...' });

  let allPolylines = [];
  const polyApi = eda && eda.pcb_PrimitivePolyline;
  if (polyApi && typeof polyApi.getAll === 'function') {
    try {
      allPolylines = (await withTimeout(polyApi.getAll(), timeoutMs, 'pcb_PrimitivePolyline.getAll')) || [];
    } catch {
      allPolylines = [];
    }
  }

  const outlineSegments = [];
  for (const poly of allPolylines) {
    const layer = readProp(poly, 'getState_Layer', ['layer']);
    if (layer !== LAYER_BOARD_OUTLINE) continue;
    const polygonObj = readProp(poly, 'getState_Polygon', ['polygon']);
    const source = polygonObj && typeof polygonObj.getSource === 'function'
      ? polygonObj.getSource()
      : readProp(poly, 'getSource', ['source']);
    const pts = discretizePolygonSource(source || []);
    if (pts.length >= 2) {
      outlineSegments.push(pts.map(([x, y]) => [x * coordScale, y * coordScale]));
    }
  }
  const outline = stitchOutlineSegments(outlineSegments).map((ring) =>
    ring.map(([x, y]) => [roundCoord(x), roundCoord(y)]),
  );

  const rawComps = (await withTimeout(compApi.getAll(), timeoutMs, 'pcb_PrimitiveComponent.getAll')) || [];
  const bomComps = rawComps.filter((c) => readProp(c, 'getState_AddIntoBom', ['addIntoBom']) !== false);
  const total = bomComps.length;
  onProgress({ stage: 'components', done: 0, total, message: `正在读取器件焊盘 (0/${total})...` });

  const components = [];
  const bomMeta = [];
  const allPts = [];
  for (const ring of outline) {
    for (const pt of ring) allPts.push(pt);
  }

  for (let i = 0; i < bomComps.length; i++) {
    const comp = bomComps[i];
    const designator = clean(readProp(comp, 'getState_Designator', ['designator'])) || `U?${i + 1}`;
    const layer = resolveCompLayer(readProp(comp, 'getState_Layer', ['layer']));
    const x = roundCoord((Number(readProp(comp, 'getState_X', ['x']) ?? 0) || 0) * coordScale);
    const y = roundCoord((Number(readProp(comp, 'getState_Y', ['y']) ?? 0) || 0) * coordScale);
    const rotation = roundCoord(Number(readProp(comp, 'getState_Rotation', ['rotation']) ?? 0) || 0);

    const fpObj = readProp(comp, 'getState_Footprint', ['footprint']);
    const footprint = clean(typeof fpObj === 'object' ? fpObj && fpObj.name : fpObj);
    const identity = resolveComponentIdentity(comp);
    const value = identity.value;
    const supplierId = identity.supplierId;
    const lcscCode = normalizeLcscCode(supplierId);
    const manufacturer = identity.manufacturer;
    const mpn = identity.mpn;

    const primitiveId = clean(readProp(comp, 'getState_PrimitiveId', ['primitiveId', 'id']));
    let pins = [];
    if (primitiveId && typeof compApi.getAllPinsByPrimitiveId === 'function') {
      try {
        pins = (await withTimeout(
          compApi.getAllPinsByPrimitiveId(primitiveId),
          timeoutMs,
          'pcb_PrimitiveComponent.getAllPinsByPrimitiveId',
        )) || [];
      } catch {
        pins = [];
      }
    } else if (typeof comp.getAllPins === 'function') {
      try {
        pins = (await comp.getAllPins()) || [];
      } catch {
        pins = [];
      }
    }

    const pads = [];
    for (const pin of pins) {
      const pad = convertFallbackPad(pin, layer, coordScale);
      pads.push(pad);
      allPts.push([pad.x, pad.y]);
    }
    allPts.push([x, y]);

    const compEntry = { designator, layer, x, y, rotation, pads };
    if (footprint) compEntry.footprint = footprint;
    if (value) compEntry.value = value;
    if (lcscCode) compEntry.lcsc_code = lcscCode;
    components.push(compEntry);

    bomMeta.push({
      designator,
      value,
      footprint,
      lcsc_code: lcscCode,
      manufacturer,
      mpn,
    });

    if (i === bomComps.length - 1 || (i + 1) % 10 === 0) {
      onProgress({
        stage: 'components',
        done: i + 1,
        total,
        message: `正在读取器件焊盘 (${i + 1}/${total})...`,
      });
    }
  }

  const bounds = outline.length ? computeBounds(outline) : computeBounds(allPts);
  const topSvg = buildSvgSurfaceFromPolylines(allPolylines, bounds, LAYER_TOP_SILK, coordScale, '#d9e3cf');
  const bottomSvg = buildSvgSurfaceFromPolylines(allPolylines, bounds, LAYER_BOTTOM_SILK, coordScale, '#8ea4c9');

  const rawIbom = {
    schema_version: IBOM_SCHEMA_VERSION,
    unit: 'mm',
    y_up: true,
    source: {
      kind: 'eda_pcb_api',
      board_name: boardName,
      pcb_uuid: pcbUuid,
      exported_at: new Date().toISOString(),
    },
    bounds,
    outline,
    components,
  };
  if (topSvg || bottomSvg) {
    rawIbom.surfaces = {};
    if (topSvg) rawIbom.surfaces.top_svg = topSvg;
    if (bottomSvg) rawIbom.surfaces.bottom_svg = bottomSvg;
  }

  const { ibom, byteLength, surfacesDropped } = enforceIbomLimits(rawIbom);
  return {
    ibom,
    bomRows: buildBomRowsFromComponents(bomMeta),
    meta: {
      byteLength,
      surfacesDropped,
      componentCount: ibom.components.length,
      outlineCount: ibom.outline.length,
    },
  };
}

/**
 * Read iBOM geometry & optional BOM rows from the selected (or current) PCB.
 */
export async function readPcbIbom(options = {}) {
  const eda = options.eda || getEda();
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : () => {};
  const warnings = [];

  const { pcbUuid, boardName } = await ensurePcbActive(eda, options.pcbUuid, options);
  onProgress({ stage: 'open', done: 0, total: 1, message: `已就绪 PCB：${boardName}` });

  // Primary path: getInteractiveBomFile('board')
  const manufacture = eda && eda.pcb_ManufactureData;
  if (manufacture && typeof manufacture.getInteractiveBomFile === 'function') {
    try {
      onProgress({ stage: 'ibom_html', done: 0, total: 1, message: '正在导出交互式 iBOM HTML...' });
      const file = await withTimeout(
        manufacture.getInteractiveBomFile('board'),
        timeoutMs,
        'pcb_ManufactureData.getInteractiveBomFile',
      );
      if (file) {
        const html = typeof file === 'string' ? file : await fileToText(file);
        const parsed = parseInteractiveBomHtml(html, { boardName, pcbUuid });
        onProgress({ stage: 'ibom_html', done: 1, total: 1, message: 'iBOM HTML 解析完成' });
        return {
          pcb: { uuid: pcbUuid, name: boardName },
          ibom: parsed.ibom,
          bomRows: parsed.bomRows,
          meta: parsed.meta,
          source: 'eda_ibom_html',
          warnings,
        };
      }
      warnings.push('getInteractiveBomFile 返回空内容，已切换原语 API 读取');
    } catch (error) {
      warnings.push('getInteractiveBomFile 不可用或解析失败，已切换原语 API 读取：' + clean(error && error.message));
    }
  } else {
    warnings.push('当前 EDA 无 getInteractiveBomFile 接口，使用原语 API 读取');
  }

  // Fallback path: PCB Primitive API
  const fallback = await readViaPrimitiveApi(eda, { pcbUuid, boardName }, options);
  return {
    pcb: { uuid: pcbUuid, name: boardName },
    ibom: fallback.ibom,
    bomRows: fallback.bomRows,
    meta: fallback.meta,
    source: 'eda_pcb_api',
    warnings,
  };
}
