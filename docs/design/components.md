# 组件规范

三端共用的组件定义。每个组件写清：**结构**、**状态**、**反例**（真实发生过的）。
色板与数值一律引用 [tokens.json](tokens.json) 的语义名，不写具体色值。

已有的组件实现位置见 `inventory-*.json` 的 `components` 段（带 `file:line`）。
「三端差异」一栏写明当前各端是否已统一；未统一的列在 [PRINCIPLES.md](PRINCIPLES.md) 的「已知偏离」。

---

## Dropdown（下拉）

**用途**：从一组互斥选项里选一个。

**结构**

- 触发器：`<button>` + 当前值文字 + `▾` 指示符；`aria-haspopup="listbox"`、`aria-expanded`
- 列表：`position: fixed`，挂到 `document.body`（**不要**挂在面板内，面板的 `overflow` 会裁掉它）
- 每项 `<button role="option">`，当前项 `is-selected` + `aria-selected="true"`
- 底色 `elevation.dropdown-bg`（约 90% 不透明）+ `backdrop-filter: blur(20px) saturate(150%)`
  + `box-shadow` + 一条高光内边

**行为**

- 打开：点触发器；自动聚焦当前项
- 关闭：选一项 / 点列表外 / `Esc` / 页面滚动 / 窗口缩放
- 位置：默认在触发器下方；下方空间不足时翻到上方；左右不超出视口
- 宽度：`max(触发器宽度, 160px)`

**反例**

| 反例 | 后果 | 正确做法 |
|---|---|---|
| 用原生 `<select>` | EDA 内嵌 Chromium 里弹层是白底 + 浅灰字，`color-scheme: dark` 无效 | 一律自绘 |
| `background: var(--x)` 但 `--x` 未定义 | 浏览器丢掉整条声明 → **整块透明**，下面的文字透出来 | 先定义再引用 |
| 列表挂在面板内 | 被 `overflow` 裁掉 | `position: fixed` + 挂 body |
| 用面板的 `glass-fill` 当底色 | 深色 0.10 / 浅色 0.62，叠在正文上读不清 | 用 `dropdown-bg` |

**三端差异**：插件已全部自绘（`dropdown()` / `selectBox()`）；网页端 `team.css` 的 `select` **仍是原生**，待补。

---

## Bottom Dock / 分区切换（客户端）

**用途**：登录后在四个顶层分区之间切换（库存概览 / 器件库 / 仓位 / 项目）。

**结构**

- 整个切换器是一个统一的玻璃胶囊容器；每项为图标在上、标签在下。
- 选中态用一块透明高亮片在各项之间滑动表示；不使用旧的四分体框，也不画小三角。
- 窄屏在底部居中。Windows / Linux 的宽窗口（≥900 逻辑像素）使用全宽顶部 Dock，左右与正文对齐，四项等宽；其他宽屏布局沿用左侧紧凑 Dock。大字号下，宽桌面窗口和窄屏均使用下拉切换。

**规则**

- 四格顺序固定为库存概览、器件库、仓位、项目；再次点击当前分区回到该分区根页面。
- 作业页（入库 / 领料 / 货架拣货 / 归还 / 标签打印 / 历史追溯）不占独立页签，
  由器件库应用栏的「库存操作」面板进入，仍以根级全屏路由打开。
- 底部 Dock 容器必须按内容高度收缩（`Row` + `Flexible`，不要用会撑满可用高度的 `Align`）。
  曾因此把 Dock 画到屏幕中部并把正文压成零高度，在 `1.4.10+36` 修复。
- 用户提供的参考图只是示意图，不作为尺寸测量依据；几何值以源码和 [tokens.json](tokens.json) 为准。

**实现**：`src/flutter/lib/features/warehouse/widgets/warehouse_section_switcher.dart`、
`warehouse_shell.dart`、`warehouse_section.dart`。

---

## Web Shell / 器件网格（网页端）

