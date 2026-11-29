# 公网库存入口恢复 · 2026-11-25

## 现象与范围

正式域名的登录页和客户端更新清单返回 Cloudflare HTTP 530。内网 Odoo 登录页返回 200。SSH 可连，Odoo、PostgreSQL、Nginx 和 Cloudflared 的服务均在运行。Cloudflared 最近两小时反复记录连接超时和 TLS 相关错误，没有新的隧道连接注册。故障定位到公网隧道，未确认最初断连的上游原因。

## 恢复与证据

按用户授权仅重启 `cloudflared`。发起重启的远程检查先超时，随后通过独立查询确认 Connector 自当地时间 00:55:14 重新运行，有 2 条 HTTP/2 连接注册。Odoo 主进程 PID 一致，Nginx 和 Odoo 服务继续运行。本次没有改配置、升级模块或写入业务数据。

| 检查 | 结果 |
| --- | --- |
| 公网 `/team/login` | 200 |
| 公网 `/team/lab/locations` | 匿名请求 303 跳转登录 |
| 公网 EDA 引导接口 | HTTP 200，缺密钥时返回 `MISSING_TOKEN` |
| 公网三端 stable | HTTP 200，Ed25519 签名均通过，`1.4.0+26` |
| 内网 Odoo `/web/health` | 200。公网 `/web/health` 未在白名单，返回 404 |

本轮从公网和内网核对服务入口。生产账号登录后操作、客户端实际下载、打印及库存写入未执行。若同样故障复现，先比对内网健康和公网状态，再查看 Connector 是否仍有注册连接。 [当前生产状态](../../docs/operations/CURRENT_STATE.md)
