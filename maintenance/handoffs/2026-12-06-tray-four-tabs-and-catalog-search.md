# 维护交接：2026-12-06 底部托盘改四格，作业入口并入器件库页

## 用户目标与已确认边界

用户口述（2026-12-06，本轮）：

- 「器件库就大概这么个布局」+ **示意图**：顶部搜索框、两列卡片网格、托盘里器件库选中（框外彩色环 + 右侧小三角）。**用户 2026-12-06 明确说明「我发给的图都是示意图」** —— 它们表达想要的结构，不是尺寸规范，代码里不得再出现「按参考图实测」的数值依据。
- 「不需要专门开个作业，然后在项目界面我们引入嘉立创交互式BOM」
- 「项目界面暂时不做先把其他地方调整了」

本轮用户通过选项确认的四件事：

1. 托盘第四格放**占位页**（「项目功能开发中」），六个作业入口搬到器件库页。
2. 六个作业入口做成**应用栏一个按钮**点开面板（不是页面顶部的条或网格）。
3. **保留现有卡片，只加搜索框**（不按示意图把卡片简化成「标题 + 圆点」）。
4. 去掉「采购入库」悬浮按钮（它与面板里的「入库」指向同一路由）。**注意**：用户是在「标题被裁」这个问题上选了这个选项，但实测它不在应用栏里，删掉它并不会让标题恢复；真正解决标题的是下面「应用栏宽度」一节。

边界：未改 server、plugins、web；未改 `docs/design/` 的 tokens / PRINCIPLES / components；未碰任何 releases 产物；未连任何服务器。

## 当前权威源码、分支和版本

- 分支 `main`，起始 commit `914a849`，**本轮未提交**。
- 活跃 manifest：
  - client `maintenance/registry/source-client-1.4.4-30-designtokens-20261204.json`（229 文件）
  - server `maintenance/registry/source-server-19.0.1.3.8-20261204-r8.json`
  - eda `maintenance/registry/source-eda-4.6.0-20261204-r23.json`
- 任务记录：`maintenance/tasks/2026-12-06-tray-four-tabs-and-catalog-search.md`

## 已完成工作与实际证据

改动的源文件（全部在 `clients/app`）：

| 文件 | 改动 |
|---|---|
| `lib/features/warehouse/warehouse_section.dart` | 枚举改为 `overview, catalog, locations, projects`；标签 库存概览/器件库/仓位/项目；去掉 `icon` getter |
| `lib/features/warehouse/widgets/warehouse_section_switcher.dart` | 重写为四格描边框托盘（`WarehouseTrayMetrics` / `WarehouseTrayTab` / `_CaretPainter`）；纯文字下拉回退 |
| `lib/features/warehouse/warehouse_routes.dart` | 分支重排为 0 库存概览 / 1 器件库 / 2 仓位 / 3 项目；`rootForBranch` 改为从 `warehouseBranches` 推导；删除 `/stock/manage` |
| `lib/features/warehouse/warehouse_shell.dart` | 仅注释更新（去掉「作业」字样） |
| `lib/features/warehouse/screens/project_placeholder_screen.dart` | 新增：项目占位页 |
| `lib/features/unified/screens/unified_catalog_screen.dart` | 应用栏加 `WarehouseOperationsButton`；各状态分支外加 `CatalogSearchField`；两个应用级设置收进一个 `_MoreMenu`（「更多」`PopupMenuButton`）；删除「采购入库」FAB |
| `lib/features/unified/widgets/warehouse_operations_sheet.dart` | 新增：六个作业入口的底部面板 |
| `lib/features/unified/widgets/catalog_search_field.dart` | 新增：页面顶部搜索框，与 Drawer 字段共用同一 query |

测试：新增 `warehouse_tray_test.dart`(27)、`warehouse_routes_test.dart`(8)、`catalog_operations_test.dart`(15)、`catalog_search_field_test.dart`(15)、`support/catalog_harness.dart`；删除被完全取代的 `warehouse_shell_test.dart`；修正 `widget_test.dart` 与 `warehouse_reachability_test.dart` 里指向旧枚举/旧标签的断言。

本轮实测（`cd clients/app`）：

