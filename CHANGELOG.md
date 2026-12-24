# 变更记录

只记录对外可感知的变化。逐日历史与详细证据见 TOMC 记忆与
[当前交接](maintenance/HANDOFF_CURRENT.md)。

## 2026-12-20 V5 统一工作空间生产部署（已部署）

- 修复网页「立创开放平台密钥」接口 404：网关补 `/lab/api/lcsc/keys` 与
  `key_create/key_toggle/key_remove/key_reset` 5 条精确 POST 白名单，渲染
  `p3-public-20261220-v5-lcsc`（179 个精确 `location =` + 2 条正则）并 reload；
  旧 release 保留，回滚 include 备份 `/etc/nginx/conf.d/lc-bore-public.conf.bak-20261220-v5-lcsc`。
- 生产 Odoo 已升级 `lab_team_web` `19.0.1.4.2 → 19.0.1.5.0`、`lab_workflow` `19.0.2.0.12 → 19.0.3.0.0`；`lab_catalog 19.0.2.0.33`、`lab_eda 19.0.1.0.7`、`lab_inventory 19.0.1.1.3` 保持不变。服务端部署包 `deploy-v5-20261220.tar.gz`（13,633,364 B，SHA-256 `f861425f0ed80a38a1b8ad650dc0729361ce87e02c695a74a058cefe76c09d30`）升级退出码 0、0 条 ERROR/CRITICAL/Traceback、182 个源码文件逐项核对通过，`odoo` / `nginx` / `cloudflared` 均 active，回环 `/web/login` 200。升级前备份 `/var/backups/lc-elc/20261220T083627Z-before-upgrade`。
- 公网网关切换到 `/var/lib/lc-elc-bore/releases/p3-public-20261220-v5`（`gateway.conf` SHA-256 `525d02973bca4b131ae7c52373397b618bb5a3f7cb2c72465a8bb6ccbe250bde`，174 个精确 `location =` + 2 条正则），补齐 `/lab/workbench`、`/lab/return`、`/lab/api/workbench/summary`、`/lab/api/inventory/pending/enter`、`/lab/api/inventory/bag_void` 等 V5 路由；`nginx -t` 通过并已 reload，回环 TLS 检查 `/team` 200、V5 页面匿名 303、更新端点 200。
- 三端客户端 stable 切到 `2.0.0+39`（源提交 `fe844c656df337360d35ce6d4c5e2d0359c19338`，源清单 `source-client-v5-final-20261220.json`）：Windows 37,951,060 B / `94fe7e34…c1ca`，Android 109,009,440 B / `8cc76fcb…850e`，Linux 17,188,956 B / `8bd21712…baed`。回环与公网三份签名清单一致并经独立 Ed25519 验签，匿名资产请求 303，Android 证书仍为 `8b4c2409…ff43`；旧指针备份 `/var/backups/lc-elc/client-stable-before-2.0.0-39-20261220`。
- Web（`lab_team_web 19.0.1.5.0`）：五域导航（工作台 / 项目与备料 / 作业 / 库存与追溯 / 管理）、右上角头像菜单与 POST 退出、角色化工作台（POST `/lab/api/workbench/summary`）、统一扫码详情与快捷归还/借出、独立 `/lab/return`、实物袋管理员受控作废、旧 URL 303 兼容、`/lab/projects?project_id=…&board_id=…&ibom=1` 自动打开指定子板 iBOM；同一套 Web 页面完成 iPad 横竖屏响应式与 44px 触控适配。
- Flutter `2.0.0+39`：库存概览首屏改为“统一扫码卡 → 我的待办 → 库存摘要”；新增统一扫码页与快捷归还/借出；修复归还待办深链；移除原生 2D iBOM 画布，项目详情保留摘要、缺料与网页 iBOM 入口。
- EDA `5.0.0`（仅本地候选，未分发）：顶级页签收为 项目与备料 / 器件与库存 / 连接与诊断；移除库存写入口；补齐 44px 触控热区与焦点可见性。真实嘉立创 EDA 宿主验收仍 blocked。
- 验证：Web Python 305 项（4 跳过）、Node 56 项、网关契约 38 项（13 跳过）、维护检查 17 项、隔离 Odoo 19 下 `lab_workflow` 全量 0 failed（日志统计 168 tests）与纯 Python 136 项 OK、Flutter 661 通过 / 5 跳过 / 0 失败、EDA 294 单元 + 27 包测试、`repo_check` 65 项 / `--verify-payloads` 93 项 PASS、路由 186 条一致；视觉验收 Web 56 组、Flutter 5 视口、EDA 14 场景。证据与未验收项见[V5 生产部署交接](maintenance/handoffs/2026-12-20-v5-production-deploy.md)。

## 2026-12-18 客户端 1.5.1+38 stable 与生产部署（已部署）

