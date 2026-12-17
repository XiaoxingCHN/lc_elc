/**
 * Pure static parser for EasyEDA Pro Interactive BOM HTML (EasyEDA-sandbox safe).
 *
 * - Brace-depth JSON extraction for window.files.bom_merge & window.files.web
 * - Static scan only; never executes embedded scripts or host URL constructors
 * - Emits ibom_json v1 matching src/odoo/addons/lab_workflow/tools/ibom_schema.py
 * - Sanitizes optional top/bottom SVG surfaces with strict tag/attribute allowlists
 * - Drops surfaces first when serialized payload exceeds 2 MB; throws clearly if still oversized
 */

import {
  computeBounds,
  discretizePolygonSource,
  polygonArea,
  roundCoord,
  sampleArcPoints,
  sampleCirclePoints,
  sampleRectPoints,
  stitchOutlineSegments,
} from './polygon.js';

export const IBOM_SCHEMA_VERSION = 1;
export const IBOM_MAX_JSON_BYTES = 2 * 1024 * 1024;
export const IBOM_MAX_COMPONENTS = 5000;
export const IBOM_MAX_PADS = 50000;

const ALLOWED_SVG_TAGS = new Set([
  'svg', 'g', 'path', 'circle', 'rect', 'polygon', 'polyline', 'line',
]);

const ALLOWED_SVG_ATTRS = new Set([
  'viewBox', 'width', 'height',
  'd', 'fill', 'fill-rule', 'fill-opacity',
  'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-opacity',
  'cx', 'cy', 'r', 'x', 'y', 'rx', 'ry',
  'points', 'x1', 'y1', 'x2', 'y2',
  'transform', 'opacity', 'class',
]);

const BLOCKED_SVG_TAGS = new Set(['script', 'foreignobject', 'style', 'iframe', 'object', 'embed']);
const TRANSFORM_FN_RE = /^[a-zA-Z0-9\s,.\-+()]*$/;
const TRANSFORM_CALL_RE = /([a-zA-Z_][a-zA-Z0-9_-]*)\s*\(/g;
const ALLOWED_TRANSFORM_FNS = new Set(['matrix', 'translate', 'scale', 'rotate', 'skewX', 'skewY']);

export function utf8ByteLength(text) {
  const s = String(text || '');
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(s).length;
  }
  let bytes = 0;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code <= 0x7f) bytes += 1;
    else if (code <= 0x7ff) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else bytes += 3;
  }
  return bytes;
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function scanBalancedBlock(text, startIdx) {
  const openChar = text[startIdx];
  const closeChar = openChar === '{' ? '}' : openChar === '[' ? ']' : null;
  if (!closeChar) return null;

  let depth = 0;
  let quote = null;
  let escaped = false;

  for (let i = startIdx; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === openChar) depth += 1;
    else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) {
        return text.slice(startIdx, i + 1);
      }
    }
  }
  return null;
}

function scanQuotedLiteral(text, startIdx) {
  const quote = text[startIdx];
  if (quote !== '"' && quote !== "'") return null;
  let escaped = false;
  for (let i = startIdx + 1; i < text.length; i++) {
    const ch = text[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === quote) {
      return text.slice(startIdx, i + 1);
    }
  }
  return null;
}

/**
 * Extract a static JSON literal assigned to any of `patterns` (e.g. "window.files.bom_merge")
 * via brace-depth scanning + JSON.parse() without dynamic script execution.
 */
