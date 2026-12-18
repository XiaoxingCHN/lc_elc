# 设计系统

三端（网页 / Flutter 客户端 / EDA 插件）共用的视觉与界面规范。

| 文件 | 内容 | 什么时候读 |
|---|---|---|
| [tokens.json](tokens.json) | 色板、圆角、间距、模糊、字体、动效的**唯一权威**。含各端现有变量名的对照表 | 改任何颜色/尺寸前 |
| [PRINCIPLES.md](PRINCIPLES.md) | 不可违反的硬规则 + 已知偏离清单 | 动手前，以及 review 时 |
| [components.md](components.md) | 每个组件的结构、状态、**反例**（都是真实踩过的） | 写或改一个组件前 |
| [maps/web.html](maps/web.html) | 网页端 21 个界面的功能地图 | 改网页端时 |
| [maps/app.html](maps/app.html) | 客户端 26 个界面的功能地图 | 改客户端时 |
| [maps/eda.html](maps/eda.html) | 插件 9 个界面的功能地图 | 改插件时 |
| `inventory-*.json` | 三端清点的原始数据（界面/组件/不一致，带 `file:line`） | 需要精确引用时 |

## 术语

软件工程里「前端的视觉」不是一个词，是三层：

- **设计 token**（design tokens）：原子值——色板、圆角、间距、模糊半径
- **组件规范**（component spec）：每个组件的结构、状态、反例
- **信息架构 / 功能地图**（IA / feature map）：有哪些界面、每页有什么、怎么流转

这个目录就是这三层。

## 当前状态

**2026-12-15 文档同步**：客户端登录后的四格固定为 **库存概览 / 器件库 / 仓位 / 项目**，
不再单独设「作业/库存管理」页签；六个作业入口收进器件库应用栏的「库存操作」面板。
分区切换在窄屏使用统一玻璃 Dock（胶囊容器、图标在上、标签在下、透明滑动高亮片），
Windows / Linux 宽窗口自 `1.5.0+37` 起使用全宽顶部 Dock，四项等宽；安卓宽屏仍为顶部紧凑切换。大字号下，宽桌面窗口和窄屏使用下拉切换。
`maps/*.html` 与 `inventory-*.json` 保留为 2026-12-04 清点快照，导航现状以
[客户端开发](../development/CLIENT.md) 与 [当前状态](../operations/CURRENT_STATE.md) 为准。
快照中的源码引用仍保留清点时路径；2026-12-16 目录迁移后，`clients/app/` 对应 `src/flutter/`，
`plugins/jlc-eda/` 对应 `src/jlc-eda/`，`server/ubuntu22.04/odoo_addons/` 对应 `src/odoo/addons/`。
不直接改写已冻结的清点证据，以免把旧结构与行号当成当前代码的实测结果。
2026-12-14–15 会话记录的下一版本「归还/入库合并入口」和 BagScan 外部工具调研均未定案/未采用，
不改变当前设计规范；状态见[当前状态](../operations/CURRENT_STATE.md)。

**2026-12-15 网页自适应（已部署）**：网页内容宽度上限从固定 1180px 改为 `2800px`，
新增左右安全边距 token（默认 24px，≤560px 为 16px）；页眉/主区/外壳共用流式宽度，桌面导航与
分类侧栏使用 `clamp()`，器件卡片网格按可用宽度 `auto-fill`。几何值见
[tokens.json](tokens.json) 的 `layout`；实现规范见 [components.md](components.md) 的
「Web Shell / 器件网格」。该布局随 `lab_team_web 19.0.1.3.10` 于 2026-12-15 部署生产。

**2026-12-15 网页库存概览与两阶段检索**：在仓库前新增与客户端同口径的
库存概览（5 项统计、仓位前 5、有库存器件前 10）；桌面检索栏冻结在顶栏下方、分类侧栏继续固定；
首屏先加载有库存器件，无库存通过「加载更多」按需切换。规范见
[components.md](components.md) 的「Web Shell / 器件网格」。实现位于
`lab_team_web 19.0.1.3.11` 与 `lab_catalog 19.0.2.0.32` 已执行生产模块升级，概览公网匿名入口已验证。

### 2026-12-04 清点基线

**已统一**

- 主色：三端两主题都用荧光绿 `#c9ff3f` 作填充，配深色字 `#0a0d06`（16.64:1）
- 强调色拆成填充与文字两个 token（`accent-fill` / `accent-ink`），
  浅色主题的文字用同色相深绿 `#517000`（5.14:1）
- 插件全部下拉自绘；插件与客户端的测试钉住了「主色配对」与「无白字压荧光绿」

**未统一**（详见 PRINCIPLES.md 的「已知偏离」）

- 网页端下拉仍是原生 `<select>`
- 三端都没有间距 token；插件有 60+ 处内联间距字面量
- 「提示条」三端有 4–6 种实现；「loading」客户端有 6 种
- 网页端有两套区块标题、两套窄屏转卡片、两个 chip（一个已死）

## 改 UI 的顺序

1. 读 `tokens.json` 确认语义名
2. 读 `components.md` 看该组件规范与反例
3. 查 `inventory-*.json` 确认这个界面已有哪些区块与状态
4. 改完跑测试：插件 `npm run test:all` / 客户端 `flutter test` / 网页 `python -m unittest`
