# 任务：收拢主工作区和统一成品入口

- Status: ready-for-human
- Category: enhancement

- 目标：核对 Claude 工作树的提交、未提交源码和实际成品，保留主工作区最新实现，统一现行取用目录，形成源码迁移方案和历史清理清单。
- 验收：已注册工作树可证明无独有改动后安全注销；当前包与旧包按原登记校验，未登记历史单独标记；路径规划覆盖构建、CI、离线恢复和历史清单。
- 范围：本机工作树、发布物取用目录、收拢脚本和维护文档。历史原件保全，源码迁移及历史清除待根据清单安排。
- 基线：`main` @ `64c122c`，保留原有未提交改动。移除的 Claude 工作树提交为 `999c2e23c`，已包含于 main。
- 交付：[源码路径规划和清理清单](../../docs/architecture/REPOSITORY_PATH_PLAN.md)、[现行发布入口](../../releases/README.md)、[收拢交接](../handoffs/2026-12-16-main-worktree-release-consolidation.md)。
- 目录规划按职责定义源码、部署、发布、运维说明、审计和本机材料的边界，记录迁移批次及验收条件。
- [构建依赖迁移实施方案](../../docs/architecture/BUILD_DEPENDENCY_MIGRATION.md)补充逐项改写、清理保留边界、验收与回滚。
