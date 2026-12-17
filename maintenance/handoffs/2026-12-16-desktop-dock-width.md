# 维护交接：PC 顶部 Dock 全宽

## 用户目标与已确认边界

用户选择调整 PC 端顶部 Dock，解决右侧大片留空，同时保留其他端的布局。Windows / Linux 宽窗口（≥900 逻辑像素）改为四格等宽的顶部 Dock，边缘与库存速览正文对齐。宽安卓仍使用紧凑顶部 Dock，窄窗口仍用底部 Dock。宽桌面的大字号可切换至顶部下拉。

## 当前权威源码、分支和版本

主工作区 `main` @ `64c122c`。客户端活动源清单为 `maintenance/registry/source-client-desktop-dock-20261216.json`，相对上一版仅变更外壳、分区切换组件和测试。正式 stable 仍为原登记的 `1.4.10+36`。

## 已完成工作与实际证据

- Windows Flutter 对 1264×690 桌面和 390×690 安卓窗口以测试数据实渲染库存速览。检查了桌面 Dock 与卡片边距、四项分布及窄屏底部位置。
- `flutter test --no-pub` 全量通过 620 项，跳过 5 项，退出码 0。新增用例覆盖 Windows / Linux 顶部四等分与切换、安卓宽屏紧凑布局、安卓和 Windows 窄窗口底部布局及 Windows 200% 大字号导航。
- `dart format --output=none --set-exit-if-changed` 检查三个 Dart 文件，通过；`python tools/repo_check.py --verify-payloads` 93 项通过 / 0 错误，既有 Python 3.12 离线重建警告保留。
- `python tools/build_client.py --platform windows --work-root local/w` 原生候选构建退出码 0。源码副本与活动源一致，已检查主程序、更新助手、Flutter 资源、Pdfium 和打印 DLL。

## 剩余工作与阻塞

原生窗口登录后验收和实际覆盖升级仍待验证。上述 Linux 和 Android 布局证据来自 Flutter 渲染和组件测试。

## 依赖和产物

复用仓库的离线 Flutter SDK 和 Pub 缓存，发布原件与现有签名清单保留。
Windows 候选 ZIP 归入 `releases/candidates/desktop-dock-20261216/windows/LC_ELC-Windows-1.4.10+36-DesktopDock-x64.zip`，共 37,806,654 B，SHA-256 为 `8945540d976022cefbb2a813496ebba59d29c640bbd4bccb0a959cc0dfce2457`。已校验 30 个成员和冻结源码，同目录保存 `SOURCE_MANIFEST.json` 与 `ARTIFACT.json`。解压完整 ZIP 后运行 `lab_inventory_client.exe`。

## 生产状态和回滚

本地候选未进入更新通道。变更前的源码清单和正式发布包保持原样。
