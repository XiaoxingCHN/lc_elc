# Flutter 客户端 UI 审查（2026-12-05）

对象：`clients/app`（Flutter 3.47.7 / Dart 3.13.5，版本 1.4.4+30）

## 这份审查是怎么得出的

四名独立审查者各带一个视角只读源码（第一眼印象 / token 执行 / 交互状态 / 跨界面一致性），
共提出 45 条发现；再由一名核查者逐条打开 `file:line` 验证。

| | 数量 |
|---|---|
| 原始发现 | 45 |
| 核查后存活 | 41（CONFIRMED 20 / PARTLY_WRONG 21） |
| 核查丢弃 | 4 |
| 存活中 major | 10 |
| 存活中 minor | 24 |
| 存活中 nit | 7 |

**核查丢弃的 4 条**都是「把有意为之当缺陷」或「把浅色主题才会出现的问题当现行 bug」：

- GlassPanel 与 Material Card 混排 —— `blurCard: 0` 是 `glass_tokens.dart:184-186` 明确记录的设计决定
- 落地页没有搜索入口 —— `stock_overview_screen.dart:19-21` 写明这一页刻意不是第二个器件库
- `colorScheme.primary` 的 23 处在浅色下 1.15:1 —— `main.dart:57` 硬锁 `ThemeMode.dark`，用户到不了浅色
- `showDialog` 依赖 Material 默认 Esc —— 核查者读 `routes.dart:1198` 确认 Esc 绑定在 `_ModalScope` 上，是有效的

**下面标「实测」的数字**是在真实窗口尺寸（`tester.view.physicalSize`）下用 Flutter 布局量出来的，
不是读源码推算。审查过程中有两个探针曾给出错误结论（`SizedBox` 没有约束到内部 `LayoutBuilder`、
外层 `MediaQuery` 被 `MaterialApp` 覆盖），都因读到 768px 视口而被守卫断言判为作废后重测。

---

## 一、blocker 级（现在就看不清 / 点不到）

核查后**没有** blocker。但有三条 major 属于「用户现在就会遇到」，按伤害排序如下。

### 1. 底部导航第四个分区在所有主流手机上被推出屏幕

**实测**（`warehouse_section_switcher.dart` + `glass_controls.dart`）：

| 屏宽 | 可视区 | 横向溢出 | 第四个「作业」 |
|---|---|---|---|
| 320px | 288px | 104px | 看不见 |
| 360px | 328px | 64px | 看不见 |
| 390px | 358px | 34px | 看不见 |
| 412px | 380px | 12px | 看不见 |

四个分段合计 392px（95+95+109+95）。根因有两层：

- `glass_controls.dart:339` 的 `minWidth: 88`
- `warehouse_section.dart:29` 的 `catalog` 返回 `'器件库'` 三个字，而同文件 `:20-21` 的注释写
  「Two characters each so four fit a 320 px phone」——**注释与代码不符**

没有箭头或渐隐提示说它能滑，触屏上 tooltip 也不出现。

**修法（已实测验证 7 种组合）**：

| 方案 | 320 | 360 | 390 | 412 | 分段高 |
|---|---|---|---|---|---|
| 现状（横排 88 / 高 36） | ✗ 溢出 69 | ✗ 溢出 29 | ✓ | ✓ | 36px |
| 只降 `minWidth` 到 72 | ✗ 溢出 40 | ✓ | ✓ | ✓ | 44px |
| 只改竖排 | ✗ 溢出 64 | ✗ 溢出 24 | ✓ | ✓ | 56px |
| **竖排 + `minWidth: 72`** | **✓** | **✓** | **✓** | **✓** | **56px** |

只有最后一种在 320px 上也放得下。分段高 56px 同时解决了第 3 条。

### 2. `colorScheme.outline` 被当文字色用，11 处，只有 2.19:1

**实测**：`colorScheme.outline` = `hairlineStrong` `0x42F2F4EE`，合成到卡片底 `#0F1115` 上是
`#4A4C4D` → **2.19:1**（WCAG AA 要求 4.5:1）。

11 处**全部**是前景（文字/图标），没有一处是边框——边框用的都是 `outlineVariant`：

