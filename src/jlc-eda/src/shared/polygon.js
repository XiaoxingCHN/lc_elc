/**
 * Pure PCB outline / polygon geometry utilities (EasyEDA-sandbox safe, zero deps).
 *
 * Works around IPCB_Polygon.discretize() "Not implemented" by discretizing
 * TPCB_PolygonSourceArray directly and stitching open outline segments into
 * closed board boundary + cutout rings.
 */

const DEFAULT_ARC_STEP_DEG = 15;
const DEFAULT_BEZIER_STEPS = 12;
const DEFAULT_CIRCLE_STEPS = 32;
const DEFAULT_STITCH_TOLERANCE = 0.02;

export function roundCoord(value, decimals = 4) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const factor = Math.pow(10, decimals);
  const rounded = Math.round((num + Number.EPSILON) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function normalizePt(pt) {
  if (Array.isArray(pt) && pt.length >= 2) {
    const x = Number(pt[0]);
    const y = Number(pt[1]);
    if (Number.isFinite(x) && Number.isFinite(y)) return [x, y];
    return null;
  }
  if (pt && typeof pt === 'object') {
    const x = Number(pt.x);
    const y = Number(pt.y);
    if (Number.isFinite(x) && Number.isFinite(y)) return [x, y];
  }
  return null;
}

export function distSq(a, b) {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  return dx * dx + dy * dy;
}

export function pointsClose(a, b, tol = DEFAULT_STITCH_TOLERANCE) {
  if (!a || !b) return false;
  return distSq(a, b) <= tol * tol;
}

export function dedupeConsecutivePoints(points, tol = 1e-6) {
  const out = [];
  for (const raw of points || []) {
    const pt = normalizePt(raw);
    if (!pt) continue;
    if (!out.length || !pointsClose(out[out.length - 1], pt, tol)) {
      out.push(pt);
    }
  }
  if (out.length > 1 && pointsClose(out[0], out[out.length - 1], tol)) {
    out.pop();
  }
  return out;
}

export function sampleArcPoints(start, arcAngleDeg, end, stepDeg = DEFAULT_ARC_STEP_DEG) {
  const [x0, y0] = start;
  const [x1, y1] = end;
  const angleDeg = Number(arcAngleDeg);
  if (!Number.isFinite(angleDeg) || Math.abs(angleDeg) < 1e-6) {
    return [[x1, y1]];
  }
  const dx = x1 - x0;
  const dy = y1 - y0;
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-9) return [];

  const theta = (angleDeg * Math.PI) / 180;
  const halfTheta = theta / 2;
  const tanHalf = Math.tan(halfTheta);
  if (!Number.isFinite(tanHalf) || Math.abs(tanHalf) < 1e-9) {
    return [[x1, y1]];
  }
  const h = (chord / 2) / tanHalf;
  const mx = (x0 + x1) / 2;
  const my = (y0 + y1) / 2;
  const nx = -dy / chord;
  const ny = dx / chord;
  const cx = mx + h * nx;
  const cy = my + h * ny;
  const r = Math.hypot(x0 - cx, y0 - cy);
  const startRad = Math.atan2(y0 - cy, x0 - cx);

  const steps = Math.max(2, Math.ceil(Math.abs(angleDeg) / Math.max(1, stepDeg)));
  const pts = [];
  for (let i = 1; i <= steps; i++) {
    const a = startRad + (theta * i) / steps;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  pts[pts.length - 1] = [x1, y1];
  return pts;
}

export function sampleCubicBezier(p0, p1, p2, p3, steps = DEFAULT_BEZIER_STEPS) {
  const n = Math.max(2, steps);
  const pts = [];
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    const tt = t * t;
    const uu = u * u;
    const uuu = uu * u;
    const ttt = tt * t;
    const x = uuu * p0[0] + 3 * uu * t * p1[0] + 3 * u * tt * p2[0] + ttt * p3[0];
    const y = uuu * p0[1] + 3 * uu * t * p1[1] + 3 * u * tt * p2[1] + ttt * p3[1];
    pts.push([x, y]);
  }
  pts[pts.length - 1] = [p3[0], p3[1]];
  return pts;
}

