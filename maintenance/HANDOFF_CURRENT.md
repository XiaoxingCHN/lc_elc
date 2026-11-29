# 当前维护交接

- [生产部署与客户端 1.4.4+30 发布](handoffs/2026-11-30-deploy-and-client-1.4.4-30.md)记录 2026-11-30 三模块升级（`lab_workflow 19.0.2.0.9`、`lab_team_web 19.0.1.3.7`、`lab_eda 19.0.1.0.5`）、网关 release `p3-public-20261130-v2`、Cloudflare Tunnel 故障定位与恢复、三端 1.4.4+30 构建/签名/stable 切换与验签结果。
- [项目用料 v2 第二段：工程资料同步与拣货队列](handoffs/2026-11-29-project-materials-v2-sync.md)记录 EDA 4.4.0「同步工程资料」面板（整工程 `.epro`/`.epro2`、BOM、位号坐标、PCB PDF）、网页工程资料列表与下载、拣货单队列/明细/取消，以及 254+18 插件测试与 28/14/34/22 服务端契约测试结果；**未部署、未在真实 EDA 宿主验收**。
- [项目用料 P0 第一段](handoffs/2026-11-28-project-materials-p0-first-slice.md)记录模型/API、Web、EDA 4.3.0 源码、整袋领取修复、隔离 Odoo 29/29 与浏览器验收，以及 2026-11-28 生产部署（三模块 + 网关 release）和备份/回滚。
- [PartLab 功能对照与下版计划](handoffs/2026-11-27-next-release-partlab-comparison.md)记录上次扫描的证据范围、24 项功能对照及建议排期。
- [账号管理接口公网放行](handoffs/2026-11-26-admin-api-gateway-fix.md)记录四个 admin POST 的网关修复与回滚点。
- [登录 CSRF 作用域修复](handoffs/2026-11-26-login-csrf-scope-fix.md)记录 `initNavDrawer` 异常、1.3.3 中间版本和 1.3.4 修复。
- [客户端 1.4.1+27 通道发布](handoffs/2026-11-26-client-1.4.1-27-channel-release.md)记录三端 stable、签名清单、生产备份和未做设备验收。
- [客户端 1.4.1+27 三端构建](handoffs/2026-11-26-client-1.4.1-27-build.md)记录三端成品、哈希和构建环境。
- [双源检索生产部署](handoffs/2026-11-26-dual-source-production-deploy.md)记录两模块上线、网关放行、11 小时停服故障及回滚点。
- [双源器件检索实现](handoffs/2026-11-25-dual-source-catalog-search-implementation.md)记录候选模块、Web 本地优先合并、供应商端点和未验证项。
- [公网库存入口恢复](handoffs/2026-11-25-public-tunnel-recovery.md)记录 Cloudflare 530、Connector 重连和恢复复测。
- [三端构建与 EDA 对齐](handoffs/2026-11-23-client-eda-alignment.md)记录功能、成品和验收范围。
- [应用内更新通道](handoffs/2026-11-23-client-stable-release.md)记录正式 stable、签名来源及备份。
- [网页库位树](handoffs/2026-11-22-warehouse-location-tree.md)记录已上线模块、权限和生产备份。
- [历史文档索引](HISTORY.md)按主题整理历史证据和现行入口。
- [全仓文档同步](handoffs/2026-11-23-project-documentation-refresh.md)记录审查范围、校对依据和文档快照。
- [客户端 GitHub 公开发行](handoffs/2026-11-23-client-github-release.md)记录 Linux 附件、标签及 Windows 和 Android 的分发范围。

## 历史维护交接

### 2026-11-14 旧工作区审核与退役（已删除；补档 2,870 文件）

最新（本条目）：[旧工作区退役交接](handoffs/2026-11-14-workspace-retirement.md)｜[任务](tasks/2026-11-14-workspace-retirement.md)。`F:\lc_elc_workspace` 已于 2026-11-14 审核补档后删除（原 178,156 文件 / 49,676,894,303 B）：138,294 个已迁移目标中 138,107 个仍在，缺失 187 个全为 Flutter SDK 可重建缓存，820 个抽查哈希中 51 个因源码演进不同并已补档旧修订；补档 2,870 文件 / 1,402,575,621 B 到 `local/archive`（workspace-candidates 570、eda/workspace-intermediates 30、evidence/analysis-workspace-20261014 2,219、source-import-before-format 新增 51）；`lcscmigration/components.sqlite3` 与 `data/catalog/checkpoint-20261015` 全量 SHA256 一致，仅保留后者为本机权威副本；`robocopy /MIR /XJ` 删除 176,743 文件 / 46.243 GB、0 失败，F: 可用 64.1 GB → 109 GB；`repo_check.py` exit 0；仅改文档，未 commit/push。记录见 `local/manifests/workspace-retirement-20261114.{json,md}`、`merge-recheck-20261114.{json,log}`、`workspace-purge-20261114.log`。

上一轮（2026-11-10 修复制袋贴标“选择器件无反应”，客户端 1.3.2+10）：[本轮交接](handoffs/2026-11-10-client-1.3.2-selection-fix.md)｜[任务](tasks/2026-11-10-client-1.3.2-selection-fix.md)。按用户“选择器件无反应，你能不能调试好再给我”定位到三条静默路径并修复：选中建议原来经 `_run()`，`_busy` 时直接 return；档案读取返回前界面不变、失败还丢弃选中；面板被外部点击关闭后再次点输入框不重搜。现改为选中当帧提交并显示“已选中，正在读取内部档案…”，读取中禁止建袋，失败保留选中并提示原因；按“是否来自建议”清除选中（详情会把 `lcsc:` 换成 `lab:`）；输入框 `onTap` 重开面板/重搜。定向测试 28 passed（新增 6 条），全量 **340 passed / 5 skipped**，`flutter analyze` 0 error / 0 warning / 119 info。版本 `1.3.1+9 → 1.3.2+10`（旧包不覆盖）。Windows `clients/windows/releases/1.3.2+10/LC_ELC-Windows-1.3.2+10-x64.zip`，18,391,710 B，sha256 `35695044b14c5ad9da502246dd23db0b402d079238e72d0659a391537c992ba0`，19 文件，exe `d9d5be41…1764`，Authenticode `NotSigned`，冒烟 RUNNING→STOPPED；Android `clients/android/releases/1.3.2+10/LC_ELC-Android-1.3.2+10.apk`，74,876,669 B，sha256 `ae6df079106f983aaad2960c969f30d2c77c13a30b1353f8a0517f78d974c493`，1.3.2 / code 10 / minSdk 24，证书 SHA-256 `8b4c2409…9ff43` 与 `local/private/signing/windows-debug.keystore` 一致。Windows 构建两个坑：`--pub-cache` 必须传绝对路径（相对路径会解析到构建副本，`pub get --offline` 报 json_serializable 缺失）；必须用本工作区 `local/pub-cache-windows`（printing 插件带 `PDFIUM_LOCAL_ARCHIVE` 支持）并设 `PDFIUM_LOCAL_ARCHIVE=<repo>/dependencies/windows/pdfium-win-x64-5200.tgz`，否则会去 GitHub 下载（本机 0 字节失败）。active 清单 `source-client-1.3.2-10-20261110.json`（180 文件，tree `d7aca661…cfdb`）；登记 `artifact-client-{windows,android}-1.3.2-10-20261110.json`。**未做**：签名发布清单（需真实 `source_commit`）、客户端更新通道发布（生产写入需授权）、真实登录后的搜索/档案读取、实机安装与升级、打印、扫码、DPAPI、应用内更新；未提交/推送。

