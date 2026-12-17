# 目录迁移执行记录：构建依赖、清理与验收

更新于 **2026-12-16**，配套[目录规划](REPOSITORY_PATH_PLAN.md)。主工作区已切换到 `src/`、`deploy/` 和统一发布目录；现行工具从新路径恢复依赖、编译、打包和验证。各批只改变目录与依赖寻址，业务功能、生产接口和签名身份延续原有契约，未执行生产部署。

## 1. 建立路径与版本基线

- 记录 Git 状态、活动源清单、组件版本、发布包校验值、离线载荷和当前构建工具版本。保护主工作区已有未提交改动，按批保留可恢复的差异与文件移动清单。
- 用[组件登记](../../maintenance/registry/components.json)维护活跃源码根。跨组件 Python 工具统一读取组件记录；PowerShell 和组件内脚本从脚本目录或显式项目参数解析路径。构建、签名和部署脚本在新路径解析失败时立即报错。
- 区分仓库工作路径、打包暂存路径和安装后的运行路径。调整前两层时，保留生产 `/opt/odoo/custom-addons`、Odoo 模块名和 EDA 包内 `dist/index.js` 等现行运行约定。
- 扫描活跃工具、CI、配置和现行文档中的旧路径。历史源清单、签名清单、旧包与旧交接保留原样。历史载荷从新位置恢复时，新增按原路径和哈希对照的恢复索引。

## 2. 改写依赖和产物链

| 批次 | 迁移前耦合 | 已完成的改写 |
| --- | --- | --- |
| **Flutter → `src/flutter/`** | `build_client.py` 从 `clients/app` 复制；精臣运行时、插件 Junction 和恢复脚本按旧组件根取值。 | [build_client.py](../../tools/build_client.py) 通过 [project_paths.py](../../tools/project_paths.py) 读取组件登记的 `src/flutter`；[restore_niimbot_runtime.py](../../tools/restore_niimbot_runtime.py) 恢复新路径，11 个文件校验通过；`ensure_plugin_junctions.ps1` 默认项目由组件登记解析。Windows 增加 `--pdfium-archive` 自动识别，Linux 增加 `--pdfium-dir` 与 `--pkg-config-path` 显式参数。 |
| **EDA → `src/jlc-eda/`** | 组件整体在旧 `plugins/jlc-eda/`，测试和离线恢复按旧路径链接。 | 源码和 77 个受控文件迁入 `src/jlc-eda/`；在新根恢复依赖后完成 `npm run test:all` 与 `npm run verify`；离线恢复映射将旧 `node_modules` 重定向到新根。 |
| **Odoo 源码与部署拆分** | 安装器从旧 `server/ubuntu22.04` 同目录取 `odoo_addons`；发布扫描根只有旧目录。 | Odoo 模块在 `src/odoo/addons/`，运维与网关在 `deploy/ubuntu22.04/`；[prepare_server_package.py](../../tools/prepare_server_package.py) 从冻结清单组装兼容安装布局，暂存包 332 个文件哈希一致。 |
| **打包、发布和离线恢复** | `package_client_release.py` 写死旧版本与平台目录；`offline_bundle.py` 导出旧目录。 | 打包入口改为 `--version`、`--source-manifest`、`--windows/--android/--linux`，只写新 `local/staging/client/<版本>/<平台>`；[offline_bundle.py](../../tools/offline_bundle.py) 导出 `releases/current|history`、`src` 的离线载荷、旧登记所需的发布原件和 EDA 3.x 运行时。 |
| **检查、清单和忽略规则** | `repo_check.py`、`release.py`、`generate_routes.py`、`legacy_entry_rules.py` 写死旧目录；CI 和文档仍查旧路径。 | 全部改为读取组件登记；`components.json`、`payloads.json`、`routes.json`、CI、VS Code 工作区与现行文档已同步。服务端新快照覆盖 `deploy/ubuntu22.04` 与 `src/odoo/addons`。 |

## 3. 分类清理，避免旧路径参与编译

| 分类 | 处理 |
| --- | --- |
| **新目录重新生成** | 只处理组件内已确认可重建的 Flutter `.dart_tool/`、`build/`、`.gradle/`、`.cxx/`、`flutter/ephemeral/`、插件链接与 `local.properties`，以及 EDA 的 `node_modules/`、`dist/`、`build/` 和 Python 的 `__pycache__/`。遇到 Junction 或符号链接只处理链接本身。 |
| **继续作为重建输入** | `pubspec.lock`、`package-lock.json`、Gradle wrapper、平台 runner 和 CMake 源码、厂商打印 SDK、离线工具链、有效缓存、数据库和签名材料。迁移期间使用现有工具和依赖版本，依赖升级另开任务。 |
| **按历史原件保留** | 已发布安装包、签名更新清单、原冻结源码清单、回滚备份、独有数据库及有引用的日志。重复包按 SHA256 对账，旧工作树和历史建包目录按清理清单验证后处理。 |

迁移验收从新构建目录开始，只提供新源码路径和明确恢复的依赖。旧路径若只出现在历史清单、旧 artifact 登记或历史交接中，登记为有意保留。`clients/*/releases`、`plugins/jlc-eda/releases`、`plugins/jlc-eda/bridge/runtime` 和 `server/releases` 仍存在，仅因不可变历史登记或旧版恢复载荷需要而保留，不参与现行构建。

## 4. 分批验收与回滚

| 批次 | 完成条件 |
| --- | --- |
| 0. 记录基线，先收口指南与成品入口 | **完成**：平台/部署/采集指南归类，统一发布索引已建立，组件与载荷登记更新。 |
| 1. Flutter 独立迁移 | **完成**：全量 Flutter 测试 614 通过 / 5 跳过 / 0 失败；Windows、Android、Linux 均从新根原生构建；Android APK 公开证书与既有身份一致；三端候选打包烟测生成 `local/staging/client/1.4.10+36/{windows,android,linux}`。 |
| 2. EDA 独立迁移 | **完成**：`src/jlc-eda` 依赖恢复后 `npm run test:all` 与 `npm run verify` 通过；真实 EDA 宿主验收仍是未完成事项。 |
| 3. Odoo 和部署拆分 | **完成**：暂存包清单 332 个文件一致，脚本语法通过；隔离 PostgreSQL 14 + Odoo 19 完成 `lab_catalog`、`lab_team_web` 安装与升级，状态均为 installed。未连接生产。 |
| 4. 冻结与清理 | **清单内 14 项已完成**：最终源清单已切换 active 指针；重复包、可重建缓存、临时输出及可重取克隆已对账并清理。记录见 `local/manifests/cleanup-applied-20261216.json`。大型 Claude 旧快照仍需分区核对。 |

实际命令与结果写入[目录迁移交接](../../maintenance/handoffs/2026-12-16-repository-layout-application.md)。已知与迁移无关的仓库级回归项：网关 P3 对照缺 `pending/enter` 一条，`legacy_entry_rules.py` 有 13 条 GET-only 规则失败；二者在迁移前源码中已存在，本轮未改业务契约。生产升级、真实 EDA 宿主、真机覆盖安装和全新机器离线恢复仍需单独验收。