function rotatePoint(x, y, cx, cy, angleDeg) {
  if (!angleDeg) return [x, y];
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = x - cx;
  const dy = y - cy;
  return [cx + dx * cos - dy * sin, cy + dx * sin + dy * cos];
}

export function sampleRectPoints(x, y, width, height, rotDeg = 0, roundRadius = 0, stepDeg = DEFAULT_ARC_STEP_DEG) {
  const w = Math.abs(Number(width) || 0);
  const h = Math.abs(Number(height) || 0);
  if (w <= 0 || h <= 0) return [];
  const x0 = Number(x) || 0;
  const y0 = Number(y) || 0;
  const r = Math.min(Math.max(0, Number(roundRadius) || 0), w / 2, h / 2);
  let pts;
  if (r <= 1e-6) {
    pts = [
      [x0, y0],
      [x0 + w, y0],
      [x0 + w, y0 + h],
      [x0, y0 + h],
    ];
  } else {
    const cornerSteps = Math.max(2, Math.ceil(90 / Math.max(1, stepDeg)));
    const corners = [
      { cx: x0 + w - r, cy: y0 + r, start: -Math.PI / 2 },
      { cx: x0 + w - r, cy: y0 + h - r, start: 0 },
      { cx: x0 + r, cy: y0 + h - r, start: Math.PI / 2 },
      { cx: x0 + r, cy: y0 + r, start: Math.PI },
    ];
    pts = [];
    for (const c of corners) {
      for (let i = 0; i <= cornerSteps; i++) {
        const a = c.start + (Math.PI / 2) * (i / cornerSteps);
        pts.push([c.cx + r * Math.cos(a), c.cy + r * Math.sin(a)]);
      }
    }
  }
  if (rotDeg && Math.abs(rotDeg) > 1e-6) {
    const cx = x0 + w / 2;
    const cy = y0 + h / 2;
    return pts.map((p) => rotatePoint(p[0], p[1], cx, cy, rotDeg));
  }
  return pts;
}

export function sampleCirclePoints(cx, cy, radius, steps = DEFAULT_CIRCLE_STEPS) {
  const r = Math.abs(Number(radius) || 0);
  if (r <= 0) return [];
  const n = Math.max(8, steps);
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    pts.push([Number(cx) + r * Math.cos(a), Number(cy) + r * Math.sin(a)]);
  }
  return pts;
}

/**
 * Discretize an EasyEDA TPCB_PolygonSourceArray into an ordered array of [x, y] points.
 * Also supports nested TPCB_PolygonSourceArray[] by returning the first ring unless
 * discretizeComplexPolygonSource() is called.
 */
