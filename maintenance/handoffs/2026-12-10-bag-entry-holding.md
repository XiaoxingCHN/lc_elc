# 维护交接：2026-12-10 制袋后「确定录入系统」与个人持有（含消耗记账）

## 用户目标与已确认边界

用户原话与逐条确认（完整记录见 `maintenance/tasks/2026-12-10-bag-entry-holding.md`）：

- 「我们原来是登记->入库->领用 我们现在要加个中间层 登记->在某个人手里(表示这个就是存在他那里)->入库->其他人领用」
- 新增「确定录入系统」：袋进入「已录入」状态，**库存仍为 0，只有归属记录**（用户 2026-12-10 明确确认：「对，库存为 0，只有归属记录」）。
- 领用人 = 该记录的 `owner_id`（制袋人 = 录入人；**未加 holder_id**，因为只有制袋人可见、也只有他能录入）。
- 消耗记账：**B — 记为个人消耗**；入库数量默认 = 初始，**可改，且允许大于初始**。
- 打印：**「已录入」袋可单独打印，但入库流程里不放打印入口**。
- 暂时**不能转给别人**；**项目暂时算个人领用**（不绑 project）。
- 可见性**保持现状**：只有制袋人可见（含管理员也看不到别人的待入库/已录入袋）。

## 当前权威源码、分支和版本

- 权威源码目录（**改动落在这里，不是 worktree**）：
  - `server/ubuntu22.04/odoo_addons/lab_workflow/`（模型、控制器、测试）
  - `server/ubuntu22.04/odoo_addons/lab_team_web/`（网页端）
  - `clients/app/`（Flutter）
- 分支 `main`，起始 commit `914a849`。**未提交。**
- 模块版本：`lab_workflow` 19.0.2.0.9 → **19.0.2.0.10**。
- 说明：会话所在 `.claude/worktrees/read-tomc-memory-56e7a2` 是被 `.gitignore` 忽略的副本、且 server/clients 树落后；实施子代理一度写到那里，已**逐文件 diff 核对后将改动搬到主仓**（见下「证据」）。

## 已完成工作与实际证据

改动文件（全部在主仓）：

- 服务端
  - `lab_workflow/models/lab_pending_receipt.py`：state 增 `('entered','已录入')`；新增 `entered_at`、`consumed_quantity`；`_lab_pending_dict` 增 `owner_id/owner_name/entered_at/consumed_quantity`；`lab_pending_enter`（幂等、行锁、零库存）；cancel 清 `entered_at`；confirm 仅在 `entered` 时按 `max(0, 初始−实际)` 记 `consumed_quantity` 并保留 `owner_id/entered_at`；`lab_pending_list` 白名单加 `entered`，并支持 `state='open'` → `('state','in',('pending','entered'))`。
  - `lab_workflow/controllers/lab_inventory_api.py`：新增 `POST /lab/api/inventory/pending/enter`。
  - `lab_workflow/tests/test_workflow_business.py`：新增录入零库存（含 lot/quant 不变）、录入幂等不覆盖 `entered_at`、done/cancelled 不可录入、已录入可取消清 `entered_at`、已录入入库记消耗且保留归属、`pending` 直接入库消耗为 0、入库数量大于初始、他人不可见、已录入可打印、`lab_pending_resolve` 对已录入袋返回详情。
  - `lab_workflow/__manifest__.py`：版本 19.0.2.0.10。
- 网页端 `lab_team_web`：状态徽标加「已录入」；默认筛选改 `open`（待入库 + 已录入）并加下拉项；批量勾选/可写判断改为 `pending`+`entered`；原始状态不再显示英文 `entered`；**移除上架成功区里的「打印该袋标签」按钮及其处理函数**（`print-last` 全仓已无引用）；取消文案按 `已录入袋`/`待入库袋` 区分；**新增每行「确定录入系统」按钮，并把 `pendingEnter` 加入 `controllers/common.py` 的 `WORKFLOW_ENDPOINTS`**；扫码上架事实区补 参数/SN/领用人 + 「尚未入库：库存为 0」。
  - 注：`common.py` 的 worktree 副本是旧版（19.0.1.3.7），同步时曾误覆盖主仓 19.0.1.3.8（含时区修复）；已 `git checkout HEAD` 恢复后**只补 `pendingEnter` 一行**，`git diff --stat` 确认仅 1 行新增。
