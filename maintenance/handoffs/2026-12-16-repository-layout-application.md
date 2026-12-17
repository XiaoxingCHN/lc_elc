# 维护交接：2026-12-16 仓库目录迁移与依赖改写

## 用户目标与已确认边界

- 目标：把主工作区的最新源码和成品收拢到清晰的顶层分类，同步改写构建、恢复、路由、检查与打包依赖；旧历史材料给出明确清理清单。
- 已确认目标树：`src/{flutter,odoo/addons,jlc-eda}`、`deploy/ubuntu22.04`、`releases/{current,history}`、`docs`、`maintenance`、`tools`、`dependencies`、`local`。
- 本轮只做本地仓库迁移和验证；业务源码行为、Odoo 模块名、生产路径、API 和签名身份不改。未提交、未推送、未连接生产、未启动爬虫、未部署。
- 既有未提交改动和旧发布关联保留；历史源清单、旧 manifest、旧交接与旧 artifact 不改写。

## 当前权威源码、分支和版本

- 分支：`main`，基线 `64c122c`（本地领先 `origin/main`，未推送）。
- 唯一源码入口：`src/flutter/`、`src/odoo/addons/`、`src/jlc-eda/`；运维入口 `deploy/ubuntu22.04/`。
- 现行成品索引：`releases/current/`；历史包索引：`releases/history/`。
- 客户端版本：`1.4.10+36`；EDA：`4.6.0`；Odoo：`lab_catalog 19.0.2.0.32`、`lab_team_web 19.0.1.3.11`、`lab_workflow 19.0.2.0.10`、`lab_eda 19.0.1.0.6`（生产版本事实以 `CURRENT_STATE` 为准）。
- 活动源指针：见 `maintenance/registry/active-sources.json`。
  - client：`source-client-src-layout-20261216.json`（233 文件）
  - server：`source-server-src-deploy-layout-20261216.json`（332 文件，覆盖 `deploy/ubuntu22.04` + `src/odoo/addons`）
  - eda：`source-eda-layout-final-20261216.json`（77 文件，`tree_sha256=f08618beab52726bbaa9054e8064accaeead0565320c573adf56b6e5fca0357a`）

## 已完成工作与实际证据

### 文件与工具迁移

- 源码/指南迁移及逐文件哈希记录在 `local/manifests/layout-source-moves-{client,eda,server,guides}-20261216.json`；使用一次性的本地迁移脚本和 move 记录，未覆盖源码内容。
- `tools/project_paths.py`：统一从 `maintenance/registry/components.json` 解析活动源码根，拒绝绝对或越界路径。
- `tools/prepare_server_package.py`：从冻结 server 清单组装 `local/staging/server-src-layout-20261216/`；`PACKAGE_MANIFEST.json` 记录 332 个文件，全部按 `portable_sha` 核对一致；source manifest `source-server-src-deploy-layout-20261216.json`，`tree_sha256=cb499e0c436071f4cd13e66cbcb94f7419c7ee01b816a50a39a3827363affe5f`。
- `tools/build_client.py`：通过登记读取 `src/flutter`；Windows 支持离线 Pdfium 自动识别/`--pdfium-archive`；Linux 新增 `--pdfium-dir`（或 `LC_PDFIUM_DIR`）与 `--pkg-config-path`；错误提示指向新文档，不再引用旧源码目录。
- `tools/release.py`、`generate_routes.py`、`repo_check.py`、`client_release.py`、`legacy_entry_rules.py`、`restore_niimbot_runtime.py`、`dependencies/ensure_plugin_junctions.ps1` 均已改用新源码根或显式参数。
- `tools/package_client_release.py`：改为显式 `--version`、`--source-manifest`、`--windows/--android/--linux`；只输出到 `local/staging/client/<版本>/<平台>/`，校验版本、冻结 client 清单、输入主程序和 APK；不写正式发布或生产。
- `tools/offline_bundle.py`：导出 `releases/current|history` 与 `src` 载荷；保留旧包导入白名单和恢复前缀映射，继续拒绝凭据、路径穿越和哈希冲突。
- `maintenance/registry/components.json`、`payloads.json`、`routes.json`、`active-sources.json`、`maintenance/checks/test_maintenance.py`、CI 和 VS Code 工作区已同步；源码和脚本没有写入本机用户名或 F 盘路径。

### 实际验证

