# 任务：V5 统一扫码入口与工作台后端契约

- Status: ready-for-human
- Category: enhancement

- 目标/用户场景：
  1. 按 [V5 方案](../../docs/requirements/V5.md) 的 4.1.1 与第 10 节，建立 Web（含 iPad 响应式视口）和 Flutter 共用的统一扫码解析与动作上下文契约：扫描或输入 `LABB:` 袋码、`LABL:` 库位码、器件 SN、立创 C 编号（并保留立创原厂袋码兼容）后，各端能消费同一份语义。实现范围只包含 Odoo `lab_workflow` 后端和契约测试，不实现 Web、Flutter 或 EDA 页面。
  2. 结果面板第一屏展示该袋/器件的名称、C 编号、封装、在库数量、可用数量、库位、追溯码、所属项目/未归还领用等；底部提供**快捷归还**与**快捷借出（领用）**两个主操作，并按服务端返回的当前账号 `capabilities` 显示或禁用。
  3. 快捷归还是把扫码结果直接绑定到原未归还领用行后提交现有归还逻辑；快捷借出是把扫码结果中的明确袋号提交现有领用逻辑。两者不得成为绕过权限、幂等、并发或库存权威的“捷径”。
  4. 保留「采购入库」与「归还」独立入口，不合并入库/归还；独立「领用」页降级为扫码或拣货失败时的兜底与批量处理入口。除保留的采购入库、独立归还及审计/管理类入口外，能由统一扫码完成的详情、借出、归还动作不另设重复主入口；扫码结果面板内的快捷动作也不重复做成独立页面。
  5. 低库存默认阈值本期保持 `0`，本任务不调整告警策略。
  6. V5 当前已确认 4 项、待确认 6 项；本任务只冻结后端能力与兼容字段，涉及待确认产品策略的行为不得擅自写死。

- 当前问题及复现方法：
  1. 服务端 `lab.workflow.common.lab_resolve_code()`（`src/odoo/addons/lab_workflow/models/lab_workflow_api.py`，路由 `POST /lab/api/inventory/resolve_code`）已经通过 `src/odoo/addons/lab_workflow/tools/inventory_codec.py` 分类袋码、库位码、SN、C 编号和立创原厂袋码；但袋结果只有 `_lab_bag_dict()` 和库位，缺少按当前账号计算的 `capabilities`、与袋精确关联的未归还领用行和项目摘要，统一结果面板无法仅凭该响应判断下一步是否可执行。
  2. Web 扫码页 `src/odoo/addons/lab_team_web/static/src/js/pages/scan.js` 扫到袋后只生成“按袋领用”链接（`/lab/issues/new?bag_id=...`）和“归还该袋”链接（`/lab/issues?q=...`）；真正领用和归还分别在 `pages/issue_new.js`、`pages/issues.js` 内再次扫码、再次定位记录。复现：用有库存且有未归还领用的袋码访问 `/scan?raw=LABB:TRC...`，页面不会直接给出快捷归还/快捷借出结果，必须跳转到其他页面。
  3. 当前 Web 的归还功能位于 `/lab/issues` 的领用记录页内嵌面板，`src/odoo/addons/lab_team_web/controllers/common.py` 的 `WORKFLOW_PAGES` / `WORKFLOW_NAV` 尚无独立 `return` 页面入口。V5 要求保留独立归还入口；该页面的 `/lab/return`、`/team/lab/return` 路由、导航位置和 `/lab/issues` 深链兼容由 [V5 Web 信息架构任务](2026-12-18-v5-web-nav-merge.md) 负责，本任务只保证归还 API 可被该页复用，不注册 Web 页面。
  4. Flutter 没有统一结果页：`src/flutter/lib/features/unified/screens/issue_screen.dart` 直接调用 `resolveCode` 后跳转整袋领用；`ReturnController.scanCode()`（`src/flutter/lib/features/unified/providers/inventory_providers.dart`）调用 `resolveCode` 后，再调用 `/lab/api/inventory/issues` 拉取列表并在客户端匹配未归还行。这样会产生多套匹配逻辑、分页差异和权限推断，不能保证与服务端未归还数量及账号权限同源。
  5. 现有写接口不变量必须保留：`lab.workflow.common.lab_issue()` 在服务端锁定袋和 `stock.quant`、校验领用人/项目、检查有效拣货软预占、执行 `stock.move` 并记录请求幂等；`lab_return()` 强制传入 `issue_line_id`、校验公司/本人或管理员权限、锁定原领用行、限制归还数量不超过未归还数量，并写入原袋原库位。快捷路径只能复用这套逻辑，不能新建平行的库存扣减或归还流程。
  6. EDA 插件现状与目标不同：`src/jlc-eda/src/main/api.js` 定义并使用了若干库存接口封装，但 `resolveCode()` 目前只在函数定义处出现，未出现在 `api.js` 的返回导出对象中；插件仍暴露 `inventory.issue` 并在 `src/jlc-eda/src/shared/outbound.js` 调用 `lab.issue`。本次后端只能是增量扩展并保持旧 `/lab/api/inventory/resolve_code` 字段兼容，不得在 EDA 新增库存写能力，也不得在本任务中直接改写 EDA；EDA 是否下线既有库存领用接口仍属 V5 第 10 节待确认项。
  7. 公网网关使用精确 `location =` 白名单位于 `deploy/ubuntu22.04/bore/nginx/bore-public-allowlist.conf.template`，契约清单在 `deploy/ubuntu22.04/bore/tests/test_p3_gateway_contract.py` 的 `P3_API_PATHS`。复现方式：新增路由后不逐条加入精确白名单/契约测试，公网入口会被网关拒绝；不得用通配 location 绕过。

