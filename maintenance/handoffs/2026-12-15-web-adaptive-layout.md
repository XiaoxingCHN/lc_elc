# 维护交接：2026-12-15 网页自适应布局候选

## 用户目标与已确认边界

用户指出网页端布局对屏幕适配较差、利用率低，要求评估并做成自适应。本轮只处理网页外壳和器件检索卡片网格：不重做导航结构、不合并业务功能、不新增客户端「库存概览」报表页；不改已发布客户端、旧 manifest、旧发布包、历史交接。

本次仅完成本地源码、测试、设计/运维文档与静态预览；**未部署、未提交、未推送、未连接生产**。生产仍运行 `lab_team_web 19.0.1.3.9`。

## 当前权威源码、分支和版本

- 仓库：`main` @ `64c122c`；相对 `origin/main`（`914a849`）领先 22 个提交，尚未推送；工作区累计包含前几轮文档同步、图片修复和本轮自适应改动，均未提交。
- 当前源码候选：`lab_team_web 19.0.1.3.10`（`__manifest__.py`、`controllers/common.py`、`maintenance/registry/components.json` 已同步）。
- 生产已记录版本：`lab_workflow 19.0.2.0.10`、`lab_team_web 19.0.1.3.9`、`lab_eda 19.0.1.0.6`、`lab_catalog 19.0.2.0.31`。
- 当前 active server 源清单：`maintenance/registry/source-server-web-adaptive-20261215.json`（330 文件，`tree_sha256=1916a1df3a9f5c58edd0c6acc80373e317c9ab1501efcaf53346e426e6f3f7ac`）。旧清单 `source-server-image-cdn-deployed-20261215.json` 保留不动。

## 已完成工作与实际证据

### 源码与设计

- `server/ubuntu22.04/odoo_addons/lab_team_web/static/src/css/team.css`：
  - `--lc-wrap: 1180px → 2800px`，新增 `--lc-gutter: 24px`；≤560px 时 `--lc-gutter: 16px`。
  - 页眉、主区、桌面 `.lc-shell`、窄屏 `.lc-shell` 共用
    `width: min(var(--lc-wrap), calc(100% - var(--lc-gutter) * 2))`。
  - 桌面导航 `grid-template-columns` 改为 `clamp(200px, 13vw, 236px)`、分类侧栏改为
    `clamp(220px, 18vw, 264px)`，两处网格间距改为 `clamp()`。
  - `.lc-grid` 改为 `repeat(auto-fill, minmax(220px, 1fr))`，由可用宽度决定列数。
  - ≤1023px 的 `.lc-content .lc-main` 设为 `width: 100%; margin-inline: 0`，避免双重扣边距；
    删除 ≤375px 的 `width: calc(100% - 24px)` 覆盖。
- `docs/design/tokens.json`：`layout.wrap=2800px`，新增 `layout.gutter=24px`（≤560px 为 16px）。
- 新增 `server/ubuntu22.04/odoo_addons/lab_team_web/tests/test_adaptive_layout_contract.py`（6 项）。
- 同步 `README.md`、`CHANGELOG.md`、`server/README.md`、`lab_team_web/README.md`、
  `docs/operations/CURRENT_STATE.md`、`docs/operations/KNOWN_GAPS.md`、`docs/design/{README,components,PRINCIPLES}.md`。

### 实际验证

| 检查 | 结果 |
| --- | --- |
| `lab_team_web` 全量纯 Python discover | 238 项：234 通过 / 4 个需 Odoo 用例跳过，exit 0 |
| 新增自适应布局契约 | 6/6 通过（含 token 对账、共用边距、clamp、auto-fill、窄屏单列、避免双重收缩） |
| Edge 159 headless CDP 静态预览 | 320/375px 1 列，768/1023px 3 列，1024px 2 列，1366px 3 列，1920px 5 列，2560px 8 列；全部 `scrollWidth == innerWidth`，左右边距相等（24px；≤560px 16px），exit 0 |
| `tools/repo_check.py` | PASS：65 项 / 0 error / 1 条既有 `known-payload-not-built` warning，exit 0 |
| `tools/generate_routes.py --check` | 162 条一致，exit 0 |
| `git diff --check` | exit 0，仅有既有 CRLF 转换提示 |

预览页面与测量脚本在 `local/preview/`（Git 排除），加载真实 `team.css` 与代表性三栏/24 张卡片结构；
截图保存于同目录的 `cdp-320.png`、`cdp-375.png`、`cdp-1024.png` 等本地文件，未进 Git。

## 剩余工作与阻塞

1. **人工确认布局取舍**：1024px 因桌面固定导航和分类侧栏同时出现而显示 2 列，1023px 及以下
   导航收为抽屉时显示 3 列；若希望 1024–1199px 保持 3 列，需调整桌面导航断点与对应 JS/契约，
   本轮未擅自改。
2. **部署前验收**：获得用户明确授权后，按仓库发布流程升级 `lab_team_web 19.0.1.3.10`，并用真实账号
   检查器件列表、详情页、入库/领用/标签/用户/项目页的布局，重点看长表格、宽表单和 320/375/768/
   1024/1366/1920/2560px。
3. **自动化缺口**：本机无 Odoo 19/PostgreSQL，未跑 Odoo HttpCase；静态预览不是登录后的完整页面，
   不能当作生产逐页验收。
4. 文档与任务仍为未提交工作区状态；是否提交/推送需另行授权。

## 依赖和产物

- 无新增运行依赖，无新发布包或 artifact。
- 新源清单：`maintenance/registry/source-server-web-adaptive-20261215.json`；`active-sources.json` 的
  server 指针已指向该清单。旧 manifest、artifact、版本冻结记录均未改写。
- 未读取或写入生产凭据、私钥、真实配置、数据库或聊天日志。

## 生产状态和回滚

- 本轮未部署、未重启、未升级、未写入生产。生产图片修复仍为 `lab_team_web 19.0.1.3.9`、
  `lab_catalog 19.0.2.0.31`、网关 `p3-public-20261215-v1`。
- 若后续部署后需要回滚，应以部署前备份为准（届时由部署任务记录）；当前无生产回滚点。
- 本地候选未提交；如需放弃本轮修改，应人工核对差异后撤销对应文件，不要删除前几轮已部署图片修复
  的未提交改动。
