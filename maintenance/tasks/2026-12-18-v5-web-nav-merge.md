# 任务：V5 Web 信息架构重构（五域导航 + 统一扫码 + iPad 响应式）

- Status: ready-for-human
- Category: enhancement

- 目标/用户场景：把现有按“页面对象”堆叠的 Web 入口收成五个任务域（工作台 / 项目与备料 / 作业 / 库存与追溯 / 管理），把账号移入右上角头像菜单；以统一扫码入口承接能现场完成的查详情、快捷归还与快捷借出；把库存概览升级为角色化工作台；并在同一套 Web 页面、路由、模板、JS 与权限上完成 iPad Safari 的响应式和触控适配。桌面端负责计划、审批、管理、异常处理与完整操作，iPad 主要用同一套网页查看项目、缺料与交互式 BOM；**不新增 iPad 专属端、专属功能区、专属路由、专属菜单或权限组**。关联规格：[V5 需求草案](../../docs/requirements/V5.md) §4、§10（当前已确认 4 项、待确认 6 项）。改 UI 前须遵循 [设计令牌](../../docs/design/tokens.json) 与 [组件规范](../../docs/design/components.md)。
- 当前问题及复现方法：
  1. **导航按页面平铺，缺少任务域，且仓库入口重复**：`src/odoo/addons/lab_team_web/controllers/common.py` 的 `WORKFLOW_PAGES` 有 15 个页面 ID，`WORKFLOW_NAV` 又与 `workflow_nav()` 的 `overview`/`lab` 预置项叠加；管理员加目录权限登录 `/lab/overview` 可能看到 16 个平级链接，其中“仓库”出现两次。顶栏 `src/odoo/addons/lab_team_web/views/pages.xml` 仍显示用户名和退出按钮，没有头像菜单。
  2. **同类页面重复、入口分散**：`controllers/workflow_pages.py` 的 `PAGE_SPECS` 仍分别注册 `requisitions_mine`（`/lab/my-requisitions`）和 `requisitions`（`/lab/requisitions`）、`materials`（`/lab/materials`）与仓库 `/lab`、`labels`（`/lab/labels`）与 `bags`（`/lab/bags`）、`mappings`（`/lab/location-mappings`）与管理页；`views/workflow_project.xml`、`views/workflow_receipt.xml`、`views/workflow_inventory.xml` 各自维护独立页面。当前没有独立归还页：归还面板嵌在 `static/src/js/pages/issues.js` 和 `/lab/issues` 内。复现：分别打开上述地址，可看到同一业务对象在多处重复出现。
  3. **扫码结果没有快捷动作**：`static/src/js/pages/scan.js` 的 `renderBag()` 目前只追加“打开袋追溯”“按袋领用”“归还该袋”等链接，分别跳到 `/lab/bags/<id>`、`/lab/issues/new?bag_id=...`、`/lab/issues?q=<trace_code>`，需要再次检索和跳页；尚无统一的袋/器件结果面板、快捷归还和快捷借出。
  4. **工作台缺失**：`controllers/pages.py` 的 `/lab/overview` 与 `views/pages.xml` 的 `page_overview` 只有库存统计、仓位分布和入口卡片，没有按当前账号角色生成的待办卡、阻塞原因、负责人和 `next_action`。
  5. **iPad 适配未整体验收**：`static/src/css/team.css` 的窄屏抽屉断点是 `max-width: 1023px`，iPad 横屏 1024 CSS px 会落入桌面侧栏；多处仍用 `100vh`，顶栏/底栏未统一处理 Safari 动态视口与安全区；不少 `:hover` 规则只做视觉增强，但尚未逐页验证无 hover 也能发现和操作。`static/src/css/workflow_ibom.css` 已有部分窄屏与 44px 规则，缺少 iPad Safari 横竖屏、画布手势与面板折叠的整链路验收。