- 验收标准：
  1. **统一解析契约**：在保持 `POST /lab/api/inventory/resolve_code` 现有返回字段、错误码和旧客户端可读性的前提下，扩展为 Web/Flutter 共用查询入口；也可经评审拆出单一等价聚合接口，但不得同时存在两套互相竞争的解析语义。输入至少支持 `LABB:` 袋码、`LABL:` 库位码、器件 SN、立创 C 编号以及既有立创原厂袋码，保留全角折叠、大小写/空白规范化和歧义不猜选行为。
     - 袋码必须返回规范化袋/器件详情：名称、C 编号、MPN、封装、在库数量、可用数量、已预留数量、库位 id/库码/路径、追溯码，以及与该袋**精确关联**的未归还领用行（至少含 `issue_line_id`、领用单、领用人、项目、领用/已还/未还数量、时间）；如存在有效拣货预占或无法领用，返回明确原因。
     - SN/C 编号命中唯一档案时返回同样完整的器件详情与在库袋/库位摘要；命中多个档案或多个袋时返回候选，不得自动选第一条执行写操作。没有本地库存时仍返回可读的器件资料，但不得给出可执行的快捷借出。
     - 库位码返回库位 id/库码/路径和在库摘要；库位结果不得开放快捷借出/快捷归还，袋列表如需展示必须沿用分页，不得一次拉取无上限数据。
     - 未归还领用与项目必须由服务端按当前公司、账号和权限计算；列表应有明确上限/游标，不能把截断结果伪装成完整余额。`capabilities` 至少冻结以下字段（实现前需与 Web/Flutter 契约测试一致）：`can_view`、`can_issue`、`can_return`、`can_issue_for_others`、`can_manage_bag`；每个禁用的写动作还需返回机器可读 `capability_reasons.<issue|return>`（`code` + 中文 `message`），前端不得自行从全局角色位推断该对象的可操作性。
     - 统一结果详情至少可稳定提供以下字段（推荐新增规范 `detail` 对象，旧 `bag`/`location`/`material`/`bags` 字段继续保留以兼容旧客户端）：
       ```json
       {
         "kind": "bag",
         "raw": "LABB:TRC00000001",
         "normalized": "TRC00000001",
         "item_key": "lcsc:C225521",
         "detail": {
           "entity_type": "bag",
           "bag_id": 123,
           "trace_code": "TRC00000001",
           "product_template_id": 456,
           "name": "器件名称",
           "catalog_code": "C225521",
           "mpn": "MPN",
           "package": "0603",
           "on_hand_quantity": 10,
           "available_quantity": 10,
           "reserved_quantity": 0,
           "location": {"id": 1, "code": "K000001", "path": "WH/库存/R1"},
           "projects": [{"project_id": 9, "name": "项目 A"}],
            "outstanding_issues": [{
             "issue_line_id": 77,
             "issue_operation_id": 88,
             "bag_id": 123,
             "trace_code": "TRC00000001",
             "borrower_id": 5,
             "borrower_name": "系统账号姓名",
             "project_id": 9,
             "project": "项目 A",
             "quantity": 4,
             "returned_quantity": 1,
             "outstanding_quantity": 3,
             "date": "2026-12-18 04:00:00"
           }]
         },
         "capabilities": {
           "can_view": true,
           "can_issue": false,
           "can_return": true,
           "can_issue_for_others": false,
           "can_manage_bag": false
         },
         "capability_reasons": {
           "issue": {"code": "SOFT_RESERVED", "message": "袋已被拣货单锁定"},
           "return": null
         }
       }
       ```
     - 保留既有错误语义：未登录 `UNAUTHORIZED`；无法识别 `VALIDATION_ERROR` 且 `fields.raw=unknown`；无权限 `FORBIDDEN`；跨公司/不存在不得泄露存在性（保持 `NOT_FOUND` 或等价安全语义）；本人未入库的待入库袋继续由 `PRECONDITION_FAILED` 引导至采购入库/扫码上架；写入被当前袋状态阻塞时用明确 `PRECONDITION_FAILED`/`CONFLICT` 字段原因，不得返回空成功。
     - 解析响应、字段类型、空值语义、错误码和能力原因要写入交付给 Web/Flutter 的消费者契约表；消费者不得自行新增解析规则或从全局角色位推断对象动作。
  2. **工作台只读聚合契约**：新增受当前账号权限约束的只读聚合接口 `POST /lab/api/workbench/summary`，供 Web 工作台和后续 Flutter/EDA 消费者读取；本任务只实现 JSON-RPC 接口与后端查询，不注册 Web 页面、不改公网网关或前端模板。响应至少包含 `as_of`、`stats` 和按任务域分组的 `todos`：
     - `stats` 可复用现有库存统计口径（器件种类、有库存器件、仓位数、实物袋数、按 `stock.quant` 合计的在库数量等），但不得成为新的库存余额来源。
     - `todos` 至少覆盖待入库/待上架、待处理用料单、待拣货、待归还、缺料项目、低库存预警和异常实物袋等已有任务域；每项返回 `domain`、`code`、`title`、`count`、`items`、`has_more`/`next_cursor`。列表必须有明确上限或游标，不能把截断结果伪装成完整队列。
     - 每个 `items` 元素至少返回 `entity_type`、`entity_id`、`title`、`status`、`status_label`、`blocked_reason`、`owner`、`next_action`、`capabilities`。`blocked_reason` 为空或 `{code, message}`；`next_action` 至少含 `code`、`label`、`target`、`deep_link`（没有可执行动作时为空/禁用并给出原因）；`capabilities` 是该对象的服务端动作权限，不得让前端自行从角色猜测。
     - 统计、待办、权限、缺料、占用、可用量、低库存和下一步动作全部按当前公司、账号、角色和对象状态在服务端计算；普通用户不得看到管理员待办，直接调用接口也不能越权。低库存默认阈值保持 `0`，供应商库存不得混入实验室库存。
  3. **快捷归还**：复用 `POST /lab/api/inventory/return` 与 `lab.workflow.common.lab_return()`，不新建第二套归还引擎。客户端使用解析结果中的 `issue_line_id` 和未还上限；默认数量可预填未还数量，但确认前不得写库存，用户可改小，服务端再次校验 `0 < quantity <= outstanding_quantity`。
     - 每次快捷归还必须严格关联原未归还领用行；如果快捷请求携带扫描得到的 `bag_id`/追溯码，服务端必须校验它与 `issue_line.bag_id` 一致，不一致拒绝且零 `stock.move`（旧客户端不传该字段时保持兼容）。跨袋、跨行、跨公司误归必须拒绝。
     - 目标袋/库位由服务端从原领用行决定；不得让客户端指定另一个袋或库位来“归还”。归还继续写入原袋、原库位、`lab.return.line`、`lab.operation`、`stock.move` 并保持负数校验。
     - 权限沿用 operator/manager 校验：普通操作员只能归还自己的原领用行；库存管理员按现有 `lab_can_issue_for_others()` 规则代办。`FORBIDDEN(fields.issue_line_id=not_owner)`、`PRECONDITION_FAILED(fields.issue_line_id=already_returned|exceeds_outstanding|bag_gone)` 等现有错误语义不得弱化。
     - 独立「归还」页继续由 Web 任务保留并复用同一归还 API、同一幂等键生成器和同一权限检查；它用于无袋码、按原领用记录/批次查找、批量或管理兜底。Web 规范路由和旧 `/lab/issues` 深链兼容由 Web 任务实现，本任务只提供稳定 API 与字段。
  4. **快捷借出（领用）**：从明确的单一袋扫码结果直接调用现有 `POST /lab/api/inventory/issue` 及 `lab_issue()`，不绕过 `lab_move_stock`、行锁、`lab.pick.line` 软预占校验和 `stock.quant` 权威。整袋快捷领用应优先传递现有服务端支持的 `whole_bag: true`（由服务端在锁后计算可用数量）或严格校验的服务端数量，不得仅依赖前端缓存的在库/可用数。
     - 领用人必须是有效、同公司、非门户的系统账号。默认领用人、是否展示代领账号选择器、代领权限展示以及是否同时选择项目，均属于 [V5 第 10 节](../../docs/requirements/V5.md)待确认项 4；确认前不得擅自开放未授权代领、移除 `borrower_id` 服务端校验，或改变现行 `/inventory/issue` 的 `project`/`project_id` 必填与项目归属校验。若产品确认快捷路径可选择项目，仍必须通过服务端项目校验并写回领用行，不得把自由文本项目改成绕过台账或默认项目。
     - C 编号/SN 对应多袋或多档案时，必须先由用户选择唯一 `bag_id` 才能快捷领用；不得把多个袋合并为一次未经确认的领用，也不得对有效拣货预占中的袋绕过拣货确认。权限不足、预留阻塞、库存不足或数量非法必须返回明确错误且库存不变。
  5. **端间兼容边界**：
     - 本任务冻结后端解析、工作台和写接口兼容契约，Web 与 Flutter 消费同一份字段、错误码和 `capabilities` 展示规则；结果面板读取服务端当前状态，写入成功后由消费者重新解析/刷新，不能继续显示旧未还或在库数量。Web/Flutter 的页面接入和路由兼容由各自任务验收，本任务不以它们未完成冒充后端未完成，也不修改它们的源码。
     - 旧 `/team/scan`、`/scan` 是现行规范页面路由，`/lab/scan` 是 `lab_workflow` 一侧的历史 303 入口；两者与 `/lab/issues/new?bag_id=...`、`/lab/issues?q=...` 以及 Flutter `/issue`、`/return` 的可用性分别由前端任务验收。后端不得删除旧 `/lab/api/inventory/**` 语义。
     - 「采购入库」与「归还」继续独立存在，且不合并入库/归还；可扫码完成的其他详情、借出、归还动作由前端收敛为统一入口或上下文动作。不得在本任务中删除采购、审计、管理或异常纠错 API，也不得把 EDA 变成新的库存写端。
     - Web 与 Flutter 快捷动作的幂等提交由各端实现并验证：同一个未决操作重试复用同一 `request_key` 与同一载荷指纹，成功或用户明确改变输入后才换新键；本任务负责确保既有写接口的幂等和并发语义不被破坏。
  6. **测试与验证**：
     - 单元/ORM/JSON-RPC：覆盖袋码、库位码、SN、C 编号、立创袋码解析；袋详情、项目/未归还列表、`capabilities` 和禁用原因；`POST /lab/api/workbench/summary` 的统计、待办分组、分页/截断提示、角色隔离和 `next_action`；正/反向权限（无 lab 角色、operator、manager、跨公司、停用/门户/未授权领用人）；快捷归还正常/部分/超还/重复/跨账号/跨袋；快捷领用整袋/部分/并发/预留冲突；`request_key` 重放与同键不同载荷冲突；所有拒绝路径零 `stock.move` 变化。
     - 并发：至少覆盖两账号同时争抢同一袋（只允许库存不变为负的合法结果）、同一原领用行并发归还（未还不为负）、同 `request_key` 并发重复提交（只产生一笔作业）以及同键不同内容返回 `CONFLICT`。
     - 路由交接：新增 `POST /lab/api/workbench/summary` 和任何变更 API 必须在 `lab_workflow` 测试中冻结路由、请求/响应字段与错误码；由 Web/发布负责人按 [V5 Web 信息架构任务](2026-12-18-v5-web-nav-merge.md) 更新公网精确白名单、渲染器契约和源登记。不得用通配 location 或前缀放行。
     - 消费者验收不属于本任务 PASS：桌面 Edge/Chrome、iPad Safari、Android/Windows/Linux 扫码和真实账号端到端由 Web/Flutter 任务执行；本任务只交付可被它们消费的后端契约和隔离测试证据。没有实际通过的环境不得记为 PASS。

