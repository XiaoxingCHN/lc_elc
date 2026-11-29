# 维护交接：2026-11-29 项目用料 v2 第二段（工程资料同步 + 拣货队列）

## 用户目标与已确认边界

用户给出 v2 架构图后要求「按图全面落实，能并行就并行」。本轮完成图中「同步内容」与「插件取料界面」两块的可用切片：EDA 插件把工程资料备份到服务器项目，网页端消费这些资料与软预占拣货单。资料只归档，不写库存、不生成领用单。

## 当前权威源码、分支和版本

- 分支 `feat/receipt-param-search`，起始 commit `cce1bc3`。
- 插件 `plugins/jlc-eda` **4.4.0**（原 4.3.1）。
- 源码清单：EDA `maintenance/registry/source-eda-4.4.0-20261129-r5.json`（73 文件，tree `a2fccc8e…871a`）；server `source-server-project-materials-v2-20261129-r7.json`；client `source-client-project-materials-v2-20261129-30.json`。三者均已 `--activate`。

## 已完成工作与实际证据

### 插件 4.4.0

- `src/shared/assets.js`（新）：`csvCell/toCsv/designatorText/bomCsv/pnpCsv`、`safeFileStem/bomFileName/pnpFileName/pdfFileName/archiveFileName`、`textToBase64/base64ToBytes/assetFile`、`matchBoard`、`summarizeAssets/assetResultText`、`ASSET_KIND_LABELS`。
- `src/main/eda_assets.js`：新增 `readProjectArchive`。依次尝试 `sys_FileManager.getProjectFile` 与 `dmt_Project.getProjectFile`，格式先 `.epro2` 后 `.epro`，工程名按「名称 / 名称.epro / uuid / 空」候选；32 MB 以内内联 base64，超过则返回 `tooLarge` 并提示手动导出。任何失败都返回 `{error}`，不伪造空文件。
- `src/main/api.js`：`projectsBoardCreate`；`projectAssetUpload` 同时接受真实 `File` 与面板的 `{name,type,base64}` 描述符（桥接只能传 JSON）；`projectAssetsList` 兼容 `boardId/board_id`。
- `src/main/index.js`：新增 `pcb.archive`、`projects.board_create`、`assets.upload`、`projects.assets.list`、`projects.assets.detail` 五个 dispatch 分支。
- `src/iframe/app.js`：`renderAssetsPanel`（项目/子板选择、当前 PCB 匹配提示、四个按钮）、`syncAssets(scope)`、`uploadAsset`、`loadProjectAssets`、`assetsResultSection`；`resetAssetsForAccount`、项目切换清空、按项目懒加载。
- 版本号 `extension.json` / `package.json` / `package-lock.json` / `app.js` / `index.js` 统一 4.4.0；CHANGELOG/README/MAINTENANCE 同步。

### 网页

- `pages/projects.js`：工程资料列表（类型/文件名/大小/来源/上传人/时间/下载）、子板筛选、`asset-refresh`；拣货单队列（`picksList` 分页、`pick-reload`、`pick-more`）、明细（`picksDetail`）、取消（`picksCancel`）。下载走 `projectsAssetsDetail{content:true}` → base64 → Blob → 临时 `<a download>`，没有新增 HTTP 路由。
- 取消拣货单明确不用 `LC.submit`：服务端按状态机拒绝重复取消，不是请求号幂等写，结果未知时只提示刷新核对。
- `workflow_project.css`：assets/picks/pick-lines 三张表加入窄屏卡片化选择器。
- `pages/settings.js`：三处 `innerHTML` 改为 DOM 操作（`select` 占位项、两张表清空），既有 CSP 契约失败转绿。

### 测试证据

| 命令 | 结果 |
|---|---|
| `npm run test:all`（plugins/jlc-eda） | 254 单元 + 18 包测试，0 失败，exit 0 |
| `tests/test_p3_web_contract.py` | 28 OK |
| `tests/test_entry_contract.py` | 14 OK |
| `bore/tests/test_p3_gateway_contract.py` | 34 OK（13 skipped） |
| `bore/tests/test_config_contract.py` | 22 OK |
| `py_compile` 六个服务端文件 | 通过 |
| `tools/repo_check.py` | errors 为空 |

新增单测：`assets.test.js` 19 条、`eda-assets.test.js` 整工程备份 5 条、`api.test.js` 4 条。

网关契约里 `catalog/equivalents` 原本是已知缺口：后端有 POST 路由，但只有 EDA bearer 端点在用，网页无调用方。本轮没有放开它，而是把测试改成显式断言「确实不可达」，避免这个缺口被静默从比对里删掉。

### 成品

`plugins/jlc-eda/releases/4.4.0/`：`.eext` 131,013 B `f698ddbe…b367`；bundle 136,315 B `99ec893a…6ed8`；`release-manifest.json`（status candidate，source tree `a2fccc8e…871a`）；登记 `maintenance/registry/artifact-eda-4.4.0-20261129.json`。

## 剩余工作与阻塞

1. **真实 EDA 宿主验收**（唯一实质阻塞）：安装 4.4.0 后确认 `getProjectFile` 在本机 EDA 版本上返回文件，并确认扩展管理器已授予「工程管理 > 下载工程」。不同版本的工程名参数不同，已按候选名尝试但无法离线证明。
2. 网页工程资料/iBOM 预览：当前只有列表与下载，没有底图叠加。
3. v2 图后续项均未开始：替代料独立列与 `substituted_for_bom_line_id` 向上归因、三层正交权限、BOM 冗余退库、采购入库缺料匹配、MOQ 采购导出、历史 project 文本迁移。
4. 服务端/网页/客户端均未部署；客户端未重新构建（本轮没有改 Dart 代码，1.4.3+29 仍有效）。
5. 全链路集成测试（插件上传 → 网页下载）未做，需要真实 Odoo + EDA。

## 依赖和产物

- 插件构建：`npm run build`（esbuild 0.25.10 / jszip 3.10.1，Node 24.13.0）。
- 服务端路由已登记在 `lab_team_web/controllers/common.py` 的 `WORKFLOW_ENDPOINTS`，网关模板已有对应精确 location（`/lab/api/projects/assets/{list,detail}`、`/lab/api/picks/*`、`/lab/api/eda/projects/assets*`）。
- 凭据、签名私钥不涉及本轮。

## 生产状态和回滚

**未触碰生产**：没有部署、没有重启、没有改数据库、没有提交或推送。所有改动仅在工作树。回滚即丢弃工作树改动；已生成的 `releases/4.4.0/` 与 registry 条目可保留（旧版本目录不受影响）。
