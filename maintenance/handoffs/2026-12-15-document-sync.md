# 维护交接：2026-12-15 主会话内容同步到全部现行文档

## 用户目标与已确认边界

用户先要求读取 `lc-elc` 相关的 Claude 主会话内容后更新所有文档，随后要求把 DeepSeek 的会话记录
一并读取并同步。本轮只做**文档、登记与交接同步**：
不改业务源码，不改历史发布包/旧 manifest/历史验收记录，不连接或修改生产，不提交、不推送。

## 当前权威源码、分支和版本

- 仓库：`main` @ `64c122c`；相对 `origin/main`（`914a849`）领先 22 个提交，尚未推送。另有 Claude 工作树分支 `claude/magical-robinson-dadfcb`（`999c2e2`）。本轮改动未提交。
- 当前 active sources（本轮 docs-sync 之后）：
  - client：`maintenance/registry/source-client-1.4.10-36-docsync-20261215.json`
  - server：`maintenance/registry/source-server-catalog-19.0.2.0.30-docsync-20261215.json`
  - eda：`maintenance/registry/source-eda-4.6.0-docsync2-20261215.json`
- 版本：
  - 客户端 `1.4.10+36`（三端 stable，2026-12-13 发布；源码 `clients/app/pubspec.yaml`）
  - `lab_workflow 19.0.2.0.10`
  - `lab_team_web 19.0.1.3.8`
  - `lab_eda 19.0.1.0.6`
  - `lab_catalog 19.0.2.0.30`
  - EDA 插件 `4.6.0`（本机成品；未在真实 EDA 宿主验收）
- 旧 active manifests、`artifact-*.json`、`client-update-*.json` 均未改写；成品登记继续指向原构建源清单。

## 已完成工作与实际证据

### 文档与登记同步

- 入口/状态：`README.md`、`releases/README.md`、`clients/README.md`、`server/README.md`、
  `docs/operations/{CURRENT_STATE,KNOWN_GAPS,GITHUB,SERVER}.md`、`docs/requirements/SCOPE.md`、
  `docs/architecture/{OVERVIEW,PROJECT_LAYOUT,TEAM_WAREHOUSE_API_CONTRACT}.md`。
- 开发/发布/API：`docs/development/{CLIENT,CLIENT_UPDATE_IMPLEMENTATION,RELEASE,API,TWO_STAGE_RECEIPT_IMPLEMENTATION}.md`。
- 设计：`docs/design/{README,PRINCIPLES,components}.md`、`docs/design/maps/app.html`（保留 12-04 清点快照并加注导航现状）。
- 组件 README：`clients/{windows,android,linux,app}/README.md`、
  `server/ubuntu22.04/odoo_addons/{lab_team_web,lab_theme}/README.md`、`plugins/jlc-eda/README.md`、
  `services/lcsc/README.md`。
- 变更与登记：`CHANGELOG.md` 新增 2026-12-10 至 2026-12-15 条目；
  `maintenance/registry/components.json` 更新 client `1.4.10+36`、`lab_catalog 19.0.2.0.30`、
  `lab_workflow 19.0.2.0.10`；`maintenance/registry/routes.json` 由当前控制器重新生成（162 条）。
- 新增 docs-sync 源清单（EDA 第二次因 `MAINTENANCE.md` 同步为 docsync2）并切换 `maintenance/registry/active-sources.json`。
- 新增任务单 `maintenance/tasks/2026-12-15-document-sync.md` 与本交接；更新 `maintenance/HANDOFF_CURRENT.md`。

### 主会话事实回填要点

- 客户端 `1.4.5+31`–`1.4.10+36`：已录入/个人持有、点击与自动抓取「（待补全）」行、44px 点击区、
  库存概览 3+2、四格统一 Dock 及 1.4.10 的底栏高度修复；三端签名、端点验签和 APK 证书核对通过，
  真机覆盖安装未验收。
- 服务端 `lab_workflow 19.0.2.0.10` 与 `lab_team_web` 已于 2026-12-10 上线；`lab_catalog`
  `.27`–`.30` 从 SMT 回退逐步演进为 SMT 优先 + 5 分钟后台补全（最多尝试 5 次）。
- 业务定案与四格导航/项目占位页均写入 CURRENT_STATE、SCOPE、CLIENT、OVERVIEW 与两阶段契约。

### DeepSeek Harness 会话补读

- 读取了 DeepSeek Harness `lc_elc` 项目的主会话（2026-10-24–11-05）及 2026-12-14–15 续接会话，
  未复制聊天日志或凭据。12-14 会话确认 Claude 最新进度与本地一致，未执行生产写入；12-14–15
  会话没有修改仓库。
