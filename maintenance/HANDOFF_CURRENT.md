# 当前维护交接

更新于 **2026-12-20**。最新交接见[立创开放平台密钥池网关修复](handoffs/2026-12-20-lcsc-key-gateway.md)，前序见[V5 统一工作空间生产部署](handoffs/2026-12-20-v5-production-deploy.md)、[V5 统一工作空间源码候选](handoffs/2026-12-20-v5-implementation.md)、[V5 版本梳理草案](handoffs/2026-12-18-v5-planning.md)、[客户端 1.5.1+38 与生产部署](handoffs/2026-12-18-client-1.5.1-38-deploy.md)、[已有袋重复入库拦截与网页时间修复](handoffs/2026-12-18-bag-duplicate-and-web-time.md)、[网页 iBOM 桌面滚动与模板值修复](handoffs/2026-12-17-ibom-desktop-scroll-template.md)、[网页库存概览 500 修复](handoffs/2026-12-17-web-overview-percent-500.md)、[1.5.0+37 生产发布](handoffs/2026-12-17-tri-platform-rollout-production.md)与[三端统一演进候选实现](handoffs/2026-12-17-tri-platform-next-version.md)，
前序见[目录迁移备份与清理复验](handoffs/2026-12-16-verify-layout-recovery.md)和[仓库目录迁移与依赖改写](handoffs/2026-12-16-repository-layout-application.md)。

## 2026-12-20 立创开放平台密钥池网关修复（已部署）

- 网页「立创开放平台密钥」报 404 的根因是公网网关漏放 `lab_catalog` 已注册的 5 条 JSON-RPC
  （`/lab/api/lcsc/keys`、`key_create`、`key_toggle`、`key_remove`、`key_reset`）。已在模板补 5 条精确
  POST 白名单并加契约/渲染/源码交叉测试；新 server 源清单
  `source-server-lcsc-key-gateway-20261220-v2.json` 已激活。
- 生产网关切到 `p3-public-20261220-v5-lcsc`（179 个精确 `location =` + 2 条正则，
  SHA-256 `9f98bc8b…a051219`），`nginx -t` 与 reload 通过；旧 release `p3-public-20261220-v5` 保留，
  include 备份 `/etc/nginx/conf.d/lc-bore-public.conf.bak-20261220-v5-lcsc`。公网 5 条 `lcsc`
  端点匿名 POST 均到达 Odoo（会话过期），`/team` 200、`/lab/workbench` 303、
  `/lab/api/catalog/search` 200；`odoo`/`nginx`/`cloudflared` active。
- 契约测试（`tests.test_p3_gateway_contract`）40 项（13 跳过）及其余网关测试合计 90 项（20 跳过）通过。
  未验证：真实管理员登录后的密钥池 UI 操作、非管理员 403 与 SecretKey 不回显逐项点验。详见
  [网关修复交接](handoffs/2026-12-20-lcsc-key-gateway.md)。

## 2026-12-20 V5 统一工作空间生产部署（已部署）

- 版本：Flutter 客户端 `2.0.0+39`（Windows/Android/Linux 三端 stable，正式包在 `releases/current/`，副本在 `releases/history/2.0.0+39/`）；`lab_workflow 19.0.3.0.0`、`lab_team_web 19.0.1.5.0` 已部署生产；`lab_catalog 19.0.2.0.33`、`lab_eda 19.0.1.0.7`、`lab_inventory 19.0.1.1.3` 不变；网关 `p3-public-20261220-v5-lcsc`；EDA `5.0.0` 仅本地候选、未分发（正式分发 `4.6.0`）。
- 生产核验：升级退出码 0、0 条 ERROR/CRITICAL/Traceback、182 个源码文件核对；`odoo`/`nginx`/`cloudflared` active；回环 `/web/login` 200、公网 `/team` 200、V5 页面匿名 303、更新端点 200；三端回环与公网签名清单一致且独立 Ed25519 验签通过、匿名资产 303、Android 证书 `8b4c2409…ff43`。
- 备份/回滚：后端 `/var/backups/lc-elc/20261220T083627Z-before-upgrade`；客户端旧指针 `/var/backups/lc-elc/client-stable-before-2.0.0-39-20261220`；网关旧 release `p3-public-20261217-build37`、旧 include 备份 `/etc/nginx/conf.d/lc-bore-public.conf.bak-20261220-v5`。
- 发布登记 `maintenance/registry/client-update-2.0.0-39.json`、`maintenance/registry/artifact-eda-5.0.0-20261220.json`；未推送远端。未验证：EDA 真实宿主（blocked）、iPad Safari 真机、三端真机覆盖安装、真实账号生产完整链路、真实 nginx 二进制网关链路；`TRC00000959/960/961` 数据未修正。详见[V5 生产部署交接](handoffs/2026-12-20-v5-production-deploy.md)。

## 2026-12-20 V5 源码候选（历史，已部署）

