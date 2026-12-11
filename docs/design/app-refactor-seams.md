# Flutter 客户端大改：必须保住的接缝

从 `docs/design/app-ui-logic.json` 的 200 条接缝里筛出来的 **113 条安全关键项**。剩下的 87 条是样式/结构/命名类，在逻辑图 HTML 里。

这份清单按**改错之后会发生什么**分类，不按代码位置。每条写清：为什么必须保住、改错的后果、源码位置。

| 类别 | 条数 | 改错的后果 |
|---|---|---|
| 幂等 | 33 | 重复扣库存 / 重复入库 / 重复移动库位 |
| 安全边界 | 47 | 未登录可看库存 / session cookie 泄露到外站 / 凭据永不过期 |
| 数据一致性 | 24 | 界面显示过期库存 / 权限失败被缓存内容顶替 |
| 权限语义 | 9 | 把操作员锁在门外 / 放开不该放开的写入 |

---

## 一、幂等（33 条）—— 改错会重复扣库存

### 抓取 POST /lab/api/catalog/fetch **没有 request_key**（lab_api_client.dart:190-201 只发 query/catalog_code/refresh）；幂等保护靠服务端 task id + 本地 generation 检查（catalog_fetch_controller.dart:75-78、376）
- **来自**：器件库
- **为什么**：因为没有幂等键，重试必须是一次显式的人工动作（按钮）。任何「失败自动重试」的 UI 都会造成重复提交
- **改错的后果**：大改不得给抓取加自动重试/自动重提；resume() 只能查 fetch_status，不能重新 POST
- **位置**：`clients/app/lib/features/unified/providers/catalog_fetch_controller.dart:121-171`

### keyset 分页：next_cursor 不透明，客户端只原样回传；服务端决定匹配与顺序（库存在前、全局），客户端从不过滤、不重排、绝不请求 limit:1000（catalog_providers.dart:128-143、catalog_query.dart:86-97）
- **来自**：器件库
- **为什么**：游标编码的是服务端排序键。本地一旦排序或丢弃行，下一页会重复或漏行；跨页重复行靠 mergeLocalItems 按规范 C 码合并，无身份行永不合并
- **改错的后果**：大改不能加「本地排序/本地筛选已加载页」的能力；任何排序 UI 必须变成一次新的服务端查询
- **位置**：`clients/app/lib/features/unified/providers/catalog_providers.dart:325-350`

### categoryId 有两个写入口：宽屏 CategorySidebar 的 onSelected（unified_catalog_screen.dart:118-126）与窄屏 FilterPanel 的 DropdownButtonFormField（filter_panel.dart:173-174），两者都走 updateQuery 且都对「未变」短路
- **来自**：器件库
- **为什么**：两个入口共享同一个 query.categoryId，任一改动都会重置整表到第 1 页
- **改错的后果**：大改若引入第三个分类选择器，必须复用同一入口语义，否则会出现「选中态不同步」或重复请求
- **位置**：`clients/app/lib/features/unified/screens/unified_catalog_screen.dart:118-126`

### 位置移动的 request_key 幂等语义：同一目标重试复用冻结的 key，换目标才拿新 key，成功后清空 attempt
- **来自**：warehouse
- **为什么**：LocationMoveController.move() 里 previous != null && previous.sameAs(locationId, parentId) ? previous : 新建 attempt（inventory_providers.dart:1614-1622）；成功时 state = LocationMoveState(moved: moved) 置空 attempt（:1631）；任何失败都保留 attempt（:1635-1647）。测试断言同一个 key 被发两次、换目标得到新 key（location_tree_test.dart:134-199）
- **改错的后果**：UI 侧的「原样重试」按钮、retry 时从 attempt.parentId 读而不是从下拉读（location_overview_screen.dart:833-835）、以及「核对后放弃」调 discardAttempt，是这个幂等契约的三个可见支点。任何一个被改成「重新提交」或「用当前下拉值提交」，就可能让一次超时变成两次真实移动。有测试守着，改 UI 时不要动 controller。
- **位置**：`clients/app/lib/features/unified/providers/inventory_providers.dart:1614-1648`

### 库位创建没有 request_key，因此「结果未知」必须锁死提交按钮，而不是提供重试
- **来自**：warehouse
- **为什么**：lab_api_client.dart:358-372 的 createLocation body 只有 name + parent_id，没有 request_key；屏幕用 _isUnknownOutcome(errorCode) 判 {NETWORK_ERROR, TRANSPORT_ERROR, TIMEOUT_AMBIGUOUS, AMBIGUOUS}（location_overview_screen.dart:572-580），置 _unknown=true 永久禁用提交并 invalidate 树让操作员核对（:703-715）；doc 写明「Creating has no server-side replay contract: after an unknown outcome the operator must verify the tree, never let the button create twice」（:709-710）
- **改错的后果**：大改最容易犯的错是「统一成一个重试按钮」。必须保住：①未知态下提交按钮不可点；②_close 后重新打开对话框仍是未知态——注意 _unknown 是 dialog State 的字段，随 dialog 销毁重置，所以重新打开对话框会解锁，这是既有行为，若要真正安全需在 provider 层持久化；③换上级下拉会清 _unknown 和 _error（:659-663），这是刻意留的逃生口。
- **位置**：`clients/app/lib/features/warehouse/screens/location_overview_screen.dart:688-716`

### 两处权限未知策略故意相反：inventory_manage 未知=启用，location_overview 未知=只读
- **来自**：warehouse
- **为什么**：inventory_manage_screen.dart:31 bool allowed(bool? granted) => !permissions.known || granted != false; 注释「Treating that as denied would lock an operator out of flows the server would accept」（:28-30）；location_overview_screen.dart:57-60 permissions != null && permissions.known && permissions.canCreateLocation 注释「While permissions are loading, unknown, signed out or offline the screen stays read-only - the server would reject the write anyway」（:54-56）
- **改错的后果**：两处都有注释说明理由，都是有意设计：启动器要保证「不锁人」（失败代价是操作员进不去流程），树上的写操作要保证「不误写」（失败代价是创建出重复库位）。大改时不要「统一权限策略」——统一成任一边都会造成回归。InventoryPermissions.unknown 的所有 flag 都是 false（inventory.dart:102-112），所以任何绕过 allowed() 直接读 flag 的新代码都会把六张卡全部误禁。
- **位置**：`clients/app/lib/features/warehouse/screens/inventory_manage_screen.dart:28-31`

### shell 的分区切换用 goBranch(initialLocation: 同一分区时 true)，即重复点当前分区回到该分区根
- **来自**：warehouse
- **为什么**：warehouse_shell.dart:41-49，注释「the operator expects a second tap on 仓位 to go back to the location LIST, not to stay deep in one location's contents」
- **改错的后果**：这直接影响 location_contents：用户在仓位内容页点底栏「仓位」会回到库位树而不是停在内容页。大改若把底栏换成自己的 NavigationBar 实现，必须复刻 initialLocation 语义，否则操作员会被困在深层页面。
- **位置**：`clients/app/lib/features/warehouse/warehouse_shell.dart:41-49`

### 本组四个界面里只有 location_contents 给 ErrorView 传了 code
- **来自**：warehouse
- **为什么**：location_contents_screen.dart:125-127 传 code: state.errorCode；stock_overview_screen.dart:44-47 与 location_overview_screen.dart:85-88 都不传；ErrorView._hintFor 只在 code 命中时返回提示（status_views.dart:69-85）
- **改错的后果**：库存速览和仓位速览的失败页因此丢掉了「请检查网络」「登录状态已失效」「当前账号没有权限」「服务端检测到重复或冲突」这四类可操作提示，只剩裸异常文本。大改时把 code 补上（可用 warehouse_providers.dart:14-15 的 errorCodeOf()）是低风险高收益的改进，但要注意 _hintFor 的 default 返回 null——TIMEOUT_AMBIGUOUS/AMBIGUOUS 这两个「结果未知」码在 ErrorView 里没有对应提示。
- **位置**：`clients/app/lib/features/warehouse/screens/stock_overview_screen.dart:44-47`

### catalogStock（立创商城现货）与 labQuantity（实验室内部库存）必须是两个独立字段
- **来自**：器件详情与媒体
- **为什么**：unified_item.dart:17-24 的不变量注释：catalog_stock 是独立字段，永不喂给 labQuantity、永不影响排序、UI 必须标注为商城库存。详情页 :248-255 用 _Metric(muted: true, subtitle: '仅供参考') 展示，null 时显示「未采集」（:250-252）；item_card.dart:151-159 用 catalogStockLabel / supplierStockLabel（unified_item.dart:255-263）；catalog_suggest_search.dart:49 也重复了这条规则。
- **改错的后果**：大改最容易犯的错：重做库存区块时把两个数合成一个「库存」或让商城现货参与「有货/无货」判定。必须保住：catalogStock 参与库存计算的路径一条都不能有；「未采集」这个 null 态文案不能变成「0」；muted 的视觉区分（哪怕要换掉 outline 这个 2.19:1 的颜色）不能取消——它是这两类数字唯一的区分手段。
- **位置**：`clients/app/lib/features/unified/models/unified_item.dart:17-24`

### LabFile.url 是服务器给的真实 URL，客户端绝不构造
- **来自**：器件详情与媒体
- **为什么**：detail_models.dart:417-418 的字段注释「Real, server-supplied URL. Never constructed by this client.」；LabFile.listFrom（:449-499）展平两种 payload 形状并按 URL 去重（:496-498）；asAssetReference（json_read.dart:99-117）保留未解析的同源相对路径，正是为了让 AssetCacheStore 在 fetch 时决定带不带 cookie（json_read.dart:96-98）。
- **改错的后果**：大改时如果为了「统一图片/手册地址」而在 UI 层拼 URL（比如 baseUrl + path），会绕过 asAssetReference 的同源/CDN 分流，把 session cookie 送到 CDN。必须保住：url 原样透传、asAssetReference 的「保留相对路径不解析」语义（它会拒绝 base64 blob、>512 字符、含空白、含 '=' 且无 '?' 的串）、以及 listFrom 的 URL 去重（否则手册列表会重复显示同一文件）。
- **位置**：`clients/app/lib/features/unified/models/detail_models.dart:417-418`

### request_key 的幂等语义：ReceiptFormState.requestKey 只在【成功】后轮换（inventory_providers.dart:555）、reset()（:600）、startNewSubmission()（:606）三处换新；所有失败分支（:559-570 LabApiException、:567 catch、:499 AMBIGUOUS_MATERIAL）一律保留
- **来自**：入库链路
- **为什么**：服务端 lab_workflow_common.py:332-357 的 lab_begin_request 按 (request_key, user_id, company_id) 加 SQL 行锁并做 payload 指纹比对：同 key 同 payload → 返回已存结果（replay）；同 key 不同 payload → 抛 CONFLICT。这是「超时后点重试不会产生第二个袋」的唯一保障
- **改错的后果**：大改时绝不能把 requestKey 改成「每次提交都生成新的」，也不能在失败时清空它，否则一次网络抖动就会重复入库。requestKeyFactoryProvider（unified_providers.dart:113）必须保持可注入，测试 receipt_flow_test.dart:125 靠它断言「失败保留同一个 key」。另外：自动建档重试（:525）必须用同一个 key，否则会同时建两个档案。
- **位置**：`clients/app/lib/features/unified/providers/inventory_providers.dart:145-147`

### pending_receipt_screen 的两个本地 attempt 字段 _createAttempt / _confirmAttempt（:125-126）承担和 ReceiptFormState.requestKey 同样的幂等职责，但没有任何类型约束 —— 是裸 Map<String, dynamic>
- **来自**：入库链路
- **为什么**：它们在 _run 的 catch 里只在 5 个确定性 code（VALIDATION_ERROR / PRECONDITION_FAILED / FORBIDDEN / NOT_FOUND / AMBIGUOUS_MATERIAL，:214-224）时才被清空；其它失败（超时、传输错误、500）一律保留 → UI 显示「上次提交结果待确认」并把按钮文案换成「重试」
- **改错的后果**：这 5 个 code 的白名单是业务语义不是 UI 细节：改错一个就会把「结果未知」变成「重复提交」或把「确定失败」变成「永久卡在重试」。大改若要把裸 Map 换成 typed class，必须保留这张白名单并保留「白名单外失败 → attempt 保留」的行为。测试 pending_receipt_test.dart:311-360 断言两次 pendingConfirm 的 params 完全相同。
- **位置**：`clients/app/lib/features/unified/screens/pending_receipt_screen.dart:125-126`

### 服务端把 pending/confirm 的库存写入 request_key 硬编码为 'pending-stock-%s' % record.id（lab_pending_receipt.py:276），与客户端传的 request_key 是两层不同的幂等
- **来自**：入库链路
- **为什么**：客户端 request_key 管的是「pending.confirm 这个请求本身」，服务端派生的 'pending-stock-N' 管的是「record N 只能产生一次库存写入」。record.state=='done' 时直接返回 replayed（:269-270）
- **改错的后果**：客户端 UI 无法感知这一层，所以「该袋已入库」的 notice（pending_receipt_screen.dart:503-507）必须保留 —— 它是操作员唯一能看到的重复扫描反馈。绝不能为了「简化」把重复扫描静默掉。
- **位置**：`server/ubuntu22.04/odoo_addons/lab_workflow/models/lab_pending_receipt.py:260-292`

### 新建物料的「一次建档、后续复用」语义：_create 成功后把 _newMaterial 转成 _item（:421-432）
- **来自**：入库链路
- **为什么**：服务端 pending/create 的 material 分支每次调用都新建一个 product.template（lab_pending_receipt.py:208-216）。如果客户端不在第一次成功后把 _newMaterial 换成 _item + _templateId，第二次点「生成袋码」会再建一个档案
- **改错的后果**：大改时如果把「新建器件」做成一个独立的持久化步骤（比如先建档再制袋），必须保证同一个 name/mpn 不会重复建档。测试 pending_receipt_test.dart:304-420「manual preparation retries safely then reuses its archive for more bags」守这条。
- **位置**：`clients/app/lib/features/unified/screens/pending_receipt_screen.dart:421-432`

