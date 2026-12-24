# 当前状态与已知限制

更新于 **2026-12-20**。历史逐日记录已并入 TOMC 记忆（`lc-elc-production-state-*`），
本文件只描述「现在是什么样」。

> 2026-12-15 已按 Claude 主会话、DeepSeek Harness 的 `lc_elc` 会话记录
> （主会话及 2026-12-14–15 续接）、当前源码、git 与 registry 同步文档；随后实现并部署网页器件图片
> CDN 直连/代理回退短期方案（`lab_team_web 19.0.1.3.9`、`lab_catalog 19.0.2.0.31`），
> 完成版本、文件哈希、服务、CSP、公网响应与单张真实 CDN 图片可达性验收。
> **未跑 Odoo HttpCase，未做登录后的浏览器逐页验收**。生产事实以对应登记和验收记录为准。
> 用户随后明确授权生产部署，`lab_team_web 19.0.1.3.10` 已于 2026-12-15 上线并通过版本、文件、
> 服务与公网响应核验；真实账号逐页验收与 Odoo HttpCase 仍待补。
> 同日后续将 `lab_team_web 19.0.1.3.11` 与 `lab_catalog 19.0.2.0.32` 部署至 Odoo。
> 库存概览的公网网关规则于 2026-12-16 发布，匿名和真实账号均已验证两个入口。

## 2026-12-20 立创开放平台密钥池网关修复（已部署）

- 网页设置页「立创开放平台密钥」报 `接口不可用（404），请联系管理员。`；根因是
  `lab_team_web` 前端调用的 5 条 JSON-RPC（`/lab/api/lcsc/keys`、
  `/lab/api/lcsc/key_{create,toggle,remove,reset}`）已在 `lab_catalog` 注册，但公网网关
  模板与 `p3-public-20261220-v5/gateway.conf` 未登记，请求落入默认 404。
- 已在模板目录 API 区块后补 5 条精确 POST `location =`（`limit_except POST { deny all; }`
  + 代理头），角色与密钥仍由 `lab_catalog` 模型层校验，任何响应不回显 SecretKey。
- 新网关 release `/var/lib/lc-elc-bore/releases/p3-public-20261220-v5-lcsc`：
  `gateway.conf` 40,348 B，SHA-256 `9f98bc8b6f569827c16b2d803fc4b43f40cf2e85629738e02fd30e730a051219`，
  179 个精确 `location =` + 2 条正则（较旧版多 5 条）；`nginx -t` 通过并 reload；
  旧 release `p3-public-20261220-v5` 保留，include 备份
  `/etc/nginx/conf.d/lc-bore-public.conf.bak-20261220-v5-lcsc`。
- 公网核验：5 条 `lcsc` 端点匿名 POST 均为 200 + Odoo 会话过期 JSON-RPC 错误（到达 Odoo），
  `/team` 200、`/lab/workbench` 303、`/lab/api/catalog/search` 200；`odoo`/`nginx`/`cloudflared`
  均 active。契约测试 40 项（13 跳过）；相关网关测试合计 90 项（20 跳过）。见
  [网关修复交接](../../maintenance/handoffs/2026-12-20-lcsc-key-gateway.md)。

## 2026-12-20 V5 统一工作空间生产部署（已部署）

- 生产组件：Flutter 客户端 `2.0.0+39`；`lab_workflow 19.0.3.0.0`；`lab_team_web 19.0.1.5.0`；`lab_catalog 19.0.2.0.33`、`lab_eda 19.0.1.0.7`、`lab_inventory 19.0.1.1.3` 保持不变。EDA `5.0.0` 仅本地候选（173,061 B / `fceefa80…3c41`），正式分发仍为 `4.6.0`。活动源清单：`source-client-v5-final-20261220.json`、`source-server-v5-20261220.json`、`source-eda-v5-20261220.json`。
- 后端与网关：`deploy-v5-20261220.tar.gz` 升级退出码 0、0 条 ERROR/CRITICAL/Traceback、182 个源码文件核对通过，`odoo` / `nginx` / `cloudflared` 均 active；网关切换 `p3-public-20261220-v5`（174 个精确 `location =` + 2 条正则），回环 `/web/login` 200、公网 `/team` 200，V5 页面匿名 303，更新端点 200。升级前备份 `/var/backups/lc-elc/20261220T083627Z-before-upgrade`。
- Web（`19.0.1.5.0`）：五域导航（工作台/项目与备料/作业/库存与追溯/管理）、头像菜单与 POST 退出、角色化工作台消费 POST `/lab/api/workbench/summary`、统一扫码详情与快捷归还/借出、独立 `/lab/return`、实物袋管理员受控作废、旧 URL 303、`/lab/projects?project_id=…&board_id=…&ibom=1` 自动打开子板 iBOM；同一套 Web 页面适配 768–1920px 与 iPad 横竖屏。
- Flutter（`2.0.0+39`）：库存概览首屏“统一扫码卡 → 我的待办 → 库存摘要”，四格 Dock 保持；新增统一扫码页；移除原生 2D iBOM 画布，项目详情保留摘要/缺料/网页 iBOM 链接；三端 stable 已发布并完成回环与公网 Ed25519 验签，匿名资产请求 303。
- EDA（`5.0.0` 候选）：顶级页签收为 项目与备料 / 器件与库存 / 连接与诊断；移除库存写接口与界面入口；触控热区 ≥44px。未分发、真实宿主验收 blocked。
- 验证：Web Python 305 项（4 跳过）；Node 56 项；网关契约 38 项（13 跳过）；维护检查 17 项；隔离 Odoo 19 + PostgreSQL 14 下 `lab_workflow` 全量 0 failed（日志统计 168 tests）与纯 Python 136 项 OK；Flutter 661 通过 / 5 跳过 / 0 失败；EDA 294 单元 + 27 包测试、`npm run verify` OK；`repo_check` 65 项 / `--verify-payloads` 93 项 PASS；路由 186 条一致。
- 视觉验收：真实登录的隔离 Odoo 19 页面在 8 个视口 × 7 条路由共 56 组无横向溢出；Flutter 5 视口真实渲染；EDA 14 个静态场景。证据在 `local/preview/v5/`。
- 未完成：真实嘉立创 EDA 宿主验收（blocked）、iPad Safari 真机、真机覆盖安装、真实账号生产数据逐页验收、`TRC00000959/960/961` 修正。见[V5 生产部署交接](../../maintenance/handoffs/2026-12-20-v5-production-deploy.md)。

