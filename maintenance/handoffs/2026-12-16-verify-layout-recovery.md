# 维护交接：目录迁移备份与清理复验

## 用户目标与已确认边界

补齐复核发现的离线导出遗漏、现行成品恢复副本、Linux 候选打包和本机清理。生产服务与已签名发布记录保持原样。

## 当前权威源码、分支和版本

`main` 基线 `64c122c`，变更在主工作区。客户端 `1.4.10+36`、EDA `4.6.0`。现行源码指针保持在 `maintenance/registry/active-sources.json`。

## 已完成工作与实际证据

- 离线导出恢复旧发布原件目录和 EDA 3.x 运行时。实际对 11 个历史登记包、旧版运行时 `node.exe` 和 5 个现行成品的归档副本共 17 个文件执行导出、导入及 SHA-256 对照，再从导入后的空 `releases/current/` 恢复 5 个现行包，退出码 0。
- 建立 5 份现行成品的集中恢复副本，并按 stable 登记哈希把客户端 `1.4.5+31` 至 `1.4.9+35` 的 15 个成品收入 `releases/history/<版本>/`。
- 从 WSL Ubuntu-22.04 已构建的 bundle 运行 `tools/package_client_release.py --version 1.4.10+36 --source-manifest maintenance/registry/source-client-src-layout-20261216.json --linux <bundle>`，退出码 0。Linux 候选包 16,535,783 B，SHA-256 `af9e775fe468924c22c652861e354abe131dac35165f2aa6f67325fdef8d542b`；27 个归档成员，安装标记与 Flutter 资源存在，程序及助手为 0755，包含 Pdfium。
- 按两份清单执行 14 项清理，复验目标均已移除。12 个 Flutter 插件链接仅删除链接本身。清理记录在 `local/manifests/cleanup-applied-20261216.json`。签名通道的 `stable.json` 和 `manifest.json`、历史发布原件与 EDA 3.x 运行时仍在原位。
- 清理后运行 `python -B -m unittest discover -s maintenance/checks`，17 项通过，退出码 0；`python -B tools/generate_routes.py --check`，164 条一致，退出码 0。
- 清理后运行 `python -B tools/repo_check.py --verify-payloads`，93 项通过、0 错误，退出码 0。既有 `production-py312-rebuild` 载荷警告仍存在。

## 剩余工作与阻塞

- `.claude/worktrees/read-tomc-memory-56e7a2/` 仍保留。清单将它列为分区审核项，包含尚未确认的本机材料和 300 个重解析点。
- 本轮验证了 Linux 候选包结构与权限，真实启动与升级验收仍按平台指南跟踪。完整离线工具链在全新机器上的恢复仍待验收。

## 依赖和产物

- 现行正式包位于 `releases/current/`，备用副本位于 `releases/history/<版本>/`。
- Linux 候选位于 `local/staging/client/1.4.10+36/linux/`，附 `SOURCE_MANIFEST.json` 与 `ARTIFACT.json`。

## 生产状态和回滚

本轮仅处理本地仓库，未提交、推送或部署。恢复现行包使用 `python tools/collect_current_releases.py`；离线导入恢复历史原件时保留原登记路径。