- 允许修改目录/接口：
  - 后端实现：`src/odoo/addons/lab_workflow/models/`（`lab_workflow_api.py`、`lab_workflow_common.py` 及相关模型/只读辅助）、`src/odoo/addons/lab_workflow/controllers/`（既有 `lab_inventory_api.py`、必要时新增受控 JSON-RPC 路由）、`src/odoo/addons/lab_workflow/tools/`、`src/odoo/addons/lab_workflow/tests/`、`src/odoo/addons/lab_workflow/__manifest__.py`。
  - 任务记录：本任务文件与新增的 V5 后端交接；旧任务、旧交接和旧验收记录不可改写。
  - 明确不属于本任务：`src/odoo/addons/lab_team_web/`、`src/flutter/`、`src/jlc-eda/`、`deploy/ubuntu22.04/bore/` 网关与渲染器、`tools/` 生成脚本、`maintenance/registry/` 的现行登记和 `releases/`。新增 API 路由及消费者需要的最小页面路由由 [V5 Web 信息架构任务](2026-12-18-v5-web-nav-merge.md) 或后续 Flutter/EDA 任务按各自写域接入。
  - 禁止：修改旧 manifest、旧发布包、历史交接/验收记录；写入真实凭据、生产数据库、签名私钥；连接生产或执行生产部署。未经单独授权不得提交、推送或启动爬虫。

