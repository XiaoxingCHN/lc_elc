# 任务：网页库存概览、冻结检索栏与两阶段加载

- Status: ready-for-human
- Category: enhancement

- 目标/用户场景：网页端需要补齐与 Flutter 客户端同口径的「库存概览」并放在导航最前；器件检索页在滚动时搜索栏应冻结在顶栏下方，只滚动器件卡片区；首屏先加载实验室有库存的器件，无库存器件通过「加载更多」按需加载；同时延续此前的自适应布局，让概览和检索页在常见屏幕宽度下都可读、不溢出。
- 当前问题及复现方法：生产 `lab_team_web 19.0.1.3.10` 只有导航和检索页，没有总览入口；检索页滚动时搜索栏随内容离开视口；`/lab/api/catalog/search` 只有 `stock_only`，无法区分「有库存已加载完」与「还有无库存器件可加载」。本地预览可在 `local/preview/` 复现。
- 验收标准：
  1. 新增 `/team/lab/overview` 与根别名 `/lab/overview`，匿名跳登录；`can_catalog` 或 `can_lab` 任一可访问，否则 403 `no_warehouse_role`；导航和欢迎页把「库存概览」放在「仓库」之前。
  2. 概览统计与客户端同口径：器件种类、有库存器件、仓位数、实物袋数、`stock.quant` 在库数量合计；显示前 5 个仓位与前 10 个有库存器件；目录与库存数据独立降级；图片沿用精确 CDN 直连 → 单次代理回退 → 无图占位。
  3. 检索接口 `search_unified` 新增 `without_stock`，分页与 COUNT 条件一致，`stock_only` 与 `without_stock` 同时传入时 `stock_only` 优先；带 `without_stock` 的零结果不返回 `fetch_suggestion`。
  4. 桌面（≥900px）检索栏固定在顶栏下方，分类侧栏从检索栏下方继续粘性固定；≤899px 搜索栏回到普通流。
  5. 首屏只取 `stock_only=True`；有库存游标耗尽后点击「加载更多」才切换无库存；勾选「只看有库存」后绝不请求无库存；搜索、分类、供应商合并使用独立请求序号，卡片按 `item_key` 与 C 编号去重。
  6. 概览统计卡 `auto-fit`，面板宽屏两栏、≤900px 单栏、≤560px 统计卡两列且缩略图 48px；打印样式可用；320–2560px 无横向溢出。
  7. 新增契约测试；纯 Python 测试、`node --check`、XML 解析、Edge 本地预览、`repo_check`、路由检查与 `git diff --check` 通过；同步文档和登记，新建候选 server 源清单，不改旧 manifest。
- 允许修改目录/接口：`server/ubuntu22.04/odoo_addons/lab_team_web/`（控制器、模板、JS、CSS、测试、README、manifest）、`server/ubuntu22.04/odoo_addons/lab_catalog/`（模型、控制器、测试、manifest）、`docs/`、根目录 `README.md`、`CHANGELOG.md`、`server/README.md`、`maintenance/tasks/`、`maintenance/handoffs/`、`maintenance/HANDOFF_CURRENT.md`、`maintenance/registry/components.json`、`maintenance/registry/routes.json` 及新的 server 源清单。不改业务权限、库存权威算法、客户端、EDA、旧发布包或历史交接。
- 业务不变量/依赖：库存数量以 Odoo `stock.quant`/`stock.move` 为权威；概览统计口径与客户端保持一致；认证、CSRF、SSRF 校验、图片代理白名单与精确 CDN 规则不变；生产版本仍为 `lab_team_web 19.0.1.3.10`、`lab_catalog 19.0.2.0.31`。
- 负责人/协作者及分工：Codex 单人完成；未使用并行子代理。
- 分支/起始commit/源码manifest：`main` @ `64c122c`；按用户要求不新建分支、不提交、不推送。起始 active server 源清单为 `maintenance/registry/source-server-web-adaptive-deployed-20261215.json`。
- 环境与凭据获取方式（只写位置，绝不写值）：本机仓库；Python 3.12.9（`D:\msys64\ucrt64\bin\python.exe`）、Node v24.13.0、Edge 159 headless。本轮未连接生产；后续部署沿用已配置的 `lc-nas` SSH 主机和既有密钥，不读取或记录口令、私钥或真实配置。本地预览文件位于 Git 排除的 `local/preview/`。
- 实施步骤：
  1. 在 `lab_catalog` 扩展统一检索接口，支持 `without_stock` 并补充契约测试；
  2. 在 `lab_team_web` 新增库存概览路由、模板、导航入口与降级逻辑；
  3. 改造检索页为服务端首屏有库存 + 客户端游标分页，补齐无库存按需加载和请求竞态保护；
  4. 调整 `team.css` 实现冻结检索栏与概览自适应，更新 `team.js` 与版本号；
  5. 增加契约测试，运行纯 Python 测试、JS 语法、XML 解析和 Edge 本地预览；
  6. 同步文档/登记，生成并激活候选 server 源清单，运行仓库检查并写交接。
- 测试命令、实际结果与退出码：
  - `D:\msys64\ucrt64\bin\python.exe -m unittest discover -s server/ubuntu22.04/odoo_addons/lab_team_web/tests -v`：248 项，244 通过 / 4 个需 Odoo 用例跳过，`OK (skipped=4)`，退出码 0；新增 `test_warehouse_staging_overview_contract.py` 10 项通过。
  - `lab_catalog` 新过滤契约 `tests/test_catalog_stock_filter_contract.py`：3 项通过，退出码 0。
  - `node --check server/ubuntu22.04/odoo_addons/lab_team_web/static/src/js/team.js`：退出码 0。
  - `views/pages.xml` XML 解析：通过。
  - Edge 159 headless 本地预览：1366×420 滚动 240px 后顶栏底部 `69px`、搜索栏顶部 `69px`、分类侧栏从 `158px` 固定；有库存页 → 有库存下一页 → 无库存页 → 无库存耗尽，零库存首屏按钮显示「加载更多无库存」，勾选「只看有库存」后不请求无库存，搜索重置清空旧分页状态；概览在 320/375/560/768/900/1024/1366/1920/2560px 均 `overflow=0`，320–560px 面板单栏、768–900px 单栏、1024px 起两栏。
  - `D:\msys64\ucrt64\bin\python.exe tools/repo_check.py`：PASS，65 项通过 / 0 error，1 条既有 warning `known-payload-not-built`，退出码 0。
  - `D:\msys64\ucrt64\bin\python.exe tools/generate_routes.py --check`：164 条一致，退出码 0。
  - `git diff --check`：退出码 0，仅有仓库既有 CRLF 转换提示，无空白错误。
- 未验证项及风险：尚未部署生产；未跑 Odoo HttpCase；未用真实账号和真实数据验收概览统计、分页/供应商合并、窄屏触摸与无障碍；静态预览不能替代登录后的完整页面验收。
- 发布文件、hash和回滚点：无新发布包。候选 server 源清单 `maintenance/registry/source-server-stock-overview-20261215.json`（332 个文件，`tree_sha256=d0866b8b69723fce82e0cfae3fc112dbd97d32ed3e32d52c8e590115511ee486`）已写入 `active-sources.json`。本轮未部署生产，无新回滚点；生产最近备份仍为 `/var/backups/lc-elc/20261215T120600Z-before-upgrade`。代码未提交、未推送。

## 进展

- 2026-12-15：本地实现、契约测试、文档与登记、候选源清单和静态/交互预览完成；待人工确认后再决定是否授权生产部署。