- Flutter：`PendingReceipt` 增 `entered`/`isEntered`/`ownerName`/`enteredAt`/`consumedQuantity`/`initialQuantity`；`_confirm`、取消按钮、实际数量框接受 `isEntered`；每行「确定录入系统」按钮；扫已录入袋走 `pendingResolve` 显示详情（含名称、领用人，标注未入库库存 0）；队列行显示领用人；**录入重试与制袋重试拆成独立 attempt（避免录入超时后误触发一次新的建袋）**；默认队列改用单次 `state='open'`（去掉了两次分页拼接/去重）。

本轮实际执行的检查与结果：

| 检查 | 命令 | 结果 |
|---|---|---|
| Python 语法 | `python -m py_compile`（3 文件） | 退出码 0 |
| JS 语法 | `node --check receipts.js` | 退出码 0 |
| XML 解析 | `ElementTree.parse` | OK |
| Flutter 单测 | `cd clients/app && flutter test test/features/unified/pending_receipt_test.dart` | **17 通过 / 0 失败**，退出码 0 |
| Flutter 全量 | `cd clients/app && flutter test` | 630 通过 / 5 跳过 / **3 失败**，退出码 1。3 个失败全在 `test/features/warehouse/warehouse_reachability_test.dart`（上一轮托盘/器件库 Phase A 的未提交工作，`git status` 显示为新增未跟踪文件），**与本任务无关**，非本次改动引入 |
| 仓库自检 | `python tools/repo_check.py` | 退出码 1，**仅** `frozen-source:client`(11) 与 `frozen-source:server`(7) 两类错（源码已改、冻结快照未重登记）；无 CSS/设计违规；`known-payload-not-built` 为既有告警 |

## 剩余工作与阻塞

- **服务端 Odoo 测试未执行**：本机无 Odoo、无 PostgreSQL（WSL 有 Python 3.10 但无 PG，Docker 未启动）。`test_workflow_business.py` 新增/修改的用例**未跑过**，不得当作通过。服务端逻辑仅经 `py_compile` 与独立代理逐行复核。
- **`repo_check` 的 frozen-source 需重登记**：属发布动作，需用户授权后用 `tools/release.py snapshot --activate` 重新登记 server/client manifest，旧 manifest 与产物不可改写。
- **未提交**：本机尚有 12-06 托盘/器件库那批未提交改动与本轮改动并存，提交前需先分批理清。
- **网页端与 Flutter 未做真机/浏览器联调**：网页端仅静态语法校验；Flutter 仅单测（假 API），未连真实服务端。
- 设计里记录的近似与已知项（消耗近似、`lab.bag.initial_quantity` 入库后被写成实收数量）见任务文档「未验证项及风险」，本轮未改。

## 依赖和产物

- 无新依赖、无成品包产出（本任务只改源码与测试）。
- 活跃 server manifest（改动后已失配，待重登记）：`maintenance/registry/source-server-19.0.1.3.8-20261204-r8.json`。

## 生产状态和回滚

- **已部署到生产**（2026-12-10，用户授权「部署到服务器并推送软件更新」）：用 `upgrade_modules.sh`
  `--code-dir /tmp/lc-stage --modules lab_workflow,lab_team_web` 升级；结果退出码 0、0 条
  ERROR/CRITICAL/Traceback、`odoo.service` active、`/web/login` 200、生产库 `lab_workflow 19.0.2.0.10`。
  升级前在服务器隔离 scratch 库(`lc_scratch_20261210`)跑本模块测试：`0 failures of 132`
  （另 3 个 HttpCase setUpClass 因离线 `--stop-after-init` 绑不到端口报错，与功能无关）。
- **回滚**：数据/整套备份 `/var/backups/lc-elc/20261210T122059Z-before-upgrade`
  （含 `module-source-before-upgrade/{lab_workflow,lab_team_web}` 旧源码）；
  恢复：`sudo python3 odoo_restore.py --backup <该目录> --db LcHardwareHouse --yes`（会回退备份后所有写入）。
- **客户端（三端）已发布 1.4.5+31**（2026-12-11）：三端构建、Ed25519 签名并推送 lab-client-updates，端点验签通过；真机安装未验收。
- 源码尚未 commit/push；server/client 快照 manifest 未重登记。
