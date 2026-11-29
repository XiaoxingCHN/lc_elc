# 维护交接：2026-11-26 登录 CSRF 400 根因与修复

## 现象与证据

另一台电脑打开 `/login?next=%2Flab%2Fsettings` 后，登录得到“Bad Request / Session expired (invalid CSRF token)”。nginx 日志显示 2026-11-26 14:17:32–14:18:54 共 5 次 `POST /login` 均 400，UA 为 Firefox 和 Edge；正常电脑已登录，所以未经过登录表单，显示正常。

## 根因

浏览器控制台在 `team.js` 报 `Uncaught ReferenceError: initialParams is not defined`。双源检索的“带 q 深链启动一次”代码误放进 `initNavDrawer()`，而 `initialParams` 只在 `initWarehouse()` 中定义。`initNavDrawer()` 在 `init()` 中先于 `initLogin()` 执行，异常使登录处理器没有绑定，表单退回原生 POST；登录模板又没有 CSRF 隐藏字段，路由因此返回 400。

这不是 Odoo 会话自然过期，也不是新供应商接口故障。`lab_team_web 19.0.1.3.2` 起已经携带该缺陷。

## 修复与部署

- `initialParams` 深链块移回 `initWarehouse()` 作用域；新增静态回归测试，禁止 `initNavDrawer` 引用仓库作用域变量。
- 登录表单补 CSRF 隐藏字段；登录按钮初始为 `type="button" disabled`，只有 `team.js` 成功绑定 submit 处理器后才改为可提交。脚本慢/失败时不再产生必然 400 的原生 POST。
- 中间版本 `19.0.1.3.3` 已短暂部署，但当时脚本仍抛异常，按钮保持禁用；由 `19.0.1.3.4` 取代。生产当前为 `19.0.1.3.4`。
- 覆盖升级退出码 0，ERROR/CRITICAL/Traceback 0 行，Odoo active，`/web/login` 200。升级前备份 `/var/backups/lc-elc/20261126T132638Z-before-upgrade`；前一次备份 `/var/backups/lc-elc/20261126T062522Z-before-upgrade` 保留。
- Chrome 正式域名实测：JavaScript 启用时按钮变成 `type="submit"`、可用、文字“登录”，控制台无异常。静态 HTML 在脚本执行前保持禁用并提供 noscript 提示。

## 测试

`test_paths.py` 50 项、`test_entry_contract.py` 14 项通过；`node --check team.js` 通过；路由 117 条一致。新增测试覆盖登录 CSRF 字段、脚本接管前不可提交，以及 `initNavDrawer` 不得引用 `initialParams`。

## 剩余工作与阻塞

未使用真实账号完成一次浏览器登录；未在另一台电脑复测（需要其刷新页面清除旧缓存）。已登录用户不需要重新登录，但所有用户刷新页面后会加载 19.0.1.3.4 的脚本。

## 回滚

若要回退 `lab_team_web`，备份中有升级前源码和 DB/filestore；只回滚代码可从 `/var/backups/lc-elc/20261126T132638Z-before-upgrade/module-source-before-upgrade/lab_team_web` 恢复并重启。不可把 19.0.1.3.3 当作可用版本。