**用途**：网页端登录后的整站外壳（顶部账号栏 + 左侧主导航 + 内容主区）与器件检索卡片网格。

**结构**

- 外壳宽度：`min(layout.wrap, 100% - layout.gutter * 2)`，页眉、主区和桌面/窄屏外壳共用同一公式。
- 桌面（≥1024px）：左侧主导航 `clamp(200px, 13vw, 236px)` + 内容区；导航与内容间距
  `clamp(20px, 2vw, 32px)`。窄屏（≤1023px）导航收为抽屉，内容主区占满外壳宽度。
- 器件检索（≥900px）：分类侧栏 `clamp(220px, 18vw, 264px)` + 结果区，间距
  `clamp(16px, 1.8vw, 24px)`；结果卡片网格为
  `repeat(auto-fill, minmax(220px, 1fr))`。
- 手机（≤560px）：安全边距 16px，卡片单列并切换为 88px 缩略图横向信息行。
- 库存概览（导航位于「仓库」前）：使用与客户端相同的 5 项统计——器件种类、有库存器件、
  仓位数、实物袋数、按 `stock.quant` 合计的在库数量；下方为仓位分布（前 5）与有库存器件（前 10）。
  统计卡 `repeat(auto-fit, minmax(min(100%, 176px), 1fr))`；面板宽屏两栏、≤900px 单栏；
  器件列表 `repeat(auto-fill, minmax(min(100%, 260px), 1fr))`；≤560px 统计卡两列、缩略图 48px。
- 检索栏冻结（≥900px）：`.lc-searchbar` 作为检索网格首行，`position: sticky` 在顶栏下方；
  JS 根据真实渲染高度写 `--lc-header-h` 与 `--lc-search-h`，分类侧栏从搜索栏下方继续 stick。
  ≤899px 搜索栏取消 sticky，恢复普通文档流。
- 两阶段加载：首屏仅请求有库存器件（`stock_only: true`）；「加载更多」先翻完有库存游标，
  再切换「加载更多无库存」（`without_stock: true`）。两个游标分开保存；勾选「只看有库存」时
  永不请求无库存。结果区元信息分别显示总数、有库存数与已显示数。

**规则**

- 不要恢复 `1180px` 的固定内容宽度，也不要在某个断点为页眉或主区单独写
  `width: calc(100% - Npx)`；宽度差异由 `layout.gutter` 和外壳公式统一控制。
- 主导航、分类侧栏只设上下限，不在宽屏继续随比例无限拉宽；卡片列数由网格自动计算，
  不要为特定屏宽写死 `repeat(N, ...)`。
- ≤1023px 时 `.lc-content .lc-main` 必须为 `width: 100%` 且 `margin-inline: 0`，
  避免外壳与 main 各自扣一次边距。
- 冻结检索栏不要写死顶栏高度；顶栏因字号/换行变高时偏移量必须跟随。
- 库存概览的器件与仓位数据必须来自服务器权威查询（`search_unified` 与
  `lab_locations(with_stats=True)`），不能在页面把供应商库存或缓存袋数量算进实验室库存。

**反例**

- 旧版 `--lc-wrap: 1180px` 在 2560px 屏幕上只使用约一半宽度，且 236px 导航 + 264px 分类栏
  把结果区压到只能排两列，造成两侧大块空白。
- 旧版 ≤375px 单独把页眉/主区改为 `calc(100% - 24px)`，与 16px 安全边距 token 冲突，
  并使外壳和主区边距不一致。
- 若把冻结搜索栏限制成固定 `top: 72px`，顶栏实际高度变化后会与搜索栏重叠或留缝；
  应使用实测的 `--lc-header-h` / `--lc-search-h`。
- 一次性把有库存和无库存混在同一页首屏会重新引入无库存噪声；无库存必须由用户点击
  「加载更多」后才进入结果。

