# 大改必读：14 条改错会出事故的接缝

完整 200 条在 [app-refactor-seams.md](app-refactor-seams.md)，逐界面逻辑在 [maps/app-logic.html](maps/app-logic.html)。这份是按危险度筛出来的前 14 条——**改 UI 时真正会翻车的地方**。

一句话原则：**UI 可以整体重做，数据层的契约一个都不能动。**

---

## 1. 本组四个界面里只有 location_contents 给 ErrorView 传了 code

- **来自**：warehouse
- **为什么必须保住**：location_contents_screen.dart:125-127 传 code: state.errorCode；stock_overview_screen.dart:44-47 与 location_overview_screen.dart:85-88 都不传；ErrorView._hintFor 只在 code 命中时返回提示（status_views.dart:69-85）
- **改错的后果**：库存速览和仓位速览的失败页因此丢掉了「请检查网络」「登录状态已失效」「当前账号没有权限」「服务端检测到重复或冲突」这四类可操作提示，只剩裸异常文本。大改时把 code 补上（可用 warehouse_providers.dart:14-15 的 errorCodeOf()）是低风险高收益的改进，但要注意 _hintFor 的 default 返回 null——TIMEOUT_AMBIGUOUS/AMBIGUOUS 这两个「结果未知」码在 ErrorView 里没有对应提示。
- **位置**：`clients/app/lib/features/warehouse/screens/stock_overview_screen.dart:44-47`

## 2. 「非离线错误绝不回落缓存」这条判定在 catalogDetailProvider 里，UI 层看不到

- **来自**：器件详情与媒体
- **为什么必须保住**：catalog_providers.dart:595-605：catch 后先 `if (!isOfflineFailure(error)) rethrow;`，只有 NETWORK_ERROR / TRANSPORT_ERROR（lab_errors.dart:23-26）才读 readDetail。权限不足 / 会话失效必须保持可见错误，因为「按操作员可能已经看不到的数据行动比报错更糟」。
- **改错的后果**：大改时最容易丢的一条：如果为了「离线体验更好」把 catch 改成无条件回落缓存，权限被吊销的操作员会看到旧库存并据此操作。必须保住：fromCache 只在 isOfflineFailure 为真时出现；CachedDetailResult.offlineError 字段目前 UI 完全没用（_OfflineBanner 只用 savedAt，unified_item_detail_screen.dart:723-729），大改时可以选择把它显示出来，但不能让 fromCache=true 出现在权限错误上。
- **位置**：`clients/app/lib/features/unified/providers/catalog_providers.dart:595-605`

## 3. fetchAssetBytes 的三条安全规则在客户端强制执行：只接受本机 origin（FORBIDDEN_HOST，odoo_client.dart:402-407）、手动跟随最多 5 跳且每跳重验同源（:416-453, 467-470）、未登录即报 NOT_AUTHENTICATED 而非静默 404（:408-414）。

- **来自**：数据层
- **为什么必须保住**：防止 302 把 session_id cookie 带出站，也防止「匿名下载」被误认为资源不存在。
- **改错的后果**：大改若改媒体加载路径（例如换成 cached_network_image 之类直接用 Dio 的库），会绕过同源校验并可能把 cookie 带到外站。这是安全边界，不能为了性能换掉。
- **位置**：`clients/app/lib/services/odoo_client.dart`

## 4. 详情页的错误分支全部不传 code，_hintFor 的中文提示在此页失效

- **来自**：器件详情与媒体
- **为什么必须保住**：ErrorView._hintFor（status_views.dart:69-85）为 NETWORK_ERROR / TRANSPORT_ERROR / SESSION_INVALID / NOT_AUTHENTICATED / ACCESS_DENIED / PERMISSION_DENIED / CONFLICT 七类 code 提供可操作的中文提示；但详情页 :79（itemKey 空）、:116（detail error）、离线页 :191/:284、手册 dialog :342 都不传 code，且 :117 用 '$error' 走的是 LabApiException.toString()（lab_api_exception.dart:69，形如 LabApiException(ACCESS_DENIED): ...）。
- **改错的后果**：这正是「ErrorView 19 个调用点只有 3 个传 code」的具体体现。大改时必须保住：错误消息本身（服务器的中文 message 原样显示，lab_errors.dart:8-11），并应该修复：把 '$error' 换成 describeLabError(error) 并把 error.code 传给 ErrorView，否则操作员在权限不足/会话失效时看不到「请联系库存管理员」/「请重新登录」这类可行动提示。
- **位置**：`clients/app/lib/features/unified/screens/unified_item_detail_screen.dart:116-119`

## 5. 服务端把 pending/confirm 的库存写入 request_key 硬编码为 'pending-stock-%s' % record.id（lab_pending_receipt.py:276），与客户端传的 request_key 是两层不同的幂等

