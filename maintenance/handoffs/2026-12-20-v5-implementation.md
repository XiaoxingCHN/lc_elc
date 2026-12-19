# 交接：V5 统一工作空间源码候选（2026-12-20）

## 用户目标与边界

- 按 `docs/requirements/V5.md` 完成 V5 源码候选：Web 五域导航与统一扫码、Flutter 现场端与工作台、EDA 三页签与库存写入口收口、Odoo 工作台/扫码契约、iBOM 单一链路。
- 本轮只做本地源码、测试、候选包、视觉验收与本地提交；**未推送、未部署生产、未连接生产数据库**。
- 收尾整理（2026-12-20）：本地提交 `2f65f8b`；`claude/magical-robinson-dadfcb` 已是 `main` 祖先、registed worktree 仅 `F:/lc_elc`；已安全删除旧 `.claude/worktrees/read-tomc-memory-56e7a2`（129,229 文件 / 25,920,757,943 字节 / 300 个符号链接，仅删链接本身并记录在 `local/manifests/claude-worktree-residue-removed-20261220.json`，释放约 24.1 GiB）；`stash@{0}` 保留未丢弃。
- 旧包、旧 manifest、历史交接均未覆盖。生产版本仍为 `lab_team_web 19.0.1.4.2`、`lab_workflow 19.0.2.0.12`、客户端 `1.5.1+38`、EDA 分发 `4.6.0`。

## 版本与源清单

| 组件 | 候选版本 | 活动源清单 | 文件数 / 树哈希 |
|---|---|---|---|
| 客户端 | `2.0.0+39` | `maintenance/registry/source-client-v5-final-20261220.json` | 247 / `3614e7c46c70dd60643a35476c4146b5c1d57cbeb88a09e4280c6a7525433ae7` |
| 服务端 | `lab_workflow 19.0.3.0.0`、`lab_team_web 19.0.1.5.0` | `maintenance/registry/source-server-v5-20261220.json` | 367 / `3bf2521ed45fd01f4d7b1317c26066fc2d4724d1af34e1b98b2de2d57d40e68b` |
| EDA | `5.0.0` | `maintenance/registry/source-eda-v5-20261220.json` | 96 / `af3c07eafc7aeec30dc932484449da456e378742546f4ad43f9b93fdb56711e8` |

`maintenance/registry/source-client-v5-20261220.json` 为较早的中间清单，未被激活，仅留存不覆盖；活动指针见 `maintenance/registry/active-sources.json`。

## 已完成实现

### Web / Odoo

- 五域导航固定顺序：工作台 / 项目与备料 / 作业 / 库存与追溯 / 管理；账号入口并入右上角头像菜单，退出改为 POST + CSRF；`/lab/overview` 及旧页面 303 重定向并保留查询串。
- 新增 `/lab/workbench` 角色化工作台，统计与待办全部消费后端 `POST /lab/api/workbench/summary`；后端不可用时显示明确降级提示，不伪造数据。
- 统一扫码 `/lab/scan` 消费服务端 `detail` / `capabilities` / `capability_reasons`，首屏展示详情并提供快捷归还与快捷借出；保留采购入库与独立归还入口，低库存默认阈值保持 `0`。
- 新增 `/lab/return`，支持按原领用行扫码定位并保留 `issue_line_id` 深链；管理页签拆为成员与权限 / 阈值与映射 / 插件与设备，实物袋与标签合并视图，用料单页签按权限显示我的/待处理/全部。
- 实物袋作废为管理员专用、必须填写原因、二次确认、幂等提交。
- 修复 `/lab/projects?project_id=…&board_id=…&ibom=1` 深链：项目与子板加载完成后严格校验正整数并仅自动打开一次，无权限、子板不存在或 `has_ibom !== true` 时静默跳过。
- 公网网关白名单加入 V5 页面与 API 精确 `location =`（含 `/lab/api/inventory/pending/enter`），无 `/lab/api` 通配。

### Flutter 客户端

- 库存概览首屏为“统一扫码卡 → 我的待办 → 库存摘要”，四格 Dock 保持 库存概览 / 器件库 / 仓位 / 项目。
- 新增统一扫码页，兼容 `?code=` 与 `?raw=`，支持 `LABB / LABL / SN / C 编号`，并提供快捷归还/快捷借出；修复服务端 `sn / lcsc / jlc` 类型显示映射。
- 修复工作台归还待办深链 `/lab/return?issue_line_id=…`：保留参数、自动定位并选中原领用行、回填未还数量；目标不在当前页时明确提示而不伪造选中。
- 移除原生 2D iBOM 画布、模型、路由与旧测试；项目详情保留摘要、缺料、占用与“在网页打开 iBOM”链接/复制地址。

### EDA 插件

- 顶级页签收为固定顺序三页签：项目与备料 / 器件与库存 / 连接与诊断，默认进入项目与备料；旧 `materials/bom/settings/diagnostics` 页签映射兼容。
- 移除库存写入口（`issue / receipt / returnStock / outbound / picksDispatch / picksCancel`），旧调用在触达 Odoo 前拒绝；保留只读查询、项目/BOM/iBOM 同步与用料申请。
- 页签、按钮、输入框、复选框、下拉项触控热区 ≥44px 并补键盘 `focus-visible`；460px 窄宽度三页签保持单行。

## 测试与证据