export function extractAssignedJson(html, keyName) {
  if (typeof html !== 'string' || !html) return null;
  const escapedKey = escapeRegExp(keyName);
  const patterns = [
    new RegExp(`window\\s*\\.\\s*files\\s*\\.\\s*${escapedKey}\\s*=`, 'g'),
    new RegExp(`window\\s*\\.\\s*files\\s*\\[\\s*['"]${escapedKey}['"]\\s*\\]\\s*=`, 'g'),
    new RegExp(`(?:const|let|var)\\s+${escapedKey}\\s*=`, 'g'),
    new RegExp(`(?:^|[\\s,{])${escapedKey}\\s*:`, 'gm'),
  ];

  for (const re of patterns) {
    re.lastIndex = 0;
    let match;
    while ((match = re.exec(html)) !== null) {
      let idx = match.index + match[0].length;
      while (idx < html.length && /\s/.test(html[idx])) idx += 1;

      // Handle optional JSON.parse("...") wrapper
      let unwrappedParse = false;
      if (html.startsWith('JSON.parse(', idx)) {
        idx += 'JSON.parse('.length;
        while (idx < html.length && /\s/.test(html[idx])) idx += 1;
        unwrappedParse = true;
      }

      const ch = html[idx];
      if (ch === '{' || ch === '[') {
        const block = scanBalancedBlock(html, idx);
        if (!block) continue;
        try {
          return JSON.parse(block);
        } catch {
          continue;
        }
      }

      if (ch === '"' || ch === "'") {
        const lit = scanQuotedLiteral(html, idx);
        if (!lit) continue;
        try {
          // Convert single-quoted JS string if needed before JSON.parse
          const jsonStr = ch === '"'
            ? lit
            : '"' + lit.slice(1, -1).replace(/\\'/g, "'").replace(/"/g, '\\"') + '"';
          const decoded = JSON.parse(jsonStr);
          if (typeof decoded === 'string') {
            return JSON.parse(decoded);
          }
          if (unwrappedParse && decoded && typeof decoded === 'object') {
            return decoded;
          }
        } catch {
          continue;
        }
      }
    }
  }
  return null;
}

function escapeXmlAttr(value) {
  return String(value)
    .replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sanitizeSvgAttr(name, rawValue) {
  const lower = name.toLowerCase();
  if (lower.startsWith('on') || lower === 'style' || lower === 'href' || lower === 'xlink:href') {
    return null;
  }
  let matchedKey = null;
  for (const allowed of ALLOWED_SVG_ATTRS) {
    if (allowed.toLowerCase() === lower) {
      matchedKey = allowed;
      break;
    }
  }
  if (!matchedKey) return null;

  const val = String(rawValue == null ? '' : rawValue).trim();
  const valLower = val.toLowerCase();
  if (
    valLower.includes('javascript:')
    || valLower.includes('data:')
    || valLower.includes('url(')
  ) {
    return null;
  }
  if (matchedKey === 'transform') {
    if (!TRANSFORM_FN_RE.test(val)) return null;
    TRANSFORM_CALL_RE.lastIndex = 0;
    let fnMatch;
    while ((fnMatch = TRANSFORM_CALL_RE.exec(val)) !== null) {
      if (!ALLOWED_TRANSFORM_FNS.has(fnMatch[1])) return null;
    }
  }
  return { name: matchedKey, value: val };
}

function parseSvgAttributes(attrText) {
  const attrs = [];
  const attrRe = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = attrRe.exec(attrText)) !== null) {
    const rawVal = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] || '';
    const clean = sanitizeSvgAttr(m[1], rawVal);
    if (clean) attrs.push(clean);
  }
  return attrs;
}

/**
 * Strip disallowed tags/attributes from raw SVG string so output always passes
 * ibom_schema.py XML + SVG whitelist validation.
 */
