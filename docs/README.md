# 文档导航

## 现状

- [真实架构](architecture/OVERVIEW.md)
- [业务需求基线](requirements/SCOPE.md)
- [当前版本和生产状态](operations/CURRENT_STATE.md)
- [组件、源快照和产物登记](../maintenance/registry/README.md)
- [验收缺口](operations/KNOWN_GAPS.md)
- [当前维护交接](../maintenance/HANDOFF_CURRENT.md)
- [术语表](../GLOSSARY.md)

## 契约与设计

- [认证与等效件判定](architecture/AUTH_AND_EQUIVALENCE.md)
- [TEAM_WEB 认证与路由契约](architecture/TEAM_WEB_AUTH_CONTRACT.md)
- [TEAM_WAREHOUSE API 契约](architecture/TEAM_WAREHOUSE_API_CONTRACT.md)
- [参数关键词检索决策](adr/0001-parameter-keyword-search.md)

## 开发与运维

- [新机器准备](development/BOOTSTRAP.md)
- [人机开发流程](development/WORKFLOW.md)
- [客户端](development/CLIENT.md)、[Odoo 开发](development/SERVER.md)
- [API 维护](development/API.md)
- [发布与追溯](development/RELEASE.md)
- [应用内更新实现契约](development/CLIENT_UPDATE_IMPLEMENTATION.md)
- [两阶段入库实现](development/TWO_STAGE_RECEIPT_IMPLEMENTATION.md)
- [服务器维护和回滚](operations/SERVER.md)
- [GitHub 准备与恢复](operations/GITHUB.md)
- [当前成品与通道](../releases/README.md)
- [工程目录权威说明](architecture/PROJECT_LAYOUT.md)
- [源码归类和历史清理清单](architecture/REPOSITORY_PATH_PLAN.md)

## Agent 约定

- [领域文档](agents/domain.md)
- [任务单约定](agents/issue-tracker.md)
- [Triage 标签](agents/triage-labels.md)

## 说明

历史逐日记录、已完成的计划与旧审计叙述已移出仓库，归档进 TOMC 记忆
（`lc-elc-*` notebooks，`.tomc/` 已 Git 排除）。API 契约若与源码冲突，
以已测试的服务端实际实现为准，修改者需同步维护契约与消费者。