上一轮（2026-11-10 Flutter 客户端 1.3.1+9 打包发布）：[本轮交接](handoffs/2026-11-10-client-1.3.1-release.md)｜[任务](tasks/2026-11-10-client-1.3.1-release.md)。按用户“更新flutter客户端”的要求，把工作区里已完成的客户端改动（器件库按需抓取面板、入库/待入库表单内“立即从立创商城抓取”、关键词候选、详情页「刷新资料」、参数搜索）打成可安装包。版本保持 `1.3.1+9`（此前只有 11-08 的 `local/build` 候选，从未进发布目录）。Windows：`clients/windows/releases/1.3.1+9/LC_ELC-Windows-1.3.1+9-x64.zip`，18,386,856 B，sha256 `c0b2e2f01ec09ab1416a84f9f40b02c1c622b13a7243669b7bc91e702388df73`，19 文件，exe `0e9a9bd8…`，Authenticode `NotSigned`；Android：`clients/android/releases/1.3.1+9/LC_ELC-Android-1.3.1+9.apk`，74,876,669 B，sha256 `87c0f8cd64003635e2f1a7dd01cf9e1e39a2da79d074e77f56e50904c3e34594`，1.3.1 / code 9 / minSdk 24，证书 SHA-256 `8b4c2409…9ff43` 与 `local/private/signing/windows-debug.keystore` 逐位一致。两平台 `build_client.py` 三步 exit 0，`flutter test` 各 **334 passed / 5 skipped**，Gradle 602.1s，Windows 冒烟 RUNNING→STOPPED；包内 AOT 均含“立即从立创商城抓取/刷新资料/选这个”。构建默认 `LAB_ODOO_URL=http://192.168.31.105:8069`、`LAB_ODOO_DB=LcHardwareHouse`，新装即走内网直连。active 清单 `source-client-1.3.1-9-20261110.json`（180 文件，tree `c8057727…bd2160`）；登记 `artifact-client-{windows,android}-1.3.1-9-20261110.json`；`repo_check.py` exit 0。**未做**：签名发布清单（需真实 `source_commit`，源码仍在工作区）、客户端更新通道发布（生产写入需授权）、真实登录/入库/领用、打印、扫码、DPAPI、实机安装与覆盖升级、应用内更新下载；未提交/推送。

最新（本条目）：[本轮交接](handoffs/2026-11-10-client-1.3.1-release.md)｜[任务](tasks/2026-11-10-client-1.3.1-release.md)。按用户“更新flutter客户端”的要求，把工作区里已完成的客户端改动（器件库按需抓取面板、入库/待入库表单内“立即从立创商城抓取”、关键词候选、详情页「刷新资料」、参数搜索）打成可安装包。版本保持 `1.3.1+9`（此前只有 11-08 的 `local/build` 候选，从未进发布目录）。Windows：`clients/windows/releases/1.3.1+9/LC_ELC-Windows-1.3.1+9-x64.zip`，18,386,856 B，sha256 `c0b2e2f01ec09ab1416a84f9f40b02c1c622b13a7243669b7bc91e702388df73`，19 文件，exe `0e9a9bd8…`，Authenticode `NotSigned`；Android：`clients/android/releases/1.3.1+9/LC_ELC-Android-1.3.1+9.apk`，74,876,669 B，sha256 `87c0f8cd64003635e2f1a7dd01cf9e1e39a2da79d074e77f56e50904c3e34594`，1.3.1 / code 9 / minSdk 24，证书 SHA-256 `8b4c2409…9ff43` 与 `local/private/signing/windows-debug.keystore` 逐位一致。两平台 `build_client.py` 三步 exit 0，`flutter test` 各 **334 passed / 5 skipped**，Gradle 602.1s，Windows 冒烟 RUNNING→STOPPED；包内 AOT 均含“立即从立创商城抓取/刷新资料/选这个”。构建默认 `LAB_ODOO_URL=http://192.168.31.105:8069`、`LAB_ODOO_DB=LcHardwareHouse`，新装即走内网直连。active 清单 `source-client-1.3.1-9-20261110.json`（180 文件，tree `c8057727…bd2160`）；登记 `artifact-client-{windows,android}-1.3.1-9-20261110.json`；`repo_check.py` exit 0。**未做**：签名发布清单（需真实 `source_commit`，源码仍在工作区）、客户端更新通道发布（生产写入需授权）、真实登录/入库/领用、打印、扫码、DPAPI、实机安装与覆盖升级、应用内更新下载；未提交/推送。

上一轮（2026-11-09 器件详情链路修复，已部署 19.0.1.2.7 / 19.0.2.0.17）：[本轮交接](handoffs/2026-11-09-web-receipt-fetch-entry.md)｜[任务](tasks/2026-11-08-web-receipt-fetch-entry.md)。按用户"我的器件详情呢""修BUG要彻底"把详情链路一次修到底：立创中文详情页现在返回阿里云 WAF 验证页，旧代码让整条抓取失败、把官方 SMT 接口已给出的名称/型号/品牌/封装/库存/价格/参数一起丢掉；现改为**官方事实兜底入库**（分类按官方 `componentType` 名称匹配，匹配不到退回 wmsc 一级分类；无官方数据时仍按可重试错误处理，不假装成功），并新增 `_enrich_stub_templates()` 把"立创物料 Cxxx（待补全）"占位档案就地补全。搜索/详情改按"绑定表 ∪ 档案自身归一化 C 码"取档案，网页入库建的、没有 binding 行的档案也能看到库存/袋/流水；详情页对仅有本地档案的编号显示"资料还没有抓取"的说明。前端 `receipts.js` 同步修正：候选与旧空态不再同屏（`renderCandidates`、`startFetch` 都收起下拉）、`normQuery` 与服务端同口径（`STM32 G437` 也能自动接续）、建袋锁定时点候选只提示不抓取、`done` 无 `item_key` 时不拿旧输入解析。生产验证：`C503071` 由官方兜底收录为 `STM32F407IGH6 / ST / UFBGA-201 / 13 条参数 / 单片机(MCU/MPU/SOC)`，占位档案 #10 名称与型号/封装已回填，`detail('lcsc:C503071')` 返回 13 条参数且 `lab_template_ids=[10]`。版本 `lab_catalog 19.0.2.0.17`、`lab_team_web 19.0.1.2.7`，**已于 2026-11-09 22:12–22:28 CST 分四次部署生产**（备份 `20261109T141243Z / 142322Z / 142603Z / 142847Z`，filestore sha256 `4ac71554…`、`7dfc749b…`、`85cd4dea…`、`da583eee…`；每次 `-u` 退出码 0、0 条 ERROR/CRITICAL/Traceback；服务 active、`/web/login` 带库头 200、日志 0 错误）。测试：`test_p3_ui_consistency.py` 27/27、`test_p3_web_contract.py` 28/28、`test_entry_contract.py` 11/11、`test_lcsc_remote.py` 25/25、`test_lcsc_openapi.py` 23/23、Node 23/23 与 19/19；`repo_check`/`generate_routes --check`/`git diff --check` 均 exit 0；新增 Odoo ORM 用例未在本机数据库执行，已用生产 `odoo shell` 复核等价结果。active 清单 `source-server-web-fetch-entry-20261109-r9.json`（274 文件，tree `4144e419…c9b6`）。**未验证/边界**：不破解立创验证码，中文分类细分与 PDF 文档等待 WAF 自行解除；官方兜底路径未做浏览器手测；请求 17（`STM32F103C8T6` → `C8734`）是修复前失败记录，未自动重跑；未提交/推送。

