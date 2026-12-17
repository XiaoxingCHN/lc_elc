# 任务：后端 iBOM 结构化契约、读写接口与网关白名单（Wave 2A）

- Status: ready-for-agent
- Category: enhancement

- 目标/用户场景：为网页端（Wave 2C）、Flutter 三端客户端（Wave 2D）和 EDA 插件（Wave 2B）提供统一的 2D 交互式 BOM（iBOM）后端存储、校验与实时库存联查接口，直接落地 `lab.project.board.ibom_json` 预留字段，并同步更新公网网关精确白名单模板与契约测试。
  关联规格：[下版本三端统一演进规格](../../docs/requirements/NEXT_VERSION_TRI_PLATFORM.md) §3–§4。
- 当前问题及复现方法：
  1. `src/odoo/addons/lab_workflow/models/lab_project.py` 中 `lab.project.board` 已定义 `ibom_json = fields.Text(...)` 与 `has_ibom`，但尚无校验工具、保存/读取 API 与实时库存/库位/袋/缺料拼装逻辑；
  2. `src/odoo/addons/lab_eda/controllers/lab_eda_api.py` 尚无 `/lab/api/eda/projects/board/ibom_save` 与 `ibom_get` 端点；
  3. `deploy/ubuntu22.04/bore/nginx/bore-public-allowlist.conf.template` 未登记上述 4 条精确路由，若仅写后端代码，公网访问将返回 404。
- 验收标准：
  1. **纯 Python 校验与清洗模块**（`src/odoo/addons/lab_workflow/tools/ibom_schema.py`）：
     - 校验 `schema_version == 1`、`unit == 'mm'`、`bounds`、`outline`、`components`、`pads` 合法性；
     - 强制体量上限（默认 `2 MB`、最多 `5,000` 器件、`50,000` 焊盘），超限返回明确 `VALIDATION_ERROR`；
     - 对可选 `surfaces.top_svg` / `bottom_svg` 做白名单标签与属性清洗，拒绝 `<script>`、`<foreignObject>`、`on*` 事件、`javascript:`、外部 `href`/`xlink:href`；
     - 独立于 Odoo ORM，可在无 Odoo 环境下运行纯 Python 单测。
  2. **会话端接口**（`src/odoo/addons/lab_workflow/controllers/lab_project_api.py` 与模型服务层）：
     - `POST /lab/api/projects/board/ibom_save`（`auth='user'`）：权限校验（项目成员/管理员或库存写权限，按既有项目写权限边界），保存清洗后的 `ibom_json` 并记录更新时间戳/摘要（器件数、顶/底层统计、sha256）；
     - `POST /lab/api/projects/board/ibom_get`（`auth='user'`）：返回 `ibom_json` 原结构 + 按 `lcsc_code` / 绑定物料实时联查的 `stock_index`（每料号的实验室可用库存 `stock.quant` 合计、主库位码、在库实物袋列表、该项目子板当前占用与缺料数）。绝不混入立创商城现货数。
  3. **EDA Bearer 端接口**（`src/odoo/addons/lab_eda/controllers/lab_eda_api.py`）：
     - `POST /lab/api/eda/projects/board/ibom_save`（`auth='none'` + `@eda_auth`）：复用同一 `lab_workflow` 校验与存储逻辑；支持可选 `import_bom_lines` 参数（仅在子板尚无已确认 BOM 时按既有 BOM 快照逻辑导入，不静默覆盖已有 BOM）；
     - `POST /lab/api/eda/projects/board/ibom_get`（`auth='none'` + `@eda_auth`）：返回子板 `has_ibom`、sha256、器件计数与更新时间。
  4. **公网网关与契约测试**：
     - 更新 `deploy/ubuntu22.04/bore/nginx/bore-public-allowlist.conf.template`，逐条新增 4 条精确 `location =` 规则（禁止通配；按 `client_max_body_size 4m` 放行 `ibom_save`）；
     - `deploy/ubuntu22.04/bore/tests/test_p3_gateway_contract.py`、`lab_workflow` 与 `lab_eda` 单元测试全绿；
     - 同步递增 `lab_workflow` 与 `lab_eda` 模块版本号（如 `lab_workflow 19.0.2.0.11`、`lab_eda 19.0.1.0.7`；顺手修复 `lab_eda/__manifest__.py` 第 15 行既有 docutils 警告）。
  5. **全仓门禁**：`python tools/repo_check.py`、`python tools/generate_routes.py --check`、`python -m unittest discover -s maintenance/checks -v` 全部通过。