export function sanitizeSvg(rawSvg) {
  if (typeof rawSvg !== 'string') return null;
  let text = rawSvg.trim();
  if (!text) return null;
  // Strip XML/DOCTYPE/PI prologs and comments
  text = text
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<!ENTITY[\s\S]*?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();
  const rootStart = text.search(/<svg\b/i);
  if (rootStart === -1) return null;
  text = text.slice(rootStart);

  const tagRe = /<\/?([a-zA-Z][a-zA-Z0-9:_-]*)([^>]*)>/g;
  const out = [];
  const openStack = [];
  let skipDepth = 0;
  let rootSeen = false;
  let rootClosed = false;
  let match;

  while ((match = tagRe.exec(text)) !== null) {
    if (rootClosed) break;
    const full = match[0];
    const isClose = full.startsWith('</');
    const isSelfClose = !isClose && full.endsWith('/>');
    const rawTag = match[1];
    const localTag = (rawTag.includes(':') ? rawTag.split(':').pop() : rawTag).toLowerCase();

    if (isClose) {
      if (skipDepth > 0) {
        if (BLOCKED_SVG_TAGS.has(localTag) || !ALLOWED_SVG_TAGS.has(localTag)) {
          skipDepth -= 1;
        }
        continue;
      }
      if (openStack.length && openStack[openStack.length - 1] === localTag) {
        openStack.pop();
        out.push(`</${localTag}>`);
        if (openStack.length === 0 && rootSeen) rootClosed = true;
      }
      continue;
    }

    if (skipDepth > 0) {
      if (!isSelfClose) skipDepth += 1;
      continue;
    }

    if (BLOCKED_SVG_TAGS.has(localTag) || !ALLOWED_SVG_TAGS.has(localTag)) {
      if (!isSelfClose) skipDepth = 1;
      continue;
    }

    if (!rootSeen) {
      if (localTag !== 'svg') continue;
      rootSeen = true;
    } else if (localTag === 'svg') {
      // Nested <svg> disallowed by root-only schema expectations; treat as <g> or skip
      if (!isSelfClose) skipDepth = 1;
      continue;
    }

    const rawAttrs = isSelfClose ? match[2].slice(0, -1) : match[2];
    const attrs = parseSvgAttributes(rawAttrs);
    const attrStr = attrs.map((a) => ` ${a.name}="${escapeXmlAttr(a.value)}"`).join('');

    if (isSelfClose) {
      out.push(`<${localTag}${attrStr}/>`);
      if (openStack.length === 0 && rootSeen) rootClosed = true;
    } else {
      out.push(`<${localTag}${attrStr}>`);
      openStack.push(localTag);
    }
  }

  while (openStack.length) {
    out.push(`</${openStack.pop()}>`);
  }

  if (!rootSeen || out.length === 0) return null;
  return out.join('');
}

function unitScaleFromMeta(meta) {
  const unit = String(
    (meta && (meta.unit || meta.units || meta.coordUnit)) || 'mm',
  ).trim().toLowerCase();
  if (unit === 'mil' || unit === 'mils') return 0.0254;
  if (unit === '10mil') return 0.254;
  if (unit === 'inch' || unit === 'in') return 25.4;
  return 1;
}

export function normalizeLcscCode(raw) {
  const text = String(raw || '').trim().toUpperCase();
  if (!text) return '';
  const m = text.match(/C\d{4,}/);
  return m ? m[0] : '';
}

function normalizeComponentLayer(raw) {
  const text = String(raw == null ? '' : raw).trim().toLowerCase();
  if (text === 'b' || text === 'bottom' || text === 'bot' || text === '2' || text === 'back') {
    return 'bottom';
  }
  return 'top';
}

function normalizePadLayer(rawLayers, fallbackCompLayer) {
  if (Array.isArray(rawLayers)) {
    const norm = rawLayers.map((l) => String(l).trim().toLowerCase());
    const hasTop = norm.some((l) => l === 'f' || l === 'top' || l === '1' || l === 'front');
    const hasBot = norm.some((l) => l === 'b' || l === 'bottom' || l === '2' || l === 'back');
    if (hasTop && hasBot) return 'multi';
    if (hasBot) return 'bottom';
    if (hasTop) return 'top';
  }
  const text = String(rawLayers == null ? '' : rawLayers).trim().toLowerCase();
  if (text === 'multi' || text === 'all' || text === '12' || text === 'both') return 'multi';
  if (text === 'b' || text === 'bottom' || text === '2' || text === 'back') return 'bottom';
  if (text === 'f' || text === 'top' || text === '1' || text === 'front') return 'top';
  return fallbackCompLayer === 'bottom' ? 'bottom' : 'top';
}

