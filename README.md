# LC_ELC 实验室库存系统

Odoo 19 库存权威 + Flutter 三端共享源码 + 自有 Web + 嘉立创 EDA 专业版插件。

正式站点 **https://team.l-creation.club**（旧域名 `lc.rm.com` 已停用）。

## 当前版本

| 组件 | 版本 | 说明 |
|---|---|---|
| 客户端（Windows / Android / Linux） | **1.4.4+30** | 三端 stable 已发布，源提交 `810c8f9` |
| lab_workflow | **19.0.2.0.9** | 入库/领用/归还、袋追溯、项目用料、拣货单 |
| lab_team_web | **19.0.1.3.8**（生产仍 19.0.1.3.7，未部署） | 自有网页入口、库位树、项目管理中心 |
| lab_eda | **19.0.1.0.5** | EDA 密钥认证与 bearer 端点 |
| lab_catalog | **19.0.2.0.26** | 资料导入、统一检索 |
| EDA 插件 | **4.4.2** | 工程资料同步 + 修复宿主沙箱下的连接校验；**未在真实宿主验收** |

完整状态、备份路径与未验证项见[当前状态](docs/operations/CURRENT_STATE.md)；成品索引见[发布索引](releases/README.md)。

## 从这里开始

| 你要做什么 | 入口 |
|---|---|
| 了解真实架构、业务边界 | [架构](docs/architecture/OVERVIEW.md)、[需求基线](docs/requirements/SCOPE.md) |
| 看当前版本、线上状态和已知限制 | [当前状态](docs/operations/CURRENT_STATE.md)、[验收缺口](docs/operations/KNOWN_GAPS.md) |
| 查术语（避免叫错东西） | [术语表](GLOSSARY.md) |
| 修改 Windows/安卓/Linux 客户端 | [clients](clients/README.md)，权威源码 [clients/app](clients/app/) |
| 修改 Odoo 网页/库存业务/API | [server](server/README.md)，权威源码 [Odoo 模块](server/ubuntu22.04/odoo_addons/) |
| 修改嘉立创 EDA 插件 | [插件入口](plugins/README.md)、[维护说明](plugins/jlc-eda/MAINTENANCE.md) |
| 认证设计、等效件判定规则 | [认证与等效件](docs/architecture/AUTH_AND_EQUIVALENCE.md) |
| 网页认证与路由契约 | [TEAM_WEB 契约](docs/architecture/TEAM_WEB_AUTH_CONTRACT.md) |
| 维护立创按需抓取 | [services/lcsc](services/lcsc/README.md) |
| 找依赖、恢复离线工具链 | [依赖获取](dependencies/README.md)、[载荷登记](maintenance/registry/payloads.json) |
| 找现成安装包 | [发布索引](releases/README.md) |
| 发布、上线或回滚 | [发布流程](docs/development/RELEASE.md)、[服务器维护](docs/operations/SERVER.md) |
| AI 接手 / 人机协作 | [AGENTS.md](AGENTS.md)、[开发流程](docs/development/WORKFLOW.md)、[交接模板](maintenance/templates/HANDOFF.md) |

## 目录规范

```text
clients/            一份 Flutter 源码 + 各端说明和编译成品
server/             Odoo 模块、Ubuntu 部署/备份/恢复、网关
plugins/            EDA 插件与构建脚本
services/           采集/同步编排、生产 service/timer 快照
dependencies/       离线工具链与依赖；脚本入 Git，载荷不入 Git
data/               本地历史资料快照；不入 Git
docs/               当前架构、需求、开发、运维和决策
maintenance/        组件/依赖/源码/成品登记、检查与交接模板
tools/              检查、隔离构建、获取依赖、冻结和打包
releases/           发布入口索引；具体成品放各组件 releases 下
evidence/           精选可公开的验收摘要
archive/            历史资料索引
local/              本机缓存、私有签名、构建输出；不入 Git
```

层级、体积与「不要动」清单见[工程目录权威说明](docs/architecture/PROJECT_LAYOUT.md)。

英文目录、中文正文。`local/`、数据、成品和离线大文件均不提交 Git；
**只克隆 Git 不能立即拥有离线 SDK 和安装包**，按依赖登记恢复。

## 首次核对

在仓库根目录运行（Python 3.10 以上）：

```sh
python tools/repo_check.py
python tools/build_client.py --platform android --dry-run
```

完整离线载荷核验额外运行 `python tools/repo_check.py --verify-payloads`。
实际构建前按各平台 README 恢复工具链。默认不连生产、不启动爬虫、不改系统配置。

## 维护原则

- 一个组件一个权威源码入口；版本、成品 hash 和测试结果互相引用。
- 新改动先分支和任务单，再验证/发布；原始发布包不可覆盖。
- 「构建 exit 0」不等于「业务通过」；历史通过不等于当前已重测。
- 现有生产环境与全新 Ubuntu 离线安装并非相同 Python ABI（cp312 vs cp310），不能混装。
- 历史交接与审计证据已归档进 TOMC 记忆（`.tomc/`，Git 排除）与本文件，
  仓库不再保留按日期堆叠的历史段落。
