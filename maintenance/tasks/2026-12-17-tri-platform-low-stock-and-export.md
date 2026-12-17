# 任务：三端低库存预警工作台与网页只读 CSV 导出（Wave 3B）

- Status: ready-for-agent
- Category: enhancement

- 目标/用户场景：
  1. 建立统一的「低库存阈值」机制（全局默认值 + 单物料覆盖），让网页端 `/lab/overview` 与 Flutter 客户端 `stock_overview_screen.dart` 从静态统计升级为可决策的「库存健康工作台」（充足 / 偏低 / 缺货分布、低库存预警列表、按「待补料且最接近齐料」排序的项目配套卡片）；
  2. 为网页端补齐高频刚需的**只读 CSV 导出**（实验室器件库存表、项目缺料采购单、作业流水），带导出前范围说明确认框，方便采购下单、盘点与交接留底。
  关联规格：[下版本三端统一演进规格](../../docs/requirements/NEXT_VERSION_TRI_PLATFORM.md) §4。
- 当前问题及复现方法：
  1. 全仓 `src/odoo/addons/` 目前无低库存阈值字段（`min_qty` / `low_stock_threshold`），无法区分「库存偏低」与「正常」；
  2. 网页端 `/lab/overview` 与 Flutter 概览页只展示总数和 Top 仓位/器件，无法一眼看到哪些料快用完、哪个项目只差几颗料就能焊；
  3. 网页端 `/lab`、`/lab/projects`、`/lab/history` 均无任何 CSV 导出入口，团队需要导出缺料采购单或库存表时只能手工抄写或整库备份。
- 已确认口径（2026-12-17 用户确认）：
  - **全局默认低库存阈值 = `0`**（未单独设置的物料只分有库存/缺货、不触发低库存偏低误报；库存管理员可在设置页随时修改全局默认值，也可在单件覆盖阈值）。
- 验收标准：
  1. **低库存阈值数据模型与权限**（`lab_workflow` / `lab_inventory`）：
     - `ir.config_parameter` 新增 `lab_inventory.default_low_stock_threshold`（按用户确认默认值，可由库存管理员修改）；
     - 本地物料扩展可选 `lab_low_stock_threshold`（`Integer`，空值/未设时继承全局默认，`0` 表示显式关闭该件低库存预警）；
     - 新增 `POST /lab/api/inventory/threshold_set`（`auth='user'`，仅库存管理员可改），并纳入现有 `overview` / `detail` / `search` 只读响应中的 `stock_health`（`ok` / `low` / `empty`）与 `effective_threshold`；
     - 阈值判定仅基于 Odoo `stock.quant` 实验室可用数量，绝不混入供应商库存。
  2. **网页端 & Flutter 概览页升级**：
     - 网页 `/lab/overview` 与 Flutter `stock_overview_screen.dart` 同口径展示：库存健康分布条（充足 / 偏低 / 缺货，使用四语义色 `success` / `warning` / `danger`）、低库存预警前 N 项（可点入详情）、进行中项目配套进度（按「待补料且最接近齐料」排序，空态给出可操作引导与 `—` 兜底）；
     - 网页设置页 `/lab/settings` 允许库存管理员修改全局默认阈值；器件详情页允许库存管理员覆盖单件阈值。
  3. **网页端只读 CSV 导出**（`lab_team_web`）：
     - `GET /lab/api/export/inventory.csv`（`auth='user'`，带当前筛选条件，含立创 C 码、名称、MPN、封装、实验室在库总数、主库位码、袋数、低库存阈值、参考单价）；
     - `GET /lab/api/export/project_shortage.csv?project_id=<id>`（`auth='user'`，含板卡、位号、C 码、型号、封装、需求数、已占用、实验室可用、净缺料数、立创参考单价与小计）；
     - `GET /lab/api/export/history.csv`（`auth='user'`，带当前日期/类型/人筛选，单次上限如 10,000 行防 OOM）；
     - 所有 CSV 输出采用 UTF-8 with BOM（兼容 Excel 直接双击不乱码）、防 CSV 公式注入（对 `=`/`+`/`-`/`@` 开头文本安全转义），前端下载前弹确认框写明「包含哪些字段、不包含哪些数据」。
  4. **公网网关与全仓门禁**：
     - 在 `bore-public-allowlist.conf.template` 逐条登记 1 条 POST 与 3 条 GET/HEAD 精确 `location =` 规则并通过 `test_p3_gateway_contract.py`；
     - 网页、后端、Flutter 测试、`python tools/generate_routes.py --check` 与 `python tools/repo_check.py` 全部通过。
