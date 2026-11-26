# 任务：Flutter 双源器件检索

- Status: done
- 目标：器件库和共用选料一次搜索同时查本地与立创，本地先显示，同 C 合卡；供应商失败不阻断本地。
- 验收：新增 17 项双源测试、现有全套 543 项通过、5 项跳过；`flutter analyze` 无 error/warning。
- 可修改：`clients/app/lib`、`clients/app/test` 与维护记录。
- 不变量：供应商库存只显示为立创商城库存；纯供应商卡不进入仅库存；查询不自动提交选料。
- 分支/基线：`feat/receipt-param-search`，`7bf6433`。
- 实施：模型与 API → 并行请求与代次保护 → 列表合并 → 共用建议选择 → 回归迁移。
- 测试：`flutter test test/features/unified/dual_source_catalog_test.dart` 17 项；全套 `flutter test --no-pub` 543 通过 / 5 跳过，exit 0；`flutter analyze` exit 1 但仅 130 条 info（无 error/warning），本次新增构造函数风格提示 4 条。
- 未验证：真实 Odoo 供应商端点、真实立创调用、真实设备网络/离线、三端安装包。
- 发布：已于 2026-11-26 构建并发布 `1.4.1+27` 三端 stable。

[交接](../handoffs/2026-11-25-flutter-dual-catalog-search.md)