| 位置 | 用途 | 字号 |
|---|---|---|
| `item_card.dart:120` | 离线提示文字 | labelSmall 11 |
| `item_card.dart:130` | 库存图标 | 14 |
| `item_card.dart:143` | 「内部无库存」文字 | labelMedium 12 |
| `item_card.dart:158` | 商城现货数字 | labelSmall 11 |
| `item_card.dart:278` | 列表模式同上 | labelMedium 12 |
| `unified_item_detail_screen.dart:792` | `_Metric` 的 muted 值 | titleMedium 16 w700 |
| `unified_item_detail_screen.dart:809` | 「仅供参考」副标题 | **9** |
| `media_view.dart:58` | 图片占位图标 | 30 |
| `media_view.dart:72` | 「来源：已采集资料未提供图片」 | **9** |
| `return_screen.dart:216` | 「未还 N」 | labelMedium 12 |
| `status_views.dart:112` | 空态图标 | 48 |

其中 `:809` 和 `media_view.dart:72` 是 9px 字配 2.19:1，基本不可读。

**修法**：11 处换成 `GlassTokens.ofContext(context).palette.muted`（`#9AA199`，实测 **7.14:1**）。
改完 `colorScheme.outline` 就只剩描边用途，与它在 `glass_theme.dart:46` 的定义语义一致。

### 3. 点击区低于自己声明的 44px

`GlassTokens.minTapTarget` 声明 44（`glass_tokens.dart:210`、`:224`），实现有两处没遵守：

**器件卡片「入库/领料」= 28px**（`item_card.dart:173`、`:184` 的 `minimumSize: Size(0, 28)`
+ `:174`、`:185` 的 `tapTargetSize: shrinkWrap`）。实测：点文字中心能触发，点上方 18px 点不中。
`glass_theme.dart:178-184` 的 `textButtonTheme` 本来设了 `minimumSize: Size(44, 44)`，
被 `styleFrom` 局部覆盖掉了。同一功能在列表模式（`ItemListTile:285-295`）用的是标准 `IconButton`（48×48），
所以切到列表点得准、切回网格点不准。

**底部导航分段 = 36px**（`glass_controls.dart:281` 的 `minHeight: tokens.minTapTarget - 8`）。
实测更糟：整个导航栏是一个 `328×36` 的手势盒，点偏 18px 会**切到错误的分区**，而不是没反应。

**修法**：删掉 `item_card.dart` 的两处覆盖；`glass_controls.dart:281` 改成 `tokens.minTapTarget`。
后者与第 1 条的竖排方案一起改，一步到位。

---

## 二、major 级（明显不一致 / 明显难看）

### 4. 19 个 `ErrorView` 里只有 3 个传了 `code`，16 处丢了中文恢复指引

**计数纠正**：核查者写「17 个调用点 / 14 处没传」，实际是 **19 个 / 16 处没传**。

`ErrorView._hintFor`（`status_views.dart:69-85`）有一整套 code→中文指引：

- `NETWORK_ERROR` / `TRANSPORT_ERROR` → 「请检查网络连接和服务器地址；恢复后点「重试」即可，**已输入的内容不会丢失**」
- `SESSION_INVALID` / `NOT_AUTHENTICATED` → 「登录状态已失效，请重新登录后继续」
- `ACCESS_DENIED` / `PERMISSION_DENIED` → 「当前账号没有该操作的权限，请联系库存管理员」
- `CONFLICT` → 「服务端检测到重复或冲突数据，请刷新后重试」

传了的只有 3 处：`history_screen.dart:196`、`unified_catalog_screen.dart:264`、
`location_contents_screen.dart:125`。

没传的 16 处里，**6 个是库存写入路径**：`issue_screen.dart:279`/`:319`、`receipt_screen.dart:418`、
`return_screen.dart:149`、`picking_screen.dart:474`/`:522`。断网时这些页面只显示服务器原文，
没有「已输入的内容不会丢失」这句承诺。

**修法**：照抄 `location_contents_screen.dart:121-131` 的 `_error` + `_errorCode` 双字段模式，
在 provider 侧把 code 一起存下来。

### 5. 「区块容器 + 区块标题」有 4 套互不共享的实现

| 位置 | 实现 | 圆角 | 内边距 | 卡片间距 | 描边 |
|---|---|---|---|---|---|
| `pending_receipt_screen.dart:618-629` | 私有 `_section()` | 16 | 20 | 20 | 无（覆盖了 cardTheme） |
| `unified_item_detail_screen.dart:739-769` | 私有 `_Section` 类 | 22 | 12 | 8 | 有 |
| `stock_overview_screen.dart:64` / `:109` | `GlassPanel` | 24 | 16 | 12 | 有 + 投影 |
| `location_contents_screen.dart:228` | `GlassPanel` | 24 | 16 | — | 有 + 投影 |

