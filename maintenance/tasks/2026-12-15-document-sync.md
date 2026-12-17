# 任务：主会话内容同步到全部现行文档

> 状态：**已完成（2026-12-15）——仅文档与登记同步（含 DeepSeek 会话补读），未改业务源码、未部署、未提交或推送**。

- 目标/用户场景：读取 `lc-elc` 相关 Claude 主会话与 DeepSeek Harness 同项目会话（主会话及 2026-12-14–15 续接），把当前版本、生产状态、业务定案、客户端信息架构、抓取链路、未决方向和验收边界同步到所有现行文档，消除文档与源码/登记之间的漂移。
- 当前问题及复现方法：
  - `README.md` 仍显示客户端 `1.4.4+30`、`lab_workflow 19.0.2.0.9`、`lab_catalog 19.0.2.0.26`；
  - `docs/development/CLIENT.md` 仍写旧四分区（含「库存管理」页签）与旧版本；
  - `docs/operations/CURRENT_STATE.md` 混入「未提交/未重登记」旧状态，且 `CLIENT` 测试数、EDA 版本号自相矛盾；
  - `docs/operations/KNOWN_GAPS.md`、`docs/operations/GITHUB.md`、`releases/README.md` 及各平台/模块 README 停在 12 月 3–6 日；
  - `python tools/generate_routes.py --check` 返回 1（缺少 `pending/enter`、`eda_plugin_latest` 等登记）；
  - `maintenance/registry/components.json` 的 client / catalog / workflow 版本落后于当前 manifest 与 `pubspec.yaml`。
- 验收标准：
  1. 现行入口、当前状态、验收缺口、开发/发布/API 契约、设计说明和组件 README 与当前源码、`active-sources.json`、最近发布登记及 Claude/DeepSeek 会话记录一致；
  2. 历史发布包、旧 manifest、历史交接和既有验收证据不被改写；
  3. 仅源码树内 README 变化时生成新的 docs-sync 源清单，旧源清单保持不变；
  4. `repo_check`、路由登记检查和 `git diff --check` 通过；无凭据或大文件混入；
  5. 写明未验证项，不把主会话记录或文档同步写成生产复测。
- 允许修改目录/接口：`README.md`、`CHANGELOG.md`、`docs/`、`clients/*/README.md`、`server/README.md`、`server/ubuntu22.04/odoo_addons/lab_team_web/README.md`、`server/ubuntu22.04/odoo_addons/lab_theme/README.md`、`plugins/jlc-eda/README.md`、`services/lcsc/README.md`、`releases/README.md`、`maintenance/registry/{components.json,routes.json,active-sources.json}` 及三份新 docs-sync 源清单、`maintenance/tasks/`、`maintenance/handoffs/`、`maintenance/HANDOFF_CURRENT.md`。不改业务源码或任何旧 manifest/artifact。
- 业务不变量/依赖：
  - 实验室库存仍以 `stock.quant` / `stock.move` 为准；「已录入/个人持有」库存为 0、只有 `owner_id` 归属记录；
  - 登记（制袋）→ 已录入（个人持有）→ 入库 → 领用；只有 `entered` 入库按 `max(0, 初始−实际)` 记个人消耗；不转交、暂不绑项目；
  - 四格导航：库存概览 / 器件库 / 仓位 / 项目；不设独立作业页签，六项作业在器件库「库存操作」面板；项目为占位页；
  - `lab_catalog 19.0.2.0.30` 官方 SMT 优先，缺图片/手册由 5 分钟 cron 后台补全，最多尝试 5 次；
  - 用户参考图只是示意图，不是尺寸规范。
- 负责人/协作者及分工：Codex 单人完成；未使用并行子代理。
- 分支/起始commit/源码manifest：`main` @ `64c122c`（`origin/main` 为 `914a849`，领先 22 个提交）；起始 active sources 为 client `source-client-1.4.10-36-20261213.json`、server `source-server-catalog-19.0.2.0.30-20261214.json`、eda `source-eda-4.6.0-20261204-r23.json`；完成后切换到三份 docs-sync 源清单（EDA 为 `source-eda-4.6.0-docsync2-20261215.json`）。
- 环境与凭据获取方式（只写位置，绝不写值）：仅本机仓库文件与 Git 元数据；Python 3.12.9（`D:\msys64\ucrt64\bin\python.exe`）；不连接生产、不读取凭据、不调用外部服务。
- 实施步骤：
  1. 核对 `git status`、`git log`、`active-sources.json`、最近客户端/服务端登记与源码 manifest；
  2. 扫描旧版本、旧四格导航、旧 Git 状态及未同步的组件 README；
  3. 更新入口、当前状态、缺口、开发/契约/设计文档与 CHANGELOG；
  4. 更新 `components.json`，重新生成 `routes.json`；
  5. 运行 `tools/release.py snapshot ... --activate` 生成三份 docs-sync 源清单；
  6. 运行检查并写交接。
- 测试命令、实际结果与退出码：
  - `D:\msys64\ucrt64\bin\python.exe tools/repo_check.py`：PASS，65 项通过 / 0 error，1 条既有 warning `known-payload-not-built`（`production-py312-rebuild`），退出码 0。
  - `D:\msys64\ucrt64\bin\python.exe tools/generate_routes.py --check`：162 条路由登记一致，退出码 0。
  - `git diff --check`：退出码 0（仅有若干文件的工作区 CRLF 提示，无 whitespace error）。
  - `tools/release.py snapshot`（client/server/eda，三条）：均创建成功并切换 active pointer，退出码 0。
  - DeepSeek Harness 会话只做本机读取与摘要核对，没有复制聊天日志或凭据；12-14–15 会话未改仓库，未执行生产写入。
  - 未执行：Flutter/Odoo 模块测试、客户端构建、生产部署、`repo_check --verify-payloads`、生产网络核验（本任务不改源码或产物，且依赖载荷不全）。
- 未验证项及风险：主会话中的生产状态未在本轮重新连接复核；`lab_catalog` `.27–.30` 本机 Odoo 单测未跑、后台补全长期运行未验收；EDA 4.6.0 真实宿主与客户端真机覆盖安装仍未验收；路由登记为 AST 派生，不代表权限/业务回归通过；改动尚未提交或推送。
- 发布文件、hash和回滚点：无新发布包或成品 hash。新增 docs-sync 源清单 `source-client-1.4.10-36-docsync-20261215.json`、`source-server-catalog-19.0.2.0.30-docsync-20261215.json`、`source-eda-4.6.0-docsync2-20261215.json`；旧源清单与产物登记未改写。回滚基准为 `HEAD`（`64c122c`）与改动前的 `active-sources.json`，未执行任何回滚或破坏性操作。
