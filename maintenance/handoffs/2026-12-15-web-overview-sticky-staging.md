# 维护交接：2026-12-15 网页库存概览、冻结检索栏与两阶段加载候选

## 用户目标与已确认边界

用户先后要求网页端：搜索栏在滚动时冻结在顶部，只滚动器件卡片区；首屏先加载实验室有库存的器件，无库存器件通过「加载更多」按需加载；网页增加与客户端同口径的「库存概览」并放在「仓库」之前；页面自适应不同屏幕宽度并提高空间利用率。

本轮只完成本地源码、测试、文档/登记与候选源清单：**未部署、未连接生产、未提交、未推送**。不改业务权限与库存权威算法，不改客户端、EDA、旧发布包、旧 manifest、历史交接或历史验收记录。

## 当前权威源码、分支和版本

- 仓库：`main` @ `64c122c`；相对 `origin/main`（`914a849`）领先 22 个提交，尚未推送；工作区累计包含前几轮文档同步、图片修复、自适应布局和本轮库存概览改动，均未提交。
- 当前候选源码：`lab_team_web 19.0.1.3.11`、`lab_catalog 19.0.2.0.32`（manifest 与 `maintenance/registry/components.json` 已同步）。
- 生产仍运行：`lab_workflow 19.0.2.0.10`、`lab_team_web 19.0.1.3.10`、`lab_eda 19.0.1.0.6`、`lab_catalog 19.0.2.0.31`。
- 当前 active server 源清单：`maintenance/registry/source-server-stock-overview-20261215.json`（332 个文件，`tree_sha256=d0866b8b69723fce82e0cfae3fc112dbd97d32ed3e32d52c8e590115511ee486`）。旧清单继续保留不动。

## 已完成工作与实际证据

### `lab_catalog 19.0.2.0.32`

- `models/lab_catalog_item.py`：`search_unified(..., without_stock=False)`；`stock_rank = 0 if stock_only else (1 if without_stock else None)`；外层分页与 COUNT 条件同步使用 `rank = %s`；同时传入 `stock_only` 与 `without_stock` 时 `stock_only` 优先。
- `controllers/catalog_api.py`：`/lab/api/catalog/search` 转发 `without_stock`；带 `without_stock` 的零结果不返回 `fetch_suggestion`。
- 新增 `tests/test_catalog_stock_filter_contract.py`（3 项通过）。

### `lab_team_web 19.0.1.3.11`

- 新增 `/team/lab/overview`、`/lab/overview`：
  - 匿名跳登录；`can_catalog` 或 `can_lab` 任一可访问，否则 403 `no_warehouse_role`；
  - 统计口径与客户端一致：器件种类、有库存器件、仓位数、实物袋数、`stock.quant` 在库数量合计；
  - 显示前 5 个仓位和前 10 个有库存器件；
  - 目录数据与库存数据分别降级，一个失败不阻断另一块；
  - 图片复用精确 CDN 直连 → 单次代理回退 → 无图占位。
- `workflow_nav` 和欢迎页入口把「库存概览」放在「仓库」之前。
- 检索页：服务端首屏只取 `stock_only=True`；另请求全量 `total` 计算有库存总数与 `has_unstocked`；模板增加 `data-total`、`data-stock-total`、`data-stage`、`data-has-unstocked`；元信息显示总数、有库存数、已显示数；按钮区分「加载更多有库存 / 加载更多无库存 / 加载更多」。
- `team.js`：`stockCursor` 与 `unstockCursor` 分离；首屏有库存游标耗尽后，点击加载更多才切换到 `without_stock: true`；勾选「只看有库存」时绝不请求无库存；搜索、分类、供应商合并使用独立请求序号；卡片按 `item_key` 与 C 编号去重；`initStickySearchOffsets()` 根据真实顶栏/搜索栏高度写 `--lc-header-h` / `--lc-search-h`，支持 `ResizeObserver`。
- `team.css`：≥900px 搜索栏 sticky 在顶栏下方，分类侧栏继续固定在搜索栏下方；≤899px 搜索栏恢复普通流；新增库存概览自适应样式：统计卡 `auto-fit`，面板宽屏两栏、≤900px 单栏，≤560px 统计卡两列、缩略图 48px；补充打印样式。
- 新增 `tests/test_warehouse_staging_overview_contract.py`（10 项通过）。
- 清理 `team.js` 中未使用的 `countSupplierOnly`，修正 `pages.xml` 中 `page_overview` 前的错误注释。

