# 任务：制袋后「确定录入系统」与个人持有（含消耗记账）

> 状态：**已实施（2026-12-10），未提交、未重登记快照**。用户 2026-12-10 已确认语义前提并批准实施（「开始执行我们的任务吧」）。实施与验证证据见 `maintenance/handoffs/2026-12-10-bag-entry-holding.md`。

- 目标/用户场景：

  用户 2026-12-09/10 的口述（逐条保留原话）：

  - 「我们原来是登记->入库->领用 我们现在要加个中间层 登记->在某个人手里(表示这个就是存在他那里)->入库->其他人领用」
  - 「在制袋后我有选择可以直接确认录入系统显示领用人是我就不必入库，或者我后面再入库」
  - 「其实就是领用，等于说没入库就默认是扫描进系统的人领用了」
  - 「本来就很畸形，库存对应的库位是物理上的，录入系统里的器件必然是要记录在系统里的」
  - 「到个人手里有的是消耗了有的是存在手里，之后入库应该能够修改入库数量默认的应该是和初始一样但是要有修改数量的显式入口」→ 消耗记账选 **B：记为个人消耗**；入库数量 **可以多于初始**
  - 「暂时不能转给别人」「项目暂时算个人领用」
  - 「对，库存为 0，只有归属记录」（**确认了本设计的地基**）
  - 「可以单独打印但是默认入库时不提供打印入口」

  解读（本设计的全部前提，若与本意不符请直接纠正）：

  1. 制袋（登记）生成追溯码 + SN、打印标签、**不写库存** —— 现状如此，不改。
  2. 新增「确定录入系统」：待入库记录进入 `entered`（已录入）状态，**不写任何库存**（不建 `lab.bag`、不建 `stock.lot`、不产生 `stock.move`、不动 `stock.quant`）。「领用人」= 该记录的 `owner_id`（见「关键简化」）。
  3. 持有期间的消耗**不在持有期间单独记账**；在入库那一刻按「初始数量 − 实际入库数量」记为 `consumed_quantity`。
  4. 入库（扫码上架）：持有结束，货进入公共库存；入库数量默认 = 记录当前 `quantity`（新建时等于初始数量），可显式改成任意正数，**允许大于初始**。
  5. 可见性：**完全不改** —— 录入前后都只有制袋人可见（含管理员也看不到），沿用现状三层强制。
  6. 不转交；不绑项目。
  7. 打印：「已录入」的袋**可以单独打印**（沿用现有打印路径），但**入库流程里不出现打印入口**。

- 当前问题及复现方法：

  - 「在某个人手里」这个状态不存在：`lab.pending.receipt.state` 只有 `pending` / `done` / `cancelled`（`server/ubuntu22.04/odoo_addons/lab_workflow/models/lab_pending_receipt.py:72-73`），只在取消（:244）和确认入库（:286-288）两处被写。
  - 制袋记录上「谁」的字段只有 `owner_id`（制袋人），而 `_lab_pending_dict`（:93-107）**不返回它**，所以界面上看不到「这是谁的」。
  - 现有领料 `lab_issue` 无法表达这个状态：必须先有 `bag_id`（`lab_workflow_api.py:519-534`）、必须有正的实时可用量（:568-591）、且无条件写一条真实 `stock.move` 到 `usage='customer'` 的虚拟位（:621-631）。制袋记录没有袋、没有批次、没有库存，第一步就过不去。
  - `lab_resolve_code` 对任何非 `done` 的待入库袋一律抛「该袋尚未入库或已取消，请进入“扫码上架”处理。」（:111-122）。
  - 客户端 `PendingReceipt` 只映射三态（`clients/app/lib/features/unified/models/pending_receipt.dart:21-28`），且 `_confirm` 守卫是 `!_resolved!.isPending`（`pending_receipt_screen.dart:517`）、取消按钮是 `if (record.isPending)`（:984）、默认筛选 `_stateFilter = 'pending'`（:122）—— 新状态下确认/取消按钮都不出现，录入后该行会从默认列表消失。
  - 网页端状态徽标是固定三项目映射，未知状态直接显示原始英文（`lab_team_web/static/src/js/pages/receipts.js:436-446`、:1403）；批量勾选过滤 `state === 'pending'`（:1190-1192）；可写判断 `record.state === 'pending'`（:450）。