- `lab_team_web` Python：`305 tests OK (skipped=4)`。
- Node：`workflow_core 22/22`、`combobox 23/23`、`ibom_parser 6/6`、`project_materials_core 5/5`。
- 网关 `test_p3_gateway_contract.py`：`38 tests OK (skipped=13，未设置 LC_P3_NGINX_BIN)`；`deploy/ubuntu22.04/bore/tests` 其余 POSIX 路径/签名夹具测试在 Windows 上的失败为既有平台限制，未在本轮改动。
- Odoo 隔离环境（WSL Ubuntu-22.04 + PostgreSQL 14 + Odoo 19，`--addons-path` 直接指向当前 `src/odoo/addons`）：`lab_workflow` 全量 `150 tests when loading` 0 failed / 0 error，日志统计含 setUpClass 测试共 168 tests；纯 Python `136 tests OK`；`lab_workflow 19.0.3.0.0` installed。`lab_team_web` 在当前隔离库完成安装，`19.0.1.5.0` installed。
- `maintenance/checks`：17 tests OK。
- Flutter：`flutter pub get --offline --enforce-lockfile` exit 0；`flutter analyze --no-fatal-infos` exit 0（134 条既有 info 级 lint）；全量 `flutter test --no-pub`：**661 passed / 5 skipped / 0 failed**。
- EDA：离线 `npm ci`、`npm run test:all`（294 unit + 27 package 通过）、`npm run verify`（`PACKAGE VERIFY OK`）。
- 仓库：`tools/repo_check.py` 65 项 / 0 error；`tools/repo_check.py --verify-payloads` 93 项 / 0 error；唯一既有 warning `known-payload-not-built`（`production-py312-rebuild`）。`tools/generate_routes.py --check` 186 条一致；`git -c core.safecrlf=false diff --check` exit 0。
- 修复 `tools/release.py` 在 Windows 8.3 短路径临时目录下 `relative_to` 比较失败（统一以 `ROOT.resolve()` 为基准），`maintenance/checks` 的冻结源测试恢复通过。

## 三端候选包（仅候选，未写入 `releases/current`）

| 平台 | 文件 | 字节 | SHA-256 |
|---|---|---|---|
| Windows | `local/staging/client/2.0.0+39/windows/LC_ELC-Windows-2.0.0+39-x64.zip` | 37,951,717 | `1457d009f3a2e6882f08badfd22c3247d1783b0455f089ccd38bf78f1347a50a` |
| Android | `local/staging/client/2.0.0+39/android/LC_ELC-Android-2.0.0+39.apk` | 109,009,440 | `8cc76fcb57b06e349f8846a20073a5c67311f31559c6006715f3cf220dc3850e` |
| Linux | `local/staging/client/2.0.0+39/linux/LC_ELC-Linux-2.0.0+39.tar.gz` | 16,679,864 | `ccd7ad69c04db5f5bc8d95e7dccc004c713527f3f5708b7db9cfa5643b04dd09` |
| EDA | `src/jlc-eda/build/lab-inventory-odoo_v5.0.0.eext` | 173,061 | `fceefa80b29f30fe1320ac2be8af2229499889802d341a115b55b91f45d83c41` |

## 视觉验收（已执行）

- **Web 真实隔离 Odoo 19 登录会话**：桌面 1440×900 / 1920×1080、iPad 1024×768 / 768×1024 / 1180×820 / 820×1180、手机 375×812 / 390×844，共 8 视口 × 7 路由（工作台、项目、实物袋、扫码、归还、用料单、管理）= 56 组。全部无横向溢出；工作台、五域导航、统一扫码 FAB、管理页签、归还页在桌面与 iPad 竖屏截图中人工核对通过。截图与 DOM 度量：`local/preview/v5/web/`。
- **Flutter 真实 Widget 渲染**：Windows 深色 1366×860 / 1920×1080、Linux 浅色 1280×800、Android 390×844 / 320×640；核对“统一扫码卡 → 我的待办 → 库存摘要”、四格 Dock、项目列表与项目详情网页 iBOM 入口、无原生 iBOM 画布。截图：`local/preview/v5/flutter/`（15 张）。临时 harness 位于 `local/preview/v5/flutter/harness_test.dart`，未纳入源清单。
- **EDA 静态视觉夹具**：Edge headless 14 场景全部通过（三页签单行、44px 热区、无横向溢出、荧光绿配深色字），截图与度量：`local/preview/v5/eda/`。

## 未验证 / blocked

- **blocked**：真实嘉立创 EDA 宿主导入 `.eext`、菜单保活、真实工程 BOM/iBOM 读取与真实 Odoo 鉴权往返；仅完成静态夹具与 Node/包测试。
- **未验证**：iPad Safari 真机触控、真实账号生产数据逐页验收、Android/Windows/Linux 真机覆盖安装、真实摄像头扫码、真实 nginx 二进制网关链路。
- **未部署**：本轮未推送远端、未部署生产、未做生产数据修正（`TRC00000959/960/961` 保持原状）。
- `src/jlc-eda/src/shared/picks.js` 为未进入运行时/bundle 的旧纯草稿模块，保留未删。
- Flutter 归还深链目标若不在 `/inventory/issues` 首页，仅提示未自动翻页查找。

## 回滚

- 生产仍为原版本，无需回滚；本地候选回滚基线为 `main` 上一提交 `55cab33`。