function normalizePadShape(rawShape) {
  const text = String(rawShape == null ? '' : rawShape).trim().toLowerCase();
  if (text === 'oval' || text === 'oblong') return 'oval';
  if (text === 'ellipse' || text === 'circle' || text === 'round') return 'ellipse';
  if (text === 'polygon' || text === 'custom' || text === 'poly') return 'polygon';
  return 'rect';
}

function parseSvgPathToPoints(svgpath, scale = 1, originX = 0, originY = 0, yFlip = 1) {
  if (typeof svgpath !== 'string' || !svgpath.trim()) return [];
  const tokens = svgpath.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) || [];
  const pts = [];
  let cmd = '';
  let i = 0;
  let cx = 0;
  let cy = 0;
  const num = (idx) => Number(tokens[idx]);

  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) {
      cmd = tokens[i];
      i += 1;
      if (cmd === 'Z' || cmd === 'z') continue;
    }
    if (cmd === 'M' || cmd === 'L') {
      const x = num(i);
      const y = num(i + 1);
      if (!Number.isFinite(x) || !Number.isFinite(y)) break;
      cx = x;
      cy = y;
      pts.push([roundCoord((cx - originX) * scale), roundCoord((cy - originY) * scale * yFlip)]);
      i += 2;
      if (cmd === 'M') cmd = 'L';
    } else if (cmd === 'm' || cmd === 'l') {
      const dx = num(i);
      const dy = num(i + 1);
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) break;
      cx += dx;
      cy += dy;
      pts.push([roundCoord((cx - originX) * scale), roundCoord((cy - originY) * scale * yFlip)]);
      i += 2;
      if (cmd === 'm') cmd = 'l';
    } else if (cmd === 'H') {
      const x = num(i);
      if (!Number.isFinite(x)) break;
      cx = x;
      pts.push([roundCoord((cx - originX) * scale), roundCoord((cy - originY) * scale * yFlip)]);
      i += 1;
    } else if (cmd === 'V') {
      const y = num(i);
      if (!Number.isFinite(y)) break;
      cy = y;
      pts.push([roundCoord((cx - originX) * scale), roundCoord((cy - originY) * scale * yFlip)]);
      i += 1;
    } else {
      i += 1;
    }
  }
  return pts;
}