### 文档与登记

已更新：`README.md`、`CHANGELOG.md`、`server/README.md`、`docs/operations/CURRENT_STATE.md`、`docs/operations/KNOWN_GAPS.md`、`docs/design/README.md`、`docs/design/components.md`、`docs/architecture/TEAM_WEB_AUTH_CONTRACT.md`、`docs/architecture/TEAM_WAREHOUSE_API_CONTRACT.md`、`docs/architecture/OVERVIEW.md`、`docs/development/API.md`、`docs/requirements/SCOPE.md`、`server/ubuntu22.04/odoo_addons/lab_team_web/README.md`。

已生成并激活候选 server 源清单：`maintenance/registry/source-server-stock-overview-20261215.json`（332 个文件，`tree_sha256=d0866b8b69723fce82e0cfae3fc112dbd97d32ed3e32d52c8e590115511ee486`）；`maintenance/registry/components.json` 已更新到候选版本；`maintenance/registry/routes.json` 已重新生成，共 164 条。

### 实际验证

| 检查 | 结果 |
| --- | --- |
| `lab_team_web` 全量纯 Python discover | 248 项：244 通过 / 4 个需 Odoo 用例跳过，`OK (skipped=4)`，exit 0 |
| `test_warehouse_staging_overview_contract.py` | 10/10 通过 |
| `lab_catalog` `test_catalog_stock_filter_contract.py` | 3/3 通过 |
| `node --check .../team.js` | exit 0 |
| `views/pages.xml` XML 解析 | 通过 |
| Edge 159 headless 本地预览 | 滚动后搜索栏固定；有库存 → 无库存分页与零库存首屏、只看有库存、搜索重置均符合预期；概览 320–2560px 无横向溢出 |
| `tools/repo_check.py` | PASS：65 项 / 0 error / 1 条既有 `known-payload-not-built` warning，exit 0 |
| `tools/generate_routes.py --check` | 164 条一致，exit 0 |
| `git diff --check` | exit 0，仅有仓库既有 CRLF 转换提示 |

本地预览与测量脚本位于 Git 排除的 `local/preview/`，未进入 Git。

## 剩余工作与阻塞

1. **部署授权**：本轮候选尚未获得生产部署授权；如需上线，应仅升级 `lab_catalog 19.0.2.0.32` 与 `lab_team_web 19.0.1.3.11`，先备份并按仓库标准升级脚本执行。
2. **真实账号与真实数据验收**：登录后确认概览统计与客户端一致、有库存/无库存分页、供应商合并与搜索重置、窄屏触摸与无障碍；静态预览不能替代生产逐页验收。
3. **自动化缺口**：本机无 Odoo/PostgreSQL，未跑 Odoo HttpCase；未在真实 EDA 宿主或客户端真机做复测（本轮未改这两端）。
4. 文档与登记仍是未提交工作区状态；是否提交/推送需另行授权。

## 依赖和产物

- 无新增运行依赖，无新发布包或 artifact。
- 新源清单：`maintenance/registry/source-server-stock-overview-20261215.json`；`active-sources.json` 的 server 指针已指向该清单。旧 manifest、artifact、版本冻结记录均未改写。
- 未读取或写入生产凭据、私钥、真实配置、数据库或聊天日志。

## 生产状态和回滚

- 本轮未部署、未重启、未升级、未写入生产。生产仍为 `lab_workflow 19.0.2.0.10`、`lab_team_web 19.0.1.3.10`、`lab_eda 19.0.1.0.6`、`lab_catalog 19.0.2.0.31`。
- 生产最近可用的升级前备份仍为 `/var/backups/lc-elc/20261215T120600Z-before-upgrade`（对应 `lab_team_web 19.0.1.3.10` 部署前）；本轮无新备份、无新回滚点。
- 本地候选未提交；如需放弃本轮修改，应人工核对差异后撤销对应文件，不要删除前几轮已部署修复的未提交改动。
