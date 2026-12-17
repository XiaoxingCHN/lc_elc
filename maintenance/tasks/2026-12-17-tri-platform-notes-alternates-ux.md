# 任务：器件团队笔记、BOM 替代料/自备件与网页体验收口（Wave 4）

- Status: ready-for-agent
- Category: enhancement

- 目标/用户场景：把团队在器件选型、踩坑交接、BOM 备料和找料阶段的四项高频体验补齐为三端一致闭环：
  1. **器件团队笔记（避坑 / 平替 / 资料）**：让上一届队员踩过的引脚定义坑、虚标批次、实测平替直接挂在器件档案下，网页端、Flutter 客户端和 EDA 插件三端可见；
  2. **BOM 替代料独立列 + 自备件标记**：把已有的 `catalog/equivalents` 与 `catalog/value_match` 真正融入项目 BOM 管理，替代料支持独立列展示与向上归因，自备件/非立创结构件不再误拉低项目配套率；
  3. **网页仓库参数横排对比 + 封装筛选 + 自绘下拉组件**：补齐选型对比效率，同时消除 `docs/design/PRINCIPLES.md` 中登记的「网页端仍有原生 `<select>`」偏离；
  4. **库位可选柜格可视化视图**：在既有 Odoo `stock.location` 库位树上叠加只读/布局型元件柜格子视图（搜料高亮亮格），不改 Odoo 库位 ID 权威。
  关联规格：[下版本三端统一演进规格](../../docs/requirements/NEXT_VERSION_TRI_PLATFORM.md) §4。
- 当前问题及复现方法：
  1. 器件详情页仅展示客观参数与库存，无团队内部避坑/平替备注沉淀位置；
  2. 项目 BOM 缺料公式对结构件、定制外设等非仓库自备件会一直计为缺料；替代料仅停留在单次弹窗查看，未作为独立列归因到 BOM 行；
  3. `docs/design/PRINCIPLES.md` §3 明确登记：`team.css` 与网页模板中仍使用原生 `<select>`，尚未建立与插件等价的自绘下拉组件；
  4. `/lab` 仓库列表无封装筛选、无多颗器件横排参数对比；`/lab/locations` 仅树形列表，找物理抽屉格不够直观。
- 已确认口径（2026-12-17 用户确认）：
  - **BOM 自备件标记 = 启用**：在 `lab.project.bom.line` 新增 `is_self_supplied`（默认 `False`，100% 兼容历史 BOM），勾选后归入独立「需另购/自备」桶，不计入实验室仓库缺料、不压低项目配套率。
- 验收标准：
  1. **器件团队笔记三端闭环**：
     - `lab_catalog` 新增 `lab.part.note` 模型（关联 `catalog_code` / 本地物料、`kind` 仅允许 `pitfall` 避坑 / `substitute` 平替 / `doc` 资料、纯文本/有限安全格式正文、作者 `create_uid`、时间、归档位 `active`）；
     - 新增 `/lab/api/catalog/notes/{list,create,archive}`（`auth='user'`）与 `/lab/api/eda/catalog/notes/list`（`@eda_auth` 只读），并在 `bore-public-allowlist.conf.template` 逐条登记；
     - 网页器件详情页（`/lab/items/<key>`）与 Flutter 器件详情页支持查看/按标签筛选/新增/归档；EDA 插件器件详情抽屉只读展示避坑与平替提示。
  2. **BOM 替代料独立列与自备件标记**：
     - `lab.project.bom.line` 支持绑定替代料列表与（待确认）`is_self_supplied` 标记；缺料与占用统计实现替代料向上归因（不重复扣减）；
     - 网页项目 BOM 表与 EDA 插件 BOM 对比表均以独立列展示已选替代料与来源（等效件 / 阻容值匹配），清晰区分「充足 / 替代满足 / 缺料 / 需另购」。
  3. **网页仓库筛选对比与自绘下拉**：
     - `/lab` 增加封装筛选、多选 2–4 颗器件的「参数横排对比」抽屉（高亮差异行）；
     - 在 `lab_team_web` `workflow_core.js` / `team.js` 实现遵循 `tokens.json` 与 `PRINCIPLES.md`（90% 不透明弹层、键盘导航、Esc/外部点击关闭）的自绘下拉组件，替换既有页面原生 `<select>` 并新增契约断言。
  4. **库位可选柜格视图**：
     - 在 `lab.location` / 布局元数据中支持为父级库位配置网格模板（行×列及格位映射，如 6×8、4×12），不改变 Odoo `stock.location.id` 与 `parent_id` 层级；
     - `/lab/locations` 提供「树视图 / 柜格视图」切换，搜索器件或库码时在网格中高亮目标格位并点击展开该格实物袋。
  5. **全仓门禁**：所有新增模块单测、网关契约测试、Flutter 测试、EDA 插件测试、`python tools/generate_routes.py --check`、`python tools/repo_check.py` 全部通过。