function buildBomLookup(bomMerge) {
  const byRef = new Map();
  const bomRows = [];

  const registerRow = (row) => {
    if (!row || typeof row !== 'object') return;
    const refs = Array.isArray(row.designators)
      ? row.designators
      : Array.isArray(row.refs)
        ? row.refs
        : String(row.designator || row.refs || row.ref || '')
          .split(/[,\s;]+/)
          .filter(Boolean);

    const value = String(row.value || row.val || row.comment || '').trim();
    const footprint = String(row.footprint || row.package || row.pkg || '').trim();
    const lcscCode = normalizeLcscCode(
      row.lcsc_code || row.lcsc || row.supplierId || row.supplierPart || row['Supplier Part'] || row['LCSC'] || '',
    );
    const manufacturer = String(row.manufacturer || row.mfg || row['Manufacturer'] || '').trim();
    const mpn = String(row.mpn || row.manufacturerPart || row['Manufacturer Part'] || '').trim();
    const name = String(row.name || value || mpn || lcscCode || '').trim();
    const qty = Number(row.quantity || row.qty || refs.length || 1) || refs.length || 1;

    for (const ref of refs) {
      const key = String(ref).trim();
      if (!key) continue;
      byRef.set(key, { value, footprint, lcscCode, manufacturer, mpn, name });
    }

    if (refs.length || lcscCode || value) {
      bomRows.push({
        name: name || value || footprint || 'Device',
        value,
        footprint,
        lcsc_code: lcscCode,
        manufacturer,
        mpn,
        quantity: qty,
        designators: refs,
      });
    }
  };

  const lists = [
    bomMerge && bomMerge.bom_rows,
    bomMerge && bomMerge.bomList,
    bomMerge && bomMerge.rows,
    bomMerge && bomMerge.parts,
    bomMerge && Array.isArray(bomMerge.bom) ? bomMerge.bom : null,
    bomMerge && bomMerge.bom && Array.isArray(bomMerge.bom.both) ? bomMerge.bom.both : null,
    bomMerge && bomMerge.bom && Array.isArray(bomMerge.bom.F) ? bomMerge.bom.F : null,
    bomMerge && bomMerge.bom && Array.isArray(bomMerge.bom.B) ? bomMerge.bom.B : null,
  ];

  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      // InteractiveHtmlBom stores bom.both rows as [qty, val, footprint, refs, extra]
      if (Array.isArray(entry)) {
        const qty = Number(entry[0]) || 1;
        const val = String(entry[1] || '').trim();
        const fp = String(entry[2] || '').trim();
        const rawRefs = Array.isArray(entry[3]) ? entry[3] : [];
        const refs = rawRefs.map((r) => (Array.isArray(r) ? r[0] : r)).filter(Boolean);
        const extra = entry[4] && typeof entry[4] === 'object' ? entry[4] : {};
        registerRow({
          quantity: qty,
          value: val,
          footprint: fp,
          designators: refs,
          lcsc_code: extra.lcsc || extra.lcsc_code || extra['Supplier Part'] || extra['LCSC'],
          mpn: extra.mpn || extra['Manufacturer Part'],
          manufacturer: extra.manufacturer || extra['Manufacturer'],
        });
      } else {
        registerRow(entry);
      }
    }
  }

  return { byRef, bomRows };
}

function extractEdges(pcbdata, scale, yFlip) {
  const rawEdges = (pcbdata && (pcbdata.outline || pcbdata.edges || pcbdata.boardOutline)) || [];
  if (!Array.isArray(rawEdges) || !rawEdges.length) return [];

  // Already rings of [x, y]
  if (Array.isArray(rawEdges[0]) && Array.isArray(rawEdges[0][0])) {
    return rawEdges
      .map((ring) => ring.map((pt) => [roundCoord(pt[0] * scale), roundCoord(pt[1] * scale * yFlip)]))
      .filter((ring) => ring.length >= 3 && polygonArea(ring) > 1e-8);
  }

  const segments = [];
  for (const edge of rawEdges) {
    if (!edge) continue;
    if (Array.isArray(edge)) {
      const pts = discretizePolygonSource(edge).map(([x, y]) => [x * scale, y * scale * yFlip]);
      if (pts.length >= 2) segments.push(pts);
      continue;
    }
    if (typeof edge !== 'object') continue;
    const type = String(edge.type || '').toLowerCase();
    if (type === 'segment' && Array.isArray(edge.start) && Array.isArray(edge.end)) {
      segments.push([
        [edge.start[0] * scale, edge.start[1] * scale * yFlip],
        [edge.end[0] * scale, edge.end[1] * scale * yFlip],
      ]);
    } else if (type === 'arc' && Array.isArray(edge.start) && Array.isArray(edge.end)) {
      const pts = sampleArcPoints(
        [edge.start[0] * scale, edge.start[1] * scale * yFlip],
        edge.angle !== undefined ? edge.angle * yFlip : ((edge.endangle || 0) - (edge.startangle || 0)) * yFlip,
        [edge.end[0] * scale, edge.end[1] * scale * yFlip],
      );
      segments.push([[edge.start[0] * scale, edge.start[1] * scale * yFlip], ...pts]);
    } else if (type === 'circle' && Array.isArray(edge.start) && Number.isFinite(Number(edge.radius))) {
      segments.push(sampleCirclePoints(edge.start[0] * scale, edge.start[1] * scale * yFlip, Number(edge.radius) * scale));
    } else if (type === 'rect' && Array.isArray(edge.start) && Array.isArray(edge.end)) {
      const x0 = Math.min(edge.start[0], edge.end[0]) * scale;
      const y0 = Math.min(edge.start[1] * yFlip, edge.end[1] * yFlip) * scale;
      const w = Math.abs(edge.end[0] - edge.start[0]) * scale;
      const h = Math.abs(edge.end[1] - edge.start[1]) * scale;
      segments.push(sampleRectPoints(x0, y0, w, h));
    } else if (Array.isArray(edge.points)) {
      segments.push(edge.points.map((p) => [p[0] * scale, p[1] * scale * yFlip]));
    } else if (typeof edge.svgpath === 'string') {
      const pts = parseSvgPathToPoints(edge.svgpath, scale, 0, 0, yFlip);
      if (pts.length >= 2) segments.push(pts);
    }
  }

  return stitchOutlineSegments(segments).map((ring) =>
    ring.map(([x, y]) => [roundCoord(x), roundCoord(y)]),
  );
}

