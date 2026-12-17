# 任务：补齐库存概览公网网关

- Status: ready-for-human
- Category: bug

- 目标：公网网关应精确转发库存概览主路径及根别名，沿用现有 Odoo 会话和角色检查。
- 复现：本地渲染网关，路由登记包含两个概览路径，渲染结果缺少相应的精确 location。
- 验收：两个 location 仅允许 GET/HEAD，路由交叉检查覆盖 Odoo 页面与渲染配置，仓库 CI 自动运行网关契约测试。
- 范围：网关模板、现有契约测试、CI、发布状态和源清单。生产网关发布需明确授权。
- 基线：`main` @ `64c122c`，起始 server 清单 `source-server-stock-overview-20261215.json`。
- 交付：[库存概览公网网关交接](../handoffs/2026-12-16-web-overview-gateway.md)。