- 版本：Flutter 客户端 2.0.0+39（Windows/Android/Linux 三端候选包已构建于 local/staging/client/2.0.0+39/）；lab_workflow 19.0.3.0.0、lab_team_web 19.0.1.5.0；jlc-eda 5.0.0（src/jlc-eda/build/lab-inventory-odoo_v5.0.0.eext）。本段记录部署前的源码候选快照；当前生产版本以本文件上方“V5 统一工作空间生产部署（已部署）”为准。
- 已完成：Web 五域导航 + 工作台 + 统一扫码（快捷归还/借出）+ /lab/return + 实物袋受控作废 + 项目 iBOM 深链；Flutter 工作台首屏、统一扫码、移除原生 2D iBOM 画布；EDA 三页签与库存写入口收口。活动源清单见 maintenance/registry/active-sources.json。
- 验证：Web Python 305（4 跳过）、网关 38（13 跳过）、维护检查 17、Flutter 661 通过 / 5 跳过 / 0 失败、EDA 294+27、隔离 Odoo 19 全量 0 failed、纯 Python 136 OK；
repo_check 65 项 / --verify-payloads 93 项 PASS；路由 186 条一致；三端候选包均生成。视觉：Web 真实登录 8 视口 × 7 路由 56 组无横向溢出、Flutter 5 视口真实渲染、EDA 14 场景夹具，全部截图在 local/preview/v5/。
- 未完成/blocked（当时）：真实嘉立创 EDA 宿主验收、iPad Safari 真机、真机覆盖安装、真实数据验收、TRC00000959/960/961 生产数据修正；其中生产部署已于本文件中“V5 统一工作空间生产部署（已部署）”轮次完成。详见[V5 实现交接](handoffs/2026-12-20-v5-implementation.md)。

## 现在的状态

生产与版本矩阵见 [CURRENT_STATE](../docs/operations/CURRENT_STATE.md)，未完成项见
[KNOWN_GAPS](../docs/operations/KNOWN_GAPS.md)。客户端 `2.0.0+39` 三端 stable 已发布并公网验签。客户端真机覆盖安装与 EDA 插件真实宿主验收仍待完成。

生产 Odoo 已升级 `lab_team_web 19.0.1.5.0`、`lab_workflow 19.0.3.0.0`，其余模块为 `lab_catalog 19.0.2.0.33`、`lab_eda 19.0.1.0.7`、`lab_inventory 19.0.1.1.3`；网关为 `p3-public-20261220-v5-lcsc`；客户端 stable 为 `2.0.0+39`。现行源码见[指针](registry/active-sources.json)。

本轮已完成：`lab_team_web 19.0.1.5.0` / `lab_workflow 19.0.3.0.0` 生产升级、网关 `p3-public-20261220-v5` 切换并补丁到 `p3-public-20261220-v5-lcsc`、客户端 `2.0.0+39` Windows/Android/Linux stable 发布、正式包归档和发布登记；2026-12-25 已将 `main` 与标签 `client-v2.0.0+39` 推送至 `origin`，并在 GitHub Release `client-v2.0.0+39` 上传三端安装包与 `SHA256SUMS.txt`（云端 `Repository checks` 通过）。旧 `1.5.1+38` 指针与旧发布目录保留。未做客户端真机覆盖安装、真实登录浏览器逐页回归或 EDA 5.0.0 宿主验收；`TRC00000959/960/961` 数据未修正（网页受控作废流程已上线）。

## 最近几轮

**2026-12-18 V5 版本梳理（草案，4 项已确认 / 6 项待确认）**：新增 `docs/requirements/V5.md` 与自包含静态蓝图 `docs/requirements/V5.html`，明确桌面 Web / iPad 焊接 iBOM / Flutter 现场端 / EDA 设计端 / Odoo 事实源职责；已确认保留采购入库与独立归还入口、新增统一扫码入口（详情 + 快捷归还/快捷借出）、低库存默认阈值保持 `0`、iPad 复用同一套 Web 响应式页面；落盘两份 `needs-info` 任务书（后端契约与 Web 导航重构），写域分离且尚未实施。现行文档中的旧“入库/归还合并待确认”口径已同步为 V5 决策；未改源码、版本或生产。见[V5 规划交接](handoffs/2026-12-18-v5-planning.md)。

**2026-12-18 客户端 1.5.1+38 stable 与生产部署（已部署）**：本地发布提交 `c8fecb1`；三端构建源文件各核对 246 项，Flutter 串行全量 650 通过 / 5 跳过 / 0 失败，Android 证书 `8b4c2409…ff43`，三端 stable 签名在回环与公网独立验签通过。生产 Odoo 已升级 `lab_team_web 19.0.1.4.2`、`lab_workflow 19.0.2.0.12`，备份 `/var/backups/lc-elc/20261218T072104Z-before-upgrade`；客户端旧指针备份 `/var/backups/lc-elc/client-stable-before-1.5.1-38-20261218`。发布登记 `maintenance/registry/client-update-1.5.1-38.json`。见[部署交接](handoffs/2026-12-18-client-1.5.1-38-deploy.md)。