- 业务不变量/依赖：
  - 实验室库存的唯一权威是 Odoo `stock.quant` / `stock.move`；`lab.bag.quantity` 仅缓存/展示同步，任何快捷借出或归还均不得直接改余额字段。供应商库存不得混入本地在库或可用数量。
  - 领用人必须为系统账号；归还必须绑定原未归还领用行并向原袋原库位移动；未归还数量 = 原领用数量 − 归还流水合计；禁止物理删除领用、归还、作业流水和袋。
  - 服务端是权限边界：`lab.workflow.group_lab_operator` / `group_lab_manager`、`lab_can_issue_for_others()`、`lab_check_borrower()`、公司域过滤和对象归属校验必须继续在服务端执行；`capabilities` 是服务端建议，不以客户端隐藏按钮代替鉴权。
  - 幂等键必须包含接口语义（`inventory.issue` / `inventory.return` 各自指纹），同键不同载荷返回既有 `CONFLICT` 且不产生第二次移动；并发冲突通过现有锁与重试机制回滚后重新校验，不得靠前端时间差规避。
  - 处于未决状态的拣货单软预占袋不得被普通快捷领用绕过；扫码确认拣货继续使用现有拣货确认路径。入库与归还继续保持独立入口，低库存默认阈值保持 `0`。
  - 本任务只冻结后端接口、响应字段和错误码；公网精确白名单、页面路由、前端模板和消费者契约测试由 Web/前端任务登记。旧客户端至少保持当前字段和旧深链可用，扩展字段必须向后兼容；任何新增/变更 API 都必须把精确路径和请求/响应交给集成负责人，禁止通配放行。

