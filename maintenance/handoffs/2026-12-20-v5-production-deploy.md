# 维护交接：V5 统一工作空间生产部署（2026-12-20）

## 用户目标与已确认边界

- 用户要求“部署更新”，并确认本轮范围包含生产 Odoo、公网网关、三端 stable 发布与本地 Git 提交；**禁止 push**。
- 本轮只部署 V5 候选并把现行文档/登记/交接同步到生产事实；不改业务源码，不修改 `TRC00000959/960/961` 生产数据，不写入密码、token、真实配置或私钥，不覆盖旧发布包、旧 manifest 或历史交接。

## 当前权威源码、分支和版本

- 仓库 `F:\lc_elc`，`main` 基于 `fe844c656df337360d35ce6d4c5e2d0359c19338`（V5 源码候选），本次收尾文档/登记提交在其后，未推送。
- 活动源清单见 `maintenance/registry/active-sources.json`：客户端 `source-client-v5-final-20261220.json`（247 文件，树哈希 `3614e7c4…3ae7`），服务端 `source-server-v5-20261220.json`（367 文件），EDA `source-eda-v5-20261220.json`（96 文件）。
- 版本矩阵：Flutter `2.0.0+39`（Windows/Android/Linux stable），`lab_team_web 19.0.1.5.0`、`lab_workflow 19.0.3.0.0`，其余不变（`lab_catalog 19.0.2.0.33`、`lab_eda 19.0.1.0.7`、`lab_inventory 19.0.1.1.3`）；网关 `p3-public-20261220-v5`；EDA 正式分发仍为 `4.6.0`，`5.0.0` 为本地候选、未分发。

## 已完成工作与实际证据

### 后端与网关（已部署并核验）

- 服务端部署包 `deploy-v5-20261220.tar.gz`：13,633,364 B，SHA-256 `f861425f0ed80a38a1b8ad650dc0729361ce87e02c695a74a058cefe76c09d30`。
- Odoo 升级退出码 0，0 条 ERROR/CRITICAL/Traceback，182 个源码文件逐项核对通过；`lab_team_web` 与 `lab_workflow` 新版本 installed；`odoo` / `nginx` / `cloudflared` 均 active。
- 回环 `/web/login` 200、公网 `/team` 200、V5 页面匿名 303、更新端点 200；网关 `/var/lib/lc-elc-bore/releases/p3-public-20261220-v5`，`gateway.conf` SHA-256 `525d02973bca4b131ae7c52373397b618bb5a3f7cb2c72465a8bb6ccbe250bde`，174 个精确 `location =` + 2 条正则，包含 `/lab/workbench`、`/lab/return`、`/lab/api/workbench/summary`、`/lab/api/inventory/pending/enter`、`/lab/api/inventory/bag_void` 等 V5 规则。
- 升级前备份 `/var/backups/lc-elc/20261220T083627Z-before-upgrade`；旧 include 备份 `/etc/nginx/conf.d/lc-bore-public.conf.bak-20261220-v5`。

### 三端客户端 stable（已发布并验签）

- 源提交 `fe844c656df337360d35ce6d4c5e2d0359c19338`；发布登记 `maintenance/registry/client-update-2.0.0-39.json` 已写入。
- Windows `LC_ELC-Windows-2.0.0+39-x64.zip`：37,951,060 B，SHA-256 `94fe7e340c31bfe9caf5c98bd00da6036faae6c76cfaffe57a227e73c392c1ca`。
- Android `LC_ELC-Android-2.0.0+39.apk`：109,009,440 B，SHA-256 `8cc76fcb57b06e349f8846a20073a5c67311f31559c6006715f3cf220dc3850e`；versionCode 39 / versionName 2.0.0，证书 SHA-256 仍为 `8b4c2409604fcd6fdd65dc5344afca7bffb81f07df2c77c210bcef1a78a9ff43`。
- Linux `LC_ELC-Linux-2.0.0+39.tar.gz`：17,188,956 B，SHA-256 `8bd21712882d2d5dc9f37084e2688e6b0bcc718747c9c215dc7f83f8cf7fbaed`。
- 回环与公网三份签名清单一致，独立 Ed25519 验签通过；匿名资产请求 303；旧指针备份 `/var/backups/lc-elc/client-stable-before-2.0.0-39-20261220`。
- `tools/collect_current_releases.py --archive-current` 与 `tools/collect_current_releases.py` 均 exit 0；新版包进入 `releases/current/`，历史副本在 `releases/history/2.0.0+39/`。

### EDA 5.0.0（本地候选，未分发）

- `src/jlc-eda/build/lab-inventory-odoo_v5.0.0.eext`：173,061 B，SHA-256 `fceefa80b29f30fe1320ac2be8af2229499889802d341a115b55b91f45d83c41`；294 单元 + 27 包测试通过，`npm run verify` 为 `PACKAGE VERIFY OK`；登记 `maintenance/registry/artifact-eda-5.0.0-20261220.json`。**未分发，真实宿主验收 blocked**。

### 文档与检查

- 已更新：`CHANGELOG.md`、`docs/operations/CURRENT_STATE.md`、`KNOWN_GAPS.md`、`GITHUB.md`、`SERVER.md`、`docs/requirements/V5.md`、`V5.html`、`docs/development/{CLIENT,PLATFORMS,WINDOWS,ANDROID,LINUX,RELEASE,CLIENT_UPDATE_IMPLEMENTATION}.md`、`releases/README.md`、`deploy/README.md`、`docs/design/README.md`、`maintenance/HANDOFF_CURRENT.md`、`tools/collect_current_releases.py` 与两份发布登记。
- 最终检查：见本轮收尾结论（`repo_check.py` 65 项 / `--verify-payloads` 93 项 PASS，`generate_routes.py --check` 186 条一致，`git -c core.safecrlf=false diff --check` exit 0，`maintenance/checks` 17 tests OK）。

## 剩余工作与阻塞

- **blocked**：EDA `5.0.0` 未在真实嘉立创 EDA 专业版宿主验收、未分发；原 `4.6.0` 同样缺少真实宿主验收记录。
- **未验证**：iPad Safari 横竖屏触控、真实账号生产数据逐页验收与完整业务链路、三端真机覆盖安装与升级演练、真实摄像头扫码与扫码枪、真实 nginx 二进制网关链路（本轮未设 `LC_P3_NGINX_BIN`，13 个网关用例跳过）。
- **数据待办**：`TRC00000959/960/961` 错误袋数据尚未修正；V5 网页受控作废流程已上线，实际数据修正仍需核对后单独授权执行。
- 待独立处理：`tools/legacy_entry_rules.py` 既有 13 项方法契约失败（既有口径问题，与本轮无关）；`src/jlc-eda/src/shared/picks.js` 旧草稿模块未删；Flutter 归还深链目标不在首页时仅提示不自动翻页。

## 依赖和产物

- 发布登记：`maintenance/registry/client-update-2.0.0-39.json`、`maintenance/registry/artifact-eda-5.0.0-20261220.json`；统一取用入口 `releases/current/`，历史归档 `releases/history/2.0.0+39/`。
- 旧包、旧 manifest、历史交接均未改写。

## 生产状态和回滚

- 本轮已按用户授权碰生产：Odoo 升级、网关切换、三端 stable 切换均完成。旧版可回退：后端使用 `/var/backups/lc-elc/20261220T083627Z-before-upgrade`；客户端使用 `/var/backups/lc-elc/client-stable-before-2.0.0-39-20261220`；网关恢复旧 release `p3-public-20261217-build37` 与旧 include 备份（恢复前先核对当前数据并重新备份，恢复会回退备份之后的业务写入）。