- **来自**：入库链路
- **为什么必须保住**：客户端 request_key 管的是「pending.confirm 这个请求本身」，服务端派生的 'pending-stock-N' 管的是「record N 只能产生一次库存写入」。record.state=='done' 时直接返回 replayed（:269-270）
- **改错的后果**：客户端 UI 无法感知这一层，所以「该袋已入库」的 notice（pending_receipt_screen.dart:503-507）必须保留 —— 它是操作员唯一能看到的重复扫描反馈。绝不能为了「简化」把重复扫描静默掉。
- **位置**：`server/ubuntu22.04/odoo_addons/lab_workflow/models/lab_pending_receipt.py:260-292`

## 6. ErrorView 的 code 参数在本组两个界面都没传

- **来自**：入库链路
- **为什么必须保住**：ErrorView._hintFor(code)（status_views.dart:73-86）靠 code 给出「请检查网络」「登录状态已失效」「联系库存管理员」等中文指引。receipt_screen.dart:418 和 pending_receipt_screen.dart:1134 都没传，ReceiptFormState.errorCode（inventory_providers.dart:140）存了但 UI 从不读
- **改错的后果**：这是「权限不足 / 会话失效 / 离线」三个分支在当前 UI 上表达不足的根因 —— 大改时应该把 errorCode 接上，否则「当前账号没有该操作的权限」这类指引永远显示不出来。
- **位置**：`clients/app/lib/features/unified/screens/receipt_screen.dart:418`

## 7. 10 天规则的唯一写入点是 markSuccessfulLogin，且只在 authenticate() 返回 uid 之后（login_memory_store.dart:406-416、auth_provider.dart:812-830）；离线模式不得刷新它（offline_access.dart:11-13）

- **来自**：壳层、导航与入口
- **为什么必须保住**：启动、失败、网络错误、离线浏览都不能续期，否则「10 天」会变成永不过期
- **改错的后果**：大改若在离线页或启动流程里顺手调用 rememberAccount/markSuccessfulLogin（或把它挪到「进入首页」时），会静默把凭据有效期无限延长——这是一个不会报错、只会让安全窗口失效的回归
- **位置**：`clients/app/lib/services/login_memory_store.dart:406-416`

## 8. picks/confirm 与 picks/cancel 的 request_key 幂等语义：同一 (orderId,lineId) 复用同一个 key，只有成功才清空

- **来自**：拣货 / 标签 / 历史 / 扫码
- **为什么必须保住**：_confirmKeyFor(244-256) 和 _cancelKeyFor(258-265) 把 key 连同 orderId/lineId 一起缓存在 State 里；成功路径才置 null（299-301、355-356）；匹配行变化时也清（229-233）。_isUnknownOutcome(88-90) 判定 NETWORK_ERROR/TRANSPORT_ERROR 时**不自动重试**，只显示「请使用同一请求键重试」。服务器按 key 去重并回 replayed:true，UI 用它换文案（309）。测试 picking_screen_test.dart:250-303 断言两次 confirm 的 request_key 都是 'KEY-1' 且 issuedKeys 只 +1。
- **改错的后果**：换 UI 时最容易丢的就是这个。若重做把 key 改成「每次点击新建」或加了自动重试，操作员在超时后会**扣两次库存**。若把 key 存进 provider 而非 State，切页面/切筛选会丢 key，重试就会变成新请求。必须保住：key 的生命周期绑在「同一单+同一行」上，成功前绝不清。
- **位置**：`clients/app/lib/features/unified/screens/picking_screen.dart:88-90, 229-233, 244-265, 299-301, 309, 355-356`

## 9. ErrorView 的 code 参数在本组 4 个调用点里只有 1 个传了

- **来自**：拣货 / 标签 / 历史 / 扫码
- **为什么必须保住**：picking_screen.dart:474（列表）和 522（明细）、labels_screen.dart:321（库位）都不传 code；只有 history_screen.dart:198 传了。ErrorView._hintFor（status_views.dart:69-85）覆盖 NETWORK_ERROR / TRANSPORT_ERROR / SESSION_INVALID / NOT_AUTHENTICATED / ACCESS_DENIED / PERMISSION_DENIED / CONFLICT。
- **改错的后果**：拣货和标签页在「没权限」「登录失效」「网络断了」时只显示服务器原文，丢掉「请联系库存管理员」「请重新登录」这些可操作提示。这跟已查实的「ErrorView 19 个调用点只有 3 个传 code」是同一个问题在本组的具体表现。
- **位置**：`clients/app/lib/features/unified/screens/picking_screen.dart:474, 522; clients/app/lib/features/unified/screens/labels_screen.dart:321; clients/app/lib/features/unified/screens/history_screen.dart:196-200; clients/app/lib/features/unified/widgets/status_views.dart:69-85`