- 关键简化（独立审阅后修订）：

  **不新增 `holder_id` 字段。** 只有 `owner_id` 的人能看见待入库袋（全局 ir.rule + 三处显式 domain），因此也只有他能点「确定录入系统」——`holder_id` 永远等于 `owner_id`，新字段是冗余的。「领用人」直接用 `owner_id`，只需把它加进 `_lab_pending_dict` 让界面显示。

  **可见性不改。** 原设计打算「录入后放宽为制袋人 + 领用人 + 管理员可见」，审阅指出：Odoo 对 `global=True` 的规则做 AND，拆成两条全局规则**不会放宽任何东西**；而且 `_lab_pending_record` 同时是写路径的闸门，放宽它等于放宽写权限。既然 `holder_id == owner_id`，放宽也是空的。第一版保持现状：只有制袋人可见。

  **不动 `lab_resolve_code`。** 原设计要改它以支持扫「已录入」的袋，审阅指出这会波及三端所有扫码页（receipt / issue / history / 网页 scan.js / issue_new.js）。实际上 `lab_pending_resolve`（`lab_pending_receipt.py:293-341`）**没有状态过滤**，且返回 `_lab_pending_dict`（含 `parameters`）—— 扫袋码看详情直接用它，不需要碰共享的解析契约。

- 验收标准：

  1. 制袋后能点「确定录入系统」；点完记录状态为「已录入」，界面显示领用人 = 当前账号；**库存、`stock.move` 数量、`product.template._lab_quantity()` 都不变**。
  2. 重复提交「确定录入系统」不报错、不改数据（状态已是 `entered` 时按幂等返回）；`done` / `cancelled` 的记录不能录入，给出中文原因。
  3. 已录入的袋可「取消此袋」：状态变「已取消」，`entered_at` 清空；已入库的袋仍不能取消（沿用「已入库记录不能取消，请走库存纠错流程。」）。
  4. 已录入的袋可以「扫码上架」：入库数量默认 = 记录当前 `quantity`，可改；**改成大于初始数量时服务端接受**；入库后状态「已入库」，`initial_quantity` 保持印刷值、`quantity` 为实际入库值、`consumed_quantity = max(0, 初始 − 实际)`。
  5. **只有 `entered` 状态入库才记消耗**；`pending` 直接入库（从未录入）时 `consumed_quantity` 保持 0 —— 供应商少发 / 现场点数不足不得被记成个人消耗。
  6. 消耗有归属：入库后 `owner_id` 与 `entered_at` **保留**，不清空（否则消耗数字没有归属人）。
  7. 「已录入」的袋**可以单独打印**标签；**入库流程（扫码上架确认区）内不出现任何打印入口**。
  8. 其他账号（含库存管理员）仍然看不到别人的待入库袋与已录入袋 —— 现状不变，且新增测试钉住。
  9. 扫「已录入」袋码能拿到袋详情：名称、型号、封装、参数、SN、追溯码、数量、状态、领用人；不得把它显示成「有库存」。
  10. 三端状态文案一致：待入库 / 已录入 / 已入库 / 已取消。
  11. 录入后该行不会「消失」：客户端默认筛选改为同时显示「待入库」与「已录入」（或录入后自动切换筛选），网页端同步。

- 允许修改目录/接口：

  - `server/ubuntu22.04/odoo_addons/lab_workflow/models/lab_pending_receipt.py`、`models/lab_workflow_api.py`、`security/lab_workflow_rules.xml`（**不改**，仅复核）、`views/lab_scan_views.xml`（如需）、`tests/test_workflow_business.py`、`tests/test_p3_backend_api.py`（如需）。
  - `server/ubuntu22.04/odoo_addons/lab_team_web/views/workflow_receipt.xml`、`static/src/js/pages/receipts.js`（状态文案、筛选、勾选与可写判断；最小改动）。
  - `clients/app/lib/features/unified/models/pending_receipt.dart`、`screens/pending_receipt_screen.dart`、`services/lab_api_client.dart`、`test/features/unified/pending_receipt_test.dart`。
  - **不改**：`lab_bag`、`lab_issue`、`lab_return`、`lab_catalog`、`lab_inventory`、`lab_resolve_code` 的返回契约、`lab_pending_resolve` 的返回契约；不新增模型；不改库存口径；不改 ir.rule。
  - 未授权任何生产写入/升级；本任务只改本地源码与测试。