- 客户端 `1.5.1+38` 完成 Windows、Android、Linux 三端构建和三端 stable 发布。Windows/Linux 使用应用内通道的 `bundle/` 顶层包，Android 保留既有证书（`8b4c2409…ff43`）。正式包位于 `releases/current/`，同哈希副本归档在 `releases/history/1.5.1+38/`；公网三份清单已独立验签，匿名资产请求返回 303。
- 生产 Odoo 已升级 `lab_team_web 19.0.1.4.1 → 19.0.1.4.2`、`lab_workflow 19.0.2.0.11 → 19.0.2.0.12`；其他模块保持 `lab_catalog 19.0.2.0.33`、`lab_eda 19.0.1.0.7`、`lab_inventory 19.0.1.1.3`，网关未改（仍为 `p3-public-20261217-build37`）。升级前备份 `/var/backups/lc-elc/20261218T072104Z-before-upgrade`，客户端指针备份 `/var/backups/lc-elc/client-stable-before-1.5.1-38-20261218`。
- 验证：Flutter 串行全量 `650 passed / 5 skipped / 0 failed`；三端源文件逐项核对 246 项；回环与公网三端 stable 清单一致且签名有效；Odoo、nginx、cloudflared 均 active，回环 `/web/login` 200，公网 `/team` 200，`/lab/overview` 匿名 303，升级后 Odoo 日志错误数 0。真机覆盖安装与真实登录浏览器逐页核对仍待补。

## 2026-12-18 已有袋重复入库拦截与网页时间修复（已部署）

- `lab_workflow` `19.0.2.0.11 → 19.0.2.0.12`：入库接口拒绝把已有实物袋（`supplier_qr` 为 `LABB:…`）再次作为新袋入库，也拒绝复用已存在的 `trace_code`，避免手机端扫描借出袋后生成新追溯码与重复库存；返回 `PRECONDITION_FAILED`（`existing_bag` / `duplicate`），零新袋、零库存移动。
- Flutter 入库与归还：扫描已有 `LABB:` 袋时入库页清空待入库选择并提示改用「归还」或「扫码上架」；归还页新增扫码定位未还领料行，支持多匹配选择。服务端守卫同时覆盖旧版仍提交 `supplier_qr=LABB:…` 的客户端。
- `lab_team_web 19.0.1.4.2`：`workflow_config` 下发 `tz_offset_minutes`，`LC.fmt.datetime` / `LC.fmt.date` 按用户时区（未配置时回退浏览器本地时区）换算 Odoo UTC 时间，修复作业流水 `04:46:38` 应为 `12:46:38` 的问题；笔记时间与 EDA 令牌时间同步改用统一格式化。
- 验证：JS 22/22 通过；`lab_team_web` Python 286 项（4 个 Odoo 用例跳过）通过；Flutter 全量 650 通过 / 5 跳过 / 0 失败；WSL 隔离 Odoo 19 + PostgreSQL 14 安装升级 `lab_catalog 19.0.2.0.33` / `lab_team_web 19.0.1.4.2` / `lab_workflow 19.0.2.0.12` 成功，2 项新增入库守卫测试 0 失败；`repo_check` 65 项 / `--verify-payloads` 93 项 PASS。生产已部署上述两个模块；三个错误新增袋撤销与网页实物袋写管理入口仍未实现。

## 2026-12-17 网页 iBOM 桌面滚动与模板值修复（2026-12-18 网页部分已部署）

- `lab_team_web` `19.0.1.4.1 → 19.0.1.4.2`：桌面端 BOM 列表勾选「备 / 焊」时原地同步复选框与进度，不再清空重建整张列表导致 `scrollTop` 归零；列表因展开位号或选择行重建时保留滚动位置，搜索、筛选与新开 iBOM 才回到顶部。旧 iBOM 数据里的 `={Value}` / `={Manufacturer Part}` 模板字面量显示改用库存名称、C 码或位号兜底。
- `jlc-eda` `4.9.0 → 4.9.1`：PCB 原语兜底读取复用 `resolveTemplateName()`，把 `getState_Name()` / `getState_ManufacturerId()` 中的 EDA 模板展开为真实值、型号与厂商，不再写入 `={...}`。
- 验证：`jlc-eda` 单元 306 项 + 26 项包测试通过，`4.9.1` 候选包已重建于 `src/jlc-eda/build/`；`lab_team_web` Python 285 项（4 个 Odoo 用例跳过）通过。网页部分已随 `lab_team_web 19.0.1.4.2` 部署；EDA `4.9.1` 仍为本地候选，未分发、未在真实 EDA 宿主验收，真实登录浏览器复测仍待补。

## 2026-12-17 网页库存概览 500 修复（已部署）

- `lab_team_web` `19.0.1.4.0 → 19.0.1.4.1`：修复 QWeb 模板中的 `%%` 被 Odoo 19 视图加载折成 `%` 后触发的 `ValueError: incomplete format`。库存健康分布与项目配套进度条改为由控制器预生成宽度样式，并新增所有 QWeb 视图禁止 `%%` 的回归检查。
- 验证：`lab_team_web` 纯 Python 284 项通过 / 4 跳过；隔离 Odoo 19 + PostgreSQL 14 登录后 `/lab/overview`、`/team/lab/overview` 均返回 200，健康条与项目进度条样式正常，日志无错误。
- 生产已部署：升级退出码 0、0 条 ERROR/CRITICAL/Traceback，81 个模块文件校验一致，`ir_ui_view` 已含预计算样式；odoo/nginx/cloudflared active，回环 `/web/login` 200，公网 `/team` 200，概览匿名入口 303 跳转登录。升级前备份 `/var/backups/lc-elc/20261217T132328Z-before-upgrade`。真实账号登录后的浏览器逐页回归仍待补。见[修复交接](maintenance/handoffs/2026-12-17-web-overview-percent-500.md)。

## 2026-12-17 客户端 1.5.0+37 stable