### setMaterials 是通过 build 里的 addPostFrameCallback 副作用推入的（receipt_screen.dart:271-280）
- **来自**：入库链路
- **为什么**：catalogDetailProvider(itemKey) 的结果在 build 里被 watch，然后 postFrame 回调调 notifier.setMaterials(materials)。用 _sameMaterials 逐项比 templateId+sn 防止重复推
- **改错的后果**：这是「在 build 期间改 provider 状态」的经典反模式。大改时如果改成 initState 里 listen 或 useEffect，顺序会变：setMaterials 会晚于首次 canSubmit 计算，可能出现「档案已知但按钮仍灰一帧」或无限循环。改动时必须保住 _sameMaterials 的去重。
- **位置**：`clients/app/lib/features/unified/screens/receipt_screen.dart:271`

### 两个界面的「未决」表达方式完全不同：pending 用纯 Text + 按钮文案切换，receipt 用 missingHint + 保留 request_key
- **来自**：入库链路
- **为什么**：pending_receipt_screen.dart:731-738 渲染「上次提交结果待确认。请重试以取回结果；使用相同请求不会重复生成或入库。」+ 按钮文案 attempt == null ? '生成袋码并加入待打印' : '重试生成袋码'（:875）；receipt 走的是 canSubmit/missingHint（inventory_providers.dart:160-176）+ 失败保留 requestKey（:560）
- **改错的后果**：大改统一提示条时要注意：pending 的未决态不是 StatusBanner（没有 tone、没有图标、没有 action），receipt 的未决态根本没有独立渲染（只靠 error 文案 + requestKey 静默保留）。receipt 缺一个显式的「上次提交结果待确认，重试不会重复入库」提示 —— 这是大改时值得补上的分支。
- **位置**：`clients/app/lib/features/unified/screens/pending_receipt_screen.dart:731`

### /catalog 必须只在 shell 的 branch 2 里定义一次；unified_routes.dart:157-160 的注释记录了曾在根层重复定义导致根层副本赢得匹配、器件库渲染在 shell 之外且切换分区丢失栈
- **来自**：壳层、导航与入口
- **为什么**：go_router 同路径双定义时根层优先，branch 的独立栈就废了
- **改错的后果**：大改若为了「离线页」或「登录后首页」再声明一次 /catalog，会静默破坏四分区栈语义，而症状是「切换分区后返回不到原来的器件库」——很难在评审里看出来
- **位置**：`clients/app/lib/features/warehouse/warehouse_routes.dart:88-102`

### goBranch 的 initialLocation 语义：shell 用 initialLocation: section == _section（warehouse_shell.dart:41-49），即「再点当前分区回到该分区根，点别的分区恢复它自己的栈」
- **来自**：壳层、导航与入口
- **为什么**：操作员的预期是第二次点「仓位」回到仓位列表，而不是停在某个仓位的内容页
- **改错的后果**：重做导航若换成 context.go(path) 或 goBranch 不带 initialLocation，就会丢掉「重复点击回根」与「各分区独立栈」两个行为；widget_test.dart:272-318 的「切换页面不掉登录」与 320-354 的「器件库一键可达」会先炸
- **位置**：`clients/app/lib/features/warehouse/warehouse_shell.dart:41-49`

### 登录页对同一条 errorMessage 同时渲染 error 色 _Banner（login_screen.dart:451-458）和 8 秒 error 底色 SnackBar（365-377）
- **来自**：壳层、导航与入口
- **为什么**：横幅与 SnackBar 各自演进，缺少去重
- **改错的后果**：重做提示体系时若照搬，会让每一次登录失败都出现两条同样的红字；建议统一成一个提示条组件并只保留一种呈现（提示条已有 6 种写法，这是其中一种）
- **位置**：`clients/app/lib/screens/login_screen.dart:365-377`

### picks/confirm 与 picks/cancel 的 request_key 幂等语义：同一 (orderId,lineId) 复用同一个 key，只有成功才清空
- **来自**：拣货 / 标签 / 历史 / 扫码
- **为什么**：_confirmKeyFor(244-256) 和 _cancelKeyFor(258-265) 把 key 连同 orderId/lineId 一起缓存在 State 里；成功路径才置 null（299-301、355-356）；匹配行变化时也清（229-233）。_isUnknownOutcome(88-90) 判定 NETWORK_ERROR/TRANSPORT_ERROR 时**不自动重试**，只显示「请使用同一请求键重试」。服务器按 key 去重并回 replayed:true，UI 用它换文案（309）。测试 picking_screen_test.dart:250-303 断言两次 confirm 的 request_key 都是 'KEY-1' 且 issuedKeys 只 +1。
- **改错的后果**：换 UI 时最容易丢的就是这个。若重做把 key 改成「每次点击新建」或加了自动重试，操作员在超时后会**扣两次库存**。若把 key 存进 provider 而非 State，切页面/切筛选会丢 key，重试就会变成新请求。必须保住：key 的生命周期绑在「同一单+同一行」上，成功前绝不清。
- **位置**：`clients/app/lib/features/unified/screens/picking_screen.dart:88-90, 229-233, 244-265, 299-301, 309, 355-356`

### history 的 _loaded 一次性守卫 + _focusOn 的 postFrameCallback
- **来自**：拣货 / 标签 / 历史 / 扫码
- **为什么**：history_screen.dart:49-56 的 _load() 有 `if (!mounted || _loaded) return;` 守卫，initState(46) 用 addPostFrameCallback 调它；_focusOn(65-70) 也用 addPostFrameCallback 调 setFilters。setFilters 会清空 operations 并置 loading=true（inventory_providers.dart:1313-1323）。
- **改错的后果**：重做若在 initState 里直接调 setFilters（不经 postFrame）会在 build 期间改 provider 状态；若去掉 _loaded 守卫，provider 重建时会重复拉第一页。这两处都是「看起来多余但不能删」的代码。
- **位置**：`clients/app/lib/features/unified/screens/history_screen.dart:41-71`

### CameraScanScreen 用 Navigator.pop(String?) 传值，null 表示「取消，调用方保留原输入」
- **来自**：拣货 / 标签 / 历史 / 扫码
- **为什么**：camera_scan_screen.dart:12-13 注释：「Cancelling (back, or the '手动输入' button) returns null, which means the caller keeps its current input and writes nothing.」实现：_onDetect(51) pop(value)、手动输入(192) pop()、scan_input.dart:88 `if (!mounted || code == null) return;`。_handled(36) 防重复 pop。
- **改错的后果**：重做若把返回值改成空串、或让取消也 pop 一个值，调用方会把空码当有效输入提交（picking 的 _handleScan 对空串直接 return，209，但其它流可能不会）。null 语义必须保住。
- **位置**：`clients/app/lib/features/unified/screens/camera_scan_screen.dart:12-13, 36, 45-54, 192; clients/app/lib/features/unified/widgets/scan_input.dart:84-90`

### 拣货确认成功后既就地更新列表又重新拉列表，且用 replayed 区分文案
- **来自**：拣货 / 标签 / 历史 / 扫码
- **为什么**：_confirmMatchedLine(296-312)：updated 非空时 _detail=updated 且 _replaceOrder(updated)（386-392 按 id 找索引替换），然后 await _loadOrders() 拿服务器最新行数/状态；文案按 result.replayed 分叉（309）。PickConfirmResult.replayed 的定义见 pick_orders.dart:296-298。
- **改错的后果**：replayed 是「服务器认出了同一个 request_key 并回放原结果」的唯一可见信号，重做时不能把它简化成统一文案——操作员需要知道这次是回放而不是新扣减。_replaceOrder 只在 index>=0 时生效（388），所以如果列表里没有这一单（被筛掉了）就静默不更新。
- **位置**：`clients/app/lib/features/unified/screens/picking_screen.dart:296-312, 386-392; clients/app/lib/features/unified/models/pick_orders.dart:286-312`

### requestKey 的「失败保留、成功轮换」语义：ReceiptController.submit 失败时保留 state.requestKey（inventory_providers.dart:559-566），成功才 _newRequestKey()（:555）；IssueController 同理（:989 / :993-999）；ReturnController 同理（:1211 / :1217-1223）；LocationMoveController 把 key 冻进 LocationMoveAttempt，同目标重试复用、换目标才发新 key，成功才清空（:1614-1649）；picking_screen 按 (orderId, lineId) 记忆 _confirmKey、按 orderId 记忆 _cancelKey（picking_screen.dart:244-265）。
- **来自**：数据层
- **为什么**：服务端按 request_key + payload 指纹去重。丢了「失败时保留 key」这一条，超时后按重试就会二次扣库存/二次入库/二次移动库位——这是最贵的业务事故。
- **改错的后果**：大改 UI 时，任何「重试」按钮都必须走同一个 controller 方法、同一个 state.requestKey，绝不能在 widget 层自己 new 一个 key。现有测试：test/features/unified/receipt_flow_test.dart、issue_return_flow_test.dart、picking_screen_test.dart。
- **位置**：`clients/app/lib/features/unified/providers/inventory_providers.dart`

### 「结果未知」的判定集合在两处不一致：picking_screen.dart:88-90 只认 NETWORK_ERROR / TRANSPORT_ERROR；location_overview_screen.dart:572-579 额外认 TIMEOUT_AMBIGUOUS / AMBIGUOUS。
- **来自**：数据层
- **为什么**：结果未知 = 服务端可能已经写了库。此时唯一正确的 UI 是「用同一 request_key 重试，绝不自动重试」，而不是显示普通错误或允许新提交。
- **改错的后果**：大改时应把判定收敛成一个共享函数（可放 lab_errors.dart），并保证每个写操作界面都有「结果未知」这条独立分支。目前 location_create 没有 request_key（lab_api_client.dart:358-372），它的「结果未知」只能靠操作员去核对树——这个不对称必须保留或补齐，不能在重做时误以为已统一。
- **位置**：`clients/app/lib/features/unified/screens/picking_screen.dart`

### companyScopeProvider 在生产代码中没有任何写入点（unified_providers.dart:35 只有定义；写入只在 test/features/unified/pending_receipt_test.dart:158 和 provider_scope_test.dart:112）。company 恒为 ''。
- **来自**：数据层
- **为什么**：LabSessionScope.key 把 company 算进哈希（session_scope.dart:80-86），注释说 auth 层或 inventory bootstrap 可以发布它——但今天没人发布。
- **改错的后果**：大改若「顺手补上」company 发布，会一次性作废所有表单/列表/游标/幂等键，并让缓存目录全部改名（旧的离线快照等于丢失）。这是一个必须显式决策的开关，不能当成 bug 修掉。
- **位置**：`clients/app/lib/features/unified/providers/unified_providers.dart`

### CatalogFetchController 的 still_running 是本地态、不是终态、不发给服务端（unified_item.dart:479-486, 497-510）；轮询预算用完（60 次）、网络中断、cancel、迟到的 create 响应都保留任务号（catalog_fetch_controller.dart:186-215, 294-328, 336-357, 363-374）。resume 是纯人工动作（:221-227）。
- **来自**：数据层
- **为什么**：服务端 cron 可能还会把这个任务做完。把「客户端停止等待」显示成 failed 会让操作员以为抓取失败而重复发起。
- **改错的后果**：大改重做抓取面板时必须保留 still_running 这条独立分支（可查询、可 resume、绝不显示为失败、绝不自动重发）。测试：test/features/unified/catalog_fetch_test.dart。
- **位置**：`clients/app/lib/features/unified/providers/catalog_fetch_controller.dart`

### ReceiptController 的自动建档重试：_looksLikeMissingMaterial（inventory_providers.dart:574-596）命中后先 createMaterial，再用同一个 requestKey 重发 receipt（:522-533）。
- **来自**：数据层
- **为什么**：首次入库不能因为「物料不存在」而失败；同时重试必须复用 key 才能保住服务端幂等。
- **改错的后果**：大改若把这个逻辑搬到 UI 层或改成换新 key 重试，会破坏幂等。SN 必须由服务端生成，客户端不能造。
- **位置**：`clients/app/lib/features/unified/providers/inventory_providers.dart`

### request_key 的幂等语义：IssueController/ReturnController 在失败时保留同一个 requestKey，只在成功后换新（inventory_providers.dart:993-999、1217-1223；成功分支 :989、:1211）。但 UI 上「重新开始」（issue_screen.dart:204-212 → reset()）和「继续归还」（return_screen.dart:347-354 → reset()）都会立刻换新 key。
- **来自**：领料与归还
- **为什么**：request_key 是超时/断网后「重试不会重复扣库存」的唯一保障（lab_api_client.dart:29-35）。一旦操作员在结果未知时点了重置，下一次提交就是新 key，服务器无法去重。
- **改错的后果**：大改必须保住：失败后 key 不变、成功才轮换。**并且应该补上「结果未知」分支**——现在这两个页面完全没有（对比 location_overview_screen.dart:791 的「上次移动结果未知…原样重试」和 picking_screen.dart:320 的「确认结果未知」）。新 UI 至少要在 errorCode 属于 NETWORK_ERROR/TRANSPORT_ERROR 时把「重新开始/继续」换成「原样重试」，或明确提示先核对。
- **位置**：`clients/app/lib/features/unified/providers/inventory_providers.dart:993-1008`

### issueControllerProvider / returnControllerProvider 都不是 autoDispose，且两个页面的 dispose 只释放 TextEditingController（issue_screen.dart:72-78、return_screen.dart:48-52），不 reset 也不 invalidate。
- **来自**：领料与归还
- **为什么**：离开领料页再回来，表单（已选袋、领用人、项目、备注、succeeded 结果卡）原样还在；_note 文本框被重建但 state.note 还在，于是会静默提交一条看不见的旧备注。
- **改错的后果**：大改若改成「每次进入都是干净表单」需要显式 reset，同时必须考虑：reset 会换 requestKey，所以只有在没有未决提交时才安全。这两条约束（provider 非 autoDispose + reset 换 key）必须一起设计，否则会引入重复提交。
- **位置**：`clients/app/lib/features/unified/screens/issue_screen.dart:72-78`