function extractPad(rawPad, compLayer, scale, yFlip) {
  if (!rawPad || typeof rawPad !== 'object') return null;
  const pos = Array.isArray(rawPad.pos) ? rawPad.pos : [rawPad.x ?? 0, rawPad.y ?? 0];
  const px = roundCoord((Number(pos[0]) || 0) * scale);
  const py = roundCoord((Number(pos[1]) || 0) * scale * yFlip);

  const size = Array.isArray(rawPad.size) ? rawPad.size : [rawPad.width ?? 0, rawPad.height ?? 0];
  let width = roundCoord(Math.max(0, (Number(size[0]) || 0) * scale));
  let height = roundCoord(Math.max(0, (Number(size[1]) || 0) * scale));

  let shape = normalizePadShape(rawPad.shape);
  let points;
  if (Array.isArray(rawPad.points) && rawPad.points.length >= 3) {
    points = rawPad.points.map((p) => [roundCoord(p[0] * scale), roundCoord(p[1] * scale * yFlip)]);
    shape = 'polygon';
  } else if (Array.isArray(rawPad.polygons) && rawPad.polygons.length && Array.isArray(rawPad.polygons[0])) {
    const poly = rawPad.polygons[0];
    if (poly.length >= 3) {
      points = poly.map((p) => [roundCoord((p[0] * scale) - px), roundCoord((p[1] * scale * yFlip) - py)]);
      shape = 'polygon';
    }
  } else if (shape === 'polygon' && typeof rawPad.svgpath === 'string') {
    const pts = parseSvgPathToPoints(rawPad.svgpath, scale, pos[0] || 0, pos[1] || 0, yFlip);
    if (pts.length >= 3) points = pts;
    else shape = 'rect';
  }

  let hole = 0;
  if (Array.isArray(rawPad.drillsize) && rawPad.drillsize.length) {
    hole = roundCoord(Math.max(0, Number(rawPad.drillsize[0]) || 0) * scale);
  } else if (Number.isFinite(Number(rawPad.hole))) {
    hole = roundCoord(Math.max(0, Number(rawPad.hole) * scale));
  }

  if (shape === 'polygon' && (!points || points.length < 3)) {
    shape = 'rect';
  }
  if (shape !== 'polygon' && width === 0 && height === 0) {
    width = 0.5;
    height = 0.5;
  }

  const layer = normalizePadLayer(rawPad.layers || rawPad.layer, compLayer);
  const rotation = roundCoord((Number(rawPad.angle ?? rawPad.rotation ?? 0) || 0) * yFlip);

  const pad = {
    x: px,
    y: py,
    width,
    height,
    shape,
    rotation,
    layer,
    hole,
  };
  if (points && points.length >= 3) {
    pad.points = points;
  }
  return pad;
}

