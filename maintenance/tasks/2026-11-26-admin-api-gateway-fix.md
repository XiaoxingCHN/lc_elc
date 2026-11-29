# 任务：修复账号管理接口公网 404

- Status: done
- 目标：管理页创建账号、改密、停用和系统管理员操作不再被公网网关 404 拒绝。
- 根因：Odoo 控制器存在；公网 bore 网关白名单未登记四个 `/lab/api/admin/*` 精确 POST。
- 修复：源码模板与契约清单加入四条路径；生产新建 release `p3-public-20261126-admin`，nginx 校验并 reload。
- 测试：`test_config_contract.py` 22 项通过；网关契约 34 项仅剩既有的 `equivalents` 未公开差异；正式域名四个接口均 200（未登录到达 Odoo 会话校验）。
- 未验证：管理员真实登录后创建账号/改密页面操作。
- 回滚：恢复 include 的 `rollback/lc-bore-public.conf.before` 并 reload。

[交接](../handoffs/2026-11-26-admin-api-gateway-fix.md)
