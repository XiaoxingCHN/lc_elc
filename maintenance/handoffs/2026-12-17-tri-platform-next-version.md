# 维护交接：2026-12-17 下版本三端统一演进（Wave 1–Wave 4 本地候选实现）

## 用户目标与已确认边界

围绕「买料批量预演 → 画图一键放件 → 焊板全端 2D iBOM 联动实验室库存」主线，以项目经理模式指挥多职位 Hydrogen 子代理（写域互斥、无覆盖）完成了下版本三端（网页端 `lab_team_web`、Flutter 三端客户端、嘉立创 EDA 4.x 插件）与 Odoo 后端/公网网关模板的全部本地开发与单元测试。

用户本轮已明确确认的关键业务口径：
- **全局默认低库存阈值 = `0`**（未单独设置不产生低库存误报；管理员可在网页 `/lab/settings`、详情页及 Flutter 管理员弹窗修改全局默认值与单件覆盖阈值 `-1 / 0 / >0`）；
- **BOM 自备件标记 = 启用**（`lab.project.bom.line.is_self_supplied`，默认 `False` 向后兼容，归入独立「需另购/自备」桶，不计入实验室仓库缺料、不压低项目配套率）；
- **生产服务器清理**：用户在本机确认并自行执行停用、取消自启与移除 `lc-bore-public.service` / `lc-bore-netlify.service` 两个空转废弃 unit，备份于 `/var/backups/lc-elc/deprecated-bore-units-20261217/`，随后只读探活验证现役服务正常；**未对生产 Odoo 模块、数据库或公网 nginx 网关做任何升级或 reload**。

总规格见 [NEXT_VERSION_TRI_PLATFORM.md](../../docs/requirements/NEXT_VERSION_TRI_PLATFORM.md)，8 份任务书位于 `maintenance/tasks/2026-12-17-*.md`。

## 当前权威源码、分支和版本

- 分支与起始提交：`main @ 64c122c`（本轮未提交、未推送）
- 客户端候选（`src/flutter`）：`1.5.0+37`（正式生产 stable 仍为 `1.4.10+36`）
- EDA 插件候选（`src/jlc-eda`）：`4.9.0`（保留 UUID `1329a87d576b4b8cbb8592b1c1012b8b`）
- Odoo 模块候选（`src/odoo/addons`，生产版本尚未升级）：
  - `lab_inventory`: `19.0.1.1.3`（生产 `19.0.1.1.2`）
  - `lab_catalog`: `19.0.2.0.33`（生产 `19.0.2.0.32`）
  - `lab_workflow`: `19.0.2.0.11`（生产 `19.0.2.0.10`）
  - `lab_team_web`: `19.0.1.4.0`（生产 `19.0.1.3.11`）
  - `lab_eda`: `19.0.1.0.7`（生产 `19.0.1.0.6`）
  - `lab_theme`: `19.0.1.0.2` / `lab_site`: `19.0.1.0.0`（未变）
- 现行冻结源清单（已写入 `maintenance/registry/active-sources.json`，历史 manifest 保持不动）：
  - `client`: `maintenance/registry/source-client-1.5.0-37-20261217.json`（246 文件，`tree_sha256=6e85922e237fe50d43522dc8155f202757255a44233a0c72e52fae928a77a739`）
  - `server`: `maintenance/registry/source-server-tri-platform-20261217.json`（360 文件，`tree_sha256=67e2630b8419c33c1414e5609ce1246607efda764d4dfdb9979e5928ec547f1e`）
  - `eda`: `maintenance/registry/source-eda-4.9.0-20261217.json`（96 文件，`tree_sha256=29d6a7dde12ab2b6405f972f2bfc11f83a76978483d7e7a70736109ac0810ff8`）

## 已完成工作与实际证据

### 本轮交付模块
1. **Wave 1 + 2B + 4 — EDA 插件（`src/jlc-eda` `4.9.0`）**
   - `src/iframe/` 按页签模块化拆分、消除 `PRINCIPLES.md` 间距与死 CSS 偏离、0 原生 `<select>`、0 `new URL()`；
   - 库存一键放件到原理图（`lib_Device.getByLcscIds`/`searchByProperties` + `placeComponentWithMouse` + 折窗 + 画布聚焦 + `Escape` 透传）、`sys_MessageBus` `ping/pong` 窗口保活、10 上下文 `headerMenus`、主题跟随、多页原理图逐页扫描与 4 类脏设计体检；
   - 纯静态 iBOM 解析与多边形离散器（`src/shared/ibom_parser.js`、`polygon.js`）+ `getInteractiveBomFile()` 优先 / `pcb_Primitive*` 兜底（含 mm/mil、10-mil 钻孔校正）+「从 PCB 同步板图」；
   - 详情抽屉只读「战队笔记（避坑/平替/资料）」、BOM 独立「替代料」列与 4 桶汇总芯片。
