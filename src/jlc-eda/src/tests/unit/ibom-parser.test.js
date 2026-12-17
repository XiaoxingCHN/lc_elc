import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
  IBOM_MAX_JSON_BYTES,
  extractAssignedJson,
  parseInteractiveBomHtml,
  sanitizeSvg,
} from '../../shared/ibom_parser.js';

function buildFixtureHtml({
  bomMergeObj,
  webObj,
  extraNoise = '',
} = {}) {
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>iBOM</title></head>
<body>
<script>
window.files = window.files || {};
// braces inside string literals should not confuse brace-depth scanner
window.files.bom_merge = ${JSON.stringify(bomMergeObj)};
${webObj ? `window.files.web = ${JSON.stringify(webObj)};` : ''}
${extraNoise}
</script>
</body>
</html>`;
}

test('extractAssignedJson handles nested braces and string literals without eval', () => {
  const html = buildFixtureHtml({
    bomMergeObj: {
      note: 'curly { } and \\"quote\\" test',
      edges: [],
      components: [],
    },
  });
  const parsed = extractAssignedJson(html, 'bom_merge');
  assert.equal(parsed.note, 'curly { } and \\"quote\\" test');
});

test('parseInteractiveBomHtml builds ibom_json v1 with outline, cutout, top/bottom pads, and bomRows', () => {
  const html = buildFixtureHtml({
    bomMergeObj: {
      unit: 'mm',
      edges: [
        { type: 'segment', start: [0, 0], end: [80, 0] },
        { type: 'segment', start: [80, 0], end: [80, 50] },
        { type: 'segment', start: [80, 50], end: [0, 50] },
        { type: 'segment', start: [0, 50], end: [0, 0] },
        { type: 'circle', start: [40, 25], radius: 3 },
      ],
      bom: {
        both: [
          [1, '10k', 'R0603', [['R1', 0]], { 'Supplier Part': 'c25804', Manufacturer: 'UNI-ROYAL', 'Manufacturer Part': '0603WAF1002T5E' }],
          [1, 'Type-C', 'USB-C-16P', [['J1', 1]], { lcsc: 'C2765186' }],
        ],
      },
      footprints: [
        {
          ref: 'R1',
          layer: 'F',
          bbox: { pos: [12.34567, 23.45678], angle: 90 },
          pads: [
            { pos: [12.34567, 24.205], size: [0.9, 0.8], shape: 'rect', angle: 90, layers: ['F'] },
            { pos: [12.34567, 22.705], size: [0.9, 0.8], shape: 'oval', angle: 90, layers: ['F'] },
          ],
        },
        {
          ref: 'J1',
          layer: 'B',
          pos: [40, 48],
          rotation: 180,
          pads: [
            { pos: [38, 48], size: [1.0, 1.0], shape: 'circle', layers: ['F', 'B'], drillsize: [0.6, 0.6] },
            {
              pos: [42, 48],
              size: [1.2, 1.2],
              shape: 'custom',
              layers: ['B'],
              polygons: [[[41.4, 47.4], [42.6, 47.4], [42.6, 48.6], [41.4, 48.6]]],
            },
          ],
        },
      ],
    },
    webObj: {
      top_svg: '<svg viewBox="0 0 80 50"><g stroke="#c9ff3f"><path d="M0 0 L80 0"/><script>alert(1)</script></g></svg>',
      bottom_svg: '<svg viewBox="0 0 80 50" onload="evil()"><rect x="1" y="2" width="10" height="5" style="fill:red"/></svg>',
    },
  });

  const { ibom, bomRows, meta } = parseInteractiveBomHtml(html, {
    boardName: 'MainBoard',
    pcbUuid: 'pcb-uuid-123',
    exportedAt: '2026-12-17T08:00:00Z',
  });

  assert.equal(ibom.schema_version, 1);
  assert.equal(ibom.unit, 'mm');
  assert.equal(ibom.y_up, true);
  assert.equal(ibom.source.kind, 'eda_ibom_html');
  assert.equal(ibom.source.board_name, 'MainBoard');
  assert.equal(ibom.source.pcb_uuid, 'pcb-uuid-123');
  assert.deepEqual(ibom.bounds, { min_x: 0, min_y: 0, max_x: 80, max_y: 50 });
  assert.equal(ibom.outline.length, 2); // outer + circular cutout

  assert.equal(ibom.components.length, 2);
  const r1 = ibom.components[0];
  assert.equal(r1.designator, 'R1');
  assert.equal(r1.layer, 'top');
  assert.equal(r1.x, 12.3457);
  assert.equal(r1.y, 23.4568);
  assert.equal(r1.footprint, 'R0603');
  assert.equal(r1.value, '10k');
  assert.equal(r1.lcsc_code, 'C25804');
  assert.equal(r1.pads[0].shape, 'rect');
  assert.equal(r1.pads[1].shape, 'oval');

  const j1 = ibom.components[1];
  assert.equal(j1.layer, 'bottom');
  assert.equal(j1.pads[0].shape, 'ellipse');
  assert.equal(j1.pads[0].layer, 'multi');
  assert.equal(j1.pads[0].hole, 0.6);
  assert.equal(j1.pads[1].shape, 'polygon');
  // polygon pad points normalized relative to pad center [42, 48]
  assert.deepEqual(j1.pads[1].points[0], [-0.6, -0.6]);

  // SVG sanitized
  assert.ok(ibom.surfaces.top_svg.includes('<path d="M0 0 L80 0"/>'));
  assert.ok(!ibom.surfaces.top_svg.includes('<script'));
  assert.ok(!ibom.surfaces.bottom_svg.includes('onload'));
  assert.ok(!ibom.surfaces.bottom_svg.includes('style='));

  assert.equal(bomRows.length, 2);
  assert.equal(bomRows[0].lcsc_code, 'C25804');
  assert.equal(meta.surfacesDropped, false);
});

test('sanitizeSvg blocks XSS payloads, foreignObject, href, javascript: and invalid transforms', () => {
  const dirty = `<!DOCTYPE svg>
<svg viewBox="0 0 10 10" onclick="alert(1)" href="javascript:alert(1)">
  <foreignObject><body xmlns="http://www.w3.org/1999/xhtml"><script>x()</script></body></foreignObject>
  <path d="M0 0 L5 5" transform="translate(1,2) url(evil)" fill="url(#p)" xlink:href="#x"/>
  <circle cx="5" cy="5" r="2" fill="#fff"/>
</svg>`;
  const clean = sanitizeSvg(dirty);
  assert.ok(clean);
  assert.ok(!clean.includes('DOCTYPE'));
  assert.ok(!clean.includes('onclick'));
  assert.ok(!clean.includes('foreignObject'));
  assert.ok(!clean.includes('javascript:'));
  assert.ok(!clean.includes('url('));
  assert.ok(!clean.includes('xlink:href'));
  assert.ok(clean.includes('<circle cx="5" cy="5" r="2" fill="#fff"/>'));
});

test('oversize > 2 MB drops surfaces first, and errors cleanly if still > 2 MB', () => {
  // Huge SVG (>2 MB) but small components -> drops surfaces and succeeds
  const bigPath = 'M0 0 ' + 'L1 1 '.repeat(450000);
  const htmlDropSurfaces = buildFixtureHtml({
    bomMergeObj: {
      outline: [[[0, 0], [10, 0], [10, 10], [0, 10]]],
      components: [{ designator: 'R1', layer: 'top', x: 5, y: 5, rotation: 0, pads: [] }],
    },
    webObj: {
      top_svg: `<svg viewBox="0 0 10 10"><path d="${bigPath}"/></svg>`,
    },
  });
  const res = parseInteractiveBomHtml(htmlDropSurfaces);
  assert.equal(res.meta.surfacesDropped, true);
  assert.equal(res.ibom.surfaces, undefined);
  assert.ok(res.meta.byteLength <= IBOM_MAX_JSON_BYTES);

  // Huge components (>2 MB without surfaces) -> throws clear error
  const comps = [];
  for (let i = 0; i < 4500; i++) {
    comps.push({
      designator: 'R' + i,
      layer: 'top',
      x: i,
      y: 0,
      rotation: 0,
      footprint: 'R0603_LONG_PACKAGE_NAME_PADDING_FOR_SIZE_' + i,
      value: '10k_PRECISION_RESISTOR_VALUE_PADDING_' + i,
      pads: [
        { x: i - 0.5, y: 0, width: 0.8, height: 0.9, shape: 'rect', rotation: 0, layer: 'top', hole: 0 },
        { x: i + 0.5, y: 0, width: 0.8, height: 0.9, shape: 'rect', rotation: 0, layer: 'top', hole: 0 },
        { x: i + 1.5, y: 0, width: 0.8, height: 0.9, shape: 'rect', rotation: 0, layer: 'top', hole: 0 },
        { x: i + 2.5, y: 0, width: 0.8, height: 0.9, shape: 'rect', rotation: 0, layer: 'top', hole: 0 },
      ],
    });
  }
  const hugeHtml = buildFixtureHtml({
    bomMergeObj: {
      outline: [[[0, 0], [100, 0], [100, 100], [0, 100]]],
      components: comps,
    },
  });
  assert.throws(() => parseInteractiveBomHtml(hugeHtml), /2 MB/);
});

test('ibom_parser and polygon modules contain no eval, new Function, or new URL', async () => {
  const parserSrc = await readFile(new URL('../../shared/ibom_parser.js', import.meta.url), 'utf8');
  const polySrc = await readFile(new URL('../../shared/polygon.js', import.meta.url), 'utf8');
  for (const src of [parserSrc, polySrc]) {
    assert.equal(/\beval\s*\(/.test(src), false);
    assert.equal(/\bnew\s+Function\b/.test(src), false);
    assert.equal(/\bnew\s+URL\b/.test(src), false);
  }
});