- 验收标准：
  1. **五域顶级导航与旧链接兼容**：
     - 桌面固定侧栏与移动端抽屉只保留五个一级任务域，顺序固定为：**工作台 / 项目与备料 / 作业 / 库存与追溯 / 管理**。域内可用二级页签/上下文导航，但不得再恢复为十几个平级顶级入口。
     - 账号从主导航移除，进入右上角头像菜单；菜单至少包含“我的账号”和“退出”，并保留退出表单的 POST + CSRF。若提供“切换主题”，不得是无功能的假入口；现有 Web 仅深色主题时须明确禁用或说明，不把新主题系统作为本任务前置。
      - 规范入口与合并约定：工作台以 `/lab/workbench`（以及 `/team/lab/workbench`）为规范地址，旧 `/lab/overview`、`/team/lab/overview` 保留 GET 303 兼容跳转并保留查询串；资料与库存合并为 `/lab` 的“库存 / 资料”双视图，`/lab/materials` 兼容跳转到 `/lab?view=materials`；用料单合并到 `/lab/requisitions`，按权限显示“我的 / 待处理 / 全部”页签，旧 `/lab/my-requisitions` 兼容跳转到 `/lab/requisitions?tab=mine`；实物袋保留 `/lab/bags`，标签排版/补打作为其中的上下文页签或动作，旧 `/lab/labels` 兼容跳转到 `/lab/bags?view=labels`；类别映射归入 `/lab/settings` 的“阈值与映射”页签，旧 `/lab/location-mappings` 兼容跳转到管理对应页签。**必须交付独立归还页**：新增 `/lab/return` 与 `/team/lab/return`，在 `WORKFLOW_PAGES` 中登记 `return` 并在“作业”域提供入口；旧 `/lab/issues` 继续可达并保留旧归还表单/查询参数的兼容跳转，独立归还页与统一扫码的快捷归还复用同一 API、幂等键和权限校验。拣货单如新增规范页面路由，也必须同时注册 `/team` 前缀与根级别别名，并同步网关精确白名单和契约测试。
     - 旧 URL、旧深链、带查询参数链接和既有外部入口在匿名、普通用户、操作员、管理员四种状态下均不得 404 或越权；匿名仍回登录页，无权仍返回 403/拒绝页，不能因跳转绕过权限。不得改变 `/lab/api/**`、`/lab/scan`、`/lab/labels/plan|download`、`/lab/client/updates/**` 与静态资源的语义。
  2. **入口合并清单逐项落地**：
     - “我的用料单” + “用料单处理”合为一个用料单页，普通用户只能看到“我的”，管理员/授权角色额外看到“待处理 / 全部”；写入仍走既有接口与服务端权限。
     - “仓库” + “器件档案”合成“器件与库存”一个入口，内部为“库存视图 / 资料视图”切换；保留两套原有权限判断，隐藏一个视图不能放宽另一个视图的接口鉴权。
     - “实物袋” + “标签中心”合成实物袋页，标签排版、补打只作为上下文章节动作或页签，并继续受 `can_manage_labels` 控制；无权限时入口不渲染且直接访问仍拒绝。
     - “库位”保留在库存与追溯；“类别映射”收进管理的“阈值与映射”；“作业流水”保留为独立审计视图，不把领用记录与流水混成一套语义。
     - 领用/领用记录不再占顶级导航：领用记录通过器件/袋/流水等对象详情关联跳转；`/lab/issues` 等旧地址保留可达，不删除历史深链；独立归还入口例外保留在“作业”域。
  3. **作业域与统一扫码入口**：
     - 保留“采购入库”和“归还”两个独立入口，不合并成一个入口，也不改变两套既有 API 的职责；“领用”页从主导航降级为扫码/拣货失败时的兜底和批量处理入口；若保留拣货单入口，只复用既有拣货单数据/API，不另建第二套拣货逻辑。除采购入库、独立归还及审计/管理类入口外，能由统一扫码完成的详情、快捷借出和快捷归还不得再保留重复主入口。
     - 工作台顶部、桌面端醒目按钮、移动端底部中央（或常驻悬浮）指向同一个统一扫码入口；不得做成三个不同页面或三套逻辑。扫码入口继续兼容硬件扫码枪/手工输入，并在 Safari 不支持摄像头识码时明确提示和保留输入兜底。
     - 统一结果面板在打开袋码 `LABB:`、库位码 `LABL:`、器件 SN 或立创 C 编号后，首屏展示袋/器件的详细信息（器件名、C 编号、封装、在库/可用/未归还数量、库位、追溯码，适用时显示所属项目或未归还领用）；按结果类型提供“快捷归还”“快捷借出（领用）”“更多操作”。
     - 快捷归还直接定位该袋或该领用对应的原未归还领用行，确认数量后调用既有归还 API，不先跳到归还页重新搜索；快捷借出从扫码结果直接进入领用确认，领用人必须是系统账号。默认领用人、是否展示代领账号选择器、代领权限展示以及是否同时选择项目，按 [V5 第 10 节](../../docs/requirements/V5.md)待确认项 4 由维护者冻结，确认前不得擅自写死；两种快捷动作都保留权限、幂等键、并发保护和失败重试反馈，不因“快捷”绕过任何库存不变量。
     - 删除可由统一扫码完成的重复按钮和重复入口：工作台、库存详情、项目缺料等处的主操作指向统一扫码或扫码结果；不保留多个互相竞争的一级“扫码/领用”入口。独立归还入口用于无袋码、按领用行查找、批量或管理兜底，与快捷归还共用同一后端 API、权限和关联原领用行规则。
     - 低库存默认阈值本期保持 `0` 不变；仅展示既有低库存/预警口径，不新增阈值规则或改动默认告警策略。
  4. **角色化工作台**：
     - `/lab/workbench` 首屏由“关键统计 + 我的待办 + 统一扫码”组成，统计只作摘要，待办优先；工作台消费后端任务冻结的 `POST /lab/api/workbench/summary` 响应，至少覆盖待入库/待上架、待处理用料单、待拣货、待归还、缺料项目、低库存预警、异常实物袋等任务域。
     - 每张任务卡显示对象、状态、阻塞原因（如有）、负责人/责任角色和 `next_action`；点击 `next_action` 直达对应对象或扫码任务。前端只渲染后端返回的 `stats`、`todos` 中的 `status` / `blocked_reason` / `next_action` / `capabilities`，不自行推断权限、可用量或下一步；后端未完成时只能显示只读占位，不得用假数据冒充完整待办。
     - 管理角色额外看到成员与权限、阈值与映射、插件与设备异常等管理卡；普通用户不渲染管理卡和配置入口，直接访问管理 URL 仍由服务端拒绝。
  5. **iPad 响应式与触控适配（仅一套 Web）**：
     - 同一套 Web 页面、路由、QWeb 模板、JS、接口和权限在桌面 Edge/Chrome 与 iPad Safari 上工作；**禁止**新增 `ipad` 页面、路由、模板、JS 包、菜单分区、API 或权限组。通过响应式布局、触控增强和可折叠区域解决视口差异。
     - 所有可点击动作热区至少 44×44 CSS px；按钮、标签页、复选框、行内操作、弹层关闭和 Drawer 关闭均有触控命中区；hover 只能作为视觉增强，不得是功能发现或操作的唯一方式，需覆盖 `:focus-visible`、`:active` 和触控状态。
     - 处理 Safari 动态视口和安全区：使用 `100dvh` 并提供 `100vh` 回退，兼容 `env(safe-area-inset-*)`；软键盘弹出时表单/扫码输入不被遮挡，页面不产生横向溢出；横屏 1024px 左右不得误用拥挤桌面侧栏，竖屏和横屏切换后当前页签、筛选、滚动位置、已选对象和 iBOM 选择/进度不丢失。
     - iBOM 画布在触控设备上支持单指平移、双指缩放和点选命中，画布内手势不误触页面滚动；BOM/详情面板可折叠，横竖屏重排后仍能恢复工作区；桌面端既有勾选不回顶、模板值兜底和进度保存行为不得回退。
     - 至少覆盖常见 iPad 横竖屏尺寸（如 1024×768、768×1024、1180×820、820×1180）和窄屏手机宽度，无横向溢出、遮挡或不可达操作。
  6. **权限、审计与回归**：
     - 导航、页签和按钮只按服务端下发的权限位显隐，隐藏不是权限边界；未授权账号直接访问旧地址、新地址、带 `tab/view` 参数地址都必须按原规则拒绝。
     - 库存数量仍以 Odoo `stock.quant` / `stock.move` 为唯一权威；领用人必须是系统账号；归还必须关联原领用行；实物标签仍只有一个追溯 QR，库位另用库码；快捷动作不得写供应商库存或绕过幂等。
     - 保留既有 `lab_team_web` 的防 XSS/CSP、POST + CSRF、只读 iBOM 不写库存、错误码/中文提示和时区显示边界；新增 UI 不得引入内联脚本、未清洗 HTML 或未定义 CSS 变量。
