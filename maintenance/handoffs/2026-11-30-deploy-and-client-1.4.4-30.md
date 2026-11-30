# 维护交接：2026-11-30 项目用料 v2 生产部署与客户端 1.4.4+30 发布

## 用户目标与已确认边界

用户要求「部署并推送客户端更新」。本轮完成：项目用料 v2 第二段（工程资料同步 + 拣货队列）的服务端部署、公网网关更新，以及三端客户端 `1.4.4+30` 的构建、签名与 stable 通道切换。资料仍只归档，不写库存、不生成领用单。

「推送客户端更新」按既有实践理解为**应用内更新通道发布**，未执行 `git push`；本轮只在本地提交了发布来源变更（`810c8f9`），未推送任何远端。

## 当前权威源码、分支和版本

- 分支 `feat/receipt-param-search`，发布提交 `810c8f9e7729e0d3163b660fbf8cbccb67725136`（其上为 `3158e54` 功能提交）。
- 服务端 `lab_workflow 19.0.2.0.9`、`lab_team_web 19.0.1.3.7`、`lab_eda 19.0.1.0.5`、`lab_catalog 19.0.2.0.26`（未改）。
- 客户端 `1.4.4+30`（原 `1.4.3+29`）。
- 源清单：client `source-client-1.4.4-30-20261130.json`（228 文件，tree `ab2ed229…8e12`）；server `source-server-project-materials-v2-20261130-r8.json`（326 文件，tree `0a74156e…2092`）；EDA 仍为 `source-eda-4.4.0-20261129-r5.json`。三者均已 `--activate`。

## 已完成工作与实际证据

### 服务端部署

- `upgrade_modules.sh --code-dir /home/hbut/lc-deploy-20261130-v2/modules --modules lab_workflow lab_team_web lab_eda`：备份 → 停服 → 换码 → `-u` → 健康检查 → 启动。
- 备份 `/var/backups/lc-elc/20261129T170517Z-before-upgrade`（sha256 `f3a329f8…b27aa`）。升级退出码 0，0 条 ERROR/CRITICAL/Traceback，`odoo.service` active，`/web/login` 200。
- 新表就位：`lab_project_asset`、`lab_project_board`、`lab_pick_order`、`lab_pick_line`；定时任务「实验室拣货单过期释放」active，5 分钟。
- 版本必须递增的原因：生产原本已带相同版本串但缺四个新模型文件，不递增则 `-u` 不会加载新模型。

### 公网网关

- 旧 release `p3-public-20261128-p0`（118 个 location）缺 27 个新路径，改为按审计模板重新渲染：`p3-public-20261130-v2`，146 个精确 `location =`，`nginx -t` 通过后 reload。
- include 文件 sha256：改前 `a8625ed0…e218`，改后 `4caada75…13f2`。旧 release 目录保留。
- 公网核对：`/team/lab/projects`、`/lab/projects` → 303；8 个网页 API → 200；`/lab/api/eda/projects/boards`、`/lab/api/eda/picks/list`、`/lab/api/eda/projects/assets/list` → `MISSING_TOKEN`（未带密钥的正常响应）。

### 公网中断与恢复（重要）

- 现象：`https://team.l-creation.club` 全站 530（`error code: 1033`），Odoo 与 nginx 本地均正常。
- 根因：**cloudflared** 自 11-25 启动后缓存了 Clash fake-ip 的 `198.18.0.x` 边缘地址；该地址池耗尽后日志反复出现 `there are no free edge addresses left to resolve to` 与 `dial tcp 198.18.0.x:7844: i/o timeout`。系统 DNS 此时已返回真实边缘 IP（`198.41.192.x`/`198.41.200.x`），且从 NAS 直连这些真实地址的 7844 端口可达。
- 修复：`systemctl restart cloudflared`，重新解析后四个连接全部 `Registered tunnel connection`（lax01/08/10/13），公网恢复。
- **注意**：`lc-bore-public.service` 与 `lc-bore-netlify.service` 是已废弃的 bore 入口，仍在 `activating auto-restart` 空转（重启计数 1500+），日志里的 `could not connect to 159.223.110.159:7835` 与本轮公网无关，排查时不要被误导。是否停用这两个 unit 属于服务器清理，未在本轮执行。

### 客户端 1.4.4+30

- 三端均 `flutter test` **563 通过、5 跳过**，`pub get`/`test`/`build` 三步 exit 0。
- Windows `37,787,900 B` `9c24b988…70ab`（`C:/lcw/client-windows-20261130T011156331104`，`PDFIUM_LOCAL_ARCHIVE` 离线包）。
- Android `108,222,608 B` `781a3d03…e67e`，versionCode 30 / versionName 1.4.4 / minSdk 24 / targetSdk 36，证书 SHA-256 `8b4c2409…ff43` 与 1.4.0+26 起的安装身份一致。
- Linux `16,525,778 B` `da1bc4d8…4b28`，顶层无包装目录，`lab_inventory_client` 与 `client_update_helper` 均 0755。
- 成品在 `clients/*/releases/1.4.4+30/`（Git 排除），各含 `ARTIFACT.json` 与 `SOURCE_MANIFEST.json`。

**Android 构建坑（会重复踩）**：工作区必须与 `--pub-cache` 同盘符。首次把 `--work-root` 设在 `C:\lcw` 而 pub cache 在 `F:`，Kotlin 增量编译报 `Could not close incremental caches … this and base files have different roots`，表现为 `:mobile_scanner` / `:shared_preferences_android` 编译失败。改到 `F:/lcw` 后一次通过。另注意 `build_client.py | tail` 会把失败退出码吞成 0，必须直接取进程退出码。