- 允许修改目录/接口：
  - `src/odoo/addons/lab_workflow/`（`__manifest__.py`、`models/lab_project.py`、`models/lab_project_api.py`、`controllers/lab_project_api.py`、`tools/ibom_schema.py`、`tests/`）
  - `src/odoo/addons/lab_eda/`（`__manifest__.py`、`controllers/lab_eda_api.py`、`tests/`）
  - `deploy/ubuntu22.04/bore/nginx/bore-public-allowlist.conf.template`、`deploy/ubuntu22.04/bore/tests/`
  - `maintenance/registry/routes.json`、`maintenance/registry/components.json`、`maintenance/registry/active-sources.json` 及新 `source-server-*.json`、`docs/architecture/`（API 契约文档）、`maintenance/tasks/`、`maintenance/handoffs/`。
  - **禁止修改**：`src/jlc-eda/`、`src/flutter/`、`src/odoo/addons/lab_team_web/`、`src/odoo/addons/lab_inventory/` 权威库存算法、历史发布与历史 manifest。
- 业务不变量/依赖：
  - `ibom_get` 返回的库存数字必须严格复用 `lab_workflow_common` 基于 Odoo `stock.quant` 的可用量口径，绝不混入 `lab.catalog.item.catalog_stock`；
  - `ibom_save` 不得直接创建子板（遵循「子板不得自动创建」不变量）；
  - 网关仅允许精确 `location =`，新增 `@eda_auth` 路由必须通过 `test_every_eda_bearer_route_is_reachable` 反查；
  - 不改生产服务器，不自动执行部署或 nginx reload。
- 负责人/协作者及分工：待认领（与 Wave 1 完全解耦，可并行开发）。
- 分支/起始commit/源码manifest：`main @ 64c122c`；起始 `server` 源清单 `maintenance/registry/source-server-src-deploy-layout-20261216.json`。
- 环境与凭据获取方式（只写位置，绝不写值）：本机 Python 3.12 环境运行纯 Python 契约与校验测试；Odoo 19 ORM 集成测试需隔离 Odoo/PostgreSQL 环境（如本机无 Odoo 运行时，将 ORM 用例显式标 `skipped/blocked`，禁止算 PASS）。不触碰生产与凭据。
- 实施步骤：
  1. 在 `src/odoo/addons/lab_workflow/tools/ibom_schema.py` 实现 `validate_and_sanitize_ibom(payload)`、`summarize_ibom(ibom)` 与 SVG 白名单清洗器，并编写覆盖畸形结构、超限、XSS/SVG 注入的纯 Python 单测；
  2. 在 `lab_project.py` 增加可选只读元数据字段（如 `ibom_sha256`、`ibom_updated_at`，确保递增 `__manifest__.py` 版本）及 `lab_project_api.py` 服务方法（保存校验、读取联查实时库存/库位/袋/缺料）；
  3. 在 `lab_workflow/controllers/lab_project_api.py` 与 `lab_eda/controllers/lab_eda_api.py` 挂载 4 条路由，复用统一鉴权与错误返回契约；
  4. 更新 `bore-public-allowlist.conf.template` 与 `test_p3_gateway_contract.py`，运行 `python tools/generate_routes.py` 核对路由登记；
  5. 运行全部纯 Python 测试、网关契约测试、`repo_check` 与维护检查，更新文档与候选源清单。
- 测试命令、实际结果与退出码：
  - 待执行：`python -m unittest discover -s src/odoo/addons/lab_workflow/tests -v`
  - 待执行：`python -m unittest discover -s src/odoo/addons/lab_eda/tests -v`
  - 待执行：`python -m unittest discover -s deploy/ubuntu22.04/bore/tests -v`
  - 待执行：`python tools/generate_routes.py --check`
  - 待执行：`python tools/repo_check.py`
  - 待执行（隔离 Odoo 19 环境）：`-u lab_workflow,lab_eda` 与 ORM 集成测试（无环境时标 `blocked`）。
- 未验证项及风险：
  - 若本机无 Odoo 19/PostgreSQL，ORM 建表与权限隔离测试需在隔离环境或部署前 scratch 库补跑；
  - 公网 `ibom_save` 需确认 nginx `client_max_body_size`（建议 4m）与 Cloudflare Tunnel 请求体限制匹配，防止大图 413。
- 发布文件、hash和回滚点：本任务仅产出候选源码与源清单；不执行生产升级。生产回滚点仍为现有已登记备份及 `p3-public-20261216-overview-v2`。

## 进展

- 2026-12-17：任务书立项完成，状态 `ready-for-agent`。
