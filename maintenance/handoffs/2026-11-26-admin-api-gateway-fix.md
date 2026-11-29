# 维护交接：2026-11-26 账号管理接口公网 404 修复

## 现象与证据

`/lab/settings` 管理页点击创建账号，页面显示“接口不可用 (404)”。nginx 日志记录 `POST /lab/api/admin/user_create` 404，而内网 `127.0.0.1:8069` 同路径返回 200（Session Expired，说明路由和鉴权存在）。四个账号维护接口在公网全部 404、内网全部 200。

## 根因

公网 bore 网关 release `p3-public-20261126-dual` 只放行了旧页面使用的 inventory/EDA/LCSC 端点，未登记后来新增的四个 `/lab/api/admin/*` 管理端点。后端 Odoo 控制器和权限校验正常，请求在网关就被拒绝。这是网关白名单与已实现路由的漂移，和 Odoo 服务或账号密码无关。

## 修复与部署

- 网关源码模板和契约清单精确加入四条 POST：`user_create`、`user_set_password`、`user_toggle_active`、`user_set_system_group`；未使用前缀通配。
- 新建不可变 release `/var/lib/lc-elc-bore/releases/p3-public-20261126-admin`，`nginx -t` 通过并 reload。
- include 文件 `/etc/nginx/conf.d/lc-bore-public.conf` 从 `p3-public-20261126-dual` 切到新 release；回滚副本 `/var/lib/lc-elc-bore/releases/p3-public-20261126-admin/rollback/lc-bore-public.conf.before`。
- include SHA-256 前 `d14aed23c676494be4078f6939536820c58ad412794c0350d0c99db0baf4a630`，后 `91ae3b98eed0b7c1432b45784b1709f51dfb214d94e005d298fbf7280437acc3`。
- 正式域名四个路径均返回 200（未登录为 Odoo Session Expired），nginx/odoo active，nginx 日志 0 error。
- 脚本末尾的本机 18443 curl 返回 000/56，这是该回环端口不响应本机直连的既有现象；外部正式域名验证通过。

## 测试

`test_p3_gateway_contract.py` 34 项中仍有 1 条既有失败：公网未放行 `/lab/api/catalog/equivalents`；与本次账号接口无关。`test_config_contract.py` 22 项通过。模板与 API 清单数量更新为 28 条。管理页仍需管理员账号在浏览器实际创建或改密一次，才能完成业务级验收。

## 回滚

恢复 `/etc/nginx/conf.d/lc-bore-public.conf` 为 rollback 副本并 `nginx -t && systemctl reload nginx`。旧 release `p3-public-20261126-dual` 未改写，可立即切回。该操作不涉及 Odoo 数据库。
