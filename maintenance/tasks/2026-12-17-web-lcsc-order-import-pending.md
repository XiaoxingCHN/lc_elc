# 任务：网页端立创订单批量导入预演与待入库袋生成（Wave 3A）

- Status: ready-for-agent
- Category: enhancement

- 目标/用户场景：解决实验室单次在立创商城采购 30–50 种器件时，在网页端 `/lab/receipts` 逐条手工检索并新建待入库袋耗时过长的问题。新增「立创订单批量导入」流程：
  1. 仓管上传立创商城导出的订单表格（`.xlsx` / `.csv`）；
  2. 系统先只读预演：解析出全部 SKU（立创 C 码、数量、单价、订单号），自动匹配本地既有档案，对未收录的 C 码提示并支持复用现有 `lab_catalog` SMT 优先按需抓取补全；
  3. 仓管逐行核对（可勾选跳过、调整数量或指定映射档案）后，凭幂等请求号一键**批量生成两段式待入库袋草稿**；
  4. 后续仍走既有的「批量打印待入库追溯标签 → 扫码上架确认」流程，确保实物与 `stock.quant` 严丝合缝。
  关联规格：[下版本三端统一演进规格](../../docs/requirements/NEXT_VERSION_TRI_PLATFORM.md) §4。
- 当前问题及复现方法：
  1. `src/odoo/addons/lab_team_web/views/workflow_receipt.xml` 与 `static/src/js/pages/receipts.js` 仅支持单条选料创建待入库袋，无批量订单导入入口；
  2. `src/odoo/addons/lab_workflow/controllers/lab_inventory_api.py` 仅有单条 `/lab/api/inventory/pending/create`，缺少订单预演与批量建袋幂等接口。
- 验收标准：
  1. **纯 Python 立创订单解析器**（`src/odoo/addons/lab_workflow/tools/lcsc_order_parser.py`）：
     - 支持标准立创商城导出的 CSV（UTF-8 / GB18030 / 带 BOM）与 XLSX（仅用 Python 标准库 `zipfile` + `xml.etree.ElementTree` 解析，**不新增第三方 Python 依赖**，避免破坏生产 cp312 离线包闭包！）；
     - 精确识别商品编号（`C\d+`）、型号、品牌、封装、购买数量、单价、订单号；对空行、合计行、非法数量、缺少 C 码的行输出结构化告警而非静默跳过；
     - 强制文件上限（默认 ≤ 5 MB、单次最多 500 行），防止内存/超时风险。
  2. **后端两段式预演与提交接口**（`lab_workflow`）：
     - `POST /lab/api/inventory/pending/import_preview`（`auth='user'`，需入库权限）：只读解析并返回每行匹配状态（`matched_local` 已绑本地档案 / `matched_catalog` 仅在目录待建本地档案 / `missing_catalog` 未收录可自动抓取 / `invalid` 需修正）与重复订单号提示（防同一张立创订单重复建袋）；**绝不写入数据库**；
     - `POST /lab/api/inventory/pending/import_commit`（`auth='user'`，需入库权限，强制幂等 `request_id`）：在单事务内按用户确认清单批量创建 `lab.pending.receipt` 待入库袋草稿（保留来源订单号、参考单价），支持对 `missing_catalog` 条目先走现有 SMT-first 建档/补全；**绝不直接增加 `stock.quant`**。
  3. **公网网关白名单**：
     - 在 `deploy/ubuntu22.04/bore/nginx/bore-public-allowlist.conf.template` 逐条新增 `/lab/api/inventory/pending/import_preview` 与 `import_commit` 精确 `location =`（放行 `client_max_body_size 8m`）；
     - 通过 `test_p3_gateway_contract.py` 与 `tools/generate_routes.py --check`。
  4. **网页端预演交互**（`lab_team_web` `/lab/receipts`）：
     - 在采购入库页新增「导入立创订单」区块/弹窗（拖入或选文件 → 展示逐行预演表与状态徽章 → 支持勾选排除/改数量 → 提交使用既有 `LC.submit` 幂等未决锁防护）；
     - 创建成功后直接刷新待入库袋列表，一键衔接「批量打印待入库标签」；
     - 遵循 `docs/design/tokens.json` 与 `PRINCIPLES.md`。
  5. **测试与校验**：
     - 纯 Python 单测覆盖 CSV/GB18030/XLSX 解析、畸形表/超限拒绝、重复订单预警、幂等重放不重复建袋；
     - `lab_workflow`、`lab_team_web`、`bore/tests`、`node --check`、`python tools/repo_check.py` 全部通过。
