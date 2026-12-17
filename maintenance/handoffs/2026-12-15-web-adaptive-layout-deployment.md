# 维护交接：2026-12-15 网页自适应布局部署

## 用户目标与已确认边界

用户指出网页端布局对屏幕适配较差、空间利用率低，要求做成自适应。实现只调整网页外壳与器件检索卡片网格，不重做导航结构、不合并业务功能、不新增客户端「库存概览」报表页；不改客户端、EDA 插件、`lab_catalog`、`lab_workflow`、`lab_eda`、网关、旧 manifest、旧发布包或历史交接。

用户随后明确授权「部署吧」，本轮按授权只将 `lab_team_web` 升级到 `19.0.1.3.10` 并完成生产只读核验。未提交、未推送 Git。

## 当前权威源码、分支和版本

- 仓库：`main` @ `64c122c`；相对 `origin/main`（`914a849`）领先 22 个提交，尚未推送；工作区累计包含前几轮文档同步、图片修复与本轮自适应改动，均未提交。
- 当前源码与生产一致：`lab_team_web 19.0.1.3.10`（`__manifest__.py`、`controllers/common.py`、`maintenance/registry/components.json` 已同步）。
- 生产版本：`lab_workflow 19.0.2.0.10`、`lab_team_web 19.0.1.3.10`、`lab_eda 19.0.1.0.6`、`lab_catalog 19.0.2.0.31`，全部 installed。
- 部署后 active server 源清单：`maintenance/registry/source-server-web-adaptive-deployed-20261215.json`，330 个文件，`tree_sha256=4d62ce6741ac0e1907965b5a810b9a940904602a2d6af07bbd04518cb14afdf0`。部署前实现快照 `source-server-web-adaptive-20261215.json` 与图片修复部署快照 `source-server-image-cdn-deployed-20261215.json` 均保留不动。
- 网关仍为 `p3-public-20261215-v1`，本轮未改网关。

## 已完成工作与实际证据

### 本地实现与测试

实现细节见候选交接 `maintenance/handoffs/2026-12-15-web-adaptive-layout.md`。摘要：

- `team.css` 与 `docs/design/tokens.json`：`--lc-wrap: 2800px`、`--lc-gutter: 24px`（≤560px 为 16px）；页眉、主区、桌面/窄屏外壳共用流式宽度；桌面导航与分类侧栏使用 `clamp()`；`.lc-grid` 使用 `repeat(auto-fill, minmax(220px, 1fr))`；移除 ≤375px 固定宽度覆盖。
- 新增 `server/ubuntu22.04/odoo_addons/lab_team_web/tests/test_adaptive_layout_contract.py`（6 项）。
- `lab_team_web` 纯 Python 全量 discover：238 项，234 通过 / 4 个需 Odoo 用例跳过，退出码 0。
- Edge 159 headless 静态预览覆盖 320–2560px：320/375px 1 列、768/1023px 3 列、1024px 2 列、1366px 3 列、1920px 5 列、2560px 8 列；各断点无横向溢出、左右安全边距一致，退出码 0。静态预览不是登录后的完整页面。
- 最终仓库校验（文档与源清单同步后）：`tools/repo_check.py` PASS（65 项 / 0 error，1 条既有 `known-payload-not-built` warning，exit 0）；`tools/generate_routes.py --check` 162 条一致，exit 0；`git diff --check` exit 0，仅有既有 CRLF 转换提示；新增/修改文档的 Markdown 链接检查通过。

### 生产部署

- 部署包按源清单逐文件核验 70/70，无增删改；上传到服务器后包哈希一致。标准升级命令：

  ```sh
  sudo bash /home/hbut/lc-deploy-teamweb-20261203/upgrade_modules.sh \
    --code-dir /home/hbut/lc-deploy-adaptive-20261215/modules \
    --modules lab_team_web
  ```

- 升级退出码 0；升级日志 `ERROR/CRITICAL/Traceback` 0 条。`ir_module_module`：`lab_team_web|installed|19.0.1.3.10`、`lab_catalog|installed|19.0.2.0.31`、`lab_workflow|installed|19.0.2.0.10`、`lab_eda|installed|19.0.1.0.6`。
- 生产模块 70 个文件与部署包逐文件 `diff` 无差异；`odoo.service`、`nginx.service`、`cloudflared.service` 均 active。
- 回环 `/web/login`、`/team` 均 HTTP 200；公网 `https://team.l-creation.club/team` 返回 200，页面加载的 `team.css?v=5b018ce46bdc` 为 64,013 B，已含 `2800px`、`24px` gutter 与 `auto-fill` 规则。
- 升级前备份：
  - `/var/backups/lc-elc/20261215T120600Z-before-upgrade`
  - `db.dump`：124,884,502 B，SHA256 `82d9306992ad9c75bdd3ec46dd284306b35cf70ccb86361ce18ff7176ea73051`
  - `filestore.tar.gz`：20,639,111 B，SHA256 `96648e2f464ca15e8c0b44dfbf4765370d16243e151a9c153be9a5078cad5ff2`
  - 旧 `lab_team_web` 源码保存在备份目录的 `module-source-before-upgrade/lab_team_web`

## 剩余工作与阻塞

1. **真实账号逐页验收**：登录生产检查器件列表、详情页、作业页、入库/领用/标签/用户/项目页，重点看长表格、宽表单和 320/375/768/1024/1366/1920/2560px 的布局。
2. **断点取舍待确认**：1024px 因桌面固定导航和分类侧栏同时出现显示 2 列，1023px 及以下导航收为抽屉时显示 3 列；若需调整，应改导航断点、JS 与契约测试。
3. **自动化缺口**：本机未跑 Odoo 19 HttpCase；静态预览和纯 Python 测试不能替代登录后的生产验收。
4. 改动尚未提交或推送；是否提交/推送需另行授权。

## 依赖和产物

- 无新增运行依赖，无新发布包或 artifact 登记。
- 源清单：部署前 `maintenance/registry/source-server-web-adaptive-20261215.json`；部署后 active `maintenance/registry/source-server-web-adaptive-deployed-20261215.json`。旧清单未改写。
- 生产部署包与静态预览位于 Git 排除的本机目录，不作为可恢复发布物。

## 生产状态和回滚

- 本轮已按用户明确授权升级 `lab_team_web 19.0.1.3.10`，未改网关、其它 Odoo 模块或客户端。
- 回滚备份为 `/var/backups/lc-elc/20261215T120600Z-before-upgrade`；恢复会回退备份后的全部写入，执行前需核对完整备份、filestore 与数据库配对，并另行确认维护窗口。
- 本次升级前的 `19.0.1.3.9` 已包含同日图片 CDN 直连/代理回退短期修复；回滚时不要只替换模块文件而忽略数据库和 filestore 的配套状态。