上一轮（2026-11-09 采购入库无感接续检索 + 器件详情入口，19.0.1.2.4 / 19.0.2.0.15）：[本轮交接](handoffs/2026-11-09-web-receipt-fetch-entry.md)｜[任务](tasks/2026-11-08-web-receipt-fetch-entry.md)。在上一轮"零结果按钮"基础上按用户要求改为**无感接续**：采购入库料号下拉仍先查本地库，本地零结果且服务端给出 `fetch_suggestion` 时，输入静默 800ms 后自动去立创查——关键词只列候选（人选定 C 码后才抓），精确 C 码/完整 MPN 直接抓资料；同一关键词本页只自动打一次、输入一变即取消、抓取中/锁定不触发，原空态按钮保留作显式重试。已选物料卡片新增「查看器件详情（参数 / 文档 / 档案与流水）」，新标签页打开 `/lab/items/<item_key>`（冒号保留，如 `lcsc:C54110218`）。源码 `lab_team_web 19.0.1.2.4` + `lab_catalog 19.0.2.0.15`（14:21 CST 修正：前一笔抓取未结束时改词不再丢掉自动接续——`autoFetchPending` + `resumeAutoFetch()`，旧结果经 `finishFetch(result, query)` 比对输入后丢弃；17:21 CST 修正抓取慢的根因——`wmsc.lcsc.com` 的 AAAA 不可达导致 urllib 逐条试 IPv6、单次搜索 120 秒，改为只解析 IPv4 的 `_IPv4HTTPSConnection` 并在读响应时逐块核对预算，生产实测搜索 0.55s / 详情 0.48s / 中文页 0.36s，部署后原排队请求 14 秒完成（`C503072` 已收录、13 条参数），部署备份 `/var/backups/lc-elc/20261109T092100Z-before-upgrade`，归档 sha256 `6bc3cf32…c701c`，`-u lab_catalog` 退出码 0、0 错误，DB `lab_catalog|19.0.2.0.15|installed`），**已于 2026-11-09 14:21 CST 部署生产**：`upgrade_modules.sh --code-dir ~/lc-deploy-teamweb-20261109T142056Z/mods --modules lab_team_web`，备份 `/var/backups/lc-elc/20261109T062109Z-before-upgrade`（归档 sha256 `898baf77…34aa9a`），`-u` 退出码 0 / 0 条 ERROR·CRITICAL·Traceback；DB `lab_team_web|19.0.1.2.4|installed`，服务 active、`/web/login` 带库头 200、Odoo 返回的 `receipts.js` 含新逻辑、视图 arch 含详情入口、日志 0 错误。测试：`test_p3_ui_consistency.py` 21/21（新增 6 条）、`test_lcsc_remote.py` 25/25（新增 IPv4 断言）、`test_p3_web_contract.py` 28/28、`test_entry_contract.py` 11/11、`test_combobox.mjs` 23/23、`test_workflow_core.mjs` 19/19；`repo_check.py`/`generate_routes.py --check`/`git diff --check` 均 exit 0。active 清单 `source-server-web-fetch-entry-20261109-r5.json`（274 文件，tree `18007fa1…14b48`，清单 sha256 `460ff5ae…f5e4`）。**未验证**：手机端自动接续手感、`not_found`/失败态、限流与"锁被占用退回 cron"；自动查询会提高立创调用量。未提交/推送。首次部署脚本因 `ops/` 暂存漏了 `lc_archive`/`lc_service`/`odoo_restore` 在停服换码后中止，补齐依赖原样重跑成功（数据未回滚）。

上一轮（同日早些时候）：

上一轮内容（19.0.1.2.2 时的记录）：[本轮交接](handoffs/2026-11-09-web-receipt-fetch-entry.md)｜[任务](tasks/2026-11-08-web-receipt-fetch-entry.md)。网页端「采购入库」料号零结果时新增抓取入口。服务端给出 `fetch_suggestion` 才出现按钮：C 号/完整 MPN →「立即从立创商城抓取」，≥5 字符含字母的关键词 →「到立创商城查候选」（门槛由 6 字符下调到 5，`tlv77` 这类前缀因此可用，仍拒绝纯数字）。点击才发请求；同步 15 秒预算，未完成每 1.5 秒轮询 `fetch_status`（最多 60 秒）；抓到后输入收敛为 `lcsc:Cxxxx` 走既有解析，关键词只列候选、选定 C 码后才抓详情。不写库存、不自动建袋。源码 `lab_catalog 19.0.2.0.14` / `lab_team_web 19.0.1.2.2`，**已于 2026-11-09 00:27 CST 部署生产**：`upgrade_modules.sh --code-dir /home/hbut/lc-deploy-20261109/modules --modules lab_catalog,lab_team_web`（脚本本轮新增 `--modules`，原来只认三个业务模块），备份 `/var/backups/lc-elc/20261108T162707Z-before-upgrade`（归档 sha256 `35d17e9e…9ce4d`），`-u` 退出码 0 / 0 条 ERROR·CRITICAL·Traceback；DB 复核 `lab_catalog|19.0.2.0.14|installed`、`lab_team_web|19.0.1.2.2|installed`（`lab_inventory`/`lab_workflow` 未变），`odoo.service` active、`/web/login` 带库头 200、10 分钟日志 0 错误、静态资源已含新代码。注意：首轮部署因 `upgrade_modules.sh` 被 CRLF 化而报 `set: pipefail: 无效的选项名`，改回 LF 后重跑成功，脚本已按 `.gitattributes` 保持 LF。测试：`test_lcsc_remote` 24/24、`test_lcsc_openapi` 23/23、web 三个 Python 用例 28/15/11 全过、`test_combobox.mjs` 23/23、`test_workflow_core.mjs` 19/19；**公网入口已修复**：首次点击抓取返回 `INTERNAL_ERROR`，根因是 Netlify→bore 网关 allowlist 没登记 `catalog/fetch`、`catalog/fetch_status`（请求在网关 404，未到 Odoo）。已切到网关 release `p3-web-20261109T010500Z`（旧 release 复制 + 两条 location，`nginx -t`/`nginx -T` 通过、reload；回滚点 `rollback/project-include.before`，include sha `34289f26…08ef` → `7e9566d6…2371`），公网两端点 200 且到达 Odoo；仓库模板与契约测试同步补齐（34 OK / 13 skipped）。**官方接口边界**：C 码走官方 SMT；官方关键词搜索接口对当前账号"接口权限不足"，`tlv77` 候选仍走 LCSC 网页搜索（只读），选定 C 码后才走官方 SMT。active 清单已切到 `source-server-web-fetch-entry-20261109-r2.json`（274 文件，tree `6946414f…3cb4c2`，清单 sha256 `fb459a5f…3469f9`）。**浏览器实测**：2026-11-09 01:0x CST 用户在手机端重试 `tlv77` 已正常；限流与"锁被占用退回 cron"、`not_found`/失败态仍未实测，未提交/推送。