- 生产 Odoo 五模块和 168 条精确网关路由上线。Windows、Android、Linux stable 更新清单已切换，公网独立验签通过。见[生产发布交接](maintenance/handoffs/2026-12-17-tri-platform-rollout-production.md)。

### 候选验证

- Windows、Android、Linux 候选统一归档至 `releases/candidates/1.5.0+37/`。桌面和手机视口完成库存、项目与 iBOM 视觉复审；库存健康彩条显示列为待修项。

## 2026-12-16 桌面 Dock 全宽（本地候选）

- Windows / Linux 宽窗口的顶部 Dock 与正文两侧对齐，四项等宽。安卓与窄窗口继续使用原布局。

## 2026-12-16 仓库目录归并与构建依赖迁移（本地，未发布）

- 产品源码收拢为 `src/flutter/`（234 文件）、`src/odoo/addons/`、`src/jlc-eda/`（77 文件）；
  Ubuntu 运维、crawler 与网关收拢到 `deploy/ubuntu22.04/`；平台与采集指南进入 `docs/development/`
  与 `docs/operations/`。现行成品及从 Claude 快照找回的历史包统一从根 `releases/` 取用/索引。
- 新增 `tools/project_paths.py` 与 `tools/prepare_server_package.py`，改写 `build_client.py`、
  `release.py`、`generate_routes.py`、`repo_check.py`、`offline_bundle.py` 等工具及组件/载荷登记，
  使构建、路由、签名恢复、精臣运行时恢复和打包从新目录寻址；Windows 打印插件支持离线 Pdfium 参数，
  Linux 增加 `--pdfium-dir`/`--pkg-config-path` 显式依赖入口。
- 验证：`repo_check` 65 项 / 0 error（`--verify-payloads` 93 项），路由 164 条一致，维护测试 15 项；
  Flutter 614 通过 / 5 跳过 / 0 失败，三端原生构建成功，Android 证书与既有 stable 一致；
  EDA 276 单元 + 22 包测试、打包校验及全新目录 `npm ci --offline` 通过；Odoo 19 + PostgreSQL 14
  隔离安装/升级 `lab_catalog`、`lab_team_web` 均 installed。未改业务行为，未提交、未推送、未生产部署。
- 已补齐历史原件的离线恢复、现行成品恢复副本及 Linux 候选打包。14 项旧缓存和重复副本已清理，记录在
  `local/manifests/cleanup-applied-20261216.json`，历史发布关联与原件保留。既有网关 `pending/enter`
  白名单缺项与 `legacy_entry_rules.py` 的 13 条方法规则失败保持原状，非本次迁移引入。

## 2026-12-16 库存概览公网路由补齐

- 网关模板为 `/team/lab/overview` 与 `/lab/overview` 补齐仅允许 GET/HEAD 的精确转发。
- CI 核对网页控制器、网关模板和渲染结果。公网版本 `p3-public-20261216-overview-v2` 已发布，两条匿名入口均正确跳转登录。

## 2026-12-15 网页库存概览、冻结检索栏与两阶段加载

- `lab_team_web` `19.0.1.3.10 → 19.0.1.3.11`、`lab_catalog` `19.0.2.0.31 → 19.0.2.0.32`：
  生产升级脚本退出码 0，回环 `/web/login` 返回 200。库存概览公网验收待补。
- 网页新增「库存概览」路由 `/team/lab/overview`（根别名 `/lab/overview`），导航置于「仓库」之前，
  欢迎页入口也放在首位。概览与客户端口径一致：器件种类、有库存器件、仓位数、实物袋数、
  `stock.quant` 在库数量合计，并显示前 5 个仓位及前 10 个有库存器件；无目录权限与无实验室库存权限
  的数据源分别降级，不阻断另一部分。图片继续优先精确白名单 CDN，失败回退代理，再失败显示无图。
- 器件检索 `/lab/api/catalog/search` 新增 `without_stock` 过滤（与 `stock_only` 互斥，后者优先）。
  网页首屏只取有库存器件；「加载更多」先翻完有库存游标，再切换无库存游标；勾选「只看有库存」
  时永不请求无库存。搜索重置、分类切换与立创资料合并保持独立请求序号，避免旧响应覆盖新结果。
- 桌面（≥900px）检索栏按真实顶栏/自身高度 sticky 在顶栏下方，分类侧栏从其下方继续粘性固定，
  滚动只让结果卡片移动；≤899px 搜索栏恢复文档流。概览统计卡、面板和器件列表均自适应，
  窄屏单列，320–2560px 静态预览无横向溢出。
- 本地验证：`lab_team_web` 纯 Python 全量 248 项（244 通过 / 4 个 Odoo 用例跳过，exit 0），
  其中新增库存概览/冻结检索/两阶段分页契约 10 项；`lab_catalog` 新过滤契约 3 项通过；
  `team.js` 语法与 `pages.xml` 解析通过；Edge 交互预览覆盖库存/无库存分页、零库存首次结果、
  「只看有库存」、搜索重置与滚动固定。未跑 Odoo HttpCase，未用真实账号或真实数据验收，未部署。

## 2026-12-15 网页自适应布局（已部署）

