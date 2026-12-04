# 维护交接：2026-12-04 设计系统（三端主题统一 + 功能地图）

## 用户目标与已确认边界

用户先问「怎么给 AI 完整的前端设计思路」，确认术语后决定：

1. **主色统一，都用荧光绿**；
2. 给三大部分（网站、客户端、插件）各做一份**系统的功能图和 UI**。

本轮只改样式、文档与测试；未部署任何模块，未改生产。

## 当前权威源码、分支和版本

- 分支 `main`。
- EDA 插件 `4.5.6` → `4.6.0`（主题统一）。
- 客户端仍 `1.4.4+30`；`lab_team_web` 仍 `19.0.1.3.8`（只改了 CSS）。
- 源清单：eda `source-eda-4.6.0-20261204-r23.json`、
  server `source-server-19.0.1.3.8-20261204-r8.json`、
  client `source-client-1.4.4-30-designtokens-20261204.json`，均已 `--activate`。

## 核心决定：荧光绿为什么必须拆成两个 token

「都用荧光绿」这条要求，在做之前先算了对比度（WCAG AA 正文 ≥4.5:1）：

| 组合 | 对比度 | 结论 |
|---|---|---|
| 荧光绿**文字** / 浅底 `#eff3f7` | 1.05:1 | 不可用 |
| 荧光绿**文字** / 深底 `#070809` | 17.05:1 | 可用 |
| 深字 `#0a0d06` / 荧光绿**填充** | 16.64:1 | 可用 |
| **白字** / 荧光绿**填充** | 1.18:1 | 不可用 |
| 墨绿 `#3d7a00` 文字 / 浅底 | 4.73:1 | 可用 |

荧光绿（色相 77°）要当浅底上的文字，亮度得降到 L≈0.22（`#517000`）——那已经不是荧光绿。
所以拆成：

- `accent-fill`：三端两主题**统一荧光绿 `#c9ff3f`**，只做填充，配 `on-accent` `#0a0d06`
- `accent-ink`：深色主题用荧光绿；**浅色主题用同色相深绿 `#517000`**（5.14:1）

## 已完成工作与实际证据

### 文档（新增 `docs/design/`）

| 文件 | 内容 |
|---|---|
| `tokens.json` | 18 个颜色 token + 5 个高度 + 3 个圆角 + 6 个间距 + 字体/动效/布局，每个都记了三端的现有变量名 |
| `PRINCIPLES.md` | 7 条硬规则（含今天的三个反例）+ 三端「已知偏离」清单 |
| `components.md` | 11 类组件：结构、状态、反例 |
| `maps/{web,app,eda}.html` | 三份功能地图，从 `inventory-*.json` 生成 |
| `inventory-{web,app,eda}.json` | 清点原始数据，界面/组件/不一致都带 `file:line` |
| `README.md` | 三层术语（token / 组件规范 / 信息架构）与改动顺序 |

### 清点结果

| 端 | 界面 | 组件 | 不一致 | 复核状态 |
|---|---|---|---|---|
| 网页 `lab_team_web` | 21 | 34 | 21 | **未做对抗性复核**（API 额度用尽） |
| 客户端 Flutter | 26 | 31 | 19 | 已复核（纠正 8 处、补 13 项） |
| 插件 EDA | 9 | 25 | 24 | **未做对抗性复核**（API 额度用尽） |

**这一点在地图上明确标注了**：web/eda 两份地图顶部有黄色警告「本份清点未做对抗性复核」，
`inventory-*.json` 里 `review.verified=false`。引用前请按 `file:line` 抽查。

### 代码改动

- 插件 `app.css`：浅色 `--primary` 墨绿 → 荧光绿、`--on-primary` 白 → 深色；
  两个主题的 `--accent` 都改成荧光绿/深绿；补 `--text-soft`、`--line-strong`。
- Flutter `glass_tokens.dart`：新增 `accentInk` 字段（深色=荧光绿、浅色=`#517000`），
  `accent` 保持荧光绿做填充，浅色 `onAccent` 改深色；`glass_theme.dart` 8 处文字/描边
  用法迁到 `accentInk`；`stat_tile.dart` 1 处。
- 网页 `team.css`：新增 `--lime-ink`、`--on-lime`、`--success`；4 处硬编码 `#070809`
  换 `var(--on-lime)`；45 处文字/描边用的 `var(--lime)` 迁到 `var(--lime-ink)`；
  **修掉两处引用未定义的 `var(--accent)`**（供应商状态、来源徽标）。

### 校验

`repo_check` 新增 10 项设计校验：

- `design-css-vars-defined`：CSS 不得引用未定义的自定义属性
- `design-accent-pairing`：荧光绿填充不得配白字
- `design-doc` / `design-map`：设计文档与三份地图必须存在

**验证过它会红**：往 `app.css` 注入 `background: var(--definitely-not-defined)` 后
`repo_check` 立即报错；它同时在第一次运行时抓到了 `team.css` 两处真实的未定义引用。

### 测试

- 插件：276 单元 + 22 包测试通过
- 客户端：`flutter test` **563 通过 / 5 跳过**；`flutter analyze` 0 error / 0 warning（131 条既有 info）
- 网页：224 通过 / 4 跳过；网关契约 54 通过（20 跳过）
- `repo_check`：**PASS，65 项通过，0 error**

## 剩余工作与阻塞

1. **网页端下拉仍是原生 `<select>`**。三端里只有插件全部自绘；网页端没有等价的
   `dropdown` 组件，`team.css` 的 `select` 还是原生。这是 `PRINCIPLES.md` 第 3 条的已知偏离。
2. **间距 token 没有任何一端在用**。插件 `app.js` 有 60+ 处内联 `margin-top:8px/10px/12px`，
   `app.css` 里没有 `--space-*`。`tokens.json` 已定义 `space.1`–`space.6`，但落地是独立的大改。
3. **web / eda 的清点未复核**。如果要当成决策依据，需要重跑对抗性复核
   （`workflow` 脚本在 `subagents/workflows/wf_0bafd1bc-1bf/`，或用同样的 prompt 重跑）。
4. **三端各有一批「已知偏离」**（`PRINCIPLES.md` 末节）：网页 8 条、客户端 6 条、插件 9 条。
   都是真实的不一致，但都不阻塞使用。
5. **插件 4.6.0 未在真实宿主验收**（与 4.5.x 同一个阻塞，见上一份交接）。

## 依赖和产物

- 构建：Node 24.13.0 / npm 11.6.2 / esbuild 0.25.10 / jszip 3.10.1
- 插件成品：`plugins/jlc-eda/releases/4.6.0/lab-inventory-odoo_v4.6.0.eext`
  141,615 B / `1fa4627f…3f1a`，登记 `artifact-eda-4.6.0-20261204.json`
- 三份地图由脚本从清点数据生成，不要手改

## 生产状态和回滚

- **未触碰生产**：没有 `-u`，没有 reload 网关，没有部署任何模块。
- 插件回滚：重新导入 `releases/4.5.6/` 的 `.eext` 即可；扩展 UUID 未变。
- 代码回滚：本轮只改 CSS / Dart 主题 / 文档，`git revert` 即可，没有数据迁移。
