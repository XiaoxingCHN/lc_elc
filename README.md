# LC_ELC 实验室库存系统

Odoo 19 库存权威 + Flutter 三端共享源码 + 自有 Web + 嘉立创 EDA 专业版插件。

正式站点 **https://team.l-creation.club**（旧域名 `lc.rm.com` 已停用）。

## 从这里开始

| 你要做什么 | 入口 |
|---|---|
| 了解真实架构、业务边界 | [架构](docs/architecture/OVERVIEW.md)、[需求基线](docs/requirements/SCOPE.md) |
| 看当前版本、线上状态和已知限制 | [当前状态](docs/operations/CURRENT_STATE.md)、[验收缺口](docs/operations/KNOWN_GAPS.md) |
| 查术语（避免叫错东西） | [术语表](GLOSSARY.md) |
| 修改 Windows/安卓/Linux 客户端 | [平台指南](docs/development/PLATFORMS.md)，权威源码 [src/flutter](src/flutter/) |
| 修改 Odoo 网页/库存业务/API | [部署入口](deploy/README.md)，权威源码 [Odoo 模块](src/odoo/addons/) |
| 修改嘉立创 EDA 插件 | [插件入口](docs/development/EDA.md)、[维护说明](src/jlc-eda/MAINTENANCE.md) |
| 认证设计、等效件判定规则 | [认证与等效件](docs/architecture/AUTH_AND_EQUIVALENCE.md) |
| 网页认证与路由契约 | [TEAM_WEB 契约](docs/architecture/TEAM_WEB_AUTH_CONTRACT.md) |
| 维护立创按需抓取 | [采集运维说明](docs/operations/LCSC.md) |
| 找依赖、源码清单或发布登记 | [依赖获取](dependencies/README.md)、[登记索引](maintenance/registry/README.md) |
| 找现成安装包 | [发布索引](releases/README.md) |
| 发布、上线或回滚 | [发布流程](docs/development/RELEASE.md)、[服务器维护](docs/operations/SERVER.md) |
| AI 接手 / 人机协作 | [AGENTS.md](AGENTS.md)、[开发流程](docs/development/WORKFLOW.md)、[交接模板](maintenance/templates/HANDOFF.md) |

日常可在 VS Code 打开 [lc-elc.code-workspace](lc-elc.code-workspace) 集中查看源码和现行文档。

## 目录规范

```text
src/                Odoo、Flutter 和 EDA 产品源码
deploy/             Ubuntu 部署、升级、备份、采集器和公网网关
dependencies/       离线工具链与依赖；脚本入 Git，载荷不入 Git
data/               本地历史资料快照；不入 Git
docs/               当前架构、需求、开发、运维和决策
maintenance/        组件/依赖/源码/成品登记、检查与交接模板
tools/              检查、隔离构建、获取依赖、冻结和打包
releases/           统一取用现行成品和恢复的历史包；旧成品登记保留原路径
evidence/           精选可公开的验收摘要
archive/            历史资料索引
local/              本机缓存、私有签名、构建输出；不入 Git
```

层级、体积与「不要动」清单见[工程目录权威说明](docs/architecture/PROJECT_LAYOUT.md)。
已执行的路径迁移、依赖改写和历史清理清单见[路径规划](docs/architecture/REPOSITORY_PATH_PLAN.md)。历史成品仍可在其原登记位置恢复。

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
