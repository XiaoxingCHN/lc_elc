# 任务：底部托盘改四格，作业入口并入器件库页

- 目标/用户场景：
  - 底部托盘按 2026-12-06 **示意图**（用户已说明「我发给的图都是示意图」，是结构示意而非尺寸规范）改成四格独立描边圆角框：**库存概览 / 器件库 / 仓位 / 项目**，无图标、无填充、无胶囊底，宽度随字数变化，选中态 = 框外一圈彩色环 + 右侧指向右的小三角。
  - 「不需要专门开个作业」：`WarehouseSection.manage`（库存管理 `/stock/manage`）不再占一格。
  - 「项目界面暂时不做先把其他地方调整了」：项目格先放占位页；六个作业入口不丢，搬到器件库页。
  - 器件库页顶部加一个可见搜索框（原来唯一的搜索框在筛选 Drawer 里，页面上没有）。
- 当前问题及复现方法：
  - 旧托盘是 `GlassSegmentedControl` 胶囊分段，带图标，四段共 392px，320px 手机上第四段被挤出屏幕且无滚动提示（`warehouse_reachability_test.dart` 基线 8 个失败里占 5 个）。
  - 旧枚举顺序 `overview, locations, catalog, manage`，示意图里器件库在仓位之前。
  - 货架拣货（`UnifiedRoutes.picking`）在 `clients/app/lib` 里只有 `inventory_manage_screen.dart:55` 一个入口，作业格取消后会失联。
  - 器件库页没有可见搜索框：`TextField` 只在 `filter_panel.dart:97`，而 `FilterPanel` 只在 Drawer 里被构建。
- 验收标准：
  - 托盘四格标签与用户写下的四个词逐字一致，顺序一致；`find.text('库存')`、`find.text('作业')` 均找不到。**不以示意图的像素尺寸作为验收依据。**
  - 320 / 360 / 390 / 412px 下四格不需横向滚动（`maxScrollExtent ≤ 0.5`），每格点击区 ≥ 44px。
  - 选中态只画一个环和一个三角；切换选中时任何一格的位置和宽度都不变。
  - 分支顺序与枚举顺序一致（点器件库打开器件库，不是仓位）。
  - 项目格打开占位页，不含任何作业入口。
  - 六个作业入口从器件库页可达，货架拣货可点。
  - 离线页（`/catalog?offline=1`）不出现任何作业入口。
  - 器件库页顶部有搜索框，450ms 防抖，深链 `?query=` 会显示在框里。
  - 器件库页应用栏在 390px 下标题「仓库」完整显示（不被裁成 10px），且「库存操作」按钮在 320/360/390px 下都在屏幕内。
  - 不再有「采购入库」悬浮按钮（它和面板里的「入库」指向同一路由，且不受权限约束）。
- 允许修改目录/接口：
  - `clients/app/lib/features/warehouse/**`、`clients/app/lib/features/unified/**`、`clients/app/test/**`。
  - 未改：server、plugins、web、docs/design 的 tokens/PRINCIPLES/components、任何 releases 产物。
- 业务不变量/依赖：
  - 实验室数量以 Odoo stock.quant/stock.move 为权威；本轮不碰库存逻辑。
  - 六个作业路由仍是顶层全屏路由（`parentNavigatorKey: rootNavigatorKey`），`context.push` 行为不变。
  - 权限规则沿用被移除页面的 `!permissions.known || granted`：`unknown` 保持可点，由服务端裁决。
  - `unified/` 不得反向 import `warehouse/`（`warehouse/` 已 import `unified/`），所以作业面板放在 `unified/widgets/`。
- 负责人/协作者及分工：单人（本会话）。
- 分支/起始commit/源码manifest：
  - 分支 `main`，起始 commit `914a849`。
  - 活跃 client manifest：`maintenance/registry/source-client-1.4.4-30-designtokens-20261204.json`（229 文件）。**本轮改动使其失配，`repo_check` 的 `frozen-source:client` 报 FAIL**，见「未验证项及风险」。
