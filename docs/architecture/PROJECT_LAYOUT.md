# 工程目录权威说明

本文件说明仓库的目录结构：每个顶层目录的用途、唯一源码入口、是否入 Git、首读文档。
它只描述现状，**不移动、不重命名任何已跟踪路径**。

> 唯一工作根是 `F:\lc_elc`。旧工作区 `F:\lc_elc_workspace` 已于 2026-11-14 审核补档后删除，
> 退役记录见 `local/manifests/workspace-retirement-20261114.md`。

## 1. 顶层目录

| 目录 | 用途 | 唯一源码入口 | 入 Git | 首读文档 |
|---|---|---|---|---|
| `clients/` | 三端共享 Flutter 源码 + 各端说明与编译成品 | `clients/app/` | 源码入 Git；`clients/*/releases/` 不入 | [clients/README.md](../../clients/README.md) |
| `server/` | Odoo 19 模块、Ubuntu 部署/备份/恢复、采集器、网关 | `server/ubuntu22.04/odoo_addons/` | 是 | [server/README.md](../../server/README.md) |
| `plugins/` | 嘉立创 EDA 专业版插件 | `plugins/jlc-eda/src/` | 源码与说明入 Git；`node_modules/`、`build/`、`dist/`、`releases/` 排除 | [plugins/README.md](../../plugins/README.md)、[MAINTENANCE.md](../../plugins/jlc-eda/MAINTENANCE.md) |
| `services/` | 采集/同步服务编排与生产 systemd unit 快照 | `services/lcsc/` | 是 | [services/lcsc/README.md](../../services/lcsc/README.md) |
| `dependencies/` | 离线工具链与依赖载荷；恢复/获取脚本 | `dependencies/README.md` + `restore_client_tools.ps1` / `tools/fetch_payload.py` | 脚本与说明入 Git；`sdk/`、缓存、载荷不入 | [dependencies/README.md](../../dependencies/README.md) |
| `data/` | 本机历史数据快照（SQLite 等） | `data/README.md`（数据本体不入 Git） | 仅 `README.md` 入 Git | [data/README.md](../../data/README.md) |
| `docs/` | 当前架构、需求、开发、运维、ADR | `docs/README.md` | 是 | [docs/README.md](../README.md) |
| `maintenance/` | 组件/依赖/源码/成品登记、任务、交接、检查与模板 | `maintenance/registry/components.json` | 是 | [components.json](../../maintenance/registry/components.json)、[templates/](../../maintenance/templates/) |
| `tools/` | 检查、构建、发布、冻结、依赖获取工具 | `tools/*.py` | 是 | [repo_check.py](../../tools/repo_check.py)、[WORKFLOW.md](../development/WORKFLOW.md) |
| `releases/` | 发布入口索引；实际成品在各组件 `releases/` 下 | `releases/README.md` | 是 | [releases/README.md](../../releases/README.md) |
| `evidence/` | 精选可公开的验收证据摘要 | `evidence/README.md` | 是 | [evidence/README.md](../../evidence/README.md) |
| `archive/` | 历史资料索引；实物在 `local/archive/` | `archive/README.md` | 仅 `README.md` 入 Git | [archive/README.md](../../archive/README.md) |
| `local/` | 本机缓存、迁移/退役记录、历史原物、私有签名、构建输出 | `local/README.md` | 不入 Git | `local/README.md`（Git 排除，本机文件） |
| `.github/` | CI：`workflows/repository.yml` 与 PR 模板 | — | 是 | [GITHUB.md](../operations/GITHUB.md) |

体积随构建与载荷恢复变化，不在此登记；需要时用 `du -sh` 实测，不要把某次快照的数字当常态。

## 2. 二层地图

### `clients/`

- `app/`：**唯一** Flutter 源码。`lib/`、`test/`、`pubspec.yaml`、`pubspec.lock`；`android/`、`linux/`、
  `windows/` 是 Flutter 平台工程（不是各端成品目录）。
- `windows/`、`android/`、`linux/`：各端 `README.md` + `releases/`（成品，Git 排除）。
- `local/build/`：本机构建缓存，Git 排除。
- 版本与必需文件以 `maintenance/registry/components.json` 的 `client` 为准。

### `server/ubuntu22.04/`

- `odoo_addons/`：7 个 Odoo 模块 `lab_catalog`、`lab_inventory`、`lab_workflow`、`lab_site`、
  `lab_team_web`、`lab_theme`、`lab_eda`（当前版本见 `components.json` 的 `odoo`）。