| 验证 | 结果 |
| --- | --- |
| 仓库检查 | `python tools/repo_check.py`：65 项通过 / 0 error；1 条既有 warning `known-payload-not-built`（`production-py312-rebuild`）。`--verify-payloads`：93 项通过 / 0 error，同一 warning。 |
| 路由一致 | `python tools/generate_routes.py --check`：164 条路由一致，退出码 0。 |
| 维护单测 | `maintenance/checks`（Python 3.15 + cryptography）：15 tests OK。 |
| Flutter | 在 `src/flutter`：`flutter pub get --offline --enforce-lockfile` 通过；`flutter test --no-pub`：614 passed / 5 skipped / 0 failed。 |
| Windows 原生构建 | `build_client.py --platform windows --work-root local/w` 退出码 0；`local/w/client-windows-20261216T113413959750/source/build/windows/x64/runner/Release` 含 `lab_inventory_client.exe`、`client_update_helper.exe`、`pdfium.dll`、`jcPrinterApi.dll`、`data/flutter_assets`。 |
| Android 原生构建 | `build_client.py --platform android --work-root local/build/layout-20261216` 退出码 0；输出 APK 108,255,072 B；ABI `arm64-v8a`、`armeabi-v7a`；`apksigner` 证书 SHA-256 `8b4c2409604fcd6fdd65dc5344afca7bffb81f07df2c77c210bcef1a78a9ff43`，与既有 stable 一致。 |
| Linux 原生构建 | WSL Ubuntu-22.04 使用 Flutter 3.47.7、`dependencies/pub-cache-linux`、显式 `LC_PDFIUM_DIR`/`PKG_CONFIG_PATH`；退出码 0；bundle 位于 `~/lc-linux-build/client-linux-20261216T113719153559/source/build/linux/x64/release/bundle`。 |
| 候选打包烟测 | Windows ZIP 36,953,408 B / SHA-256 `58ea5d6d00e906e634dfe40588b44c7d574d9d2acc250322abf13f37d33bd235`；Android APK 108,255,072 B / `4899a2d84146fc8906b8f01e1c6c18a8ec41d480ee479b44b42b2f239a5f86a6`；均在 `local/staging/client/1.4.10+36/`，状态为候选，未发布。 |
| EDA | `src/jlc-eda`：`npm run test:all`：276 unit + 22 package tests 通过，exit 0；`npm run verify`：`PACKAGE VERIFY OK`。独立空目录用 `dependencies/npm-cache` 执行 `npm ci --offline` 成功（15 packages）。构建输出在组件 `build/`，未覆盖发布成品。 |
| Odoo 与部署 | `bash -n` 检查 `install_offline.sh`、`upgrade_modules.sh`、`install_crawler.sh` 通过；`local/verify-odoo-layout-20261216.sh` 在隔离 PostgreSQL 14 + Odoo 19 完成 `lab_catalog`、`lab_team_web` 安装与升级：`lab_catalog|installed|19.0.2.0.32`、`lab_team_web|installed|19.0.1.3.11`。未访问生产。 |
| 差异检查 | `git diff --check` 通过（仅 CRLF 提示）；未提交/未推送。 |

### 既有失败与未验证项

- `deploy/ubuntu22.04/bore/tests/test_p3_gateway_contract.py`：35 项中 1 失败、13 跳过；失败为 `/lab/api/inventory/pending/enter` 未进入 `P3_API_PATHS`/公网白名单。该控制器在迁移前 HEAD 已存在，测试白名单与模板当时同样缺项，非本轮迁移引入；不要把它当作迁移通过。
- `tools/legacy_entry_rules.py`：317 项、304 通过 / 13 失败；失败均为控制器声明多种方法来返回 405，而检查脚本要求仅 GET。代码在迁移前 HEAD 已相同，本轮未改此契约。
- 未执行：真实 EDA 宿主导入/资料同步、客户端真机覆盖安装与 Windows/Linux 原生升级/WSLg 首帧、Odoo HttpCase、完整生产业务链路、`lab_catalog .27–.32` 全量 Odoo 单测、生产部署。
- Linux 原生依赖来自已存在的历史 WSL 预置目录与宿主开发包；`wsl-build-tools` 离线包和恢复说明已有登记，但尚未在一台全新机器上完成全套离线恢复验证。外部路径已改为显式参数，不在脚本中固化。

## 剩余工作与阻塞

1. **旧缓存与重复历史副本物理清理待执行**：`local/manifests/old-layout-residue-20261216.json` 列出 `clients/app`、`plugins/jlc-eda/{node_modules,dist,build}`、`server/ubuntu22.04`、`services/lcsc` 等可重建缓存及保留路径；`local/manifests/retention-cleanup-20261216.json` 追加了 18 个已验哈希的重复客户端包、通道目录中的 3 个当前版本重复包、Flutter 测试临时目录和两个可从 Git 重取的干净克隆。删除命令被审批服务拦截，未执行；需用户明确批准后在 Windows 安全校验绝对路径与非链接后清理。不要删除 `clients/{android,linux,windows}/releases`、`plugins/jlc-eda/releases`、`plugins/jlc-eda/bridge/runtime` 或 `server/releases`（不可变历史登记/旧版恢复需要）。
2. `.claude/worktrees/{jovial-kilby-ca2882,keen-cerf-99d096}` 两个空目录已核实并加入旧目录清理清单；`read-tomc-memory-56e7a2` 约 12.9 万个普通文件，其 `local/build/` 约 23.6 GB 且含 300 个重解析点，另有 `private/` 等本机目录，不能整树删除，需逐区对账保留唯一材料。
3. 解决既有 P3 网关 `pending/enter` 白名单缺项前，不要宣称 P3 网关契约通过；修正 `legacy_entry_rules.py` 与控制器契约需单独任务和审查。
4. 真实宿主、真机、生产账号与 HttpCase 验收继续按 `KNOWN_GAPS.md` 跟踪。

## 依赖和产物

- 工具链恢复说明：`dependencies/README.md`、`dependencies/restore_client_tools.ps1`、`dependencies/ensure_plugin_junctions.ps1`。
- 活动源清单：`maintenance/registry/active-sources.json`；旧源清单与成品登记不改写。
- 候选产物：`local/staging/client/1.4.10+36/{windows,android}/`（本地忽略，不提交）；服务端暂存包：`local/staging/server-src-layout-20261216/`（本地忽略）。
- 清理/迁移审计：`local/manifests/layout-source-moves-*.json`、`local/manifests/old-layout-residue-20261216.json`、`local/manifests/layout-verify-payloads-20261216-final.json`。
- 签名私钥、凭据、数据库和真实配置不进入 Git；未读取或复制生产凭据。

## 生产状态和回滚

未触碰生产。生产模块版本、备份、回滚点和已部署状态保持 `docs/operations/CURRENT_STATE.md` 中的原记录不变。若需回滚本轮仓库迁移，按四组 `layout-source-moves-*.json` 反向移动并恢复旧 `components.json`/`active-sources.json`；旧发布原件和旧 manifest 未被修改。