### ReturnScreen 的 initialIssueId 是死参数（return_screen.dart:24/26 全文件仅声明处出现），unified_routes.dart:218-221 解析了 issue_id 但没人用；同时 issue_screen.dart:756 的「归还」按钮、unified_item_detail_screen.dart:294 都只 push 裸 /return。全仓没有任何地方构造 /return?issue_id=…。
- **来自**：领料与归还
- **为什么**：「归还关联原领料」在数据层已经成立（issue_line_id），但「从某张领料单直接跳到归还」这条 UI 链路从未接上。
- **改错的后果**：大改如果要做「领料成功 → 一键归还这一单」，需要：① 在 loadIssues 之后按 initialIssueId 定位并 selectIssue；② 注意 loadIssues 是异步的，定位必须等数据回来；③ 注意 selectIssue 的自动选行不会写 _quantity 文本框（inventory_providers.dart:1155-1165），需要一并补。这是新增能力，不是保不变量，但会牵动 request_key 与选中态的生命周期。
- **位置**：`clients/app/lib/features/unified/screens/return_screen.dart:24-26`

### ErrorView 的 _hintFor 只有 4 组 code 映射，19 个调用点只有 3 个传 code——16 个调用点拿不到任何可操作指引
- **来自**：设计系统
- **为什么**：_hintFor（status_views.dart:69-85）覆盖 NETWORK_ERROR/TRANSPORT_ERROR、SESSION_INVALID/NOT_AUTHENTICATED、ACCESS_DENIED/PERMISSION_DENIED、CONFLICT，default 返回 null。传 code 的只有 history_screen.dart:198、unified_catalog_screen.dart:266、location_contents_screen.dart:127（都读 state.errorCode）。其余 16 个要么用 Riverpod `.when(error: (error, _) => ...)` 只能拿到 Object（issue_screen:279/319、labels_screen:321、offline_views:191/284、receipt_screen:418、unified_item_detail_screen:116、location_overview:85、stock_overview:44），要么用本地字符串（picking_screen:474/522、return_screen:149、item_picker:269、media_view:342、unified_item_detail_screen:79）。而且 _hintFor 未覆盖服务端实际会抛的 UNKNOWN_ERROR（lab_api_exception.dart:33/:45）、BAD_REQUEST、FORBIDDEN_HOST（odoo_client.dart:404/448）、TOO_MANY_REDIRECTS（:468）、EMPTY_ASSET（:459）、BAD_RESPONSE、RPC_ERROR（:648/:700）。
- **改错的后果**：大改必须保住 ErrorView 的核心不变量：**失败绝不退化成空列表**（status_views.dart:4-7 的文件头注释）——请求失败时显示「没有资料」会误导操作员对库存的判断，这是业务红线不是 UI 偏好。要补的是：让每个 error 分支都能拿到 code（把 Riverpod error 的 Object 转成 LabApiException 读 code），并扩 _hintFor 覆盖 UNKNOWN_ERROR / 超时 / 结果未知（request_key 幂等重试）这几类。
- **位置**：`clients/app/lib/features/unified/widgets/status_views.dart:69-85`

### GlassSegmentedControl 是全 app 唯一的分区导航载体（warehouse_section_switcher.dart:37 → WarehouseShell._select → navigationShell.goBranch），且两个调用点都有「scale(16)>22 换成 Dropdown」的双轨分支
- **来自**：设计系统
- **为什么**：warehouse_shell.dart:43-51 的 _select 调 navigationShell.goBranch(section.branchIndex, initialLocation: section==_section)，其中 initialLocation 让「重复点当前分区回到列表而不是停在深处」。仓库自带的失败测试 warehouse_reachability_test.dart:44-91 记录：4 个分段合计 392px，在 320/360/390/412px 手机上第 4 个（作业）都被推出屏幕且无滚动提示；:93-119 记录分段高 36px（glass_controls.dart:281 的 tokens.minTapTarget-8）低于声明的 44px，且整个 nav bar 共享一个手势盒，导致「点标签上方 18px 切到相邻分区」。
- **改错的后果**：大改必须保住 _select 的 initialLocation 语义（用户预期「再点一次仓位回到列表」）。两个已知缺陷要一起解决：分段宽度（392px vs 320-412px 视口）与分段高度（36px vs 44px minTapTarget）——只改一个会让另一个测试继续失败。GlassSegmentedControl 的 Center 必须带 widthFactor:1/heightFactor:1（glass_controls.dart:361-367 注释记录这是修过的 bug，裸 Center 在有界高度槽里会撑满成巨 pill），简化这段会让底部分区栏直接崩。
- **位置**：`clients/app/lib/ui/glass/glass_controls.dart:241-299`

## 二、安全边界（47 条）—— 改错会越权或泄露凭据

### offlineCatalogModeProvider 是全局 StateProvider<bool>，在 UnifiedCatalogScreen.initState 的 postFrameCallback 里置 true、dispose 里置 false（unified_catalog_screen.dart:74-77、86）；effectiveAssetCacheProvider（offline_providers.dart:58-63）watch 它，决定全 app 每个媒体组件用哪个缓存 store
- **来自**：器件库
- **为什么**：器件库是 StatefulShellRoute.indexedStack 的 branch[2]，IndexedStack 会让分支保持存活——用户从离线库切到别的分段时 dispose 不会触发，离线标记可能泄漏到整个 app，导致后续所有图片/手册都用 cacheOnly 且不发凭据
- **改错的后果**：大改必须保住「离开离线浏览器一定清零」这条；建议改成显式的路由感知清理，而不是依赖 dispose
- **位置**：`clients/app/lib/features/unified/screens/unified_catalog_screen.dart:64-88`

### onPageLoaded 钩子把每一页的公开字段 fire-and-forget 写进 PublicCatalogStore（catalog_providers.dart:512 → cache_writer_providers.dart:46-51 → offline_providers.dart:207-232）
- **来自**：器件库
- **为什么**：这是离线库唯一的数据来源。停掉这个副作用，离线库会在用户不知情的情况下慢慢变空
- **改错的后果**：大改若替换列表数据流，必须继续在「每页到达时」调用同一个 writer seam，且保持不 await（否则 UI 会被磁盘 I/O 阻塞、widget 测试会挂在 fakeAsync）
- **位置**：`clients/app/lib/features/unified/providers/catalog_providers.dart:352-357、330-333`

### ItemCard 的 offline 标志 + offlineItemFrom 强制 lab_quantity=0 / has_stock=false（item_card.dart:38、114-121、161；offline_providers.dart:90-99）
- **来自**：器件库
- **为什么**：缓存里不可能有库存；若忘记传 offline:true，卡片会把 0 渲染成「内部无库存」，这是撒谎
- **改错的后果**：大改必须保住 offline 分支：离线卡不显示任何库存数字、不提供任何库存动作；OfflineBanner 必须在每个离线视图顶部
- **位置**：`clients/app/lib/features/unified/widgets/item_card.dart:114-190`

### 网格用固定 mainAxisExtent（在线 wide 292 / 窄 268，离线 236）+ 卡片内部 SingleChildScrollView + 按钮用 Wrap（unified_catalog_screen.dart:405-429；offline_views.dart:231-255；item_card.dart:64-66、161-190）
- **来自**：器件库
- **为什么**：注释说明这是为了让 320px 手机 + 六位数数量 + 长中文名不产生 RenderFlex overflow，并由 ui_layout_test.dart 钉住
- **改错的后果**：大改换卡片布局必须同步更新 ui_layout_test.dart；按钮当前 minimumSize 28px 低于声明的 44px，抬到 44px 会挤压固定高度，需要一并重算 mainAxisExtent
- **位置**：`clients/app/lib/features/unified/widgets/item_card.dart:14-17`

### ErrorView 的 code 参数：器件库屏是少数传 code 的调用点（unified_catalog_screen.dart:264-268 传 state.errorCode），离线两处不传（offline_views.dart:191、284）
- **来自**：器件库
- **为什么**：现有 UI 审查已记录「ErrorView 19 个调用点只有 3 个传 code」。传 code 才能拿到网络/会话/权限/冲突的中文引导
- **改错的后果**：大改时器件库屏必须继续传 errorCode；且 errorCode 必须从 LabApiException.code 原样透传（catalog_providers.dart:345、388），不能丢
- **位置**：`clients/app/lib/features/unified/widgets/status_views.dart:69-85`

### 离线筛选是本地 where 过滤（offline_providers.dart:105-131），且搜索框的「清空」按钮会 _apply(const CatalogQuery()) 清掉 brands/packages/categoryId（offline_views.dart:123-129）
- **来自**：器件库
- **为什么**：在线版有独立的「清空筛选」按钮（filter_panel.dart:274-283），离线版只有一个清空搜索的 X，语义比在线版更激进
- **改错的后果**：大改若统一离线/在线筛选 UI，要决定「清空搜索」是只清 text 还是清全部条件；两个语义不能混用
- **位置**：`clients/app/lib/features/unified/screens/offline_views.dart:110-133`

### 离线 facets 只算 brands/packages 的本地计数，parameters 恒为空（offline_providers.dart:134-164）；facetsAsync 的 loading/error 在 UI 上被 maybeWhen 的 orElse 吞掉（offline_views.dart:134-187）
- **来自**：器件库
- **为什么**：离线没有参数族筛选是数据限制，不是 bug；但把失败静默吞掉会让「为什么没有筛选条」无法解释
- **改错的后果**：大改若给离线加参数筛选，必须先扩展 PublicCatalogStore 的索引；不能假设在线的 facets 端点可用
- **位置**：`clients/app/lib/features/unified/screens/offline_views.dart:134-187`

### 离线详情与在线详情走两个不同的 provider：offlineCatalogDetailProvider 只读 PublicCatalogStore（offline_providers.dart:171-192），catalogDetailProvider 在线请求失败时仅在 isOfflineFailure 时回退缓存（catalog_providers.dart:595-605；lab_errors.dart:18-26）
- **来自**：器件库
- **为什么**：「权限或会话失败绝不能用缓存内容替代」是明确规则；在线详情会把 detailJson 同时写进 session 缓存与公开 store
- **改错的后果**：大改合并两个详情屏时，必须保住「只有网络类失败才回退缓存」这条，不能把权限失败也回退
- **位置**：`clients/app/lib/features/unified/providers/offline_providers.dart:171-192`

### 未登录时 shell 只渲染 branch、不渲染任何切换器
- **来自**：warehouse
- **为什么**：warehouse_shell.dart:57 watch authProvider.isAuthenticated；:62-67 if (!signedIn) return Scaffold(body: navigationShell)；注释说明离线只读浏览器 /catalog?offline=1 也在这个 shell 里但没有会话，给它「仓位」「作业」会通向路由层拒绝的页面
- **改错的后果**：大改若给 shell 加固定的底栏，会让未登录的离线访客看到点不动的「仓位」「作业」。这个守卫和 app_router.dart:72-75 的 OfflineAccess.allows 是配套的，两边要一起改。
- **位置**：`clients/app/lib/features/warehouse/warehouse_shell.dart:52-67`

### 「非离线错误绝不回落缓存」这条判定在 catalogDetailProvider 里，UI 层看不到
- **来自**：器件详情与媒体
- **为什么**：catalog_providers.dart:595-605：catch 后先 `if (!isOfflineFailure(error)) rethrow;`，只有 NETWORK_ERROR / TRANSPORT_ERROR（lab_errors.dart:23-26）才读 readDetail。权限不足 / 会话失效必须保持可见错误，因为「按操作员可能已经看不到的数据行动比报错更糟」。
- **改错的后果**：大改时最容易丢的一条：如果为了「离线体验更好」把 catch 改成无条件回落缓存，权限被吊销的操作员会看到旧库存并据此操作。必须保住：fromCache 只在 isOfflineFailure 为真时出现；CachedDetailResult.offlineError 字段目前 UI 完全没用（_OfflineBanner 只用 savedAt，unified_item_detail_screen.dart:723-729），大改时可以选择把它显示出来，但不能让 fromCache=true 出现在权限错误上。
- **位置**：`clients/app/lib/features/unified/providers/catalog_providers.dart:595-605`

### _pinAssets 的「只 pin 一次 + 只在非缓存结果时 pin」
- **来自**：器件详情与媒体
- **为什么**：unified_item_detail_screen.dart:52-68：_assetsPinned 是每屏实例的 bool，`if (!result.fromCache) _pinAssets(...)`（:121）。pin 走 catalogCacheWriterProvider.pinItemAssets（cache_writer_providers.dart:62-65）→ AssetCacheStore.pin（asset_cache.dart:360-383），写 SharedPreferences 并对未缓存资产后台 fire-and-forget 下载。
- **改错的后果**：必须保住三条：(1) fire-and-forget，绝不在 build/UI 路径上 await（cache_writer_providers.dart:11-17 解释了为什么——widget 测试在 fakeAsync 里跑，真实文件 IO 永不完成）；(2) 从缓存结果（fromCache=true）不 pin，否则离线打开一次就会把过期 URL 钉进 pin 列表；(3) 走 catalogCacheWriterProvider 这个 seam 而不是直接 ref.read(assetCacheProvider).pin()，否则 widget 测试会因为真实 IO 挂住。
- **位置**：`clients/app/lib/features/unified/screens/unified_item_detail_screen.dart:52-68`

