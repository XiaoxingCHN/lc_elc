# 维护交接：2026-11-26 双源检索生产部署

## 用户目标与边界

按“更新推送服务器”授权，把已实现并通过本地测试的联合检索推送到生产。只升级 `lab_catalog` 和 `lab_team_web`，同步公网网关精确放行新接口。未构建或发布 Flutter 三端成品。

## 当前权威源码和版本

源码基线 `7bf6433` 加本轮工作区改动；服务端冻结清单 `maintenance/registry/source-server-dual-search-20261126-r2.json`，客户端候选冻结 `maintenance/registry/source-client-dual-catalog-search-20261126-r2.json`。生产现为 `lab_catalog 19.0.2.0.25`、`lab_team_web 19.0.1.3.2`、`lab_workflow 19.0.2.0.5`。服务端部署时客户端 stable 为 `1.4.0+26`；随后已于同日发布 `1.4.1+27`。

## 已完成工作与实际证据

- Odoo 升级退出码 0，ERROR/CRITICAL/Traceback 0 行；服务 active，内网 `/web/login` 和 `/web/health` 均 200。
- 内网 `POST /lab/api/catalog/supplier_search` 返回 200，未登录请求到达 Odoo 并返回 Session Expired，证明路由和鉴权已生效。
- 公网首次 404 定位为网关白名单缺失。新建不可变 release `/var/lib/lc-elc-bore/releases/p3-public-20261126-dual`，`nginx -t` 通过并 reload；正式域名新接口返回 200（Session Expired），`/team` 与 `/team/login` 200。
- 公网静态脚本含 2 处 `SUPPLIER_ENDPOINT`，新前端资源已生效。
- 网关源模板与契约测试补入 `supplier_search`；`test_config_contract` 22 项、旧入口契约 19 项（7 跳过）通过。`test_p3_gateway_contract.py` 仍失败 2 条既有不一致：网关未公开 `/lab/api/catalog/equivalents`，以及 P3 API 清单缺少新增 admin 端点；本次未扩大公网面。
- 最终 `repo_check.py` PASS / 55 项 / 0 errors / 16 条既有载荷告警。

## 故障与恢复记录

- 首次升级在换代码后中止：部署包漏带 `odoo_restore.py`，归属校验导入失败。Odoo 因此从 2026-11-25 23:33 左右停到 2026-11-26 10:44 左右，约 11 小时；当时尚未执行 `-u`，无数据库升级或数据丢失。
- 补齐脚本后从头重跑，成功完成模块升级、启动和健康检查。
- **首选回滚数据**：`/var/backups/lc-elc/20261125T153327Z-before-upgrade`（旧模块源码与升级前 DB/filestore，135M）。
- 成功前第二份同规模备份：`/var/backups/lc-elc/20261126T024341Z-before-upgrade`；其 DB/filestore 仍是升级前数据，但模块源码目录已被第一次替换成新版本，**不可作为旧源码回滚点**。
- 网关回滚：把 `/etc/nginx/conf.d/lc-bore-public.conf` 恢复为 `/var/lib/lc-elc-bore/releases/p3-public-20261126-dual/rollback/lc-bore-public.conf.before`（SHA `41b42145a7fe63e8eeebdc72dc5ea42de8df911de678bc430ce74e3975fd45e7`），然后 `nginx -t && systemctl reload nginx`。旧 release `p3-public-20261118` 未改写。

## 剩余工作与阻塞

- 三端客户端后续已构建、签名并发布 `1.4.1+27`；详见[通道发布交接](2026-11-26-client-1.4.1-27-channel-release.md)。
- 尚无真实登录账号下的浏览器检索、双源合并、商城数量和分类交互证据；当前只验证到 Odoo 会话校验。
- 网关契约测试仍有两条既有失败：公网未放行 `/lab/api/catalog/equivalents`，以及 P3 API 清单与新增 admin 端点不一致；不是本次改动造成，未扩大公网面。
- 同规格“同类器件”归组与图片持久化未实施。Flutter 源码已接入，但三端包未构建。

## 依赖和产物

无新依赖。部署包 `/home/hbut/lc-deploy-dual-20261125`（2.0M）保留供审计；生产 release 与备份路径见上。

## 生产状态和回滚

Odoo、nginx、`lc-bore-public`、`lc-bore-netlify` 均 active，升级后日志 0 错误。数据回滚会回退备份之后的所有业务写入，必须另备当前数据并选择维护窗口；代码/网关回滚可单独执行。