- 环境与凭据获取方式（只写位置，绝不写值）：无。本轮全部为本地 Flutter 单元/组件测试，未连任何服务器。
- 实施步骤：
  1. 托盘：重写 `warehouse_section.dart`（枚举 `overview, catalog, locations, projects`，去掉 `icon` getter）和 `warehouse_section_switcher.dart`（`WarehouseTrayMetrics` / `WarehouseTrayTab` / `_CaretPainter` / 纯文字下拉）。
  2. 路由：`warehouse_routes.dart` 分支重排为 0 库存概览、1 器件库、2 仓位、3 项目；`rootForBranch` 改为从 `warehouseBranches` 推导，不再手写第二份顺序。
  3. 新增 `screens/project_placeholder_screen.dart`（「项目功能开发中」，说明将引入嘉立创交互式 BOM，无按钮）。
  4. 器件库页：`unified_catalog_screen.dart` 应用栏加 `WarehouseOperationsButton`，body 各状态分支外加 `CatalogSearchField`。
  5. 新增 `unified/widgets/warehouse_operations_sheet.dart`（六个入口的底部面板）和 `unified/widgets/catalog_search_field.dart`（与 Drawer 字段共用同一 query，单向同步）。
  6. 应用栏宽度：用户选「把「采购入库」悬浮按钮改掉」后实测发现**它不在应用栏里，删掉不解决标题被裁**。实测每个 action 是 48px `IconButton`，标题可用宽度 = `屏宽 − 92 − 48 × action 数`：390px 下 5 个 action 留 40px（完整），6 个只留 10px。因此把两个应用级设置（服务器与内网加速、关于与更新）收进一个「更多」`PopupMenuButton`，应用栏回到 5 个 action；同时按用户决定删除「采购入库」FAB。
  7. 测试：新增 `warehouse_tray_test.dart`、`warehouse_routes_test.dart`、`catalog_operations_test.dart`、`catalog_search_field_test.dart`、`support/catalog_harness.dart`；删除被完全取代的 `warehouse_shell_test.dart`；修 `widget_test.dart` 与 `warehouse_reachability_test.dart` 里指向旧枚举/旧标签的断言。
- 测试命令、实际结果与退出码：
  - `cd clients/app && flutter test test/features/warehouse/warehouse_tray_test.dart` → `00:01 +27: All tests passed!`
  - `flutter test test/features/warehouse/warehouse_routes_test.dart` → `00:00 +8: All tests passed!`
  - `flutter test test/features/unified/catalog_operations_test.dart` → `00:01 +15: All tests passed!`
  - `flutter test test/features/unified/catalog_search_field_test.dart` → `00:02 +19: All tests passed!`（本轮新增 4 个：标题在 390px 不被裁、两个设置共用「更多」菜单且菜单项 ≥ 44px、选菜单项后菜单关闭并打开对应面板、无「采购入库」FAB）
  - `flutter test`（全量）→ `00:25 +661 ~5 -3`，退出码 1
  - `flutter analyze lib test` → 0 error、0 warning（140 条既有 `info`，退出码 1 仅因 info）
  - `python tools/repo_check.py` → `result: FAIL`，`passed_checks: 64`，唯一 error 是 `frozen-source:client`（7 个文件哈希失配）；另 1 条 warning `known-payload-not-built: production-py312-rebuild`（既有）。
  - **3 个失败全部是改动前就存在的基线失败**，与本轮无关，位于本轮未改的代码：
    - `warehouse_reachability_test.dart: landing page stat row the fifth tile does not sit alone on its own row at 390px`（`StatRow` 五块在 390px 换行成 4+1）
    - `warehouse_reachability_test.dart: item card actions 入库 / 领料 keep a 44px tap target`（`item_card.dart:161-190` 覆盖成 `Size(0, 28)`）
    - `warehouse_reachability_test.dart: item card actions a tap 18px above the 入库 label still opens the receipt flow`
  - 未测试项：真机/真机模拟器上的托盘观感与点按；Windows/Android/Linux 三端构建；生产服务器；EDA 插件。
- 未验证项及风险：
  - **`repo_check` FAIL 未处理**：`frozen-source:client` 要求活跃 manifest 的哈希与源码一致。修法是 `python tools/release.py snapshot --component client --output maintenance/registry/source-client-<新版本>-<日期>.json --activate`，但这是发布登记动作、且会改 `active-sources.json`，需用户授权后再做。`release.py` 拒绝覆盖已有 manifest，旧 manifest 不会被改写。
  - 登录后首页仍有两条互相矛盾的写入：`app_router.dart:63` → `/stock`（库存概览）与 `login_screen.dart:364` → `/catalog`（器件库）。本轮未动，两条路径都仍可用。
  - 卡片上的「圆点 = 库存状态指示」只记在记忆里，未实现（用户选择「保留现有卡片，只加搜索框」）。
  - **框高 2.44em（34px）低于 `minTapTarget`，其依据「参考图就是这个高度」已失效**：用户说明图是示意图。点击区由 44px 槽位兜底，功能无缺陷；框本身是否要做到 44px 高需用户定。
  - **320 / 360px 下标题「仓库」仍被裁到 0px**：这是改动前就有的（原先 5 个 action 时 320px 也是 0px），本轮未修。修它需要动 `LabAppBar`（`leadingWidth` / `titleSpacing`）或再收一个 action，属于超出本轮范围的设计改动。
  - 「更多」菜单在 320 / 360px 下也只占一个 48px 槽位，两个设置各多一次点击。
  - `InventoryManageScreen` 类仍保留但已无路由指向它（`warehouse_routes_test.dart` 断言它仍存在，作为文案来源）。
  - 项目格只是占位页；嘉立创交互式 BOM 未接入（服务端能存 `ibom_html`，但 EDA 插件从不产出它，嘉立创也没有对应扩展 API）。
- 发布文件、hash和回滚点：无新产物，未构建任何客户端。回滚点为 commit `914a849`。