- 业务不变量/依赖：

  - 实验室数量以 `stock.quant` / `stock.move` 为权威。**录入不产生任何库存移动**，「已录入」的袋在库存里恒为 0；真正的数量在入库那一刻才写入。
  - 供应商库存不能混入：录入不产生移动，不存在凭空造库存的路径；入库仍走现有 `_lab_receipt_once`。
  - 领用人必须是系统账号：领用人 = `owner_id`，由服务端在制袋时写 `self.env.uid`，客户端不能指定；不新增「代录入」「转交」路径。
  - 归还关联原领料：本设计不创建 `lab.issue.line`，不影响归还的既有语义。
  - 实物标签仅一个追溯 QR：追溯码留在 `lab.pending.receipt`，标签不变；录入是纯系统动作，不重打标签、不改二维码载荷。
  - 追溯码唯一性：继续由 `lab.trace.code`（不可改写、不可删除）保证；`lab.bag.unique(pending_receipt_id)` 仍保证「一条待入库记录只能生成一个正式袋」。
  - 幂等：新动作必须有自己的请求指纹（`pending.enter`），走 `lab_request_key` + `lab_begin_request` + `lab_finish_request`；**状态幂等要单独判断** —— 新的 `request_key` 不是重放，第二次调用必须显式检查状态并拒绝覆盖。
  - 并发：必须复用 `_lab_pending_record(lock=True)` 的行锁并包在 `lab_run_with_concurrency_retry` + `lab_savepoint` 里。
  - 公司作用域：现有规则用 `company_id`（当前公司）而多数其他规则用 `company_ids`；本设计不改规则，故不受影响，但改任何 domain 时必须保留这一口径。

- 负责人/协作者及分工：单人（本会话）；用户负责确认语义与验收。

- 分支/起始commit/源码manifest：

  - 分支 `main`，起始 commit `914a849`（与本机既有未提交改动并存，提交前需先处理）。
  - 活跃 server manifest：`maintenance/registry/source-server-19.0.1.3.8-20261204-r8.json`（改动后需重新登记，见「未验证项及风险」）。

- 环境与凭据获取方式（只写位置，绝不写值）：无。本地源码 + 本地测试；不连任何服务器、不读任何真实凭据。

- 实施步骤：

  1. **服务端模型**（`lab_pending_receipt.py`）
     - `state` 增加 `('entered', '已录入')`。
     - 新增 `entered_at`（`Datetime`，可空）、`consumed_quantity`（`Float`，`default=0.0`）。**不加 `holder_id`。**
     - `_lab_pending_dict` 增加 `owner_id`、`owner_name`、`entered_at`、`consumed_quantity`（领用人 = `owner_id`）。
     - `_lab_label_facts`：只排除 `cancelled` 的现状会把「已录入」当普通待入库标签打印 —— 明确**允许**（用户要求可单独打印），但标签事实里**不印领用人**，保持标签内容不变。
  2. **服务端动作**
     - 新增 `lab_pending_enter(params)`：`@internal_only`、幂等、`lock=True`；只允许从 `pending` 进入；写 `state='entered'`、`entered_at=now`，**不写库存**。已是 `entered` → 返回原结果（不覆盖 `entered_at`）；`done` / `cancelled` → 中文拒绝。
     - `lab_pending_update(action='cancel')`：允许从 `pending` 或 `entered` 取消；取消时清空 `entered_at`。`done` 仍拒绝。
     - `lab_pending_update(action='select')`：现状只挡 `cancelled`，会把「已录入」的袋勾进待打印 —— 保持允许（可单独打印），但需在验收里确认。
     - `lab_pending_confirm`：现状只挡 `cancelled` / `done`，**`entered` 天然可入库，无需改状态判断**；新增：若 `state == 'entered'` 则写 `consumed_quantity = max(0, initial_quantity − quantity)`，且**保留** `owner_id` / `entered_at`；`pending` 直接入库时 `consumed_quantity` 保持 0。
     - `lab_pending_list` 状态白名单（:169）加入 `entered`。
     - **不改** `lab_resolve_code`。
  3. **网页端**（`lab_team_web`）
     - `stateBadge` 加 `entered: 已录入`；:1403 的原始状态显示改为走 `stateBadge` 文案。
     - 状态筛选下拉加「已录入」。
     - 批量勾选与可写判断按 `pending` / `entered` 放宽（取消按钮对已录入可用）。
     - 入库确认区不放打印入口。
  4. **Flutter 客户端**
     - `PendingReceipt`：加 `entered` 状态、`isEntered`、`ownerName`、`enteredAt`、`consumedQuantity`；`status` 映射加「已录入」；解析 `initial_quantity`（现在只在 `raw` 里）。
     - 制袋完成卡片新增按钮「确定录入系统」，调用新接口；沿用 `_createAttempt` / `_confirmAttempt` 的重试模式（同一 attempt 复用同一 `request_key`）。
     - `_confirm` 守卫（:517）、取消按钮条件（:984）、实际数量输入框条件（:1105）由 `isPending` 改为 `isPending || isEntered`。
     - 默认筛选（:122）改为同时显示 `pending` 与 `entered`，或录入后自动切到 `entered`；状态筛选下拉加「已录入」。
     - 扫「已录入」袋码：走 `pendingResolve`（已有、无状态过滤、返回参数），显示袋详情面板（名称/型号/封装/参数/SN/追溯码/数量/状态/领用人），明确标注「未入库，库存为 0」。
     - 入库确认区不放打印入口。
  5. **测试**
     - 服务端新增：录入零库存（`stock.move` 计数与 `_lab_quantity()` 不变）、录入幂等与二次调用不覆盖、`done`/`cancelled` 不可录入、已录入可取消且清空 `entered_at`、从已录入入库记消耗且保留 `owner_id`/`entered_at`、**`pending` 直接入库不记消耗**、入库数量大于初始、他人（含管理员）不可见、已录入可打印。
     - 更新既有用例：`test_pending_confirm_once_keeps_printed_code`（:177-190，直接 10→8 确认，`consumed_quantity` 必须为 0）、`test_16_pending_list_query_state_and_total`（:243-273）、Flutter `pending_receipt_test.dart` 的重试用例（:170-305）。
     - 先补测试再改 `lab_pending_resolve` 相关行为（现状该路径无测试守护）。
  6. **文档**：更新 `maintenance/handoffs/` 与 `docs/operations/CURRENT_STATE.md`；模块版本按发布规范单独递增（不与客户端版本混用）。