## 此前交接：2026-11-08 立创官方 OpenAPI 接入（19.0.2.0.13 已部署；凭据已注入 systemd）

最新：[官方接口与 Windows 构建交接](handoffs/2026-11-08-windows-1.3.1-and-openapi.md)｜[任务](tasks/2026-11-08-lcsc-openapi-integration.md)。官方接入地址确认为 `https://open-api.jlc.com`，签名与官方文档示例逐字节对拍一致；按用户指定走 SMT 通道 `/smtOpenApi/smtComponent/selectComponentInfoByCodes`，真实探针 `C17414` 成功（库存 49,946,661、首档价 0.0202、中文参数 7 条）。服务端 `_official_item()` 在抓 C 编号时用官方数据覆盖名称/型号/品牌/封装/库存/价格/参数，分类与文档仍用页面解析；未配置 `LCSC_OPENAPI_*` 时静默回退页面解析，不写库存。源码 `lab_catalog 19.0.2.0.13`、客户端 `1.3.1+9`，**`19.0.2.0.13` 已于 2026-11-08 09:16Z 部署生产**（`-u` 退出码 0、0 条 ERROR/CRITICAL/Traceback，DB 复核 `lab_catalog|19.0.2.0.13|installed`，`/web/login` 带库头 200，`Modules loaded` 09:18:00Z，cron 25 正常；备份 `/var/backups/lc-elc/20261108T091631Z-before-upgrade/`）。`LCSC_OPENAPI_*` 凭据已于 2026-11-08 09:26–09:29Z 注入生产（`/etc/lc-elc/openapi.env` `root:odoo 0640` + `/etc/systemd/system/odoo.service.d/10-lc-elc-openapi.conf` 的 `EnvironmentFile=-/etc/lc-elc/openapi.env`，`daemon-reload` + `restart odoo` 退出码 0）：复核 odoo 主进程四个变量齐备（只记长度 24/18/32/32）、`/web/login` 带库头 200、09:27Z 起 0 条 ERROR；用同一 env 在服务器跑签名探针 `--probe C17414` → `CHANNEL smt`（stock 49,948,000、price 0.0202、params 7、rc 0），临时文件已清理。Windows `1.3.1+9` 候选包已构建：`local/build/windows-1.3.1/candidate-20261108-r1/LC_ELC-Windows-1.3.1+9-x64.zip`（18,386,822 B，sha256 `ebf74cb9…66728a`，`flutter test` 334 passed / 5 skipped），仅进程冒烟，未测登录/打印/扫码。`test_lcsc_openapi.py` 23/23、`test_lcsc_remote.py` 24/24；**Odoo 运行时已实测**（同日，生产库只读 + rollback）：`odoo shell` 内调 `_official_item('C17414')` → `OFFICIAL_OK True`（`stock=49,941,126`、`price=0.0202`、`params=7`、`tiers=6`、`source=openapi_smt`）；不加载凭据时返回 `False`，静默回退符合设计。新 server 清单 `source-server-lcsc-openapi-20261108.json`（274 文件 / tree `740bc540…56e903e`）已激活，`repo_check.py` exit 0 / PASS / 52 项 / 0 错误。**未做**：网页端/客户端真实抓取入库（只直接调了模型方法）、Odoo ORM/HttpCase 用例、Windows 包进 `clients/windows/releases/`、提交/推送。

## 此前交接：2026-11-08 立创资料纯按需抓取（19.0.2.0.12 已部署；客户端包待构建）


最新：[按需抓取交接](handoffs/2026-11-08-on-demand-only-fetch.md)｜[任务](tasks/2026-11-08-on-demand-only-fetch.md)。三个入口（整库搜索、入库/待入库、器件详情）都能对精确 C 码/MPN 当场抓取：服务端 `sync` 15 秒预算内处理这一条，锁被占用或超预算退回每分钟 cron；详情页「刷新资料」只刷当前一条，没有批量入口。新增：**大于 5 个字符且含字母的关键词只换候选**（只调一次立创搜索接口，候选带名称/型号/封装/C 码，不打开详情页、不写库，选定后才抓取）。源码现为客户端 `1.3.1+9` / `lab_catalog 19.0.2.0.12`，**`19.0.2.0.12` 已于 2026-11-08 04:37Z 部署生产**（备份 `/var/backups/lc-elc/20261108T043724Z-before-upgrade/`，树哈希一致、04:38:52Z `Modules loaded`、`/web/login` 200、时间戳行 0 错误）。`flutter test` **334 passed / 5 skipped / 0 failed**，`flutter analyze` 0 error / 0 warning / 120 info，`test_lcsc_remote.py` 24/24，`repo_check.py` **exit 0 / PASS / 52 项 / 0 错误**，新清单已激活。**已部署生产**（2026-11-08 01:00 本地，备份 `/var/backups/lc-elc/20261107T170002Z-before-upgrade/`，odoo active、55 模块、日志 0 错误、模块树哈希一致），`lcsc-crawler.timer`/`lcsc-crawler-stop.timer` 已 `disabled`。**未做**：客户端 `1.3.1+9` 包构建、真实网络端到端手测、DB 版本行查询、Odoo ORM 用例、提交/推送。

## 此前交接：2026-11-07 按需抓取源码已冻结（repo_check PASS）

最新：[冻结任务](tasks/2026-11-07-freeze-catalog-fetch-sources.md)｜[按需抓取交接](handoffs/2026-11-06-catalog-on-demand-fetch.md)｜[部署任务](tasks/2026-11-06-catalog-on-demand-fetch.md)。active 源码清单已切到 `source-server-catalog-fetch-20261106.json`（271 文件 / tree `10c3aa4a…4cf7757f`）与 `source-client-catalog-fetch-20261106.json`（178 文件 / tree `a2d5d42c…6add70abeb`）；`python tools/repo_check.py` **exit 0 / PASS / 52 项 / 0 错误**（原 `frozen-source` 两条错误消除），16 条既有 payload 警告照旧。清单只登记源码哈希，不含可安装产物；生产仍是 2026-11-06 部署的 `lab_catalog 19.0.2.0.10` / `lab_inventory 19.0.1.1.0` / `lab_workflow 19.0.2.0.2` / `lab_team_web 19.0.1.2.1`，未再变更。**未做**：真实网络端到端抓取（三个目标料号）、客户端包构建、推送。