前两套**互不共享**，各自写一遍「Card + Padding + 标题」；后两套用同一个 `GlassPanel`。
问题是四套的圆角（16 / 22 / 24）、内边距（20 / 12 / 16）、间距（20 / 8 / 12）都不一样，
所以用户从库存速览切到器件详情再进采购入库，同一个「一块内容」的长相变了三次。

**修法**：在 `lib/ui/glass/` 加一个 `GlassSection({title, child, trailing})`，四处收敛到它。

### 6. 提示条有 6 种写法，同一个「加载失败」四种长相

- `StatusBanner`（`status_banner.dart`）：带 12% 底色 + 圆角框 + 同色图标 + `onSurface` 文字
- `StatusBannerInline`（`location_contents_screen.dart:282-297`）：只有一行小红字，无底色无框
- `_InlineError`（`filter_panel.dart:390-404`）：图标红、**文字是 `p.muted` 不是红**
- `_Banner`（`login_screen.dart:709-730`）：与 StatusBanner 参数一致，但正文用硬编码 `fontSize: 12`
- `camera_scan_screen.dart:155-161`：`Container` 手写
- 12 处裸 `Text(color: error)`

**修法**：删掉三个私有类，三处调用点改用 `StatusBanner`。

### 7. 危险动作按钮有 4 种配色，危险等级与视觉权重不对应

- `pending_receipt_screen.dart:584-593`「取消此袋」：两个按钮都是 `TextButton`，看不出哪个危险
- `login_screen.dart:340-350`「清除记住的全部账号」：三个控件里夹着一个**无关的 `ClientUpdateButton()`**
  （`:341`），而「清除」是荧光绿实心 `FilledButton` —— 危险动作被涂成最醒目的颜色

**修法**：加一个 `showGlassConfirm({danger: true})`，danger 时确认按钮用 `palette.danger`；
把 `ClientUpdateButton` 从确认弹窗里移出去。

### 8. 同一个「内部库存」在 5 个界面有 5 种写法

| 界面 | 写法 |
|---|---|
| `ItemCard`（`item_card.dart:136-137`） | 「内部库存 N」labelMedium+w700+primary，第二行单独放商城现货 |
| `ItemListTile`（`:266-268`） | 挤成一行「C12345 · 含立创资料 · 内部 N · 立创现货 N」——**两个数字并排，分不出哪个是实验室的** |
| 详情页（`unified_item_detail_screen.dart:237`） | 「实验室内部库存」 |
| 搜索建议（`catalog_suggest_search.dart:150-151`） | 「本地库存 N」/「本地无库存」 |
| 选件弹窗（`item_picker.dart:326`） | 「内部库存 N」/「内部无库存」 |

同一个数字在五个界面用了五种措辞：内部库存 / 内部 / 实验室内部库存 / 本地库存。
另有两处把它写进了句子：`inventory_providers.dart:553`「该器件内部库存 N」、
`issue_screen.dart:404`「内部库存为 0 或尚未入库」——这两处措辞正确，可以作为统一口径的参照。

**修法**：在 `unified_item.dart` 加 `labStockLabel` / `mallStockLabel` 两个 getter，五处调用点统一。

---

## 三、minor 级（24 条，摘要）

**第一眼印象**

- 五个数字同级平铺，没有主数字。`highlight` 不是「强调」而是「> 0 就变荧光绿」
  （`stat_tile.dart:35-37`），所以颜色随数据状态跳变
- 落地页上区块标题 / StatTile 标签 / 数值**三层全是同一个 `#F2F4EE`**：
  `labelSmall` 从未被 `glass_theme` 覆盖颜色，`apply(bodyColor: p.text)` 给它正文亮白；
  标题 14sp w500 vs 正文 14sp w400，只靠 100 字重区分
- StatRow 在 390px 及以上会把第五个 tile 挤成孤行（带副标题的那个宽 184px，
  第一行四个只占 234px）；320px 下是 3 行
- 玻璃面板 28px 模糊阴影落在 12px 间隙里（只有速览那两块 GlassPanel 受影响，网格卡片是
  `Card` elevation 0，没有阴影）
- 落地页底部脚注与卡片副标题用完全相同的 `labelSmall + onSurfaceVariant` 表达式

**token 执行**

- `inputDecorationTheme` 缺 `disabledBorder`，禁用态输入框回落成 4px 圆角，边线比可用态**亮 1.5 倍**
  （禁用 `#646666` 3.32:1 vs 可用 `#484A4B` 2.15:1）
- 屏幕左边距 6 种值并存，`tokens.padScreen` 零调用点
- 宽屏器件库分类侧栏底色与 backdrop 只差 **1.01:1**，等于没有表面
- `GlassPalette.warning` / `success` 全仓零读取；`StatusBanner` 的 warning 与 notice 共用
  `scheme.tertiary`，只靠图标区分