- 测试命令、实际结果与退出码（2026-12-10 实施后实测）：

  - `python -m py_compile`（lab_pending_receipt.py / test_workflow_business.py / __manifest__.py）→ 退出码 0。
  - `node --check receipts.js` → 退出码 0；`workflow_receipt.xml` 经 `ElementTree.parse` 解析 OK。
  - `cd clients/app && flutter test test/features/unified/pending_receipt_test.dart` → **17 通过 / 0 失败**，退出码 0。
  - `python tools/repo_check.py` → 退出码 1，**仅** `frozen-source:client` + `frozen-source:server`（源码已改、冻结快照未重登记），无 CSS/设计违规。
  - **blocked**：`lab_workflow` 的 Odoo 事务测试（含本轮新增用例）本机无 Odoo/PostgreSQL，**未执行**，不得算 PASS。服务端仅经 py_compile + 独立代理逐行复核。

- 未验证项及风险：

  - **消耗是近似值**：`consumed_quantity = max(0, 初始 − 入库)`。若期间既消耗又补入（初始 10、消耗 3、补入 5、入库 12），消耗会记成 0。第一版接受这个近似；要精确就必须增加一个独立的「记录消耗」动作，用户未要求。
  - **入库数量可大于初始**：标签上印的是初始数量，实际入库可能更多，属用户明确接受；记录里同时保留 `initial_quantity` 与 `quantity`，可事后对账。已知副作用：`lab.bag.initial_quantity` 在入库时被写成**实收数量**（`lab_workflow_api.py:363`），所以入库后袋与待入库记录对「初始」的定义不同 —— 现有行为，不改。
  - **可见性保持现状**：库存管理员仍然看不到别人的待入库袋，因此无法盘点他人持有的袋。若日后需要盘点，是独立的权限面变更（且 Odoo 对全局规则做 AND，不能简单拆条）。
  - **状态白名单与各端分支**：新增 `entered` 后，`lab_pending_list` 白名单、`_lab_label_facts`、Flutter 三处守卫、网页端四处判断都要同步；漏一处表现为「按钮不出现」或「显示英文 entered」，不会报错。
  - **EDA 插件与离线页**：未发现它们读取待入库状态，预期不受影响，实施时需 grep 复核。
  - **`repo_check` 的 frozen-source**：改动 server 源码会使活跃 server manifest 失配；按项目规范需在发布时用 `release.py snapshot --activate` 重新登记，属发布动作，需用户授权。
  - **既有缺陷（本任务不修，但相邻）**：`lab_pick_dispatch` 不查已有活动拣货单，会撞 `unique(active_key)`；`_lab_return_once` 不检查袋是否被占用，可把货退回一个正被锁定的袋。建议单独立项。
  - 袋码生成函数注释称「TRC + 序列 + 随机后缀」，实现无随机化（`lab_bag.py:133` vs `:135-151`）；交付前请确认是注释过期还是功能缺失。

- 发布文件、hash和回滚点：

  - 本任务只改源码与测试，不构建客户端、不产出成品包、不碰生产。
  - 回滚点：`914a849`；新增状态与字段可通过 ORM 升级回退（模块无 `migrations/` 目录，属纯 ORM 变更）。