- `lab_team_web` `19.0.1.3.9 → 19.0.1.3.10`（2026-12-15 生产部署）：
  - 内容最大宽度 `--lc-wrap` 由 1180px 调整为 2800px，新增 `--lc-gutter: 24px`（≤560px 为 16px）；
    页眉、主区和桌面/窄屏外壳共用同一流式宽度公式。
  - 桌面主导航 `clamp(200px, 13vw, 236px)`、分类侧栏 `clamp(220px, 18vw, 264px)`，
    间距使用 `clamp()`；器件卡片网格使用 `repeat(auto-fill, minmax(220px, 1fr))`，
    由可用宽度自动决定列数；移除 ≤375px 的 12px 固定宽度覆盖。
  - ≤560px 仍为单列紧凑信息行；≤1023px 内容主区宽度 100%，避免外壳与 main 双重收缩。
- 本地验证：`lab_team_web` 纯 Python 238 项（234 通过 / 4 个 Odoo 用例跳过，exit 0），其中新增
  6 项自适应布局契约；Edge 159 headless 静态预览在 320/375px 为 1 列、1366px 为 3 列、
  1920px 为 5 列、2560px 为 8 列，各断点无横向溢出且左右安全边距一致。
- 生产部署：`upgrade_modules.sh` 顺序执行备份 → 停服 → 换码 → `-u lab_team_web` → 健康检查 → 启动，
  退出码 0、0 条 ERROR/CRITICAL/Traceback；`ir_module_module` 为
  `lab_team_web 19.0.1.3.10` installed，模块 70 个文件与部署源包一致。升级前备份为
  `/var/backups/lc-elc/20261215T120600Z-before-upgrade`（`db.dump` SHA256
  `82d9306992ad9c75bdd3ec46dd284306b35cf70ccb86361ce18ff7176ea73051`；
  `filestore.tar.gz` SHA256 `96648e2f464ca15e8c0b44dfbf4765370d16243e151a9c153be9a5078cad5ff2`）。
  Odoo、nginx、cloudflared 均 active，回环 `/web/login`、`/team` 200；公网 `/team` 200，
  `team.css?v=5b018ce46bdc`（64,013 B）已含 2800px、24px gutter 与 auto-fill 规则。未改网关、
  `lab_catalog`、`lab_workflow`、`lab_eda` 或客户端。未跑 Odoo HttpCase，未用真实账号逐页验收。
- 当前 active server 源清单为 `maintenance/registry/source-server-web-adaptive-deployed-20261215.json`；
  部署前实现快照 `source-server-web-adaptive-20261215.json` 保留不动。

## 2026-12-15 网页器件图片短期修复（已部署）

- 根因：生产 nginx 日志 2026-12-01 08:53 至 2026-12-15 16:52 记录 `/lab/api/asset` 1,028 次
  403。服务器 DNS 把 `alimg.szlcsc.com`、`atta.szlcsc.com` 解析到 Clash fake-ip 段
  `198.18.0.0/15`，`lab_catalog` 的 SSRF 校验拒绝该地址，代理因此失败；网页 CSP 原只允许
  `img-src 'self' data:`，又不能像手机端一样直连 CDN。
- 本地实现：网页图片对上述两个精确 HTTPS CDN 主机直连，失败后只回退一次既有
  `/lab/api/asset` 代理，代理仍失败才显示原无图占位。覆盖 `lab_team_web` 服务端渲染列表/详情、
  动态检索卡片和 `lab_catalog` 统一器件库卡片/详情；手册与其它资料链接仍只走代理。
  `<img>` 统一带 `referrerpolicy="no-referrer"`；`_is_blocked_ip` 与代理白名单未放宽。
- 网关模板只把 CSP 的 `img-src` 扩为 `'self' data: https://alimg.szlcsc.com
  https://atta.szlcsc.com`，`script-src` / `connect-src` 仍为 `'self'`。
- 生产已部署 `lab_team_web 19.0.1.3.9`、`lab_catalog 19.0.2.0.31`：升级退出码 0、0 条
  ERROR/CRITICAL/Traceback，服务 active，`/web/login` 200，`ir_module_module` 版本已核对；
  升级前备份为 `/var/backups/lc-elc/20261215T101441Z-before-upgrade`。
- 网关已从 `p3-public-20261203-v1` 切到 `p3-public-20261215-v1`，`nginx -t` 通过并重载；
  公网 `/team` 返回 200 且 CSP 已含两个精确图片 CDN，静态 `team.js` 已含新回退逻辑。
  用户网络直接访问生产目录中的 `alimg` 图片返回 200 `image/jpeg`。短期方案不修服务器
  fake-ip/DNS 根因，直连失败后的代理回退仍可能受 403 影响。
- 验证：网页纯 Python 全量 232 项（228 通过 / 4 个 Odoo 用例跳过）、器件库图片契约 4 项、
  网关 CSP 契约 23 项通过；两个 JS 文件通过 Node v24.13.0 语法检查。部署后确认 Odoo 启动日志
  0 条 ERROR/CRITICAL/Traceback；未跑 Odoo HttpCase 与真实账号浏览器逐页验收。详见
  [图片短期修复部署交接](maintenance/handoffs/2026-12-15-web-image-cdn-deployment.md)。

## 2026-12-15 文档同步（Claude / DeepSeek 会话状态回填）

- 按 Claude 主会话、DeepSeek Harness 的 `lc_elc` 会话记录、当前源码与 registry 同步
  README、CURRENT_STATE、KNOWN_GAPS、CLIENT / RELEASE /
  API / 两阶段入库契约、设计说明、组件 README 和版本登记；补齐 2026-12-10–14 的客户端、
  `lab_workflow` 与 `lab_catalog` 变更记录。
