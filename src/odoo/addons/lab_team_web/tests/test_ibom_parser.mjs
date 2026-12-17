#!/usr/bin/env node
/* ==========================================================================
 * ibom_parser.js 纯静态解析器单元测试（零外部依赖：node:assert + node:module）
 * ========================================================================== */
'use strict';

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PARSER_PATH = path.join(HERE, '..', 'static', 'src', 'js', 'ibom_parser.js');
const parser = require(PARSER_PATH);

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log('ok   - ' + name);
    passed += 1;
  } catch (err) {
    console.error('FAIL - ' + name + '\n  ' + (err && err.stack ? err.stack : err));
    failed += 1;
  }
}

test('静态源码不包含 eval / new Function / innerHTML / document.write', () => {
  const src = fs.readFileSync(PARSER_PATH, 'utf8');
  const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.equal(/\beval\s*\(/.test(codeOnly), false);
  assert.equal(/new\s+Function\s*\(/.test(codeOnly), false);
  assert.equal(/\.innerHTML\b/.test(codeOnly), false);
  assert.equal(/document\.write\s*\(/.test(codeOnly), false);
});

test('解析嘉立创 iBOM HTML：板框+挖空、顶底层器件、多种焊盘与铜皮/丝印 SVG', () => {
  const bomMerge = {
    bom: [
      {
        Designator: 'R1, R2',
        Value: '10k {1%}',
        Footprint: 'R0603',
        'Supplier Part': 'C25804',
      },
      {
        Designator: 'U1',
        Value: 'STM32G431',
        Footprint: 'LQFP-48',
        LCSC: 'c001234',
      },
    ],
  };

  const web = {
    boardName: 'PowerCtrl_Rev2',
    unit: 'mm',
    edges: [
      { type: 'segment', start: [0, 0], end: [80, 0] },
      { type: 'segment', start: [80, 0], end: [80, 50] },
      { type: 'segment', start: [80, 50], end: [0, 50] },
      { type: 'segment', start: [0, 50], end: [0, 0] },
    ],
    cutouts: [
      [[20, 20], [30, 20], [30, 30], [20, 30]],
    ],
    layers: {
      '1': [{ start: [12, 24], end: [20, 24], width: 0.25 }],
      '2': [{ start: [40, 10], end: [50, 10], width: 0.3 }],
      '3': [{ type: 'rect', x: 10, y: 22, width: 4, height: 4, widthStroke: 0.12 }],
      '4': [{ type: 'circle', cx: 45, cy: 15, r: 2 }],
    },
    components: [
      {
        ref: 'R1',
        layer: 'F',
        x: 12.34567,
        y: 23.45678,
        rotation: 90,
        pads: [
          { pos: [12.34567, 24.2], size: [0.9, 0.8], shape: 'rect', angle: 90, layers: ['F'] },
          { pos: [12.34567, 22.7], size: [0.9, 0.8], shape: 'oval', angle: 90, layers: ['F'] },
        ],
      },
      {
        ref: 'U1',
        layer: 'B',
        x: 45.0,
        y: 15.0,
        rotation: 0,
        pads: [
          { pos: [44.0, 15.0], size: [0.6, 0.6], shape: 'circle', layers: ['B'] },
          {
            pos: [46.0, 15.0],
            size: [1.5, 1.5],
            shape: 'polygon',
            layers: ['F', 'B'],
            drillsize: 0.8,
            points: [[-0.6, -0.6], [0.6, -0.6], [0.6, 0.6], [-0.6, 0.6]],
          },
        ],
      },
    ],
  };

  const html = [
    '<!DOCTYPE html><html><head><title>iBOM</title></head><body>',
    '<script>window.files = window.files || {};</script>',
    '<script>',
    'window.files.bom_merge = ' + JSON.stringify(bomMerge) + ';',
    'window.files.web = ' + JSON.stringify(web) + ';',
    '</script>',
    '</body></html>',
  ].join('\n');

  const result = parser.parseIbomHtml(html);
  assert.equal(result.ibom.schema_version, 1);
  assert.equal(result.ibom.unit, 'mm');
  assert.equal(result.ibom.y_up, true);
  assert.equal(result.ibom.source.kind, 'web_ibom_html');
  assert.equal(result.ibom.source.board_name, 'PowerCtrl_Rev2');

  // 外框 + 1 个挖空环
  assert.equal(result.ibom.outline.length, 2);
  assert.equal(result.ibom.outline[0].length, 4);
  assert.equal(result.ibom.outline[1].length, 4);
  assert.deepEqual(result.ibom.bounds, { min_x: 0, min_y: 0, max_x: 80, max_y: 50 });

  // 器件与 BOM 合并
  assert.equal(result.ibom.components.length, 2);
  const r1 = result.ibom.components[0];
  assert.equal(r1.designator, 'R1');
  assert.equal(r1.layer, 'top');
  assert.equal(r1.x, 12.3457);
  assert.equal(r1.y, 23.4568);
  assert.equal(r1.value, '10k {1%}');
  assert.equal(r1.footprint, 'R0603');
  assert.equal(r1.lcsc_code, 'C25804');
  assert.equal(r1.pads[0].shape, 'rect');
  assert.equal(r1.pads[1].shape, 'oval');

  const u1 = result.ibom.components[1];
  assert.equal(u1.designator, 'U1');
  assert.equal(u1.layer, 'bottom');
  assert.equal(u1.lcsc_code, 'C1234');
  assert.equal(u1.pads[0].shape, 'ellipse');
  assert.equal(u1.pads[0].layer, 'bottom');
  assert.equal(u1.pads[1].shape, 'polygon');
  assert.equal(u1.pads[1].layer, 'multi');
  assert.equal(u1.pads[1].hole, 0.8);

  // 矢量底图 SVG
  assert.ok(result.ibom.surfaces.top_svg.includes('<svg '));
  assert.ok(result.ibom.surfaces.bottom_svg.includes('<svg '));
  assert.equal(result.summary.topCount, 1);
  assert.equal(result.summary.bottomCount, 1);
  assert.equal(result.summary.padCount, 4);
  assert.equal(result.summary.widthMm, 80);
  assert.equal(result.summary.heightMm, 50);
  assert.equal(result.summary.hasSurfaces, true);
});

test('支持字符串字面量包裹的 window.files[name] 与表格形式 bom_merge', () => {
  const bomTable = {
    headers: ['Designator', 'Value', 'Footprint', 'LCSC Part'],
    rows: [
      ['C1,C2', '100nF', 'C0402', 'C1525'],
    ],
  };
  const webObj = {
    outline: [[[0, 0], [10, 0], [10, 10], [0, 10]]],
    components: [
      { designator: 'C1', layer: 'top', x: 5, y: 5, rotation: 0, pads: [] },
    ],
  };
  const html = '<script>' +
    'window.files["bom_merge"] = ' + JSON.stringify(JSON.stringify(bomTable)) + ';\n' +
    'window.files[\'web\'] = ' + JSON.stringify(webObj) + ';\n' +
    '</script>';

  const res = parser.parseIbomHtml(html);
  assert.equal(res.ibom.components[0].value, '100nF');
  assert.equal(res.ibom.components[0].footprint, 'C0402');
  assert.equal(res.ibom.components[0].lcsc_code, 'C1525');
});

test('XSS 载荷不执行，原型污染键 __proto__ 被过滤', () => {
  let executed = false;
  globalThis.__xssFired = () => { executed = true; };

  const dirtyHtml = `
    <html><body>
      <img src="x" onerror="globalThis.__xssFired()">
      <script>globalThis.__xssFired();</script>
      <script>
        window.files.bom_merge = {"bom":[{"Designator":"R1","Value":"<script>alert(1)<\\/script>","LCSC":"C25804"}]};
        window.files.web = {
          "__proto__": {"polluted": true},
          "outline": [[[0,0],[20,0],[20,10],[0,10]]],
          "components": [{"ref":"R1","layer":"F","x":5,"y":5,"pads":[{"pos":[5,5],"size":[1,1],"shape":"rect","layers":["F"]}]}]
        };
      </script>
    </body></html>
  `;

  const res = parser.parseIbomHtml(dirtyHtml);
  assert.equal(executed, false);
  assert.equal(({}).polluted, undefined);
  assert.equal(res.ibom.components[0].value, '<script>alert(1)</script>');
  delete globalThis.__xssFired;
});

test('超过 2 MB 时优雅省略 surfaces 铜皮底图并附带警告', () => {
  const manyTracks = [];
  for (let i = 0; i < 130000; i += 1) {
    manyTracks.push({
      start: [Number((i * 0.01).toFixed(2)), 0],
      end: [Number((i * 0.01 + 0.005).toFixed(3)), 1],
      width: 0.2,
    });
  }
  const bigWeb = {
    outline: [[[0, 0], [100, 0], [100, 50], [0, 50]]],
    layers: { '1': manyTracks },
    components: [
      { ref: 'R1', layer: 'top', x: 10, y: 10, pads: [{ x: 10, y: 10, width: 1, height: 1, shape: 'rect', layer: 'top' }] },
    ],
  };
  const html = '<script>window.files.web = ' + JSON.stringify(bigWeb) + ';</script>';
  const res = parser.parseIbomHtml(html);
  assert.equal(res.ibom.surfaces, undefined);
  assert.equal(res.summary.hasSurfaces, false);
  assert.ok(res.warnings.length > 0);
  assert.ok(res.summary.byteSize <= parser.MAX_JSON_BYTES);
});

test('缺少 window.files.web 或器件数超限时明确拒绝', () => {
  assert.throws(() => parser.parseIbomHtml('<html><body>empty</body></html>'));
  assert.throws(() => parser.parseIbomHtml(''));

  const comps = [];
  for (let i = 0; i < parser.MAX_COMPONENTS + 1; i += 1) {
    comps.push({ ref: 'R' + i, layer: 'top', x: 1, y: 1, pads: [] });
  }
  const overHtml = '<script>window.files.web = ' + JSON.stringify({ outline: [], components: comps }) + ';</script>';
  assert.throws(() => parser.parseIbomHtml(overHtml), /超过上限/);
});

console.log('\n' + passed + '/' + (passed + failed) + ' passed, ' + failed + ' failed');
if (failed > 0) process.exit(1);