## 此前交接：2026-11-06 器件库按需抓取已部署生产（2026-11-06T14:29–14:31Z）

最新：[按需抓取交接](handoffs/2026-11-06-catalog-on-demand-fetch.md)｜[任务](tasks/2026-11-06-catalog-on-demand-fetch.md)。`lab_catalog 19.0.2.0.10` **已部署**（同批 `-u` 还覆盖 `lab_inventory 19.0.1.1.0`、`lab_workflow 19.0.2.0.2`；`lab_team_web 19.0.1.2.1` 未参与），`-u` 退出码 0、0 条 ERROR/CRITICAL/Traceback。备份 `/var/backups/lc-elc/20261106T142949Z-before-upgrade/`（`db.dump` 118,970,696 B / `40863d50…3ba0d66`；`filestore.tar.gz` 12,819,190 B / `5b9e5d42…a3f5fc0`；旧三模块源码在同目录）。升级脚本仍把 `/web/login` 的 303 判为失败（既有缺陷，不是故障）：独立复核带 DB 头 200、`odoo.service` active/enabled。`ir.cron`「器件库：处理在线补抓队列」（id 25，每 1 分钟）自 2026-11-06T14:31:16Z 起每约 62 秒运行，至 2026-11-07T13:11Z 共 1356 次、0 失败、队列为空；Odoo 日志同期 0 条 ERROR/CRITICAL/Traceback。客户端源码仍 `1.2.0+7`，`flutter test` **326 passed / 5 skipped / 0 failed**、纯 Python 15/15。DB 行已核对（2026-11-07T13:17Z）：四模块 `installed`，`lab_catalog_fetch_request` 表与 7 个索引含部分唯一索引 `lab_catalog_fetch_active_uniq`（`state IN (queued,resolving,fetching)`），`lab_catalog.ir_cron_lab_catalog_fetch` → `res_id=25` 与运行中的 job 25 一致；行数补查（2026-11-07T13:32Z）：`lab_catalog_item` 695,217（与 2026-11-04 相同）、`lab_catalog_param` 4,110,477、`lab_catalog_fetch_request` 0（队列空），数据未受升级影响。**未做真实网络端到端（三个目标料号）、未构建客户端包、未冻结 source manifest。**

## 此前维护交接：2026-11-06 Flutter Liquid Glass 三端候选构建（未发布/未部署）

[三端候选构建交接](handoffs/2026-11-06-client-glass-candidates.md)｜[构建任务](tasks/2026-11-06-client-glass-candidates.md)。客户端 `1.2.0+7` 冻结源保持 177 文件一致。Windows 与 Linux 完整候选包已生成，主会话重算 SHA256 与归档完整性一致；Android 因 16 项 Gradle/Maven 运行时依赖无法离线解析而 blocked，**没有 APK**。三端 Flutter 测试均 319 passed / 5 skipped / 0 failed。Windows 原构建脚本两次失败后由隔离生成目录的私有 CMake 适配完成，不记为原脚本全链通过。真实 GUI、业务、OS 安全存储、扫码、实体打印和性能未验证。候选包只在 Git 排除的 `F:/lc_elc/local/build/`；未发布、部署、提交或推送。

## 此前维护交接：2026-11-06 Flutter Liquid Glass 源码候选（未发布/未部署）

最新：[Flutter Liquid Glass 交接](handoffs/2026-11-06-client-liquid-glass.md)｜[基础层任务](tasks/2026-11-06-client-glass-foundation.md)｜[业务屏任务](tasks/2026-11-06-client-glass-screens.md)｜[客户端冻结源](registry/source-client-liquid-glass-20261106.json)。客户端 `1.2.0+7` 采用深色玻璃 + 荧光绿，保留业务结构、路由、参数搜索、待入库筛选与登录/更新生命周期。真实模糊仅用于 chrome 与浮层，内容卡片无模糊；A4 白底黑字。Flutter 测试 **319 passed / 5 skipped / 0 failed**，分析 **0 error / 0 warning / 118 info（exit 1）**；已查看登录、目录、详情、两阶段入库和 A4 共 6 张离屏 PNG。新客户端源清单 177 文件、tree `a19e0ddf…da1d0e4e`，已激活。**未构建/发布安装包，未部署生产，未提交/推送；真机、读屏、实体打印未验证。** `repo_check` 的客户端冻结已通过，但全仓仍有另一项服务端源码晚于 active r2 的冻结差异，详见交接。

## 此前维护交接：2026-11-03 P3 Web 生产部署完成（r3 已在生产生效；公网回归通过）

**模型政策（2026-11-02 用户指令，长期有效）**：禁用来自 Codex 的所有模型，后续只允许使用 DeepSeek 模型；不得唤醒 root/Codex 桥、不得派发 GPT/codex 系子代理，接手代理按此执行。

最新（2026-11-04）：[参数关键词搜索交接](handoffs/2026-11-04-receipt-parameter-search.md)｜[任务](tasks/2026-11-04-receipt-parameter-search.md)｜[冻结源 r2](registry/source-server-param-search-20261104-r2.json)。实现分支 `feat/receipt-param-search`（基线 `main` `c808065`），版本 `lab_inventory 19.0.1.1.0` / `lab_catalog 19.0.2.0.6` / `lab_workflow 19.0.2.0.1` / `lab_team_web 19.0.1.2.1`。已实现参数归一化（含 `10Ω=10R`、`4R7`、`R1`、`4k7`、`1k5`、`100nF=0.1uF`）、本地/目录参数检索、分词 AND、待入库 query/state/total、Web 筛选与“查看全部结果”。本机可执行的纯逻辑/JS 测试 8/8、21/21、19/19 通过，`py_compile`/`generate_routes --check`/`git diff --check` 通过；**ORM/HttpCase、真实浏览器、Flutter 未验证**；`repo_check` 仅剩既有 `frozen-source:client`（`clients/app/t.obj`）错误。**2026-11-04T12:59–13:09Z 已部署到生产**：四模块升级 exit 0、服务 active、参数回填 695,217/695,217 并 ready；备份与旧源码见 `/opt/odoo/backups/20261104T125944Z-before-upgrade/`。未提交/推送；未导入；未做真实业务写。

