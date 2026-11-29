# 任务：实现本地与立创联合检索

- Status: in-progress
- 目标：一次搜索查本地与立创，本地先显示，同 C 合卡；不同料保留独立。
- 验收：策划 `docs/requirements/NEXT_RELEASE_CATALOG_SEARCH_PLAN.md` 的 S01-S11。
- 可修改：`lab_catalog` 查询与分类接口、`lab_team_web` 检索和样式、Flutter 共用客户端。
- 不变量：供应商数量不进入实验室库存；检索不生成绑定，不选料，不创建 SN 或库存移动。
- 源码基线：`7bf6433`。候选模块版本 `lab_catalog 19.0.2.0.25`、`lab_team_web 19.0.1.3.2`。
- 实施：共享查询/合并规则 → 独立供应商端点 → 分类可见性 → Web 双源 UI → Flutter → 发布准备。
- 测试：纯规则 9 项、分类 4 项、Web 契约 4 项；现有立创解析 25、官方适配 23、入口契约 11 项通过；浏览器模拟双源通过。服务端与 Web 共 107 项通过；Flutter 全套 543 通过、5 跳过。
- 未验证：真实 Odoo ORM/HTTP 供应商端点、真实立创凭据调用、生产网络、三端实机与安装包、上游限流。
- 同规格「同类器件」归组和图片持久化试点仍按策划后续阶段，未在本次实现。
- 发布：服务端与 Web 已于 2026-11-26 部署到生产，公网网关放行 `supplier_search`；Flutter 三端未构建。源清单 `source-server-dual-search-20261126-r2.json` / `source-client-dual-catalog-search-20261126-r2.json`。
- 部署遗留：网关契约 `test_p3_gateway_contract.py` 仍有 2 条既有失败（equivalents 未公开放行、P3 API 清单与 admin 端点差异），本次未扩大范围。

[交接](../handoffs/2026-11-25-dual-source-catalog-search-implementation.md)