- 负责人/协作者及分工：
  - 负责人：待认领（后端契约/模型 1 人）。Web/iPad、Flutter 与 EDA 的消费者实现分别由对应前端/插件任务负责，本任务不设跨写域协作者。
  - 写域互斥：本任务只修改 `lab_workflow` 后端及其契约测试，先冻结统一响应字段、错误码和 `capabilities`；Web/Flutter 只消费冻结契约，不得自行新增解析规则。任何并行开发须经用户/维护者授权且不得相互覆盖源码。
  - 实施前由维护者确认 [V5 第 10 节](../../docs/requirements/V5.md) 的快捷借出待确认项 4；确认前不得猜测项目必填/代领策略，也不得在响应中暴露未经确认的前端默认选择。

- 分支/起始commit/源码manifest：
  - 分支 `main`；起始 commit `2ebc7ea`（2026-12-18 只读核对时）。
  - 起始版本以 [components.json](../registry/components.json) 为准：客户端 `1.5.1+38`，`lab_team_web 19.0.1.4.2`，`lab_workflow 19.0.2.0.12`，`lab_catalog 19.0.2.0.33`，`lab_eda 19.0.1.0.7`，`lab_inventory 19.0.1.1.3`。
  - 起始活动源清单以 [active-sources.json](../registry/active-sources.json) 为准：client `source-client-1.5.1-38-20261218.json`，server `source-server-bag-guard-tz-20261218.json`，eda `source-eda-ibom-template-20261217.json`。实施结束需按发布流程创建新清单，不覆盖旧清单。