- 把制袋后「确定录入系统」/个人持有、四格导航与统一 Dock、SMT 优先抓取及后台补全写入现行文档；
  明确 EDA 真实宿主验收、真机覆盖安装与生产完整链路仍未通过。
- 记录 DeepSeek 12-14–15 会话中的未决事项：下一版本「归还/入库合并入口」尚待确认、BagScan 仅调研
  未采用、旧器件条目一次性回填未执行；在 API 文档补充手机 App ↔ 服务器接口总览。
- 重新生成 `maintenance/registry/routes.json`；因源码树内 README 更新，新建 client/server/eda
  的 docs-sync 源清单并切换 active 指针。不修改业务源码、旧发布包、旧 manifest 或历史交接；
  不执行部署、生产写入或推送。

## 2026-12-14 lab_catalog 19.0.2.0.29–.30：SMT 优先与后台非阻塞补全

- **19.0.2.0.29**：官方 SMT 资料完整时直接入库，不再请求 wmsc；官方没有时才回退。
  生产实测 `C41417360` / `C3029359` → done（约 0.4–1.1 秒）。
- **19.0.2.0.30**：SMT 优先且暂缺图片/数据手册的条目写入 `lab_enrich_pending`，由 5 分钟 cron
  `_lab_enrich_degraded(limit=5)` 非阻塞用 wmsc 中文页补图片、数据手册与分类细分，失败最多尝试 5 次。
  生产升级退出码 0、0 条 ERROR、`/web/login` 200，cron 已建立并 active；手动触发验证
  `C41417360` 图片/数据手册由 `False` → `True`。
- 成品构建源清单为 `source-server-catalog-19.0.2.0.30-20261214.json`；docs-sync 后 active 指针为
  `source-server-catalog-19.0.2.0.30-docsync-20261215.json`。本机 Odoo 单测未跑
  （当时无本地 Odoo/PostgreSQL），验证依据为生产真实料号与静态检查。

## 2026-12-13 客户端 1.4.10+36；lab_catalog 19.0.2.0.28

- 客户端 **1.4.10+36** 修复统一 Dock 撑满底栏（`Align` → `Row` + `Flexible`），Dock 贴底、正文恢复。
  三端构建、Ed25519 签名、推送 `lab-client-updates` 与端点验签通过，APK 证书 `8b4c2409…ff43`；
  全量 `flutter test` 614 通过 / 5 跳过 / 0 失败；真机覆盖安装未验收。
- **lab_catalog 19.0.2.0.28**：wmsc 详情/中文页任意网络失败时，若官方 SMT 已有资料就降级用
  SMT 入库；生产实测 `C41417360` / `C3029359` → done。

## 2026-12-12 客户端 1.4.9+35：统一玻璃 Dock

- 把统一玻璃 Dock 落入真实 App：图标在上、标签在下，透明滑动高亮片，去掉旧四分体框和小三角；
  四格为库存概览 / 器件库 / 仓位 / 项目。三端发布并验签；测试 614 通过 / 5 跳过 / 0 失败。

## 2026-12-11 客户端 1.4.5+31–1.4.8+34；lab_catalog 19.0.2.0.27

- **1.4.5+31**：制袋后「确定录入系统」进入个人持有（库存仍为 0，只有归属记录），入库可改数量并按
  `max(0, 初始 − 实际)` 记个人消耗；底部四格导航与器件库搜索。构建记录 630 通过 / 5 跳过 /
  3 失败（均为既有托盘/器件库 UI 用例，随后修复）。
- **1.4.6+32**：器件卡「入库/领料」点击区 28px → 44px；库存概览统计行改为 3+2；633/5/0。
- **1.4.7+33**：点击「（待补全）」待入库行按 C 码抓取并就地补全；634/5/0。
- **1.4.8+34**：打开/刷新待入库列表自动抓取「（待补全）」行，每条尝试一次，失败后可手动重试；634/5/0。
- **lab_catalog 19.0.2.0.27**：wmsc 商品接口缺少某 C 码时，改用已取得的官方 SMT 资料入库并回填
  模板名称；生产实测 `C19398` → done。

## 2026-12-10 lab_workflow 19.0.2.0.10：制袋后「确定录入系统」与个人持有

- 新增待入库状态「已录入」（`entered`）：只有制袋人可见（归属 `owner_id`，不加 `holder_id`），
  **库存仍为 0**，不建袋/批次/库存移动；入库后保留 `owner_id` / `entered_at`，只对 `entered`
  入库按 `max(0, 初始 − 实际)` 记个人消耗；支持取消、扫码查看详情（`lab_pending_resolve`）与
  单独打印，入库流程不放打印入口；暂不支持转交，暂按个人领用不绑项目。
- 服务端 `lab_workflow 19.0.2.0.9 → 19.0.2.0.10` 与 `lab_team_web` 已部署生产；升级退出码 0、
  0 条 ERROR，隔离 scratch 库测试 `0 failures of 132`（3 个 HTTP 用例因离线绑定端口限制报错）。
  证据见 [个人持有交接](maintenance/handoffs/2026-12-10-bag-entry-holding.md)。

## 2026-12-04 设计系统：三端主题统一 + 三份功能地图

- **主色统一**：网页、Flutter 客户端、EDA 插件在两个主题下都用荧光绿 `#c9ff3f` 作填充，
  配深色字 `#0a0d06`（16.64:1）。插件浅色主题原先是墨绿 `#3d7a00` + 白字，是唯一的例外。
