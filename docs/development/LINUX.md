# Linux客户端

本机成品为 `releases/current/LC_ELC-Linux-1.5.1+38.tar.gz`（16,695,346 B，SHA-256 `fbdebf94…ee1`）。该包使用应用内通道的 `bundle/` 顶层；解压后保留整个目录及执行权限（`bundle/` 内程序与升级助手为 755）。Flutter 串行全量 650 通过 / 5 跳过 / 0 失败；正式应用内 stable 已切换到 `1.5.1+38`（备份 `/var/backups/lc-elc/client-stable-before-1.5.1-38-20261218`），WSLg 首帧未复测。GitHub 仍提供旧的 `1.4.0+26` 手动包。发布记录见 `maintenance/registry/client-update-1.5.1-38.json`。

## 开发环境与既有构建说明

Linux原生构建应在Linux/WSL执行，不是PowerShell。Flutter3.47.7/Dart3.13.5，Ubuntu开发环境需要clang、cmake、ninja-build、pkg-config、libgtk-3-dev、libsecret-1-dev、libcups2-dev及C++编译工具。可在联网开发机用apt安装这些明确包；本次归档不安装宿主apt。

先按 [dependencies/README](../../dependencies/README.md) 恢复 Linux Flutter 和 `pub-cache-linux`，然后在仓库根：

```sh
python3 tools/build_client.py --platform linux --dry-run
python3 tools/build_client.py --platform linux --test \
  --pdfium-dir /path/to/prebuilt/pdfium \
  --pkg-config-path /path/to/sysroot/usr/lib/x86_64-linux-gnu/pkgconfig
```

打印插件 CMake 默认会取上游 Pdfium；完整离线时应通过 `--pdfium-dir`（或 `LC_PDFIUM_DIR`）复用已核验的预置库，并通过 `--pkg-config-path`（或 `PKG_CONFIG_PATH`）指向 GTK/libsecret/CUPS 的 sysroot。不能认为 pub cache 已包含所有原生二进制；跨机器路径必须显式传入，历史配方仅作参考，不是固定地址。本次目录迁移已在 WSL 中使用 Flutter 3.47.7、`dependencies/pub-cache-linux` 和显式参数重建 Linux bundle（见当前状态和路径迁移记录）。

运行时需要GTK、libsecret以及真实SecretService（GNOME Keyring等）、CUPS/Pdfium。199 个 DEB 随历史离线归档保留，`1.4.0+26` 发布的是应用 bundle，不附该套 DEB。无桌面密钥服务时不允许明文密码回退。

历史 1.0.1 的构建与验证见其归档交接。当前 Linux 版本的登录记忆和实体打印均待复测。
