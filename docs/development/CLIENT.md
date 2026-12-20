# 客户端开发与环境恢复

当前共享源码与本机成品为 `2.0.0+39`，stable 状态见[当前状态](../operations/CURRENT_STATE.md)。
仓位树只在仓位速览请求 `with_tree`，普通作业的库位选择器仍读取内部库位。

## 改哪里

`lib/features/warehouse/` 是登录后的四格外壳（**库存概览 / 器件库 / 仓位 / 项目**）与仓位页面；
`lib/features/unified/` 是统一器件展示、详情、待入库/收/领/还/标签等作业；
`lib/services/lab_api_client.dart` 是业务 API；`odoo_client.dart` 是登录和 HTTP 会话；
`login_memory_store.dart` / `secret_backend.dart` 是安全登录；`providers/auth_provider.dart`
负责状态；`routes` 负责返回/离线访问边界。修改共享源码同时考虑三端行为。

## 登录后的分区外壳

登录落点是 `/stock`（库存概览），不是器件库。四格由 `StatefulShellRoute.indexedStack` 承载，
各自保留页面栈，顺序固定：

| 分区 | 根路径 | 页面 |
|---|---|---|
| 库存概览 | `/stock` | 首屏为“统一扫码卡 → 我的待办 → 库存摘要”（器件数 / 有库存数 / 仓位数 / 实物袋 / 在库数量 + 仓位分布 + 有库存器件） |
| 器件库 | `/catalog` | 原 `UnifiedCatalogScreen`；应用栏「库存操作」面板收纳五个不可由扫码替代的作业入口（入库 / 货架拣货 / 归还 / 标签打印 / 历史追溯） |
| 仓位 | `/stock/locations` | 库位树、库码或路径搜索，以及管理员创建和调整上级；`/stock/locations/:id` 打开实物袋列表 |
| 项目 | `/stock/projects` | 项目列表、详情摘要、缺料/占用与网页 iBOM 入口；原生 2D iBOM 画布已移除，统一由 Web 查看 |

- **不单独设「作业」页签**；原「库存管理」入口已移除，五个不可由扫码替代的作业入口收进器件库应用栏的「库存操作」面板；领料与查详情走统一扫码和快捷归还/借出。
- 切换使用统一玻璃 Dock，图标在上、标签在下，选中高亮片随分区滑动。窄屏底部居中；Windows / Linux 窗口宽度 ≥900 逻辑像素时将顶部 Dock 铺满内容宽度，四项等宽。安卓宽屏沿用顶部紧凑布局。大字号下，宽桌面窗口和窄屏使用下拉切换。
- 作业页（`/receipt`、`/receipt/prepare`、`/issue`、`/pick`、`/return`、`/labels`、`/history`）**仍在根级、全屏 push**，不属于任何分区，深链、扫码 intent 与返回栈不变。
- 再次点击当前分区（如「仓位」）返回该分区根列表，不保留深处的库位内容页。
- 用户提供的参考图只是示意图，不是尺寸规范；不要从参考图量尺寸或写成实测依据。
- `/pick`（货架拣货）对接 `/lab/api/picks/*`：列表只取本人拣货单（`mine: true`），扫袋匹配后必须显式点「确认拣货」才执行真实库存移动；取消只释放 2 小时软预占、不改库存。结果未知时不自动重试，保留同一 `request_key` 由操作员手动重试，服务端回放原结果。
- `/home`、`/products`、`/products/:id` 仍重定向到 `/catalog`：这些旧链接的意思是「给我看器件」，不是「给我看汇总」。
- 数字来源：器件数/有库存数取 `/catalog/search` 的 `total`（一次不带 `stock_only`、一次带）；仓位数与在库数量取 `locations(with_stats:1)` 的 `stock.quant` 合计。客户端不自己累加一页数据来冒充总数。
- 仓位速览读取 `locations(with_stats: true, with_tree: true)`，单节点统计只算本库位，视图祖先用于分组。内容页使用 `/lab/api/inventory/bags`，按 `location_id` 查该分支及子仓位，通过 `next_cursor` 分页，服务端 `limit` 上限为 100。详情和标签仍使用原库位 ID、库码。

### V5：保留独立入口，统一扫码（已随 2.0.0+39 上线）

V5 不合并入库与归还：采购入库（`/receipt/prepare` 等）与独立归还（`/return`）继续保留各自入口和 API。
新增统一扫码入口（`/scan`），支持 `?code=` / `?raw=`，识别 `LABB:` 袋码、`LABL:` 库位码、器件 SN 与立创 C 编号，
首屏展示该袋/器件详情并提供快捷归还与快捷借出；能由扫码当场完成的领料与查详情不再单列重复入口。
库存概览首屏已改为统一扫码卡、我的待办与库存摘要；项目详情保留摘要、缺料/占用与“在网页打开 iBOM”链接。
低库存默认阈值保持 `0` 不变。具体方案见 [V5](../requirements/V5.md)。

## 热敏标签版式（40 × 20 mm）

`lib/services/niimbot_layout.dart` 是纯 Dart 排版，Windows FFI 与 Android 桥接共用同一份几何。
**两种标签用两套版式，不要合并**：