- **强调色拆成两个 token**：荧光绿当文字放在浅色底上只有 1.05:1，不可读；同色相要达到
  4.5:1 必须降到 `#517000`。所以 `accent-fill`（填充）与 `accent-ink`（文字/图标）分开，
  浅色主题的文字强调色用 `#517000`（5.14:1）。Flutter 新增 `accentInk` 字段并迁移 8 处
  文字/描边用法；网页端 `--lime` / `--lime-ink` / `--on-lime` 三个 token 落地。
- **新增 `docs/design/`**：`tokens.json`（唯一权威，含各端变量名对照）、`PRINCIPLES.md`
  （7 条硬规则 + 已知偏离清单）、`components.md`（11 类组件，含真实反例）、
  `maps/{web,app,eda}.html`（三端功能地图）、`inventory-*.json`（清点原始数据）。
- **清点结果**：网页 21 个界面 / 34 个组件 / 21 条不一致；客户端 26 / 31 / 19；
  插件 9 / 25 / 24。客户端那份额外做了对抗性复核，纠正 8 处、补 13 项遗漏；
  网页与插件的复核因 API 额度用尽未执行，地图上已明确标注「未做对抗性复核」。
- **`repo_check` 新增 10 项设计校验**：CSS 不得引用未定义的自定义属性（引用后浏览器会丢掉
  整条声明，元素失去背景而不是回退）、荧光绿填充不得配白字、设计文档与三份地图必须存在。
  注入一个未定义变量验证过会被抓到——同时立刻发现并修掉了 `team.css` 里两处引用未定义的
  `var(--accent)`。
- **插件 4.5.6 → 4.6.0**：`.eext` 141,615 B / `1fa4627f…3f1a`，276 单元 + 22 包测试通过。
  包测试从钉死旧色值改为断言「两个主题都用荧光绿 + 深色字、且不存在白字压荧光绿」。
- **测试**：插件 276 + 22；客户端 `flutter test` 563 通过 / 5 跳过；网页 224 通过 / 4 跳过；
  `repo_check` PASS 65 项 / 0 error。

## 2026-12-03 EDA 插件 4.5.6：剩余原生下拉全部自绘

- 4.5.4 只替换了 `el('select'` 单行写法的三处；换行写法的 7 处漏了（工程资料子板、
  拣货项目/子板/领用人、用料项目/领用人、出库项目/领用人）。
- 新增 `selectBox(attrs, optionEls)`：选项仍用 `el('option', { value }, 文案)`，内部转自绘下拉。
- 包测试改为禁止 iframe 里出现任何 `'select'` 构造。
- 成品 `releases/4.5.6/lab-inventory-odoo_v4.5.6.eext` 140,837 B / `e31803c3…33bd`。

## 2026-12-03 EDA 插件 4.5.5：下拉补玻璃质感

- 4.5.4 的 `.dd-list` 引用了 `--dd-bg` 但没定义，背景声明被浏览器丢弃，列表整块透明，
  下面的文字直接透出来。
- 浅色/深色各定义 `--dd-bg`（约 90% 不透明），加 `backdrop-filter: blur(20px) saturate(150%)`
  和高光内边，变成玻璃质感而不是全透。
- 成品 `releases/4.5.5/lab-inventory-odoo_v4.5.5.eext` 140,220 B / `20cb45bf…c9fb`。

## 2026-12-03 EDA 插件 4.5.4：下拉改成自绘

- 原生下拉的弹出层由浏览器绘制，EDA 内嵌 Chromium 里是白底 + 未选中项浅灰字，
  几乎看不清；`color-scheme: dark` 也不生效。
- 新增 `dropdown()`：按钮 + 固定定位列表，深色底、当前项高亮；选一项、点外面、Esc、
  滚动或缩放关闭，打开时聚焦当前项。三处原生下拉（分类、对比来源、PCB 板卡）全部替换。
- 包测试新增：iframe 里不得再出现原生 select。
- 成品 `releases/4.5.4/lab-inventory-odoo_v4.5.4.eext` 139,751 B / `6b72be62…fee5`。

## 2026-12-03 EDA 插件 4.5.3：需求总数包含无 C 编号器件

- 统计口径修正：`需求总数` = 有编号行的需求 + 无编号器件的数量。无编号器件本来就按
  「值 + 封装」比较，需求属于这张板；旧口径只数有编号的行，整块板无编号时显示 0。
- 统计下方注明：无编号器件的需求计入总数，但不计入可用量与缺口。
- 成品 `releases/4.5.3/lab-inventory-odoo_v4.5.3.eext` 138,308 B / `7d23e556…e41e`。

## 2026-12-03 EDA 插件 4.5.2：合并「库存对比」卡片，修深色下拉

- 「PCB 板卡」与「原理图库存与库位」合并为一张「库存对比」卡：单一下拉「对比来源」
  （选中器件 / 当前图页 / 已加载图页 / 当前工程 BOM / PCB BOM），选 PCB BOM 才出现板卡下拉。
  换来源清空上一次结果，板卡选择保留。
- 深色模式下 `<select>` 弹出层是白底：给 `:root` 补 `color-scheme: dark`。
- 成品 `releases/4.5.2/lab-inventory-odoo_v4.5.2.eext` 137,853 B / `97258915…4059`；
  276 单元 + 21 包测试通过（新增「只有一个 BOM 面板」）。

