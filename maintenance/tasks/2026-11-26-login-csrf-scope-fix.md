# 任务：修复登录页 CSRF 400

- Status: done
- 目标：恢复未登录浏览器使用账号密码登录。
- 根因：深链检索代码误放在 `initNavDrawer`，`initialParams` 未定义使脚本在登录绑定前中断；无 CSRF 的原生登录表单被 Odoo 拒绝。
- 修复：移动到 `initWarehouse`；登录按钮在脚本绑定前不可提交；补 CSRF 隐藏字段。
- 验收：50 项路径测试、14 项入口测试、`node --check` 通过；正式域名 Chrome 控制台无异常，按钮启用，空提交被脚本拦截。
- 部署：`lab_team_web 19.0.1.3.4`，退出码 0、0 ERROR；备份 `/var/backups/lc-elc/20261126T132638Z-before-upgrade`。
- 未验证：真实账号登录、另一台电脑刷新后复测。
- 回滚：恢复备份中的旧 `lab_team_web` 源码并重启；不要使用 1.3.3。

[交接](../handoffs/2026-11-26-login-csrf-scope-fix.md)