| | 器件追溯标签（`bag`） | 库位标签（`location`） |
|---|---|---|
| 二维码 | 11 mm @ (1,1) | 11 mm @ (1,1) |
| 码下方 | — | **库码**（6 pt，宽度限制在 11 mm 码列内） |
| 右侧列 | 标题 + 最多 4 行正文，自适应字号 | **名称**，17 pt |
| 取值 | `title` 是 SN | 名称取 `名称：` 行；**`title` 是库码，不能当名称用** |

- 库码取自 `payload`（`LABL:K000003` → `K000003`），保证打出来的与二维码编码的是同一个串。
- 适配两遍：先找「放得下且一行不丢」的最大字号，找不到才退到「放得下就行」并如实上报丢弃项。
- `GlassSurface.prominent` 每屏最多一个；正文压在上面只有 1.2:1，**不可读**（`warehouse_contrast_test.dart` 钉住）。

## 玻璃设计系统

1.2.0 源码候选以深色玻璃和荧光绿为默认外观，只改视觉层，保留业务路由、文案、协议和交互语义。`lib/ui/glass/` 是统一实现，`lib/widgets/lab_ui.dart` 保留 `LabTheme`、`LabAppBar`、`LabGlassSurface` 等兼容入口。

- `GlassTokens` 管理深浅色板、圆角、模糊强度与动效；裸 `ThemeData` 按 brightness 回退。
- 只有 `GlassSurface` 创建 `BackdropFilter`。AppBar、抽屉、搜索建议和对话框等浮层使用真实模糊；`GlassPanel` 和滚动卡片默认无模糊，不逐项创建滤镜。
- 主操作沿用 Material `FilledButton` 的统一主题，不为换肤机械替换业务按钮。高亮 accent 背景必须配 `onAccent` 文字；高对比度提高不透明度并关闭模糊，减少动态效果时关闭按压缩放。
- 错误、警告、成功与通知使用 `StatusBanner`，保留图标和文字，不只靠颜色区分。标签 A4 预览及 PDF 保持白底黑字。
- 320/1280 宽、深/浅主题、200% 文本由 widget 测试覆盖；PNG 离屏渲染不等于真机性能、读屏、触控或实体打印验收。

这是 Flutter 对 Liquid Glass 的近似实现：没有原生材质的真实折射、边缘弯折和自适应光照。零新增 pub 依赖，不改变 `--enforce-lockfile --offline` 的依赖闭包。

## 器件库按需抓取

搜索零结果且服务端在 `fetch_suggestion` 中给出可抓取项时，**三个入口**都能当场抓取：整库搜索的空结果页、入库/待入库表单的搜索建议面板（“立即从立创商城抓取”）、以及器件详情页的「刷新资料」（只对带 C 码的卡片显示）。可抓取项有两种：精确 C 码/完整 MPN（直接抓取），以及**规范化后至少 5 个字符且含字母的关键词**（只换候选，选定后才抓取）。

- `CatalogFetchController`（`providers/catalog_fetch_controller.dart`）负责一次请求：`POST /lab/api/catalog/fetch`（`sync` 默认 true，服务端在 15 秒预算内当场抓），非终态才每秒轮询 `fetch_status`（最多 60 次）。`done` 后由页面自己重查：整库搜索走 `CatalogNotifier.refresh()`；入库/待入库重跑建议检索（`CatalogSuggestFieldState.research()`），新行由操作员自己点选，不自动填入；详情页 `ref.invalidate(catalogDetailProvider/catalogRowProvider)`。
- 页面各自持有控制器：整库搜索用 `CatalogNotifier.startFetch(query:, catalogCode:, refresh:)`，入库/待入库/详情各自创建；换查询或销毁时取消轮询，互不影响。
- 「刷新资料」只刷新当前打开的这一个 C 码（`refresh: true` + `catalog_code`）；没有列表级/全库刷新按钮，服务端也没有批量刷新接口。内容未变化时服务端不写库、不 bump revision，面板显示“资料未变化，无需更新。”。
- 关键词候选只来自立创**搜索接口**：`CatalogFetchCandidate` 显示 `name`（立创显示名，如 `TI TLV9001IDBVR`）、品牌、封装和 C 码；服务端在候选阶段不打开中文详情页、不写库。`candidates` 是终态，必须由用户点「选这个」后带 `catalog_code` 重新提交，不能自动取第一条。短关键词（少于 5 字符）、纯数字、名称片段不发请求，也不由客户端自行判断。失败、非电子、待复核、未找到都显示服务端中文原因，状态卡同时带图标与文字，不只靠颜色。
- 抓取只影响器件资料与供应商库存，不创建本地档案、不改实验室库存；离线模式下不出现该按钮。
- 客户端测试 `catalog_fetch_test.dart`（显式 query/refresh、关键词候选、候选名称）、`catalog_suggest_search_test.dart`（零结果按钮只在服务端建议时出现）、`pending_receipt_test.dart`（表单内进度与完成）用 `FakeLabApi` 覆盖，不访问网络。