## 2026-12-03 EDA 插件 4.5.1：读取 PCB BOM 后统计全为 0

- 现象：点「读取该 PCB BOM」后，BOM 行数/需求/缺口全是 0，看起来没读到任何东西。
- 第一处：`BOM 行数` 只数有立创 C 编号的行；没有编号的器件按值+封装并进主表，
  但统计里没有对应计数。新增「无 C 编号」，两者都为 0 时再给一句明确提示。
- 第二处：`readPcbBom` 只试一次带 `Add into BOM` 过滤的导出。个别 EDA 版本不认这个过滤，
  会回一份只有表头的 CSV；项目 BOM 路径一直有「不带过滤再试一次」的兜底，PCB 路径漏了。
  现在补上，重试成功会留一条 warning。
- 成品 `releases/4.5.1/lab-inventory-odoo_v4.5.1.eext` 137,239 B / `f2480eea…b278`；
  276 单元 + 20 包测试通过。

## 2026-12-03 部署 lab_eda 19.0.1.0.6 与网关更新端点

- `lab_eda` 19.0.1.0.5 → 19.0.1.0.6：新增公开只读的 `GET /lab/api/eda/plugin/latest`。
  走 `upgrade_modules.sh`，备份 `/var/backups/lc-elc/20261203T104735Z-before-upgrade`，
  退出码 0，0 条 ERROR/CRITICAL/Traceback；`ir_module_module` 显示 19.0.1.0.6 installed。
- 网关新增 release `p3-public-20261203-v1`（148 条精确 location），加
  `location = /lab/api/eda/plugin/latest { limit_except GET HEAD ... }`；
  `nginx -t` 通过后 reload，cloudflared 仍 active。旧 v3 保留可回滚。
- 验证（本机 18443 监听）：GET 返回 `{"ok": true, "data": null}`（200），
  POST 返回 403，`GET /team` 200，`POST /lab/api/eda/bootstrap` 仍返回 MISSING_TOKEN 信封。
- 公告参数尚未填写，所以 `data` 为 `null`，插件暂不会提示更新。

## 2026-12-03 EDA 插件 4.5.0：自更新检查

- 新增菜单「检查更新」：GET 公开端点 `/lab/api/eda/plugin/latest`，比较版本号，
  有新版本时打开服务器登记的下载地址，并提示用扩展管理器重新导入。
- 打开面板时静默检查一次；同一版本每个进程只提示一次，网络失败只写 debug 日志。
- 端点公开、不带密钥：密钥过期或被吊销时仍然能知道该升级。
- 服务端 `lab_eda 19.0.1.0.6` 新增该路由（只公布 `ir.config_parameter` 里登记的
  版本/地址/哈希/说明，服务端与插件两端都校验版本形状和地址），网关加一条
  GET/HEAD 精确 location。**两者都尚未部署**，所以 4.5.0 的检查现在会静默失败。
- 测试：插件 274 单元 + 20 包；`lab_eda` 新增 8 项纯逻辑用例；网关契约与渲染测试通过。
- 成品 `releases/4.5.0/lab-inventory-odoo_v4.5.0.eext` 136,332 B / `d94674f1…bd38`。

## 2026-12-03 部署 lab_team_web 19.0.1.3.8，仓库对齐生产

- 生产 `lab_team_web` 19.0.1.3.7 → 19.0.1.3.8（器件详情页 500 修复）。走 `upgrade_modules.sh`：
  备份 `/var/backups/lc-elc/20261203T021338Z-before-upgrade` → 停服 → 换码 → `-u` → 健康检查 → 起服。
  退出码 0，0 条 ERROR/CRITICAL/Traceback，`odoo.service` active，`/web/login` 200，
  `ir_module_module` 显示 `lab_team_web 19.0.1.3.8 installed`。
- 核对生产时发现 `lab_catalog` 生产实装 `19.0.2.0.26`，仓库源码还停在 `19.0.2.0.25`，
  且差的不只是版本号：生产多一处 `mark_used` 的 `SerializationFailure` 处理及其测试。
  已按生产实物同步回仓库（`__manifest__.py`、`models/lab_lcsc_key.py`、
  `tests/test_catalog_fetch_inline.py`），`components.json` 改为 `.26`。
  不同步的话，下次从仓库部署会把这一修复覆盖掉。

## 2026-12-02 EDA 插件 4.4.2：补齐 URL 解析器与 WHATWG 的差异

- 4.4.1 用自包含解析替掉了宿主不可用的 `new URL()`，但四处行为与 WHATWG 不一致：
  点段不折叠（`/odoo/../web`）、authority 里的 `%40` 绕过凭据检查、非法 IPv4
  （`1.2.3.4.5`）被接受、控制字符被原样保留。四者都已补齐，合法地址行为不变。
- 验证：260 单元 + 20 包测试通过；34 个合法输入与 Node `new URL()` 差分 0 处不一致，
  19 个非法输入全部拒绝。`.eext` 133,868 B / `6634c6a6…ed6a`，源清单
  `source-eda-4.4.2-20261202-r6.json`。仍未在真实宿主验收。
- 包测试的假宿主沙箱补齐为宿主实际的 116 个被屏蔽全局（原先只挡 13 个），并新增静态守卫：
  运行时代码出现 `new <被屏蔽全局>(` 或 `structuredClone()` 之类即失败。这两处改动不参与打包，
  成品字节不变。

## 2026-12-02 网页端器件详情 500（lab_team_web 19.0.1.3.8）

