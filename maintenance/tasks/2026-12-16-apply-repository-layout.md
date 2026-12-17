# 任务：执行仓库目录迁移

- Status: ready-for-human
- Category: enhancement

- 目标：按[目录规划](../../docs/architecture/REPOSITORY_PATH_PLAN.md)迁移产品源码、部署入口和历史证据，同步构建、恢复和发版依赖。
- 验收：活跃入口只用新目录，跨组件脚本以组件登记解析源码根；Flutter、EDA、Odoo 按[验证计划](../../docs/architecture/BUILD_DEPENDENCY_MIGRATION.md)逐批验证，保存实际结果。
- 约束：既有未提交改动与发布实物保留；各批生成受控移动清单，可恢复原路径。工作区迁移不触发生产变更。
- 基线：`main` @ `64c122c`，客户端、服务端和 EDA 依照迁移前活动源清单盘点。
- 实际结果（2026-12-16）：源码/部署/指南已迁移；构建、恢复、路由、检查和打包入口已切换；Flutter 614 通过/5 跳过、三端构建成功、EDA 276 单元+22 包测试与离线 npm 重放通过、Odoo 隔离安装/升级通过；`repo_check` 65 项（verify-payloads 93 项）通过，路由 164 条。
- 后续补齐：清单中可重建与重复副本共 14 项已清理，记录见[复验交接](../handoffs/2026-12-16-verify-layout-recovery.md)。大型 Claude 旧快照待分区核对。既有 P3 网关白名单缺项（`pending/enter`）与 `legacy_entry_rules.py` 13 条方法规则失败仍单独跟踪。
- 交接：`maintenance/handoffs/2026-12-16-repository-layout-application.md`。