### 通道发布

- 元数据 `local/update-metadata-1.4.4-30/{windows,android,linux}.json`，`source_commit=810c8f9`；`tools/client_release.py publish` 用 `release-20261019` 私钥签名，staging 在 `local/build/client-update-1.4.4+30`。
- 九成员 tar（`109,907,317 B`，sha256 `88da0c65…1d37`）经 scp 到 `/home/hbut`（0600），由 `/home/hbut/promote-stable-144.py` 以 root 执行：校验上传属主/权限/哈希 → 逐份验签 → 断言旧指针为 build 29 → 先落不可变 release 目录 → 再原子替换指针 → 失败自动回滚。
- 输出：`BACKUP /opt/odoo/backups/client-stable-before-1.4.4-30-pod6b0iu`，三条 `PROMOTED`，`STABLE_SWITCH_COMPLETE`。
- 公网复验（`local/tmp/verify_manifest.py`）：三份清单 Ed25519 验签通过，平台/架构/1.4.4/build 30/seq 30/文件名/大小/SHA-256/源提交全部匹配，`RESULT PASS`。
- 匿名请求下载端点返回 303 到登录页，符合设计。
- 登记 `maintenance/registry/client-update-1.4.4-30.json`。

### EDA 插件 4.4.0：公网端点缺口

- 插件共调用 26 个服务端端点，逐一比对后 25 个已有精确 location，只有 `/lab/api/eda/catalog/value_match` 缺失——公网返回 404，而同时 `catalog/search` 是 200。该功能是「无 C 编号器件按值+封装查本实验室库存」，每次跑 BOM 都会调用；失败只显示可重试错误块，不阻断主流程，因此验收时极难发现。
- 该路由为 `auth='none'` + `@eda_auth`（bearer），与已放行的 `catalog/search` 同类，可安全加入白名单。网关发布 `p3-public-20261130-v3`（147 个 location），`nginx -t` 通过并 reload。
- 复验：`value_match` 返回 `MISSING_TOKEN`（到达 Odoo、鉴权正常）；`value_matchX` 与尾斜杠仍 404，GET 仍 403，未放宽成前缀。
- 新增契约测试 `test_every_eda_bearer_route_is_reachable`：从 `lab_eda_api.py` 的 `auth='none'` 路由反查白名单，共 23 条。已实测「删掉该 location 即失败、恢复即通过」，不是空转测试。网关 35 项、配置 22 项全过。
- 插件包从当前源码 `node scripts/build.mjs` 重建，`.eext` 与已发布产物逐字节一致（`f698ddbe…b367`），说明产物确实对应提交 `3158e54` 的源码树；254 单元 + 18 包测试、`PACKAGE VERIFY OK`。登记 `artifact-eda-4.4.0-20261130.json`。
- 服务端源码清单随之重冻为 `source-server-value-match-20261130-r9.json`。
- **插件没有任何自动分发渠道**（网关 0 条 eext 路由，网页无下载入口），只能手动把 `.eext` 交给使用者导入。

## 剩余工作与阻塞

1. **EDA 插件 4.4.0 真实宿主验收**（唯一实质阻塞）：确认 `getProjectFile` 在本机 EDA 版本返回文件，且已授予「工程管理 > 下载工程」。
2. 未做真实设备下载与覆盖安装；未做 Windows/Linux 原生升级演练；未做 WSLg 首帧检查。
3. 未用真实账号在生产跑完整链路：网页端拣货单队列与工程资料下载、客户端 `/pick` 扫袋拣货
   （确认与取消会真正移动库存，只验证过隔离环境）。
4. 未执行 `git push`；如需推送请明确。
5. `lc-bore-public` / `lc-bore-netlify` 废弃 unit 仍在空转，建议后续清理（需单独授权）。
6. v2 图后续项未开始：iBOM 预览、替代料独立列与向上归因、三层正交权限、BOM 冗余退库、采购入库缺料匹配、MOQ 采购导出、历史 project 文本迁移。

## 依赖和产物

- Windows：Flutter 3.47.7 + `dependencies/windows/pdfium-win-x64-5200.tgz`，短路径工作区。
- Android：Flutter 3.47.7 / JDK 17.0.20 / AGP 9.1.0 / Kotlin 2.4.0，签名 `local/private/signing/windows-debug.keystore`。
- Linux：WSL Ubuntu 22.04，私有 libsecret sysroot（`PKG_CONFIG_PATH`）与 `LC_PDFIUM_DIR` 预置 pdfium，未安装系统包。
- 发布签名私钥仅在 `local/private/signing/client-update-ed25519.pem`，未进入客户端、服务器或 Git。

## 生产状态和回滚

- 服务端回滚：`/var/backups/lc-elc/20261129T170517Z-before-upgrade`（数据库、filestore、旧模块源码）。
- 网关回滚：现行为 `p3-public-20261130-v3`，其 `rollback-lc-bore-public.conf.before` 指向 v2。回滚把 include 改回 `p3-public-20261130-v2/gateway.conf`（或更早的 `p3-public-20261128-p0`），再 `nginx -t && systemctl reload nginx`。**注意**：`nginx -t` 必须用 root 执行，`hbut` 读不到 letsencrypt 证书会报 `Permission denied`，那是权限问题不是配置错误。
- 客户端回滚：旧指针备份 `/opt/odoo/backups/client-stable-before-1.4.4-30-pod6b0iu`（含 `.sha256`）。注意已见过 seq 30 的客户端会拒绝 seq 29，回滚需用更高 build 修复而不是降序。
