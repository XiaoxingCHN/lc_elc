# 当前发布入口

**发布状态（客户端 2026-12-20，EDA 2026-12-04）**：三端应用内 stable 为 `2.0.0+39`，三份签名清单已从正式域名
独立验签，端点验签与 APK 证书核对通过；真机覆盖安装未验收。EDA 插件 `4.6.0` 为手动导入包；
插件能检查并打开下载地址，但没有自动安装，也没有真实 EDA 宿主验收记录。EDA `5.0.0` 为本地候选，未分发。

取最新成品请打开本机 `releases/current/`。三个客户端文件均与 [2.0.0+39 stable 登记](../maintenance/registry/client-update-2.0.0-39.json)的哈希一致。桌面正式包采用应用内通道的 `bundle/` 顶层；解压后运行 `bundle/` 内的主程序，并保留整个资源目录。

| 组件 | 版本 | 本机成品目录 | 源码 |
|---|---|---|---|
| Windows 客户端 | 2.0.0+39 | `current/LC_ELC-Windows-2.0.0+39-x64.zip` | `src/flutter/` |
| Android 客户端 | 2.0.0+39（仅 ARM） | `current/LC_ELC-Android-2.0.0+39.apk` | `src/flutter/` |
| Linux 客户端 | 2.0.0+39（无精臣 Linux SDK） | `current/LC_ELC-Linux-2.0.0+39.tar.gz` | `src/flutter/` |
| 嘉立创 EDA 专业版 | 4.6.0 | `current/lab-inventory-odoo_v4.6.0.eext`、`current/lab-inventory-odoo_v4.6.0-bundle.zip` | `src/jlc-eda/` |

## 2.0.0+39

| 平台 | 大小 | SHA-256 |
|---|---|---|
| Windows | 37,951,060 B | `94fe7e340c31bfe9caf5c98bd00da6036faae6c76cfaffe57a227e73c392c1ca` |
| Android | 109,009,440 B | `8cc76fcb57b06e349f8846a20073a5c67311f31559c6006715f3cf220dc3850e` |
| Linux | 17,188,956 B | `8bd21712882d2d5dc9f37084e2688e6b0bcc718747c9c215dc7f83f8cf7fbaed` |

V5 统一工作空间：Flutter 全量 `661 passed / 5 skipped / 0 failed`；三端源文件核对通过；Android
`versionCode=39` / `versionName=2.0.0`，证书 SHA-256 `8b4c2409…ff43`。发布登记见
[client-update-2.0.0-39.json](../maintenance/registry/client-update-2.0.0-39.json)，源清单
`source-client-v5-final-20261220.json`，备份
`/var/backups/lc-elc/client-stable-before-2.0.0-39-20261220`。历史副本在 `history/2.0.0+39/`，
`1.5.1+38` 与更早版本保留在 `history/` 和各自登记中，不覆盖。

## 历史：1.5.1+38（2026-12-18）

| 平台 | 大小 | SHA-256 |
|---|---|---|
| Windows | 37,112,036 B | `972857072bbe74c4617cf71593741a4f23b3228321c9ca8566f86e806fc61427` |
| Android | 109,025,784 B | `58cdb069f093b0a2cb9a3471f089b51b9ddee37474e39d3f408a84ad14b1c132` |
| Linux | 16,695,346 B | `fbdebf945b1e22dd1af1d1944a5c1b02f911f7e17d13d2505ba47ae323ef4ee1` |

Flutter 串行全量 `650 passed / 5 skipped / 0 failed`；三端构建源文件各核对 246 项；Android
`versionCode=38` / `versionName=1.5.1`，证书 SHA-256 `8b4c2409…ff43`。发布登记见
[client-update-1.5.1-38.json](../maintenance/registry/client-update-1.5.1-38.json)，备份
`/var/backups/lc-elc/client-stable-before-1.5.1-38-20261218`。历史副本在 `history/1.5.1+38/`，
`1.5.0+37` 与更早版本保留在 `history/` 和各自登记中，不覆盖。

## 历史：1.4.10+36

| 平台 | 大小 | SHA-256 |
|---|---|---|
| Windows | 19,092,098 B | `27b85ec27fa61d7edff05c780140594a0270e1f668f00f22ecf25dd9ee203d8f` |
| Android | 108,255,072 B | `d1da6e5ee858bd0a0f93446e16c1416ccc13f48bb6e197e5899370fe52563b49` |
| Linux | 16,672,494 B | `b78f6fab7b06064fafb311a546b4ff366dd2d8ce93b91e33e774a8df908c6473` |