## 2026-12-18 客户端 1.5.1+38 stable 与生产部署（已部署）

- 客户端 `1.5.1+38` 完成 Windows、Android、Linux 三端构建，并以应用内 stable 发布。正式包位于 `releases/current/`，同哈希副本归档在 `releases/history/1.5.1+38/`；Windows ZIP 与 Linux tar.gz 采用 `bundle/` 顶层，Android 保持既有签名证书 `8b4c2409…ff43`。发布登记见[client-update-1.5.1-38.json](../../maintenance/registry/client-update-1.5.1-38.json)，源提交 `c8fecb1fe2322a44e1f089cba4692c6b1a0770b0`，源清单 `source-client-1.5.1-38-20261218.json`。
- 生产 Odoo 已升级 `lab_team_web 19.0.1.4.1 → 19.0.1.4.2`、`lab_workflow 19.0.2.0.11 → 19.0.2.0.12`；`lab_catalog 19.0.2.0.33`、`lab_eda 19.0.1.0.7`、`lab_inventory 19.0.1.1.3` 未变，公网网关未改（仍为 `p3-public-20261217-build37`）。升级前备份 `/var/backups/lc-elc/20261218T072104Z-before-upgrade`，客户端旧 stable 指针备份 `/var/backups/lc-elc/client-stable-before-1.5.1-38-20261218`。
- 入库已有袋拦截与网页时区修复已随本版上线：`lab_workflow` 拒绝 `supplier_qr` 中的已有 `LABB:` 袋（`existing_bag`）及重复 `trace_code`（`duplicate`）；Flutter 入库页拦截已有袋并提示归还/扫码上架，归还页新增扫码定位未还领料行；`lab_team_web` 按用户/浏览器时区显示作业流水、笔记与 EDA 令牌时间。
- 验证：JS 22/22；`lab_team_web` Python 286 项（4 跳过）；Flutter 串行全量 650 通过 / 5 跳过 / 0 失败；三端构建源文件各核对 246 项；WSL 隔离 Odoo 19 + PostgreSQL 14 安装/升级成功且 2 项守卫测试 0 失败；回环与公网三端 stable 清单一致，Ed25519 独立验签通过，匿名资产请求返回 303；odoo/nginx/cloudflared active，回环 `/web/login` 200，公网 `/team` 200，`/lab/overview` 匿名 303，升级后 Odoo 日志错误数 0。
- 未完成：真实设备下载与覆盖安装、Windows/Linux 原生升级演练、真实登录浏览器逐页核对、`TRC00000959`/`960`/`961` 三个错误新增袋的撤销、网页「实物袋」写管理入口。见[本轮部署交接](../../maintenance/handoffs/2026-12-18-client-1.5.1-38-deploy.md)。

## 2026-12-17 三端发布

- Windows x64、Android ARM、Linux x64 的 `1.5.0+37` 已切换 stable，公网清单均已验签。正式包位于 `releases/current/`，客户端真机覆盖安装和库存健康彩条待进一步验收。备份与版本见[生产发布交接](../../maintenance/handoffs/2026-12-17-tri-platform-rollout-production.md)。

## 2026-12-17 网页库存概览 500 修复（已部署）

- 生产登录后 `/lab/overview` 返回 500，根因是 `src/odoo/addons/lab_team_web/views/pages.xml` 在 QWeb 表达式中使用 `'width:%.2f%%' % pct`；Odoo 19 加载视图时把 `%%` 折成 `%`，渲染前变成 `'width:%.2f%'`，触发 `ValueError: incomplete format`。带 BOM 行的项目进度条同样受影响。
- `lab_team_web 19.0.1.4.1` 将库存健康条与项目配套进度样式改为控制器预计算；隔离 Odoo 19 + PostgreSQL 14 实测 `/lab/overview` 与 `/team/lab/overview` 均返回 200，健康条与进度条正常渲染，日志无错误；纯 Python 测试 284 通过 / 4 跳过。
- 生产已升级 `lab_team_web 19.0.1.4.1`：升级退出码 0、0 条 ERROR/CRITICAL/Traceback，81 个模块文件逐文件校验一致，`ir_ui_view` 已含预计算样式；odoo/nginx/cloudflared active，回环 `/web/login` 200，公网 `/team` 200，`/lab/overview` 与 `/team/lab/overview` 匿名请求 303 返回登录页。升级前备份为 `/var/backups/lc-elc/20261217T132328Z-before-upgrade`。真实账号登录后的浏览器逐页回归待补。
- PartLab 对齐的库存健康分布、低库存预警与项目配套进度已随本版恢复可见；其余功能分散在仓库、项目、设置、器件详情等业务页，没有独立 PartLab 工作台。见[修复交接](../../maintenance/handoffs/2026-12-17-web-overview-percent-500.md)。

## 2026-12-17 网页 iBOM 桌面滚动与模板值修复（2026-12-18 网页部分已部署）

- 桌面网页端 `.lc-ibom-bom-list` 是独立滚动容器；旧实现勾选「备 / 焊」后重建整张列表，`scrollTop` 归零。iPad 窄屏下该列表改为页面滚动，因此不表现回顶。现在勾选改为原地同步复选框与进度，不再重建列表；展开位号或选择 BOM 行重建时保存并恢复 `scrollTop`，仅搜索、筛选与新开 iBOM 回顶。
- EDA PCB 原语兜底读取原先直接把 `getState_Name()` / `getState_ManufacturerId()` 当成值，导致 `={Value}` / `={Manufacturer Part}` 写入 iBOM。现已复用 `resolveTemplateName()` 展开模板，并从 `OtherProperty` 大小写不敏感回退；网页查看器还增加了旧 iBOM 模板字面量的显示兜底。已保存的旧 iBOM 要显示真实值，仍需在 EDA 重新同步一次。
- 网页修复已随 `lab_team_web 19.0.1.4.2` 于 2026-12-18 部署生产。`jlc-eda 4.9.1`（候选包 `src/jlc-eda/build/lab-inventory-odoo_v4.9.1.eext`）仍为本地候选，正式分发版本仍为 `4.6.0`；真实 EDA 宿主与真实登录浏览器复测仍待补。验证：EDA 单元 306 项 + 包测试 26 项通过，`lab_team_web` Python 285 项（4 跳过）通过。

