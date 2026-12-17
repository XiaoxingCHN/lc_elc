# 任务：客户端 1.5.0+37 三端候选与视觉复审

- Status: ready-for-human
- Category: enhancement

- 目标：构建 Windows x64、Android ARM、Linux x64，集中归档至根发布目录并复审新版界面。
- 验收：候选包与冻结源码关联，记录 SHA-256 与环境，核对桌面包结构和 Android 证书身份；检查桌面、手机代表性页面及实际限制。
- 范围：本地隔离构建、`releases/candidates/`、测试和交接；保持现行发布记录。
- 基线：`main` @ `64c122c` 的本地改动，源清单 `maintenance/registry/source-client-1.5.0-37-20261217.json`。
- 环境：Windows、Ubuntu WSL、离线 Flutter/Android 工具链，Android 使用既有受控签名身份。
- 结果：三端原生构建与归档通过，Android 证书匹配；Flutter 串行全量 644 通过、5 跳过，仓库检查 65 项通过。视觉问题和未完成的真机验收见交接。
- 交接：[三端候选与视觉复审](../handoffs/2026-12-17-client-candidates-visual-review.md)。