### saveDetail 双写：会话级业务快照 + 白名单公开元数据
- **来自**：器件详情与媒体
- **为什么**：catalog_providers.dart:590 在每次在线 detail 成功后调 catalogCacheWriterProvider.saveDetail(itemKey, data)；StoreCatalogCacheWriter.saveDetail（cache_writer_providers.dart:52-59）同时写 AssetCacheStore.saveDetail（<scope>/details/<hash>.json，asset_cache.dart:526-546）和 PublicCatalogStore.saveDetail（白名单剥离业务字段，public_catalog_cache.dart:117+ forbiddenFields）。离线详情页能列出参数和手册，完全靠这两条写——只缓存文件字节的话 UI 根本够不到手册（asset_cache.dart:82-86 注释）。
- **改错的后果**：必须保住：saveDetail 的第二个参数是原始 detailJson payload（lab_api_client.dart:217-233 明确「原样返回，调用方拿去持久化」），不能在 provider 里先 CatalogDetail.fromJson 再 toJson——那会丢掉 raw 里所有未映射字段，下一次离线打开就看不到它们。另外 PublicCatalogStore.saveDetail 返回 Future<bool>，吞错回调必须 yield false（cache_writer_providers.dart:55-58 注释点明了这个类型陷阱）。
- **位置**：`clients/app/lib/features/unified/providers/cache_writer_providers.dart:52-59`

### effectiveAssetCacheProvider 是媒体组件唯一的缓存入口，绝不能写死 assetCacheProvider
- **来自**：器件详情与媒体
- **为什么**：CachedMediaImage（media_view.dart:172-174）与 ManualViewerDialog（media_view.dart:303-305）都读 effectiveAssetCacheProvider（offline_providers.dart:58-63），它按 offlineCatalogModeProvider 在 assetCacheProvider（在线，scopeKey=session key，带 authenticatedFetcher）与 offlineAssetCacheProvider（scopeKey=''、persistBusinessData=false、cacheOnly=true、authenticatedFetcher=null、baseUriResolver=()=>null）之间二选一。
- **改错的后果**：这是全组最危险的 seam。如果大改时把媒体 widget 改成直接读 assetCacheProvider（或在详情页自己 new 一个 AssetCacheStore），公开离线浏览页就会带着登录会话的 cookie 去请求同源资源，并且会往会话 scope 目录里写文件——直接违反「离线浏览器不是已登录会话，绝不能看起来像」（offline_views.dart:17-18）。反过来，如果 offlineCatalogModeProvider 没有在离开时被清零（unified_catalog_screen.dart:84-88 的 dispose 干这件事），后续所有媒体读取都会静默走 cacheOnly，图片全部变 loadFailed 占位。
- **位置**：`clients/app/lib/features/unified/widgets/media_view.dart:172-174`

### 同源 vs CDN 的分流：cookie 边界 + 目录隔离 + 持久化条件
- **来自**：器件详情与媒体
- **为什么**：AssetCacheStore._download（asset_cache.dart:574-619）：isSameOrigin(base, uri) 且 _authenticatedFetcher != null → 带 session 取（存 scope 目录）；否则匿名 Dio 无 cookie（存共享 public 目录）。持久化条件是 `persist = !sameOrigin || canPersistScoped`——同源文件可能含账号数据，没有会话 scope 就不落盘（:615-619）。OdooClient.fetchAssetBytes 还会对跨源抛 FORBIDDEN_HOST（odoo_client.dart:402-407）。
- **改错的后果**：大改时如果为了「统一」把两个分支合并成一次带 cookie 的请求，会把 Odoo session_id 泄露给外部 CDN（asset_cache.dart:96-98 与 :696-698 都明确禁止）。必须保住：isSameOrigin 判定（host+port+scheme 全等，:185-191）、assetDirectoryFor 的双目录（:194-201）、以及 persist 的三元条件。
- **位置**：`clients/app/lib/features/unified/services/asset_cache.dart:574-619`

### 详情页是 shell 之外的全屏路由，返回落点由 LabPageFrame + LabBackButton 兜底
- **来自**：器件详情与媒体
- **为什么**：unified_routes.dart:161-174 用 parentNavigatorKey: rootNavigatorKey 把它挂在 shell 之外；LabPageFrame（lab_ui.dart:81-101）用 PopScope 处理 Android 系统返回，didPop=false 时调 LabBackButton.goBack(context, fallbackLocation)；fallbackLocation 按是否离线在 /catalog?offline=1 与 /catalog 之间切换（unified_routes.dart:166-168）。
- **改错的后果**：大改如果把详情页挪进 warehouseBranches 的某个 branch（为了「返回时保留 section 栈」），会破坏 deep link 与扫描器 intent 的直达能力（warehouse_routes.dart:16-18 明确说明操作页留在顶层）。必须保住：parentNavigatorKey: rootNavigatorKey、LabPageFrame 包裹、以及 offline 时 fallback 指向 /catalog?offline=1 而不是 /catalog（否则返回会跳进需要登录的在线器件库）。
- **位置**：`clients/app/lib/features/unified/unified_routes.dart:161-174`

### offlineCatalogModeProvider 的置位/清零时机在列表页，不在详情页
- **来自**：器件详情与媒体
- **为什么**：unified_catalog_screen.dart:69-80 在 initState 的 postFrameCallback 里把 offlineCatalogModeProvider 置 true（注释：让每个媒体 widget 读公开缓存、绝不用凭证）；:84-88 的 dispose 把它清回 false。详情页自己不碰这个 provider（unified_item_detail_screen.dart 里没有它的引用），完全依赖列表页已经置位。
- **改错的后果**：这是隐式耦合：如果大改后有人从别处（比如登录页的「查看本机缓存资料」按钮、或一个 deep link /catalog/item?offline=1）直接进离线详情页而没经过离线列表页，offlineCatalogModeProvider 仍是 false，effectiveAssetCacheProvider 会返回在线 assetCacheProvider——media widget 就会带着凭证去请求，且所有媒体读取都走在线路径。必须保住或显式修复：要么详情页自己 watch/置位这个 provider，要么保证所有离线入口都经过列表页。
- **位置**：`clients/app/lib/features/unified/screens/unified_catalog_screen.dart:69-88`

### 详情页的错误分支全部不传 code，_hintFor 的中文提示在此页失效
- **来自**：器件详情与媒体
- **为什么**：ErrorView._hintFor（status_views.dart:69-85）为 NETWORK_ERROR / TRANSPORT_ERROR / SESSION_INVALID / NOT_AUTHENTICATED / ACCESS_DENIED / PERMISSION_DENIED / CONFLICT 七类 code 提供可操作的中文提示；但详情页 :79（itemKey 空）、:116（detail error）、离线页 :191/:284、手册 dialog :342 都不传 code，且 :117 用 '$error' 走的是 LabApiException.toString()（lab_api_exception.dart:69，形如 LabApiException(ACCESS_DENIED): ...）。
- **改错的后果**：这正是「ErrorView 19 个调用点只有 3 个传 code」的具体体现。大改时必须保住：错误消息本身（服务器的中文 message 原样显示，lab_errors.dart:8-11），并应该修复：把 '$error' 换成 describeLabError(error) 并把 error.code 传给 ErrorView，否则操作员在权限不足/会话失效时看不到「请联系库存管理员」/「请重新登录」这类可行动提示。
- **位置**：`clients/app/lib/features/unified/screens/unified_item_detail_screen.dart:116-119`

### ErrorView 的 code 参数在本组两个界面都没传
- **来自**：入库链路
- **为什么**：ErrorView._hintFor(code)（status_views.dart:73-86）靠 code 给出「请检查网络」「登录状态已失效」「联系库存管理员」等中文指引。receipt_screen.dart:418 和 pending_receipt_screen.dart:1134 都没传，ReceiptFormState.errorCode（inventory_providers.dart:140）存了但 UI 从不读
- **改错的后果**：这是「权限不足 / 会话失效 / 离线」三个分支在当前 UI 上表达不足的根因 —— 大改时应该把 errorCode 接上，否则「当前账号没有该操作的权限」这类指引永远显示不出来。
- **位置**：`clients/app/lib/features/unified/screens/receipt_screen.dart:418`

### redirect 的离线放行依赖两个精确条件同时成立：路径在 {/catalog, /catalog/item} 白名单内，且 query 里 offline ∈ {'1','true'}（offline_access.dart:38, 46-53；app_router.dart:72-75）
- **来自**：壳层、导航与入口
- **为什么**：离线只读是未登录也能进入的唯一路径，白名单故意做成精确字符串集合，防止把写操作暴露给无会话访问者
- **改错的后果**：大改若重命名离线路由、去掉 offline 标记、或把白名单放宽（哪怕多一个 /pick），要么未登录用户被弹回登录页（功能消失），要么无会话可以触达写路径（安全回归）。offline_access_test.dart 钉住了这两个方向
- **位置**：`clients/app/lib/routes/offline_access.dart:38-53`

### offlineCatalogModeProvider 是全局开关，UnifiedCatalogScreen 在 initState 的 post-frame 里置 true、把 StateController 存进 _offlineMode，再在 dispose 里置回 false（unified_catalog_screen.dart:62-88）；effectiveAssetCacheProvider 依它切换整个 app 的媒体缓存（offline_providers.dart:58-63）
- **来自**：壳层、导航与入口
- **为什么**：dispose 里不能用 ref，所以必须缓存 controller 引用；一旦标记没清零，之后所有图片/手册都会走公共缓存且不发凭据
- **改错的后果**：已登录用户带 offline=1 进入时，壳层仍显示切换器（warehouse_shell.dart:57 只看 isAuthenticated）；由于 indexedStack 会让 branch 保持挂载，切到「仓位」后 catalog 分支不 dispose，标记仍为 true → 其它分区的媒体会读公共缓存、永不发凭据。大改必须把「离开离线视图即清零」做成不依赖单个 widget dispose 的机制（例如路由级 provider 或 shell 级监听）
- **位置**：`clients/app/lib/features/unified/screens/unified_catalog_screen.dart:62-88`

### LabBackButton.goBack 的三级回退（router.pop → Navigator.pop → router.go(fallbackLocation)，lab_ui.dart:28-37）与 LabPageFrame 的 PopScope（93-99）
- **来自**：壳层、导航与入口
- **为什么**：8 个操作页可能由深链/扫描枪 intent 直接打开，此时没有任何历史可 pop，fallbackLocation 是唯一出路；离线详情还必须回 '/catalog?offline=1' 而不是 '/catalog'
- **改错的后果**：大改若统一改成「无脑 context.pop()」或给所有页一个固定 fallback，深链打开的业务页会退不出去或把未登录用户弹回登录页；warehouse_navigation_test.dart:27-48 钉住了 5 条（直接打开、正常 push、离线详情、系统返回键、320px 小屏）
- **位置**：`clients/app/lib/widgets/lab_ui.dart:25-101`

### 整个 app 只创建一个 OdooClient，并在 main.dart:34-37 同时 override odooClientProvider 与 assetAuthenticatedFetcherProvider 指向同一个实例
- **来自**：壳层、导航与入口
- **为什么**：登录在它上面认证、callRoute 用它的 cookie jar 发所有业务调用、fetchAssetBytes 也必须用同一个 jar；第二个实例 = 第二个空 jar = 匿名业务调用
- **改错的后果**：UI 重做若在任何 provider 里 new OdooClient（或引入第二个 http client 做「新的加载层」），会出现「登录成功但业务接口 401 / 图片裂开」，且只在真机复现
- **位置**：`clients/app/lib/main.dart:26-41`

### AuthStateNotifier.switchServer 的原子性：cancelInFlightRequests → authenticateAt（临时会话）→ 仅成功才提交 uid/baseUrl/database 并推进 _activeGeneration（auth_provider.dart:480-525）；handleSessionInvalid 用 _activeGeneration 与 gateway.sessionGeneration 双重守卫忽略旧会话的 401（auth_provider.dart:708-710、odoo_client.dart:742-748）
- **来自**：壳层、导航与入口
- **为什么**：切换失败必须完整保留旧会话与旧账号；迟到的旧 401 不能踢掉新会话
- **改错的后果**：UI 侧不得做任何乐观切换（清空旧数据、显示新服务器、禁用旧页面）；任何「切换中先跳走」的写法都会在失败时把操作员留在无会话的页面上。odoo_switch_test.dart:78-155 钉住了拒绝/成功/迟到 401/probe 四条
- **位置**：`clients/app/lib/providers/auth_provider.dart:454-526`

### 10 天规则的唯一写入点是 markSuccessfulLogin，且只在 authenticate() 返回 uid 之后（login_memory_store.dart:406-416、auth_provider.dart:812-830）；离线模式不得刷新它（offline_access.dart:11-13）
- **来自**：壳层、导航与入口
- **为什么**：启动、失败、网络错误、离线浏览都不能续期，否则「10 天」会变成永不过期
- **改错的后果**：大改若在离线页或启动流程里顺手调用 rememberAccount/markSuccessfulLogin（或把它挪到「进入首页」时），会静默把凭据有效期无限延长——这是一个不会报错、只会让安全窗口失效的回归
- **位置**：`clients/app/lib/services/login_memory_store.dart:406-416`

### 登录页密码绑定到 _passwordScope（server|db|user），任一变化立即清空密码；_programmaticEdit 屏蔽代码触发的 listener（login_screen.dart:56, 61, 125-166, 296-323）
- **来自**：壳层、导航与入口
- **为什么**：绝不能把旧账号的密码发到新地址；同时预填密码又不能被自己的清空逻辑抹掉
- **改错的后果**：重做表单（换 controller 体系、换成 Form/TextFormField、加自动填充）时必须整体搬这两条；丢掉 scope 校验会把 A 账号密码发到 B 服务器，丢掉 programmatic 守卫会让预填密码被清空
- **位置**：`clients/app/lib/screens/login_screen.dart:125-166`

### _handleLogin 里 ephemeral 硬编码为 false，并附长注释解释内网地址就是实验室真正的服务器、必须可记住；只有 switchServer/switchToPublic 产生的会话是 ephemeral（login_screen.dart:229-239、auth_provider.dart:512-524）
- **来自**：壳层、导航与入口
- **为什么**：曾因对内网地址强制 ephemeral 导致密码永不写入 key store、每次重启都要重新输密码（现场报「登陆没办法保持」）
- **改错的后果**：大改若「顺手」把 LAN 地址重新标成临时会话，会直接复现这个已修的现场缺陷；反过来若把 switchServer 的结果改成非 ephemeral，内网会话会变成 lastUsedAccount 并被自动登录
- **位置**：`clients/app/lib/screens/login_screen.dart:229-239`

