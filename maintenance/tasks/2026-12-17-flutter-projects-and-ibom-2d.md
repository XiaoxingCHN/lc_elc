# 任务：Flutter 客户端项目页签与原生 2D iBOM 查看器（Wave 2D）

- Status: ready-for-agent
- Category: enhancement

- 目标/用户场景：把 Flutter 三端客户端（Windows / Android / Linux）第四个标签页从占位页（`ProjectPlaceholderScreen`）升级为完整的「项目中心 + 原生 2D 交互式 BOM（iBOM）查看器」，让队员在焊台旁拿手机、平板或笔记本即可：
  1. 浏览项目列表、切换子板、查看项目占用与缺料汇总；
  2. 打开原生 2D iBOM 视图（双指/滚轮缩放、顶/底面镜像切换、点焊盘 ↔ BOM 行双向高亮）；
  3. 选中任意焊盘/器件立即看到实验室实时在库数、主库位码、在库实物袋追溯码与缺料状态，并一键跳转「货架拣货」或「扫码领料」；
  4. 支持已拉取 `ibom_json` 的本地只读缓存（遵守离线公开/缓存资料与 10 天重新验证边界）；同时合入本地已验证的 PC 宽窗口全宽顶部 Dock 候选改动，并修复 `inventory_manage_screen.dart` 过时副标题文案。
  关联规格：[下版本三端统一演进规格](../../docs/requirements/NEXT_VERSION_TRI_PLATFORM.md) §3–§4。
- 当前问题及复现方法：
  1. `src/flutter/lib/features/warehouse/screens/project_placeholder_screen.dart` 仅显示「项目功能开发中 — 这一格将引入嘉立创交互式 BOM，按项目查看整板器件」；
  2. `src/flutter/lib/features/warehouse/screens/inventory_manage_screen.dart` 第 52 行副标题仍写「按拣货单 / 袋码定位（服务端接口待接入）」，实际 `/lab/api/picks/*` 早已对接完成；
  3. 桌面宽窗口全宽顶部 Dock 候选改动（`2026-12-16-desktop-dock-width.md`）尚未随正式新版本一起发版。
- 验收标准：
  1. **项目中心页签**（替换 `ProjectPlaceholderScreen`）：
     - 展示项目列表（名称、计划套数、子板数、缺料摘要、搜索与下拉刷新）；
     - 进入项目详情：子板切换条、该子板「打开 2D 交互式 BOM」按钮（`has_ibom == false` 时给出清晰提示，不渲染无效假按钮）、占用列表、缺料列表与工程资料只读清单。
  2. **原生 2D iBOM 查看器**（`CustomPainter` + `InteractiveViewer`）：
     - 直接解析渲染后端 `/lab/api/projects/board/ibom_get` 返回的 `ibom_json v1`（无需 WebView，零平台兼容性风险，Windows / Android / Linux 三端一致）；
     - 支持顶层 / 底层（自动镜像）/ 双面切换、双指或滚轮缩放平移、一键适应屏幕、按位号/值/C 码搜索；
     - **双向高亮**：点击画布焊盘命中对应器件并滚动高亮 BOM 行；点击 BOM 分组行高亮全部对应焊盘并平滑居中；
     - **库存与作业联动**：选中卡片显示实时在库数、主库位码、在库实物袋追溯码、该项目缺料数；提供「查看器件详情」「去货架拣货」「去领料」直达入口（受会话权限控制）；
     - **本地焊接进度**：本地存储勾选「已备料 / 已焊接」，不写后端库存；
     - **离线边界**：仅缓存已成功拉取的公开/已授权项目只读快照，连续 10 天无成功登录时强制重新验证，离线状态下禁用所有写入口并明确提示离线只读。
  3. **既有小账清理与视觉规范**：
     - 修复 `inventory_manage_screen.dart` 第 52 行过时副标题文案；
     - 保留并验证 Windows / Linux 宽窗口全宽顶部 Dock 与 Android 底部布局；
     - 严格遵循 `docs/design/tokens.json` 与 `PRINCIPLES.md`（区分 `palette.accent` 与 `palette.accentInk`，浅/深主题均满足对比度要求，桌面与手机端 ≥44px 点击热区）。
  4. **测试与三端构建**：
     - 新增 Dart 单元测试与 Widget 测试：覆盖 `ibom_json v1` 解析、焊盘坐标命中测试、顶/底镜像矩阵、本地焊接进度持久化、离线态降级与项目页交互；
     - 全量 `flutter test` 通过（0 失败）；
     - 分别完成 Windows（短路径 `C:/lcw`）、Android（同盘符 `F:/lcw`）、Linux（WSL 原生 ext4）三端构建；客户端版本独立递增至 `1.5.0+37` 并冻结新 `client` 源清单。