function extractSurfaces(bomMerge, webData) {
  const candidates = [webData, bomMerge && bomMerge.surfaces, bomMerge];
  let rawTop = null;
  let rawBottom = null;

  for (const src of candidates) {
    if (!src || typeof src !== 'object') continue;
    rawTop = rawTop || src.top_svg || src.topSvg || (src.svg && src.svg.top) || src.F || (src.top && src.top.svg);
    rawBottom = rawBottom || src.bottom_svg || src.bottomSvg || (src.svg && src.svg.bottom) || src.B || (src.bottom && src.bottom.svg);
  }

  const topSvg = sanitizeSvg(rawTop);
  const bottomSvg = sanitizeSvg(rawBottom);
  if (!topSvg && !bottomSvg) return undefined;
  const surfaces = {};
  if (topSvg) surfaces.top_svg = topSvg;
  if (bottomSvg) surfaces.bottom_svg = bottomSvg;
  return surfaces;
}

export function enforceIbomLimits(ibom) {
  if (!ibom || typeof ibom !== 'object') {
    throw new Error('iBOM 数据为空');
  }
  const compCount = Array.isArray(ibom.components) ? ibom.components.length : 0;
  if (compCount > IBOM_MAX_COMPONENTS) {
    throw new Error(`单板器件数量（${compCount}）超过上限 ${IBOM_MAX_COMPONENTS}`);
  }
  let padCount = 0;
  for (const comp of ibom.components || []) {
    padCount += Array.isArray(comp.pads) ? comp.pads.length : 0;
  }
  if (padCount > IBOM_MAX_PADS) {
    throw new Error(`单板焊盘总数（${padCount}）超过上限 ${IBOM_MAX_PADS}`);
  }

  let json = JSON.stringify(ibom);
  let bytes = utf8ByteLength(json);
  let surfacesDropped = false;

  if (bytes > IBOM_MAX_JSON_BYTES && ibom.surfaces) {
    const stripped = { ...ibom };
    delete stripped.surfaces;
    const strippedJson = JSON.stringify(stripped);
    const strippedBytes = utf8ByteLength(strippedJson);
    if (strippedBytes <= IBOM_MAX_JSON_BYTES) {
      return {
        ibom: stripped,
        byteLength: strippedBytes,
        surfacesDropped: true,
      };
    }
    throw new Error(
      `iBOM 数据在移除 SVG 表面层后仍超出 2 MB 上限（${strippedBytes} B），请精简板图`,
    );
  }

  if (bytes > IBOM_MAX_JSON_BYTES) {
    throw new Error(`iBOM 数据超出 2 MB 上限（${bytes} B）`);
  }

  return { ibom, byteLength: bytes, surfacesDropped };
}

/**
 * Parse EasyEDA Pro interactive BOM HTML into ibom_json v1 + optional bomRows.
 */