最新（2026-11-03）：[生产部署交接](handoffs/2026-11-03-p3-production-deploy.md)｜[任务](tasks/2026-11-03-p3-production-deploy.md)｜[冻结源 r3](registry/source-server-web-ui-20261102-r3.json)｜[候选包登记 r3](registry/artifact-server-web-ui-20261102-r3.json)。
**r3 已于 2026-11-03 00:16–00:36Z 部署到生产** `192.168.31.105`（DB `LcHardwareHouse`）：`lab_team_web 19.0.1.1.0 → 19.0.1.2.0`（`-u lab_team_web`，`UPGRADE_EXIT=0`、错误行 0），
`lab_site` 仅权限归一（内容=冻结）、`lab_theme` 仅由 `deploy-theme.sh` 换冻结版，`lab_workflow 19.0.2.0.0` / `lab_catalog 19.0.2.0.5` / `lab_inventory 19.0.1.0.0` 未变；
一致备份 `/opt/odoo/backups/20261103T001648Z-p3-web-20261103T000658Z/`（`db.dump` 110,944,415 B / `40c76d0679d2a7915ba5857d5009c291c18f17fdf239803a484246228993ba19`、
`filestore.tar.gz` 12,819,190 B / `305b841f50f0b3417b120a3ff0b52e61800d533f3a2337418f3114a2d85abfda`（611 条目）、`store_fname` 139/140/缺失 0、`service_was_active=false`），
源码回滚快照 `/opt/odoo/backups/module-source-before-20261103T000658Z/{lab_site,lab_team_web,lab_theme}`；菜单 before 234 行 → `removed 0 / added 1 / changed 12 / match 1`（新增 `lab_team_web.menu_legacy_label_wizard`，id 382，12 条仅 action 变）；
网关切到 release `/var/lib/lc-elc-bore/releases/p3-web-20261103T002651Z`（include sha `34289f2612c9adb460c787c6765f72525bd1db5359eff515164cbb1ab42508ef`，回滚点 `bb3164e5…`，allowlist pages 24 / apis 5 / legacy 13）；
`50-verify` **PASS 129 项 / 0 失败**、`90-close` **completed**（`DEPLOY_COMPLETED_UTC=20261103T003543Z`、`DEPLOY_FACTS_PROVEN=43`、服务 active、HTTP login 200）；
公网回归通过（`/ 200`、`/login 200`、`/team/scan 303`、`/team/lab/receipts 303`、旧 action 303、`/web/login 404`、写方法 403、`POST /lab/api/catalog/search 415`、`workflow_core.js` sha 一致）；
最终部署包 **93,486 B** / `34a485101b3a1725e45375a1b97cf94079a80414166dc2ff24c4cc726824f67a` / 27 条目 / FROZEN 18 / shipped 15 / `bundle-meta` freeze `f0dce4080e6170587bbda6e3836ab4f88c62ded4e7ef0dc5c76bbeff5e21401b`（91,307 B / `8215a795…`、91,586 B / `e453db43…`、92,857 B / `085945a2…` 为部署前中间包，非最终）；
证据归档 `local/web-ui-implementation/evidence/production/p3-deploy-evidence-20261103.tar.gz`（21,344 B / `53433008c3bb6ae48da899105e64d2fd6e814b24a47d5b2617a3fe9cdc8069b5` / 20 条目）；DPAPI blob 已删除（`BLOB_DELETED`）；
**未做**：commit/push（分支 `codex/receipt-search-feedback` 仍在工作区）、客户端包（`1.1.3+6` 不变）、真实业务写、DNS/Docker/其他服务、回滚演练、CI。

部署前时点（2026-11-02）：[本轮交接](handoffs/2026-11-02-web-ui-unification-implementation.md)｜[任务](tasks/2026-11-02-web-ui-unification-implementation.md)｜[冻结源 r3](registry/source-server-web-ui-20261102-r3.json)｜[候选包登记 r3](registry/artifact-server-web-ui-20261102-r3.json)。`lab_team_web 19.0.1.2.0` / `server-ops 2026.11.02.1` 已定版（`lab_workflow 19.0.2.0.0` 未改，磁盘 `__manifest__.py` 与 `components.json`、生产 DB 记录一致）；r3 在 r2 冻结点之后又修两处深色视觉缺陷，只改 `server/ubuntu22.04/odoo_addons/lab_team_web/static/src/css/team.css`——`team.css:38-41`（`body.lc-body` 令牌块内）新增 `color-scheme: dark`（原生滚动条 / select / input 按深色 UA 渲染），`team.css:2181` 的 `.lc-combobox-pop` 由 `max-width: min(540px, calc(100vw - 28px))` 改为 `min(780px, calc(100vw - 28px))`（1440 时弹层与 770px 输入框同左同宽，窄屏仍受视口约束，注释补句 `team.css:2166`），并补齐了 r2 时 3 项 blocked；隔离实例在 r3 源码上 `-u` 后 **52 tests、FAIL: / ERROR: 计数 0**（RUN=`upgrade-keepdb-20261102T134429Z`、`ODOO_EXIT=0`），DB 实测 `lab_team_web=19.0.1.2.0`（installed）；r3 源清单 **258 文件**、treeSHA `95baea916fbe4c8504e9a3bc2ce1c18235cf53689373d323b32d914d1e1fe8de`（清单 sha256 `2192a3545ebbe2ea3293072d1cc971a8deab1e524a4e39c20503d760888a7224`，已 `--activate`，旧 10-28、r1、r2 清单均未改写）；r3 源码候选 ZIP（**13,251,571 B**、sha256 `3800e2a210a1c0fdad562112b4682ed02d83ae466f678443bfafb1923a02d4f7`、259 条目）与 r3 部署包（**91,307 B**、sha256 `8215a7958fe227452f19f3458a149509169cfd3cf26fadfbd6ecad82b6e8f02d`、27 条目 / `FROZEN-20261102.sha256` 18 条 / `bundle-meta` freeze_sha256 `93b07b02…` / `params.env` 已指向 r3）已构建并登记；真实浏览器证据（r3 源码重跑）：下拉截图 **53/53 all pass / 0 fail**（1440 视口 input=pop=770px、gap 0，375 视口 input=pop=277px 且 `document.scrollWidth=375`，5 个用例 `colorScheme` 实测均为 `dark`），全站真实套件 **55 项 55 pass / 0 fail / 0 blocked**（exitCode 0；静态袋 41、`real-receipt-multi-create-lock`、`real-receipt-legacy-precondition` 三项已补证）；另有工具侧证据缺陷（非产品缺陷）：静态袋页与动态袋详情共用测试 id `real-bag-detail-<1440|375>` 导致截图互相覆盖，已用 `--only=pages` 复跑（35 项 32 pass / 0 fail / 3 条主动跳过标记）留下静态袋 41 截图，本轮未改工具源码；**r2（tree `aad3eacd…` / ZIP 13,251,445 B / bundle 91,273 B）与 r1（tree `634d1893…` / ZIP 13,251,270 B / bundle 91,154 B）已被 r3 取代，保留为历史，不得部署**；r3 收尾 `python tools/repo_check.py` = **PASS / 52 项 / 0 errors / 1 既有 warning（`production-py312-rebuild`）**，证据 `local/web-ui-implementation/evidence/repo-check-20261102-r3.json`；`git diff --check` 0。客户端侧：Flutter 收据/待打印入库页内联搜索建议已完成并冻结——`maintenance/registry/source-client-receipt-search-feedback-20261102.json`（`file_count=169`、tree_sha256 `ee5adebdaa0c3e81dfa616b8dc55243d6419790422b93b010f9126f3aaa70072`、清单 sha256 `d703e507cd04bbe6bad648a3bf263b79d6626bf34ae77bba45cae88d6d37952f`），`active-sources.client` 已指向它，旧 `source-client-android-install-fix-final-20261019.json` 未改写（历史）；验证为 `flutter test` exit 0、295 passed / 5 skipped（5 skip 为既有需真实 Odoo 账号的 live 用例），新测试文件 20/20，`flutter analyze` exit 1 但 0 error / 0 warning / 119 既有 info，无 emulator/真机运行（receipt 页无专门提交锁 widget 测试），客户端版本仍 `1.1.3+6`、未构建/发布 APK。截至该时点：未提交、未推送、未部署（2026-11-03 已完成生产部署，见顶部与 `maintenance/handoffs/2026-11-03-p3-production-deploy.md`）。生产只读探测（历史，2026-10-28 轮）：DB `team_web 19.0.1.1.0` / `workflow 19.0.2.0.0`、mapping 表存在、旧静态资源与 10-28 冻结一致、quant 2 行、附件 423 / filestore 139 文件；部署仍被网络阻塞：2026-11-02 本轮 `192.168.31.105` ping 100% 丢失、TCP 22/8069 不可连、本机同网段 `192.168.31.213` ARP 无表项，尚未开始第 0 步；主机恢复在线后按 `local/web-ui-implementation/deploy-plan.md` 继续，`local/build/web-ui-20261102/script-sha-map.json` 存有 14 个 remote 脚本 sha（与 FROZEN 一致）。 【2026-11-03 更新】该候选随后于 2026-11-03T003543Z 部署完成（DEPLOY_STATE=completed、DEPLOY_FACTS_PROVEN=43、公网回归通过）；上文 91,307 B / 8215a795… 与「未部署」是部署前时点状态；最终实际部署包为 93,486 B / 34a485101b3a1725e45375a1b97cf94079a80414166dc2ff24c4cc726824f67a、bundle-meta freeze_sha256 f0dce4080e6170587bbda6e3836ab4f88c62ded4e7ef0dc5c76bbeff5e21401b；详见上方 2026-11-03 段。

