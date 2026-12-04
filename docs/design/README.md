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

## 当前状态（2026-12-04）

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
