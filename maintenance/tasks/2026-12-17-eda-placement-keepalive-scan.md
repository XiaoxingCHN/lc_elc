# 任务：EDA 插件一键放件、窗口保活与多页原理图扫描升级（Wave 1）

- Status: ready-for-agent
- Category: enhancement

- 目标/用户场景：解决工程师在嘉立创 EDA 专业版画图时三个最高频的断点：
  1. 在插件中查到实验室有库存的器件后，无需复制 C 编号再切回系统库搜索，点击「放到原理图」即可直接武装鼠标放置，并自动折叠面板、归还画布焦点与透传 Esc；
  2. 切换回画布再重新打开插件时，保留当前搜索词、分类筛选、选中项与滚动位置，不再每次重建丢失状态；
  3. 补齐全部编辑器上下文菜单与自动主题跟随，升级原理图扫描支持多页逐页读取/还原、`={Value}` 模板属性展开和脏设计一次性体检，同时拆分 158 KB 单文件 `app.js` 便于后续 Wave 2B 接入 iBOM。
  关联规格：[下版本三端统一演进规格](../../docs/requirements/NEXT_VERSION_TRI_PLATFORM.md)。
- 当前问题及复现方法：
  1. `src/jlc-eda/src/main/eda.js` 未接入 `lib_Device.getByLcscIds` / `searchByProperties` / `sch_PrimitiveComponent.placeComponentWithMouse`，插件仅能只读查库；
  2. `src/jlc-eda/src/main/panel.js` 每次调用 `openPanel` 都先 `closeIFrame` 再 `openIFrame`，放件或切页后筛选条件全丢；
  3. `src/jlc-eda/extension.json` 仅在 `sch` 和 `pcb` 挂菜单，停在 `home` / `blank` / `pcbView` 等视图找不到插件入口；
  4. `src/jlc-eda/src/main/eda.js` 缺少多页逐页切换还原与 `blockSymbol` / `unannotated` / `duplicate` / `unitMismatch` 分项校验；
  5. `src/jlc-eda/src/iframe/app.js` 已达 158 KB 单文件，且 `docs/design/PRINCIPLES.md` 登记了插件间距 token 缺失与死 CSS 偏离。
- 验收标准：
  1. **库存一键放件**：器件库列表行与详情抽屉在 `sch` 上下文提供「放到原理图」按钮；优先用立创 C 码调用 `eda.lib_Device.getByLcscIds`，无 C 码按 MPN 调用 `eda.lib_Device.searchByProperties`，通过 `eda.lib_Device.get` 缓存候选对象；多候选时展示符号/封装候选选择器，确认后折叠弹窗（兜底 `hideIFrame`）、将焦点归还编辑器画布并调用 `placeComponentWithMouse`；折叠状态下按 `Escape` 可透传给编辑器取消放置；非原理图页面给出明确提示且不抛未捕获异常。
  2. **窗口保活**：`panel.js` 与 iframe 通过 `eda.sys_MessageBus` 实现 `ping/pong`（400ms 超时）；收到 `pong` 时直接展开/显示既有面板并保持筛选、分页与滚动状态；无响应才关闭残留并重建；指定切页签菜单（如「原理图库存」）可通过消息或配置切换到目标页签而不破坏会话。
  3. **全上下文菜单与主题跟随**：`extension.json` 在 `home`、`blank`、`sch`、`symbol`、`pcb`、`footprint`、`pcbView`、`panel`、`panelLibrary`、`panelView` 均注册「库存联动」入口；沿用原有 extension UUID `1329a87d576b4b8cbb8592b1c1012b8b`；启动时读取 `eda.sys_Window.getCurrentTheme()` 同步浅/深色主题。
  4. **多页原理图严谨扫描**：支持多页原理图按 `info.page` 逐页 `openDocument` + 确认当前页 + 短暂 settle 后读取 `sch_PrimitiveComponent.getAll(undefined, false)`，并在 `finally` 中仅当用户未主动切走时还原原页面；解析 `={Value}` / `={Manufacturer Part}` 模板属性；一次性收集并返回 `blockSymbol`、`unannotated`、`duplicate`、`unitMismatch` 四类脏设计清单（含具体位号），前端清晰列示修复项。
  5. **源码模块化与设计规范**：`src/iframe/app.js` 按页签/职责拆分为独立 ESM 模块并由 `scripts/build.mjs`（esbuild）打包；遵循 `docs/design/tokens.json` 与 `PRINCIPLES.md`（零原生 `<select>`、无未定义 CSS 变量、荧光绿不配白字、补齐 `--space-*` token 并清理登记的死 CSS）。
  6. **质量与登记**：新增单元测试覆盖放件解析/缓存、ping/pong 保活、多页扫描与四类脏设计校验、模板名解析；`npm run test:all`、`npm run verify`、独立空目录 `npm ci --offline` 与 `python tools/repo_check.py` 全部通过；版本号独立递增（如 `4.6.0` → `4.7.0`），同步四处版本号并冻结新 `eda` 源清单。