## 仓库结构与构建依赖（2026-12-16，本地变更）

- Windows / Linux 宽窗口全宽顶部 Dock 的早期试用包和安卓布局核对见[PC Dock 候选交接](../../maintenance/handoffs/2026-12-16-desktop-dock-width.md)。
- 产品源码统一到 `src/flutter/`、`src/odoo/addons/`、`src/jlc-eda/`，Ubuntu 运维与网关统一到 `deploy/ubuntu22.04/`；平台成品统一从 `releases/current/` 取用，历史包索引在 `releases/history/`。构建、恢复、路由、检查和打包工具已改为从组件登记解析新路径，`clients/`、`plugins/`、`server/`、`services/` 不再作为现行入口。
- 迁移验证通过：`repo_check` 65 项 / 0 error（含 `--verify-payloads` 93 项），路由 164 条一致，维护测试 15 项通过；Flutter 全量 614 通过 / 5 跳过 / 0 失败，Windows/Android/Linux 均从新源码根构建；Android APK 证书与既有 stable 一致；EDA 276 单元 + 22 包测试、`npm run verify` 及独立空目录 `npm ci --offline` 通过；Odoo 19/PostgreSQL 14 隔离安装与升级 `lab_catalog`、`lab_team_web` 均 installed。
- 后续复验补齐了 Linux 候选打包、现行成品集中恢复副本及历史原件的离线恢复。14 项旧缓存和重复副本已清理，历史发布原件和旧 EDA 3.x 运行时保留。大型 Claude 旧快照仍待分区核对。见[复验交接](../../maintenance/handoffs/2026-12-16-verify-layout-recovery.md)。

## 生产

| 项 | 值 |
|---|---|
| 站点 | `https://team.l-creation.club`（Cloudflare Tunnel → nginx `127.0.0.1:18443` → Odoo `8069`） |
| 数据库 | `LcHardwareHouse` |
| Odoo | 2026-12-20 核验为 installed：`lab_team_web 19.0.1.5.0`、`lab_catalog 19.0.2.0.33`、`lab_workflow 19.0.3.0.0`、`lab_eda 19.0.1.0.7`、`lab_inventory 19.0.1.1.3` |
| 网关 | `/var/lib/lc-elc-bore/releases/p3-public-20261220-v5-lcsc`，179 个精确 `location =` + 2 条正则（在 V5 release 基础上补 5 条 `lcsc` 密钥接口） |
| 客户端 stable | `2.0.0+39`（三端，2026-12-20 发布） |

2026-12-20 已完成 V5 生产部署并随后补网关门禁：Odoo 升级退出码 0、0 条 ERROR/CRITICAL/Traceback，
`lab_team_web 19.0.1.5.0` 与 `lab_workflow 19.0.3.0.0` installed，odoo/nginx/cloudflared active；
回环 `/web/login` 200、公网 `/team` 200，V5 页面匿名 303，更新端点 200；升级后 Odoo 日志错误数 0。
网关 `p3-public-20261220-v5` 的 `gateway.conf` SHA-256 为
`525d02973bca4b131ae7c52373397b618bb5a3f7cb2c72465a8bb6ccbe250bde`，旧 include 备份为
`/etc/nginx/conf.d/lc-bore-public.conf.bak-20261220-v5`。客户端三端 stable 指针已切换并完成回环与公网验签，
旧指针备份在 `/var/backups/lc-elc/client-stable-before-2.0.0-39-20261220`。
随后当天补丁切换 `p3-public-20261220-v5-lcsc`：`gateway.conf` SHA-256
`9f98bc8b6f569827c16b2d803fc4b43f40cf2e85629738e02fd30e730a051219`、179 个精确
`location =` + 2 条正则，include 备份
`/etc/nginx/conf.d/lc-bore-public.conf.bak-20261220-v5-lcsc`。

2026-12-18 已完成上一轮客户端 `1.5.1+38` 发布与后端更新：Odoo 升级退出码 0、0 条
ERROR/CRITICAL/Traceback，`lab_team_web 19.0.1.4.2` 与 `lab_workflow 19.0.2.0.12` installed，
odoo/nginx/cloudflared active；回环 `/web/login` 200、公网 `/team` 200、`/lab/overview` 匿名 303；
升级后 Odoo 日志错误数 0。客户端旧指针备份在
`/var/backups/lc-elc/client-stable-before-1.5.1-38-20261218`。

2026-12-15 已部署 `lab_catalog 19.0.2.0.30 → 19.0.2.0.31` 与
`lab_team_web 19.0.1.3.8 → 19.0.1.3.9`：`upgrade_modules.sh` 顺序完成备份、停服、换码、`-u`
与启动，退出码 0、0 条 ERROR/CRITICAL/Traceback，`odoo.service` active，`/web/login` 200；
`ir_module_module` 为两个新版本且 installed。备份在
`/var/backups/lc-elc/20261215T101441Z-before-upgrade`，部署后两个模块文件与源清单逐文件一致。
网关新 release 只比旧 release 多 CSP 图片白名单（另有注释行被渲染器剥离），`nginx -t` 通过后
reload；公网 `/team` 200、CSP 已生效、`team.js` 200，且用户网络直接访问生产目录中的
`alimg.szlcsc.com` 图片返回 200 `image/jpeg`。

