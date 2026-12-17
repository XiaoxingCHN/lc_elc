# 设计原则（不可违反）

三端共用的硬规则。违反其中任何一条，`repo_check` 或包测试会失败。
色板与数值见 [tokens.json](tokens.json)；组件细则见 [components.md](components.md)；
三端界面清单见 `inventory-web.json` / `inventory-app.json` / `inventory-eda.json`。

---

## 1. 强调色分两个 token：填充与文字

**规则**：`accent-fill` 只做填充，`accent-ink` 只做文字/图标/描边。两者不可互换。

**为什么**：荧光绿 `#c9ff3f` 当文字放在浅色底 `#eff3f7` 上只有 **1.05:1**，完全不可读。
同色相要达到 WCAG AA 的 4.5:1，亮度必须降到 L≈0.22（`#517000`）——那已经不是荧光绿了。

| 组合 | 对比度 | 可用 |
|---|---|---|
| `accent-fill` 文字 / 浅底 | 1.05:1 | 否 |
| `accent-ink`（深色主题）/ 深底 | 17.05:1 | 是 |
| `accent-ink`（浅色主题 `#517000`）/ 浅底 | 5.14:1 | 是 |
| `on-accent` `#0a0d06` / `accent-fill` | 16.64:1 | 是 |
| **白字** / `accent-fill` | **1.18:1** | **否** |

**落地**：

| 端 | 填充 | 文字/图标 |
|---|---|---|
| 网页 `team.css` | `--lime` | `--lime-ink` |
| Flutter `glass_tokens.dart` | `palette.accent` | `palette.accentInk` |
| 插件 `app.css` | `--primary` | `--accent` |

**反例**（都真实发生过）：

- 插件浅色主题曾用墨绿 `#3d7a00` + 白字，与另两端不一致 → 2026-12-04 统一为荧光绿 + 深色字。
- Flutter 的 `GlassPalette.accent` 曾一色两用（既是按钮底又是 `floatingLabelStyle` 的文字色），
  浅色下当文字用不可读 → 拆出 `accentInk`，并把 8 处文字/描边用法迁移过去。

---

## 2. 任何被引用的 CSS 变量必须先定义

**规则**：写 `var(--x)` 之前先确认 `--x` 在**当前主题分支**里都有定义。

**为什么**：浏览器遇到未定义的自定义属性会把**整条声明丢掉**（不是回退到继承值），
结果不是「颜色不对」，而是「背景整个消失」。

**反例**：插件 4.5.4 的 `.dd-list` 写了 `background: var(--dd-bg)`，但 `--dd-bg` 从未定义 →
下拉列表整块透明，下面的文字直接透出来。4.5.5 才补上。

**怎么查**：`repo_check` 里有一条检查会扫出「被引用但未定义」的自定义属性。

---

## 3. 不用原生 `<select>`

**规则**：三端所有下拉一律自绘（按钮 + 固定定位列表）。

**为什么**：原生 `<select>` 的弹出层由浏览器绘制，CSS 管不到。EDA 内嵌的 Chromium 里它是
白底 + 未选中项浅灰字，`color-scheme: dark` 也不生效。

**反例**：插件 4.5.2 试过给 `:root` 加 `color-scheme: dark` —— 无效。4.5.4 改成自绘；
4.5.6 才发现有 7 处用换行写法构造的 `<select>` 被正则漏掉。

**落地**：

- 插件：`dropdown(options, config)` 与 `selectBox(attrs, optionEls)`（`src/iframe/app.js`）
- 包测试断言 iframe 里不出现任何 `'select'` 构造
- 网页端：`LC.` 里还没有等价物，`team.css` 的 `select` 仍是原生 —— **待补**

---

## 4. 弹层底色必须不透明到能读字

**规则**：下拉、弹层、浮层用 `elevation.dropdown-bg`（约 90% 不透明）+ `backdrop-filter`，
不要用面板那种高透明度的玻璃值。

**为什么**：面板的 `glass-fill`（深色 0.10 / 浅色 0.62）叠在正文上会透出文字，
浮层里读字会看到下面的内容。

---

## 5. 语义色只有四个，不自造

