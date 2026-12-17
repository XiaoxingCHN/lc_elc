# 构建、发布与追溯

当前本机成品见[发布索引](../../releases/README.md)。三端 `1.4.10+36` 的实际包及源分开登记。桌面手动安装与应用内通道包可使用不同的外层结构，应用内通道归档必须含 `bundle/`。签名清单的 `source_commit` 应对应构建源码。

现行成品集中取用自 `releases/current/`；`python tools/collect_current_releases.py` 优先校验统一成品目录，缺失时从 `releases/history/`、`local/staging/` 或仍保留的旧登记原件按哈希寻回。可运行 `python tools/collect_current_releases.py --archive-current` 建立已登记成品的恢复副本。旧登记的路径、哈希及构建关联按发布时状态保存；旧组件目录下的历史产物不能作为新构建来源。

## 现成包与新构建

历史归档基线是客户端 `1.0.1`、EDA `3.0.3` 和服务端 `2026-10-18` 修复包。它们的历史 SHA-256 见 `maintenance/registry/releases.json`。

新构建从权威源开始，默认写到 `local/build/client-<平台>-<时间>/`，不修改正式发布目录。三端 `1.4.10+36` 已由 `tools/build_client.py` 从 `src/flutter/` 实际构建。候选打包使用显式参数的 `tools/package_client_release.py`，输出到 `local/staging/client/<版本>/<平台>/`，包含成品、`SOURCE_MANIFEST.json` 和 `ARTIFACT.json`；审批与验收后才可进入根 `releases/current/`，旧版本进入 `releases/history/<版本>/`。服务器通道的桌面归档单独按 `bundle/` 布局打包并签名。实机升级仍按[当前状态](../operations/CURRENT_STATE.md)记录。

```sh
python tools/build_client.py --platform android --dry-run
python tools/build_client.py --platform android --test
python tools/release.py snapshot --component client --output maintenance/registry/source-client-<版本>.json
python tools/package_client_release.py \
  --version <版本> \
  --source-manifest maintenance/registry/source-client-<版本>.json \
  --android <构建输出>/app-release.apk \
  --windows <Release目录> \
  --linux <bundle目录>
```

先更新版本号，确保平台 runner 和 lock 受控；构建前冻结，构建后确认源未改变。打包工具也可以先于构建冻结清单使用，但正式发布前必须确认成品对应该清单的 `tree_sha256`。它不写生产、不签名发布清单，也不替代实机验收；`tools/release.py artifact` 只登记哈希，不替代验收。

## 发布必备

- 源commit与完整source manifest；依赖锁/Flutter/Dart、JDK/NDK或Odoo/Python ABI。
- 构建命令、环境与exitcode；测试实际数量、跳过/限制；Windows/Linux完整bundle而非孤立exe/ELF。
- Android最终APK的公开证书指纹，确认与现有发布签名相同。私钥不进Git。
- 文件大小、SHA256、安装/升级步骤、服务端兼容范围及回滚点。
- 更新CHANGELOG、CURRENT_STATE和registry；新版本用新目录，禁止覆盖老包。

## 服务器归档包

只将当前源码重新打包不能叫‘全新环境已验收’。本次旧Ubuntu离线整包属于20261015历史，今天最新代码由修复包及权威源承载。若制作新完整部署包，保持deploy/ubuntu22.04与dependencies/server/out相对结构，并附cp310/cp312差异和实际验收状态。

生产升级按SERVER.md：备份 → 审核模块和目标 → 维护窗口 → 运维升级脚本 → 健康与业务验证 → 写变更记录。恢复会覆盖后续业务，必须先保存当前数据并明确数据库/filestore配套。不要把一次性40模块卸载脚本变成通用安装步骤。

## 当前源码与历史冻结的区别

maintenance/registry/active-sources.json指向当前代码的完整manifest；老manifest和已发布包保持不可变。正常功能修改后，不要改写旧baseline来凑检查：在测试并确认要冻结时创建新的源快照，例如 `python tools/release.py snapshot --component client --output maintenance/registry/source-client-task-<日期>.json --activate`。--activate只切换当前源码指针，不替旧安装包改变来源，也不代表已发布/已验收。未切换之前checker会指出代码相对当前快照的差异，这是需要补齐交接的明确状态。