- 允许修改目录/接口：
  - `src/odoo/addons/lab_workflow/`（`tools/lcsc_order_parser.py`、`models/lab_pending_receipt.py`、`controllers/lab_inventory_api.py`、`tests/`、`__manifest__.py`）
  - `src/odoo/addons/lab_team_web/`（`views/workflow_receipt.xml`、`static/src/js/pages/receipts.js`、`static/src/js/workflow_core.js`、`static/src/css/workflow_receipt.css`、`tests/`、`__manifest__.py`）
  - `deploy/ubuntu22.04/bore/nginx/bore-public-allowlist.conf.template`、`deploy/ubuntu22.04/bore/tests/`
  - `maintenance/registry/`、`docs/`、`maintenance/tasks/`、`maintenance/handoffs/`。
  - **禁止修改**：`src/jlc-eda/`、`src/flutter/`、`src/odoo/addons/lab_inventory/` 权威库存逻辑、历史 manifest。
- 业务不变量/依赖：
  - 可独立于 Wave 1 / Wave 2 并行推进；
  - **严格两段式**：导入提交只建待入库袋，必须扫码上架确认才改 `stock.quant`；
  - **零新增外部 Python 包**：XLSX 解析用标准库 `zipfile + xml.etree.ElementTree` 实现（带防 Zip Bomb 校验，防止 XML 实体展开/解压膨胀），绝不引入 `openpyxl` 破坏离线部署环境；
  - 同一订单重复导入给出显式提示（按 `order_no` 检索历史待入库/已入库记录），绝不静默覆盖。
- 负责人/协作者及分工：待认领（与 Wave 1、Wave 2D 写域完全无冲突；与 Wave 2A/2C 合并时注意 `lab_workflow`/`lab_team_web` 版本号顺序）。
- 分支/起始commit/源码manifest：`main @ 64c122c`；起始 `server` 源清单 `maintenance/registry/source-server-src-deploy-layout-20261216.json`。
- 环境与凭据获取方式（只写位置，绝不写值）：本机 Python 3.12 与 Node.js；测试使用脱敏合成的立创订单样本（绝不把真实采购账单或账号 Cookie 提交进 Git）。
- 实施步骤：
  1. 实现 `src/odoo/addons/lab_workflow/tools/lcsc_order_parser.py`（纯标准库 CSV + XLSX 解析与防 Zip Bomb 校验）及单元测试；
  2. 在 `lab_pending_receipt.py` 补充来源订单号与参考单价记录（若缺字段则递增模块版本），实现 `import_preview` 与幂等 `import_commit` 服务方法；
  3. 挂载 2 条 JSON-RPC 路由，更新公网网关白名单模板与契约测试；
  4. 在 `lab_team_web` 的 `workflow_receipt.xml` 与 `receipts.js` 实现上传、预演确认表、幂等锁提交与跳转批量打印；
  5. 运行全部单测、语法检查、Edge 本地预览与 `repo_check`，冻结候选源清单并写交接。
- 测试命令、实际结果与退出码：
  - 待执行：`python -m unittest discover -s src/odoo/addons/lab_workflow/tests -v`
  - 待执行：`python -m unittest discover -s src/odoo/addons/lab_team_web/tests -v`
  - 待执行：`python -m unittest discover -s deploy/ubuntu22.04/bore/tests -v`
  - 待执行：`node --check src/odoo/addons/lab_team_web/static/src/js/pages/receipts.js`
  - 待执行：`python tools/generate_routes.py --check`
  - 待执行：`python tools/repo_check.py`
- 未验证项及风险：
  - 立创商城不同时期导出的 Excel 列名偶有微调，解析器需支持常见中文/英文列头别名并把无法识别的表头清晰回显给用户；
  - 真实立创订单文件需人工在隔离/授权环境实测一次，脱敏夹具测试不替代真实导出格式验收。
- 发布文件、hash和回滚点：待完成后登记新 `server` 源清单；生产部署需单独授权。

## 进展

- 2026-12-17：任务书立项完成，状态 `ready-for-agent`。
