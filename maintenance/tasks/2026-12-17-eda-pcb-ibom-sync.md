# 任务：EDA 插件从 PCB 同步板图与 iBOM 纯静态解析（Wave 2B）

- Status: ready-for-agent
- Category: enhancement

- 目标/用户场景：工程师在嘉立创 EDA 专业版画完或改完 PCB 后，在插件的「项目用料」页点击「从 PCB 同步板图」，一键提取板框、器件焊盘几何、顶/底面铜皮与丝印矢量 SVG，直接上传至 Odoo 对应子板的 `ibom_json`（空子板顺带导入 BOM），供网页端（Wave 2C）和 Flutter 客户端（Wave 2D）即时打开 2D 交互式 BOM。
  关联规格：[下版本三端统一演进规格](../../docs/requirements/NEXT_VERSION_TRI_PLATFORM.md) §3–§4。
- 当前问题及复现方法：
  1. `src/jlc-eda/src/main/eda_assets.js` 目前仅导出 `bom_csv`、`pnp_csv`、`pcb_pdf`、`project_archive`，未调用 `eda.pcb_ManufactureData.getInteractiveBomFile` 或 `pcb_PrimitiveComponent` 提取板图几何；
  2. `src/jlc-eda/src/main/api.js` 未对接 `projects/board/ibom_save` 与 `ibom_get`；
  3. 同步工程资料页签尚无「从 PCB 同步板图（iBOM）」交互与进度反馈。
- 验收标准：
  1. **纯静态嘉立创 iBOM HTML 解析器**（`src/jlc-eda/src/shared/ibom_parser.js`）：
     - 独立纯函数模块，零外部依赖、**不执行任何 HTML 内脚本、不用 `eval`、不用 `new URL()`**；
     - 用大括号深度状态机提取 `window.files.bom_merge` 与 `window.files.web`，产出符合 `ibom_json v1` 规范的 `outline`、`bounds`、`components[].pads`、`surfaces.{top_svg, bottom_svg}` 以及可选 `bom_rows`；
     - 处理板内挖空（多环）、顶/底面层号（铜皮 1/2、丝印 3/4、阻焊 5/6、板框 11、钻孔 12、焊盘 50）及坐标 `mm` 归一化。
  2. **PCB 原语 API 兜底读取**（`src/jlc-eda/src/main/eda_ibom.js`）：
     - 优先尝试 `eda.pcb_ManufactureData.getInteractiveBomFile('board')` 并交给纯解析器；
     - 若该内部 SDK 接口不可用或失败，自动回退 `eda.pcb_PrimitivePolyline.getAll()`（离散化 `getSource()`，绕开 `discretize` 未实现）+ `eda.pcb_PrimitiveComponent.getAll()` + `getAllPinsByPrimitiveId()`；
     - 正确处理已实测的 SDK 单位坑：焊盘 mm/mil 混用启发式校正、钻孔 `10-mil` 单位、多边形焊盘板坐标转相对坐标、切 PCB 后 `openDocument` 轮询与 500ms settle；
     - 同步过程中向 iframe 推送读取进度（`done / total`）。
  3. **上传与子板绑定交互**：
     - 严格遵循「子板不自动创建」不变量：必须由操作员在「项目用料」选择既有项目与既有子板（多 PCB 时弹出 PCB 选择器）；
     - 调用 `/lab/api/eda/projects/board/ibom_save`，返回 sha256、器件数及是否同步了 BOM；上传前检查体量上限（超 2 MB 优先降级省略次要铜皮路径再校验，仍超限则给出明确提示）；
     - 显示当前子板「iBOM 已同步（时间 / 器件数）」状态。
  4. **测试覆盖**：
     - 使用脱敏合成的嘉立创 iBOM HTML 夹具和模拟 PCB 原语夹具编写全面单测（含挖空、圆/椭圆/矩形/多边形焊盘、mm/mil 混用、异常 HTML 拒绝、无脚本注入）；
     - `npm run test:all`、`npm run verify`、`python tools/repo_check.py` 全绿；版本号独立递增（基于 Wave 1 后版本递增，如 `4.7.0` → `4.8.0`）。
- 允许修改目录/接口：
  - `src/jlc-eda/`（`src/shared/ibom_parser.js`、`src/shared/polygon.js`、`src/main/eda_ibom.js`、`src/main/api.js`、`src/main/index.js`、`src/iframe/` 项目用料页签、`src/tests/`、`package.json`、`extension.json`、`CHANGELOG.md`）
  - `maintenance/registry/components.json`、`maintenance/registry/active-sources.json` 及新 `source-eda-*.json`、`maintenance/tasks/`、`maintenance/handoffs/`。
  - **禁止修改**：`src/odoo/`、`src/flutter/`、`deploy/`、历史 manifest。
- 业务不变量/依赖：
  - 前置依赖：Wave 1（模块化后的 `src/jlc-eda/src/iframe/`）与 Wave 2A（`/lab/api/eda/projects/board/ibom_save` 与 `ibom_json v1` 契约）；
  - 严禁静默创建子板；严禁执行外部 HTML 脚本；严禁修改或绕过 Odoo 库存账；
  - 沿用既有 extension UUID `1329a87d576b4b8cbb8592b1c1012b8b`。
- 负责人/协作者及分工：待认领（Wave 1 与 Wave 2A 契约冻结后即可开工）。
- 分支/起始commit/源码manifest：基于 Wave 1 完成后的提交与 `eda` 源清单。
- 环境与凭据获取方式（只写位置，绝不写值）：本机 Node.js 离线构建与单测；真机验收需嘉立创 EDA 专业版 4.x 与一块含真实板框/器件的测试 PCB。
- 实施步骤：
  1. 实现 `src/shared/polygon.js`（折线/圆弧离散化、外轮廓拼接、内外环面积与包含判定）及单元测试；
  2. 实现 `src/shared/ibom_parser.js`（静态扫描 `bom_merge` / `web` → `ibom_json v1` + 顶底面轻量 SVG）及夹具单测；
  3. 实现 `src/main/eda_ibom.js`（多 PCB 列表/切换/settle、`getInteractiveBomFile` 优先 + 原语 API 兜底、单位校正与进度事件）；
  4. 在 `src/main/api.js`、`src/main/index.js` 接入 `projects.board.ibom_save` / `ibom_get` 与 `pcb.syncIbom` 桥接；
  5. 在项目用料页签接入「从 PCB 同步板图」按钮、多 PCB 选择器、进度条与结果提示；
  6. 运行 `npm run test:all`、`npm run verify`、`repo_check`，冻结新源清单并记录真机验收项。
- 测试命令、实际结果与退出码：
  - 待执行：`npm --prefix src/jlc-eda run test:all`
  - 待执行：`npm --prefix src/jlc-eda run verify`
  - 待执行：`python tools/repo_check.py`
  - 待执行（真机人工）：在嘉立创 EDA 4.x 打开真实测试 PCB，执行「从 PCB 同步板图」并核对生成 JSON 与 SVG。
- 未验证项及风险：
  - `eda.pcb_ManufactureData.getInteractiveBomFile` 属 SDK 内部接口，不同嘉立创 EDA 4.x 小版本可能返回值格式变化，必须保证原语 API 兜底链路同样在真机可用；
  - 器件数超 500 颗的大板原语遍历耗时较长，需展示明确进度与防重复点击锁。
- 发布文件、hash和回滚点：待完成后登记新 `.eext`、`bundle.zip`、SHA256 与源清单；回滚点为 Wave 1 成品。

## 进展

- 2026-12-17：任务书立项完成，状态 `ready-for-agent`。
