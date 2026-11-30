# 三端客户端维护入口

唯一共享源码在 [clients/app](app/)。Windows、Android、Linux 的本机成品与正式应用内 stable 均为
`1.4.4+30`，三份签名清单已从正式域名独立验签。

| 平台 | 成品 | 说明 |
|---|---|---|
| [Windows](windows/README.md) | `releases/1.4.4+30/LC_ELC-Windows-1.4.4+30-x64.zip` | 完整 x64 ZIP，解压整个目录后运行 |
| [Android](android/README.md) | `releases/1.4.4+30/LC_ELC-Android-1.4.4+30.apk` | 仅 ARM（arm64 + arm32），versionCode 30 |
| [Linux](linux/README.md) | `releases/1.4.4+30/LC_ELC-Linux-1.4.4+30.tar.gz` | x64，含主程序、更新助手与运行资源 |

「仓位速览」支持多级库位树、搜索和管理员更改上级。构建与设备验收边界见
[客户端开发](../docs/development/CLIENT.md)，生产状态见[当前状态](../docs/operations/CURRENT_STATE.md)，
更新通道实现见[应用内更新](../docs/development/CLIENT_UPDATE_IMPLEMENTATION.md)。

## 共同约束

- 三端共用一份 Dart 源码，改一处要验证受影响平台。
- 应用内通道包以 `bundle/` 为顶层，手动包顶层直接是程序文件；两种包哈希独立登记，不可混用。
- 客户端版本（`1.4.4+30`）与 Odoo 模块版本是两套版本号，不合并。
- 已见过 seq 30 的客户端会拒绝 seq 29；客户端回滚要用更高 build 修复，不能降序。