2026-12-15 随后按用户明确授权部署 `lab_team_web 19.0.1.3.9 → 19.0.1.3.10`（网页自适应布局）：
`upgrade_modules.sh` 顺序完成备份、停服、换码、`-u lab_team_web` 与启动，退出码 0、
0 条 ERROR/CRITICAL/Traceback；`ir_module_module` 为 installed `19.0.1.3.10`，70 个模块文件
与部署源包逐文件一致。`odoo.service`、`nginx.service`、`cloudflared.service` 均 active；
回环 `/web/login`、`/team` 200，公网 `https://team.l-creation.club/team` 200，页面加载的
`team.css?v=5b018ce46bdc` 已含 `--lc-wrap: 2800px`、`--lc-gutter: 24px` 与 `auto-fill` 规则。
升级前备份为 `/var/backups/lc-elc/20261215T120600Z-before-upgrade`（`db.dump` SHA256
`82d9306992ad9c75bdd3ec46dd284306b35cf70ccb86361ce18ff7176ea73051`；`filestore.tar.gz` SHA256
`96648e2f464ca15e8c0b44dfbf4765370d16243e151a9c153be9a5078cad5ff2`）。未改网关、
`lab_catalog`、`lab_workflow`、`lab_eda` 或客户端。

2026-12-10 已把 `lab_workflow`（19.0.2.0.9 → 19.0.2.0.10）与 `lab_team_web` 升级到生产，
经 `upgrade_modules.sh`：备份 → 停服 → 换码 → `-u` → 启动，退出码 0、0 条 ERROR/CRITICAL/Traceback、
`odoo.service` active、`/web/login` 200。上线前在服务器隔离 scratch 库（真实 Odoo19/cp312）
跑本模块测试：`0 failures of 132`（另 3 个 HttpCase 因离线 `--stop-after-init` 绑不到端口而
setUpClass 报错，与功能无关）。回滚点见下方。

2026-12-03 两次升级均退出码 0、0 条 ERROR/CRITICAL/Traceback、`odoo.service` active、
`/web/login` 200：`lab_team_web` 19.0.1.3.7 → 19.0.1.3.8（修器件详情页 500），随后
`lab_eda` 19.0.1.0.5 → 19.0.1.0.6（新增公开只读的插件更新端点）。2026-11-30 新增表
`lab_project_asset`、`lab_project_board`、`lab_pick_order`、`lab_pick_line` 就位；
定时任务「实验室拣货单过期释放」active，5 分钟。

### lab_catalog 按需抓取（19.0.2.0.27–.30）

- **19.0.2.0.27**（2026-12-11）：wmsc 商品接口查不到该 C 码时，使用已取得的官方 SMT 资料入库并回填模板名称；生产实测 `C19398` → done。
- **19.0.2.0.28**（2026-12-13）：wmsc 详情/中文页遇到任意网络失败时，只要官方 SMT 已有该码资料，就降级用 SMT 入库；生产实测 `C41417360` / `C3029359` → done。
- **19.0.2.0.29**（2026-12-14）：官方 SMT 资料完整时直接入库，不再请求 wmsc；官方没有时才退回 wmsc。生产实测 `C41417360` / `C3029359` → done（约 0.4–1.1 秒）。
- **19.0.2.0.30**（2026-12-14）：SMT 优先且缺图片/手册的条目写入 `lab_enrich_pending`，由 5 分钟 cron `_lab_enrich_degraded(limit=5)` 非阻塞用 wmsc 中文页补图片、数据手册与分类细分，失败最多尝试 5 次。生产升级退出码 0、0 条 ERROR、`/web/login` 200；cron 已建立并 active；手动触发验证 `C41417360` 图片/手册由 `False` → `True`。

成品构建源清单为 `maintenance/registry/source-server-catalog-19.0.2.0.30-20261214.json`；
docs-sync 时为 `maintenance/registry/source-server-catalog-19.0.2.0.30-docsync-20261215.json`；
2026-12-15 网页自适应布局部署后，`maintenance/registry/active-sources.json` 的 server 指针曾为
`maintenance/registry/source-server-web-adaptive-deployed-20261215.json`（部署后源快照，330 个文件，
`tree_sha256=4d62ce6741ac0e1907965b5a810b9a940904602a2d6af07bbd04518cb14afdf0`）；
部署前实现快照 `source-server-web-adaptive-20261215.json` 与图片修复部署快照
`source-server-image-cdn-deployed-20261215.json` 均保留不动。
库存概览与两阶段加载候选实现后，active server 指针切换为
`maintenance/registry/source-server-stock-overview-20261215.json`（候选源码清单，332 个文件，
`tree_sha256=d0866b8b69723fce82e0cfae3fc112dbd97d32ed3e32d52c8e590115511ee486`）。
补齐概览网关的清单为 `maintenance/registry/source-server-overview-gateway-20261216.json`。
其后的现行源码和文档快照从[当前指针](../../maintenance/registry/active-sources.json)进入，旧清单保留。
本轮文档同步未重新跑本机 Odoo 单测（会话记录当时本机无 Odoo/PostgreSQL，依赖生产真实料号与静态检查）。

### 网页器件图片短期修复（2026-12-15 已部署）

- 生产 nginx 日志 2026-12-01 08:53 至 2026-12-15 16:52 中 `/lab/api/asset` 有 1,028 次 403；
  服务器 DNS 把 `alimg.szlcsc.com`、`atta.szlcsc.com` 解析到 Clash fake-ip `198.18.0.0/15`，
  `lab_catalog` 的 SSRF 校验因此拒绝代理；网页 CSP 又不能像手机端一样直连 CDN。
- 网页源码已部署为：两个精确 HTTPS CDN 主机优先直连，失败后只回退一次 `/lab/api/asset` 代理，
  仍失败才显示原无图占位。覆盖 `lab_team_web` 服务端渲染与动态检索卡片、`lab_catalog` 统一器件库
  卡片/详情；手册/资料链接仍只走代理，`_is_blocked_ip` 与代理白名单未放宽。
- 网关 `p3-public-20261215-v1` 的 `img-src` 为 `'self' data: https://alimg.szlcsc.com
  https://atta.szlcsc.com`，`script-src` / `connect-src` 保持 `'self'`；公网响应已核验。
- 生产已运行 `lab_team_web 19.0.1.3.9`、`lab_catalog 19.0.2.0.31`；数据库版本、两个模块
  69/52 个文件的归一哈希、QWeb 视图中的 `data-proxy-src`、Odoo/nginx/cloudflared 状态和启动后
  Odoo 日志 0 条 ERROR/CRITICAL/Traceback 均已核对。
