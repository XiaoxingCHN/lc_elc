# 维护交接：2026-12-18 已有袋重复入库拦截与网页时间修复

## 用户目标与已确认边界

- 用户反馈：手机入库借出的器件袋时生成了新追溯码，`TRC00000666`、`TRC00000832` 有问题；截图中的 `TRC00000959`、`TRC00000960`、`TRC00000961` 疑似错误新增；网页端缺少实物袋管理/撤销入口；网页作业流水时间显示为 UTC（如 `2026-12-18 04:46:38`），应为北京时间。
- 本轮只做本地修复、测试、版本登记与源清单冻结；不改业务库存、不连接生产写入、不部署、不提交/推送。生产只读核查已在上一轮完成。

## 当前权威源码、分支和版本

- 仓库：`F:\lc_elc`，分支 `main` @ `fcf3821`；工作区保留此前大量未提交改动（包括 Flutter 归还扫码与 iBOM 修复），未 reset/checkout。
- `src/odoo/addons/lab_workflow`：`19.0.2.0.11` → `19.0.2.0.12`（本地候选）。
- `src/odoo/addons/lab_team_web`：`19.0.1.4.2`（本地候选，含 2026-12-17 iBOM 滚动修复与本次时区修复；生产仍为 `19.0.1.4.1`）。
- `src/flutter`：`1.5.0+37` 工作树新增入库已有袋守卫；未重新构建/发布客户端包。
- 活动源清单已切至：
  - `maintenance/registry/source-server-bag-guard-tz-20261218.json`
  - `maintenance/registry/source-client-receipt-bag-guard-20261218.json`
  - EDA 仍为 `source-eda-ibom-template-20261217.json`（本轮未改 EDA）。

## 已完成工作与实际证据

### 1. 网页时间显示（UTC → 用户时区）

- `src/odoo/addons/lab_team_web/controllers/common.py`
  - `workflow_config()` 新增 `tz_offset_minutes`；`_tz_offset_minutes()` 在用户未配置时区时返回 `None`，由浏览器回退本地时区（QWeb `format_date` 行为保持不偏移）。
- `src/odoo/addons/lab_team_web/static/src/js/workflow_core.js`
  - 新增时区偏移解析、Odoo UTC / ISO 时间解析与本地日期分量计算；`fmtDateTime`、`fmtDate` 按 `CONFIG.tz_offset_minutes`（或浏览器本地偏移）换算；纯日期不偏移，跨日正确。
- `src/odoo/addons/lab_team_web/static/src/js/team.js`：笔记 `create_date` 改走 `LC.fmt.datetime(...).slice(0, 16)`。
- `src/odoo/addons/lab_team_web/static/src/js/pages/settings.js`：EDA 令牌过期/最近使用时间 `fmtWhen()` 改走 `LC.fmt.datetime()`。
- 回归测试：
  - `node src/odoo/addons/lab_team_web/tests/test_workflow_core.mjs`：**22/22 passed**，exit 0（新增 3 项时区测试，覆盖 `04:46:38 → 12:46:38`、跨日、带 `Z`/`+08:00`、西半球偏移、UTC 0）。
  - `D:\msys64\ucrt64\bin\python.exe -m unittest discover -s src/odoo/addons/lab_team_web/tests -p "test_*.py"`：**Ran 286 tests，OK（skipped=4）**，exit 0（新增 1 项静态契约）。

### 2. 已有袋重复入库拦截

- 生产只读查询结论（上一轮，Odoo 数据库 `LcHardwareHouse`）：
  - `TRC00000959` / `TRC00000960` / `TRC00000961`：2026-12-18 12:45:55 / 12:46:38 / 12:50:03（北京时间）直接入库产生的新袋，`pending_receipt_id` 为空、无领用；数量 75 / 10 / 10，位于 R35 / R34 / R34，入库单 `LABR-000773/774/775`。
  - `TRC00000666`（袋 551，WS2812B，20 个，`LABI-000113` 全领）与 `TRC00000832`（袋 711，10kΩ，100 个，`LABI-000108/109` 全领）均为 2026-11-21 历史正常袋，不是本次错误新建。
