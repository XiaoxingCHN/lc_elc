#!/usr/bin/env node
/* ==========================================================================
 * 项目用料 P0 共享渲染器的纯逻辑测试（零依赖：node:vm + node:assert）
 * --------------------------------------------------------------------------
 * 运行（仓库根目录，Node ≥ 16）：
 *
 *     node server/ubuntu22.04/odoo_addons/lab_team_web/tests/test_project_materials_core.mjs
 *
 * 只测不依赖 DOM 的判定，避免在没有浏览器/Odoo 的本机把业务规则写错：
 *   * 缺料 = max(0, 需求 - 已发 - 已取消)，与契约口径一致；
 *   * done/cancelled 不再是可取消单据，其余状态仍可取消未发部分；
 *   * 状态表覆盖合同五态与行五态，标签不出现技术码。
 * 不测：真实 DOM 渲染、HTTP 响应形状（前者需要浏览器，后者见未执行的 HttpCase）。
 * ========================================================================== */
'use strict';

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOURCE_PATH = path.join(HERE, '..', 'static', 'src', 'js', 'workflow_project.js');

const source = fs.readFileSync(SOURCE_PATH, 'utf8');
const sandbox = {
  window: { LC: { fmt: { quantity: (v) => String(v) } } },
  console
};
vm.createContext(sandbox);
vm.runInContext(source, sandbox, { filename: 'workflow_project.js' });

const LCReq = sandbox.window.LCReq;
assert.ok(LCReq, 'workflow_project.js 未导出 window.LCReq');

const tests = [
  {
    name: '缺料数量 = 需求 - 已发 - 已取消',
    run() {
      assert.equal(LCReq.shortageOf({
        qty_required: 10, qty_issued: 3, qty_cancelled: 2
      }), 5);
    }
  },
  {
    name: '缺料不出现负数（超发不反向显示）',
    run() {
      assert.equal(LCReq.shortageOf({
        qty_required: 2, qty_issued: 5, qty_cancelled: 0
      }), 0);
    }
  },
  {
    name: '已完成 / 已取消单据不可再取消',
    run() {
      assert.equal(LCReq.cancellable({ state: 'done' }), false);
      assert.equal(LCReq.cancellable({ state: 'cancelled' }), false);
    }
  },
  {
    name: '待处理 / 处理中 / 部分发料仍可取消未发部分',
    run() {
      ['submitted', 'processing', 'partial'].forEach((state) => {
        assert.equal(LCReq.cancellable({ state }), true, state);
      });
    }
  },
  {
    name: '合同五态与行五态都有可读标签',
    run() {
      // vm 沙箱里的数组原型与宿主不同，先复制到宿主 realm 再 deepStrictEqual。
      const reqKeys = Array.from(LCReq.REQ_STATES.map((item) => item.key));
      const lineKeys = Array.from(LCReq.LINE_STATES.map((item) => item.key));
      assert.deepEqual(reqKeys,
        ['submitted', 'processing', 'partial', 'done', 'cancelled']);
      assert.deepEqual(lineKeys,
        ['pending', 'partial', 'done', 'short', 'cancelled']);
      LCReq.REQ_STATES.concat(LCReq.LINE_STATES).forEach((item) => {
        assert.ok(item.label && item.label !== item.key,
          '状态 ' + item.key + ' 仍显示技术码');
      });
    }
  }
];

let failed = 0;
for (const item of tests) {
  try {
    item.run();
    console.log('ok   - ' + item.name);
  } catch (error) {
    failed += 1;
    console.error('FAIL - ' + item.name);
    console.error('       ' + (error && error.message ? error.message : String(error)));
  }
}
console.log('');
console.log((tests.length - failed) + '/' + tests.length + ' passed, ' + failed + ' failed');
if (failed) process.exitCode = 1;