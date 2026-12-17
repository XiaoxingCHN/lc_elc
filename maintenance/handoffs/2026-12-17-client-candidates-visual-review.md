# 维护交接：1.5.0+37 三端候选与视觉复审

## 用户目标与已确认边界

离线编译并集中归档 Flutter Windows、Android、Linux 新版候选，复审库存概览、项目和 2D iBOM。在本机候选目录交付，以隔离样例而非生产账号渲染界面。

## 当前权威源码、分支和版本

主工作区 `main` 基线 `64c122c`。三端都逐文件核对了 `maintenance/registry/source-client-1.5.0-37-20261217.json` 的 246 个文件。源码树 SHA-256 为 `6e85922e237fe50d43522dc8155f202757255a44233a0c72e52fae928a77a739`。

## 已完成工作与实际证据

- `python tools/build_client.py --platform windows|android|linux` 分平台隔离运行，三端离线解析依赖和原生构建均退出 0。Windows 11 / Ubuntu 22.04 WSL，Flutter 3.47.7 / Dart 3.13.5。Linux 在 WSL 核验动态链接，包含 Pdfium；安装宿主仍需 GTK、CUPS 和 libsecret。
- `tools/package_client_release.py` 三端打包退出 0。归档后一并复核 CRC / GZIP、桌面安装标记与资源、Linux ELF 执行权限、Android APK 架构和签名。Android `versionCode=37` / `versionName=1.5.0`，ARM64 与 ARM32，证书 SHA-256 `8b4c2409604fcd6fdd65dc5344afca7bffb81f07df2c77c210bcef1a78a9ff43` 与 stable 相同。桌面包为本地候选。
- `flutter test --no-pub` 首次全量为 643 通过、5 跳过、1 失败，退出非零。iBOM 磁盘缓存测试在预期离线读取时返回 `NETWORK_ERROR`。测试固定等待 80 毫秒，异步缓存写入存在时序风险。定向重跑 1 项通过，串行全量 `flutter test --no-pub --concurrency=1` 为 644 通过、5 跳过、0 失败，两次复跑均退出 0。
- 最终仓库检查 65 项通过、0 错误，`git diff --check` 退出 0。复核 3 个归档包与 `SHA256SUMS` 一致，`releases/current/` 五个成品仍匹配发布登记。
- Flutter 离线渲染 4 个视口，4 项交互用例退出 0。分别按 Windows 深色 1366×860、Linux 浅色 1280×800、Android 390×844 与 Android 320×640 渲染。检查了 Dock、库存概览及阈值弹窗、项目列表/详情、iBOM 选中联动与底面镜像、器件笔记筛选。脚本、日志与截图在 `local/staging/client-1.5.0-37-visual*`。

## 剩余工作与阻塞

- **库存健康彩条未显示。** 四种视口的三个色段均实测为 0 像素高，旁边的分类数量正常显示。实现见 `src/flutter/lib/features/warehouse/screens/stock_overview_screen.dart` 的 `_HealthDistributionBar`，有数据分支的颜色块应共享条形高度。
- 桌面器件笔记的四个筛选项各占整行，挤占笔记正文空间。建议宽窗口改成横排紧凑筛选，窄屏再逐项换行。
- 320×640 的 iBOM 详情及操作首屏空间偏小，需要滚动或收起板图；复审确认滚动后能触达「去领料」。搜索提示也会截断，建议压缩该尺寸的顶部占高。
- 真机安装、登录和设备上的覆盖升级、生产数据与真实板图验收待做。本次视觉复审覆盖 Flutter，网页与 EDA 宿主沿用上一轮验收状态。

## 依赖和产物

统一目录为 `releases/candidates/1.5.0+37/`。随包保存 `SOURCE_MANIFEST.json`、各平台 `ARTIFACT.json` 与 `SHA256SUMS`。

| 平台 | 文件 | 大小 | SHA-256 |
| --- | --- | ---: | --- |
| Windows x64 | `windows/LC_ELC-Windows-1.5.0+37-x64.zip` | 37,956,720 B | `03c2629f7b2d4ddf7f135168f5faa4bbcc7ef1c75b74996ae3a6e5b45f4447e7` |
| Android ARM | `android/LC_ELC-Android-1.5.0+37.apk` | 109,009,400 B | `a39a29397204cf22d9d177c4546e882d90c3cfac86c8233d8f90d6482ac9d040` |
| Linux x64 | `linux/LC_ELC-Linux-1.5.0+37.tar.gz` | 16,686,021 B | `8d301dc47ab0bc8628ab75e7d4d7c7bcfa4f0d9400b97e69a5fa04715a0e0650` |

## 生产状态和回滚

`releases/current/` 和应用内 stable 继续使用 `1.4.10+36`。本次候选没有进入应用内更新通道。工作区交付尚未提交。