- 允许修改目录/接口：
  - `src/odoo/addons/lab_team_web/`（本任务主目录）：`controllers/common.py`、`controllers/workflow_pages.py`、必要时 `controllers/pages.py` 与新增页面控制器；`views/pages.xml`、`views/team_templates.xml`、`views/workflow_*.xml`；`static/src/js/workflow_core.js`、`static/src/js/team.js`、`static/src/js/ibom_viewer.js`、`static/src/js/pages/` 与新增页面脚本；`static/src/css/`；`tests/`；`__manifest__.py`。
  - `deploy/ubuntu22.04/bore/nginx/bore-public-allowlist.conf.template`、`deploy/ubuntu22.04/bore/scripts/render-public-gateway.py`、`deploy/ubuntu22.04/bore/scripts/render-netlify-gateway.py`、`deploy/ubuntu22.04/bore/tests/`：新增或调整公网页面路径/旧链接跳转时必须逐条精确登记并补契约测试，不能只改页面而漏网关。
  - 任务记录：本任务文件与新增的 V5 Web 交接；不改旧 manifest、旧发布包、旧任务或历史交接。源清单、路由登记、`CHANGELOG.md`、`CURRENT_STATE.md` 和版本登记由发布/集成负责人在合并后按发布流程更新。
  - **禁止修改**：`src/flutter/`、`src/jlc-eda/`、`src/odoo/addons/lab_workflow/` 的业务模型/API（由后端契约任务负责）、`tools/`、`maintenance/registry/` 的现行登记、`releases/`、旧发布物、真实生产配置/凭据。若发现扫码结果或工作台缺少必要字段，先通过依赖任务扩展契约，不在本任务里用前端拼库存或加业务写接口。
