# 任务：三端 1.5.0+37 生产更新

- Status: ready-for-human
- Category: enhancement

- 目标：先验证并升级生产 Odoo 与公网网关，再签名切换三端应用内更新。
- 授权：用户在本轮确认生产 Odoo、网关及 stable 发布，并授权创建本地发布提交。
- 验收：检查隔离升级、模块权限和 HTTP，确认为旧版共有的问题应单独记录。生产先备份并核验模块和网关，随后验证三端签名、哈希和匿名更新端点。
- 范围：`lab_inventory`、`lab_catalog`、`lab_workflow`、`lab_team_web`、`lab_eda`、本项目网关规则及 Windows/Android/Linux stable。
- 依赖：当前活动客户端与服务端冻结清单、既有签名身份。旧版本成品不可覆盖。
- 基线：`main` @ `64c122c` 与 2026-12-17 候选工作区。线上客户端基线 `1.4.10+36`。
- 回滚：生产变更前记录数据备份、网关 include 与 stable 指针。客户端已安装更高版本时走更高 build 的修复包。
- 当前状态：Odoo、网关和三端 stable 已上线并验证。真机覆盖安装和真实业务验收待完成。见[生产发布交接](../handoffs/2026-12-17-tri-platform-rollout-production.md)。
