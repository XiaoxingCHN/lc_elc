/* ==========================================================================
 * 嘉立创交互式 BOM（iBOM）HTML 纯静态解析器（browser + Node UMD）
 * --------------------------------------------------------------------------
 * 安全边界：
 *   * 绝不使用 eval()、new Function()、innerHTML 或 document.write()；
 *   * 仅用纯字符状态机扫描 <script> 内的 window.files.bom_merge 与
 *     window.files.web 赋值，再通过 JSON.parse 解析（带原型污染防护）；
 *   * 产出严格符合 lab_workflow/tools/ibom_schema.py 的 ibom_json v1，
 *     默认体量上限 2 MB（超限时优先省略 surfaces 铜皮/丝印底图并告警）。
 * ========================================================================== */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LC_IBOM_PARSER = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
  'use strict';

  var MAX_JSON_BYTES = 2 * 1024 * 1024;
  var MAX_RAW_HTML_BYTES = 32 * 1024 * 1024;
  var MAX_COMPONENTS = 5000;
  var MAX_PADS = 50000;
  var COORD_FACTOR = 10000;

  var LCSC_RE = /^C0*([0-9]+)$/i;

  function roundCoord(value) {
    var num = Number(value);
    if (!isFinite(num)) return 0;
    var r = Math.round(num * COORD_FACTOR) / COORD_FACTOR;
    return r === 0 ? 0 : r;
  }

  function finiteNum(value, fallback) {
    if (typeof value === 'boolean' || value === null || value === undefined || value === '') {
      return fallback;
    }
    var num = Number(value);
    return isFinite(num) ? num : fallback;
  }

  function utf8ByteLength(str) {
    if (typeof Buffer !== 'undefined' && typeof Buffer.byteLength === 'function') {
      return Buffer.byteLength(str, 'utf8');
    }
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(str).length;
    }
    return unescape(encodeURIComponent(str)).length;
  }

  function cleanText(value, maxLen) {
    if (value === null || value === undefined) return null;
    var s = String(value).trim();
    if (!s) return null;
    if (maxLen && s.length > maxLen) s = s.slice(0, maxLen);
    return s;
  }

  function normalizeLcscCode(value) {
    if (value === null || value === undefined) return null;
    var text = String(value).trim().toUpperCase().replace(/\s+/g, '');
    if (!text) return null;
    var m = LCSC_RE.exec(text);
    if (!m) return null;
    return 'C' + m[1];
  }

  function extractLcscFromText(value) {
    if (!value) return null;
    var text = String(value).trim();
    var direct = normalizeLcscCode(text);
    if (direct) return direct;
    var match = /\b(C0*[1-9][0-9]{2,})\b/i.exec(text);
    return match ? normalizeLcscCode(match[1]) : null;
  }

  /** 递归清理原型污染键。 */
  function stripUnsafeKeys(val, depth) {
    if (depth > 48) return null;
    if (val === null || typeof val !== 'object') return val;
    if (Array.isArray(val)) {
      var arr = [];
      for (var i = 0; i < val.length; i += 1) {
        arr.push(stripUnsafeKeys(val[i], depth + 1));
      }
      return arr;
    }
    var out = Object.create(null);
    var keys = Object.keys(val);
    for (var j = 0; j < keys.length; j += 1) {
      var k = keys[j];
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      out[k] = stripUnsafeKeys(val[k], depth + 1);
    }
    return out;
  }

  /** 把单对象转为普通 Object，避免 Object.create(null) 在部分宿主序列化异常。 */
  function toPlainObject(val) {
    if (val === null || typeof val !== 'object') return val;
    if (Array.isArray(val)) {
      return val.map(toPlainObject);
    }
    var out = {};
    var keys = Object.keys(val);
    for (var i = 0; i < keys.length; i += 1) {
      var k = keys[i];
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      out[k] = toPlainObject(val[k]);
    }
    return out;
  }

  function safeJsonParse(raw) {
    var parsed = JSON.parse(raw);
    return toPlainObject(stripUnsafeKeys(parsed, 0));
  }

  /** 去掉 JSON 字符串外部的尾逗号（仅在 JSON.parse 失败时使用，不动字符串字面量内部）。 */
  function stripTrailingCommasOutsideStrings(src) {
    var out = [];
    var inStr = false;
    var quote = '';
    var escaped = false;
    for (var i = 0; i < src.length; i += 1) {
      var ch = src.charAt(i);
      if (inStr) {
        out.push(ch);
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === quote) {
          inStr = false;
        }
        continue;
      }
      if (ch === '"' || ch === "'") {
        inStr = true;
        quote = ch;
        out.push(ch);
        continue;
      }
      if (ch === ',') {
        var k = i + 1;
        while (k < src.length && /\s/.test(src.charAt(k))) k += 1;
        var next = src.charAt(k);
        if (next === '}' || next === ']') {
          continue;
        }
      }
      out.push(ch);
    }
    return out.join('');
  }

  /** 提取全部 <script>...</script> 文本内容（纯文本扫描，绝不建 DOM）。 */
  function extractScriptBlocks(html) {
    var blocks = [];
    var lower = html.toLowerCase();
    var pos = 0;
    while (pos < html.length) {
      var openIdx = lower.indexOf('<script', pos);
      if (openIdx === -1) break;
      var tagEnd = html.indexOf('>', openIdx);
      if (tagEnd === -1) break;
      var tagHeader = lower.slice(openIdx, tagEnd + 1);
      // 跳过外部 src 引用脚本的空体
      var closeIdx = lower.indexOf('</script', tagEnd + 1);
      if (closeIdx === -1) break;
      if (tagHeader.indexOf('src=') === -1) {
        blocks.push(html.slice(tagEnd + 1, closeIdx));
      }
      var closeEnd = html.indexOf('>', closeIdx);
      pos = closeEnd === -1 ? closeIdx + 9 : closeEnd + 1;
    }
    return blocks;
  }

  function skipWsAndComments(src, index) {
    var i = index;
    while (i < src.length) {
      var ch = src.charAt(i);
      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
        i += 1;
        continue;
      }
      if (ch === '/' && src.charAt(i + 1) === '/') {
        i += 2;
        while (i < src.length && src.charAt(i) !== '\n') i += 1;
        continue;
      }
      if (ch === '/' && src.charAt(i + 1) === '*') {
        var end = src.indexOf('*/', i + 2);
        i = end === -1 ? src.length : end + 2;
        continue;
      }
      break;
    }
    return i;
  }

  function scanStringLiteral(src, startIdx) {
    var quote = src.charAt(startIdx);
    var i = startIdx + 1;
    var escaped = false;
    while (i < src.length) {
      var ch = src.charAt(i);
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === quote) {
        return { end: i + 1, raw: src.slice(startIdx, i + 1), quote: quote };
      }
      i += 1;
    }
    return null;
  }

  /** 把单引号 JS 字符串字面量安全转为普通字符串（不借助 eval）。 */
  function decodeStringLiteral(lit) {
    if (!lit || lit.length < 2) return '';
    if (lit.charAt(0) === '"') {
      return JSON.parse(lit);
    }
    // 单引号字面量：先去掉首尾单引号，转义内部未转义的双引号后交给 JSON.parse
    var inner = lit.slice(1, -1);
    var buf = [];
    for (var i = 0; i < inner.length; i += 1) {
      var ch = inner.charAt(i);
      if (ch === '\\' && i + 1 < inner.length) {
        var next = inner.charAt(i + 1);
        if (next === "'") {
          buf.push("'");
          i += 1;
          continue;
        }
        buf.push(ch, next);
        i += 1;
        continue;
      }
      if (ch === '"') {
        buf.push('\\"');
      } else {
        buf.push(ch);
      }
    }
    return JSON.parse('"' + buf.join('') + '"');
  }

  /** 使用大括号/中括号深度状态机扫描平衡的 JSON 值（支持字符串、转义与嵌套）。 */
  function scanBalancedContainer(src, startIdx) {
    var openCh = src.charAt(startIdx);
    var closeCh = openCh === '{' ? '}' : ']';
    var depth = 0;
    var inStr = false;
    var quote = '';
    var escaped = false;
    for (var i = startIdx; i < src.length; i += 1) {
      var ch = src.charAt(i);
      if (inStr) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === quote) {
          inStr = false;
        }
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        inStr = true;
        quote = ch;
        continue;
      }
      if (ch === '/' && src.charAt(i + 1) === '/') {
        i += 2;
        while (i < src.length && src.charAt(i) !== '\n') i += 1;
        continue;
      }
      if (ch === '/' && src.charAt(i + 1) === '*') {
        var cEnd = src.indexOf('*/', i + 2);
        if (cEnd === -1) return null;
        i = cEnd + 1;
        continue;
      }
      if (ch === openCh) {
        depth += 1;
      } else if (ch === closeCh) {
        depth -= 1;
        if (depth === 0) {
          return src.slice(startIdx, i + 1);
        }
      }
    }
    return null;
  }

  function parseValueAt(src, startIdx) {
    var idx = skipWsAndComments(src, startIdx);
    if (idx >= src.length) return null;
    var ch = src.charAt(idx);
    if (ch === '{' || ch === '[') {
      var raw = scanBalancedContainer(src, idx);
      if (!raw) return null;
      try {
        return safeJsonParse(raw);
      } catch (err) {
        try {
          return safeJsonParse(stripTrailingCommasOutsideStrings(raw));
        } catch (err2) {
          return null;
        }
      }
    }
    if (ch === '"' || ch === "'") {
      var strToken = scanStringLiteral(src, idx);
      if (!strToken) return null;
      try {
        var decoded = decodeStringLiteral(strToken.raw);
        if (typeof decoded === 'string') {
          var trimmed = decoded.trim();
          if (trimmed.charAt(0) === '{' || trimmed.charAt(0) === '[') {
            return safeJsonParse(trimmed);
          }
        }
      } catch (err3) {
        return null;
      }
    }
    return null;
  }

  /**
   * 从脚本文本中按多种常见写法静态提取 window.files.<propName>：
   *   1) window.files.<prop> = ... / files.<prop> = ...
   *   2) window.files['<prop>'] = ... / window.files["<prop>"] = ...
   *   3) window.files = { ..., <prop>: ..., ... }
   */
  function extractFilesProperty(scriptText, propName) {
    var patterns = [
      new RegExp('(?:window\\s*\\.\\s*)?files\\s*\\.\\s*' + propName + '\\s*=', 'g'),
      new RegExp('(?:window\\s*\\.\\s*)?files\\s*\\[\\s*[\'"]' + propName + '[\'"]\\s*\\]\\s*=', 'g')
    ];

    for (var p = 0; p < patterns.length; p += 1) {
      var re = patterns[p];
      var match;
      while ((match = re.exec(scriptText)) !== null) {
        // 避免命中字符串内部或注释行
        var lineStart = scriptText.lastIndexOf('\n', match.index) + 1;
        var prefix = scriptText.slice(lineStart, match.index).trim();
        if (prefix.indexOf('//') === 0 || prefix.indexOf('*') === 0) continue;
        var val = parseValueAt(scriptText, match.index + match[0].length);
        if (val && typeof val === 'object') return val;
      }
    }

    // 兜底：window.files = { bom_merge: {...}, web: {...} }
    var filesAssignRe = /(?:window\s*\.\s*)?files\s*=/g;
    var assignMatch;
    while ((assignMatch = filesAssignRe.exec(scriptText)) !== null) {
      var nextIdx = skipWsAndComments(scriptText, assignMatch.index + assignMatch[0].length);
      if (scriptText.charAt(nextIdx) !== '{') continue;
      // 避开 `window.files = window.files || {}` 的短路写法
      var rawObj = scanBalancedContainer(scriptText, nextIdx);
      if (!rawObj) continue;
      try {
        var whole = safeJsonParse(rawObj);
        if (whole && typeof whole === 'object' && whole[propName] && typeof whole[propName] === 'object') {
          return whole[propName];
        }
      } catch (err) {
        // 回退到按键名在对象块内定位
        var propRe = new RegExp('(?:[\'"]' + propName + '[\'"]|\\b' + propName + '\\b)\\s*:', 'g');
        var propMatch = propRe.exec(rawObj);
        if (propMatch) {
          var subVal = parseValueAt(rawObj, propMatch.index + propMatch[0].length);
          if (subVal && typeof subVal === 'object') return subVal;
        }
      }
    }

    return null;
  }

  function extractIbomSources(htmlText) {
    var blocks = extractScriptBlocks(htmlText);
    var sources = blocks.length ? blocks : [htmlText];
    var bomMerge = null;
    var webData = null;

    for (var i = 0; i < sources.length; i += 1) {
      var block = sources[i];
      if (!bomMerge && block.indexOf('bom_merge') !== -1) {
        bomMerge = extractFilesProperty(block, 'bom_merge');
      }
      if (!webData && block.indexOf('web') !== -1) {
        webData = extractFilesProperty(block, 'web');
      }
      if (bomMerge && webData) break;
    }

    // 若独立 <script> 扫描未命中，再对整文扫描一次（应对内联拆分或特殊文本夹具）
    if ((!bomMerge || !webData) && blocks.length) {
      if (!bomMerge && htmlText.indexOf('bom_merge') !== -1) {
        bomMerge = extractFilesProperty(htmlText, 'bom_merge');
      }
      if (!webData && htmlText.indexOf('web') !== -1) {
        webData = extractFilesProperty(htmlText, 'web');
      }
    }

    return { bomMerge: bomMerge, web: webData };
  }

  /* ---------------------------------------------------------------- BOM 映射 */
  function splitDesignators(raw) {
    if (Array.isArray(raw)) {
      var list = [];
      for (var i = 0; i < raw.length; i += 1) {
        var sub = splitDesignators(raw[i]);
        for (var j = 0; j < sub.length; j += 1) list.push(sub[j]);
      }
      return list;
    }
    if (typeof raw !== 'string') return [];
    return raw.split(/[\s,;，；]+/).map(function (item) {
      return item.trim();
    }).filter(Boolean);
  }

  function pickField(obj, keys) {
    if (!obj || typeof obj !== 'object') return null;
    for (var i = 0; i < keys.length; i += 1) {
      var k = keys[i];
      if (obj[k] !== undefined && obj[k] !== null && obj[k] !== '') {
        return obj[k];
      }
    }
    return null;
  }

  function buildBomLookup(bomMerge) {
    var byDesignator = {};
    if (!bomMerge) return byDesignator;

    var rows = [];
    if (Array.isArray(bomMerge)) {
      rows = bomMerge;
    } else if (typeof bomMerge === 'object') {
      var headers = Array.isArray(bomMerge.head) ? bomMerge.head
        : (Array.isArray(bomMerge.headers) ? bomMerge.headers : null);
      var body = Array.isArray(bomMerge.body) ? bomMerge.body
        : (Array.isArray(bomMerge.rows) && Array.isArray(bomMerge.rows[0]) ? bomMerge.rows : null);

      if (headers && body) {
        for (var r = 0; r < body.length; r += 1) {
          var cells = body[r];
          if (!Array.isArray(cells)) continue;
          var rec = {};
          for (var c = 0; c < headers.length; c += 1) {
            var hName = cleanText(headers[c], 100);
            if (hName) rec[hName] = cells[c];
          }
          rows.push(rec);
        }
      } else {
        rows = bomMerge.bom || bomMerge.rows || bomMerge.list ||
          bomMerge.items || bomMerge.components || bomMerge.bomList || [];
        if (!Array.isArray(rows)) rows = [];
      }
    }

    for (var i = 0; i < rows.length; i += 1) {
      var row = rows[i];
      if (!row || typeof row !== 'object') continue;
      var attrs = (row.attributes && typeof row.attributes === 'object') ? row.attributes
        : ((row.props && typeof row.props === 'object') ? row.props : null);

      var rawDes = pickField(row, [
        'designator', 'Designator', 'designators', 'Designators', 'ref', 'refs', 'Ref'
      ]) || (attrs && pickField(attrs, ['Designator', 'designator', 'Ref']));
      var designators = splitDesignators(rawDes);
      if (!designators.length) continue;

      var value = cleanText(
        pickField(row, ['value', 'Value', 'val', 'comment', 'Comment', 'Name', 'name']) ||
        (attrs && pickField(attrs, ['Value', 'value', 'Comment', 'Name'])),
        200
      );
      var footprint = cleanText(
        pickField(row, ['footprint', 'Footprint', 'package', 'Package', 'fp']) ||
        (attrs && pickField(attrs, ['Footprint', 'Package', 'footprint'])),
        200
      );
      var rawLcsc = pickField(row, [
        'lcsc_code', 'lcsc', 'LCSC', 'LCSC Part', 'Supplier Part',
        'supplier_part', 'c_code', 'C_Code', 'productCode', 'code'
      ]) || (attrs && pickField(attrs, [
        'Supplier Part', 'LCSC Part', 'LCSC', 'lcsc', 'lcsc_code', 'Product Code'
      ]));
      var lcscCode = extractLcscFromText(rawLcsc);

      for (var d = 0; d < designators.length; d += 1) {
        var des = designators[d];
        if (!byDesignator[des]) {
          byDesignator[des] = {
            value: value,
            footprint: footprint,
            lcsc_code: lcscCode
          };
        } else {
          if (!byDesignator[des].value && value) byDesignator[des].value = value;
          if (!byDesignator[des].footprint && footprint) byDesignator[des].footprint = footprint;
          if (!byDesignator[des].lcsc_code && lcscCode) byDesignator[des].lcsc_code = lcscCode;
        }
      }
    }
    return byDesignator;
  }

  /* --------------------------------------------------------------- 单位与层号 */
  function resolveUnitScale(web) {
    var rawUnit = cleanText(pickField(web, ['unit', 'units', 'coordUnit']), 32);
    if (!rawUnit) return 1;
    var u = rawUnit.toLowerCase();
    if (u === 'mm' || u === 'millimeter' || u === 'millimeters') return 1;
    if (u === 'mil' || u === 'mils') return 0.0254;
    if (u === '10mil') return 0.254;
    if (u === 'inch' || u === 'in') return 25.4;
    if (u === 'um') return 0.001;
    return 1;
  }

  function normalizeComponentLayer(rawLayer) {
    if (rawLayer === 1 || rawLayer === '1') return 'top';
    if (rawLayer === 2 || rawLayer === '2') return 'bottom';
    var s = String(rawLayer === null || rawLayer === undefined ? 'top' : rawLayer)
      .trim().toLowerCase();
    if (s === 'bottom' || s === 'b' || s === 'bot' || s === 'back' ||
        s === 'bottomlayer' || s === 'b.cu' || s === 'b.fab' || s === '2') {
      return 'bottom';
    }
    return 'top';
  }

  function normalizePadLayer(rawLayer, holeDiameter, defaultLayer) {
    if (holeDiameter > 0) return 'multi';
    if (Array.isArray(rawLayer)) {
      var hasTop = false;
      var hasBottom = false;
      for (var i = 0; i < rawLayer.length; i += 1) {
        var item = String(rawLayer[i] || '').trim().toLowerCase();
        if (item === '*' || item === 'multi' || item === 'all' || item === '11' || item === '12') {
          return 'multi';
        }
        if (item === 'f' || item === 't' || item === 'top' || item === '1' ||
            item === 'toplayer' || item === 'f.cu') {
          hasTop = true;
        }
        if (item === 'b' || item === 'bot' || item === 'bottom' || item === '2' ||
            item === 'bottomlayer' || item === 'b.cu') {
          hasBottom = true;
        }
      }
      if (hasTop && hasBottom) return 'multi';
      if (hasBottom) return 'bottom';
      if (hasTop) return 'top';
      return defaultLayer || 'top';
    }
    var s = String(rawLayer === null || rawLayer === undefined ? (defaultLayer || 'top') : rawLayer)
      .trim().toLowerCase();
    if (s === 'multi' || s === 'all' || s === '*' || s === '11' || s === '12' || s === 'multilayer') {
      return 'multi';
    }
    if (s === 'b' || s === 'bot' || s === 'bottom' || s === '2' || s === 'bottomlayer' || s === 'b.cu') {
      return 'bottom';
    }
    if (s === 'f' || s === 't' || s === 'top' || s === '1' || s === 'toplayer' || s === 'f.cu') {
      return 'top';
    }
    return defaultLayer || 'top';
  }

  function normalizePadShape(rawShape) {
    var s = String(rawShape || 'rect').trim().toLowerCase();
    if (s === 'oval' || s === 'oblong' || s === 'slot') return 'oval';
    if (s === 'ellipse' || s === 'circle' || s === 'round') return 'ellipse';
    if (s === 'polygon' || s === 'poly' || s === 'custom') return 'polygon';
    return 'rect';
  }

  /* --------------------------------------------------------------- 几何与轮廓 */
  function toPoint(pt, scale, ySign) {
    if (Array.isArray(pt) && pt.length >= 2) {
      var ax = finiteNum(pt[0], null);
      var ay = finiteNum(pt[1], null);
      if (ax === null || ay === null) return null;
      return [roundCoord(ax * scale), roundCoord(ay * scale * ySign)];
    }
    if (pt && typeof pt === 'object') {
      var ox = finiteNum(pt.x, null);
      var oy = finiteNum(pt.y, null);
      if (ox === null || oy === null) return null;
      return [roundCoord(ox * scale), roundCoord(oy * scale * ySign)];
    }
    return null;
  }

  function pointsClose(a, b, tol) {
    var dx = a[0] - b[0];
    var dy = a[1] - b[1];
    return (dx * dx + dy * dy) <= tol * tol;
  }

  function discretizeArc(start, end, center, ccw, scale, ySign) {
    var sx = start[0];
    var sy = start[1];
    var ex = end[0];
    var ey = end[1];
    var cx = center[0];
    var cy = center[1];
    var r = Math.hypot(sx - cx, sy - cy);
    if (!isFinite(r) || r < 1e-5) return [start, end];
    var a0 = Math.atan2(sy - cy, sx - cx);
    var a1 = Math.atan2(ey - cy, ex - cx);
    var delta = a1 - a0;
    if (ccw) {
      if (delta <= 0) delta += Math.PI * 2;
    } else {
      if (delta >= 0) delta -= Math.PI * 2;
    }
    if (ySign < 0) {
      // Y 翻转时角度同步反向已在端点体现，保持当前弧段参数
    }
    var steps = Math.max(4, Math.min(64, Math.ceil(Math.abs(delta) / (Math.PI / 18))));
    var pts = [];
    for (var i = 0; i <= steps; i += 1) {
      var a = a0 + (delta * i) / steps;
      pts.push([roundCoord(cx + r * Math.cos(a)), roundCoord(cy + r * Math.sin(a))]);
    }
    return pts;
  }

  /** 解析简单 SVG path d 字符串（M/L/H/V/Z）为多边形环数组。 */
  function parseSvgPathToPolylines(d, scale, ySign) {
    var tokens = String(d || '').match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g);
    if (!tokens || !tokens.length) return [];
    var rings = [];
    var current = [];
    var cx = 0;
    var cy = 0;
    var cmd = '';
    var idx = 0;
    function pushPt(x, y) {
      current.push([roundCoord(x * scale), roundCoord(y * scale * ySign)]);
    }
    while (idx < tokens.length) {
      var tok = tokens[idx];
      if (/^[a-zA-Z]$/.test(tok)) {
        cmd = tok;
        idx += 1;
        if (cmd === 'Z' || cmd === 'z') {
          if (current.length >= 3) rings.push(current);
          current = [];
        }
        continue;
      }
      if (cmd === 'M' || cmd === 'm' || cmd === 'L' || cmd === 'l') {
        var nx = parseFloat(tokens[idx]);
        var ny = parseFloat(tokens[idx + 1]);
        idx += 2;
        if (!isFinite(nx) || !isFinite(ny)) break;
        if (cmd === 'm' || cmd === 'l') {
          cx += nx;
          cy += ny;
        } else {
          cx = nx;
          cy = ny;
        }
        if (cmd === 'M' || cmd === 'm') {
          if (current.length >= 3) rings.push(current);
          current = [];
          cmd = cmd === 'M' ? 'L' : 'l';
        }
        pushPt(cx, cy);
      } else if (cmd === 'H' || cmd === 'h') {
        var hx = parseFloat(tokens[idx]);
        idx += 1;
        if (!isFinite(hx)) break;
        cx = cmd === 'h' ? cx + hx : hx;
        pushPt(cx, cy);
      } else if (cmd === 'V' || cmd === 'v') {
        var vy = parseFloat(tokens[idx]);
        idx += 1;
        if (!isFinite(vy)) break;
        cy = cmd === 'v' ? cy + vy : vy;
        pushPt(cx, cy);
      } else {
        idx += 1;
      }
    }
    if (current.length >= 3) rings.push(current);
    return rings;
  }

  /** 把线段/多段线拼接成闭合多边形环。 */
  function stitchSegmentsToRings(segments) {
    var chains = segments.map(function (seg) { return seg.slice(); }).filter(function (s) {
      return s.length >= 2;
    });
    var rings = [];
    var tol = 0.05;

    while (chains.length > 0) {
      var cur = chains.shift();
      var changed = true;
      while (changed) {
        changed = false;
        if (cur.length >= 3 && pointsClose(cur[0], cur[cur.length - 1], tol)) {
          cur.pop();
          break;
        }
        for (var i = 0; i < chains.length; i += 1) {
          var cand = chains[i];
          var head = cur[0];
          var tail = cur[cur.length - 1];
          var cHead = cand[0];
          var cTail = cand[cand.length - 1];
          if (pointsClose(tail, cHead, tol)) {
            cur = cur.concat(cand.slice(1));
            chains.splice(i, 1);
            changed = true;
            break;
          }
          if (pointsClose(tail, cTail, tol)) {
            cur = cur.concat(cand.slice(0, -1).reverse());
            chains.splice(i, 1);
            changed = true;
            break;
          }
          if (pointsClose(head, cTail, tol)) {
            cur = cand.slice(0, -1).concat(cur);
            chains.splice(i, 1);
            changed = true;
            break;
          }
          if (pointsClose(head, cHead, tol)) {
            cur = cand.slice(1).reverse().concat(cur);
            chains.splice(i, 1);
            changed = true;
            break;
          }
        }
      }
      if (cur.length >= 3 && pointsClose(cur[0], cur[cur.length - 1], tol)) {
        cur.pop();
      }
      if (cur.length >= 3) {
        rings.push(cur);
      }
    }
    return rings;
  }

  function polygonAreaAbs(ring) {
    var sum = 0;
    for (var i = 0; i < ring.length; i += 1) {
      var a = ring[i];
      var b = ring[(i + 1) % ring.length];
      sum += a[0] * b[1] - b[0] * a[1];
    }
    return Math.abs(sum) / 2;
  }

  function extractOutlineRings(web, scale, ySign) {
    var rings = [];
    var segments = [];

    function addRing(pts) {
      if (!Array.isArray(pts)) return;
      var clean = [];
      for (var i = 0; i < pts.length; i += 1) {
        var pt = toPoint(pts[i], scale, ySign);
        if (!pt) continue;
        if (clean.length && pointsClose(clean[clean.length - 1], pt, 1e-4)) continue;
        clean.push(pt);
      }
      if (clean.length >= 3 && pointsClose(clean[0], clean[clean.length - 1], 1e-4)) {
        clean.pop();
      }
      if (clean.length >= 3) rings.push(clean);
    }

    function consumeItem(item) {
      if (!item) return;
      if (Array.isArray(item)) {
        // 判断是点数组 [[x,y], ...] 还是嵌套环
        if (item.length && Array.isArray(item[0]) && typeof item[0][0] === 'number') {
          addRing(item);
        } else {
          for (var i = 0; i < item.length; i += 1) consumeItem(item[i]);
        }
        return;
      }
      if (typeof item === 'string') {
        var pathRings = parseSvgPathToPolylines(item, scale, ySign);
        for (var p = 0; p < pathRings.length; p += 1) rings.push(pathRings[p]);
        return;
      }
      if (typeof item !== 'object') return;

      if (Array.isArray(item.points) && item.points.length >= 3) {
        addRing(item.points);
        return;
      }
      if (Array.isArray(item.poly) && item.poly.length >= 3) {
        addRing(item.poly);
        return;
      }
      var svgPath = item.svgpath || item.path || item.d;
      if (typeof svgPath === 'string' && svgPath.trim()) {
        var pRings = parseSvgPathToPolylines(svgPath, scale, ySign);
        for (var k = 0; k < pRings.length; k += 1) rings.push(pRings[k]);
        return;
      }

      var type = String(item.type || item.shape || '').toLowerCase();
      if (type === 'rect') {
        var rx = finiteNum(item.x, null);
        var ry = finiteNum(item.y, null);
        var rw = finiteNum(item.width !== undefined ? item.width : item.w, null);
        var rh = finiteNum(item.height !== undefined ? item.height : item.h, null);
        if (rx !== null && ry !== null && rw > 0 && rh > 0) {
          addRing([[rx, ry], [rx + rw, ry], [rx + rw, ry + rh], [rx, ry + rh]]);
          return;
        }
      }
      if (type === 'circle' || (item.r !== undefined && item.cx !== undefined)) {
        var cx = finiteNum(item.cx !== undefined ? item.cx : item.x, null);
        var cy = finiteNum(item.cy !== undefined ? item.cy : item.y, null);
        var cr = finiteNum(item.r !== undefined ? item.r : item.radius, null);
        if (cx !== null && cy !== null && cr > 0) {
          var circlePts = [];
          for (var s = 0; s < 24; s += 1) {
            var ang = (Math.PI * 2 * s) / 24;
            circlePts.push([cx + cr * Math.cos(ang), cy + cr * Math.sin(ang)]);
          }
          addRing(circlePts);
          return;
        }
      }

      // 线段 / 圆弧
      var startPt = toPoint(item.start || (item.x1 !== undefined ? [item.x1, item.y1] : null), scale, ySign);
      var endPt = toPoint(item.end || (item.x2 !== undefined ? [item.x2, item.y2] : null), scale, ySign);
      if (startPt && endPt) {
        if (type === 'arc' && (item.center || item.cx !== undefined)) {
          var cPt = toPoint(item.center || [item.cx, item.cy], scale, ySign);
          if (cPt) {
            segments.push(discretizeArc(startPt, endPt, cPt, item.ccw !== false, scale, ySign));
            return;
          }
        }
        segments.push([startPt, endPt]);
      }
    }

    var sources = [
      web.outline, web.outlines, web.edges, web.boardOutline, web.border,
      web.cutouts, web.holes, web.slots
    ];
    for (var sIdx = 0; sIdx < sources.length; sIdx += 1) {
      if (sources[sIdx]) consumeItem(sources[sIdx]);
    }

    // 检查 layers[11] 或 drawings 里 layer === 11 的板框图元
    if (web.layers && web.layers['11']) {
      consumeItem(web.layers['11']);
    }
    if (Array.isArray(web.drawings)) {
      for (var dIdx = 0; dIdx < web.drawings.length; dIdx += 1) {
        var dr = web.drawings[dIdx];
        if (dr && (dr.layer === 11 || dr.layer === '11' || dr.layer === 'Edge.Cuts')) {
          consumeItem(dr);
        }
      }
    }

    if (segments.length) {
      var stitched = stitchSegmentsToRings(segments);
      for (var rIdx = 0; rIdx < stitched.length; rIdx += 1) {
        rings.push(stitched[rIdx]);
      }
    }

    // 外框面积最大的放在 outline[0]，挖空内环跟随其后
    if (rings.length > 1) {
      rings.sort(function (a, b) {
        return polygonAreaAbs(b) - polygonAreaAbs(a);
      });
    }
    return rings;
  }

  /* --------------------------------------------------------------- 器件与焊盘 */
  function extractPads(rawPads, comp, compLayer, scale, ySign) {
    var pads = [];
    if (!Array.isArray(rawPads)) return pads;

    for (var i = 0; i < rawPads.length; i += 1) {
      var rp = rawPads[i];
      if (!rp || typeof rp !== 'object') continue;

      var posPt = rp.pos ? toPoint(rp.pos, scale, ySign)
        : toPoint([rp.x !== undefined ? rp.x : comp.x, rp.y !== undefined ? rp.y : comp.y], scale, ySign);
      if (!posPt) continue;

      var hole = 0;
      if (Array.isArray(rp.drillsize)) {
        hole = Math.max(finiteNum(rp.drillsize[0], 0), finiteNum(rp.drillsize[1], 0)) * scale;
      } else {
        var rawHoleVal = rp.hole !== undefined ? rp.hole
          : (rp.drill !== undefined ? rp.drill : rp.drillsize);
        var rawHole = finiteNum(rawHoleVal, 0);
        hole = rawHole > 0 ? rawHole * scale : 0;
      }
      hole = roundCoord(Math.max(0, hole));

      var shape = normalizePadShape(rp.shape || rp.type);
      var layer = normalizePadLayer(rp.layers !== undefined ? rp.layers : rp.layer, hole, compLayer);
      var rot = roundCoord(finiteNum(rp.rotation !== undefined ? rp.rotation : (rp.angle !== undefined ? rp.angle : rp.rot), 0) * ySign);

      var width = 0;
      var height = 0;
      if (Array.isArray(rp.size) && rp.size.length >= 2) {
        width = Math.max(0, finiteNum(rp.size[0], 0) * scale);
        height = Math.max(0, finiteNum(rp.size[1], 0) * scale);
      } else if (rp.r !== undefined || rp.radius !== undefined) {
        var dia = Math.max(0, finiteNum(rp.r !== undefined ? rp.r : rp.radius, 0) * 2 * scale);
        width = dia;
        height = dia;
      } else {
        width = Math.max(0, finiteNum(rp.width !== undefined ? rp.width : rp.w, 0) * scale);
        height = Math.max(0, finiteNum(rp.height !== undefined ? rp.height : rp.h, 0) * scale);
      }

      var padObj = {
        x: posPt[0],
        y: posPt[1],
        width: roundCoord(width),
        height: roundCoord(height),
        shape: shape,
        rotation: rot,
        layer: layer,
        hole: hole
      };

      var rawPoly = rp.points || (Array.isArray(rp.polygons) && rp.polygons[0]) || null;
      if (shape === 'polygon') {
        var pts = [];
        if (Array.isArray(rawPoly)) {
          for (var k = 0; k < rawPoly.length; k += 1) {
            var pt = toPoint(rawPoly[k], scale, ySign);
            if (pt) pts.push(pt);
          }
        }
        if (pts.length < 3) {
          // 降级为矩形防止 polygon 点数不足导致 schema 校验拒绝
          padObj.shape = 'rect';
          if (padObj.width <= 0) padObj.width = 0.5;
          if (padObj.height <= 0) padObj.height = 0.5;
        } else {
          padObj.points = pts;
        }
      }

      pads.push(padObj);
    }
    return pads;
  }

  function extractComponents(web, bomLookup, scale, ySign) {
    var rawComps = web.components || web.footprints || web.parts || web.modules || [];
    if (!Array.isArray(rawComps)) rawComps = [];

    var components = [];
    var totalPads = 0;
    for (var i = 0; i < rawComps.length; i += 1) {
      var rc = rawComps[i];
      if (!rc || typeof rc !== 'object') continue;

      var designator = cleanText(pickField(rc, ['designator', 'ref', 'name', 'd']), 128);
      if (!designator) continue;

      var layer = normalizeComponentLayer(pickField(rc, ['layer', 'side']));
      var pos = rc.pos ? toPoint(rc.pos, scale, ySign)
        : (rc.bbox && Array.isArray(rc.bbox.pos) ? toPoint(rc.bbox.pos, scale, ySign)
          : toPoint([rc.x, rc.y], scale, ySign));
      var x = pos ? pos[0] : 0;
      var y = pos ? pos[1] : 0;
      var rot = roundCoord(finiteNum(pickField(rc, ['rotation', 'angle', 'rot']), 0) * ySign);

      var bomInfo = bomLookup[designator] || {};
      var footprint = cleanText(pickField(rc, ['footprint', 'fp', 'package']) || bomInfo.footprint, 200);
      var value = cleanText(pickField(rc, ['value', 'val', 'comment']) || bomInfo.value, 200);
      var extra = (rc.extra && typeof rc.extra === 'object') ? rc.extra : null;
      var lcscCode = extractLcscFromText(
        pickField(rc, ['lcsc_code', 'lcsc', 'LCSC']) ||
        (extra && pickField(extra, ['LCSC', 'LCSC Part', 'Supplier Part', 'lcsc'])) ||
        bomInfo.lcsc_code
      );

      var pads = extractPads(rc.pads, { x: x, y: y }, layer, scale, ySign);
      totalPads += pads.length;

      components.push({
        designator: designator,
        layer: layer,
        x: x,
        y: y,
        rotation: rot,
        footprint: footprint,
        value: value,
        lcsc_code: lcscCode,
        pads: pads
      });
    }

    return { components: components, totalPads: totalPads };
  }

  /* ------------------------------------------------------------- 边界与底图 */
  function computeBounds(outline, components) {
    var minX = Infinity;
    var minY = Infinity;
    var maxX = -Infinity;
    var maxY = -Infinity;

    function expand(x, y) {
      if (!isFinite(x) || !isFinite(y)) return;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }

    for (var r = 0; r < outline.length; r += 1) {
      var ring = outline[r];
      for (var p = 0; p < ring.length; p += 1) {
        expand(ring[p][0], ring[p][1]);
      }
    }

    for (var c = 0; c < components.length; c += 1) {
      var comp = components[c];
      expand(comp.x, comp.y);
      var pads = comp.pads || [];
      for (var pi = 0; pi < pads.length; pi += 1) {
        var pad = pads[pi];
        var halfW = (pad.width || 0) / 2;
        var halfH = (pad.height || 0) / 2;
        var rad = Math.max(halfW, halfH);
        expand(pad.x - rad, pad.y - rad);
        expand(pad.x + rad, pad.y + rad);
      }
    }

    if (!isFinite(minX) || !isFinite(minY)) {
      return { min_x: 0, min_y: 0, max_x: 0, max_y: 0 };
    }
    return {
      min_x: roundCoord(minX),
      min_y: roundCoord(minY),
      max_x: roundCoord(maxX),
      max_y: roundCoord(maxY)
    };
  }

  function escapeAttr(text) {
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function renderLayerItemsToSvgElements(items, scale, ySign, defaultColor) {
    var out = [];
    if (!Array.isArray(items)) return out;
    var pathChunks = {};

    for (var i = 0; i < items.length; i += 1) {
      var item = items[i];
      if (!item || typeof item !== 'object') continue;
      var color = cleanText(item.color || defaultColor, 32) || defaultColor;
      var sw = roundCoord(Math.max(0.05, finiteNum(item.width !== undefined ? item.width : item.strokeWidth, 0.2) * scale));
      var type = String(item.type || item.shape || '').toLowerCase();

      if (typeof item.d === 'string' && item.d.trim()) {
        // 只保留安全数字与路径命令，避免非几何注入
        var safeD = item.d.replace(/[^0-9eE+\-.,MLHVZmlhvz\s]/g, '').trim();
        if (safeD) {
          out.push('<path d="' + escapeAttr(safeD) + '" stroke="' + escapeAttr(color) +
            '" stroke-width="' + sw + '" fill="none"/>');
        }
        continue;
      }

      if ((type === 'circle' || (item.r !== undefined && item.cx !== undefined))) {
        var cPt = toPoint([item.cx !== undefined ? item.cx : item.x, item.cy !== undefined ? item.cy : item.y], scale, ySign);
        var cr = roundCoord(Math.max(0, finiteNum(item.r !== undefined ? item.r : item.radius, 0) * scale));
        if (cPt && cr > 0) {
          out.push('<circle cx="' + cPt[0] + '" cy="' + cPt[1] + '" r="' + cr +
            '" stroke="' + escapeAttr(color) + '" stroke-width="' + sw + '" fill="none"/>');
        }
        continue;
      }

      if (type === 'rect') {
        var rx = finiteNum(item.x, null);
        var ry = finiteNum(item.y, null);
        var rw = finiteNum(item.width !== undefined ? item.width : item.w, null);
        var rh = finiteNum(item.height !== undefined ? item.height : item.h, null);
        if (rx !== null && ry !== null && rw > 0 && rh > 0) {
          var sx = roundCoord(rx * scale);
          var sy = roundCoord((ySign < 0 ? -(ry + rh) : ry) * scale);
          out.push('<rect x="' + sx + '" y="' + sy + '" width="' + roundCoord(rw * scale) +
            '" height="' + roundCoord(rh * scale) + '" stroke="' + escapeAttr(color) +
            '" stroke-width="' + sw + '" fill="none"/>');
        }
        continue;
      }

      if (Array.isArray(item.points) && item.points.length >= 2) {
        var pList = [];
        for (var p = 0; p < item.points.length; p += 1) {
          var ppt = toPoint(item.points[p], scale, ySign);
          if (ppt) pList.push(ppt[0] + ',' + ppt[1]);
        }
        if (pList.length >= 2) {
          var tag = type === 'polygon' || item.filled ? 'polygon' : 'polyline';
          var fill = item.filled ? escapeAttr(color) : 'none';
          out.push('<' + tag + ' points="' + pList.join(' ') + '" stroke="' + escapeAttr(color) +
            '" stroke-width="' + sw + '" fill="' + fill + '"/>');
        }
        continue;
      }

      var sPt = toPoint(item.start || (item.x1 !== undefined ? [item.x1, item.y1] : null), scale, ySign);
      var ePt = toPoint(item.end || (item.x2 !== undefined ? [item.x2, item.y2] : null), scale, ySign);
      if (sPt && ePt) {
        var bucketKey = color + '|' + sw;
        if (!pathChunks[bucketKey]) pathChunks[bucketKey] = { color: color, sw: sw, cmds: [] };
        pathChunks[bucketKey].cmds.push('M' + sPt[0] + ' ' + sPt[1] + 'L' + ePt[0] + ' ' + ePt[1]);
      }
    }

    var keys = Object.keys(pathChunks);
    for (var k = 0; k < keys.length; k += 1) {
      var bucket = pathChunks[keys[k]];
      out.push('<path d="' + bucket.cmds.join('') + '" stroke="' + escapeAttr(bucket.color) +
        '" stroke-width="' + bucket.sw + '" stroke-linecap="round" fill="none"/>');
    }
    return out;
  }

  function buildSurfaces(web, bounds, scale, ySign) {
    var topCopper = [];
    var topSilk = [];
    var bottomCopper = [];
    var bottomSilk = [];

    if (web.layers && typeof web.layers === 'object') {
      if (Array.isArray(web.layers['1'])) topCopper = topCopper.concat(web.layers['1']);
      if (Array.isArray(web.layers['2'])) bottomCopper = bottomCopper.concat(web.layers['2']);
      if (Array.isArray(web.layers['3'])) topSilk = topSilk.concat(web.layers['3']);
      if (Array.isArray(web.layers['4'])) bottomSilk = bottomSilk.concat(web.layers['4']);
    }

    if (web.tracks && typeof web.tracks === 'object') {
      if (Array.isArray(web.tracks.F || web.tracks.top)) topCopper = topCopper.concat(web.tracks.F || web.tracks.top);
      if (Array.isArray(web.tracks.B || web.tracks.bottom)) bottomCopper = bottomCopper.concat(web.tracks.B || web.tracks.bottom);
    }
    if (web.silkscreen && typeof web.silkscreen === 'object') {
      if (Array.isArray(web.silkscreen.F || web.silkscreen.top)) topSilk = topSilk.concat(web.silkscreen.F || web.silkscreen.top);
      if (Array.isArray(web.silkscreen.B || web.silkscreen.bottom)) bottomSilk = bottomSilk.concat(web.silkscreen.B || web.silkscreen.bottom);
    }
    if (Array.isArray(web.drawings)) {
      for (var i = 0; i < web.drawings.length; i += 1) {
        var d = web.drawings[i];
        if (!d) continue;
        if (d.layer === 1 || d.layer === '1' || d.layer === 'F.Cu') topCopper.push(d);
        else if (d.layer === 2 || d.layer === '2' || d.layer === 'B.Cu') bottomCopper.push(d);
        else if (d.layer === 3 || d.layer === '3' || d.layer === 'F.SilkS') topSilk.push(d);
        else if (d.layer === 4 || d.layer === '4' || d.layer === 'B.SilkS') bottomSilk.push(d);
      }
    }

    var w = roundCoord(Math.max(1, bounds.max_x - bounds.min_x));
    var h = roundCoord(Math.max(1, bounds.max_y - bounds.min_y));
    var viewBox = bounds.min_x + ' ' + bounds.min_y + ' ' + w + ' ' + h;

    function buildSideSvg(copperItems, silkItems, copperColor, silkColor) {
      var copperEls = renderLayerItemsToSvgElements(copperItems, scale, ySign, copperColor);
      var silkEls = renderLayerItemsToSvgElements(silkItems, scale, ySign, silkColor);
      if (!copperEls.length && !silkEls.length) return '';
      var parts = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + viewBox + '">'];
      if (copperEls.length) parts.push('<g class="copper">' + copperEls.join('') + '</g>');
      if (silkEls.length) parts.push('<g class="silk">' + silkEls.join('') + '</g>');
      parts.push('</svg>');
      return parts.join('');
    }

    var surfaces = {};
    var topSvg = buildSideSvg(topCopper, topSilk, '#2f855a', '#e2e8f0');
    var bottomSvg = buildSideSvg(bottomCopper, bottomSilk, '#2b6cb0', '#cbd5e1');
    if (topSvg) surfaces.top_svg = topSvg;
    if (bottomSvg) surfaces.bottom_svg = bottomSvg;
    return Object.keys(surfaces).length ? surfaces : null;
  }

  /* --------------------------------------------------------------- 主入口 */
  function parseIbomHtml(htmlText, options) {
    var opts = options || {};
    if (typeof htmlText !== 'string' || !htmlText.trim()) {
      throw new Error('iBOM HTML 内容为空。');
    }
    if (utf8ByteLength(htmlText) > MAX_RAW_HTML_BYTES) {
      throw new Error('iBOM HTML 文件过大（超过 32 MB）。');
    }

    var extracted = extractIbomSources(htmlText);
    if (!extracted.web) {
      throw new Error('未在 HTML 中识别到嘉立创交互式 BOM 数据（window.files.web）。');
    }

    var web = extracted.web;
    var bomLookup = buildBomLookup(extracted.bomMerge);
    var scale = resolveUnitScale(web);
    var ySign = (web.y_up === false || web.yDown === true) ? -1 : 1;

    var outline = extractOutlineRings(web, scale, ySign);
    var compResult = extractComponents(web, bomLookup, scale, ySign);
    var components = compResult.components;
    var totalPads = compResult.totalPads;

    if (components.length > MAX_COMPONENTS) {
      throw new Error('单板器件数量（' + components.length + '）超过上限 ' + MAX_COMPONENTS + '。');
    }
    if (totalPads > MAX_PADS) {
      throw new Error('单板焊盘总数（' + totalPads + '）超过上限 ' + MAX_PADS + '。');
    }

    var bounds = computeBounds(outline, components);
    var warnings = [];
    if (!outline.length && components.length) {
      warnings.push('未检测到显式板框，已按器件外接矩形估算尺寸。');
    }

    var boardName = cleanText(
      opts.boardName || pickField(web, ['board_name', 'boardName', 'title', 'name']),
      200
    ) || 'Board';
    var pcbUuid = cleanText(pickField(web, ['pcb_uuid', 'pcbUuid', 'uuid']), 200);

    var source = {
      kind: 'web_ibom_html',
      board_name: boardName,
      exported_at: new Date().toISOString()
    };
    if (pcbUuid) source.pcb_uuid = pcbUuid;

    var ibom = {
      schema_version: 1,
      unit: 'mm',
      y_up: true,
      source: source,
      bounds: bounds,
      outline: outline,
      components: components
    };

    var surfaces = buildSurfaces(web, bounds, scale, ySign);
    if (surfaces) ibom.surfaces = surfaces;

    var byteSize = utf8ByteLength(JSON.stringify(ibom));
    if (byteSize > MAX_JSON_BYTES && ibom.surfaces) {
      delete ibom.surfaces;
      warnings.push('铜皮/丝印底图使 JSON 体积超过 2 MB，已自动省略底图保留焊盘与板框。');
      byteSize = utf8ByteLength(JSON.stringify(ibom));
    }

    if (byteSize > MAX_JSON_BYTES) {
      throw new Error('解析后的 iBOM JSON（' + byteSize + ' 字节）超过 2 MB 上限。');
    }

    var topCount = 0;
    var bottomCount = 0;
    for (var i = 0; i < components.length; i += 1) {
      if (components[i].layer === 'bottom') bottomCount += 1;
      else topCount += 1;
    }

    return {
      ibom: ibom,
      summary: {
        boardName: boardName,
        widthMm: roundCoord(bounds.max_x - bounds.min_x),
        heightMm: roundCoord(bounds.max_y - bounds.min_y),
        componentCount: components.length,
        topCount: topCount,
        bottomCount: bottomCount,
        padCount: totalPads,
        hasSurfaces: !!(ibom.surfaces && (ibom.surfaces.top_svg || ibom.surfaces.bottom_svg)),
        byteSize: byteSize
      },
      warnings: warnings
    };
  }

  return {
    MAX_JSON_BYTES: MAX_JSON_BYTES,
    MAX_COMPONENTS: MAX_COMPONENTS,
    MAX_PADS: MAX_PADS,
    normalizeLcscCode: normalizeLcscCode,
    parseIbomHtml: parseIbomHtml
  };
});