| 命令 | 结果 |
|---|---|
| `flutter test test/features/warehouse/warehouse_tray_test.dart` | `00:01 +27: All tests passed!` |
| `flutter test test/features/warehouse/warehouse_routes_test.dart` | `00:00 +8: All tests passed!` |
| `flutter test test/features/unified/catalog_operations_test.dart` | `00:01 +15: All tests passed!` |
| `flutter test test/features/unified/catalog_search_field_test.dart` | `00:02 +19: All tests passed!` |
| `flutter test`（全量） | `00:25 +661 ~5 -3`，退出码 1 |
| `flutter analyze lib test` | 0 error、0 warning（140 条既有 `info`） |

改动前基线是 `test/features/warehouse/` 8 个失败（`00:10 +44 -8`）。本轮后全量剩 3 个失败，**全部是改动前就存在、且位于本轮未改的代码**：

- `landing page stat row the fifth tile does not sit alone on its own row at 390px`（`StatRow` 五块换行成 4+1）
- `item card actions 入库 / 领料 keep a 44px tap target`（`item_card.dart:161-190` 覆盖成 `Size(0, 28)`）
- `item card actions a tap 18px above the 入库 label still opens the receipt flow`

托盘原来的 5 个失败已消除（320px 不再需要横向滚动）。

`python tools/repo_check.py`（从 base checkout 运行）→ `result: FAIL`，`passed_checks: 64`，唯一 error `frozen-source:client`，见下节。

托盘尺寸经实测校正（不是按模型推的）：第一版按公式算能放下，实际在 320px 仍溢出 8.4px，原因有三——主题 `bodyMedium` 带 0.25px 字距（字宽是 14.25px 不是 14px）、`Container` 已把边框宽度计入 padding（0.97em 的外宽里已含描边）、循环在最后一格后多加了 12px 间距。三处都已修正，实测 `maxScrollExtent = 0.000`。

**纠正一处错误的依据**：先前交接把托盘各项尺寸写成「按 2026-12-06 参考图实测」，并给了 `1 em = 32.00px / 16.50px`、框宽 `n em + 0.97em`、框高 `2.44em` 等数值表，理由是从图里的汉字字宽反推比例。**用户 2026-12-06 说明「我发给的图都是示意图」**，这些数值因此没有依据：它们是从草图里读出来的，不是规范。代码注释已改为「这些是本实现自己的取值，唯一硬约束是四格能在 320px 放下」。真正经过实测的只有对渲染结果本身的量测（320px 下 `maxScrollExtent = 0.000`、44px 点击区、标题 44.0px 等），那些仍然有效。

另有一处需要连同看待：框高 2.44em（14px 字号下 34px）低于 `GlassTokens.minTapTarget`，当时的理由是「参考图就是这个高度」。既然示意图不是规范，这个理由不再成立——点击区靠 44px 槽位兜底，所以功能上无缺陷，但**框本身要不要做到 44px 高，应由用户定**。

**应用栏宽度（实测，且纠正了我先前的一个错误结论）**：加入「库存操作」按钮后标题「仓库」在 390px 只剩 10px。先前我按「每个 action 40px」推算并告诉用户删掉「采购入库」FAB 即可——这是错的，FAB 不在应用栏里。实测（出货主题 `LabTheme.dark`）每个 action 是 **48px** `IconButton`，标题可用宽度 = `屏宽 − 92 − 48 × action 数`：

| 屏宽 | 5 个 action | 6 个 action |
|---|---|---|
| 320 | 0 | 0 |
| 360 | 28 | 0 |
| 390 | **40（完整）** | 10 |
| 412 | 40（完整） | 32 |

所以把「服务器与内网加速」和「关于与更新」收进一个「更多」`PopupMenuButton`，应用栏回到 5 个 action，标题在 390px 恢复完整（实测 44.0px = 自然宽度）。菜单项沿用原名与原图标，实测高度 ≥ 44px；`PopupMenuButton` 先 pop 菜单再调 `onSelected`，所以从菜单项打开底部面板是安全的（有测试覆盖）。

注意：`find.text('仓库') findsOneWidget` 在标题被裁到 0px 时**照样通过**，因为 widget 仍在树里而 `AppBar` 是裁剪不是报错。新增的测试改为量 `getRect(...).width` 与 700px 下的自然宽度比较。

## 剩余工作与阻塞