### sessionIdentity = 'baseUrl|database|uid|activeLogin'，未认证为 null（auth_provider.dart:192-195）；sessionScopeSourceProvider 再叠加 company 与 ephemeral，驱动 assetCacheProvider 的 scopeKey / persistBusinessData / memoryOnly（unified_providers.dart:16-47, 160-172）
- **来自**：壳层、导航与入口
- **为什么**：不同服务器/数据库/账号/公司绝不能读到别人的缓存图片、手册与离线详情
- **改错的后果**：UI 重做若新增任何本地缓存（列表快照、缩略图、离线详情）而没有按 sessionIdentity/scopeKey 分区，会造成跨账号数据泄漏；离线模式必须让 sessionIdentity 保持 null
- **位置**：`clients/app/lib/providers/auth_provider.dart:192-195`

### picks/list 恒带 mine:true
- **来自**：拣货 / 标签 / 历史 / 扫码
- **为什么**：picking_screen.dart:101 写死 mine: true，lab_api_client.dart:594-611 把它作为独立参数（`if (mine != null) 'mine': mine`）。PickOrder 是软预占，注释说 mine 限定为登录操作员自己的单。
- **改错的后果**：如果重做 UI 时把 mine 漏掉或做成可切换，操作员会看到并能确认别人的拣货单——这是越权操作。mine 不是 UI 选项，是安全边界。
- **位置**：`clients/app/lib/features/unified/screens/picking_screen.dart:99-101`

### offlineCatalogModeProvider 必须在离开离线浏览器时清零：unified_catalog_screen 用 StateController<bool>? _offlineMode 缓存 notifier，在 dispose 里 _offlineMode?.state = false（unified_catalog_screen.dart:64, 74-76, 86）。
- **来自**：数据层
- **为什么**：effectiveAssetCacheProvider（offline_providers.dart:58-63）是媒体组件唯一入口，一旦标志残留为 true，整个 app 后续都用只读 public/ 目录、cacheOnly、且不发任何凭据——图片/手册会静默变成「本机没有缓存」，且同源资源再也不会带会话。
- **改错的后果**：大改若把离线入口改成别的路由/别的 widget，必须复制这个「进入置 true、离开置 false」的成对逻辑，并保证 dispose 里不用 ref（注释已说明 ref 在 dispose 不可用）。
- **位置**：`clients/app/lib/features/unified/screens/unified_catalog_screen.dart`

### ONE OdooClient / ONE CookieJar：main.dart:26-38 是唯一创建点，同时 override odooClientProvider 和 assetAuthenticatedFetcherProvider。cookie jar 是 CookieJar() 内存型（odoo_client.dart:164-165），不落盘。
- **来自**：数据层
- **为什么**：第二个 client 实例 = 第二个空 jar = 业务调用变匿名（同源资源 404/401）。fetchAssetBytes 必须用同一个 _dio/_cookieJar（odoo_client.dart:377-380, 483-485）。
- **改错的后果**：大改若引入任何「为某功能单独建 client」的做法（例如给离线模式、给打印、给更新检查各建一个），会静默破坏会话。测试里已有 override 模式（test/support/login_test_support.dart:243），新代码应沿用。
- **位置**：`clients/app/lib/main.dart`

### isOfflineFailure 是缓存回退的唯一闸门（lab_errors.dart:23-26），只认 NETWORK_ERROR / TRANSPORT_ERROR；调用点只有 catalogDetailProvider（catalog_providers.dart:596）和 CatalogFetchController（catalog_fetch_controller.dart:297）。
- **来自**：数据层
- **为什么**：权限失败或会话失败时展示缓存内容，等于让操作员按他可能已经无权查看的数据行事——比一条错误信息更糟。
- **改错的后果**：大改若给更多界面加「离线回退」（列表、领料、仓位），必须复用 isOfflineFailure，不得自己判 code，也不得把它放宽到权限/会话类错误。
- **位置**：`clients/app/lib/features/unified/providers/lab_errors.dart`

### CatalogState.supplier 是与本地列表完全独立的错误/加载通道：供应商超时/失败只写 supplier.status=unavailable，绝不写 state.error（catalog_providers.dart:401-460）；isEmpty 还要额外要求 !supplierLoading（:79-80）。
- **来自**：数据层
- **为什么**：立创接口慢、限流或不可用时，本地库结果必须照常可用。
- **改错的后果**：大改重做列表 UI 时必须为供应商半边保留独立的状态条（loading / unavailable / notFound），不能把它并进主错误态或主 loading。
- **位置**：`clients/app/lib/features/unified/providers/catalog_providers.dart`

### PublicCatalogStore 的双层白名单：publicItemFields（public_catalog_cache.dart:85-113）+ forbiddenFields（:117-141）+ sanitizeItem 里再 remove 一次（:363-378）；读盘时 fromJson 重新 sanitize 并校验 lcsc: 前缀（:40-53, 355-356）。
- **来自**：数据层
- **为什么**：这是「离线浏览公开资料」与「业务数据」之间的物理隔离。靠 UI 隐藏字段是不够的——字段必须根本不落盘。
- **改错的后果**：大改若给离线卡片/离线详情加任何新字段，必须先判断它是否属于 forbiddenFields；加进 publicItemFields 前要确认它不是实验室库存/袋/库位/领用人/项目/历史。测试：test/features/unified/offline_catalog_test.dart。
- **位置**：`clients/app/lib/features/unified/services/public_catalog_cache.dart`

### AssetCacheStore 的 persistBusinessData / scopeKey / memoryOnly 三者共同决定能否落盘：canPersistScoped = persistBusinessData && scopeKey 非空（asset_cache.dart:133）；saveDetail/readDetail 在 memoryOnly || !canPersistScoped 时直接 return（:527, 552）；_download 里 persist = !sameOrigin || canPersistScoped（:618）。
- **来自**：数据层
- **为什么**：未登录或临时（内网加速）会话不能写任何业务文件；同源文件可能带账号专属字节，没有 scope 目录就没有隐私保证。
- **改错的后果**：大改若新增任何「写缓存」的地方，必须走同一个 store 并复用这三个开关，不能自己拼路径。测试：test/features/unified/cache_scope_test.dart、ephemeral_cache_test.dart。
- **位置**：`clients/app/lib/features/unified/services/asset_cache.dart`

### fetchAssetBytes 的三条安全规则在客户端强制执行：只接受本机 origin（FORBIDDEN_HOST，odoo_client.dart:402-407）、手动跟随最多 5 跳且每跳重验同源（:416-453, 467-470）、未登录即报 NOT_AUTHENTICATED 而非静默 404（:408-414）。
- **来自**：数据层
- **为什么**：防止 302 把 session_id cookie 带出站，也防止「匿名下载」被误认为资源不存在。
- **改错的后果**：大改若改媒体加载路径（例如换成 cached_network_image 之类直接用 Dio 的库），会绕过同源校验并可能把 cookie 带到外站。这是安全边界，不能为了性能换掉。
- **位置**：`clients/app/lib/services/odoo_client.dart`

### 会话失效是单向通知、绝不自动重登：OdooClient._notifySessionInvalid 只调 handler（odoo_client.dart:742-759），auth_provider.handleSessionInvalid 只回登录页（auth_provider.dart:696-737），并有两层 generation 比对（odoo_client.dart:745-748 的请求级 + auth_provider.dart:708 的会话级）。
- **来自**：数据层
- **为什么**：死会话若触发自动重登会变成无限登录循环。LabSessionExpiredException 的类注释就是为此存在（lab_api_exception.dart:72-77）。
- **改错的后果**：大改若在任何错误处理里加「自动重试/自动重登」，会重现这个循环。同时要保留 generation 比对，否则切服务器时迟到的 401 会把新会话踢掉。
- **位置**：`clients/app/lib/services/auth_gateway.dart`

### 领用人必须是系统账号且操作人由服务端记录：issue 只发 borrower_id（必须来自 InventoryBootstrap.selectableBorrowers），客户端从不发 actor（lab_api_client.dart:497-534；inventory_providers.dart:804-811）。permissions 缺失时全部默认 false（inventory.dart:100-110 的 unknown 常量），selectableBorrowers 在无代领权限时只返回自己（:234-240）。
- **来自**：数据层
- **为什么**：客户端不能伪造操作人；读不到权限标志时必须取安全值，否则无法代领的账号会看到全部领用人。
- **改错的后果**：大改重做领料界面时，borrower 选择器必须走 selectableBorrowers(currentUid: ref.watch(currentUidProvider))，不能直接用 bootstrap.borrowers；权限未知（known=false）时要有解释性文案而不是假装无限制。测试：test/features/unified/issue_return_flow_test.dart。
- **位置**：`clients/app/lib/features/unified/models/inventory.dart`

### 10 天登录有效期：OdooConfig.rememberLoginValidity 默认 10 天（config/odoo_config.dart:256-261，可用 LAB_REMEMBER_LOGIN_SECONDS 覆盖）；freshness 判定含 clockSkew / missing（login_memory_store.dart:32-48）；过期时删密码 + resetLocalSession 但保留账号（auth_provider.dart:862-866）。
- **来自**：数据层
- **为什么**：AGENTS.md 的业务不变量：连续十天无成功登录时重新验证。lastSuccessfulLoginAt 只由成功的服务端认证刷新，从不在启动/失败/网络错误时刷新（auth_provider.dart:252-254）。
- **改错的后果**：大改若动登录/启动流程，绝不能在其他路径刷新 lastSuccessfulLoginAt，也不能在过期时保留可用会话。测试：test/services/login_freshness_test.dart。
- **位置**：`clients/app/lib/config/odoo_config.dart`

### 临时（内网加速）会话全链路不落盘：LabSessionScope.ephemeral（session_scope.dart:41-46）→ canPersistBusinessData=false（:53）→ assetCache memoryOnly=true（unified_providers.dart:167-168）→ 不写 scope 目录/sidecar/pin（asset_cache.dart:374, 388-391, 610-613）；auth 侧也不写账号/密码/last-used（auth_provider.dart:808-836）；switchServer 产生的新会话永远 ephemeral（auth_provider.dart:452-453, 512-524）。
- **来自**：数据层
- **为什么**：内网加速会话是一次性的，任何落盘都会在下次运行时泄露服务器地址与业务数据。
- **改错的后果**：大改若给内网加速加任何「记住」「缓存」功能，必须先确认它不会写盘。测试：test/features/unified/ephemeral_cache_test.dart。
- **位置**：`clients/app/lib/features/unified/models/session_scope.dart`

### 「领用人必须系统账号」的三层落地：① InventoryBootstrap.selectableBorrowers(currentUid)（inventory.dart:234-240）——非代领权限时只返回 selfBorrower，selfBorrower 的解析顺序是服务器 is_self → permissions.selfBorrowerId → uid 匹配，绝不按名字猜（inventory.dart:208-225）；② _BorrowerSelector 只渲染这个列表（issue_screen.dart:529、564-586），没有任何自由文本入口；③ IssueController.submit 在 borrowerId==null 时拒绝（inventory_providers.dart:954-955）。**actor 完全不由客户端发送**（lab_api_client.dart:507-534 的参数里没有 actor/actor_id，测试 issue_return_flow_test.dart:195-197 断言了这一点）。
- **来自**：领料与归还
- **为什么**：这是 AGENTS.md 写死的业务不变量：领用人必须系统账号，操作人按登录会话记录，管理员代领不能被记成领用人。
- **改错的后果**：大改必须保住：领用人只能是 id（不是字符串）、列表只来自 bootstrap、权限缺失时默认锁到本人（InventoryPermissions.unknown 的安全默认，inventory.dart:102-112）、actor 永不出现在 payload 里。换 UI 时如果把下拉换成「可搜索 + 允许输入」会直接破坏这条不变量。
- **位置**：`clients/app/lib/features/unified/models/inventory.dart:208-240`

### 两个 FormState 的 errorCode 都被 Controller 写入（inventory_providers.dart:997、1220）但两个页面都不读，ErrorView 因此拿不到 code，status_views.dart:69-85 里按 NETWORK_ERROR / TRANSPORT_ERROR / SESSION_INVALID / NOT_AUTHENTICATED / ACCESS_DENIED / PERMISSION_DENIED / CONFLICT 映射的操作提示在领料/归还页永不出现。
- **来自**：领料与归还
- **为什么**：这是「ErrorView 19 个调用点只有 3 个传 code」这条已知问题在本次范围内的具体表现。
- **改错的后果**：大改应该顺手补：把 state.errorCode 传给 ErrorView 的 code 参数（issue_screen.dart:279、319；return_screen.dart:149），并把 state.error 的 StatusBanner 也按 code 分化（离线/会话失效/权限不足/冲突）。这是纯 UI 增益，不动业务逻辑。
- **位置**：`clients/app/lib/features/unified/screens/issue_screen.dart:279-284`

### catalogDetailProvider 的离线回落（CachedDetailResult.fromCache，catalog_providers.dart:595-605）在领料页被完全忽略：issue_screen.dart:285-301 只读 result.detail，不看 fromCache / savedAt / offlineError。而同一个 provider 在详情页是有判断的（unified_item_detail_screen.dart:159）。
- **来自**：领料与归还
- **为什么**：AGENTS.md 规定 Flutter 离线只访问已缓存的公开资料；领料是写操作，拿缓存快照组单会把过期数据当成实时可用量。
- **改错的后果**：大改必须处理：领料页要么在 fromCache 时明确禁用提交并说明「当前是本机缓存快照」，要么至少显示离线横幅。这是本次审查里最容易被漏掉的分支——现在断网时领料页会显示缓存袋列表 + 领用人/项目两个 ErrorView，视觉上像「部分可用」，实际提交必然失败。
- **位置**：`clients/app/lib/features/unified/providers/catalog_providers.dart:576-606`

