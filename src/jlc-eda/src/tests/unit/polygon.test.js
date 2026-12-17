import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeBounds,
  discretizeComplexPolygonSource,
  discretizePolygonSource,
  pointInOutline,
  pointInRing,
  polygonArea,
  polygonSignedArea,
  roundCoord,
  stitchOutlineSegments,
} from '../../shared/polygon.js';

test('discretizePolygonSource handles line mode, circle, rect, and arc', () => {
  const linePts = discretizePolygonSource([0, 0, 'L', 80, 0, 80, 50, 0, 50]);
  assert.deepEqual(linePts, [[0, 0], [80, 0], [80, 50], [0, 50]]);

  const rectPts = discretizePolygonSource(['R', 10, 20, 30, 40, 0, 0]);
  assert.deepEqual(rectPts, [[10, 20], [40, 20], [40, 60], [10, 60]]);

  const roundedRect = discretizePolygonSource(['R', 0, 0, 20, 10, 0, 2], { arcStepDeg: 30 });
  assert.ok(roundedRect.length > 8);

  const circlePts = discretizePolygonSource(['CIRCLE', 10, 20, 5], { circleSteps: 16 });
  assert.equal(circlePts.length, 16);
  assert.ok(Math.abs(circlePts[0][0] - 15) < 1e-6);
  assert.ok(Math.abs(circlePts[0][1] - 20) < 1e-6);

  const arcPts = discretizePolygonSource([10, 0, 'ARC', 90, 0, 10], { arcStepDeg: 30 });
  assert.ok(arcPts.length >= 4);
  assert.deepEqual(arcPts[0], [10, 0]);
  assert.deepEqual(arcPts[arcPts.length - 1], [0, 10]);
  // Midpoint along 90-deg CCW unit-scaled arc around origin should be (~7.071, ~7.071)
  const mid = arcPts[Math.floor(arcPts.length / 2)];
  assert.ok(Math.abs(Math.hypot(mid[0], mid[1]) - 10) < 1e-4);
});

test('discretizeComplexPolygonSource returns nested rings', () => {
  const rings = discretizeComplexPolygonSource([
    ['R', 0, 0, 50, 40, 0, 0],
    ['CIRCLE', 25, 20, 5],
  ]);
  assert.equal(rings.length, 2);
  assert.ok(polygonArea(rings[0]) > polygonArea(rings[1]));
});

test('stitchOutlineSegments chains reversed/out-of-order segments and keeps cutouts', () => {
  // Outer rectangle 100x60 split into 4 segments, unordered + one reversed
  const outerSegs = [
    [0, 0, 'L', 100, 0],
    [100, 60, 'L', 100, 0], // reversed!
    [0, 60, 'L', 0, 0],
    [100, 60, 'L', 0, 60],
  ];
  // Inner circular cutout
  const cutout = ['CIRCLE', 50, 30, 8];

  const rings = stitchOutlineSegments([...outerSegs, cutout]);
  assert.equal(rings.length, 2);
  assert.ok(Math.abs(polygonArea(rings[0]) - 6000) < 1e-4);
  assert.ok(polygonArea(rings[1]) > 180 && polygonArea(rings[1]) < 210);

  // Outer area first, cutout second; point-in-outline respects even-odd hole
  assert.equal(pointInRing(10, 10, rings[0]), true);
  assert.equal(pointInOutline(10, 10, rings), true);
  assert.equal(pointInOutline(50, 30, rings), false);
  assert.equal(pointInOutline(120, 30, rings), false);

  const bounds = computeBounds(rings);
  assert.deepEqual(bounds, { min_x: 0, min_y: 0, max_x: 100, max_y: 60 });
});

test('polygonSignedArea distinguishes CCW vs CW and roundCoord clears -0', () => {
  assert.equal(polygonSignedArea([[0, 0], [10, 0], [10, 10], [0, 10]]), 100);
  assert.equal(polygonSignedArea([[0, 0], [0, 10], [10, 10], [10, 0]]), -100);
  assert.ok(Object.is(roundCoord(-0.00001, 4), 0));
});