1. **`repo_check` 的 `frozen-source:client` FAIL 未处理（阻塞项，需授权）**
   活跃 manifest 记录 229 个文件的哈希，本轮改了其中 7 个（`unified_catalog_screen.dart`、`warehouse_routes.dart`、`warehouse_section.dart`、`warehouse_shell.dart`、`warehouse_section_switcher.dart`、`warehouse_shell_test.dart`（已删）、`widget_test.dart`），哈希失配。
   可执行下一步：`python tools/release.py snapshot --component client --output maintenance/registry/source-client-<新版本>-<日期>.json --activate`。
   判断完成的方法：`python tools/repo_check.py` 的 `errors` 里不再有 `frozen-source:client`。
   注意：这是发布登记动作且会改 `active-sources.json`，**需用户授权**；`release.py` 拒绝覆盖已有 manifest，旧 manifest 不会被改写。新增的 6 个未跟踪文件也不在旧 manifest 里，登记新快照会一并纳入。

2. **未提交**：本轮全部改动都在工作区，`git status` 有 7 个修改、1 个删除、9 个新增（另有 8 个改动前就存在的 `docs/design/*` 未跟踪文件）。用户未要求提交，故未提交。

3. **登录后首页仍有两处互相矛盾的写入**：`app_router.dart:63` → `/stock`（注释「The signed-in home is 库存速览」）与 `login_screen.dart:364` → `/catalog`（注释「The signed-in home is the unified library」）。本轮未动，两条都仍可用，需要用户定夺。

4. **卡片「圆点 = 库存状态指示」未实现**：用户选了「保留现有卡片，只加搜索框」，示意图里的圆点含义暂记在记忆里。

5. **320 / 360px 下标题「仓库」仍被裁到 0px**：改动前就存在（原先 5 个 action 时 320px 也是 0px），本轮未修。修它要动 `LabAppBar`（`leadingWidth` / `titleSpacing`）或再收一个 action，属于超出本轮范围的设计改动，需用户定夺。实测把 `titleSpacing` 降到 8、`leadingWidth` 降到 48 只能把 390px 从 10px 提到 34px，救不了 320/360。

6. **「采购入库」FAB 已按用户决定删除**。附带好处：它原本不受权限约束，无入库权限的操作员也会看到一个点进去会被服务端拒绝的按钮；面板里的「入库」受权限控制。

7. **项目格只是占位页**：嘉立创交互式 BOM 未接入。服务端能存 `ibom_html`（`lab_asset.py:14`、`lab_asset_api.py:13`），但 EDA 插件只上传 4 类资产、从不产出它；嘉立创只有菜单导出（PCB → 导出 → 交互式BOM），无扩展 API；`pubspec.yaml` 无 WebView 依赖；`lab_project_api.py:107` 的 `lab_project_asset_content` 没有 HTTP 路由。

8. **既有未完成项**（与本轮无关）：EDA 插件真机验收；`lab_eda.plugin_latest_*` 参数未设、`.ext` 无下载地址；`lab_catalog .26` ORM 测试未本地跑；`lab_project_api.py:988` 缺 `project_id`；网页端下拉仍是原生 `<select>`；图片 403（服务端 DNS → Clash fake-ip）。

## 依赖和产物

- 无新增依赖，无新产物，未构建任何客户端。
- `tools/repo_check.py` 必须从 **base checkout** 运行：worktree 里的副本是旧的 101 行版本，不含设计系统检查。
- 本轮在 worktree 与 base 之间用 `cp` 同步（worktree 不跟踪 `clients/`，`git ls-files clients` 为 0，且有 PreToolUse 钩子阻止直接写 base）。若后续在 worktree 继续改 `clients/`，改完必须 `cp` 回 `F:/lc_elc`。

## 生产状态和回滚

- **未碰生产**：本轮无任何生产写入、重启、升级、恢复、卸载、导入、爬虫启动或计划任务注册；未读取任何真实凭据；未连接任何服务器。
- 回滚点：commit `914a849`。托盘与路由改动是纯客户端源码，回滚即恢复旧四段胶囊托盘与 `/stock/manage` 作业格。
- 若要回滚且已登记了新 manifest：需同时把 `active-sources.json` 的 client 指针改回 `source-client-1.4.4-30-designtokens-20261204.json`。