### palette.warning(#D9B46A/#8A5A00) 与 palette.success(#7FE7B0/#1F7A4D) 全仓零读取，StatusBanner 的 warning/notice 实际用的是 fromSeed 派生的 scheme.tertiary(#A1D0C7/#39665F)，success 用的是 scheme.secondary(#4FD1C5)
- **来自**：设计系统
- **为什么**：glass_theme.dart:21-52 从不给 tertiary / tertiaryContainer / onTertiary / inverseSurface 等 27 个角色赋值，它们完全是 ColorScheme.fromSeed(seedColor: 0xFFC9FF3F, tonalSpot, contrastLevel: 0) 的产物。我按 Flutter 3.47.7 + material_color_utilities 0.13.0 实算：种子 HCT = H125.806/C76.793/T93.579，tertiaryPalette = hue+60 = 185.806 chroma 24 → dark tertiary T80 = #A1D0C7、light tertiary T40 = #39665F；dark tertiaryContainer T30 = #204E48；dark inverseSurface T90 = #E3E3D7、light = #2F3129。这些颜色不在任何 token 里，只能通过改 seedColor 影响。
- **改错的后果**：大改若把 StatusTone 改回读 palette.warning，warning 色相会从青灰 #A1D0C7 跳到金 #D9B46A，**同时必须给 glass_theme.dart 的 tertiary 显式赋值**——否则另外 9 处直接读 scheme.tertiary 的业务代码会一起变色：labels_screen.dart:528、offline_views.dart:31/35（离线横幅）、unified_item_detail_screen.dart:554、catalog_fetch_panel.dart:74/77、item_card.dart:317、login_screen.dart:446。离线横幅（OfflineBanner）是「这不是登录会话」的强制声明，变色会削弱它的语义独立性。
- **位置**：`clients/app/lib/features/unified/widgets/status_banner.dart:41-47`

### LabAppBar 的 flexibleSpace 必须是 LabGlassSurface 实例；LabBackButton 的 tooltip 必须是「返回」；LabPageFrame 与 LabBackButton 共用同一份静态 goBack
- **来自**：设计系统
- **为什么**：lab_ui.dart:53 的注释明确写「flexibleSpace must stay a [LabGlassSurface] instance」，因为导航测试按类型断言它（glass_foundation_test.dart:366 find.byType(LabGlassSurface) findsOneWidget、:367 find.byTooltip('返回')）。LabBackButton.goBack（lab_ui.dart:28-37）是 22 个 LabAppBar 的 leading 与 9 个 LabPageFrame 的系统 Back 共同调用的唯一实现。
- **改错的后果**：大改若换 app bar 机制，必须保住这三个测试锚点，或同步改测试。goBack 的三级回退（router.pop → Navigator.pop → router.go(fallbackLocation)）不能简化成单一 pop——「直接打开的业务页」（9 个 shell 外全屏页）依赖 router.go 兜底，否则系统 Back 会把用户推出 app。注意 fallbackLocation 在离线态下有 9 处分叉（unified_routes.dart:166/180/198/214/229/238/252 按 isOffline 在 catalog 与 offlineCatalog 之间选），但 pending_receipt 与 picking 硬编码 catalog，返回落点不一致。
- **位置**：`clients/app/lib/widgets/lab_ui.dart:53-78`

### blurCard token = 0 是有意设计（glass_tokens.dart:204），GlassSurface 的 blur<=0 分支不创建 BackdropFilter 也不包 RepaintBoundary
- **来自**：设计系统
- **为什么**：glass_tokens.dart:184-186 的字段注释写明「Cards and list rows are deliberately NOT blurred: a BackdropFilter per list item is the one thing that makes scrolling glass jank」，glass_surface.dart:19 也写「one blur layer per visual group - never one per list row」。glass_foundation_test.dart:65-67 断言 blurCard==0，:94-105 断言 blur:0 时无 BackdropFilter，:107-116 断言默认 blur 恰好创建 1 个 BackdropFilter。
- **改错的后果**：大改绝对不能为了「更玻璃」把 blurCard 改成非 0 或给列表行加 BackdropFilter——这是全 app 唯一的滚动性能红线。GlassPanel 默认走 blurCard（glass_chrome.dart:143），所以新增 GlassPanel 到列表里是安全的；只有显式传 blur 的浮层才付代价。
- **位置**：`clients/app/lib/ui/glass/glass_tokens.dart:184-204`

### 提示条有 6 套并存实现，StatusBanner 只是其中一套；同一屏还混用两种密度
- **来自**：设计系统
- **为什么**：实测：① StatusBanner（status_banner.dart:15，12% + 0.5px 40% 边框 + action 槽）；② login_screen.dart:699 `_Banner`（同样 12%/40%/0.5px 但独立实现，硬编码 circular(16)，无 action 槽）；③ offline_views.dart:19 OfflineBanner（14% tertiary、全幅、无边框、无 action 槽）；④ lan_acceleration_sheet.dart:412 `_Notice`（自己的 icon+text + isWarning 布尔，:426 用 scheme.error/scheme.primary）；⑤ location_contents_screen.dart:276 StatusBannerInline（裸 Row + error 图标 + error 色文字，完全没有容器）；⑥ labels_screen.dart:543（普通密度的主路径错误）与 :758/762（dense:true）同屏混用。
- **改错的后果**：大改统一提示条时必须一次收掉这 6 套，且 OfflineBanner 是业务红线——offline_views.dart:15-17 的注释写明「离线浏览器不是登录会话，绝不能看起来像」；它现在用 14% tertiary 无边框的全幅条，与 StatusBanner 的 12%+边框视觉不同，这个差异是否有意要向用户确认。统一后必须保住：状态绝不只靠颜色表意（status_banner.dart:12-14）、文字保持 onSurface 而非 container 色。
- **位置**：`clients/app/lib/features/unified/widgets/status_banner.dart:15`

### highContrast 与 disableAnimations 只有 glass 层 3 处读取，且都用 MediaQuery.maybeOf（null 安全）
- **来自**：设计系统
- **为什么**：glass_surface.dart:69-70 读 highContrast（决定 fill 提升 + sigma 归零 + glassEdge alpha 0.75）；glass_controls.dart:48-49 与 :166-167 读 disableAnimations（抑制 0.97 按压缩放与 AnimatedScale 时长，但点击仍生效）。全仓仅这 3 处，没有别的地方读无障碍开关。
- **改错的后果**：大改若重写 surface/controls，必须保住这两条无障碍分支，且保持 maybeOf 的 null 安全（glass_foundation_test.dart 的 host() 显式注入 highContrast/disableAnimations 来测，:118-131 与 :232-257）。实测 highContrast 下 dark 中性面 fill 0.72 合成后是 #BABABA（近乎浅灰），大改要重新验这段在 dark 下的可读性——「高对比」在这个实现里对 dark 主题可能反而造成新问题。
- **位置**：`clients/app/lib/ui/glass/glass_surface.dart:69-70`

## 三、数据一致性（24 条）—— 改错会显示错误库存

### catalogProvider 用 ref.listen(dataRevisionProvider) 在任意写库成功后调 notifier.refresh()（catalog_providers.dart:516-519），refresh 会清空 items/nextCursor 并回到第 1 页
- **来自**：器件库
- **为什么**：保证入库/领料/归还之后界面不会显示过期数量。sequence 计数让「revision 字符串没变」也能触发
- **改错的后果**：大改若把列表状态搬进 widget，会丢掉这个跨屏刷新；且必须接受「写库后列表回到第 1 页、滚动位置丢失」这个既有行为
- **位置**：`clients/app/lib/features/unified/providers/catalog_providers.dart:284-305`

### catalogProvider / catalogSupplierSearchProvider / catalogCategoriesProvider / catalogFacetsProvider / catalogDetailProvider 都 ref.watch(effectiveSessionScopeProvider)（catalog_providers.dart:504、493、531、541、581）
- **来自**：器件库
- **为什么**：切服务器/数据库/账号/公司必须重建 API client 与 notifier，丢弃上一会话的行、游标与筛选
- **改错的后果**：大改新增任何读业务数据的 provider 都必须 watch 同一个 scope，否则会跨会话泄漏数据
- **位置**：`clients/app/lib/features/unified/providers/catalog_providers.dart:501-522`

### catalogFacetsProvider 只 watch state.query（catalog_providers.dart:542），且 toFacetParams 不带 cursor/limit（catalog_query.dart:100-108）
- **来自**：器件库
- **为什么**：追加分页时 facets 不应重查；否则每滚一页都会打一次 facets 请求
- **改错的后果**：大改若把 query 拆成多个 provider 或把 cursor 混进 query 对象，会让 facets 每次翻页都重查
- **位置**：`clients/app/lib/features/unified/providers/catalog_providers.dart:540-545`

### stockOverviewProvider 的 totalQuantity 是 stock.quant 在手合计，不是袋内缓存数量之和
- **来自**：warehouse
- **为什么**：doc 明写两者在做任何 Odoo 原生操作（盘点/调拨/报废）后会不一致，quant 是权威（warehouse_providers.dart:26-28）；屏幕上用 subtitle '按 stock.quant 合计' 和底部脚注把这件事告诉操作员（stock_overview_screen.dart:98, 191-195）
- **改错的后果**：大改如果为了「少一次请求」把它改成累加 locationBagsProvider 的袋数量，库存速览的总数会立刻和 Odoo 库位报表对不上，而且操作员看不出来。底部脚注和 StatTile 的 subtitle 是这句契约的 UI 体现，必须一起保留。
- **位置**：`clients/app/lib/features/warehouse/providers/warehouse_providers.dart:26-28`

### 库存速览的「有库存器件」与器件库是同一份数据（同一个 /lab/api/catalog/search、同一个 UnifiedItem、同一套 ItemListTile），不是两套
- **来自**：warehouse
- **为什么**：屏幕 doc 明确「deliberately NOT a second library」（stock_overview_screen.dart:19-21）；provider 直接把 inStock.items 原样赋给 topItems（warehouse_providers.dart:96）；列表用共享的 ItemListTile（stock_overview_screen.dart:183）
- **改错的后果**：大改时绝不能给速览另建器件数据源、另写卡片组件或另做一套缓存。速览与器件库的差别只有三处：固定 stock_only=true、固定第一页 10 条无游标、不做分页/筛选。任何「让速览也能筛选/翻页」的新增都会把它变成第二个器件库，破坏「一处修改三端一致」的设计前提。
- **位置**：`clients/app/lib/features/warehouse/providers/warehouse_providers.dart:96`

### LocationBagsNotifier 的 _generation 竞态守卫：慢的旧答案不能覆盖新列表
- **来自**：warehouse
- **为什么**：load() 里 final generation = ++_generation，返回后 if (generation != _generation || !mounted) return;（warehouse_providers.dart:172-192）；loadMore() 用当前 generation 做同样守卫（:196, 204, 215）
- **改错的后果**：配合 autoDispose.family，保证「在两个库位间快速切换」或「连续下拉刷新」不会串数据。大改若换成 FutureProvider 或把请求移进 Widget，必须重建这个守卫，否则会出现「打开 A 库位却看到 B 库位的袋」这类最难排查的库存错报。
- **位置**：`clients/app/lib/features/warehouse/providers/warehouse_providers.dart:170-222`

### locationBagsProvider 在构造时就 unawaited(load())，并 ref.listen(dataRevisionProvider) 自动 refresh
- **来自**：warehouse
- **为什么**：provider 体内 unawaited(notifier.load())（warehouse_providers.dart:234）+ ref.listen<DataRevision>(dataRevisionProvider, ...) 在 sequence 变化时 unawaited(notifier.refresh())（:236-239），注释「A receipt into this location must show up without a manual reload」
- **改错的后果**：屏幕自身没有 initState 加载调用（location_contents_screen.dart:38-41 只挂 scroll listener）。大改时不要在 initState 里再加 load()（会双请求）；也不要为了「可控」把 dataRevision 监听去掉——那会让在这个页面入库后列表不更新。注意 refresh() 是 load()，会整页替换并把游标重置到第一页，已翻的页会丢。
- **位置**：`clients/app/lib/features/warehouse/providers/warehouse_providers.dart:227-241`

### inventory_manage 没有 loading / error / empty 任何状态页——bootstrap 失败只显示一行红字，卡片全部保持启用
- **来自**：warehouse
- **为什么**：body 是无条件 ListView（inventory_manage_screen.dart:94-117），没有 when()；bootstrap.hasError 时只加一行「权限读取失败，按钮按“未限制”显示；提交时仍由服务器校验。」（:97-106）；permissions 加载中落到 unknown → allowed 全 true
- **改错的后果**：这是本组唯一「失败不阻断」的界面。大改若给它套上统一的 loading/error/empty 三态模板，会在权限服务抖动时把操作员完全锁在作业入口之外——正是注释里要避免的事。AppBar 的「刷新权限」是唯一的重试入口（:87-91）。
- **位置**：`clients/app/lib/features/warehouse/screens/inventory_manage_screen.dart:94-117`

### 三个界面都用自己的 LabAppBar，shell 从不替屏画 app bar；作业页在 shell 之外全屏推入
- **来自**：warehouse
- **为什么**：warehouse_shell.dart:18-23 的 doc 明确「It never draws an app bar for a screen: each screen keeps its own LabAppBar (with its own actions and its own back behaviour), and the operational pages stay OUTSIDE the shell」；app_router.dart:92-102 里 StatefulShellRoute.indexedStack 只包 warehouseBranches，unifiedRoutes 单独展开
- **改错的后果**：大改若引入统一的 Scaffold/AppBar 框架，必须保住：①每个屏自己的 actions（刷新/新建/打印）不被吞掉；②从库存管理推入的 /receipt /issue /return /labels /history 是 rootNavigator 全屏推入，deep link、扫码 intent、返回键行为都不能变；③location_contents 留在 branch 1 自己的栈里（warehouse_routes.dart:76-84），返回时回到仓位速览而不是别的分区。
- **位置**：`clients/app/lib/features/warehouse/warehouse_shell.dart:18-23`

