# 仓库收拢、路径迁移与清理清单

更新于 **2026-12-16**。主工作区已完成首批目录迁移：产品源码进入 `src/`，Ubuntu 运维与网关进入 `deploy/`，平台成品统一取用 `releases/current/`，历史包统一索引到 `releases/history/`。原组件目录只保留 Git 排除的历史发布物、旧 3.x EDA 运行时和待清理缓存，不再作为源码或构建入口。

## 已核对的主工作区

Git 主工作区是 `main`，基线 `64c122c`。原 Claude 注册工作树停在 `999c2e23c`，主分支比它多 4 个提交，Claude 独有提交为 0。其 1,059 个可比较文件与该提交一致，Git 状态没有未提交源码。已归档其本机设置并注销工作树，原分支和提交历史保留。现在 Git 只登记主工作区。

未注册的 `read-tomc-memory-56e7a2` 是旧快照。770 个可比较文件中，731 个与最接近的历史版本匹配；其余 39 项经主线历史和现行源码逐项归类。两处没有逐字匹配的源码分别是 EDA 的 `config.js` 和 Web 的 `controllers/common.py`。前者缺少现在的地址校验，后者缺少时区格式化和库存概览入口，其 `pendingEnter` 路径已在主工作区。两处均为旧实现，保留现行主工作区源码。

成品分开核对。三个客户端现行版本及两个 EDA 4.6.0 文件已按登记哈希收拢到 `releases/current/`。旧快照内发现 20 个历史包，其中 4 个已有等哈希文件，另外 16 个已复制到 `releases/history/<版本>/`。14 个与原成品登记匹配，Windows `1.3.3+15` 和 EDA `4.4.0` bundle 仅按原件哈希保全。逐项证据在本机 `local/manifests/claude-worktree-consolidation-20261216.json` 和 `local/manifests/recovered-claude-releases-20261216.json`。

## 现行目标树

顶层按职责划分。要改功能到 `src/`，要安装或上线到 `deploy/`，要拿安装包到 `releases/`，要找验收依据到 `maintenance/`。以下路径已生效，细目见[工程目录说明](PROJECT_LAYOUT.md)。

```text
src/                         产品源码
  odoo/addons/               Odoo 模块，含库存业务、API 和网页
  flutter/                   三端共享 Flutter 源码，平台 runner 随项目
  jlc-eda/                   EDA 扩展、资源、构建脚本和测试
deploy/                      安装、升级与运行配置
  ubuntu22.04/               安装、备份、systemd 和立创采集器
    bore/                    Nginx 网关模板、渲染器与代理测试
releases/
  current/                   三端客户端与 EDA 现行成品，按文件名区分
  history/<发布标识>/        旧包，例如 client-1.4.10+36 或 jlc-eda-4.6.0
docs/                        架构、设计、开发指南、运维手册和现行状态
maintenance/
  registry/                  组件、路由、载荷、冻结清单和成品关联
  audit/                     可公开的历史验收和部署证据
  tasks/                     任务单
  handoffs/                  维护交接
  checks/                    仓库级测试
  templates/                 记录模板
tools/                       跨组件的构建、打包、恢复和检查命令
dependencies/                SDK、离线工具链及恢复材料
local/                       本机实物，Git 排除
  build/                     可重建构建输出
  staging/                   待发布产物
  data/                      本机持久数据
  archive/                   历史原件
  logs/                      原始运行日志
  manifests/                 清理与迁移逐文件记录
  private/                   既有私有材料，保留原位
```

### 容易放错的内容

| 内容 | 维护位置 |
| --- | --- |
| 网页模板、CSS、JS、路由和库存业务 | `src/odoo/addons/<模块>/`。页面和接口各归所属模块，随 Odoo 一起升级。 |
| Windows、Android、Linux 工程和发行包 | 平台 runner 在 `src/flutter/` 内，平台指南在 `docs/development/`，可取用包在 `releases/`。 |
| systemd unit | 安装器会用的定义放 `deploy/ubuntu22.04/systemd/`；从生产提取的历史快照放 `maintenance/audit/lcsc/`；恢复说明放 `docs/operations/`。 |
| 测试与检查命令 | 组件测试随源码，网关测试随模板。跨组件的仓库测试放 `maintenance/checks/`，入口命令放 `tools/`。 |
| 指南与审计 | 现行操作看 `docs/`；过去一次升级的版本、退出码和校验值查 `maintenance/audit/`；原始日志和截图留 `local/`。 |
| 构建输出与成品 | 从 `local/build/` 构建，经 `local/staging/` 打包与核验后进入 `releases/current/`。旧包按发布标识归档，应用内更新沿用独立签名通道。 |

## 已完成映射