- 允许修改目录/接口：
  - `src/odoo/addons/lab_catalog/`（`lab_part_note` 模型、API、测试、`__manifest__.py`）
  - `src/odoo/addons/lab_workflow/`（BOM 行替代料/自备件扩展、库位网格布局元数据、测试、`__manifest__.py`）
  - `src/odoo/addons/lab_eda/`（只读笔记端点、BOM 替代料返回、测试、`__manifest__.py`）
  - `src/odoo/addons/lab_team_web/`（详情页笔记、仓库对比/封装筛选、自绘下拉、库位柜格视图、测试、`__manifest__.py`）
  - `src/flutter/`（详情页笔记展示与录入、测试）
  - `src/jlc-eda/`（详情抽屉笔记只读展示、BOM 替代料独立列、测试）
  - `deploy/ubuntu22.04/bore/nginx/bore-public-allowlist.conf.template`、`deploy/ubuntu22.04/bore/tests/`
  - `docs/design/PRINCIPLES.md`（消除网页原生 `<select>` 偏离项）、`maintenance/registry/`、`maintenance/tasks/`、`maintenance/handoffs/`。
  - **禁止修改**：`stock.quant`/`stock.move` 权威账目规则、历史 manifest 与历史成品。
- 业务不变量/依赖：
  - 建议在 Wave 1–3 核心主线稳定后再按子项拆分执行，避免单次 PR 过大；
  - 器件笔记纯文本渲染必须严格防 XSS（禁止渲染任意原始 HTML）；
  - 柜格视图仅为展示映射元数据，移动库位或改名仍必须保留 Odoo 库位 ID 与既有库存关联；
  - 所有新增 API 均须同步更新公网网关精确白名单。
- 负责人/协作者及分工：待确认自备件口径并完成前序 Wave 后按子项认领（可进一步拆分为 4A 笔记 / 4B 替代料 / 4C 网页体验与柜格）。
- 分支/起始commit/源码manifest：`main @ 64c122c`（实际开工时以 Wave 3 完成后提交为准）。
- 环境与凭据获取方式（只写位置，绝不写值）：本机 Python 3.12、Node.js、Flutter、Edge headless；不连接生产。
- 实施步骤：
  1. 确认自备件口径后，按三个低耦合子阶段顺序推进；
  2. 子阶段 4A：落地 `lab.part.note` 后端 + 网关 + 网页/Flutter/插件三端展示与录入；
  3. 子阶段 4B：落地 BOM 替代料独立列 + 向上归因 +（如确认）自备件分桶及测试；
  4. 子阶段 4C：落地网页自绘下拉组件、封装筛选、参数横排对比与 `/lab/locations` 可选柜格视图；
  5. 运行全仓门禁、更新文档与 `PRINCIPLES.md`、分别冻结 `server` / `client` / `eda` 候选源清单并写交接。
- 测试命令、实际结果与退出码：
  - 待执行：`python -m unittest discover -s src/odoo/addons/lab_catalog/tests -v`
  - 待执行：`python -m unittest discover -s src/odoo/addons/lab_workflow/tests -v`
  - 待执行：`python -m unittest discover -s src/odoo/addons/lab_eda/tests -v`
  - 待执行：`python -m unittest discover -s src/odoo/addons/lab_team_web/tests -v`
  - 待执行：`python -m unittest discover -s deploy/ubuntu22.04/bore/tests -v`
  - 待执行：`npm --prefix src/jlc-eda run test:all`
  - 待执行：`flutter test`（于 `src/flutter`）
  - 待执行：`python tools/generate_routes.py --check` 与 `python tools/repo_check.py`
- 未验证项及风险：
  - 本任务跨度较大，正式实施前建议在子阶段 4A/4B/4C 各自独立测试并验收，避免三端耦合回滚困难；
  - 网页端全面替换原生 `<select>` 涉及全部作业页表单，需在 Edge headless 逐页验证键盘操作、表单提交与移动端触控。
- 发布文件、hash和回滚点：待完成后分别登记各端新版本与源清单；生产部署需单独授权。

## 进展

- 2026-12-17：任务书立项完成，状态 `needs-info`（待确认 BOM 行是否新增 `is_self_supplied` 自备件分桶口径）。
- 2026-12-17：用户拍板启用 BOM 自备件标记（`is_self_supplied`），状态切换为 `ready-for-agent` 并启动后端实施。