### catalogDetailProvider(itemKey) 是四个屏幕共用的数据源（catalog_providers.dart:576-606）
- **来自**：器件详情与媒体
- **为什么**：详情页（unified_item_detail_screen.dart:97）、领料页（issue_screen.dart:196）、入库页（receipt_screen.dart:270）、标签页（labels_screen.dart:98，用 .future）都 watch/read 同一个 family provider。它 autoDispose 且 watch dataRevisionProvider + effectiveSessionScopeProvider，所以任何写操作 bump revision 会让这四处的详情同时重查；换 scope 会重建。
- **改错的后果**：大改时如果给详情页换一个「自己的」detail provider，入库页的多档案选择（receipt_screen.dart:271-280 依赖 detail.materials）与领料页的袋选择会立刻失去数据；反之如果改动 CachedDetailResult 的形状（detail/fromCache/savedAt/offlineError 四个字段），四处都要一起改。必须保住：autoDispose.family 的 key 必须是 trim 过的 itemKey 字符串，不能改成对象。
- **位置**：`clients/app/lib/features/unified/providers/catalog_providers.dart:576-606`

### dataRevisionProvider.bump(inventory:) 是写库存后刷新全 App 库存显示的唯一通道
- **来自**：入库链路
- **为什么**：inventoryBootstrapProvider（:24）、inventoryLocationsProvider（:37）、inventoryLocationsWithStatsProvider（:50）、inventoryLocationTreeProvider（:64）、catalogDetailProvider（catalog_providers.dart:578）、historyProvider（:1518 listen）全部 watch 它。bump 用 sequence 计数器保证服务端回同一个 revision 字符串时也能触发刷新（unified_providers.dart:74-75 注释）
- **改错的后果**：入库成功后如果不 bump，库存速览/仓位/器件详情/历史全部会显示旧数量。pending_receipt_screen.dart:558-560 和 receipt_screen 的 onInventoryChanged（:1477-1478）两处都必须保留，且必须带上服务端返回的 inventory_revision。
- **位置**：`clients/app/lib/features/unified/providers/inventory_providers.dart:557`

### effectiveSessionScopeProvider 变化会重建整条链路，不只是当前页
- **来自**：入库链路
- **为什么**：receiptControllerProvider（:1473）、issueControllerProvider（:1487）、returnControllerProvider（:1497）、locationCreateProvider（:1527）、materialActionProvider（material_providers.dart:129）、dataRevisionProvider（unified_providers.dart:107）、catalogDetailProvider（catalog_providers.dart:581）全部 watch 它。pending_receipt_screen 额外用 ValueKey(scope.key) 重建整棵 widget 树（:61）并 popUntil 到 PageRoute（:43）
- **改错的后果**：大改时如果新界面用全局 store 或 bloc 缓存了表单状态，必须在 scope 变化时清空，否则会出现「上一个账号的袋码/库位泄漏到新账号」。测试 pending_receipt_test.dart:129-167 专门守这条（断言 previous-account-private-bag 不可见）。
- **位置**：`clients/app/lib/features/unified/screens/pending_receipt_screen.dart:38-46`

### authProvider 的 5 个状态与 4 个派生布尔被 6 个互不相干的层同时读取：router redirect（app_router.dart:49）、WarehouseShell 的 signedIn（warehouse_shell.dart:57）、LoginScreen 的 ref.listen（login_screen.dart:358-378）、LanAccelerationHint（lan_acceleration_hint.dart:69,128）、lanSettingsProvider 的 ref.listen（lan_acceleration_provider.dart:22-24）、updateControllerProvider 的 scope 三元组（update_ui.dart:26-33）、sessionScopeSourceProvider（unified_providers.dart:16-26）
- **来自**：壳层、导航与入口
- **为什么**：认证是全端唯一的会话真相；redirect 与壳层都只认 isAuthenticated，缓存 scope 认 baseUrl/database/uid/ephemeral，LAN 清理认 isAuthenticated 的反面
- **改错的后果**：重做 UI 时任何一处把 ref.watch(authProvider) 改成局部快照、或引入新的「已登录」判定（例如自己的 provider），都会让路由、壳层切换器、LAN 提示、缓存隔离出现不一致；必须保留单一 authProvider 且不得新增第二份会话状态
- **位置**：`clients/app/lib/providers/auth_provider.dart:85-243`

### historyProvider 是以 scope 为 family 参数的 provider，每个 scope 有独立分页状态
- **来自**：拣货 / 标签 / 历史 / 扫码
- **为什么**：inventory_providers.dart:1505-1523 用 StateNotifierProvider.family<..., String>，history_screen.dart:112 watch historyProvider(_scope)，_focusOn(59-71) 换 scope 后用 addPostFrameCallback 调新 scope 的 setFilters。注释：「a new scope has its own paged state」。
- **改错的后果**：重做若把 history 改成单一 provider 或把 scope 存进 state 而不换 provider，换器件后会把上一个器件的 nextCursor 用到下一个器件上，页码错乱。family 参数不能省。
- **位置**：`clients/app/lib/features/unified/providers/inventory_providers.dart:1505-1523; clients/app/lib/features/unified/screens/history_screen.dart:59-71, 112`

### historyProvider 监听 dataRevisionProvider 自动刷新，但拣货的确认/取消从不 bump revision
- **来自**：拣货 / 标签 / 历史 / 扫码
- **为什么**：inventory_providers.dart:1518-1521 用 ref.listen(dataRevisionProvider) 在 sequence 变化时 unawaited(notifier.refresh())。receipt/issue/return 通过 onInventoryChanged → bump（1499-1500）。但 picking_screen.dart 全文没有 dataRevisionProvider——confirmPick/cancelPick 成功后只调自己的 _loadOrders()(312、364)。
- **改错的后果**：真实的耦合缺口：拣货确认扣了库存，但器件库列表、仓位统计、历史流水都不会自动刷新。重构时要么明确接受「拣货后需手动刷新」，要么在确认成功后 bump dataRevisionProvider（但要小心别把 picking 自己的 _loadOrders 变成双份请求）。这是一个需要产品决策的点，不是可以顺手改的。
- **位置**：`clients/app/lib/features/unified/providers/inventory_providers.dart:1518-1521; clients/app/lib/features/unified/screens/picking_screen.dart:312, 364`

### 拣货与历史在「刷新中」的处理相反
- **来自**：拣货 / 标签 / 历史 / 扫码
- **为什么**：picking 的 _loadOrders(92-120) 保留 _orders 只置 _loadingOrders，UI 在 494-498 用「顶部 LinearProgressIndicator + 旧列表」表达刷新；history 的 refresh()(inventory_providers.dart:1325-1333) 先清空 operations 再置 loading，UI 在 192-194 必然落到全屏 LoadingView。
- **改错的后果**：同一 App 里两种刷新语义。重做时应统一（推荐都保留旧数据 + 进度条，避免闪烁和滚动位置丢失），但要检查 history 的 refresh 是被 dataRevisionProvider 自动触发的（inventory_providers.dart:1518-1521），改成保留旧数据后要确保新记录能插到顶部。
- **位置**：`clients/app/lib/features/unified/screens/picking_screen.dart:92-120, 464-509; clients/app/lib/features/unified/providers/inventory_providers.dart:1325-1333; clients/app/lib/features/unified/screens/history_screen.dart:190-201`

### effectiveSessionScopeProvider 是全应用唯一的会话隔离键，被 17 个 provider watch：catalog_providers.dart:493/504/531/541/581、inventory_providers.dart:25/38/51/65/76/1473/1484/1495/1510/1527/1659、label_providers.dart:688、material_providers.dart:129、warehouse_providers.dart:71/229，以及 unified_providers.dart 自身的 labApiProvider(56) / currentUidProvider(66) / dataRevisionProvider(107) / odooBaseUriProvider(143) / assetCacheProvider(161)。
- **来自**：数据层
- **为什么**：同一个 uid 换服务器/数据库时，只 watch uid 会让旧作用域的 API client、缓存目录、revision、半填表单全部存活。provider_scope_test.dart 就是为此写的。
- **改错的后果**：大改新增任何业务 provider 时，必须 ref.watch(effectiveSessionScopeProvider)（不是 currentUidProvider、不是 authProvider）。少写一行就会出现跨会话数据泄露。
- **位置**：`clients/app/lib/features/unified/providers/unified_providers.dart`

### 写后刷新靠 dataRevisionProvider 的 sequence 而非 revision 字符串：bump 时 sequence 恒 +1（unified_providers.dart:95-101）；监听方比对 previous?.sequence == next.sequence 就跳过（catalog_providers.dart:516-519、inventory_providers.dart:1518-1521、warehouse_providers.dart:236-239）。
- **来自**：数据层
- **为什么**：服务端可能回放同一个 revision 字符串，只比对字符串会漏刷新。
- **改错的后果**：大改若把 revision 直接塞进 widget 层做刷新判断，或去掉 sequence，会出现「刚入库完列表数量还是旧的」。注意 issueProjectsProvider / catalogCategoriesProvider / catalogFacetsProvider 故意不 watch dataRevision（inventory_providers.dart:70-79 的注释说明项目不是库存）——这个区分要保留。
- **位置**：`clients/app/lib/features/unified/providers/unified_providers.dart`

### catalogCacheWriterProvider 是所有缓存写的唯一 seam，且全部 fire-and-forget + 吞错（cache_writer_providers.dart:46-65）；saveDetail 的 publicStore 分支必须 catchError 成 false（Future<bool>），否则错误路径以 TypeError 结束（:55-58 的注释）。
- **来自**：数据层
- **为什么**：界面不能等磁盘 I/O；widget test 在 fakeAsync 里真实 I/O 永不完成，没有 seam 会挂死布局测试。
- **改错的后果**：大改新增任何缓存写都必须走这个接口，不要在 provider/widget 里直接调 store。改写时注意 catchError 的返回类型必须匹配 Future 的泛型。
- **位置**：`clients/app/lib/features/unified/providers/cache_writer_providers.dart`

### issueProjectsProvider 故意不 watch dataRevisionProvider（inventory_providers.dart:70-79 的注释：「a project is a business record, and loading it must not depend on an inventory revision」），只 watch effectiveSessionScopeProvider；调用 api.projectsList(limit: LabApiClient.maxPageSize)（=200），**不跟进 nextCursor**。
- **来自**：领料与归还
- **为什么**：项目台账不是库存，不该被库存 revision 触发重查；同时它是领料唯一的项目来源（自由文本项目名已被 V2 决策移除，issue_screen.dart:592-596）。
- **改错的后果**：大改必须保住两点：① 不要给它加 dataRevision 依赖（否则每次领料成功都会重拉项目）；② ProjectPage.hasMore 目前是死字段，超过 200 个项目时选择器会被静默截断——新 UI 若做「加载更多」要记得 cursor 是 opaque 的、绝不能客户端构造（project.dart:83）。
- **位置**：`clients/app/lib/features/unified/providers/inventory_providers.dart:70-79`

### 写库存的动作只有两个：IssueController.submit → /lab/api/inventory/issue（inventory_providers.dart:973-980）和 ReturnController.submit → /lab/api/inventory/return（inventory_providers.dart:1196-1201）。两者成功后都调 onInventoryChanged → dataRevisionProvider.bump(inventory: revision)（inventory_providers.dart:1488-1490、1499-1501）。扫码 resolve_code、拉领料记录、拉项目、拉 bootstrap、选器件全部只读。
- **来自**：领料与归还
- **为什么**：「取消或失败不产生任何库存变动」是 AGENTS.md 的不变量，也是启动器底部那句提示（inventory_manage_screen.dart:110-115）的依据。
- **改错的后果**：大改必须保住：只有 submit 写库、失败路径绝不 bump revision、成功必须 bump（否则 catalogDetailProvider / catalogProvider / historyProvider / warehouse_providers 全部不刷新，inventory_providers.dart:24/578、catalog_providers.dart:516-519）。同时要注意两个页面自己都不 watch dataRevision，所以 bump 之后本页面拿到的 detail 会重拉，但 state.lines 里的 available 快照不会更新——大改若把 available 改成响应式要小心。
- **位置**：`clients/app/lib/features/unified/providers/inventory_providers.dart:1477-1502`

### ReturnController.loadIssues 只取第一页：_api.issues(query: query, outstandingOnly: only)，不传 cursor、limit 用默认 50（inventory_providers.dart:1140 → lab_api_client.dart:553-566）。IssuePage.hasMore（detail_models.dart:962）算出来但没人用。
- **来自**：领料与归还
- **为什么**：未归还领料记录超过 50 条时，操作员只能看到最早的 50 条，其余静默不可见——这会让人以为「没有可归还的领料记录」。
- **改错的后果**：大改若做分页/搜索要注意：loadIssues 的 query 参数已经存在但 UI 完全没暴露（return_screen.dart:43、106、153 三处调用都不传 query）；加搜索框时要保证 cursor 是 opaque 的、服务端过滤（不在已加载页上本地过滤，lab_api_client.dart:97-98）。
- **位置**：`clients/app/lib/features/unified/providers/inventory_providers.dart:1132-1153`

### 领料页的项目下拉在 state.projectId 悬空（刷新后该行消失）时只把 dropdown 的 value 置 null（issue_screen.dart:617-621），**不清 state.projectId / state.project**，所以 hasProject 仍为 true（inventory_providers.dart:738-739），提交时仍会发那个已不存在的 project_id。
- **来自**：领料与归还
- **为什么**：UI 显示「请选择项目」而 state 认为已选，视觉与提交行为不一致。
- **改错的后果**：大改时应把「悬空选择」做成显式状态（清 state 或禁用提交并说明）。注意临时/个人消耗的哨兵值 _temporaryValue=-1（issue_screen.dart:604）依赖「真实 project id 恒为正」这个假设，新 UI 若引入负 id 或用 index 编码会撞车。
- **位置**：`clients/app/lib/features/unified/screens/issue_screen.dart:617-621`