- 验证：网页纯 Python 全量 232 项（228 通过 / 4 个 Odoo 用例跳过）、器件库图片契约 4 项、
  网关 CSP 契约 23 项通过；`team.js` / `unified_catalog.js` 通过 Node v24.13.0 语法检查。
  未跑 Odoo HttpCase，也未用真实账号在浏览器逐页确认图片展示。服务器 DNS fake-ip 根因未改，
  直连失败后的代理回退仍可能 403。

### 网页自适应布局（2026-12-15 已部署）

- 该次部署把生产与源码升级到 `lab_team_web 19.0.1.3.10`（2026-12-15）；当天后续巡检和库存概览升级已将生产升至 `19.0.1.3.11`，见下文。
  只改网页外壳和器件检索网格，
  该次 `19.0.1.3.10` 部署没有改导航功能结构，也没有新增库存概览报表页。
- `team.css` 与 `docs/design/tokens.json`：`--lc-wrap` 从 `1180px` 改为 `2800px`，
  新增 `--lc-gutter: 24px`（≤560px 为 16px）；页眉、主区、桌面外壳和窄屏外壳共用
  `width: min(var(--lc-wrap), calc(100% - var(--lc-gutter) * 2))`。
  桌面主导航改为 `clamp(200px, 13vw, 236px)`、分类侧栏改为
  `clamp(220px, 18vw, 264px)`，间距改为 `clamp()`；卡片网格改为
  `repeat(auto-fill, minmax(220px, 1fr))`；移除 ≤375px 的
  `calc(100% - 24px)` 固定宽度覆盖，避免页眉/主区与 gutter 不一致。
- ≤560px 仍保留单列横向信息卡；≤1023px 的 `.lc-content .lc-main` 改为
  `width: 100%; margin-inline: 0`，避免外壳与主区重复扣除边距。
- 验证：`lab_team_web` 纯 Python 全量 238 项（234 通过 / 4 个需 Odoo 用例跳过，exit 0），
  其中新增 6 项 `test_adaptive_layout_contract.py`。Edge 159 headless 静态预览
  （`local/preview/web-adaptive.html`，Git 排除）实测：
  320/375px 1 列、768/1023px 3 列、1024px 2 列、1366px 3 列、1920px 5 列、2560px 8 列；
  各断点左右安全边距一致（24px，≤560px 为 16px），`scrollWidth` 等于视口宽度，无横向溢出。
  1024px 列数回落是桌面固定导航栏和分类栏同时出现所致，1023px 及以下导航收为抽屉。
- **已部署、未提交**：`upgrade_modules.sh` 退出码 0，日志 0 条 ERROR/CRITICAL/Traceback，
  三个服务均 active；回环 `/web/login`、`/team` 200，公网 `/team` 200，页面加载的 `team.css`
  已含新规则，70 个模块文件与部署源包逐文件一致。未跑 Odoo HttpCase，未用真实账号在生产页面
  逐页确认，也未覆盖详情页、作业页长表格等场景；静态预览只验证 CSS 布局与代表性三栏/卡片结构，
  不替代登录态页面验收。

### 网页库存概览、冻结检索与两阶段加载

- 2026-12-15 生产升级脚本部署 `lab_team_web 19.0.1.3.11`、`lab_catalog 19.0.2.0.32`，
  退出码 0，0 条 ERROR/CRITICAL/Traceback，Odoo active，回环 `/web/login` 返回 200。升级前备份为
  `/var/backups/lc-elc/20261215T134419Z-before-upgrade`。部署后数据库模块版本、安装状态与 124 个模块文件哈希均已复核。
- 库存概览：新增 `/team/lab/overview` 与根别名 `/lab/overview`，导航和欢迎页入口都放在
  「仓库」之前。统计口径与客户端一致：器件种类、有库存器件、仓位数、实物袋数、按
  `stock.quant` 合计的在库数量；显示按数量排序的前 5 个仓位数和前 10 个有库存器件。
  目录权限与实验室库存权限分别判断，任一数据源失败只降级对应区块。图片复用精确 CDN 直连、
  单次代理回退与无图占位的既有链路。
- 冻结检索栏：≥900px 桌面端 `.lc-searchbar` 使用 `position: sticky` 固定在顶栏下方，
  JS 通过 `ResizeObserver` 按真实顶栏/搜索栏高度更新 `--lc-header-h` / `--lc-search-h`，
  分类侧栏继续在搜索栏下方粘性固定；滚动时只让器件卡片区移动。≤899px 搜索栏恢复文档流。
- 两阶段加载：`lab_catalog.search_unified` 与 `/lab/api/catalog/search` 新增 `without_stock`
  （与 `stock_only` 同时传入时 `stock_only` 优先）。网页首屏只请求有库存器件；
  「加载更多有库存」翻完有库存游标后再切换为「加载更多无库存」，两阶段游标分离；
  勾选「只看有库存」时不会请求无库存。搜索重置、分类切换与立创资料合并使用独立请求序号，
  避免旧响应覆盖新结果。
- 验证：`lab_team_web` 纯 Python 全量 248 项（244 通过 / 4 个需 Odoo 用例跳过，exit 0），
  其中新增 `test_warehouse_staging_overview_contract.py` 10 项；`lab_catalog` 新过滤契约 3 项通过；
  `team.js` Node 语法检查、`pages.xml` 解析通过。Edge 静态预览覆盖 320–2560px 概览布局、
  1366×420 滚动时搜索栏固定在顶栏下方，以及库存分页、无库存分页、零库存首屏、
  「只看有库存」与搜索重置，均无横向溢出。
- 2026-12-16 两个概览 GET/HEAD 精确规则已发布。回环与公网 `/team` 返回 200，两条概览路由匿名均
  返回 303，跳到各自登录页并携带正确的 `next`。网关回滚 include 为
  `/etc/nginx/conf.d/lc-bore-public.conf.bak-20261216-overview-v2`，细节见
  [部署交接](../../maintenance/handoffs/2026-12-16-web-overview-gateway.md)。