三端 `flutter test` 614 通过 / 5 跳过 / 0 失败。Android versionCode 36 / versionName 1.4.10，
证书 SHA-256 `8b4c2409…ff43`（自 1.4.0+26 起未变）。
发布登记见 [client-update-1.4.10-36.json](../maintenance/registry/client-update-1.4.10-36.json)，
备份 `/opt/odoo/backups/client-stable-before-1.4.10-36-20261213`。
`1.4.5+31` 至 `1.4.9+35` 的登记保留在 `maintenance/registry/client-update-1.4.*.json`，未覆盖旧包。

## EDA 插件 4.6.0（正式分发）

`.eext` 141,615 B / `1fa4627f…3f1a`；bundle 149,211 B / `dbb53c4f…8639`。
扩展 UUID 沿用旧版，可在扩展管理器中按同一扩展升级。登记见
[artifact-eda-4.6.0-20261204.json](../maintenance/registry/artifact-eda-4.6.0-20261204.json)。
4.4.x 与 4.5.0–4.5.6 的包和登记保持原样，不覆盖。

## EDA 5.0.0（本地候选，未分发）

本地候选 `src/jlc-eda/build/lab-inventory-odoo_v5.0.0.eext`（173,061 B，SHA-256
`fceefa80…3c41`），三页签结构与只读写边界已通过 294 单元 + 27 包测试、`npm run verify`。**未在真实 EDA 宿主验收，未分发，无自动分发渠道**；登记见
[artifact-eda-5.0.0-20261220.json](../maintenance/registry/artifact-eda-5.0.0-20261220.json)。

## 获取成品

Flutter `2.0.0+39` 三端成品集中在 `releases/current/`，同哈希副本在 `releases/history/2.0.0+39/`；正式应用内通道成品以 `releases/current/` 为准。`1.5.1+38` 及更早候选和历史包保留在原目录。

Windows 全宽 Dock 试用包位于 `releases/candidates/desktop-dock-20261216/windows/`。
解压完整 ZIP 后运行 `lab_inventory_client.exe`。同目录附源码清单和 SHA-256 登记，状态为本地候选。

发布物由 Git 排除。主工作区运行 `python tools/collect_current_releases.py` 校验成品；`current/` 缺失时可从 `history/<版本>/` 按登记哈希恢复。
运行 `python tools/collect_current_releases.py --archive-current` 可为这批已登记的现行成品建立校验过的备用副本。
客户端 `1.4.5+31` 至 `1.4.9+35` 的 15 个 stable 包也已按登记哈希备取到 `history/<版本>/`。
缺少本机原件时，按 [dependencies/README](../dependencies/README.md) 与离线载荷流程恢复；
不要只取 Windows exe 或 Linux ELF，应保留完整同目录资源。

GitHub [客户端 Release `client-v2.0.0+39`](https://github.com/XiaoxingCHN/lc_elc/releases/tag/client-v2.0.0%2B39)
提供 Windows x64、Android ARM 与 Linux x64 三端正式包及 `SHA256SUMS.txt`（与应用内 stable 同哈希；历史标签
[`client-v1.4.0+26`](https://github.com/XiaoxingCHN/lc_elc/releases/tag/client-v1.4.0%2B26) 保留）。

历史成品仍以各自清单与校验值为准，不因版本更新而改写。
从 Claude 快照找回的 16 个包集中在 `releases/history/<版本>/`，其中 14 个匹配既有成品登记；
`1.3.3+15` Windows 包和 `4.4.0` EDA bundle 仅作为未验收的历史备份。见[收拢审查](../docs/architecture/REPOSITORY_PATH_PLAN.md)。

## 迁移后的旧目录

`clients/*/releases/`、`plugins/jlc-eda/releases/` 与 `server/releases/` 仍可能在本机存在，仅用于保持
`maintenance/registry/releases.json` 中不可改写的历史 artifact 关联和旧包恢复原路径；它们不是新成品的
取用入口，也不参与现行构建。统一取用/归档入口是根下的 `releases/current/` 与 `releases/history/`。
旧 3.x EDA 运行时保留在 `plugins/jlc-eda/bridge/runtime/`，4.x 插件不再依赖它。
