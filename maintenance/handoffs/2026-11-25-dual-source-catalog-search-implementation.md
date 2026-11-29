# 维护交接：2026-11-25 双源检索实现

## 用户目标与已确认边界

一次搜索同时查实验室和立创，本地先显示，同 C 合卡，不同料号保留独立身份。供应商数量不是实验室库存；检索不建绑定、不选料、不改库存。

## 当前权威源码、分支和版本

分支 `feat/receipt-param-search`，基线 `7bf6433`。候选模块 `lab_catalog 19.0.2.0.25`、`lab_team_web 19.0.1.3.2`。生产仍是 `19.0.2.0.23` / `19.0.1.3.1`，本轮未部署。

## 已完成工作与证据

- 新增 `tools/catalog_search.py`：查询类型、SMT/候选卡片、同 C 合并及仅库存规则。
- 新增 `/lab/api/catalog/supplier_search`：C 号走官方 SMT，型号/关键词走立创候选；异常和超时返回独立 `unavailable`，不触碰库存。
- Web 同时发两路请求，本地先画；供应商返回后按 C 号重绘。独立立创卡标为「实验室无库存」，页头分列「实验室 N 件 · 立创另有 M 件」，空结果等待两源完成。
- 分类导航通过共享白名单取电子元器件子树，API 与 Web 复用同一规则，PG ID 和旧深链不变。
- 新增共享规则 9 项、分类 4 项、Web 契约 4 项测试；本轮相关服务端与 Web 共 107 项通过。现有立创解析 25 项、官方适配 23 项、参数检索 8 项、入口契约 11 项通过。Chrome headless 用模拟双源响应验证了本地 2 件与独立立创 1 件的合并、来源标签、分开计数和截图。
- 路由登记 117 条，`generate_routes.py --check` 通过。`test_paths.py` 50 项、`test_manifest_hook.py` 2 项、`test_http_sanitize.py` 8 项通过。
- **现有失败与本次无关**：`test_p3_web_contract.py` 报 `settings.js` 使用 `.innerHTML`；`test_p3_ui_consistency.py` 报 `workflow_inventory.xml` 表头缺 `scope="col"`。两个文件均未在本次修改。`test_legacy_entries.py` 需要 Odoo 运行时，本机直接运行被 SkipTest 标记。最终 `repo_check.py` 为 53 项通过、0 代码错误，2 条 `frozen-source` 待发布前刷新清单；16 条既有载荷告警不变。

- Flutter 共用源码完成：新增 17 项双源测试，全套 543 通过、5 跳过，`analyze` 无 error/warning。详见 [Flutter 交接](2026-11-25-flutter-dual-catalog-search.md)。

## 剩余工作与阻塞

- 真实 Odoo ORM/HTTP 端点未运行；当前机器无 Odoo 运行时。
- 真实立创凭据与生产出口未在本次实现中调用。SMT 的 `componentId` 不用于生成商城链接。
- 仓库检查 53 项通过后因活动源清单未刷新而报 `frozen-source`，属发布前待冻结，不是代码测试失败。

## 依赖和产物

无需新依赖。供应商查询沿用现有 `lab.lcsc.key` 密钥池与环境变量回退。发布前需冻结新源清单，旧清单不可改写。

## 生产状态和回滚

生产无变更。部署需单独授权；建议先备份模块与数据库/filestore，再更新两个模块。回退沿用旧模块版本，新路由不被旧客户端调用即可安全回滚。