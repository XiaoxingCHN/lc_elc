# 任务：网页端 2D 交互式 BOM（iBOM）查看器与离线上传（Wave 2C）

- Status: ready-for-agent
- Category: enhancement

- 目标/用户场景：把网页端项目中心（`/lab/projects`）子板卡片上现有的「iBOM 待生成 / iBOM 已就绪」占位升级为真正可用的 **2D 交互式 BOM（iBOM）焊接与检料视图**：
  1. 在电脑或平板浏览器里打开任意子板的 2D 板图，切换顶层/底层/双面、缩放平移、按位号/值/封装搜索；
  2. 点击 PCB 焊盘 ↔ BOM 列表双向高亮，右侧实时展示实验室在库数量、主库位码、在库实物袋追溯码、该项目缺料状态，并支持直达器件详情或发起拣货；
  3. 即使未安装 EDA 插件或拿到外部开源板子，也可在网页端直接拖入嘉立创导出的交互式 BOM HTML，浏览器本地纯文本解析压缩为 `ibom_json v1` 后上传保存（不执行 HTML 内脚本）。
  关联规格：[下版本三端统一演进规格](../../docs/requirements/NEXT_VERSION_TRI_PLATFORM.md) §3–§4。
- 当前问题及复现方法：
  1. `src/odoo/addons/lab_team_web/static/src/js/pages/projects.js` 第 590–591 行仅渲染静态文本 `iBOM 已就绪` / `iBOM 待生成`，无法点击查看或上传；
  2. 网页端缺少 2D 板图交互画布与浏览器侧嘉立创 iBOM HTML 纯文本解析器。
- 验收标准：
  1. **入口与权限**：在 `/lab/projects` 子板卡片提供「打开交互式 BOM」（`has_ibom == true` 时启用）与「上传 iBOM HTML」（有写权限时可见，支持拖放或选文件）；无权限时只读查看，上传入口隐藏且服务端仍鉴权。
  2. **2D 交互式板图视图**（独立模块 `static/src/js/ibom_viewer.js` + `static/src/css/workflow_ibom.css`）：
     - 严格遵守 `docs/design/tokens.json` 与 `PRINCIPLES.md`（深/浅双主题适配、禁止荧光绿配白字、禁止未定义 CSS 变量、禁止原生 `<select>`）；
     - 支持顶层 / 底层 / 双面视图切换（底层自动水平镜像符合实板翻面直觉）、滚轮缩放、拖拽平移、一键居中复位；
     - 渲染板框（含挖空）、可选顶/底面铜皮与丝印 SVG 底图、每颗器件封装与焊盘；
     - 左侧 BOM 分组表（按「值+封装+C 码」分组，支持展开位号与按位号/值/C 码/缺料筛选）；
     - **双向高亮**：点 BOM 行高亮该组全部器件焊盘并自动平滑对焦；点画布器件高亮对应 BOM 行；
     - **实时库存联动**：选中器件时显示来自 `ibom_get` 的实验室在库数、主库位码、在库实物袋追溯码列表、该项目占用与缺料数，提供跳转 `/lab/items/<key>` 链接；
     - **本地焊接/备料进度**：每组/每位号可勾选「已备料」「已焊接」，以 `project_id + board_id + ibom_sha256` 为键存入 `localStorage`（带导入/重置进度），绝不修改后端库存。
  3. **网页本地纯静态解析上传**（`static/src/js/ibom_parser.js`）：
     - 逻辑与 Wave 2B 的 `ibom_parser.js` 保持一致（纯静态状态机扫描 `bom_merge` + `web`，绝不 `eval` 或写入可执行 `innerHTML`）；
     - 解析后先预览摘要（板尺寸、顶/底层器件数、估算 JSON 大小），用户确认后再 POST `/lab/api/projects/board/ibom_save`。
  4. **响应式与测试**：
     - 桌面宽屏采用左右分栏（BOM 表 + 2D 画布），窄屏（≤900px）自动上下切换且无横向溢出（320–2560px）；
     - 新增 `lab_team_web` 契约测试与 `node --check` 语法检查、Node 纯解析器单测、Edge headless 静态交互预览；
     - 递增 `lab_team_web` 模块版本（如 `19.0.1.4.0`），通过 `python tools/repo_check.py`。