**实现与契约**：`src/odoo/addons/lab_team_web/static/src/css/team.css`、
`tests/test_adaptive_layout_contract.py`；token 见 `tokens.json` 的 `layout.wrap` /
`layout.gutter`。

---

## Button（按钮）

**变体**

| 变体 | 底色 | 文字 | 用途 |
|---|---|---|---|
| primary | `accent-fill` | `on-accent` | 每个区块最多一个 |
| secondary | `glass` / `panel` | `text` | 其余动作 |
| ghost | 透明 | `text` | 头部、工具条 |
| danger | `danger` | 白 | 删除、放弃未决操作 |

**状态**：default / hover（`accent-hover`）/ focus-visible（2px `accent-ink` 描边）/ disabled（0.55 不透明 + `not-allowed`）/ loading（文字换成「…中」并 `disabled`）

**规则**

- 最小点击区 44×44px
- **primary 的文字必须是 `on-accent`（深色）**。白字压在荧光绿上只有 1.18:1
- disabled 按钮要能解释自己为什么禁用（`disabledReason` 之类），不要只置灰

**反例**：作业卡曾用正文色压在强调色填充上，1.21:1 不可读（Flutter 已有测试钉住这条）。

---

## Stat（统计卡）

**用途**：一个数字 + 一个标签，用于概览。

**结构**：数字（`font-size.xl` / `weight.bold`）+ 标签（`muted`、`font-size.sm`）+ 可选副标题

**规则**

- **数字为 0 时必须能区分「真的是 0」和「没数据」**。没数据用 `—`，不要用 0
- 统计口径要写在标签或副标题里。例：「BOM 行数」只数有立创编号的行——这个口径曾让整块板
  无编号时六个数字全是 0，看起来像没读到。修法是并列显示「无 C 编号」，并让「需求总数」包含它们
- 单位不同不能直接相加；混合单位要标注「混合单位」

**反例**：插件 4.5.1 之前「BOM 行数」只统计有 C 编号的行，整块板无编号时显示 0。

---

## Table（数据表）

**结构**：`<table>` + `<thead>` + `<tbody>`；数字列右对齐并 `font-variant-numeric: tabular-nums`

**规则**

- 窄屏（≤ `layout.breakpoint-mobile`）转卡片：**用同一套转换规则**，不要每个页面各写一套
- 复选框点击区统一：`<td class="cell-check"><label class="check check-cell">`，框 20px、label 44×44
- 空态 / 加载 / 错误用共享的状态区组件，不要每页自己写

**反例**（清点发现）：网页端有三种复选框点击区写法、两套窄屏转卡片策略，
两套都没覆盖入库域。

---

## Notice / Banner（提示条）

**语义四档**（不自造第五个）：

| tone | 色 | 用途 |
|---|---|---|
| `info` | `accent-soft` + `accent-ink` | 一般信息、口径说明 |
| `success` | `success` | 完成、库存充足 |
| `warning` | `warning` | 库存偏低、待确认、部分失败 |
| `danger` | `danger` | 错误、缺料、不可用 |

**规则**

- 同一语义在三端同名同义。插件曾把「错误」叫成 `.toast.error` / `.chip.danger` / `.notice.danger` 三种
- 每个 tone 必须有**图标**，不能只靠颜色区分（色觉障碍友好）
- 提示条里不要放可点击的危险动作；要放就给确认

**反例**：Flutter 的 `StatusTone.warning` 与 `notice` 共用 `scheme.tertiary`，只靠图标区分——
两个语义共用一色，后续加第三档会撞车。

---

## Loading（加载）

**规则**：**一个**共享的 loading 组件，不要每处手写。

- 整页 / 整块：`LoadingView`（居中 spinner + 文案）
- 行内：`LinearProgressIndicator` 贴在容器顶部
- 按钮：文字换成「…中」+ `disabled`
- 表格：保留表头，body 换成骨架行