- 业务不变量/依赖：
  - 前置依赖已落盘的 [V5 统一扫码入口与工作台后端契约任务](2026-12-18-v5-scan-entry-contract.md)：该任务负责 `lab_workflow` 的 `resolve_code`、`POST /lab/api/workbench/summary`、对象详情/动作上下文（`status`、`blocked_reason`、`next_action`、`capabilities`）及快捷归还/快捷借出依赖的既有领用行、写接口和幂等契约。后端未完成时本任务只能先做导航壳、响应式与只读展示，不伪造动作权限或假待办。
  - 写域互斥：后端契约任务只修改 `lab_workflow` 后端及契约测试；本任务只修改 `lab_team_web`、公网网关及 Web/前端测试。双方不得同时覆盖同一模板、JS、CSS 或 API；若需要扩展后端字段，提交依赖任务或在交接中记录，不在本任务用前端拼库存或新增业务写接口。
  - 工作台和扫码面板的可用量、缺料、占用、低库存、权限和下一步动作均消费服务端计算结果；不新增第二套库存余额、供应商库存不参与实验室库存计算、不改变 V5 已确认的默认低库存阈值 `0`。
  - 依赖既有 `lab_team_web` 路由与 `controllers/common.py` 的根别名逻辑、`workflow_core.js` 的 `LC.submit` 幂等提交与 `labelsPdf` 表单边界；依赖 iBOM 查看器现有滚动/模板值修复不回退。
  - Web 保持现有 iBOM 查看器实现并完成响应式和触控适配，不引入 iPad 专属技术栈；是否移除 Flutter 原生 2D iBOM 画布或把 Web 收敛为唯一查看器，按 V5 第 10 节待确认项 2 处理，本任务不擅自删除 Flutter 实现。
