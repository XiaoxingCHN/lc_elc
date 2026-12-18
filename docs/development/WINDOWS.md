# Windows客户端

本机成品为 `releases/current/LC_ELC-Windows-1.5.1+38-x64.zip`（37,112,036 B，SHA-256 `97285707…61427`）。该包使用应用内通道的 `bundle/` 顶层；解压整个 ZIP，在完整 `bundle/` 目录内运行 `lab_inventory_client.exe`。Flutter 串行全量 650 通过 / 5 跳过 / 0 失败；正式应用内 stable 已切换到 `1.5.1+38`（备份 `/var/backups/lc-elc/client-stable-before-1.5.1-38-20261218`）。原生升级/首帧复测未做。发布记录见 `maintenance/registry/client-update-1.5.1-38.json`。

## 开发环境与既有构建说明

共享源码在 [src/flutter](../../src/flutter/)。工具为 Flutter 3.47.7 / Dart 3.13.5、Windows C++ 桌面编译工具；MSVC 不在本仓库离线包，原机 D:/VS2026 是未注册的便携布局，不可当通用 VS 安装。按官方[安装说明](https://learn.microsoft.com/en-us/cpp/build/vscpp-step-0-installation?view=msvc-170)安装“使用 C++ 的桌面开发”、Windows SDK、对应 v143 工具集；本机原工具集 14.44.35207。

从根目录运行 `python tools/build_client.py --platform windows --dry-run` 检查计划；恢复工具链后加 `--test` 进行构建。Windows 打印插件使用 `--pdfium-archive dependencies/windows/pdfium-win-x64-5200.tgz` 指定离线 Pdfium，避免构建时下载。便携 VS 可能仍需私有环境适配，历史真实 wrapper 在 `local/archive/recipes/windows-native`，不要改全局注册表来凑构建。

插件符号链接错误时，使用dependencies/ensure_plugin_junctions.ps1并显式传-Project（当前新构建worktree）和-PubCache，不能无视pubget失败。PDF打印需要同包插件DLL/Pdfium/CRT，不能按‘附件’删除。

当前版本的构建环境与验证记录见[当前状态](../operations/CURRENT_STATE.md)与发布登记表。精臣实物打印和完整升级待复测。完整构建说明见[客户端开发](CLIENT.md)。
