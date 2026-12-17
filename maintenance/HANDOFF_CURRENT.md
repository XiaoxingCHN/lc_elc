# 当前维护交接

更新于 **2026-12-17**。最新交接见[下版本三端统一演进候选实现](handoffs/2026-12-17-tri-platform-next-version.md)，
前序见[目录迁移备份与清理复验](handoffs/2026-12-16-verify-layout-recovery.md)和[仓库目录迁移与依赖改写](handoffs/2026-12-16-repository-layout-application.md)。

## 现在的状态

生产与版本矩阵见 [CURRENT_STATE](../docs/operations/CURRENT_STATE.md)，未完成项见
[KNOWN_GAPS](../docs/operations/KNOWN_GAPS.md)。客户端 `1.4.10+36` 三端 stable
已发布；EDA 插件 `4.6.0` 已构建但**未在真实宿主验收**；客户端真机覆盖安装仍未验收。

生产升级脚本已完成 `lab_team_web 19.0.1.3.11` 与 `lab_catalog 19.0.2.0.32`，回环
`/web/login` 返回 200。公网网关已切换至 `p3-public-20261216-overview-v2`，两条概览路径匿名均返回
正确的 303 登录跳转，登录后两个页面均显示统计与列表。现行源码见[指针](registry/active-sources.json)。

## 最近几轮

**2026-12-17 Flutter 1.5.0+37 三端候选**：三端构建及归档校验完成，Android 证书与 stable 一致。视觉复审发现库存健康彩条缺失，真机验收待做。见[候选与复审交接](handoffs/2026-12-17-client-candidates-visual-review.md)。

**2026-12-17 下版本三端统一演进（Wave 1–Wave 4 本地候选实现）**：见[三端候选交接](handoffs/2026-12-17-tri-platform-next-version.md)。完成 EDA 插件 `4.9.0`（一键放件、保活、10 菜单、多页扫描、PCB iBOM 同步、战队笔记、BOM 替代料/4 桶）、Odoo 后端与 `lab_team_web 19.0.1.4.0`（2D iBOM 查看器与拖入上传、立创订单批量预演建待入库袋、低库存阈值默认 `0` 与概览预警、3 条只读 CSV 导出、器件笔记、BOM 4 桶/自备件、参数对比/自绘下拉/柜格视图）、Flutter `1.5.0+37`（替换项目占位页为原生 2D iBOM + 概览预警/管理员阈值 + 器件笔记）、及 `bore` 公网网关精确白名单（180 条路由一致，`repo_check` 65 项 PASS）。同日 `lc-nas` 两个空转废弃 `lc-bore-*.service` 已清理并核验现役服务正常；新候选尚未部署生产。

**2026-12-16 PC 顶部 Dock 全宽**：Windows / Linux 宽窗口顶部四项等宽并与正文对齐。安卓布局延续原样。全量 Flutter 620 项通过、5 项跳过。见[本地候选交接](handoffs/2026-12-16-desktop-dock-width.md)。

0. **2026-12-16 仓库目录迁移与构建依赖改写**：见[迁移交接](handoffs/2026-12-16-repository-layout-application.md)。
   源码已归并为 `src/flutter/`、`src/odoo/addons/`、`src/jlc-eda/`，运维与网关进 `deploy/ubuntu22.04/`，
   成品统一从 `releases/current/` 取用；Flutter 614 项通过、三端构建成功、EDA 276+22 项与离线 npm
   重放通过、Odoo 隔离安装/升级通过、`repo_check` 65 项（verify-payloads 93 项）通过。
   后续补齐历史离线备份、现行成品恢复副本及 Linux 候选包。清单中 14 项已清理，执行记录为 `local/manifests/cleanup-applied-20261216.json`；大型 Claude 旧快照仍待分区核对。
1. **2026-12-15 网页库存概览、冻结检索栏与两阶段加载候选**：见[候选交接](handoffs/2026-12-15-web-overview-sticky-staging.md)。
   `lab_team_web 19.0.1.3.11`、`lab_catalog 19.0.2.0.32` 新增与客户端同口径的库存概览并置于导航最前，
   桌面检索栏冻结、分类侧栏随其固定，首屏先加载有库存器件、无库存器件按需加载；纯 Python 248 项
   （4 跳过，含 10 项新契约）、`lab_catalog` 过滤契约 3 项、JS 语法与 XML 解析、Edge 交互与
   320–2560px 概览溢出检查通过。随后两模块升级脚本已执行成功。