- 负责人/协作者及分工：待认领。建议拆分为导航/路由与模板、统一扫码与快捷动作、工作台、iPad 响应式与 iBOM 触控、网关/契约与真实账号验收五个协作面；后端契约任务负责数据和动作上下文，本任务负责 Web 消费与服务端路由/模板/权限页面。若与后端任务并行，先按上一节冻结 Web 文件写域。
- 分支/起始commit/源码manifest：`main @ 2ebc7ea`（2026-12-18 立项时）；活动源指针见 `maintenance/registry/active-sources.json`：client `source-client-1.5.1-38-20261218.json`、server `source-server-bag-guard-tz-20261218.json`、eda `source-eda-ibom-template-20261217.json`。实施前重新核对最新 `active-sources.json`，完成后冻结新的 `server` 源清单；V5 是协同交付批次名，不与组件版本号合并。
- 环境与凭据获取方式（只写位置，绝不写值）：本机 Python 3.12、Node.js、隔离 Odoo/PostgreSQL（用于 HttpCase 与路由/模板回归）；桌面 Edge/Chrome 真实登录会话；真实 iPad Safari 横竖屏与触控；真实测试账号由管理员通过既有成员管理发放，凭据不落仓库、不写进命令或文档。生产部署、真实账号逐页验收与网关发布需另行明确授权；本任务文件本身不连接生产。
- 实施步骤：
  1. 冻结五域路由/页面 ID/权限矩阵和 redirect 表，先补 Web 静态契约测试（五域顺序、账号头像菜单、旧 URL GET 303、查询串保留、`/lab/return` 与 `/team/lab/return`、无重复一级入口、无 iPad 专属路由/权限）。
  2. 调整 `common.py` 的 `WORKFLOW_PAGES`/`WORKFLOW_NAV`/`workflow_urls()`/`workflow_nav()`，修复仓库重复链接，并登记 `return`；在 `workflow_pages.py` 注册/合并页面与兼容重定向。公网网关路径同步交给本任务网关写域逐条登记，路由生成与仓库登记由发布/集成负责人核对。
  3. 重构 `pages.xml`/`team_templates.xml` 外壳：侧栏五域、头像菜单、域内二级导航/页签；删除重复入口，保留 `/account`、`/lab/issues/new` 等兜底深链并保证权限拒绝行为不变；在“作业”域明确提供独立归还入口。
  4. 实现角色化工作台模板与脚本：消费 `POST /lab/api/workbench/summary` 的统计/待办/动作上下文，展示阻塞原因与 `next_action`；管理员卡按权限渲染；顶部固定统一扫码入口。
  5. 在 `scan` 页面/结果面板实现统一结果模型与快捷归还、快捷借出、更多操作：复用既有接口、幂等提交与权限位，处理无权限、无库存、无未归还行、重试、取消和成功反馈。
  6. 按入口合并清单改造用料单、器件与库存、实物袋/标签、管理映射等模板与脚本，保留旧 URL 跳转和所有权限位；不改变业务接口语义。
  7. 做 iPad 响应式与触控适配：调整断点/抽屉/侧栏、44px 热区、`:hover` 替代状态、Safari 视口/安全区/软键盘，再补 iBOM 画布手势、面板折叠、横竖屏状态恢复；不改 iBOM 数据契约与既有桌面滚动修复。
  8. 更新公网网关白名单和渲染器测试（包括 `/lab/workbench`、`/lab/return` 及旧链接跳转），跑 Python/Node/网关/路由/仓库检查；用真实桌面浏览器和真实 iPad Safari 逐页验收，记录命令、环境、退出码、非零/跳过数量和未验证项，写交接；源清单由发布流程冻结。
- 测试命令、实际结果与退出码：
  - 本轮只修订任务书，未修改源码，不运行组件测试；**无测试 PASS 结果可报告**。以下为实施完成后的最低验证命令：
    - `python -m unittest discover -s src/odoo/addons/lab_team_web/tests -p "test_*.py" -v`（新增导航/重定向/工作台/扫码菜单/权限/响应式静态契约与既有 HttpCase）
    - `node src/odoo/addons/lab_team_web/tests/test_workflow_core.mjs`
    - `node src/odoo/addons/lab_team_web/tests/test_project_materials_core.mjs`
    - `node src/odoo/addons/lab_team_web/tests/test_combobox.mjs`
    - `node src/odoo/addons/lab_team_web/tests/test_ibom_parser.mjs`
    - `python -m unittest discover -s deploy/ubuntu22.04/bore/tests -p "test_p3_gateway_contract.py" -v` + `python -m unittest discover -s deploy/ubuntu22.04/bore/tests -p "test_config_contract.py" -v`（本任务新增 `/lab/workbench`、`/lab/return` 及旧链接跳转，必须同步精确白名单、渲染器与契约测试）
    - `python tools/generate_routes.py --check`、`python tools/repo_check.py`
    - 桌面真实账号逐页：Edge/Chrome 最新稳定版分别登录普通用户、实验室操作员、库存管理员和目录只读账号，检查五域导航、工作台、扫码结果、快捷动作、旧链接跳转、403/登录回跳、无控制台错误和页面溢出。
    - iPad 真实设备：Safari 横屏与竖屏分别逐页检查导航抽屉、44px 触控、软键盘、安全区、无 hover 操作、iBOM 平移/缩放/点选/面板折叠和旋转状态保持。
  - 既有已知失败（`test_p3_gateway_contract.py` 的 `/lab/api/inventory/pending/enter` 白名单缺口、`tools/legacy_entry_rules.py` 的 13 条 `/odoo/action-*` 方法口径不一致）不得作为本任务 PASS，也不得在本任务顺手改业务契约；确需处理时单独记录。