**2026-12-18 已有袋重复入库拦截与网页时间修复（已部署）**：`lab_workflow 19.0.2.0.11 → 19.0.2.0.12` 在 `/lab/api/inventory/receipt` 拒绝 `supplier_qr` 中的已有 `LABB:` 袋与重复 `trace_code`；Flutter 入库页拦截扫描已有袋并提示走「归还」或「扫码上架」，归还页新增扫码定位未还领料行；`lab_team_web 19.0.1.4.2` 由 `workflow_config` 下发 `tz_offset_minutes`，`LC.fmt.datetime/date`、笔记与令牌时间按用户/浏览器时区展示。验证：JS 22/22，`lab_team_web` Python 286（4 跳过），Flutter 650 通过 / 5 跳过 / 0 失败，WSL 隔离 Odoo 安装升级与 2 项守卫测试通过，`repo_check` 65 项 / `--verify-payloads` 93 项 PASS。三个错误新增袋的撤销与网页袋管理写入口仍未实现，生产数据未改。见[修复交接](handoffs/2026-12-18-bag-duplicate-and-web-time.md)。

**2026-12-17 网页 iBOM 桌面滚动与模板值修复（网页已随 19.0.1.4.2 上线；EDA 4.9.1 仍为候选）**：`lab_team_web 19.0.1.4.1 → 19.0.1.4.2`，勾选备/焊改为原地更新，列表重建保留 `scrollTop`，仅搜索/筛选/新开回顶；旧模板字面量显示兜底。`jlc-eda 4.9.0 → 4.9.1`，原语兜底读取用 `resolveTemplateName()` 展开 `={Value}` / `={Manufacturer Part}`。EDA 单元 306 项 + 包测试 26 项通过，`lab_team_web` Python 285 项（4 跳过）通过；候选 EDA 包重建于 `src/jlc-eda/build/`。网页修复已部署生产；EDA 4.9.1 未分发，真实浏览器与 EDA 宿主待复测。见[修复交接](handoffs/2026-12-17-ibom-desktop-scroll-template.md)。

**2026-12-17 网页库存概览 500 修复（已部署）**：`lab_team_web 19.0.1.4.0 → 19.0.1.4.1`。根因为 `pages.xml` 使用 `%%` 被 Odoo 19 折成 `%`，改为控制器预生成宽度样式；隔离 Odoo 19 登录实测 `/lab/overview`、`/team/lab/overview` 均 200，纯 Python 284 项通过 / 4 跳过。生产升级退出 0、0 条 ERROR/CRITICAL/Traceback，81 个模块文件校验一致，服务 active，回环 `/web/login` 200、公网 `/team` 200、概览匿名入口 303；备份 `/var/backups/lc-elc/20261217T132328Z-before-upgrade`。真实账号浏览器逐页回归待补。见[修复交接](handoffs/2026-12-17-web-overview-percent-500.md)。

**2026-12-17 生产发布**：本地提交 `fcf3821`。已完成生产备份、五模块升级、网关重载和三端 stable 签名核验。见[生产发布交接](handoffs/2026-12-17-tri-platform-rollout-production.md)。

**2026-12-17 Flutter 1.5.0+37 三端候选**：三端构建及归档校验完成，Android 证书与 stable 一致。视觉复审发现库存健康彩条缺失，真机验收待做。见[候选与复审交接](handoffs/2026-12-17-client-candidates-visual-review.md)。

**2026-12-17 下版本三端统一演进（Wave 1–Wave 4）**：见[三端候选交接](handoffs/2026-12-17-tri-platform-next-version.md)。完成 EDA 插件 `4.9.0`（一键放件、保活、10 菜单、多页扫描、PCB iBOM 同步、战队笔记、BOM 替代料/4 桶）、Odoo 后端与 `lab_team_web 19.0.1.4.0`（2D iBOM 查看器与拖入上传、立创订单批量预演建待入库袋、低库存阈值默认 `0` 与概览预警、3 条只读 CSV 导出、器件笔记、BOM 4 桶/自备件、参数对比/自绘下拉/柜格视图）、Flutter `1.5.0+37`（替换项目占位页为原生 2D iBOM + 概览预警/管理员阈值 + 器件笔记）、及 `bore` 公网网关精确白名单（180 条路由一致，`repo_check` 65 项 PASS）。同日 `lc-nas` 两个空转废弃 `lc-bore-*.service` 已清理并核验现役服务正常；客户端与网页能力已随后上线，EDA 4.9.x 仍未分发。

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
4. **EDA 插件真实宿主验收**（核心阻塞）：正式分发 `4.6.0` 未验收；V5 候选 `5.0.0` 未分发，需宿主验收和发布授权。
5. 客户端 `2.0.0+39` 真机下载/覆盖安装、Windows/Linux 原生升级演练与 WSLg 首帧检查。
6. 补跑 `lab_catalog 19.0.2.0.27–.33` 的 Odoo 模块测试并观察后台补全 cron 的失败重试路径；验证网页登录后的时区与桌面 iBOM 滚动。
7. 在真实账号下跑完整生产链路（拣货单、工程资料下载、客户端 `/pick`、统一扫码快捷归还/借出）；`TRC00000959/960/961` 数据修正另获授权后执行（V5 网页受控作废流程已上线）。
8. 推送远端、核对最新云端 CI 及清理废弃服务器 unit 仍需单独授权；本地可继续提交。