- 现象：`https://team.l-creation.club/lab/items/lcsc:C2887273` 返回
  `Internal Server Error`，日志里是
  `TypeError: 'datetime.datetime' object is not subscriptable`，
  模板 `lab_team_web.page_detail`，元素 `<td t-esc="(bag.get('receipt_date') or '')[:10]"/>`。
- 根因：Odoo 19 的 `search_read` 经 `Field.convert_to_read` 返回**真正的
  `datetime.datetime`**（不是字符串），模板对它做 `[:10]` 必然抛错，整页 500。
  之前只在 JSON 接口路径上验证过（那里由 `json_default` 转成字符串），
  网页模板路径没有测试覆盖。
- 修复：`tools/paths.py` 新增 `format_date()`（接受 datetime/date/ISO 字符串，
  空值给占位符，不抛异常）；`shell_context()` 注入 `format_date`；
  模板改为 `format_date(bag.get('receipt_date'))`。
- 测试：新增 6 项纯 Python 用例（datetime/date/ISO/空值/未知形状）和 1 项静态契约
  （模板不得再对 `receipt_date` 切片）。`lab_team_web` 224 项离线测试通过（4 跳过）。
- **未部署**：生产仍是 19.0.1.3.7，需要本轮授权后 `-u lab_team_web`。

## 2026-12-02 EDA 插件 4.4.1：修复「保存并连接」永远报地址无效

- 现象：面板填 `http://192.168.31.105:8069`（或任何地址）点「保存并连接」，反复返回
  `CONFIG / 服务器地址必须是完整的 http(s) URL / {"serverUrl":"invalid"}`，状态始终未连接。
- 根因：EDA 专业版把扩展入口放在 `with (sandbox) { ... }` 里执行，宿主沙箱对象把全局
  `URL` / `URLSearchParams` 显式置为 `undefined`（`pro-api 0.3.93` 的 `fc()` 字面量）。
  `normalizeBaseUrl` 的 `new URL(text)` 因此必然抛 `TypeError`，被 catch 当成格式非法。
  这与插件早已为 `btoa`/`atob`/`TextDecoder` 做兜底是同一类宿主限制。
- 修复：`normalizeBaseUrl` 改为自包含解析（协议白名单、禁止凭据/查询/锚点、主机小写、
  默认端口归一、保留路径前缀），不再依赖任何全局 URL 构造器。
- 回归：新增「宿主沙箱把 URL 置为 undefined」的单元测试，并在 `entry-host.test.js` 的
  假宿主里同步 `URL: undefined`，直接走 `config.save`。
- 验证：256 单元 + 19 包测试通过，`verify-package` PASS；`.eext` 132,142 B /
  `f3a3f25c…d8d4`，源清单 `source-eda-4.4.1-20261202-r5.json`。仍未在真实宿主验收。
- 随后的代码审查又发现解析器与 WHATWG 的四处差异（点段、`%40` 凭据、非法 IPv4、
  控制字符），已在 **4.4.2** 修复并单独登记；4.4.1 的包与登记保持原样不覆盖。

## 2026-11-30 项目用料 v2 上线；客户端 1.4.4+30

- 服务端 `lab_workflow 19.0.2.0.9`、`lab_team_web 19.0.1.3.7`、`lab_eda 19.0.1.0.5` 已部署，
  工程资料、子板与拣货单模型随 `-u` 建表；网关重建为 `p3-public-20261130-v2`。
- 公网全站 530 定位为 cloudflared 缓存 Clash fake-ip 边缘地址、地址池耗尽；
  重启 cloudflared 后恢复。`lc-bore-*` 为废弃入口，与本故障无关。
- 客户端 `1.4.4+30` 新增货架拣货页（`/pick`：拣货单列表、扫袋匹配、确认、取消；未知结果不自动
  重试）与项目下拉；工程资料的列表与下载只在网页端。三端构建通过（563 通过 / 5 跳过），
  已签名并切换 stable，公网三份清单验签通过。未做真实设备安装，未推送远端。
- EDA 插件 4.4.0：公网网关漏登记 `/lab/api/eda/catalog/value_match`（插件每次跑 BOM 都会 404），
  网关发布 `p3-public-20261130-v3` 补齐；新增契约测试从 `lab_eda_api.py` 的 bearer 路由反查白名单，
  缺一条即失败。插件包重建后与已发布产物逐字节一致。

## 2026-11-29 项目用料 v2 第二段（EDA 4.4.0 + 网页拣货队列）

- 插件新增「同步工程资料」面板：整工程备份 / PCB BOM / 位号坐标 / PCB PDF，
  各来源独立失败、sha256 去重、子板需勾选才创建。
- 网页新增工程资料列表与下载、拣货单队列/明细/取消（软预占，不改库存）。

## 2026-11-29 扫袋直接整袋领用（客户端 1.4.3+29）

- 领料改为以袋为单位：扫 `LABB:` 袋码后按服务端实时可用量整袋提交；
  接口新增 `whole_bag: true`，数量由服务端锁后决定。

## 2026-11-28 项目用料 P0 上线；支持整袋领取

- 项目/子板/BOM 快照、占用与缺料、按袋发料；网页项目管理中心。

## 更早

归档前的记录（2026-10 至 2026-11-27）已并入 TOMC 记忆
`lc-elc-production-state-*` 与各组件 README 的「当前版本」段落，
不再逐条保留在本文件。