- 根因：Flutter 入库页扫描已有 `LABB:` 袋后，把旧袋填作入库对象且 `supplier_qr=LABB:<旧码>`；服务端 `_lab_receipt_once()` 未拒绝已有袋，直接新建 `lab.bag` 并自动生成新 `TRC...`。网页入库页原本就拒绝扫描已有袋，Flutter 缺少同等限制。
- 服务端修复（`src/odoo/addons/lab_workflow/models/lab_workflow_api.py`）：
  - `_lab_receipt_once()` 若 `supplier_qr` 解析为 `KIND_BAG`，抛出 `PRECONDITION_FAILED`（`fields.supplier_qr='existing_bag'`），提示归还/扫码上架。
  - 客户端显式传入的 `trace_code` 已是既有 `lab.bag` 时，抛出 `PRECONDITION_FAILED`（`fields.trace_code='duplicate'`）。
  - 旧版 Flutter 仍提交 `LABB:` 时也会被服务端拦截。
- 客户端修复（Flutter）：
  - `src/flutter/lib/features/unified/providers/inventory_providers.dart`：`ReceiptController.resolve()` 识别 `resolved.isBag` 后清空待入库选择与 `supplierQr`，设置 `EXISTING_BAG` 错误并提示走「归还」或「扫码上架」，不发 `receipt` 请求。
  - `src/flutter/lib/features/unified/models/inventory.dart`：`ResolvedCode.canReceipt` 排除已有袋。
  - `src/flutter/test/features/unified/receipt_flow_test.dart` 更新为拦截语义；SN 档案绑定测试改为真正使用 `kind: sn`。
- 后端测试（`src/odoo/addons/lab_workflow/tests/test_workflow_business.py`）新增：
  - `test_existing_bag_code_cannot_be_reused_for_a_new_receipt`
  - `test_existing_trace_code_cannot_create_a_second_bag`
- 隔离验证（WSL Ubuntu-22.04，脚本 `local/verify-odoo-bag-guard-20261218.sh`，使用 `dependencies/server/out` 离线载荷 + 独立 PostgreSQL 14，不连生产）：
  - 安装并升级 `lab_catalog 19.0.2.0.33`、`lab_team_web 19.0.1.4.2`、`lab_workflow 19.0.2.0.12`，均 installed；退出码 0，日志无 ERROR/CRITICAL/Traceback。
  - 两项新增守卫测试：**0 failed, 0 error(s) of 2 tests**。
- Flutter 全量：`flutter test --no-pub`（`src/flutter`）**650 passed / 5 skipped / 0 failed**，exit 0。
- 仓库检查：
  - `D:\msys64\ucrt64\bin\python.exe tools/repo_check.py`：**PASS 65 项 / 0 error**（仅既有 warning `known-payload-not-built`）。
  - `--verify-payloads`：**PASS 93 项 / 0 error**。
  - `tools/generate_routes.py --check`：180 条路由一致，exit 0。
  - `C:\Users\XIAOXINGCHN\AppData\Local\Python\bin\python.exe -m unittest discover -s maintenance/checks -p "test_*.py"`：**17 tests OK**，exit 0。
  - `git -c core.safecrlf=false diff --check`：exit 0。

## 剩余工作与阻塞

- **部署未授权**：生产仍是 `lab_team_web 19.0.1.4.1`、`lab_workflow 19.0.2.0.11`。上线需升级 `lab_team_web 19.0.1.4.2` 与 `lab_workflow 19.0.2.0.12`，并做真实账号时间显示验收；网关本轮无需改动。
- **客户端分发**：服务端升级后旧客户端已被拦截；新 Flutter 构建/发布尚未执行，需要用户确认版本策略后再编译三端候选包与发布 stable。
- **错误袋撤销 / 实物袋管理入口**：系统当前 `lab.bag` / `lab.operation` 禁止物理删除，网页「实物袋」页为只读（仅有查看/打印入口）。如需撤销 `TRC00000959/960/961`，应实现仅库存管理员可用的受控纠错/反向入库流程（校验无后续领用/归还、反向 `stock.move`、保留操作与追溯审计、作废而非删除），执行前需备份并获得本轮明确授权。未授权前未修改生产数据。
- 真实登录浏览器逐页核对、Odoo HttpCase 与真机验证未做。

## 依赖和产物

- 新源清单：
  - `maintenance/registry/source-server-bag-guard-tz-20261218.json`
  - `maintenance/registry/source-client-receipt-bag-guard-20261218.json`
- 未生成新客户端/EDA 成品；`releases/current`、`releases/history` 未改。
- 本地验证脚本：`local/verify-odoo-bag-guard-20261218.sh`（仅本机，Git 排除）。

## 生产状态和回滚

- 未连接生产写入、未部署、未提交/推送；生产数据与版本保持原状。
- 回滚源清单：`maintenance/registry/source-server-ibom-desktop-scroll-20261217.json`、`maintenance/registry/source-client-1.5.0-37-20261217.json`；旧清单和旧发布登记均未被覆盖。