以下为此前 2026-10-28 P3 候选（结论同上轮；P3 生产部署未执行）：

[P3 正式交接](handoffs/2026-10-28-p3-web-workflows.md)｜[任务](tasks/2026-10-28-p3-web-workflows.md)｜[冻结源](registry/source-server-p3-web-20261028.json)｜[候选包登记](registry/artifact-server-p3-web-20261028.json)。日常 Web 工作流候选完成；250 个源文件与纯源码 ZIP 已逐文件核验登记；ORM 82、HttpCase 21、独立并发 6、浏览器主链 28 项通过；API 1 项与浏览器 3 个场景仍明确 blocked。日常 Web 工作流候选完成；250 个源文件与纯源码 ZIP 已逐文件核验登记。当前源码 ORM 82、HttpCase 21、独立并发 6、浏览器主链 28 项通过；API 1 项与浏览器 3 个场景仍明确 blocked，原 test-enable 并发模式因 Registry 锁 blocked，不能伪称全模式通过。repo_check 52/0，生产 cp312 恢复载荷 warning 保留。生产仍 P2，未部署；用户已授权将本轮 Git 更新推送到既有 origin 的 P3 功能分支，提交以远端分支为准；手机无 VPN、摄像头/实体打印、生产 Python3.12 等价仍未实测。主代理自建测试 PG 已按租约停止，合成证据保留。

以下为此前公网入口交接：

最新：[正式域名验收](audit/netlify-formal-domain-acceptance-20261027.md)。team CNAME已正确；实际Netlify公网端点正常SNI、证书与22项检查全部通过（经现有代理显式连接52.74.6.109，逐项要求Netlify Edge）。本机系统解析仍到NAS192.168.31.105，最初LAN200已排除。当前区域IP直连超时，官方默认75.2.60.5两次curl可信TLS/标记通过，表现有线路差异；未擅自改用户CNAME/代理/系统DNS。下一步请用户手机流量不挂VPN访问正式team并登录；默认netlify.app下用户此前已确认真实登录功能正常，不能冒充正式域名手机已测。来源与ZIP沿用2026.10.27.3；7882已停并保留证据，旧受保护16443入口暂保留。

以下为此前CNAME等待时点：

最新：[前端验收](audit/netlify-frontend-acceptance-20261027.md)。用户已确认真实账号登录成功、功能正常；Lead实际前端22/0。用户当前截图是可选Netlify DNS委派向导，需返回域名管理走外部阿里云CNAME，无需设置四条NS。正确记录team CNAME→rad-taffy-56e1ce.netlify.app，保留origin-team A。原别名已独立HEAD200确认有效。旧HTTP诊断7882已按精确PID/脚本路径停止、日志保留。待CNAME/Netlify自定义域名完成后验收正式team TLS和会话；来源/ZIP沿用2026.10.27.3，不覆盖。

以下为此前等待真实账号确认时点：

最新：[实际Netlify前端验收](audit/netlify-frontend-acceptance-20261027.md)。用户已更新rad-taffy-56e1ce并看到登录页；Lead实际前台IPv4 HTTPS22/0，页面、静态资产hash、默认拒绝、Origin与private/no-store均通过。尚未用真实账号，下一步用户登录→刷新保持→退出后/lab回登录；确认后再绑定team自定义域名/改CNAME。来源与ZIP沿用2026.10.27.3冻结源，不改旧产物。

以下为此前部署包等待上传时点：

最新：[Netlify HTTPS交接](handoffs/2026-10-27-netlify-https-origin.md)｜[审计](audit/netlify-https-origin-20261027.md)。origin-team证书21:14签发，IPv4 bore16444→回环TLS18445已部署；79项真实本机、15项合成、最新公网正常SNI22项均通过，自动重连通过。新包local/build/netlify-https-origin-20261027/netlify-odoo-https-20261027-v1.zip待上传现有rad-taffy-56e1ce项目Deploys，Netlify端业务与真实账号尚未验收。team当前A已为159.223.110.159，前端通过后再绑定自定义域名/改CNAME；暂不让用户重复改DNS。运维2026.10.27.3，新源source-server-netlify-https-origin-20261027.json（211文件）。

以下为此前证书等待时点：