export function discretizePolygonSource(source, options = {}) {
  if (!Array.isArray(source) || source.length === 0) return [];
  if (Array.isArray(source[0])) {
    return discretizePolygonSource(source[0], options);
  }
  const arcStepDeg = Number(options.arcStepDeg) || DEFAULT_ARC_STEP_DEG;
  const bezierSteps = Number(options.bezierSteps) || DEFAULT_BEZIER_STEPS;
  const circleSteps = Number(options.circleSteps) || DEFAULT_CIRCLE_STEPS;

  const head = source[0];
  if (head === 'R' && source.length >= 5) {
    return sampleRectPoints(source[1], source[2], source[3], source[4], source[5] || 0, source[6] || 0, arcStepDeg);
  }
  if (head === 'CIRCLE' && source.length >= 4) {
    return sampleCirclePoints(source[1], source[2], source[3], circleSteps);
  }

  const pts = [];
  let mode = 'L';
  let i = 0;
  const num = (idx) => {
    const v = Number(source[idx]);
    return Number.isFinite(v) ? v : null;
  };
  const current = () => (pts.length ? pts[pts.length - 1] : [0, 0]);

  while (i < source.length) {
    const token = source[i];
    if (typeof token === 'string') {
      const upper = token.toUpperCase();
      if (upper === 'L' || upper === 'ARC' || upper === 'CARC' || upper === 'C') {
        mode = upper;
        i += 1;
        continue;
      }
      if (upper === 'R' && i + 4 < source.length) {
        return sampleRectPoints(source[i + 1], source[i + 2], source[i + 3], source[i + 4], source[i + 5] || 0, source[i + 6] || 0, arcStepDeg);
      }
      if (upper === 'CIRCLE' && i + 3 < source.length) {
        return sampleCirclePoints(source[i + 1], source[i + 2], source[i + 3], circleSteps);
      }
      i += 1;
      continue;
    }

    if (mode === 'L') {
      const x = num(i);
      const y = num(i + 1);
      if (x === null || y === null) break;
      pts.push([x, y]);
      i += 2;
    } else if (mode === 'ARC' || mode === 'CARC') {
      const angle = num(i);
      const ex = num(i + 1);
      const ey = num(i + 2);
      if (angle === null || ex === null || ey === null) break;
      pts.push(...sampleArcPoints(current(), angle, [ex, ey], arcStepDeg));
      i += 3;
      // Subsequent numbers default back to line unless ARC repeated
      if (typeof source[i] === 'number') mode = 'ARC';
    } else if (mode === 'C') {
      const x1 = num(i);
      const y1 = num(i + 1);
      const x2 = num(i + 2);
      const y2 = num(i + 3);
      const x3 = num(i + 4);
      const y3 = num(i + 5);
      if (x1 === null || y1 === null || x2 === null || y2 === null || x3 === null || y3 === null) break;
      pts.push(...sampleCubicBezier(current(), [x1, y1], [x2, y2], [x3, y3], bezierSteps));
      i += 6;
    } else {
      i += 1;
    }
  }

  return pts;
}

export function discretizeComplexPolygonSource(source, options = {}) {
  if (!Array.isArray(source) || !source.length) return [];
  if (Array.isArray(source[0])) {
    return source
      .map((item) => dedupeConsecutivePoints(discretizePolygonSource(item, options)))
      .filter((ring) => ring.length >= 3);
  }
  const ring = dedupeConsecutivePoints(discretizePolygonSource(source, options));
  return ring.length >= 3 ? [ring] : [];
}

/**
 * Signed polygon area via shoelace formula (>0 CCW in Y-up, <0 CW).
 */
export function polygonSignedArea(ring) {
  if (!Array.isArray(ring) || ring.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    sum += x1 * y2 - x2 * y1;
  }
  return sum / 2;
}

export function polygonArea(ring) {
  return Math.abs(polygonSignedArea(ring));
}

