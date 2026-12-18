# 任务：修复已有袋重复入库与网页时间显示

- Status: ready-for-human
- Category: bug

- 目标/用户场景：
  1. 手机上对借出/已有的实物袋做入库时，不得再生成新的追溯码与新袋，而应引导到「归还」或「扫码上架」。
  2. 网页端作业流水、袋详情、笔记、EDA 密钥等时间应按用户时区显示（如 UTC `04:46:38` → 北京时间 `12:46:38`）。
- 当前问题及复现方法：
  1. Flutter 入库页扫描已有 `LABB:` 袋时，`ReceiptController.resolve()` 把已有袋填入 `itemKey` / `location` / `supplierQr`，提交 `/lab/api/inventory/receipt` 时 `supplier_qr` 为 `LABB:<旧码>`；服务端 `_lab_receipt_once()` 未识别已有袋，按供应商二维码落库并新建 `lab.bag`，自动生成新的 `TRC...`。
  2. 生产只读查询确认：`TRC00000959` / `TRC00000960` / `TRC00000961` 均为 2026-12-18 直接入库新建袋（无 `pending_receipt_id`、无领用记录、库存仍在 R35/R34）；`TRC00000666`、`TRC00000832` 是 2026-11-21 正常入库并已整袋领出的旧袋。
  3. 网页 `workflow_core.js` 的 `fmtDateTime` / `fmtDate` 只做字符串截断，`workflow_config()` 未下发 `tz_offset_minutes`；`team.js` 笔记时间、`settings.js` 令牌时间也未做时区换算。
- 验收标准：
  1. 服务端 `/lab/api/inventory/receipt` 拒绝 `supplier_qr` 里的已有袋（`PRECONDITION_FAILED`，`fields.supplier_qr=existing_bag`），并拒绝重复的 `trace_code`（`fields.trace_code=duplicate`）；拒绝时零新袋、零库存移动。
  2. Flutter 入库页扫描已有袋后清空待入库选择、给出「归还 / 扫码上架」提示，不发送 `receipt` 请求。
  3. 网页所有 `LC.fmt.datetime` / `LC.fmt.date` 调用点按用户时区（未配置时回退浏览器本地时区）换算；`LC.fmt.date` 正确处理跨日，纯日期 `YYYY-MM-DD` 不平移。
  4. 旧客户端（仍会提交 `supplier_qr=LABB:...`）在服务端升级后同样被拦截。
- 允许修改目录/接口：
  - `src/odoo/addons/lab_workflow/models/lab_workflow_api.py`、`tests/test_workflow_business.py`、`__manifest__.py`
  - `src/odoo/addons/lab_team_web/controllers/common.py`、`static/src/js/workflow_core.js`、`static/src/js/team.js`、`static/src/js/pages/settings.js`、`tests/test_workflow_core.mjs`、`tests/test_p3_web_contract.py`
  - `src/flutter/lib/features/unified/providers/inventory_providers.dart`、`src/flutter/lib/features/unified/models/inventory.dart`、`src/flutter/test/features/unified/receipt_flow_test.dart`
  - 版本、源清单、任务/交接与状态文档。
  不修改旧发布包/旧 manifest/历史交接，不写生产数据，不提交、不推送。
- 业务不变量/依赖：
  - 实验室库存以 Odoo `stock.quant/move` 为权威；袋不物理删除，撤销需受控反向流程。
  - 只有扫描待入库袋或供应商码才可新建袋；已有袋必须走归还 / 扫码上架。
  - Odoo Datetime 存 UTC；网页显示按用户时区或浏览器本地时区换算。
- 负责人/协作者及分工：单人实施并验证。
- 分支/起始commit/源码manifest：`main` @ `fcf3821`；起始活动源清单为 `source-server-ibom-desktop-scroll-20261217.json` 与 `source-client-1.5.0-37-20261217.json`。
- 环境与凭据获取方式（只写位置，绝不写值）：本机 Node、`D:\msys64\ucrt64\bin\python.exe`、Flutter SDK；Odoo 验证使用本机 WSL Ubuntu-22.04 与 `dependencies/server/out` 离线载荷，不连接生产、不读取真实凭据。
- 实施步骤：
  1. `workflow_config()` 下发 `tz_offset_minutes`（未配置返回 `None`）；`workflow_core.js` 增加 UTC→展示时区换算并覆盖 `fmtDateTime` / `fmtDate`；修正 `team.js`、`settings.js`。
  2. 服务端入库接口拦截已有 `LABB:` 的 `supplier_qr` 与已存在的 `trace_code`。
  3. Flutter 入库控制器拦截已有袋扫描并清理选择；`ResolvedCode.canReceipt` 排除已有袋。
  4. 补 JS/Python/Flutter/Odoo 回归测试，升级版本、冻结新源清单并同步文档。
- 测试命令、实际结果与退出码：
  - `node src/odoo/addons/lab_team_web/tests/test_workflow_core.mjs`：22/22 passed，exit 0。
  - `D:\msys64\ucrt64\bin\python.exe -m unittest discover -s src/odoo/addons/lab_team_web/tests -p "test_*.py"`：Ran 286 tests，OK（skipped=4），exit 0。
  - `flutter test --no-pub`（`src/flutter`）：650 passed / 5 skipped / 0 failed，exit 0。
  - WSL 隔离 Odoo 19 + PostgreSQL 14（`local/verify-odoo-bag-guard-20261218.sh`）：`lab_catalog 19.0.2.0.33`、`lab_team_web 19.0.1.4.2`、`lab_workflow 19.0.2.0.12` 均 installed；安装、升级与 2 项守卫测试 0 failed / 0 error，exit 0。
  - `C:\Users\XIAOXINGCHN\AppData\Local\Python\bin\python.exe -m unittest discover -s maintenance/checks -p "test_*.py"`：17 tests OK，exit 0。
  - `D:\msys64\ucrt64\bin\python.exe tools/repo_check.py`：PASS 65 项 / 0 error；`--verify-payloads`：PASS 93 项 / 0 error；`tools/generate_routes.py --check`：180 条一致；`git -c core.safecrlf=false diff --check`：exit 0。
- 未验证项及风险：
  - 未部署生产，未在真实登录浏览器中核对时间显示；未重新构建/发布 Flutter 客户端包（旧客户端需等服务器升级后受服务端守卫保护）。
  - 三个错误新增袋的撤销尚未实现，网页「实物袋」页仍为只读；生产撤销需单独授权与备份。
- 发布文件、hash和回滚点：
  - 新源清单：`maintenance/registry/source-server-bag-guard-tz-20261218.json`、`maintenance/registry/source-client-receipt-bag-guard-20261218.json`（均已激活，旧清单保留）。
  - 未生成新客户端/EDA 成品，未覆盖 `releases/current` 或 `releases/history`。
  - 回滚源清单：`maintenance/registry/source-server-ibom-desktop-scroll-20261217.json`、`maintenance/registry/source-client-1.5.0-37-20261217.json`。

## 后续进展

- 2026-12-18：本轮修复已随生产 `lab_team_web 19.0.1.4.2` / `lab_workflow 19.0.2.0.12` 与客户端 `1.5.1+38` 上线；见[部署交接](../handoffs/2026-12-18-client-1.5.1-38-deploy.md)。错误袋撤销与网页实物袋写管理入口仍待实现/授权。