- 字体 9px / 10px 低于 textTheme 最小层级 `labelSmall`(11)，共 3 处
- 硬编码圆角 7 种取值，`12` 出现 9 次却不在 token 里
- `LabTheme.background` 含一个 `GlassPalette` 里不存在的颜色 `#0A1410`，会与真实背景漂移

**交互状态**

- 「更改上级」是隐藏的长按手势，界面上没有任何提示
- 入库/领料/归还的 `TextField` 全部没有 `onSubmitted`，最后一个字段按 Enter 没反应
- 入库/领料/归还的 inline 错误只显示服务器原文，没有针对「结果未知」的统一处理，
  与拣货单的做法不一致
- 采购入库页搜索防抖会闪一条全宽进度条，主确认按钮没有 spinner
- 「该拣货单没有明细」是唯一既没 subtitle 也没 action 的空态
- 标签打印页同一屏两种 `StatusBanner` 密度，主路径错误用的是小号

**跨界面一致性**

- 数量格式化函数被逐字复制 7 份；Bag 数量在四个页面用四种标签
- 三个整屏文件是死代码（`home_screen.dart` 等），`/home` 已在 `app_router.dart:108-119` 重定向
- 响应式有 4 个宽度阈值（900 / 900 / 720 / ?）+ 5 个互不相同的 `maxWidth`，没有一处集中定义
- 「操作已完成」卡片在三个页面抄了三遍，底色用的是 `fromSeed` 派生值而非 token

---

## 四、nit（7 条）

- 器件库 footer 的 22px 转圈与其它三处 footer 的 20px 不一致
- `GlassButton` / `GlassIconButton` / `GlassSheetSurface` 零调用点
- `NavCard` 的 `InkWell` 22px 圆角包着 24px 的 `GlassPanel`
- 登录页 `_Banner` 与 `status_banner.dart` 是逐字相同的实现，只差硬编码的 12px
- 卡片间距有 6/8/10/12/20 五种取值
- 三个死屏
- 其它

---

## 五、我实测否掉的三条（审查者报错，核查者已纠正）

| 说法 | 实测 |
|---|---|
| 器件卡片内容被挤出 268px 格子，按钮看不见 | **不成立**。六种真实数据组合实测，超出 0/0/6/0/0/0px。只有三行标签同时出现时超出 6px |
| 360px 下五个 StatTile 排成 2+2+1 | **不成立**。360px 是 3+2；**390px 才是 4+1 孤行** |
| 玻璃面板阴影在网格卡片间画出一条**灰带** | **不成立**。阴影是 `0x52000000` 叠在 `#070809` 上 → `#050506`，只能更黑，不可能更亮；网格卡片是 `Card` elevation 0，根本没有阴影 |

---

## 六、已钉住的测试

`clients/app/test/features/warehouse/warehouse_reachability_test.dart`（新增，未提交）
把第 1、3 条和孤行问题写成永久断言，跑出 **8 失败 1 通过**：

| 测试 | 结果 |
|---|---|
| 四个宽度 × 「四个分区都放得下」 | 4 失败 |
| 「上方 18px 不应切换分区」 | 失败（实际切换了） |
| 「第五个 tile 不该孤行」@390px | 失败 |
| 「入库/领料 保持 44px」 | 失败（实际 28px） |
| 「上方 18px 应能点中」 | 失败 |
| 「`minTapTarget` 声明为 44」 | 通过（声明没错，错的是实现） |

现有 `ui_layout_test.dart` 只断言 `takeException() == null`，这三类问题**一个都不会抛异常**，
所以它抓不到任何一条。

---

## 七、两件必须说清的事

**浅色主题的问题现在看不见。** `main.dart:57` 硬锁 `themeMode: ThemeMode.dark`，全仓无切换入口。
`features` 下 23 处 `colorScheme.primary`（其中 15 处当前景色）在深色下与 `accentInk` 同为
`#C9FF3F`（16.07:1），全部安全；一旦放开浅色，会同时炸 15 个点。

**`blurCard: 0` 是有意为之。** `glass_tokens.dart:184-186` 写明「每个列表项挂 `BackdropFilter`
是唯一会让玻璃滚动卡顿的事」。所以 GlassPanel 与 Card 的实际差异只有底色（`#202122` 渐变 vs
`#0F1115`）、投影（有 vs `elevation: 0`）和圆角（24 vs 22），比清点数据显示的小得多。