export function pointInRing(x, y, ring) {
  if (!Array.isArray(ring) || ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersects = (yi > y) !== (yj > y)
      && x < ((xj - xi) * (y - yi)) / ((yj - yi) || 1e-12) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function pointInOutline(x, y, rings) {
  if (!Array.isArray(rings) || !rings.length) return false;
  let inside = false;
  for (const ring of rings) {
    if (pointInRing(x, y, ring)) inside = !inside;
  }
  return inside;
}

function extractRawPath(item, options = {}) {
  if (!item) return [];
  if (Array.isArray(item)) {
    if (item.length === 0) return [];
    if (Array.isArray(item[0]) || (item[0] && typeof item[0] === 'object')) {
      return item.map(normalizePt).filter(Boolean);
    }
    return discretizePolygonSource(item, options);
  }
  if (typeof item === 'object') {
    if (Array.isArray(item.points)) return item.points.map(normalizePt).filter(Boolean);
    if (Array.isArray(item.source)) return discretizePolygonSource(item.source, options);
  }
  return [];
}

/**
 * Stitch open outline segments and pre-closed polygon loops into closed rings
 * sorted descending by area (outer board contour first, internal cutouts after).
 */
export function stitchOutlineSegments(segments, options = {}) {
  const tolerance = Number(options.tolerance) || DEFAULT_STITCH_TOLERANCE;
  const closedRings = [];
  const openPaths = [];

  for (const seg of segments || []) {
    const pts = extractRawPath(seg, options);
    if (pts.length < 2) continue;
    const closedByEndpoints = pts.length >= 3 && pointsClose(pts[0], pts[pts.length - 1], tolerance);
    const isSelfClosedShape = Boolean(
      Array.isArray(seg) && (seg[0] === 'R' || seg[0] === 'CIRCLE'),
    );
    if (closedByEndpoints || isSelfClosedShape) {
      const clean = dedupeConsecutivePoints(pts, Math.min(tolerance * 0.1, 1e-4));
      if (clean.length >= 3 && polygonArea(clean) > 1e-8) {
        closedRings.push(clean);
        continue;
      }
    }
    // Strip consecutive duplicates from open path
    const open = [];
    for (const p of pts) {
      if (!open.length || !pointsClose(open[open.length - 1], p, 1e-6)) {
        open.push(p);
      }
    }
    if (open.length >= 2) openPaths.push(open);
  }

  const used = new Array(openPaths.length).fill(false);
  for (let i = 0; i < openPaths.length; i++) {
    if (used[i]) continue;
    used[i] = true;
    let chain = openPaths[i].slice();

    let progressed = true;
    while (progressed) {
      progressed = false;
      if (chain.length >= 3 && pointsClose(chain[0], chain[chain.length - 1], tolerance)) {
        break;
      }
      const head = chain[0];
      const tail = chain[chain.length - 1];
      let bestIdx = -1;
      let bestMode = '';
      let bestD2 = tolerance * tolerance;

      for (let j = 0; j < openPaths.length; j++) {
        if (used[j]) continue;
        const cand = openPaths[j];
        const cStart = cand[0];
        const cEnd = cand[cand.length - 1];

        const dTailStart = distSq(tail, cStart);
        if (dTailStart <= bestD2) {
          bestD2 = dTailStart;
          bestIdx = j;
          bestMode = 'tail-start';
        }
        const dTailEnd = distSq(tail, cEnd);
        if (dTailEnd <= bestD2) {
          bestD2 = dTailEnd;
          bestIdx = j;
          bestMode = 'tail-end';
        }
        const dHeadEnd = distSq(head, cEnd);
        if (dHeadEnd <= bestD2) {
          bestD2 = dHeadEnd;
          bestIdx = j;
          bestMode = 'head-end';
        }
        const dHeadStart = distSq(head, cStart);
        if (dHeadStart <= bestD2) {
          bestD2 = dHeadStart;
          bestIdx = j;
          bestMode = 'head-start';
        }
      }

      if (bestIdx !== -1) {
        used[bestIdx] = true;
        const cand = openPaths[bestIdx];
        if (bestMode === 'tail-start') {
          chain = chain.concat(cand.slice(1));
        } else if (bestMode === 'tail-end') {
          chain = chain.concat(cand.slice(0, -1).reverse());
        } else if (bestMode === 'head-end') {
          chain = cand.slice(0, -1).concat(chain);
        } else if (bestMode === 'head-start') {
          chain = cand.slice(1).reverse().concat(chain);
        }
        progressed = true;
      }
    }

    const clean = dedupeConsecutivePoints(chain, 1e-5);
    if (clean.length >= 3 && polygonArea(clean) > 1e-8) {
      closedRings.push(clean);
    }
  }

  closedRings.sort((a, b) => polygonArea(b) - polygonArea(a));
  return closedRings;
}

export function computeBounds(ringsOrPoints) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let count = 0;

  const visitPt = (pt) => {
    const p = normalizePt(pt);
    if (!p) return;
    if (p[0] < minX) minX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] > maxY) maxY = p[1];
    count += 1;
  };

  for (const item of ringsOrPoints || []) {
    if (Array.isArray(item) && Array.isArray(item[0])) {
      for (const pt of item) visitPt(pt);
    } else {
      visitPt(item);
    }
  }

  if (!count) {
    return { min_x: 0, min_y: 0, max_x: 0, max_y: 0 };
  }
  return {
    min_x: roundCoord(minX),
    min_y: roundCoord(minY),
    max_x: roundCoord(maxX),
    max_y: roundCoord(maxY),
  };
}
