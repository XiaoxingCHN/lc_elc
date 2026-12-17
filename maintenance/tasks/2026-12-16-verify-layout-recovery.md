# 任务：补齐目录迁移的备份与验证

- Status: ready-for-human
- Category: enhancement

- 目标：保存旧发布物的原路径恢复能力，补齐现行成品备用副本和 Linux 候选打包，按清单清理本机可重建或已对账的副本。
- 复现：离线导出遗漏旧成品和 EDA 3.x 运行时。移开 `releases/current/` 后，原收拢工具找不到匹配登记的客户端包。
- 验收：旧路径离线备份可往返，三个现行客户端与两个 EDA 成品可从集中归档恢复，Linux 包结构与执行权限通过检查。清理前后核验保留路径。
- 范围：发布与恢复工具、维护测试及文档、`releases/history`、本机候选与已核对的清理路径。生产和历史发布登记保持原样。
- 基线：`main` @ `64c122c`，保留已有工作区改动。Linux 候选关联 `source-client-src-layout-20261216.json`。
- 环境：Windows PowerShell、Python 及 WSL Ubuntu-22.04，复用本轮已构建的 Linux bundle。
- 交接：[补齐与复验记录](../handoffs/2026-12-16-verify-layout-recovery.md)。