- 已用真实账号打开两个概览路径，统计卡、前 5 个仓位和前 10 个有库存器件显示正常。真实检索
  `RC0603FR` 先显示 8 条有库存，加载无库存后显示 32 条，切换「只看有库存」后回到 8 条。
  Odoo HttpCase、供应商合并及窄屏触摸仍待验证。

### 现有旧条目回填（待决定，未执行）

- `.30` 的后台补全只覆盖之后采用 SMT 优先抓取且缺图片/手册的条目；更早收录、有 C 码但缺图片/手册的旧条目
  不会自动进入 `lab_enrich_pending`。
- Claude 主会话与 DeepSeek 12-14 会话都把它列为待用户确认事项；截至 2026-12-15 未统计受影响数量、
  未批量标记、未执行回填，也没有生产写入。
- 若后续获授权：先统计受影响条目，在可回滚记录下批量标记待补全，由现有 5 分钟 cron 补齐，
  再核对失败 5 次上限与抽样结果。

## 客户端

现行 stable 为 `2.0.0+39`。Windows、Android、Linux 正式安装包与签名结果见[发布登记](../../maintenance/registry/client-update-2.0.0-39.json)；正式包位于 `releases/current/`，历史副本位于 `releases/history/2.0.0+39/`。桌面正式包采用 `bundle/` 顶层。

| 平台 | 大小 | SHA-256 前 8 位 |
|---|---|---|
| Windows | 37,951,060 B | `94fe7e34` |
| Android | 109,009,440 B | `8cc76fcb` |
| Linux | 17,188,956 B | `8bd21712` |

Android versionCode 39 / versionName 2.0.0 / minSdk 24 / targetSdk 36，签名证书 SHA-256
`8b4c2409…ff43`（自 1.4.0+26 起未变）。Flutter 全量 661 通过 / 5 跳过 / 0 失败；
三端构建、Ed25519 签名、stable 切换及公网端点验签通过，APK 证书核对一致。
**真机覆盖安装未验收**。客户端 stable 回滚点
`/var/backups/lc-elc/client-stable-before-2.0.0-39-20261220`。

以下为 `1.5.1+38` 的历史构建与发布数据。

| 平台 | 大小 | SHA-256 前 8 位 |
|---|---|---|
| Windows | 37,112,036 B | `97285707` |
| Android | 109,025,784 B | `58cdb069` |
| Linux | 16,695,346 B | `fbdebf94` |

Android versionCode 38 / versionName 1.5.1 / minSdk 24 / targetSdk 36，签名证书 SHA-256
`8b4c2409…ff43`。发布登记见 `maintenance/registry/client-update-1.5.1-38.json`，备份
`/var/backups/lc-elc/client-stable-before-1.5.1-38-20261218`。

以下为 `1.4.10+36` 的历史构建与发布数据。

| 平台 | 大小 | SHA-256 前 8 位 |
|---|---|---|
| Windows | 19,092,098 B | `27b85ec2` |
| Android | 108,255,072 B | `d1da6e5e` |
| Linux | 16,672,494 B | `b78f6fab` |

Android versionCode 36 / versionName 1.4.10 / minSdk 24 / targetSdk 36，
签名证书 SHA-256 `8b4c2409…ff43`（自 1.4.0+26 起未变）。全量 `flutter test`
614 通过 / 5 跳过 / 0 失败；三端构建、Ed25519 签名、推送 `lab-client-updates` 通道及端点验签通过；
APK 证书核对一致。**真机覆盖安装未验收**。发布登记
`maintenance/registry/client-update-1.4.10-36.json`，备份
`/opt/odoo/backups/client-stable-before-1.4.10-36-20261213`。

### 最近客户端版本

- **1.4.5+31**（2026-12-11）：制袋后「确定录入系统」/个人持有、底部四格导航与器件库搜索；构建记录 630 通过 / 5 跳过 / 3 失败（3 项为既有托盘/器件库 UI 用例）。
- **1.4.6+32**（2026-12-11）：器件卡「入库/领料」点击区 28px → 44px；库存概览统计行均衡为 3+2；633 通过 / 5 跳过 / 0 失败。
- **1.4.7+33**（2026-12-11）：点击「（待补全）」待入库行，按 C 码抓取并就地补全；634 通过 / 5 跳过 / 0 失败。
- **1.4.8+34**（2026-12-11）：打开/刷新待入库列表自动抓取「（待补全）」行，每条自动尝试一次，失败后可手动重试；634 通过 / 5 跳过 / 0 失败。
- **1.4.9+35**（2026-12-12）：统一玻璃 Dock 落入真实 App（图标在上、标签在下、透明滑动高亮片，去掉旧四分体框和小三角）；614 通过 / 5 跳过 / 0 失败。
- **1.4.10+36**（2026-12-13）：修复 Dock 撑满底栏（`Align` → `Row` + `Flexible`），Dock 贴底、正文恢复；614 通过 / 5 跳过 / 0 失败。
- **1.5.0+37**（2026-12-17）：项目中心、原生 2D iBOM、库存预警、器件笔记与 PC 宽窗口全宽 Dock；644 通过 / 5 跳过 / 0 失败，正式包采用应用内通道 `bundle/` 顶层。
- **1.5.1+38**（2026-12-18）：归还页扫码定位未还领料；入库拦截已有实物袋，避免生成新追溯码；网页作业流水时区与 iBOM 滚动/模板值修复随同上线；650 通过 / 5 跳过 / 0 失败。
- **2.0.0+39**（2026-12-20）：V5 统一工作空间；库存概览首屏统一扫码卡、我的待办与库存摘要；统一扫码页与快捷归还/借出；移除原生 2D iBOM 画布，项目详情改网页 iBOM 入口；661 通过 / 5 跳过 / 0 失败。

## EDA 插件