- 环境与凭据获取方式（只写位置，绝不写值）：
  - 本地维护环境：仓库根目录的 Python/Odoo/PostgreSQL 工具链；Odoo 与 PostgreSQL 使用隔离测试库（Ubuntu 22.04 隔离环境），离线安装载荷位于 `dependencies/` 和现有测试脚本约定位置。不得从本机生产配置读取或复制真实凭据。浏览器、Flutter 与 EDA 验收环境由消费者任务准备，不在本任务读取。
  - 测试账号与测试数据由隔离库夹具/工厂创建（operator、manager、普通只读用户、第二操作员、停用/门户账号等）；真实账号会话、日志或临时令牌不写入任务、日志或 Git。
  - 生产环境、真实 Odoo 配置、签名密钥、数据库与聊天记录均不在本任务读取或写入范围内。

- 实施步骤：
  1. 只读盘点并冻结契约：复核 `lab_resolve_code`、`lab_issue`、`lab_return`、`workflow_permissions()` 和既有 JSON-RPC 控制器；采集袋、库位、SN、C 编号、立创原厂袋码的现有响应与错误码，列出旧字段/旧调用兼容矩阵。将 `POST /lab/api/inventory/resolve_code` 与 `POST /lab/api/workbench/summary` 的字段、分页和错误语义交给 Web/Flutter 消费者；消费者页面与 EDA 源码不在本任务读取后改动。
  2. 后端扩展统一解析：在既有 `resolve_code`（或评审通过的单一聚合入口）中补充规范 `detail`、`outstanding_issues`、`projects`、服务端 `capabilities`/`capability_reasons` 和按需分页信息；保持旧顶层字段；补充按当前用户、公司、袋状态、预留、未归还归属和权限计算的测试。不得改变低库存阈值。
  3. 实现工作台聚合：新增 `POST /lab/api/workbench/summary` 的 `stats`、`todos`、`next_action`、`blocked_reason`、`owner` 和按对象 `capabilities`；复用现有 `stock.quant`/`stock.move`、用料单、拣货单、未归还领用和缺料查询，不建立第二套库存余额。对每个任务域加权限过滤、稳定排序、限制/游标和截断标志。
  4. 复用并加固现有写入：让快捷归还走 `/inventory/return`，可增加服务端可选 `bag_id`/追溯码一致性校验但保持旧调用兼容；让快捷借出走 `/inventory/issue`，整袋优先使用 `whole_bag` 语义，继续走现有锁、项目/领用人校验、幂等和 `stock.move` 审计。禁止新增平行库存写逻辑，也不修改 EDA 的既有 `inventory.issue` 调用。
  5. 在 `lab_workflow/tests` 补单元、ORM、JSON-RPC、并发和权限回归；所有拒绝路径校验零 `stock.move`，并验证旧响应字段仍可读、同请求键重放不产生第二笔移动。任何未确认的快捷借出策略只做可配置边界，不写死默认行为。
  6. 完成测试与后端交接：记录接口路径、字段表、错误码、测试命令和环境；将由 Web/发布负责人更新路由登记、精确网关白名单、页面路由及消费者测试。证据不充分的检查标为 skipped/blocked，不进入生产。

- 测试命令、实际结果与退出码：
  - 本任务书尚未实施，无业务测试结果；以下为实施完成后必须执行并记录的命令，不得把规划值写成 PASS：
    - `python tools/repo_check.py`（必要时加 `--verify-payloads`）
    - `python tools/generate_routes.py --check`（在集成负责人按后端交接更新路由登记后执行，不能把未更新登记误报为任务 PASS）
    - 隔离 Odoo 19 + PostgreSQL 14 中运行 `lab_workflow` 模块测试（覆盖 `test_workflow_business.py`、`test_p3_backend_api.py`、`test_workflow_concurrency.py` 或新增的 resolve/workbench 契约用例）；本任务不运行或修改 Web/Flutter/EDA 业务测试
    - `python -m unittest discover -s maintenance/checks -p "test_*.py"`
    - `git -c core.safecrlf=false diff --check`
  - 实际结果记录要求：写明命令、隔离环境、退出码、通过/失败/跳过数量和任何未测试项；网络/真实浏览器/真机/消费者页面未测时不得标 PASS，分别留给 Web/Flutter/EDA 任务。

