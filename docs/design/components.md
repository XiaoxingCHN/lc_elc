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