- 未验证项及风险：
  - 后端契约任务未实施/未完成前，工作台真实待办、快捷归还与快捷借出不能端到端验收；前端不得用假数据或本地推断冒充通过。
  - 独立归还页 `/lab/return` 与 `/team/lab/return` 尚未实现，当前归还功能仍嵌在 `/lab/issues`；必须处理旧查询参数、匿名/权限回跳、POST+CSRF 与旧深链兼容，不能只新增一个链接。
  - iPad Safari、真实账号逐页、摄像头识码不可用时的手工/扫码枪兜底、横竖屏状态保持和 iBOM 画布手势必须真机验收；静态 CSS/单测不能替代。
  - 现有网关契约存在未解决的 `/lab/api/inventory/pending/enter` 既有失败；新增 `/lab/workbench` 等路径会触发白名单、Netlify 渲染器与路由登记连锁检查，不能只改模板。
  - 旧 URL 跳转若丢失查询串、影响 POST/表单或误覆盖 `/lab/api/**`、`/lab/scan`、`/lab/labels/plan|download`、`/lab/client/updates/**`，会破坏书签、旧客户端或代理；必须按 GET 303 与精确白名单测试。
  - iPad 触控、Safari `100dvh`/安全区/软键盘、1024px 横屏断点和大 BOM 性能需真实设备观察；hover 仅作增强后仍要检查键盘可达性与对比度。
  - 扫码结果包含敏感操作时需确认账号权限、跨用户归还限制、重复提交幂等和并发冲突提示；真实错误文案与网络中断重试状态需要人工演练。
- 发布文件、hash和回滚点：待实施；本轮仅修订任务书，无发布文件、无 hash。实施基线为当前 `lab_team_web 19.0.1.4.2` 与 `maintenance/registry/source-server-bag-guard-tz-20261218.json`；完成后按流程冻结新 `server` 源清单、记录测试与真实浏览器验收结果并登记发布。生产部署、旧发布物与生产数据不在本任务范围；回滚以升级前备份与上一版 `server` 源清单为准，需另行授权。

## 进展

- 2026-12-18：按 V5 最新决策完成任务书收口，状态改为 `needs-info`；明确独立归还页 `/lab/return`、`/team/lab/return`，修正仓库重复导航、后端工作台契约依赖与写域互斥，补充旧深链兼容和未确认快捷借出策略。尚未修改源码、未进行组件测试、未提交、未部署或连接生产。


## V5 进展（2026-12-20）

- 已实现五域导航（工作台 / 项目与备料 / 作业 / 库存与追溯 / 管理）、右上角头像菜单与 POST 退出、统一扫码 FAB 与结果面板、/lab/workbench、/lab/return、旧 URL 303 兼容；/lab/projects?project_id=…&board_id=…&ibom=1 深链已自动打开指定子板 iBOM（严格正整数校验、仅一次、失败静默）。
- 同一套 Web 页面完成 768–1920px 及 iPad 横竖屏响应式与 44px 触控热区适配，无 iPad 专属路由或模板。
- 视觉验收：真实隔离 Odoo 19 登录会话，8 个视口 × 7 条路由共 56 组截图与 DOM 度量全部无横向溢出；证据在 local/preview/v5/web/。
- 尚未完成：生产部署、iPad Safari 真机触控与真实数据逐页验收、真实 EDA 宿主验收。
