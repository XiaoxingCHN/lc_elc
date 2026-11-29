# 任务：项目用料 v2 第二段——工程资料同步与拣货队列

- 目标/用户场景：按用户 v2 架构图落实「同步内容（整工程备份 / BOM / 交互式 BOM / PCB 缩略图）」与「插件取料界面优化」。本轮做其中可独立验收的一段：EDA 插件把当前工程资料备份到服务器项目，网页端能列出、下载这些资料，并能查看/取消软预占拣货单。
- 当前问题及复现方法：4.3.1 插件只有「提交用料单」和「生成拣货单」，没有任何工程备份入口；服务端 `lab.project.asset` 与 `lab.pick.order` 已存在但没有插件调用路径，网页模板里的「工程资料」「拣货单」区块没有 JS 接线，等于空壳。
- 验收标准：
  1. 插件「项目用料」页出现「同步工程资料」面板，可选项目/子板，可分别或一次同步整工程备份、PCB BOM、位号坐标、PCB PDF。
  2. 任一来源失败只影响该项，结果逐项显示 ok/skip/fail 与原因；重复内容按 sha256 去重并提示。
  3. EDA 板卡在服务器项目里没有同名子板时，不自动建板；勾选后才调 `projects/board_create`。
  4. 网页项目详情能列出工程资料（类型/文件名/大小/来源/时间）并下载；下载走 JSON-RPC detail + Blob，不新增 HTTP 路由。
  5. 网页能列出拣货单、查看明细、取消预占；取消只释放软预占，不改库存。
- 允许修改目录/接口：`plugins/jlc-eda/`、`server/ubuntu22.04/odoo_addons/lab_team_web/`、`server/ubuntu22.04/bore/tests/`、`maintenance/registry/`。
- 业务不变量/依赖：资料只归档，不写库存、不生成领用单；库存权威仍是 `stock.quant/stock.move`；网关只允许逐 URL 精确 location，不新增 `/lab/api` 前缀或正则。
- 负责人/协作者及分工：本轮单人完成；原计划并行的两个子代理因 429 限额失败，改为主线程实现。
- 分支/起始commit/源码manifest：`feat/receipt-param-search`，起始 `cce1bc3`；EDA `source-eda-4.4.0-20261129-r5.json`，server `source-server-project-materials-v2-20261129-r7.json`，client `source-client-project-materials-v2-20261129-30.json`。
- 环境与凭据获取方式（只写位置，绝不写值）：本地 Node 24 / npm 11；服务器凭据与部署脚本按既有运维文档位置，本任务未读取。
- 实施步骤：
  1. `src/shared/assets.js`：CSV 重建、文件名、base64、子板匹配、结果归并（纯逻辑）。
  2. `src/main/eda_assets.js`：`readProjectArchive`（`sys_FileManager.getProjectFile`，回退 `dmt_Project.getProjectFile`；`.epro2` → `.epro`；32 MB 上限）。
  3. `src/main/api.js` / `index.js`：`projectsBoardCreate`、`projectAssetUpload` 接受 base64 描述符并还原 Blob、新增 `pcb.archive` / `assets.upload` / `projects.assets.list` / `projects.assets.detail` 分支。
  4. `src/iframe/app.js`：`renderAssetsPanel` / `syncAssets` / `uploadAsset` / `loadProjectAssets` / `assetsResultSection`，按账号与项目重置状态。
  5. 网页 `projects.js`：工程资料列表 + 下载、拣货单列表/明细/取消；`workflow_project.css` 补齐窄屏卡片化；`settings.js` 去掉三处 `innerHTML`（既有契约失败）。
  6. 网关契约测试把 `catalog/equivalents` 显式记录为「不公开且确实不可达」，而不是从比对里删掉。
- 测试命令、实际结果与退出码：
  - `npm run test:all`（插件）：254 单元 + 18 包测试通过，exit 0。
  - `test_p3_web_contract.py`：28 OK；`test_entry_contract.py`：14 OK。
  - `bore` 下 `test_p3_gateway_contract.py`：34 OK（13 skipped）；`test_config_contract.py`：22 OK。
  - `python -m py_compile` 覆盖 `lab_asset.py`、`lab_asset_api.py`、`lab_pick.py`、`lab_pick_api.py`、`lab_project_api.py`、`lab_eda_api.py`：通过。
  - `tools/repo_check.py`：errors 为空（冻结清单已重取）。
- 未验证项及风险：
  - 未在真实嘉立创 EDA 宿主安装 4.4.0 验收：`getProjectFile` 的工程名参数在不同版本可能不同（已按候选名依次尝试），`getProjectFile` 需要扩展管理器授予「工程管理 > 下载工程」。
  - 未在隔离 Odoo 上重跑 ORM 用例；本轮服务端未改动，沿用 r6 的 38/38。
  - 未部署、未构建客户端、未提交。
- 发布文件、hash和回滚点：`plugins/jlc-eda/releases/4.4.0/`，`.eext` 131,013 B `f698ddbe…b367`，bundle 136,315 B `99ec893a…6ed8`；`release-manifest.json` 记 `source_tree_sha256 a2fccc8e…871a`。未触碰生产，无回滚点。