2. **2026-12-15 网页自适应布局部署**：见[自适应布局部署交接](handoffs/2026-12-15-web-adaptive-layout-deployment.md)。
   `lab_team_web 19.0.1.3.10` 实现 `--lc-wrap: 2800px` / `--lc-gutter: 24px(≤560:16px)`、
   侧栏 `clamp()`、卡片 `auto-fill`；纯 Python 238 项（4 跳过，含 6 项新契约）、Edge 159
   静态预览 320–2560px 无横向溢出。已部署生产：升级退出码 0、0 条 ERROR、服务 active，
   回环/公网 `/team` 200，70 个模块文件与部署源包一致；回滚点为
   `/var/backups/lc-elc/20261215T120600Z-before-upgrade`。真实账号逐页与 HttpCase 待补。
3. **2026-12-15 网页器件图片短期修复部署**：见[部署交接](handoffs/2026-12-15-web-image-cdn-deployment.md)。
   两个模块升级退出码 0、0 条 ERROR，服务 active，公网 `/team` 200 且 CSP 已生效，用户网络
   直连真实 `alimg` 图片返回 200 `image/jpeg`。回滚点为
   `/var/backups/lc-elc/20261215T101441Z-before-upgrade` 与旧网关 release
   `p3-public-20261203-v1`。
4. **2026-12-15 网页器件图片短期修复实现**：见[实现交接](handoffs/2026-12-15-web-image-cdn-fallback.md)。
   网页纯 Python 232 项（228 通过 / 4 跳过）、图片契约 4 项、网关 CSP 契约 23 项、两个 JS 语法
   检查通过；首次 `repo_check` PASS（65 项、0 error）、`generate_routes.py --check` 162 条。
5. **2026-12-15 文档同步**：见[文档同步交接](handoffs/2026-12-15-document-sync.md)。按
   Claude/DeepSeek 会话同步版本矩阵、个人持有/四格导航/抓取链路、未决方向、验收缺口与接口总览，
   并建立三份 docs-sync 源清单。

## 接手时先看

| 事项 | 位置 |
|---|---|
| 版本矩阵与生产状态 | [docs/operations/CURRENT_STATE.md](../docs/operations/CURRENT_STATE.md) |
| 验收缺口与待办 | [docs/operations/KNOWN_GAPS.md](../docs/operations/KNOWN_GAPS.md) |
| 客户端开发与四格导航 | [docs/development/CLIENT.md](../docs/development/CLIENT.md) |
| 两阶段入库/已录入契约 | [docs/development/TWO_STAGE_RECEIPT_IMPLEMENTATION.md](../docs/development/TWO_STAGE_RECEIPT_IMPLEMENTATION.md) |
| 架构与业务不变量 | [docs/architecture/OVERVIEW.md](../docs/architecture/OVERVIEW.md)、[SCOPE](../docs/requirements/SCOPE.md) |
| 认证与等效件规则 | [docs/architecture/AUTH_AND_EQUIVALENCE.md](../docs/architecture/AUTH_AND_EQUIVALENCE.md) |
| 安全与权限边界 | [AGENTS.md](../AGENTS.md) |
| 项目知识快照 | TOMC 记忆 `lc-elc-architecture-current`、`lc-elc-build-and-release-playbook`、`lc-elc-open-work` |

## 下一步

1. **库存概览后续验收**：真实账号的概览与两阶段分页已核验，安装版本和 124 个模块文件已复核。
   供应商合并、Odoo HttpCase 和窄屏触摸待补。
2. **网页自适应生产验收**：用真实账号检查器件列表、详情、作业、表格与宽屏利用率，确认
   1024px 的 2 列与 1023px 的 3 列断点取舍；补 Odoo HttpCase。
3. **网页图片验收与根治**：真实账号登录生产后逐页确认图片展示；拦截直连验证单次代理回退与
   占位；补 Odoo HttpCase。另获授权后修服务器 DNS/代理 fake-ip 根因，不放宽 `_is_blocked_ip`。
4. **EDA 插件 4.6.0 真实宿主验收**（核心阻塞）。
5. 客户端 `1.4.10+36` 真机下载/覆盖安装、Windows/Linux 原生升级演练与 WSLg 首帧检查。
6. 补跑 `lab_catalog 19.0.2.0.27–.32` 的 Odoo 模块测试并观察后台补全 cron 的失败重试路径。
7. 在真实账号下跑完整生产链路（拣货单、工程资料下载、客户端 `/pick`）。
8. 获取授权后再考虑提交/推送、云端 CI 核对及废弃服务器 unit 清理。