当前扩展源码候选为 **5.0.0**，本机包 `src/jlc-eda/build/lab-inventory-odoo_v5.0.0.eext` 为 173,061 B / `fceefa80…3c41`；
现行分发成品为 **4.6.0**，其 `.eext` 141,615 B / `1fa4627f…3f1a`，扩展 UUID 沿用 `1329a87d…8b8`。
5.0.0 本机候选已通过 294 单元 + 27 项包测试，登记见 `maintenance/registry/artifact-eda-5.0.0-20261220.json`；
4.9.1 为历史候选，已通过 306 单元 + 26 项包测试并按旧快照保留。4.6.0 统一三端主题
（荧光绿填充 + 深色字、强调色拆分填充与文字）；4.5.0 新增自更新检查，4.5.4–4.5.6
完成自绘下拉。**未在真实嘉立创 EDA 宿主验收**，也没有自动分发渠道。

更新端点 `/lab/api/eda/plugin/latest` 已上线（GET 200 / POST 403）；当前 `data` 仍为 `null`：
至少需要配置 `lab_eda.plugin_latest_version` 与 `lab_eda.plugin_latest_url`（`sha256` 与 `notes`
可选），否则插件不会提示更新。网关没有 `.eext` 路由，网页没有下载入口，只能手动导入。
active EDA source manifest 由[当前指针](../../maintenance/registry/active-sources.json)指向 `5.0.0` 源码快照
`maintenance/registry/source-eda-v5-20261220.json`；成品分发登记仍为
`maintenance/registry/artifact-eda-4.6.0-20261204.json`（其 `source_manifest`
仍指向原构建源清单 `source-eda-4.6.0-20261204-r22.json`，不随 docs-sync 改写）。

### BagScan 外部调研（未采用，未集成）

2026-12-14–15 DeepSeek 会话调研了开源 Apache-2.0 扩展 BagScan（1.0.3）。它面向嘉立创 EDA 的焊接辅助：
扫料袋二维码匹配当前 PCB 位号、拍照找袋、按板记录焊接进度；数据保存在本机 IndexedDB，不接 Odoo/库存账。
与本项目 `jlc-eda 4.6.0` 的「实验室实时库存、BOM 对比、领用与项目用料」定位互补，不是替代。

- **现状**：用户分享了项目并询问是否先体验或直接评估；DeepSeek 做了源码初读和本机试用定位，
  但没有决定融合路线，也未把代码纳入本仓库、引入依赖、配置密钥或改动本插件。
- **初步判断（待决策）**：完整合并成本高（Preact/Vite/TS、wasm/OCR/Gerber 与 Go 局域网 helper）；
  候选路线是独立共存、仅移植二维码解析/匹配并保留 Apache-2.0 许可与署名、或两个扩展互相跳转。
  选型前需明确融合目标、主要使用者和本地数据与服务器库存的边界。
- **本机试用观察**：用户环境为嘉立创 EDA 4.1.117.3627、BagScan 1.0.3，读到 78 个位号但 `size`、
  板框和器件坐标为 NaN，板图空白；Gerber/3D 实际已生成。BagScan 源码注释的实测版本为 4.1.126，
  疑似版本兼容差异；未修 BagScan。若继续试用，应避免在保存实验室 EDA 密钥的环境直接运行第三方
  helper，优先干净机器或虚拟机。

## 业务定案：制袋「确定录入系统」与个人持有

流程：**登记（制袋）→ 确定录入系统（已录入；在个人手里；库存仍为 0，只有归属记录）→ 确认上架/入库 → 其他人领用**。

- 归属人只用 `owner_id`，不新增 `holder_id`；只有制袋人可见待入库与已录入袋（包含管理员在内也看不到别人的），暂不支持转交。
- 「已录入」只写归属/状态/时间，不建 `lab.bag` / `stock.lot` / `stock.move`，不动 `stock.quant`；扫码已录入袋走 `lab_pending_resolve`，不得显示为有库存。
- 入库数量默认初始，可改，允许大于初始；只有 `entered` 状态入库才按 `max(0, 初始 − 实际)` 记录 `consumed_quantity`（个人消耗）；入库后保留 `owner_id` / `entered_at`。
- 「已录入」袋可单独打印，但入库流程内不放打印入口；暂按个人领用，不绑定项目。
- 状态文案统一：待入库 / 已录入 / 已入库 / 已取消；默认列表同时显示待入库与已录入。
- 服务端版本 `lab_workflow 19.0.2.0.10`，迁移、上线与测试证据见
  `maintenance/handoffs/2026-12-10-bag-entry-holding.md`。

## 客户端信息架构定案

- 登录后四格顺序固定：**库存概览 / 器件库 / 仓位 / 项目**。
- 不单独设「作业」入口；器件库应用栏「库存操作」面板保留五个不能被扫码替代的作业入口（入库 / 货架拣货 / 归还 / 标签打印 / 历史追溯）；查详情、借出与快捷归还改走统一扫码。
- 「项目」页提供项目列表、详情、摘要、缺料与网页 iBOM 入口；原生 2D iBOM 画布已在 V5 移除。
- 分区切换使用统一玻璃 Dock。Windows / Linux 宽窗口（≥900 逻辑像素）顶部四项等宽，安卓宽屏顶部紧凑，窄屏底部居中。宽桌面和窄屏的大字号布局使用下拉。
- 用户提供的参考图只是**示意图**，不是尺寸规范；不要写「按参考图实测」或从图中量数值。

## V5 已实现并部署（2026-12-20）

- **采购入库、归还保持独立入口**，不合并为同一入口；`/receipt/prepare`、`/receipt`、`/return`
  及 `/lab/api/inventory/receipt`、`/lab/api/inventory/return` 保留。
- **统一扫码入口**：识别袋码、库位码、器件 SN 或立创 C 编号后展示详情，并提供快捷归还与快捷借出；
  仅由扫码完成的重复入口不再单列，独立领用页保留为兜底。Web `/lab/scan` 与 Flutter `/scan` 消费同一服务端动作上下文。
- **低库存默认阈值保持 `0`**；iPad 使用同一套 Web 页面做响应式与触控适配，不另立端或专属功能区。
- 完整职责边界、状态模型、验收门槛和未完成项见 [V5 方案](../requirements/V5.md)、
  [V5 可视化蓝图](../requirements/V5.html) 与 [V5 生产部署交接](../../maintenance/handoffs/2026-12-20-v5-production-deploy.md)。

## 已知限制