export function parseInteractiveBomHtml(html, meta = {}) {
  if (typeof html !== 'string' || !html.trim()) {
    throw new Error('iBOM HTML 内容为空');
  }

  const bomMerge = extractAssignedJson(html, 'bom_merge')
    || extractAssignedJson(html, 'pcbdata');
  const webData = extractAssignedJson(html, 'web');

  if (!bomMerge || typeof bomMerge !== 'object') {
    throw new Error('未在 iBOM HTML 中找到有效的 window.files.bom_merge 数据');
  }

  const pcbdata = (bomMerge.pcbdata && typeof bomMerge.pcbdata === 'object') ? bomMerge.pcbdata : bomMerge;
  const scale = unitScaleFromMeta(pcbdata);
  const yFlip = pcbdata.y_down === true || pcbdata.yDown === true ? -1 : 1;

  const { byRef, bomRows } = buildBomLookup(bomMerge);
  const rawComps = pcbdata.components || pcbdata.footprints || pcbdata.modules || [];
  if (!Array.isArray(rawComps)) {
    throw new Error('iBOM HTML 中的器件数组格式无效');
  }

  const outline = extractEdges(pcbdata, scale, yFlip);
  const components = [];
  const allPointsForBounds = [];

  for (const ring of outline) {
    for (const pt of ring) allPointsForBounds.push(pt);
  }

  for (const raw of rawComps) {
    if (!raw || typeof raw !== 'object') continue;
    const designator = String(raw.designator || raw.ref || raw.name || '').trim();
    if (!designator) continue;

    const layer = normalizeComponentLayer(raw.layer);
    const bboxPos = raw.bbox && Array.isArray(raw.bbox.pos) ? raw.bbox.pos : null;
    const rawPos = Array.isArray(raw.pos) ? raw.pos : bboxPos || [raw.x ?? 0, raw.y ?? 0];
    const x = roundCoord((Number(rawPos[0]) || 0) * scale);
    const y = roundCoord((Number(rawPos[1]) || 0) * scale * yFlip);
    const rotation = roundCoord((Number(raw.rotation ?? raw.angle ?? (raw.bbox && raw.bbox.angle) ?? 0) || 0) * yFlip);

    const bomMeta = byRef.get(designator) || {};
    const footprint = String(raw.footprint || raw.package || bomMeta.footprint || '').trim() || undefined;
    const value = String(raw.value || raw.val || bomMeta.value || '').trim() || undefined;
    const lcscCode = normalizeLcscCode(raw.lcsc_code || raw.lcsc || bomMeta.lcscCode || '') || undefined;

    const pads = [];
    for (const rawPad of raw.pads || []) {
      const pad = extractPad(rawPad, layer, scale, yFlip);
      if (pad) {
        pads.push(pad);
        allPointsForBounds.push([pad.x, pad.y]);
      }
    }
    allPointsForBounds.push([x, y]);

    const compObj = {
      designator,
      layer,
      x,
      y,
      rotation,
      pads,
    };
    if (footprint) compObj.footprint = footprint;
    if (value) compObj.value = value;
    if (lcscCode) compObj.lcsc_code = lcscCode;
    components.push(compObj);
  }

  let bounds;
  if (outline.length) {
    bounds = computeBounds(outline);
  } else if (pcbdata.edges_bbox && typeof pcbdata.edges_bbox === 'object') {
    const eb = pcbdata.edges_bbox;
    const xs = [Number(eb.minx) * scale, Number(eb.maxx) * scale].filter(Number.isFinite);
    const ys = [Number(eb.miny) * scale * yFlip, Number(eb.maxy) * scale * yFlip].filter(Number.isFinite);
    bounds = xs.length === 2 && ys.length === 2
      ? {
          min_x: roundCoord(Math.min(...xs)),
          min_y: roundCoord(Math.min(...ys)),
          max_x: roundCoord(Math.max(...xs)),
          max_y: roundCoord(Math.max(...ys)),
        }
      : computeBounds(allPointsForBounds);
  } else {
    bounds = computeBounds(allPointsForBounds);
  }

  const source = {
    kind: 'eda_ibom_html',
    exported_at: meta.exportedAt || new Date().toISOString(),
  };
  if (meta.boardName) source.board_name = String(meta.boardName).slice(0, 200);
  if (meta.pcbUuid) source.pcb_uuid = String(meta.pcbUuid).slice(0, 200);

  const surfaces = extractSurfaces(bomMerge, webData);

  const rawIbom = {
    schema_version: IBOM_SCHEMA_VERSION,
    unit: 'mm',
    y_up: true,
    source,
    bounds,
    outline,
    components,
  };
  if (surfaces) rawIbom.surfaces = surfaces;

  const { ibom, byteLength, surfacesDropped } = enforceIbomLimits(rawIbom);

  return {
    ibom,
    bomRows,
    meta: {
      byteLength,
      surfacesDropped,
      componentCount: ibom.components.length,
      outlineCount: ibom.outline.length,
    },
  };
}