- 允许修改目录/接口：
  - `src/flutter/`（`pubspec.yaml`、`lib/features/warehouse/`、`lib/features/unified/`、`lib/widgets/`、`test/`）
  - `docs/operations/CURRENT_STATE.md`、`maintenance/registry/components.json`、`maintenance/registry/active-sources.json` 及新 `source-client-*.json`、`maintenance/tasks/`、`maintenance/handoffs/`。
  - **禁止修改**：`src/odoo/`、`src/jlc-eda/`、`deploy/`、`releases/current/`、历史 manifest。
- 业务不变量/依赖：
  - 前置依赖：Wave 2A（`/lab/api/projects/board/ibom_get` 及既有 `/lab/api/projects/*` 接口）；
  - 严格遵守离线只读边界与 10 天重新登录校验，登录凭据仅走 OS 安全存储；
  - 绝不绕过服务端业务 API 修改 `stock.quant`；
  - Windows / Android / Linux 构建严禁使用管道吞退出码（不得 `| tail`）。
- 负责人/协作者及分工：待认领（Wave 2A 契约冻结后即可与 Wave 2B / Wave 2C 并行开发）。
- 分支/起始commit/源码manifest：`main @ 64c122c`；起始 `client` 源清单 `maintenance/registry/source-client-desktop-dock-20261216.json`（正式 stable `1.4.10+36`）。
- 环境与凭据获取方式（只写位置，绝不写值）：
  - Windows / Android / Linux 三端构建工具链与离线 pub-cache 位置遵循 `docs/development/CLIENT.md`；
  - 签名私钥位于 `local/private/signing/`（Git 排除，只引用路径不读取值）；
  - 不连接生产执行写入或正式渠道推送（发版推广需单独授权）。
- 实施步骤：
  1. 在 `src/flutter/lib/features/unified/models/` 新增 `ibom.dart`（`ibom_json v1` 数据模型与坐标变换/命中算法）并编写纯 Dart 单测；
  2. 在项目服务与 Provider 层接入 `projects/list`、`projects/detail`、`projects/boards`、`projects/occupancy`、`projects/shortage`、`projects/board/ibom_get` 及本地只读缓存；
  3. 实现 `IbomCanvasPainter`（`CustomPainter`：板框、挖空、顶/底面焊盘与高亮层）与 `IbomViewerScreen`（`InteractiveViewer` + 底部/侧边可折叠 BOM 列表 + 实时库存/库位/袋详情卡 + 跳转拣货/领料）；
  4. 实现 `ProjectsScreen` 与 `ProjectDetailScreen` 替换 `ProjectPlaceholderScreen`，并修复 `inventory_manage_screen.dart` 过时副标题；
  5. 运行全量 `flutter test` 与 `flutter analyze`，在短路径/同盘符/WSL 分别执行三端构建与验证（检查真实退出码）；
  6. 运行 `python tools/repo_check.py`，按 `tools/release.py snapshot --component client --activate` 冻结候选源清单并写交接。
- 测试命令、实际结果与退出码：
  - 待执行：`flutter test`（于 `src/flutter`，非零通过、0 失败）
  - 待执行：`flutter analyze`
  - 待执行：`python tools/build_client.py --platform windows --test --work-root C:/lcw ...`（直接检查退出码，禁止管道）
  - 待执行：`python tools/build_client.py --platform android --work-root F:/lcw ...`（与 pub-cache 同盘符）
  - 待执行：WSL 原生 ext4 Linux 构建与 `python tools/repo_check.py`
  - 待执行（真机人工）：Android 真机双指缩放/扫码跳转拣货、Windows/Linux 桌面宽窄屏与 WSLg 首帧检查。
- 未验证项及风险：
  - Flutter `CustomPainter` 渲染顶/底面 `surfaces` SVG 路径时，建议首期优先用结构化板框 + 焊盘 + 器件外框 + 丝印位号绘制，避免引入重型第三方 SVG 解析库破坏离线 pub-cache 闭包；如需铜皮底图，可评估矢量路径精简或离屏位图缓存；
  - 构建 exit 0 不等于真机业务验收，Android 覆盖安装与 WSLg 首帧需人工实测并记录。
- 发布文件、hash和回滚点：待三端候选构建完成后登记版本号 `1.5.0+37`、各平台包 SHA256、签名公证与源清单；正式 stable 回滚点保持 `1.4.10+36`。

## 进展

- 2026-12-17：任务书立项完成，状态 `ready-for-agent`。