**反例**（清点发现）：Flutter 有 6 种 loading 处理，没有规则说何时用哪种。

---

## PendingLock（未决操作锁）

**用途**：一次提交的结果未知（超时、网络断开），必须让用户看到并能安全重试。

**结构**：标题「有一笔出库结果未知」+ 说明（可能已生效也可能没有）+ 三个动作

1. **原样重试（同一请求号）** —— 复用 request_key，服务端按幂等键返回原结果
2. **复制请求号** —— 人工核对用
3. **核对后放弃** —— 明确告知「请先核对 Odoo 记录」

**规则**

- 锁**不能**被重新扫描、换范围、关闭面板清除——它带着 request_key
- 三个动作的文案三端一致，不要各自手写

**反例**（清点发现）：插件有三个结构完全相同的未决横幅（`pendingOutboundBanner` /
`pendingPickBanner` / `pendingRequisitionBanner`），文案各自手写。

---

## Card / Panel（卡片与面板）

**规则**

- 底色 `panel`，圆角 `radius.md`，内边距 `space.4`
- 玻璃面板：底色 `glass-fill` + `backdrop-filter: blur(elevation.blur)` + `glass-edge` 高光内边
- **区块标题统一一种写法**。清点发现网页端有两套（`.lc-section` / `.lc-panel-head`），
  Flutter 有三种
- 「卡片 + 左侧强调色条」在网页端有三个实现（`.lc-issue-metric` / `.lc-req-state` /
  `.lc-material-picked`），应收敛成一个

---

## EmptyState（空态）

**规则**

- 说明**为什么**空，以及下一步做什么
- 有引导条件时给进度（例：「导入 0/10 个元器件」）+ 就地按钮
- 权限不足与「没有数据」是两种状态，不要共用一个文案

**反例**：功能地图把「没有独立项目页」写成现状，实际页面在同一提交里就存在了——
空态文案与文档一样，**写之前先查源码**。

---

## Modal / Dialog（对话框）

**规则**

- 底色 `panel-strong`（不透明），投影 `elevation.shadow`
- 必须有 `Esc` 关闭与明确的取消按钮
- 危险动作要二次确认

**三端差异**：Flutter 有 5 个独立的 AlertDialog 状态机（建库位、移库位、选打印袋、绑定档案、
登录记录清除），插件用 `modal-root`。

---

## Toast（轻提示）

**规则**

- 只用于**不阻塞**的反馈；需要用户决策的用 Notice 或 Dialog
- 三档：`info` / `success` / `danger`
- 不要用 toast 报需要读的长文案

**反例**：插件的 `checkUpdates` 只用宿主 toast 呈现结果，没有对应面板或页签——
用户看完就消失，无法复查。

---

## 表单控件

**规则**

- 输入框：底色 `glass`，描边 `line`，聚焦 `accent-ink` 1px，圆角 `radius.sm`
- 标签：`muted`，`font-size.sm`
- 字段说明写在 `field` 的 hint 里，不要靠 placeholder 承载关键信息
  （例：「单价回落链：手填 → 最近一次入库价 → 立创参考价」写在提示里，消除「这格填什么」的犹豫）
- 校验错误贴着字段显示，不要只在顶部报一条

**反例**（清点发现）：网页端引用了未定义的 `var(--accent)`（`team.css:821`、`:951`），
供应商状态与来源徽标的颜色整个失效——但没有报错，只是颜色不对。

---

## 间距与圆角

**规则**：一律用 token。

- 间距 `space.1`–`space.6`（4 / 8 / 12 / 16 / 24 / 32px）
- 圆角 `radius.sm`（10px）/ `radius.md`（14px）/ `radius.lg`（18px）

**反例**（清点发现）：插件 `app.js` 有 60+ 处内联 `margin-top:8px/10px/12px`，
`app.css` 里没有任何 `--space-*`；圆角有 8 个硬编码值而只有 2 个 token。