- **下一版本方向**：用户提出把归还与入库合并到同一入口；DeepSeek 梳理了当前两个入口/两个 API、
  归还原领用不超还、入库仍需库位与数量、`canReceipt` / `canReturn` 分别校验等约束，并给出扫码自动
  分流或分段切换的初步理解。合并范围、交互形态、入口名称尚未确认，未改代码；已按「未定案」写入
  CURRENT_STATE、KNOWN_GAPS、CLIENT 与 SCOPE，不写成实现契约。
- **BagScan 调研**：DeepSeek 初读开源 BagScan 1.0.3 并在用户的 EDA 4.1.117.3627 环境定位到板框图
  坐标 NaN、板面空白（Gerber/3D 已生成）；判断与 `jlc-eda 4.6.0` 定位互补，完整合并成本高，
  候选方案为独立共存、只移植核心逻辑或互相跳转。没有决定融合、未把代码纳入本仓库或引入依赖/密钥，也未修复
  BagScan；已按「未采用」写入 CURRENT_STATE 与 KNOWN_GAPS。
- **旧条目回填**：`.30` 后台补全不覆盖历史缺失图片/手册的旧条目；待用户确认且未执行，已写入
  CURRENT_STATE 与 KNOWN_GAPS。
- **接口清单**：在 `docs/development/API.md` 补了「手机 App ↔ 服务器接口总览」，依据当前客户端常量、
  控制器与 `routes.json` 整理，不冒充 Claude 子会话原稿；逐字段/错误码仍以各契约文档和源码为准。

### 本轮实际检查

| 检查 | 结果 |
|---|---|
| `D:\msys64\ucrt64\bin\python.exe tools/repo_check.py` | PASS，65 项通过 / 0 error / 1 既有 warning `known-payload-not-built`，退出码 0 |
| `D:\msys64\ucrt64\bin\python.exe tools/generate_routes.py --check` | 162 条路由登记一致，退出码 0 |
| `git diff --check` | 退出码 0（仅 CRLF 提示，无 whitespace error） |
| `tools/release.py snapshot` × 3（client/server/eda） | 均创建成功并切换 active pointer，退出码 0 |

本轮未执行 Flutter/Odoo 模块测试、客户端构建、生产网络核验或 `repo_check --verify-payloads`。

## 剩余工作与阻塞

1. **EDA 插件 4.6.0 真实宿主验收**（唯一实质阻塞）：在装有嘉立创 EDA 专业版的机器导入 `.eext`，
   验证 `getProjectFile`、下载工程权限、四类工程资料同步与真实 bearer 提交流程。
2. 客户端 `1.4.10+36` 真机下载与覆盖安装、Windows/Linux 原生升级演练、WSLg 首帧未验收。
3. 真实账号在生产走完整链路（拣货单队列、工程资料下载、`/pick` 扫袋确认/取消）未验收。
4. `lab_catalog 19.0.2.0.27–.30` 本机 Odoo 单测未跑（当时无 Odoo/PostgreSQL）；后台补全长期运行与
   失败 5 次上限未做生产长期观察。
5. 服务器废弃 unit 清理、最新提交推送与云端 CI 核对均需另行授权；本任务未执行。
6. 本轮文档改动尚未提交（用户未要求提交/推送）。
7. 待产品确认后再立任务：入库/归还入口合并的范围、交互与名称；旧器件条目是否批量回填。
8. BagScan 是否采用、采用哪条融合路线未定；其 EDA 4.1.117 兼容问题也未修。

## 依赖和产物

- 无新增运行依赖、无新构建或发布产物。
- 新登记：上述 client/server docs-sync 与 EDA docsync2 共三份源清单；补读 DeepSeek 只改源清单之外的
  docs/需求/API/任务/交接文本，未再产生新源清单；保持旧的 `source-*` 与 `artifact-*` 不变。
- EDA 成品仍为 `plugins/jlc-eda/releases/4.6.0/lab-inventory-odoo_v4.6.0.eext`（141,615 B，
  SHA-256 `1fa4627f…3f1a`，276 单元 + 22 包测试通过；真实宿主未验收）。
- 本轮未读取或写入任何凭据、私有签名材料或生产配置。

## 生产状态和回滚

- 本轮**未接触生产**；以下为登记/主会话记录，不是本轮复测：`team.l-creation.club` 生产模块为
  `lab_workflow 19.0.2.0.10`、`lab_team_web 19.0.1.3.8`、`lab_eda 19.0.1.0.6`、`lab_catalog 19.0.2.0.30`；
  客户端 stable 为 `1.4.10+36`。
- 已登记服务端回滚点：`/var/backups/lc-elc/20261210T122059Z-before-upgrade`；
  客户端通道回滚点：`/opt/odoo/backups/client-stable-before-1.4.10-36-20261213`。
  `lab_catalog .27–.30` 的升级前备份路径未写回仓库，恢复前须在服务器 `/var/backups/lc-elc/` 核对；
  客户端回滚须用更高 build，不能降序。
- 本轮没有生产变更或回滚操作；文档改动基准为 Git `HEAD`（`64c122c`）。
