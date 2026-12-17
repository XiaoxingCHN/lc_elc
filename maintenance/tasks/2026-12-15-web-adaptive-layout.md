# 任务：网页外壳与器件检索自适应布局

- Status: ready-for-human
- Category: enhancement

- 目标/用户场景：网页端在宽屏上两侧留白很大，三栏外壳把器件卡片区压窄，2560px 屏幕仍只能排两列；需要让外壳、侧栏和卡片网格随视口宽度自适应，同时保留手机端单列紧凑列表。
- 当前问题及复现方法：`team.css` 原为 `--lc-wrap: 1180px`，桌面外壳固定 `236px` 导航、`264px` 分类栏与 `48px` 边距；在 2560px 视口下外层只用 1180px，结果区约 624px，只能排两列。旧样式还在 ≤375px 单独写 `width: calc(100% - 24px)`，与统一的安全边距冲突。
- 验收标准：
  1. `tokens.json` 与 `team.css` 统一 `layout.wrap=2800px`、`layout.gutter=24px`（≤560px 为 16px）；页眉、主区、桌面/窄屏外壳共用 `min(var(--lc-wrap), calc(100% - var(--lc-gutter) * 2))`。
  2. 桌面主导航使用 `clamp(200px, 13vw, 236px)`，分类侧栏使用 `clamp(220px, 18vw, 264px)`，间距使用 `clamp()`；`.lc-grid` 使用 `repeat(auto-fill, minmax(220px, 1fr))`，列数随可用宽度增加。
  3. ≤560px 保持单列横向信息卡；≤1023px 外壳与 main 不重复收缩；移除 ≤375px 固定宽度覆盖。
  4. 新增契约测试；Edge 静态预览在 320–2560px 无横向溢出且左右安全边距一致；`repo_check`、路由检查和 `git diff --check` 通过；更新版本文档并新建 server 源清单，不改旧 manifest。
- 允许修改目录/接口：`server/ubuntu22.04/odoo_addons/lab_team_web/` 的 CSS、测试、README、manifest 与页面版本常量；`docs/design/`、`docs/operations/`、根目录 `README.md`、`CHANGELOG.md`、`maintenance/tasks/`、`maintenance/handoffs/`、`maintenance/HANDOFF_CURRENT.md` 及新的 server 源清单。不改业务 API/权限/库存逻辑，不改客户端、EDA、旧发布包或历史交接。用户随后明确授权生产部署，已仅升级 `lab_team_web`；未提交、未推送。
- 业务不变量/依赖：库存权威、权限、认证、CSRF、图片直连/代理回退与 SSRF 校验均不变；当前源码与生产均为 `19.0.1.3.10`。
- 负责人/协作者及分工：Codex 单人完成；未使用并行子代理。
- 分支/起始commit/源码manifest：`main` @ `64c122c`；按用户要求不新建分支、不提交。起始 active server 源清单为 `maintenance/registry/source-server-image-cdn-deployed-20261215.json`。
- 环境与凭据获取方式（只写位置，绝不写值）：本机仓库；Python 3.12.9（`D:\msys64\ucrt64\bin\python.exe`）、Node v24.13.0、Edge 159 headless。本地开发不连接生产；后续部署通过已配置的 `lc-nas` SSH 主机使用既有密钥，不读取或记录口令/私钥。静态预览位于 Git 排除的 `local/preview/web-adaptive.html`。
- 实施步骤：
  1. 调整 `team.css` 的宽度公式、侧栏 `clamp()`、卡片网格和窄屏特例；
  2. 同步 `docs/design/tokens.json` 与设计/运维/组件说明；
  3. 增加 `test_adaptive_layout_contract.py` 并跑纯 Python 测试；
  4. 用 Edge CDP 在 320/375/768/1023/1024/1366/1920/2560px 测量列数、边距与溢出；
  5. 生成并激活新的 server 源清单，运行仓库检查并写交接。
  6. 用户明确授权后，用标准升级脚本部署 `lab_team_web 19.0.1.3.10`，核对版本、文件、服务与公网响应。
- 测试命令、实际结果与退出码：
  - `D:\msys64\ucrt64\bin\python.exe -m unittest discover -s server/ubuntu22.04/odoo_addons/lab_team_web/tests -v`：238 项，234 通过 / 4 个需 Odoo 用例跳过，`OK (skipped=4)`，退出码 0；其中新增自适应契约 6 项通过。
  - `node local/preview/measure.mjs`（Edge 159 headless CDP，`local/` 不进 Git）：320/375px 1 列，768/1023px 3 列，1024px 2 列，1366px 3 列，1920px 5 列，2560px 8 列；所有尺寸 `scrollWidth` 等于视口宽度，左右边距相等（≤560px 为 16px，其余为 24px），退出码 0。
  - `D:\msys64\ucrt64\bin\python.exe tools/repo_check.py`：PASS，65 项通过 / 0 error，1 条既有 warning `known-payload-not-built`，退出码 0。
  - `D:\msys64\ucrt64\bin\python.exe tools/generate_routes.py --check`：162 条一致，退出码 0。
  - `git diff --check`：退出码 0，仅有仓库既有 CRLF 转换提示，无空白错误。
  - 生产部署：`upgrade_modules.sh --code-dir ... --modules lab_team_web` 退出码 0，0 条 ERROR/CRITICAL/Traceback；`ir_module_module` 为 installed `19.0.1.3.10`，70 个模块文件与部署源包一致；`odoo.service`、`nginx.service`、`cloudflared.service` 均 active；回环 `/web/login`、`/team` 与公网 `/team` 均 200，公网 CSS 已含 `2800px`、`24px` 与 `auto-fill`。
- 未验证项及风险：未跑 Odoo HttpCase；未用真实账号在生产页面逐页检查详情、作业、表格和长文本；静态预览不是登录后的完整页面。1024px 因桌面固定导航与分类侧栏同时出现而显示 2 列，1023px 及以下导航收为抽屉时显示 3 列，需在真实页面确认是否接受该断点行为。
- 发布文件、hash和回滚点：无新发布包；部署前实现快照 `maintenance/registry/source-server-web-adaptive-20261215.json` 保留不动，部署后 active server 源清单为 `maintenance/registry/source-server-web-adaptive-deployed-20261215.json`（330 个文件，`tree_sha256=4d62ce6741ac0e1907965b5a810b9a940904602a2d6af07bbd04518cb14afdf0`）。生产升级前备份为 `/var/backups/lc-elc/20261215T120600Z-before-upgrade`。代码未提交、未推送。

## 进展

- 2026-12-15：本地 CSS/token/版本、契约测试、设计文档、静态预览验证与新 server 源清单完成；待人工验收后决定是否授权生产部署。
- 2026-12-15：用户明确授权后，仅升级生产 `lab_team_web` 到 `19.0.1.3.10`；升级、日志、服务、模块版本、70 个文件与公网响应核验通过。真实账号逐页验收与 Odoo HttpCase 仍待补。