1. **EDA 插件 4.6.0 未在真实宿主验收**——唯一实质阻塞。`getProjectFile` 的工程名参数因
   EDA 版本而异，且需要「工程管理 > 下载工程」权限，两者都无法离线证明；`5.0.0` 仍为本地候选，未分发、未做真实宿主验收。
2. 客户端 `2.0.0+39` 未做真实设备下载与覆盖安装；Windows/Linux 原生升级演练未做；WSLg 首帧未检查；iPad Safari 真机、真实摄像头扫码与扫码枪未验收。
3. 未用真实账号在生产跑完整链路：网页端拣货单队列与工程资料下载、客户端 `/pick` 扫袋拣货
   （确认与取消会真正移动库存，只验证过隔离环境）。
4. 生产 cp312 与隔离环境 cp310 不等价，不能混装，也不能声称等价。
5. 服务端 `lab_catalog 19.0.2.0.27–.30` 的本机 Odoo 单测未跑（主会话记录本机无 Odoo/PostgreSQL），
   仅做生产真实料号验证与静态检查；后台补全 cron 的失败重试上限为源码实现，长期运行场景未验收。
6. 网页图片短期修复已部署并完成公网/CSP/文件/服务/单张 CDN 图片检查；尚未用真实账号在浏览器逐页
   验收，也未跑 Odoo HttpCase。服务器 DNS fake-ip 根因仍在，代理回退在根因修复前仍可能返回 403。
7. 仓库 Git 状态：本地 `main` 已包含 `fe844c6` 及 V5 生产部署登记提交，领先 `origin/main`，尚未推送；
   另有 Claude 工作树分支 `claude/magical-robinson-dadfcb`（`999c2e2`）。本轮文档/交接提交
   以后以 `git status` 和 `git log` 为准。历史未提交内容备份在
   `F:/lc_elc_presync_backup_20261130`（Git 之外，2026-11-30 时点）。
8. 网页自适应布局 `lab_team_web 19.0.1.3.10` 已于 2026-12-15 部署，模块文件、服务和公网响应已核对；
   尚未跑 Odoo HttpCase，也未在真实账号下逐页检查详情、作业、表格和长文本。1024px 因桌面固定
   导航与分类侧栏同时出现显示 2 列，1023px 及以下导航收为抽屉时显示 3 列，是否调整需用户确认。
9. 库存概览公网匿名跳转、真实账号页面及两阶段检索切换均已验证。Odoo 运行时模块测试、HttpCase 和供应商合并待补。

## 运维注意

- **公网入口是 Cloudflare Tunnel，不是 bore。** `lc-bore-public` / `lc-bore-netlify` 是废弃
  unit（历史记录显示仍自动重启空转），现行入口是 `cloudflared`；停用/删除需另获授权。
  排查公网问题时不要被它们误导。
- 公网 530 的常见原因是 cloudflared 缓存了 Clash fake-ip 的 `198.18.0.x` 边缘地址；
  `systemctl restart cloudflared` 让它重新解析真实边缘即可恢复（属生产操作，需授权）。
- `nginx -t` 必须 root 执行；普通账号读不到 letsencrypt 证书会报 `Permission denied`，
  那是权限问题不是配置错误。

## 回滚点

| 对象 | 位置 |
|---|---|
| 服务端升级前（2026-12-20 V5 lab_team_web+lab_workflow） | `/var/backups/lc-elc/20261220T083627Z-before-upgrade` |
| 网关 include 切换前（2026-12-20 V5） | `/etc/nginx/conf.d/lc-bore-public.conf.bak-20261220-v5` |
| 网关 include 切换前（2026-12-20 V5 + LCSC 密钥接口补丁） | `/etc/nginx/conf.d/lc-bore-public.conf.bak-20261220-v5-lcsc`（旧 release `p3-public-20261220-v5` 保留） |
| 客户端通道（2026-12-20 切到 2.0.0+39 前） | `/var/backups/lc-elc/client-stable-before-2.0.0-39-20261220` |
| 服务端升级前（2026-12-18 lab_team_web+lab_workflow） | `/var/backups/lc-elc/20261218T072104Z-before-upgrade` |
| 服务端升级前（2026-12-17 五模块） | `/var/backups/lc-elc/20261217T120113Z-before-upgrade` |
| 服务端升级前（2026-12-15 lab_team_web 自适应布局） | `/var/backups/lc-elc/20261215T120600Z-before-upgrade` |
| 服务端升级前（2026-12-15 lab_catalog+lab_team_web） | `/var/backups/lc-elc/20261215T101441Z-before-upgrade` |
| 网关 include 切换前（2026-12-15） | `/etc/nginx/conf.d/lc-bore-public.conf.bak-20261215`（旧 release `p3-public-20261203-v1`） |
| 服务端升级前（2026-12-10 lab_workflow+lab_team_web） | `/var/backups/lc-elc/20261210T122059Z-before-upgrade` |
| 服务端升级前（2026-12-03 lab_eda） | `/var/backups/lc-elc/20261203T104735Z-before-upgrade` |
| 服务端升级前（2026-12-03 lab_team_web） | `/var/backups/lc-elc/20261203T021338Z-before-upgrade` |
| 网关 | 各 release 目录下的 `rollback-lc-bore-public.conf.before` |
| 客户端通道（2026-12-18 切到 1.5.1+38 前） | `/var/backups/lc-elc/client-stable-before-1.5.1-38-20261218` |
| 客户端通道（2026-12-17 切到 1.5.0+37 前） | `/var/backups/lc-elc/client-stable-before-1.5.0-37-20261217` |
| 客户端通道（2026-12-13 切到 1.4.10+36 前） | `/opt/odoo/backups/client-stable-before-1.4.10-36-20261213` |
| 客户端通道（历史 1.4.4+30） | `/opt/odoo/backups/client-stable-before-1.4.4-30-pod6b0iu` |

注意：`lab_catalog 19.0.2.0.27–.30` 的升级前备份路径未写回仓库，执行回滚前须先在服务器
`/var/backups/lc-elc/` 核对真实目录，不能猜测。已见过 seq 30 的客户端会拒绝 seq 29，
客户端回滚要用更高 build 修复，不能降序。恢复会回退备份后全部写入。