- 允许修改目录/接口：
  - `src/jlc-eda/`（`package.json`、`extension.json`、`scripts/`、`src/main/`、`src/shared/`、`src/iframe/`、`src/tests/`、`README.md`、`CHANGELOG.md`）
  - `docs/design/PRINCIPLES.md`（仅移除本任务已消除的插件已知偏离项）、`docs/operations/CURRENT_STATE.md`、`maintenance/registry/components.json`、`maintenance/registry/active-sources.json` 及新建 `maintenance/registry/source-eda-*.json`、`maintenance/tasks/2026-12-17-eda-placement-keepalive-scan.md`、`maintenance/handoffs/`。
  - **禁止修改**：`src/odoo/`、`src/flutter/`、`deploy/`、`releases/current/`、历史 `source-*.json`。
- 业务不变量/依赖：
  - 严格保留原有 extension UUID（`1329a87d576b4b8cbb8592b1c1012b8b`），保证可原位升级；
  - 严禁使用 `Function("return this")()` 等沙箱逃逸技巧；
  - 严禁在插件宿主沙箱内使用 `new URL()`（宿主将 `URL` 置为 `undefined`）；
  - 保持零外部运行依赖、仅用 `esbuild`/`jszip` 离线构建，不引入 React/大型框架；
  - 无需修改后端数据库或公网网关，可独立交付。
- 负责人/协作者及分工：待认领（单人即可完成；如与 Wave 2A 并行，写域完全不重叠）。
- 分支/起始commit/源码manifest：`main @ 64c122c`（基于 2026-12-16 仓库布局整理工作区）；起始 `eda` 源清单 `maintenance/registry/source-eda-layout-final-20261216.json`（`4.6.0`）。
- 环境与凭据获取方式（只写位置，绝不写值）：本机 Node.js（v24+）与 `src/jlc-eda/node_modules`（离线缓存位于仓库既定依赖目录）；真机宿主验收需本机嘉立创 EDA 专业版 4.x 客户端及管理员发放的 EDA 密钥（保存在扩展本机配置，不读取、不写入仓库）。
- 实施步骤：
  1. **模块化拆分**：把 `src/jlc-eda/src/iframe/app.js` 拆分为 `state.js`、`components.js`、`tab-inventory.js`、`tab-bom.js`、`tab-materials.js`、`tab-settings.js`、`tab-diag.js`、`index.js`，更新 `scripts/build.mjs` 打包脚本并先确保既有 276 单元 + 22 包测试全绿；
  2. **样式规范对齐**：在 `src/iframe/app.css` 补齐 `--space-*` 与圆角 token、合并重复覆盖规则、删除 `.notice.danger` 等死 CSS，校验 `tokens.json` 一致性；
  3. **窗口保活与菜单扩展**：在 `panel.js`、`index.js`、`bridge-client.js` 实现 `sys_MessageBus` `ping/pong` 保活、折叠/展开与 `Escape` 穿透；更新 `extension.json` 补齐 10 上下文菜单与 `getCurrentTheme()` 联动；
  4. **库存一键放件**：在 `src/main/eda.js` 与 `src/main/index.js` 新增 `eda.resolveDevice` 与 `eda.placeDevice` 桥接动作（含候选缓存与符号/封装提取）；在器件库列表与详情抽屉接入「放到原理图」按钮与多候选弹窗；
  5. **多页原理图严谨扫描**：重构 `src/main/eda.js` 原理图读取流程，实现逐页切换与还原、`={Attr}` 模板名展开以及四类脏设计分项收集，在 `tab-bom.js` 展示可定位修复清单；
  6. **测试、构建与登记**：补充完整单测与包测试，更新版本号（4 处）与 `CHANGELOG.md`，运行 `npm run test:all`、`npm run verify`、`python tools/repo_check.py`，按 `tools/release.py snapshot --component eda --activate` 冻结新源清单并写交接。
- 测试命令、实际结果与退出码：
  - 待执行：`npm --prefix src/jlc-eda run test:all`
  - 待执行：`npm --prefix src/jlc-eda run verify`
  - 待执行：`python tools/repo_check.py`
  - 待执行：`python -m unittest discover -s maintenance/checks -v`
  - 待执行（真机人工）：在真实嘉立创 EDA 专业版 4.x 导入 `.eext`，验证一键放件、折窗/Esc、保活重开、10 菜单入口与多页原理图扫描。
- 未验证项及风险：
  - 宿主对话框折叠按钮选择器（如 `[data-test="fold-up"]`）可能随 EDA 小版本变动，必须保留 `eda.sys_IFrame.hideIFrame` 安全兜底，不可因 DOM 变更导致放件崩溃；
  - 多页原理图 `openDocument` 后的 settle 时延（建议 300ms + 当前页校验）在超大工程上需真机实测；
  - `npm run test:all` 退出码 0 不等于真实 EDA 宿主验收通过，未做宿主实测项须明确标注 `blocked/pending`。
- 发布文件、hash和回滚点：待完成构建后登记 `releases/` 或候选目录中的 `.eext`、`bundle.zip`、SHA256 与新源清单；回滚点为现行 `4.6.0` 包与 `source-eda-layout-final-20261216.json`。

## 进展

- 2026-12-17：任务书立项完成，状态 `ready-for-agent`。