- `crawler/`：立创采集与快照（`snapshot_catalog.py`、`lcsc_catalog_archive.py` 等）。
- `bore/`：公网入口网关（`nginx/` 精确 location 白名单、`netlify/`、`systemd/`、`tests/`、`scripts/`）。
- `systemd/`：`odoo.service.example`、`lcsc-crawler.service`。
- `tools/`：条码/视图检查（`check_barcode_rendering.py`、`check_views.py`、`configure_workspace_ui.py` 等）。
- 部署/备份/恢复脚本直接在 `server/ubuntu22.04/` 根：`odoo_backup.py`、`odoo_restore.py`、
  `upgrade_modules.sh`、`install_offline.sh`、`install_crawler.sh`、`verify_checkpoint.py`、
  `lc_archive.py`、`lc_odoo_conf.py`、`lc_service.py`、`lc_ops_tests.py`。没有单独的 `ops/` 子目录。

### `plugins/jlc-eda/`

- `src/`：插件源码（`iframe/`、`main/`、`shared/`、`tests/`）。
- 4.x 插件使用 EDA 密钥直连 Odoo `lab_eda`，原 3.x 本机 Node 桥接属于历史架构。
- `assets/`、`locales/`、`scripts/`：资源、语言包、构建脚本。
- `releases/4.4.2/`：当前本机候选成品；`releases/4.4.0/`、`releases/4.4.1/` 为保留的旧发行目录。

### `maintenance/`

- `registry/`：组件、依赖载荷、源码清单、成品、路由登记。**被引用的路径不得随意移动。**
- `tasks/`：任务单（模板 `templates/TASK.md`）。
- `handoffs/`：交接记录（模板 `templates/HANDOFF.md`）；`HANDOFF_CURRENT.md` 是当前入口。
- `audit/`：可被外部引用的验收证据（JSON 为主）；逐轮叙述性审计已归档进 TOMC 记忆。
- `checks/`：可执行检查脚本；`templates/`：任务与交接模板。

### `docs/`

- `architecture/`：架构总览、契约、认证与等效件、目录说明（本文件）。
- `adr/`：架构决策记录；`development/`：开发/构建/发布流程；`operations/`：运维、当前状态、GitHub。
- `requirements/`：需求基线；`agents/`：Agent 约定。
- 入口：[docs/README.md](../README.md)。

### `tools/`

`repo_check.py`（仓库一致性检查）、`build_client.py`、`package_client_release.py`、`client_release.py`、
`release.py`、`generate_routes.py`、`offline_bundle.py`、`fetch_payload.py`、`prepare_client_update.py`、
`legacy_entry_rules.py`、`restore_niimbot_runtime.py`。

### `local/`

`archive/`（历史原物）、`build/`（隔离构建工作根）、`logs/`、`manifests/`（迁移/审核/冻结/退役逐文件记录）、
`private/`（签名材料，绝不进 Git），加 `README.md` 说明分类规则。

## 3. 本机材料索引

| 材料 | 位置 | 说明 |
|---|---|---|
| 历史原物 | `local/archive/` | 旧发布、旧源码、旧数据、旧 EDA、迁移前修订、一次性产物 |
| 迁移/退役记录 | `local/manifests/` | 逐文件来源、哈希、审核与删除日志；与 CHANGELOG/交接互相引用 |
| SQLite 唯一副本 | `data/catalog/checkpoint-20261015/components.sqlite3` | 3,547,037,696 B / `ac536621…60823`；`local/archive/data/lcsc_cn_archive` 为既有归档原库 |
| 离线工具链 | `dependencies/` | Flutter/Android/Gradle/pub 缓存、SDK 与恢复脚本；逐项登记见 `maintenance/registry/payloads.json` |
| 各端成品 | `clients/*/releases/`、`plugins/jlc-eda/releases/` | Git 排除；现行登记见[成品索引](../../releases/README.md) |

## 4. 不要动清单

- `maintenance/registry/*.json` 中登记过的路径（`source_root`、`required_files`、冻结清单的 `files`）：
  移动或改名会让登记与检查失效。
- `local/private/`：本机签名材料，整目录不搬迁、不外传、不进 Git。
- tag `archive-2026.10.19` 对应的源码路径：历史基线，不能重写。
- 需要移动任何已登记路径时，**先**更新 `maintenance/registry/` 与相关交接，再移动，
  最后跑 `python tools/repo_check.py`。

## 5. 已知问题（只记录，不处理）

- `clients/app/build/`、`clients/local/build/`：本机构建产物，已被忽略。
- `.idea/`：本机 IDE 配置，Git 排除。
- `docs/architecture/*.prg`、`*.html` 中的业务图：生成物，Git 排除，源在 `docs/architecture/` 的说明文档里。

---

本文件只做结构说明；权威版本、冻结清单与验收仍以 `maintenance/registry/` 和
[docs/operations/CURRENT_STATE.md](../operations/CURRENT_STATE.md) 为准。
