# 项目用料 P0 接口与数据契约

2026-11-28 · 实施基线

本文件固定 P0 第一段的最小实现边界。目标是让 EDA 能提交用料单、对应库存账号能查单、仓管能分批发料。库存数量仍只从 Odoo 实物袋和 quant 读取；用料单本身不扣库存、不预留、不替代用户选择。完整业务说明和 19 项验收见 [项目用料与到货策划](NEXT_RELEASE_PROJECT_MATERIALS_PLAN.md)。

## 数据模型

新增模型均在 `lab_workflow`，`_check_company_auto = True`，不新建第二套库存。

### `lab.project`

- `name` 必填；`description`；`owner_id` 默认创建人；`member_ids`（res.users，含负责人）；`company_id`；`active`。
- 可见范围：库存管理员看本公司全部项目；普通 lab 用户只看到 `owner_id` 或 `member_ids` 含自己的项目（服务端记录规则与 API 均执行）。
- 不改变 `product.template.categ_id` 或库存库位。

### `lab.project.bom`

- `project_id` 必填；`version` 项目内递增；`source`：`eda` / `csv` / `manual`；`source_ref`（EDA 工程或文件名）；`snapshot_hash`；`state`：`draft` / `confirmed`；`created_by`；`confirmed_at`；`line_ids`。
- 服务端用完整规范化行、来源和已解析本地档案计算快照 hash；客户端传入值只作提示，不用于选择旧版本。相同服务端 hash 复用原版本，内容变化生成新版本。历史版本只读，不可被预览覆盖。

### `lab.project.bom.line`

- `bom_id`、`sequence`、`item_key`（`lcsc:C...` 或 `lab:<id>`）、`catalog_code`、`product_tmpl_id`（确认的本地档案，可空）、`selected_template_id`（用户选定 SN 对应模板，可空）、`name`、`mpn`、`package`、`designators`、`qty_per_set`（>0）。
- 保留来源行号 `source_row` 和替代说明 `substitute_note`。同项目同 BOM 可多行引用同一 item_key，需求分别保留。

### `lab.material.requisition`

- `name` 序列 `LR-000001`；`project_id`；`bom_id`；`sets`（>0 整数）；`submitted_by`、`borrower_id`；`company_id`；`request_key`；`state`：`submitted` / `processing` / `partial` / `done` / `cancelled`；`line_ids`；`note`。
- 同一公司、提交账号、`request_key` 幂等；相同请求键和内容返回原单，异内容拒绝。提交不创建 `stock.move`、不改 `stock.quant`、不生成袋。

### `lab.material.requisition.line`

- `requisition_id`；`bom_line_id`；`item_key`；`catalog_code`；`product_tmpl_id`；`name`/`mpn`/`package`；`qty_required`（= `qty_per_set × sets`，>0）；`qty_issued`（默认 0）；`qty_cancelled`（默认 0）；`state`：`pending` / `partial` / `done` / `short` / `cancelled`；`issue_line_ids` 关联真实领用明细。
- 可发量按当前公司和账号有权且可按袋领用的实物为准。商城数量、未到采购量不进入可发量。

## JSON-RPC 接口

全部 `type='jsonrpc'`、`auth='user'`、`methods=['POST']`，统一现有信封。调用者身份只取 `request.env.uid`。

EDA 插件用 bearer，不能调用以上会话端点。`lab_eda` 另提供同参数的 `POST /lab/api/eda/projects/list` 与 `POST /lab/api/eda/requisitions/submit`，认证后切换到密钥绑定用户，再转发同一模型方法；提交人只能取该用户。

| 路径 | 入参 | 成功返回 |
| --- | --- | --- |
| `/lab/api/projects/list` | `query?` | `projects[]`，仅权限内 |
| `/lab/api/projects/create` | `name, description?, member_ids?` | project |
| `/lab/api/projects/detail` | `project_id` | project + latest BOM + requisitions summary |
| `/lab/api/requisitions/preview` | `project_id, sets, rows[]` | `requirement[]`, `available_qty`, `shortage[]`, `can_build_sets`（只读） |
| `/lab/api/requisitions/submit` | `project_id?` / `project_name?`, `sets`, `rows[]`, `source`, `source_ref`, `snapshot_hash`, `borrower_id?`, `request_key` | requisition，含单号/行快照/状态 |
| `/lab/api/requisitions/mine` | `state?, cursor?, limit?` | 当前账号为提交人或领用人的单据 |
| `/lab/api/requisitions/list` | `state?, cursor?, limit?` | 管理员本公司队列 |
| `/lab/api/requisitions/detail` | `requisition_id` | 单据、BOM 快照、发料进度 |
| `/lab/api/requisitions/cancel` | `requisition_id, request_key` | 仅未发料部分可取消；保留历史 |
| `/lab/api/requisitions/issue` | `requisition_id, lines[]{requisition_line_id, bag_id, quantity}, request_key` | 管理员按实物袋发料；调用现有领用事务，回填已发数量和状态；支持整袋交付 |

`rows[]` 字段：`item_key`（必填）、`quantity_per_set`（或 `qty_per_set`，>0）、`catalog_code?`、`product_template_id?`、`name?`、`mpn?`、`package?`、`designators?`、`source_row?`、`substitute_note?`。C 号和 item_key 冲突、缺 C 号又无明确本地档案、多档案未选择，均返回 VALIDATION_ERROR/AMBIGUOUS_MATERIAL，不自动选第一个。

## 数量与权限规则

- `qty_required = qty_per_set × sets`，保留数字，不对未知单位猜换算。`can_build_sets` 只按已确认档案和可按袋实物可领量计算；无法确认的行返回 `unknown`，不能显示为无限或 0 套。
- 普通操作员只能提交本人用料单；有代领权限的管理员可指定有资格的 `borrower_id`，并分别记录提交人和领用人。
- 项目负责人或成员只看到授权项目。跨公司/跨账号知道单号也不能读单。
- 发料数量默认按未发数量；**整袋交付**允许 `quantity` 等于该袋实时可用量（`quantity − reserved_quantity`），可以超过本行未发数量。超出未发的部分照样计入已发并扣真实库存，随袋交给项目/领用人，之后可按原领用行归还。除整袋外，任意超过未发数量的部分数量仍返回 `PRECONDITION_FAILED`。
- 网页独立领用页与 Flutter 客户端选袋后默认填入该袋实时可用量（整袋加入/整袋按钮），操作员可以改小；显示与上限都使用可用量，不使用袋的在库缓存值。
- 项目占用按**所有来源**的未归还领用统计（EDA/网页/客户端）；整袋按**实际出库量**计入。项目结束归还料袋时填写实际剩余，库存与占用同时回退。
- 项目缺料 = `计划套数 × BOM 单套用量 − 未归还占用`，不足为 0；整袋余料先算占用，不让缺口变负。`planned_sets` 存在项目台账上。
- 取消只影响尚未发出的数量，已发料记录和原领用行不变。
- 任何直接 ORM create/write/unlink 的非服务端调用被拒绝；写入只能走已校验的模型方法/API。

## P0 第一段与后续

本段已实现模型、项目列表/创建、BOM 版本、用料单预览/提交/我的/队列/详情/取消，以及管理员按实物袋发料并调用现有领用事务。到货和采购在 P1。2026-11-28 已在隔离 Odoo 19（临时 PostgreSQL、四模块安装）执行 28 项 ORM/HTTP 用例并全部通过，另用 headless Chrome 完成一次真实页面发袋；生产部署、真实 EDA 宿主和 Web 端项目创建表单仍未验证。