## 待入库与个人持有

- 待入库状态：待入库（`pending`）/ 已录入（`entered`）/ 已入库（`done`）/ 已取消（`cancelled`）。
- 「确定录入系统」只记录归属人（`owner_id`）和 `entered_at`，**库存仍为 0**；扫码已录入袋走
  `pendingResolve` 显示详情，不得显示为有库存。
- 只有制袋人可见待入库与已录入袋（管理员也看不到别人的），暂不支持转交、不绑定项目。
- 已录入袋可「扫码上架」：入库数量默认初始、可改、可多于初始；只有 `entered` 状态入库才按
  `max(0, 初始 − 实际)` 记个人消耗，入库后保留 `owner_id` / `entered_at`。
- 已录入袋可单独打印；入库确认区不提供打印入口。默认队列同时显示待入库与已录入。
- 打开/刷新待入库列表时，对「（待补全）」行按 C 码自动抓取一次；失败后由操作员手动重试
  （`1.4.8+34` 起；`1.4.7+33` 起点击该行即可抓取补全）。

## 依赖与路径

源码唯一入口是 `src/flutter/`。默认离线 Flutter 在 `dependencies/sdk/<windows或linux>/flutter`；缓存 `dependencies/pub-cache-<host>`。源码锁文件 `pubspec.lock` 提交 Git。Windows/Android 恢复入口 `powershell -File dependencies/restore_client_tools.ps1 -TargetRoot <新工具目录> -AndroidProject src/flutter -Verify`；已知原包布局在 [dependencies/README](../../dependencies/README.md)。

恢复脚本产生的Flutter可用 `--flutter <工具目录>/flutter`，JDK/Android分别用--jdk和--android-sdk传给build_client.py。脚本只改子进程环境，不全局改PATH。`--online`允许pubget联网；默认offline和enforce-lockfile，失败应查日志而不是抹掉锁重新解析。

Linux 在开发机按 [Linux 指南](LINUX.md) 恢复原生构建依赖、`flutter_linux_3.47.7-stable.tar.xz` 与 pub 缓存。`build_client.py` 另提供 `--pdfium-dir` / `--pkg-config-path`，用于显式传入离线 Pdfium 与 sysroot 的 pkg-config 目录，不依赖旧工作树绝对路径。当前 EDA 4.x 在构建阶段使用 Node，安装扩展时没有 Node 或本机网桥依赖。

## 隔离构建与验收

build_client.py以脚本自身推导仓库根，复制源码到local/build/client-<平台>-<时间>/source，写独立日志和results.json；最多2个原生并行job。不会覆盖已发布文件。仅适配普通可用本机工具链，portable VS及旧WSL私有sysroot需要对应环境适配，历史配方可参考但不能盲跑旧绝对路径。

先dry-run核对计划，再实际--test。客户端测试必须记录非零数量；实体打印/扫码和OS安全存储按平台区分，没有执行就记未验证。Android必须核对最终APK公开证书，匹配local/private受控key；不允许自动生成新签名。

Windows 原生构建的三个已知前提（2026-11-08 实测）：

1. **pdfium 离线包**：`printing` 插件默认从 GitHub release 下载 pdfium，国内网络不可达。传 `--pdfium-archive dependencies/windows/pdfium-win-x64-5200.tgz`（或设置 `PDFIUM_LOCAL_ARCHIVE`）；`build_client.py` 也会自动识别该默认载荷。插件 CMake 会直接解压、跳过 ExternalProject；不要在 URL 里写 `file:///`，Windows 上会被解析成 `/F:/…`。
2. **短工作根**：MSBuild 的 tlog 路径会超过 260 字符（`FTK1011`）。用 `--work-root` 指一个短目录（如 `C:/lcw`），产物再拷回 `local/build/`；默认仍是 `local/build`。
3. **ATL**：`flutter_secure_storage_windows` 引用了 `atlstr.h` 与 `CA2W/CW2A`，需要 VS 的「C++ ATL for v143」组件；未安装时只能在本机 pub 缓存副本里用 Win32 转换替换（仅本机补丁，不入 Git）。

2026-12-16 目录迁移后，已从 `src/flutter/` 用 `tools/build_client.py` 在本机完成 Windows 与 Android 构建、在 WSL 完成 Linux 构建；产物写入新的时间戳工作根，未覆盖正式发布包。这些属于迁移验证构建，不自动成为新发布或设备验收；具体证据和未验项见[当前状态](../operations/CURRENT_STATE.md)与目录迁移交接。

## 原实际WSL工具已归档

原Android的Linux JDK/SDK/Flutter/pubcache/Gradle wrapper及模块缓存、Linux sysroot/Pdfium和私有适配bin已只读导出为dependencies/wsl-build-tools/wsl-build-tools-20261019.tar.gz（约4.4GB），SHA和成员原路径在maintenance/registry/wsl-toolchain.json。签名、代理gradle.properties、运行锁/日志不包含。可在WSL新私有目录解包，用明确路径传给构建入口；历史adapter中可能残留原绝对路径，应先按新解包根调整，不能冒称解包即实机验收通过。