| 迁移前入口 | 现入口 | 已同步的依赖与边界 |
| --- | --- | --- |
| `clients/app/` | `src/flutter/` | 234 个源码文件迁移并记录哈希；`build_client.py`、`release.py`、`project_paths.py`、签名恢复、junction 恢复和源清单统一从组件登记解析。Android/Windows/Linux runner 相对位置不变。 |
| `clients/{windows,android,linux}/` | 平台指南进 `docs/development/`，成品进 `releases/` | 指南迁入 `PLATFORMS/WINDOWS/ANDROID/LINUX.md`；三端现行成品在 `releases/current/`，旧成品登记继续引用原路径与原源清单。 |
| `plugins/jlc-eda/` | `src/jlc-eda/` | 77 个源码文件迁移；npm 构建、`node_modules` Junction 恢复、包校验和测试切换到新源根。扩展 UUID 与包内入口未变。 |
| `server/ubuntu22.04/odoo_addons/` | `src/odoo/addons/` | 路由生成、发布快照、旧入口检查、Odoo 模块检查和隔离安装改用新源根。Odoo 模块名、生产 addons 路径与 API 未改。 |
| `server/ubuntu22.04/` 运维文件 | `deploy/ubuntu22.04/` | 安装、升级、备份、网关与采集器整目录迁移；新增 `prepare_server_package.py` 从冻结服务端清单组装兼容部署布局。 |
| `services/lcsc/` | 说明进 `docs/operations/LCSC.md`，历史 unit 进 `maintenance/audit/lcsc/systemd/` | 组件登记改为 `deploy/ubuntu22.04/crawler` 与 `maintenance/audit/lcsc/systemd/`；生产部署模板仍在 `deploy/ubuntu22.04/systemd/`。 |
| `releases/` | 根统一 `current/` 与 `history/` | 三端现行包和 EDA 现行包统一放进 `releases/current/`；从 Claude 快照找回的 16 个旧包放进 `releases/history/`。历史 `releases.json` 路径不改写。 |

### 已执行与验证

[构建依赖迁移实施方案](BUILD_DEPENDENCY_MIGRATION.md)记录了逐脚本改写、缓存与链接清理、离线重建、验收和回滚条件。

1. **入口收口完成。** 平台指南、采集运维说明和历史 unit 已归类；`components.json`、`payloads.json`、CI、VS Code 工作区和仓库检查均指向新路径。
2. **客户端与 EDA 完成。** Flutter 全量测试 614 通过 / 5 跳过 / 0 失败；Windows、Android、Linux 均从 `src/flutter` 构建成功；Android APK 签名证书与既有 stable 一致。EDA 从 `src/jlc-eda` 完成 `npm run test:all` 与 `npm run verify`，构建通过。三平台打包烟测输出到 `local/staging/client/1.4.10+36/`。
3. **Odoo 与部署拆分完成。** 从新源清单组装 `local/staging/server-src-layout-20261216/`，332 个文件哈希一致；在隔离 Odoo 19/PostgreSQL 中完成 `lab_catalog`、`lab_team_web` 安装与升级，均 installed。
4. **冻结与清单内清理完成。** 14 项已清理，20 个已登记成品补入统一历史目录作为恢复副本。大型 Claude 旧快照仍待分区核对。见[复验交接](../../maintenance/handoffs/2026-12-16-verify-layout-recovery.md)。

本次只改变仓库路径、构建/恢复入口和文档，不改变生产服务路径、业务 API 或发布身份，也未执行生产部署。

## 历史清理清单

| 对象 | 结论 | 核对结果或保留原因 |
| --- | --- | --- |
| `clients/app/` 的缓存、构建输出和插件链接 | 已清理。 | 逐项核对仓库边界和清点结果。12 个链接仅删除链接本身。 |
| `plugins/jlc-eda/` 下的 `node_modules/`、`dist/`、`build/` | 已清理，均已在 `src/jlc-eda` 重新生成。 | 保留 `bridge/runtime/`（3.x 历史恢复载荷）与 `releases/`（历史成品）。 |
| `server/ubuntu22.04/` 的 `__pycache__/` 与空旧目录、`services/lcsc/` 空目录树 | 已清理。 | 源码已迁到 `src/odoo/addons` 与 `deploy/ubuntu22.04`。 |
| `clients/{windows,android,linux}/releases/`、`plugins/jlc-eda/releases/`、`server/releases/` | 历史原件保留，不参与构建。 | `maintenance/registry/releases.json` 的旧 artifact 关联按规范不可改写；根 `releases/history/` 是集中备取副本。 |
| `.claude/worktrees/jovial-kilby-ca2882/`、`keen-cerf-99d096/` | 已清理。 | 两目录为空、为普通目录且 Git 未登记。 |
| `.claude/worktrees/read-tomc-memory-56e7a2/` | 保留待分区清理。已提取可确认成品并归类源码差异。 | 旧快照含约 12.9 万个普通文件；其 `local/build/` 约 23.6 GB 并含 300 个重解析点，另有 `private/` 等本机目录。不能整树递归清除；须先逐区对账并保留唯一材料。 |
| `local/build/client-packages/` | 已清理。18 个包与登记一致，18 份元数据字段均保存在通道签名清单中。 | 成品在 `releases/history/<版本>/`，现行三端也在 `releases/current/`。 |
| `local/build/client-channel-1410/releases/` 内的 3 个包文件 | 已清理。签名 `manifest.json` 和各平台 `stable.json` 保留。 | 三个包与 `releases/current/`、`releases/history/1.4.10+36/` 中的成品哈希一致。 |
| `local/archive/build-checkouts-20261216/` 与 `local/archive/test-scratch-20261216/` | 已清理。 | 两个克隆的引用均可从 `main` 历史重取，未跟踪的内容仅为 Python 或 Flutter 生成缓存。 |
| 其他 `local/build/`、`data/`、`dependencies/`、签名材料及生产回滚证据 | 保留。 | 唯一副本或关键恢复输入；按引用、重解析点、哈希与可重建性逐批审核。 |

清单区分“可安全删除的生成缓存”和“因不可变登记/唯一副本而保留的历史材料”。本轮不删除历史包、数据库、签名材料或未逐一核对的 `local` 内容。