## 10. ONE OdooClient / ONE CookieJar：main.dart:26-38 是唯一创建点，同时 override odooClientProvider 和 assetAuthenticatedFetcherProvider。cookie jar 是 CookieJar() 内存型（odoo_client.dart:164-165），不落盘。

- **来自**：数据层
- **为什么必须保住**：第二个 client 实例 = 第二个空 jar = 业务调用变匿名（同源资源 404/401）。fetchAssetBytes 必须用同一个 _dio/_cookieJar（odoo_client.dart:377-380, 483-485）。
- **改错的后果**：大改若引入任何「为某功能单独建 client」的做法（例如给离线模式、给打印、给更新检查各建一个），会静默破坏会话。测试里已有 override 模式（test/support/login_test_support.dart:243），新代码应沿用。
- **位置**：`clients/app/lib/main.dart`

## 11. request_key 的幂等语义：IssueController/ReturnController 在失败时保留同一个 requestKey，只在成功后换新（inventory_providers.dart:993-999、1217-1223；成功分支 :989、:1211）。但 UI 上「重新开始」（issue_screen.dart:204-212 → reset()）和「继续归还」（return_screen.dart:347-354 → reset()）都会立刻换新 key。

- **来自**：领料与归还
- **为什么必须保住**：request_key 是超时/断网后「重试不会重复扣库存」的唯一保障（lab_api_client.dart:29-35）。一旦操作员在结果未知时点了重置，下一次提交就是新 key，服务器无法去重。
- **改错的后果**：大改必须保住：失败后 key 不变、成功才轮换。**并且应该补上「结果未知」分支**——现在这两个页面完全没有（对比 location_overview_screen.dart:791 的「上次移动结果未知…原样重试」和 picking_screen.dart:320 的「确认结果未知」）。新 UI 至少要在 errorCode 属于 NETWORK_ERROR/TRANSPORT_ERROR 时把「重新开始/继续」换成「原样重试」，或明确提示先核对。
- **位置**：`clients/app/lib/features/unified/providers/inventory_providers.dart:993-1008`

## 12. 抓取 POST /lab/api/catalog/fetch **没有 request_key**（lab_api_client.dart:190-201 只发 query/catalog_code/refresh）；幂等保护靠服务端 task id + 本地 generation 检查（catalog_fetch_controller.dart:75-78、376）

- **来自**：器件库
- **为什么必须保住**：因为没有幂等键，重试必须是一次显式的人工动作（按钮）。任何「失败自动重试」的 UI 都会造成重复提交
- **改错的后果**：大改不得给抓取加自动重试/自动重提；resume() 只能查 fetch_status，不能重新 POST
- **位置**：`clients/app/lib/features/unified/providers/catalog_fetch_controller.dart:121-171`

## 13. keyset 分页：next_cursor 不透明，客户端只原样回传；服务端决定匹配与顺序（库存在前、全局），客户端从不过滤、不重排、绝不请求 limit:1000（catalog_providers.dart:128-143、catalog_query.dart:86-97）

- **来自**：器件库
- **为什么必须保住**：游标编码的是服务端排序键。本地一旦排序或丢弃行，下一页会重复或漏行；跨页重复行靠 mergeLocalItems 按规范 C 码合并，无身份行永不合并
- **改错的后果**：大改不能加「本地排序/本地筛选已加载页」的能力；任何排序 UI 必须变成一次新的服务端查询
- **位置**：`clients/app/lib/features/unified/providers/catalog_providers.dart:325-350`

## 14. ErrorView 的 code 参数：器件库屏是少数传 code 的调用点（unified_catalog_screen.dart:264-268 传 state.errorCode），离线两处不传（offline_views.dart:191、284）

- **来自**：器件库
- **为什么必须保住**：现有 UI 审查已记录「ErrorView 19 个调用点只有 3 个传 code」。传 code 才能拿到网络/会话/权限/冲突的中文引导
- **改错的后果**：大改时器件库屏必须继续传 errorCode；且 errorCode 必须从 LabApiException.code 原样透传（catalog_providers.dart:345、388），不能丢
- **位置**：`clients/app/lib/features/unified/widgets/status_views.dart:69-85`

---

## 附：三条不能顺手改的

1. **权限未知时两处策略故意相反** —— `inventory_manage_screen.dart:31` 保持启用，`location_overview_screen.dart:57-60` 保持只读。统一成任何一种都会破坏另一页。
2. **`companyScopeProvider` 生产零写入点** —— 补上会一次性作废所有幂等键与缓存目录。
3. **库位创建没有 request_key** —— 所以「结果未知」时锁死提交按钮、不给重试。统一加「重试」按钮会造出重复库位。