- 允许修改目录/接口：
  - `src/odoo/addons/lab_inventory/`（物料阈值字段、测试、`__manifest__.py`）
  - `src/odoo/addons/lab_workflow/`（阈值设置 API、项目配套率聚合查询、测试、`__manifest__.py`）
  - `src/odoo/addons/lab_team_web/`（`controllers/pages.py`、`controllers/api.py`、导出控制器、`views/`、`static/src/`、`tests/`、`__manifest__.py`）
  - `src/flutter/lib/features/warehouse/screens/stock_overview_screen.dart` 及关联模型/Provider/测试
  - `deploy/ubuntu22.04/bore/nginx/bore-public-allowlist.conf.template`、`deploy/ubuntu22.04/bore/tests/`
  - `maintenance/registry/`、`docs/`、`maintenance/tasks/`、`maintenance/handoffs/`。
  - **禁止修改**：`src/jlc-eda/`、历史 manifest、历史成品。
- 业务不变量/依赖：
  - 严格按 `stock.quant` 核算可用量与健康档位，供应商库存不参与预警；
  - 导出接口必须做鉴权与 CSV 公式注入防护（防止恶意备注在 Excel 触发公式执行）；
  - 仅使用 `docs/design/tokens.json` 定义的四语义色（`success`/`warning`/`danger`/`accent`），不自造第五语义色。
- 负责人/协作者及分工：待确认默认阈值口径后认领。
- 分支/起始commit/源码manifest：`main @ 64c122c`；起始清单见 `maintenance/registry/active-sources.json`。
- 环境与凭据获取方式（只写位置，绝不写值）：本机 Python 3.12、Node.js、Flutter 测试环境；不访问生产。
- 实施步骤：
  1. 确认全局默认阈值口径后，在 `lab_inventory` 新增单件阈值字段与纯计算逻辑（继承/覆盖/关闭三态）及单测；
  2. 在 `lab_workflow` 实现 `threshold_set` 接口与项目配套排序查询（`shortage_ratio` + 最接近齐料优先）；
  3. 在 `lab_team_web` 实现只读 CSV 导出工具（UTF-8 BOM + 公式注入转义 + 行数保护）与 3 条 GET 路由，补齐网页概览、设置与导出确认弹窗；
  4. 更新 Flutter `stock_overview_screen.dart` 接入同口径健康条与低库存预警；
  5. 更新公网网关白名单与契约测试，跑全仓检验与三端单测，冻结候选源清单。
- 测试命令、实际结果与退出码：
  - 待执行：`python -m unittest discover -s src/odoo/addons/lab_inventory/tests -v`
  - 待执行：`python -m unittest discover -s src/odoo/addons/lab_workflow/tests -v`
  - 待执行：`python -m unittest discover -s src/odoo/addons/lab_team_web/tests -v`
  - 待执行：`python -m unittest discover -s deploy/ubuntu22.04/bore/tests -v`
  - 待执行：`flutter test`（于 `src/flutter`）
  - 待执行：`python tools/generate_routes.py --check` 与 `python tools/repo_check.py`
- 未验证项及风险：
  - Excel 打开 UTF-8 BOM CSV 在 Windows/macOS Excel 与 WPS 的编码兼容性需实测；
  - 大规模物料（数千 SKU）全量计算低库存预警的性能需核对 SQL 聚合，避免 Python 逐条查询 N+1。
- 发布文件、hash和回滚点：待完成后分别登记 `server` 与 `client` 候选源清单；生产部署需单独授权。

## 进展

- 2026-12-17：任务书立项完成，状态 `needs-info`（待确认全局默认低库存阈值设为 `0` 还是 `5`）。
- 2026-12-17：用户拍板全局默认低库存阈值设为 `0`，状态切换为 `ready-for-agent` 并启动后端与 Flutter 概览实施。