2. **Wave 2A + 3A + 3B + 4 — Odoo 后端与公网网关模板**
   - `lab_workflow/tools/ibom_schema.py`（`ibom_json v1` 校验、2 MB / 5000 器件 / 50000 焊盘限额、SVG 白名单清洗）+ `lab.project.board` 读写与实时库存/库位/袋/缺料联查（`/lab/api/projects/board/ibom_{save,get}`、`/lab/api/eda/projects/board/ibom_{save,get}`）；
   - `lab_workflow/tools/lcsc_order_parser.py`（纯标准库 CSV/GB18030/XLSX 解析与防 Zip-Bomb）+ 两段式预演/幂等批量建待入库袋（`/lab/api/inventory/pending/import_{preview,commit}`，绝不直写 `stock.quant`）；
   - `lab_inventory/tools/stock_health.py` + `lab_low_stock_threshold`（全局默认 `0`）+ `/lab/api/inventory/{threshold_set,health_summary}`；
   - `lab_catalog` `lab.part.note`（避坑/平替/资料）+ `/lab/api/catalog/notes/{list,create,archive}` + `lab_eda` 只读 `/lab/api/eda/catalog/notes/list`（同时修复 `lab_eda/__manifest__.py` docutils 警告）；
   - `lab.project.bom.line` 新增 `is_self_supplied` 与 `alternate_codes_json`，实现 4 桶无重复归因与 `/lab/api/projects/bom_line/update`；
   - `deploy/ubuntu22.04/bore/nginx/bore-public-allowlist.conf.template` 逐条精确登记全部新增端点（含 3 条只读 CSV 导出 GET/HEAD、`ibom_save` 4m、`import_*` 8m）。
3. **Wave 2C + 3A + 3B + 4 — 网页端（`src/odoo/addons/lab_team_web` `19.0.1.4.0`）**
   - 项目中心 2D `<canvas>` iBOM 查看器（`ibom_viewer.js`：顶/底镜像、缩放平移、焊盘↔BOM 双向高亮、实时 Odoo 库位/袋/缺料浮层、`localStorage` 备料/焊接进度）+ 浏览器纯静态拖入嘉立创 iBOM HTML 预览上传（`ibom_parser.js`）；
   - 采购入库页立创订单预演表与 `LC.submit` 幂等锁建袋；
   - 概览页库存健康分布条/低库存预警/项目配套进度、`/lab/settings` 全局默认阈值卡、详情页单件阈值与器件笔记；
   - 3 条只读 CSV 导出（`tools/csv_export.py` UTF-8 BOM + 公式注入转义 + 10,000 行上限）；
   - 仓库封装筛选、2–4 件参数横排对比、自绘下拉组件（`LC.dropdown`/`enhanceSelects`）、`/lab/locations` 可选柜格视图。
4. **Wave 2D + 3B + 4 — Flutter 三端客户端（`src/flutter` `1.5.0+37`）**
   - 替换 `ProjectPlaceholderScreen`，落地 `ProjectsScreen` → `ProjectDetailScreen` → 原生 `CustomPainter` + `InteractiveViewer` 2D iBOM 查看器（零新增 `pub.dev` 依赖、离线 10 天校验只读缓存、本地焊接进度、跳转拣货/领料）；
   - 概览页接入库存健康条、低库存预警、项目配套进度与管理员全局阈值弹窗；
   - 器件详情接入战队笔记（查/筛/增/归档）与管理员单件阈值弹窗；修复 `inventory_manage_screen.dart` 过时副标题。

### 本轮测试与校验记录（均为本轮新跑结果）
- `npm --prefix src/jlc-eda run test:all`：**305 单元 + 26 包测试全部通过**（0 失败，exit `0`）
- `npm --prefix src/jlc-eda run verify`：**PACKAGE VERIFY OK**（exit `0`）
  - `src/jlc-eda/build/lab-inventory-odoo_v4.9.0.eext`（178,198 B，SHA-256 `de7f11406a2ccb2110a5cccf40121090884228dd7d3f91d3ff35951d7268c603`）
  - `src/jlc-eda/build/lab-inventory-odoo_v4.9.0-bundle.zip`（187,630 B，SHA-256 `148acc56e9f1587d3e81039005db71a96933560d7748f3572c6f9fab7c2e26e3`）