最新：[HTTPS回源准备](audit/netlify-https-origin-20261027.md)。用户站点rad-taffy-56e1ce.netlify.app已部署，固定文本回源通过；Lead web_fetch及本机IPv4无代理独立复核200/完整标记/no-store。新域名origin-team.l-creation.club使用独立证书名lc-elc-netlify-origin，Certbot DNS-01已启动，等待用户添加origin-team A和_acme-challenge.origin-team TXT。挑战有效等待窗口至2026-10-27 21:33:40 +08，root状态目录/var/lib/lc-elc-netlify-origin/20261027-a1。TXT值以当次challenge-public.json为准，不存Git。先不改team解析。正常HTTPS业务回源、Host/Origin/缓存适配及真实账号尚未完成。

以下为此前测试包准备时点：

最新：[Netlify回源测试审计](audit/netlify-bore-probe-20261027.md)。已准备local/build/netlify-bore-probe-20261027/netlify-bore-test-20261027.zip，用户只需解压并拖入新的Netlify项目，返回netlify.app URL。诊断bore159.223.110.159:7882只返回固定文本，至2026-10-28 20:44自动停止；Node语法、ZIP完整性、实际中继响应已验证。**Netlify本身尚未部署验收；暂不修改阿里云DNS**。正式方案需独立回源域名/证书及Host/Origin/会话缓存适配，不能直接宣称当前16443回源可用。

以下为此前bore服务器部署时点：

最新：[网关部署交接](handoffs/2026-10-27-bore-public-ipv4-deploy.md)｜[审计](audit/bore-public-ipv4-deploy-20261027.md)。IPv4中继159.223.110.159:16443、回环白名单TLS网关18443与systemd自动重连已部署验证；内网vhost不变。当前等用户将阿里云team A改为159.223.110.159，再继续普通浏览器正常SNI/真实账号验收。无SNI严格校验证书诊断19/0不等于浏览器验收通过。运维2026.10.27.2，新source-server-bore-public-ipv4-20261027.json。

以下为此前网络复核时点：

最新：[网络复核交接](handoffs/2026-10-27-bore-ipv4-proxy-recheck.md)｜[审计](audit/bore-ipv4-proxy-recheck-20261027.md)。bore经现有VPN/HTTP代理可访问：真实IPv4中继+合成服务，4种代理路径HTTP200与完整内容，2种本机直连超时；不再宣称bore不可用或境外全部封锁。测试隧道已停止，未改生产配置；正式Odoo公网白名单入口仍待部署。

以下为此前P2上线时点：

最新：[本轮交接](handoffs/2026-10-27-production-p2-deploy.md)｜[审计](audit/production-p2-deploy-20261027.md)。`lab_team_web 19.0.1.0.5`、`lab_catalog 19.0.2.0.5` 已在生产 LcHardwareHouse 上线，服务 active、TLS 登录 200；库存与其它模块不变。新快照[source-server-production-p2-20261027.json](registry/source-server-production-p2-20261027.json)（202 文件，repo_check 52/0）。本轮修复了备份工具默认 data_dir 导致附件漏备的真实缺陷（已补备 139 个附件并加回归测试）。**公网仍未开通**：team.l-creation.club 仍指向内网 192.168.31.105，需真实公网节点+标准443+隧道登记。

以下为此前交接时点：

最新：[安装修复](handoffs/2026-10-19-android-install-fix.md)。Android1.1.2+5已发布，HTTP下载/签名/权限通过；用户已开未知来源仍失败，1.1.3+6已构建并发布（seq2），清单200与认证完整包/hash通过，修复合法缓存别名误拒并显示具体原生失败环节。安装入口尚未实机验收。

以下为此前交接时点：

最新：[器件选择与更新状态修复](handoffs/2026-10-19-receipt-picker-fix.md)。客户端1.1.2+5，修复真实打开选择弹层时的无限高度白屏，加入自定义入口和明确更新状态；Flutter272通过5跳过。服务端更新接口 **19.0.1.2.0已上线**，三端manifest204、库存数量不变；完整备份及只读验证见[部署交接](handoffs/2026-10-19-update-endpoint-deploy.md)。未发布stable更新包。

以下为此前更新器开发时点：

最新：[客户端更新器候选](handoffs/2026-10-19-client-updater.md)。client1.1.1+4、server候选19.0.1.2.0；启动/恢复检查、验签下载与三端安装入口已实现并构建，真实安装与GUI回退待测。生产19.0.1.1.0未变，未发布stable清单，未推送本轮实现。当前源清单见active-sources。

历史上传：此前功能/生产交接已上传既有GitHub的 `codex/two-stage-receipt-plan` 分支（功能提交0716829）；[客户端自动更新方案](../docs/development/CLIENT_UPDATE_PLAN.md)已于方案阶段梳理；当前实现以顶部最新交接为准，见[本轮上传与方案交接](handoffs/2026-10-19-github-update-plan.md)。

最新交接见 [服务端已上线](handoffs/2026-10-19-server-deploy.md) 和 [原生候选包](handoffs/2026-10-19-native-candidates.md)。生产lab_workflow **19.0.1.1.0**、三模块installed、服务active/HTTP200，库存及袋记录数量未改变；完整备份、权限与标签检查已核验。部署工具保留旧模块位置缺陷已修复，最终服务端源指向opsfix清单，108项故障测试通过。客户端1.1.0+3三端候选包构建完成但未发布，Windows仅进程冒烟，三端界面、安全存储和实体扫码打印仍待验收。功能与隔离测试见 [两阶段入库实现](handoffs/2026-10-19-two-stage-receipt.md)。

以下保留归档交接背景，版本和完成事实指归档时点，不代替最新候选源记录。

## 工作根和规范

新工作根F:/lc_elc，原F:/lc_elc_workspace只作来源/历史，不再在旧源上改功能。先读README、AGENTS、CURRENT_STATE和ARCHIVE_REPORT。

## 版本

客户端1.0.1+2；Odoo inventory19.0.1.0.0/catalog19.0.2.0.3/workflow19.0.1.0.2；EDA3.0.3。当前源指针在maintenance/registry/active-sources.json，安装包与原始/维护源的关联在releases.json。

## 已完成

各当前组件/成品/离线载荷/历史明确分层，138000余条文件迁入记录逐项校验；原目录零删除。原WSL工具另导出4.4GB。Git未包含SDK、数据、安装包或私钥。最终纯Git空目录克隆四项检查通过。

## 下次从哪里开始

- 新功能/bug：任务模板→分支→对应唯一源→测试→新冻结--activate→发布，旧manifest/包不覆盖。
- 待处理的真实缺口：KNOWN_GAPS，尤其生产完整cp312 wheelhouse、离机备份、npm离线缓存验证和部分原生实机验收。
- 凭据不在仓库。Android匹配密钥在local/private/signing，公开证书registry/android-signing.json；不要使用证书不同的旧WSL默认key。
- 本次没有部署、重启服务、写生产库存或恢复采集；生产仅限定只读核对。GitHub私有远端/推送需由所有者给URL再执行。

## 证据

maintenance/audit保存新路径测试与克隆检查；evidence保存精选历史验收；完整复制/处置映射在local/manifests，原始构建/一次性脚本在local/archive。不可把已提交或历史通过直接称当前新包验收通过。