- 允许修改目录/接口：
  - `src/odoo/addons/lab_team_web/`（`__manifest__.py`、`views/workflow_project.xml`、`static/src/js/pages/projects.js`、`static/src/js/ibom_viewer.js`、`static/src/js/ibom_parser.js`、`static/src/js/workflow_core.js` RPC 映射、`static/src/css/workflow_ibom.css`、`tests/`）
  - `docs/operations/CURRENT_STATE.md`、`maintenance/registry/components.json`、`maintenance/registry/active-sources.json` 及新 `source-server-*.json`、`maintenance/tasks/`、`maintenance/handoffs/`。
  - **禁止修改**：`src/odoo/addons/lab_workflow/` 模型与 API（由 Wave 2A 负责）、`src/jlc-eda/`、`src/flutter/`、`deploy/`、历史 manifest。
- 业务不变量/依赖：
  - 前置依赖：Wave 2A（`/lab/api/projects/board/ibom_save`、`/lab/api/projects/board/ibom_get` 与 `ibom_json v1` 契约）；
  - 网页端只消费 `ibom_get` 联查返回的 `stock_index`，绝不拼接或混入立创商城现货数；
  - 所有 SVG 渲染仅挂载经后端清洗的几何元素或经 Canvas 绘制，禁止 `innerHTML` 注入未经清洗的用户 HTML；
  - 遵循 `PRINCIPLES.md` 不引入新的原生 `<select>`。
- 负责人/协作者及分工：待认领（Wave 2A 完成后即可与 Wave 2B / Wave 2D 并行开发）。
- 分支/起始commit/源码manifest：基于 Wave 2A 完成后提交与 `server` 源清单。
- 环境与凭据获取方式（只写位置，绝不写值）：本机 Python 3.12、Node.js（语法检查与解析器单测）、Edge headless（静态预览位于 Git 排除的 `local/preview/`）。不连接生产。
- 实施步骤：
  1. 在 `workflow_core.js` 注册 `boardIbomGet` 与 `boardIbomSave` RPC 方法；
  2. 实现 `static/src/js/ibom_parser.js`（纯静态解析嘉立创 iBOM HTML 为 `ibom_json v1`）并在 Node 下跑夹具单测；
  3. 实现 `static/src/js/ibom_viewer.js`（Canvas/SVG 2D 渲染、视口缩放平移、顶/底镜像、拾取命中、双向高亮、库存联查浮层、localStorage 焊接进度）与 `workflow_ibom.css`；
  4. 更新 `views/workflow_project.xml` 与 `static/src/js/pages/projects.js`，把子板占位升级为「打开交互式 BOM」与「上传 iBOM HTML」模态/抽屉；
  5. 新增 `lab_team_web` 契约测试，在 Edge headless 验证 320–2560px 无溢出与交互命中，运行全量测试与 `repo_check`。
- 测试命令、实际结果与退出码：
  - 待执行：`python -m unittest discover -s src/odoo/addons/lab_team_web/tests -v`
  - 待执行：`node --check src/odoo/addons/lab_team_web/static/src/js/ibom_viewer.js`
  - 待执行：`node --check src/odoo/addons/lab_team_web/static/src/js/ibom_parser.js`
  - 待执行：`node --check src/odoo/addons/lab_team_web/static/src/js/pages/projects.js`
  - 待执行：`python tools/repo_check.py`
  - 待执行：Edge headless 本地预览（320/768/1366/1920/2560px）。
- 未验证项及风险：
  - 超过 1,000 个焊盘的大板若直接全量 DOM SVG 节点可能掉帧，建议焊盘交互层采用 `<canvas>` 绘制、底图或外框用分层缓存，保证 60fps 平滑缩放；
  - 静态预览不替代真实登录态下真实 Odoo 数据的端到端验收。
- 发布文件、hash和回滚点：待完成后登记新 `server` 源清单；生产部署需单独授权。

## 进展

- 2026-12-17：任务书立项完成，状态 `ready-for-agent`。