- `python -m unittest discover -s src/odoo/addons/lab_team_web/tests -v`：**279 项（275 通过 / 4 跳过 Odoo HTTP）**，exit `0`
- Node 网页单测：`test_workflow_core.mjs`（19/19）+ `test_ibom_parser.mjs`（6/6）+ `test_combobox.mjs`（23/23）+ `test_project_materials_core.mjs`（5/5）= **53/53 通过**，全部 JS `node --check` exit `0`
- 纯 Python 后端单测：`lab_inventory`（13 + 16）、`lab_workflow`（96 项纯 Python 逻辑与契约，含 `test_ibom_*` 13、`test_lcsc_order_import` 15、`test_threshold_and_readiness` 5、`test_bom_self_supplied_and_alternates` 11）、`lab_catalog`（137 项纯 Python，含 `test_part_notes` 7）、`lab_eda`（44 项纯 Python，含 `test_eda_ibom_contract` 3、`test_eda_notes_contract` 1）全部通过
- 网关契约：`test_p3_gateway_contract.py` **38 项（25 通过 / 13 跳过无本机 nginx）**，`test_config_contract.py` **23/23 通过**，exit `0`
- Flutter 全量测试（`PUB_CACHE=dependencies/pub-cache-windows`）：`flutter test --no-pub` **644 通过 / 5 跳过 / 0 失败**（exit `0`）；定向 `flutter analyze --no-pub` 对新增/主要修改文件 **0 issues**
- 全仓门禁：
  - `python tools/generate_routes.py --check`：**180 条一致**（exit `0`）
  - `python tools/repo_check.py`：**PASS（65 项通过 / 0 error / 1 既有 warning `known-payload-not-built`）**（exit `0`）

## 剩余工作与阻塞

以下事项因环境或授权边界未在本轮执行，严禁算作通过：
1. **Odoo 19 ORM / HttpCase 集成测试（`blocked`）**：本机无 Odoo 19 / PostgreSQL 运行时，需在隔离库或部署前 scratch 库对 5 个变更模块执行 `-u lab_inventory,lab_catalog,lab_workflow,lab_team_web,lab_eda --test-enable` 验证建表与权限隔离。
2. **嘉立创 EDA 4.x 真机宿主验收（`blocked`）**：需在真实 EDA 4.x 导入 `lab-inventory-odoo_v4.9.0.eext`，实测一键放件/折窗/Esc、`ping/pong` 保活、10 菜单、多页原理图扫描与真实 PCB 的 `getInteractiveBomFile()` / 原语兜底同步。
3. **Flutter 三端原生构建与签名发布（`pending`）**：需按 `docs/development/CLIENT.md` 分别执行 Windows（`C:/lcw`）、Android（`F:/lcw`）、Linux（WSL ext4）构建与签名，并在真机验证 2D iBOM 缩放、离线只读与 PC 宽顶栏 Dock。
4. **真实数据浏览器逐页验收（`pending`）**：真实立创导出的 `.xlsx`/`.csv` 订单导入预演、Excel 打开 UTF-8 BOM CSV、真实 iBOM HTML 网页拖入解析与 320–2560px 窄屏触控验收。
5. **生产升级与网关发布（需单独授权）**：5 个 Odoo 模块升级、公网网关新 release 渲染与 `nginx reload`、客户端 `1.5.0+37` stable 推广、以及 Git 提交/推送。

## 依赖和产物

- 离线构建依赖遵循 `maintenance/registry/components.json` 与 `dependencies/` 登记；本轮**零新增** Python 第三方包、npm 运行时依赖与 Flutter `pub.dev` 依赖。
- 私有签名私钥与真实配置仍在 `local/private/signing/`（Git 排除），本轮未读取。
- 新建候选成品：`src/jlc-eda/build/lab-inventory-odoo_v4.9.0.eext`（未覆盖 `releases/current/`）。

## 生产状态和回滚

- **生产代码未改动**：Odoo 模块与公网网关仍为 2026-12-16 既有运行态（`lab_team_web 19.0.1.3.11`、`lab_catalog 19.0.2.0.32`、`lab_workflow 19.0.2.0.10`、`lab_eda 19.0.1.0.6`、`p3-public-20261216-overview-v2`）。
- **已授权运维清理**：`lc-nas` 上空转 54,000+ 次的 `lc-bore-public.service` 与 `lc-bore-netlify.service` 已由用户停用、禁用并移除，备份位于 `/var/backups/lc-elc/deprecated-bore-units-20261217/`；`cloudflared`、`nginx`、`odoo` 均保持 `active`，回环 `/web/login` 与公网 `/team` 均返回 200。
