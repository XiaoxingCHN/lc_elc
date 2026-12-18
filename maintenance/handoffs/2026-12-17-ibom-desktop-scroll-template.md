# 维护交接：2026-12-17 网页 iBOM 桌面滚动与模板值修复

## 用户目标与已确认边界

- 用户确认桌面网页端勾选 iBOM BOM 列表的「备 / 焊」会自动回到顶部，iPad 默认浏览器正常；同时指出 BOM 行显示 `={Value}`、`={Manufacturer Part}`。
- 本轮只做本地源码、测试、候选包与登记；不改业务库存、不连接生产、不部署、不提交/推送。

## 当前权威源码、分支和版本

- `src/odoo/addons/lab_team_web`：`19.0.1.4.1` → `19.0.1.4.2`（本地候选，未部署）。
- `src/jlc-eda`：`4.9.0` → `4.9.1`（本地候选，未分发）。
- 现行生产仍为 `lab_team_web 19.0.1.4.1`，EDA 现行分发成品仍为 `4.6.0`。
- active source pointer 已切换到：
  - `maintenance/registry/source-server-ibom-desktop-scroll-20261217.json`
  - `maintenance/registry/source-eda-ibom-template-20261217.json`

## 已完成工作与实际证据

- **桌面回顶**：`src/odoo/addons/lab_team_web/static/src/js/ibom_viewer.js`
  - `toggleGroupFlag()` / `toggleDesignatorFlag()` / `resetProgress()` 改为 `syncBomProgressState()` 原地更新复选框、半选状态与标签，不再清空重建列表。
  - `renderBomList()` 重建前保存 `els.bomList.scrollTop`，默认恢复；仅搜索、筛选、新开 iBOM 使用 `{ resetScroll: true }` 回顶。
  - 复选框带 `data-lc-ibom-flag`、`data-lc-ibom-group-id` / `data-lc-ibom-designator`，可从 DOM 精确回写。
  - `groupDisplayValue()` 对旧数据中的 `={...}` 模板字面量使用库存名称、C 码或位号兜底显示。
- **模板值**：`src/jlc-eda/src/main/eda_ibom.js`
  - `resolveComponentIdentity()` 复用 `resolveTemplateName()` 展开 `getState_Name()` / `getState_ManufacturerId()` 中的 `={Value}`、`={Manufacturer Part}` 与厂商模板，并从 `OtherProperty` 做大小写不敏感回退；无法展开的模板不会写入 `ibom_json` 或 BOM 行。
- **测试**：
  - `node --test src/jlc-eda/src/tests/unit/*.test.js`：306 通过 / 0 失败，exit 0。
  - `npm --prefix src/jlc-eda run test:package`：26 通过 / 0 失败，exit 0；重建 `src/jlc-eda/build/lab-inventory-odoo_v4.9.1.eext`（SHA-256 `8dc0814155d5d4c5596cb9defcc1f94a3ca5440782176ab2e3bd10884c9fcb4d`，179,015 B）与 `lab-inventory-odoo_v4.9.1-bundle.zip`（SHA-256 `74b3425e91aaa2baebb340db23a4b3afe2fba2a01893e93c9ca0aad8c001598e`，188,657 B）。
  - `D:\msys64\ucrt64\bin\python.exe -m unittest discover -s src/odoo/addons/lab_team_web/tests -p 'test_*.py'`：285 项（4 个 Odoo 用例跳过）通过，exit 0。
  - `node src/odoo/addons/lab_team_web/tests/test_ibom_parser.mjs`：6/6 通过。
  - `node --check` 检查 `ibom_viewer.js`、`eda_ibom.js` 通过。
  - `D:\msys64\ucrt64\bin\python.exe tools/repo_check.py`：PASS，65 项 / 0 error；`--verify-payloads`：PASS，93 项 / 0 error；唯一既有 warning 为 `known-payload-not-built`（`production-py312-rebuild`）。
  - `tools/generate_routes.py --check`：180 条路由一致，exit 0；`git -c core.safecrlf=false diff --check`：exit 0。

## 剩余工作与阻塞

- 生产部署未授权、未执行；上线时需分别升级 `lab_team_web 19.0.1.4.2`、重新分发并安装 `jlc-eda 4.9.1`，再在 EDA 对已有子板重新执行「从 PCB 同步板图（iBOM）」一次，才能把旧 `ibom_json` 中的模板字面量替换为真实值。
- 需在真实桌面浏览器（登录态）核对长 BOM 列表滚动与勾选；iPad 原布局不受影响。
- 真实嘉立创 EDA 宿主中的原语读取、打包安装与重新同步尚未验收。
- Odoo HttpCase 未跑；本轮只验证了静态契约与纯解析/原语单元。

## 依赖和产物

- EDA 本机候选：`src/jlc-eda/build/lab-inventory-odoo_v4.9.1.eext`、`src/jlc-eda/build/lab-inventory-odoo_v4.9.1-bundle.zip`。
- `lab_team_web` 无独立安装包，按 Odoo 模块升级流程发布。
- 未覆盖 `releases/current/` 或 `releases/history/` 中的任何正式成品。

## 生产状态和回滚

- 未连接、未写入生产；生产状态保持不变。
- 回滚以现有 `maintenance/registry/source-server-web-overview-percent-20261217.json` 与 EDA `source-eda-4.9.0-20261217.json` 为准；本轮未改旧源清单、旧发布登记与历史交接。