`danger` / `warning` / `success` / `accent`。同一语义在三端必须同名同义。

**规则**：新增状态先看能否归入这四个；确实需要第五个，先改 `tokens.json` 再改代码。

**反例**（清点发现）：插件的「错误」有三种叫法（`.toast.error` / `.chip.danger` / `.notice.danger`），
其中 `.notice.danger` 从未被使用；Flutter 的 `StatusTone.warning` 与 `notice` 共用 `scheme.tertiary`，
只靠图标区分。

---

## 6. 写「未实现」之前先查源码

**规则**：任何文档、地图、注释里写「未实现」「没有」之前，必须在源码里搜过。

**为什么**：功能地图 `function_map_20261129.html` 与实现它的代码在同一个提交里入库，
却把网页项目页、BOM 版本化、工程资料上传、拣货单全标成「未实现」——写下的那一刻就错了。

**怎么查**：`git log -S '<关键词>'` 加上直接读控制器/模板。

---

## 7. 改 UI 先读这里

1. 读 `tokens.json` 确认语义名与取值
2. 读 `components.md` 看该组件的规范与反例
3. 查 `inventory-*.json` 确认这个界面已有哪些区块、哪些状态
4. 改完跑：`npm run test:all`（插件）/ `flutter test`（客户端）/ `python -m unittest`（网页）

---

## 8. 网页外壳与卡片网格随可用宽度流式伸缩

**规则**：页眉、主区和桌面/窄屏外壳共用
`min(layout.wrap, 100% - layout.gutter * 2)`；默认边距 24px、≤560px 为 16px。
桌面侧栏用 `clamp()` 限制上下限，器件卡片网格用 `repeat(auto-fill, minmax(220px, 1fr))`，
不在断点里给单个容器另写固定宽度覆盖。

**为什么**：固定 1180px 外壳会在大屏留下大量空白，并把三栏布局中的结果区压成两列；
而每个断点各写一个 `calc(100% - Npx)` 又会让页眉、外壳和主区的左右边距互相对不上。

**反例**：2026-12-15 前的 `team.css` 固定 `--lc-wrap: 1180px`，2560px 屏幕只能排两列卡片；
同一文件在 ≤375px 又单独把页眉/主区改成 `calc(100% - 24px)`，与 16px gutter 冲突。

---

## 已知偏离（还没修的）

这些是清点发现、但尚未处理的不一致。修的时候顺手消掉。

**插件**

- 间距完全没有 token：60+ 处内联 `margin-top:8px/10px/12px`，`app.css` 没有 `--space-*`
- 圆角 8 个硬编码值，只有 2 个 token
- 字体栈与 `tokens.json` 不一致（`app.css` 用 `-apple-system` 开头，`tokens.json` 写的是 HarmonyOS Sans）
- `app.css` 写了两遍：基础规则 + 「Liquid-glass overrides」覆盖同名选择器
- 三个「未决锁」横幅结构相同、文案各自手写
- `.notice.danger`、`.banner` 系列、`.sep`、`.right`、`.nowrap` 是死 CSS
- 「项目用料」页签没有菜单入口；PCB 编辑器下没有「原理图库存」入口
- 同一目的地三套名字：菜单「器件库与库存」vs 页签「器件库」vs 窗口标题

**网页端**

- 三套「结果未知/未决提交」界面（`.lc-lock` / `.lc-inv-lock-*` / …）
- 三种表格复选框点击区写法
- 两套窄屏表格转卡片策略，都没覆盖入库域
- 两个 chip 组件，其中一个（`.lc-inv-chip`）实际是死的
- `.lc-alert-ok` 有 DOM 没有 CSS
- 五个域样式表里有两个没按 `body.lc-body` 前缀约定

**Flutter**

- 四个「消息条」实现、`StatusTone.warning`/`notice` 共用一色
- 六种 loading 处理，没有规则说何时用哪种
- 「区块容器」三种实现三种外观
- `GlassButton` / `GlassIconButton` 零调用点（死代码）
- 三个互不兼容的响应式断点（900 / 900 / ?）
- `GlassTokens.ofContext` 在 `lib/ui/glass` 之外只有 12 处调用，屏幕布局里一次都没用
