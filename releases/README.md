# 当前发布入口

**发布状态（客户端 2026-11-30，EDA 2026-12-02）**：三端应用内 stable 为 `1.4.4+30`，三份签名清单已从正式域名
独立验签。EDA 插件 `4.5.0` 为手动导入包；插件能检查并打开下载地址，但没有自动安装。

桌面手动包顶层直接是程序文件；应用内通道包以 `bundle/` 为顶层。两种包哈希独立登记，不可混用。

| 组件 | 版本 | 本机成品目录 | 源码 |
|---|---|---|---|
| Windows 客户端 | 1.4.4+30 | `clients/windows/releases/1.4.4+30/` | `clients/app/` |
| Android 客户端 | 1.4.4+30（仅 ARM） | `clients/android/releases/1.4.4+30/` | `clients/app/` |
| Linux 客户端 | 1.4.4+30（无精臣 Linux SDK） | `clients/linux/releases/1.4.4+30/` | `clients/app/` |
| 嘉立创 EDA 专业版 | 4.5.0 | `plugins/jlc-eda/releases/4.5.0/` | `plugins/jlc-eda/` |

## 1.4.4+30

| 平台 | 大小 | SHA-256 |
|---|---|---|
| Windows | 37,787,900 B | `9c24b98883bb12d80f6380b581fb16da224123d01f5c82f8eef6beb8cb7770ab` |
| Android | 108,222,608 B | `781a3d0314462426cea082a92310ee5699670de359baf386db56796270ece67e` |
| Linux | 16,525,778 B | `da1bc4d85bb05e6e7b66bb64e0cac0714aad1e9e25fb4bbf4fe6dc7729044b28` |

三端 `flutter test` 563 通过 / 5 跳过。Android versionCode 30，证书 SHA-256 `8b4c2409…ff43`。
发布登记见 [client-update-1.4.4-30.json](../maintenance/registry/client-update-1.4.4-30.json)，
备份 `/opt/odoo/backups/client-stable-before-1.4.4-30-pod6b0iu`。

## EDA 插件 4.5.0

`.eext` 136,332 B / `d94674f1…bd38`；bundle 142,573 B / `26ef1e2a…60f8`。
扩展 UUID 沿用旧版，可在扩展管理器中按同一扩展升级。登记见
[artifact-eda-4.5.0-20261203.json](../maintenance/registry/artifact-eda-4.5.0-20261203.json)。
4.4.0 / 4.4.1 / 4.4.2 的包和登记保持原样，不覆盖。

## 获取成品

发布物由 Git 排除。按 [dependencies/README](../dependencies/README.md) 与离线载荷流程恢复；
不要只取 Windows exe 或 Linux ELF，应保留完整同目录资源。

GitHub [客户端 Release](https://github.com/XiaoxingCHN/lc_elc/releases/tag/client-v1.4.0%2B26)
提供 Linux x64 手动包（历史标签）。Windows 与 Android 通过登录后的应用内 stable 分发。

历史成品仍以各自清单与校验值为准，不因版本更新而改写。
