# 任务：修复桌面网页 iBOM 勾选回顶与模板值显示

- Status: ready-for-human
- Category: bug

- 目标/用户场景：桌面网页端在 2D iBOM 的 BOM 列表中勾选「备 / 焊」时，列表应保持当前位置与焦点；器件值、型号不应显示为 `={Value}`、`={Manufacturer Part}` 等未展开的 EDA 模板字面量。iPad 默认浏览器目前无回顶问题。
- 当前问题及复现方法：
  1. 桌面端 `.lc-ibom-bom-list` 是独立滚动容器；`toggleGroupFlag()` / `toggleDesignatorFlag()` 触发 `renderBomList()` 清空并重建整张列表，容器 `scrollTop` 归零。iPad 窄屏下该列表改为页面滚动，所以看起来正常。
  2. 嘉立创 EDA 原语兜底路径直接把 `getState_Name()` / `getState_ManufacturerId()` 当成值，未展开 EDA 的 `={Property}` 模板。
- 验收标准：勾选「备 / 焊」、重置进度、展开/收起位号与选择 BOM 行时不回顶；搜索或筛选变化可回顶；EDA 原语读取与重新同步后的 iBOM 展示真实值/型号；旧 iBOM 数据中的模板字面量有安全显示兜底。
- 允许修改目录/接口：`src/odoo/addons/lab_team_web/static/src/js/ibom_viewer.js`、相关测试、`src/jlc-eda/src/main/eda_ibom.js`、相关测试、任务/交接与版本文档。不改业务库存、不改旧发布包、不连接生产。
- 业务不变量/依赖：进度仍仅存浏览器 `localStorage`，不写 Odoo 库存；iBOM 数据仍由 `lab_workflow` 的 `ibom_json` 契约校验；不执行 HTML 脚本。
- 负责人/协作者及分工：单人实施。
- 分支/起始commit/源码manifest：`main` @ `fcf3821`，当前活动源清单见 `maintenance/registry/active-sources.json`。
- 环境与凭据获取方式（只写位置，绝不写值）：本机 Node.js 运行 EDA/网页解析器单测；本机 Python 运行 `lab_team_web` 静态契约测试；不使用生产凭据。
- 实施步骤：
  1. 在 iBOM 查看器中为进度复选框标记组/位号与类型，勾选时原地同步检查状态，避免整表重建。
  2. `renderBomList()` 重建前保存 `scrollTop`，除搜索/筛选/新开 iBOM 外恢复滚动位置。
  3. 在 EDA 原语读取中复用 `resolveTemplateName()` 展开值、型号与厂商，并补充兜底字段。
  4. 在网页查看器中为旧数据未展开模板字面量增加显示兜底。
  5. 补测试并运行 Node、Python 与仓库检查。
- 测试命令、实际结果与退出码：
  - `node --test src/jlc-eda/src/tests/unit/*.test.js`：306 通过 / 0 失败，exit 0。
  - `npm --prefix src/jlc-eda run test:package`：26 通过 / 0 失败，exit 0；生成 `src/jlc-eda/build/lab-inventory-odoo_v4.9.1.eext`（SHA-256 `8dc0814155d5d4c5596cb9defcc1f94a3ca5440782176ab2e3bd10884c9fcb4d`）。
  - `D:\msys64\ucrt64\bin\python.exe -m unittest discover -s src/odoo/addons/lab_team_web/tests -p 'test_*.py'`：285 项通过 / 4 跳过，exit 0。
  - `node src/odoo/addons/lab_team_web/tests/test_ibom_parser.mjs`：6/6 通过；`node --check` 两个改动 JS 文件通过。
  - `tools/release.py snapshot`：已生成并激活 `source-server-ibom-desktop-scroll-20261217.json`、`source-eda-ibom-template-20261217.json`。
  - `D:\msys64\ucrt64\bin\python.exe tools/repo_check.py`：PASS 65 项 / 0 error（`--verify-payloads` PASS 93 项 / 0 error，仅既有 `known-payload-not-built` 警告）；`tools/generate_routes.py --check`：180 条路由一致；`git diff --check` exit 0。
- 未验证项及风险：真实 EDA 宿主中的重新同步、真实桌面浏览器登录态手测与生产部署不在本轮执行；旧 iBOM 数据彻底修正仍需在 EDA 重新同步一次。
- 发布文件、hash和回滚点：本轮仅本地源码、EDA 候选包与测试，不改 `releases/current`、`releases/history` 或生产；回滚源清单为 `source-server-web-overview-percent-20261217.json` 与 `source-eda-4.9.0-20261217.json`。

## 进展

- 2026-12-17：本地修复与单测完成，EDA 4.9.1 候选包重建，未部署生产。见[修复交接](../handoffs/2026-12-17-ibom-desktop-scroll-template.md)。
- 2026-12-18：网页 iBOM 滚动/模板值兜底已随 `lab_team_web 19.0.1.4.2` 部署；EDA `4.9.1` 仍未分发、未在真实宿主验收。见[部署交接](../handoffs/2026-12-18-client-1.5.1-38-deploy.md)。