### ThemeExtension 注册链：buildGlassTheme 的 extensions:[tokens]（glass_theme.dart:335）→ GlassTokens.ofContext 的 extension 查找（glass_tokens.dart:238）→ 17 处业务读取点
- **来自**：设计系统
- **为什么**：ofContext 的回退分支（glass_tokens.dart:240）在 extension 为 null 时按 ambient brightness 返回 dark/light 常量。生产路径下 extension 一定存在，所以回退只在测试里生效——一旦大改漏掉 extensions 注册，dark 屏会「看起来正常」（回落到 dark tokens）但任何 copyWith/lerp 定制会无声消失，且不会有任何报错。
- **改错的后果**：必须保住：extensions:[tokens] 不能丢；ofContext 的「extension 为 null → GlassTokens.of(theme.brightness)」回退不能删（test/ui/glass/glass_foundation_test.dart:70-90 专门测这条，删了会让多个裸 ThemeData 的 widget 测试崩或变不可见）。验证锚点：glass_foundation_test.dart:57-58 断言两个 LabTheme 入口都装 extension，:384-391 从 MaterialApp 下方读 extension 必须非空。
- **位置**：`clients/app/lib/ui/glass/glass_theme.dart:335`

## 四、权限语义（9 条）—— 改错会把操作员锁在门外

### item_key 的两种身份在详情页的分叉：kind / isCatalogCard / hasLocalArchives / catalogCode
- **来自**：器件详情与媒体
- **为什么**：identityKindOf(itemKey)（identity.dart:117-121）只做前缀判断 → catalog/lab/unknown；UnifiedItem.isCatalogCard / isLocalCard / hasLocalArchives（unified_item.dart:135-139）；displayCatalogCode（identity.dart:155-160）保证恰好一个前导 C。详情页用它决定：「本地物料」Chip（:199-203）、本地档案区块（:318）、本地建档区块（:358-359）、以及 _CatalogRefreshSection 的 code.isEmpty 短路（:871-872）。
- **改错的后果**：必须保住：identityKindOf 是纯前缀判断，不要改成需要 parse 或查表；displayCatalogCode 的「恰好一个 C」保证（:155-160）——服务端存的是带 C 的码，任何 'C$code' 的拼法都会打出 CC225521；humanItemLabel（:167-178）明确「UI 绝不能显示内部 key」，而详情页 :182 的 `item?.title ?? itemKey` 恰恰违反了这条（item 与 row 都为 null 时会把 lcsc:C123 露给用户）——大改时应该改成 humanItemLabel。
- **位置**：`clients/app/lib/features/unified/models/identity.dart:117-121`

### 粘性库位（sticky putaway）语义：_putawayLocationId 与 _locationId 是两个字段，必须分开
- **来自**：入库链路
- **为什么**：_putawayLocationId 是「扫过一次货架 QR 就锁定，直到这层货架录完」（Oracle WMS 的 location 1/3 → LPN 2/3 模式）；_locationId 是当前这一袋的选择，操作员仍可覆盖。_resolve 里刻意把 _locationId 重置为 _putawayLocationId（:498）而不清 _putawayLocationId，_confirm 成功后同样（:567）
- **改错的后果**：大改最容易丢的就是这个：合并成一个字段会退化成「每袋都要重扫库位」，操作员明确拒绝过。测试 pending_receipt_test.dart:471-571「scan the shelf ONCE, then keep scanning bags into it」专门守这条。另外注意「点推荐库位 ListTile」（:1128）只写 _locationId 不写 _putawayLocationId，与「用下拉选库位」（:1157-1167 三者同步）行为不一致 —— 这是个现存的不一致，改的时候要么两边统一要么明确保留。
- **位置**：`clients/app/lib/features/unified/screens/pending_receipt_screen.dart:97-111`

### isExpiredByTime 用本机时钟做预检，服务器 state 才是权威
- **来自**：拣货 / 标签 / 历史 / 扫码
- **为什么**：pick_orders.dart:60-66 的注释：「The server state stays authoritative; this only lets the UI warn before a doomed confirm round-trip. An explicit `expired` state always wins.」实现是 isExpired || (isOpen && expiresAt!.isBefore(DateTime.now()))。canPick(70)= isOpen && !isExpiredByTime，canCancel(73)= isOpen。
- **改错的后果**：重做时不能把这个客户端判断升级成「禁止提交」。手机时钟偏差会让操作员被误锁在门外；正确做法是保留 warning 条 + 仍然允许提交（或至少保留「服务器说了算」的退路）。另外注意 canCancel 只看 isOpen，**不看时间过期**，所以过期单仍可取消（释放预占）——这个不对称是有意的，别顺手改齐。
- **位置**：`clients/app/lib/features/unified/models/pick_orders.dart:60-73`

### ErrorView 的 code 参数在本组 4 个调用点里只有 1 个传了
- **来自**：拣货 / 标签 / 历史 / 扫码
- **为什么**：picking_screen.dart:474（列表）和 522（明细）、labels_screen.dart:321（库位）都不传 code；只有 history_screen.dart:198 传了。ErrorView._hintFor（status_views.dart:69-85）覆盖 NETWORK_ERROR / TRANSPORT_ERROR / SESSION_INVALID / NOT_AUTHENTICATED / ACCESS_DENIED / PERMISSION_DENIED / CONFLICT。
- **改错的后果**：拣货和标签页在「没权限」「登录失效」「网络断了」时只显示服务器原文，丢掉「请联系库存管理员」「请重新登录」这些可操作提示。这跟已查实的「ErrorView 19 个调用点只有 3 个传 code」是同一个问题在本组的具体表现。
- **位置**：`clients/app/lib/features/unified/screens/picking_screen.dart:474, 522; clients/app/lib/features/unified/screens/labels_screen.dart:321; clients/app/lib/features/unified/screens/history_screen.dart:196-200; clients/app/lib/features/unified/widgets/status_views.dart:69-85`

### labelsForBag / labelsForLocation / historyFor 三个 URL 构造器被 6 处外部调用
- **来自**：拣货 / 标签 / 历史 / 扫码
- **为什么**：unified_routes.dart:128-137（labelsForBag/labelsForLocation，query 用 kind+ids）和 104-110（historyFor，query 用 item_key）；调用方：receipt_screen.dart:768、unified_item_detail_screen.dart:302/404/453（labelsForBag）、308/502（historyFor）、pending_receipt_screen.dart:610-615（自己拼 kind=pending+ids）。
- **改错的后果**：query 参数名（kind / ids / item_key / bag_id / code）是跨界面契约。改任何一个名字要同时改 6 个调用点和 LabelsScreen._applyInitial / HistoryScreen.initState 的解析。深链是绕过 NavCard 权限门禁的路径（labels 的 canPrintLabels 只在 NavCard 上判），改路由时要重新考虑门禁放哪。
- **位置**：`clients/app/lib/features/unified/unified_routes.dart:104-110, 128-137; clients/app/lib/features/unified/screens/receipt_screen.dart:765-772; clients/app/lib/features/unified/screens/unified_item_detail_screen.dart:299-302, 308, 400-404, 451-453, 502; clients/app/lib/features/unified/screens/pending_receipt_screen.dart:603-616`

### 拣货和历史在入口 NavCard 上没有权限门禁，标签有
- **来自**：拣货 / 标签 / 历史 / 扫码
- **为什么**：inventory_manage_screen.dart:50-56（货架拣货）和 73-79（历史追溯）都是 enabled: true；65-72（标签打印）用 allowed(permissions.canPrintLabels) 且带 disabledReason。allowed() 的语义（31）：permissions.known 为 false 时按「未限制」处理，提交时由服务器校验。picking_screen / history_screen 内部都不读 inventoryBootstrapProvider。
- **改错的后果**：重做 UI 时若给拣货/历史加权限门禁，会改变现有行为（可能把现在能用的操作员锁住）；若不加，则 deep link 依旧可绕过。两种选择都需要产品确认，不能顺手统一。同时注意 allowed() 的「unknown 不等于 denied」原则不能反转。
- **位置**：`clients/app/lib/features/warehouse/screens/inventory_manage_screen.dart:28-31, 50-56, 65-72, 73-79`

### 「整袋领用」的两条路径语义不同：addBag 建的行 whole=true，提交时发 whole_bag:true **且不发 quantity**，由服务器按锁后实时可用量决定（inventory_providers.dart:931-937、lab_api_client.dart:520-529）；而 UI 的「整袋」按钮走 updateQuantity，把 whole 置成 false（issue_screen.dart:478-485 → inventory_providers.dart:911-922），提交时发的是客户端读到的 quantity。IssueController.setWholeBag（inventory_providers.dart:889-903）**没有任何 UI 调用者**。
- **来自**：领料与归还
- **为什么**：whole_bag 是让服务器在加锁后决定数量，避开「客户端读到的可用量已经过期」的竞态；发 quantity 则把过期值直接交给服务器。
- **改错的后果**：大改必须决定：要么把「整袋」按钮改成调 setWholeBag（保持 whole_bag:true 语义），要么明确接受 quantity 语义并靠服务器兜底。现在是「按钮叫整袋、行为是部分领用」的错配，且 issue_return_flow_test.dart:280-286 只测了 controller 没有测 UI 路径。
- **位置**：`clients/app/lib/features/unified/screens/issue_screen.dart:478-485`

### canIssue / canReturn 只在启动器 inventory_manage_screen.dart:46、61 判断（allowed() 还把 permissions.known==false 当「未限制」，:31）。IssueScreen 和 ReturnScreen 自身**完全不读 permissions**，deep link /issue、/return、详情页按钮、首页卡片、扫码 intent 全部绕过这个闸门。
- **来自**：领料与归还
- **为什么**：权限判断只有一个落点，靠路由入口覆盖不到所有入口。
- **改错的后果**：大改必须决定：把 canIssue/canReturn 检查下沉到两个操作页（推荐，能覆盖 deep link），还是继续只靠启动器 + 服务器。注意 InventoryPermissions.fromJson（inventory.dart:114-179）接受 flat / permissions / rights / acl / flags 五种形状和 11 个 manage 别名，新 UI 若自己解析权限会漏掉这些兼容。
- **位置**：`clients/app/lib/features/warehouse/screens/inventory_manage_screen.dart:31-64`

### lerp 的字段集必须与 copyWith / const 构造 / 字段声明四处完全同步（glass_tokens.dart:243-276 / :278-325）
- **来自**：设计系统
- **为什么**：ThemeExtension 的 lerp 只在主题过渡（MaterialApp 换 theme）时被框架调用，平时代码不执行，所以漏字段不会立刻暴露——只会在切换主题那一瞬间静默丢值。现有 lerp 还有两个已知缺陷：fast/normal 不插值直接取 this（:320-321）；palette.brightness 用 t<0.5 硬切（:285）而颜色走连续 lerp，跨亮度过渡中途会出现「light 标记 + 半深半浅颜色」的自洽性破洞。
- **改错的后果**：大改若增删 token 字段，必须同时改：① 字段声明（:41-90 palette / :170-194 tokens）② 两个 const 构造（:92-116/:120-144 与 :196-211/:213-228）③ copyWith（:243-276）④ lerp（:279-325）。四处漏一处就是静默丢值。若要加系统主题切换（现在 main.dart:57 硬锁 ThemeMode.dark），必须先修 brightness 硬切与 fast/normal 不插值。
- **位置**：`clients/app/lib/ui/glass/glass_tokens.dart:279-325`

---

## 五、必须显式决策、不能顺手改的三处

这几处**当前状态是有意的**，大改时如果当成 bug 顺手修掉，会破坏别的语义。

### 1. 权限未知时两处策略故意相反

| 界面 | 权限未知时 | 源码注释里的理由 |
|---|---|---|
| `inventory_manage_screen.dart:31` | **保持启用** | 「把未知当拒绝会把操作员锁在服务端本会放行的流程外」 |
| `location_overview_screen.dart:57-60` | **保持只读** | 「服务端反正会拒绝写入」 |

统一成任何一种都会破坏另一个页面。要统一必须先决定哪个理由更重要。

### 2. `companyScopeProvider` 生产代码零写入点

`unified_providers.dart:35` 只有定义，写入只在测试里。`LabSessionScope.key` 把 company 算进哈希（`session_scope.dart:80-86`）。

**如果大改时「顺手补上」company 发布，会一次性作废所有表单/列表/游标/幂等键，缓存目录全部改名，旧的离线快照等于丢失。**这是一个必须显式决策的开关。

### 3. 库位创建没有 request_key，所以「结果未知」必须锁死提交按钮

`location_overview_screen.dart:571-580` 的 `_unknownOutcomeCodes` 判定后，`:681` 把提交按钮置为 `onPressed: null`——**不提供重试**。因为没有幂等键，重试可能创建第二个库位。

这与入库/领料/归还（有 request_key，可以安全重试）是相反的策略。大改时如果给所有「结果未知」统一加一个「重试」按钮，就会在库位创建上造出重复库位。

---

## 六、现状缺陷（大改时应该顺手修掉）

这些不是「必须保住」，而是**已经错了、但被接缝掩盖**的地方：

- `ErrorView` 19 个调用点只有 3 个传 `code`，16 处拿不到「请检查网络」「请重新登录」「请联系库存管理员」这三类中文指引。其中 6 个是**库存写入路径**。
- 领料/归还**完全没有「结果未知」分支**（对比 `location_overview_screen.dart:791` 和`picking_screen.dart:320` 都有）。操作员在超时后不知道是否已扣库存。
- 「结果未知」的判定集合在两处不一致：`picking_screen.dart:88-90` 只认 `NETWORK_ERROR` / `TRANSPORT_ERROR`，`location_overview_screen.dart:571-580` 的集合不同。
- `inventory_manage_screen.dart` 没有 loading / error / empty 任何状态页，bootstrap 失败只显示一行红字，六个操作卡片照常显示。
- `ReturnScreen.initialIssueId` 是死参数（全文件仅声明处出现）。
- `WarehouseRoutes.rootForBranch` 全仓无调用点，是死代码。