- 未验证项及风险：
  1. 快捷借出是否必须同时选择项目、以及快捷路径是否展示代领账号选择器，仍是 [V5 第 10 节](../../docs/requirements/V5.md) 待确认项 4；未确认前保守保持现行项目必填与代领权限，不把临时决定写死为长期契约。
  2. 当前 Web 没有独立归还 URL；`/lab/return` 与 `/team/lab/return` 的页面注册、导航位置、旧 `/lab/issues` 深链兼容由 [V5 Web 信息架构任务](2026-12-18-v5-web-nav-merge.md) 负责。本任务只验证归还 API 和可选一致性参数，不把 Web 路由未实现误记为后端缺陷。
  3. `resolve_code` 对 C 编号/SN 可能关联多个档案、多袋和多个未归还行；若不加候选选择、分页上限和截断提示，可能出现误以为唯一命中、响应过大或客户端自行猜选的风险。工作台 `todos` 也必须分页并返回截断提示，不能把截断列表当成完整待办。
  4. 旧 Web/Flutter/EDA 客户端与缓存页面可能依赖现有字段、旧路由或全局 `can_issue`/`can_return` 位；必须保留一个版本的兼容读取；后端新增字段只做增量，不删除旧字段。当前 EDA `api.js` 的 `resolveCode()` 未在返回对象中导出且仍暴露 `inventory.issue`，本任务不修改这些现状，只在消费者任务中另行评审兼容与下线。
  5. 真实 EDA 宿主、桌面浏览器、iPad Safari 和 Android/桌面真机扫码尚未在本任务中验证；本任务的隔离 Odoo/并发/幂等测试不能替代消费者任务的真实登录会话、真实袋标签和真实扫描枪验收。
  6. 生产数据、错误袋纠错、EDA 4.9.x 分发、Web 网关部署和任何生产回滚不在本任务授权内；完成开发后仍需单独授权与备份才能上线。

- 发布文件、hash和回滚点：
  - 本任务尚处于契约/实施规划，未生成新发布物；不修改 `releases/current`、`releases/history`、旧 manifest 或已登记历史包。
  - 实施完成后的最低交付：`lab_workflow` 新源清单与组件版本、后端测试/隔离数据库/契约交接记录、新增 API 路径与字段表、如需变化的回滚说明；Web/Flutter/EDA 的页面、网关和真实设备验收由各自任务交付，不能在总交付中伪称已完成。
  - 当前可识别的回滚基线：活动源清单 [active-sources.json](../registry/active-sources.json) 指向的 `source-client-1.5.1-38-20261218.json`、`source-server-bag-guard-tz-20261218.json`、`source-eda-ibom-template-20261217.json` 及 [components.json](../registry/components.json) 所列版本；发布前另行做数据库与网关配置备份，生产发布与回滚须由维护者按 [HANDOFF 模板](../templates/HANDOFF.md) 另行授权记录。

## 进展

- 2026-12-18：按 V5 最新决策完成任务书收口，状态改为 `needs-info`；本任务明确为 `lab_workflow` 后端契约与测试范围，补充 `POST /lab/api/workbench/summary`、保留采购入库与独立归还、修正新旧路由和 EDA 现状。尚未修改源码、未进行实现测试、未提交、未部署或连接生产。


## V5 进展（2026-12-20）

- 已实现并验收源码候选：lab_workflow 19.0.3.0.0 新增 lab.workbench.api 工作台聚合与 resolve_code 的 detail / capabilities / capability_reasons 字段；Web /lab/workbench、/lab/return 与统一扫码快捷归还/借出已接通；Flutter 统一扫码、快捷归还/借出与工作台待办已接通。
- 测试：lab_workflow 隔离 Odoo 19 + PostgreSQL 14 全量 168 tests / 0 failed，纯 Python 136 tests OK；lab_team_web Python 305 项（4 跳过）；Flutter 全量 661 通过 / 5 跳过 / 0 失败。
- 尚未完成：生产部署、真实账号端到端数据验收、真实 EDA 宿主与真机验收；本任务关闭前需由人工按发布列车另行验收。
