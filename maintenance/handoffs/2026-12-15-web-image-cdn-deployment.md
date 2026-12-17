# 维护交接：2026-12-15 网页器件图片短期修复部署

## 用户目标与已确认边界

手机端有器件图片、网页端长期无图。用户确认先做短期方案，并在 2026-12-15 明确授权生产部署：
网页图片优先直连白名单 CDN，失败后回退既有 `/lab/api/asset` 代理，再失败才显示原占位。
本轮只部署已实现的 `lab_team_web`、`lab_catalog` 与网关 CSP，不改手机端、项目模块、旧发布包、
旧 manifest 或历史交接；不放宽 `_is_blocked_ip` 或代理白名单；不提交、不推送。

## 当前权威源码、分支和版本

- 仓库：`main` @ `64c122c`；相对 `origin/main`（`914a849`）领先 22 个提交，尚未推送。
  工作区包含 2026-12-15 文档同步、图片修复源码与部署记录，均未提交。
- 生产已运行：`lab_workflow 19.0.2.0.10`、`lab_team_web 19.0.1.3.9`、
  `lab_eda 19.0.1.0.6`、`lab_catalog 19.0.2.0.31`，`ir_module_module` 均为 installed。
- 生产网关：`/var/lib/lc-elc-bore/releases/p3-public-20261215-v1`，148 个精确 `location =`。
- 当前 active server 源清单：
  `maintenance/registry/source-server-image-cdn-deployed-20261215.json`（329 文件，
  `tree_sha256=5456b66fcfdd0220499b00d38a6b8d079cbc33ca9e9b5689bfd039b7158d2f7c`）。
- 客户端 stable 仍为 `1.4.10+36`；EDA 插件仍为 `4.6.0`，未在本轮改变。

## 已完成工作与实际证据

### 1. Odoo 模块升级

授权后使用服务器既有升级脚本：

```sh
/home/hbut/lc-deploy-teamweb-20261203/upgrade_modules.sh \
  --code-dir /home/hbut/lc-deploy-image-20261215/modules \
  --modules lab_catalog,lab_team_web
```

结果：

- `lab_catalog 19.0.2.0.30 → 19.0.2.0.31`、`lab_team_web 19.0.1.3.8 → 19.0.1.3.9` 升级成功，
  退出码 0。
- 升级日志 `ERROR/CRITICAL/Traceback` 行数 0；`odoo.service` active；`/web/login` HTTP 200。
- 部署后模块源码与部署源包逐文件一致：`lab_team_web` 69/69、`lab_catalog` 52/52。
- QWeb 视图数据库字段确认包含 `data-proxy-src`；升级后 Odoo journal 0 条
  `ERROR/CRITICAL/Traceback`。

升级前备份：

- `/var/backups/lc-elc/20261215T101441Z-before-upgrade`
- `db.dump`：124,881,974 B，SHA256
  `ff94ad307b5ff5cc020af38d0f0f59bad033378db90452445797c8ce1b8baa720`
- `filestore.tar.gz`：20,639,111 B，SHA256
  `b9af501241932c8568849ab0af84d021bd279b1611a80b706807cb2234129344`
- 旧模块源码：备份目录下 `module-source-before-upgrade/{lab_catalog,lab_team_web}`

### 2. 网关 CSP 切换

- 新 release `p3-public-20261215-v1` 只把 CSP `img-src` 扩为
  `'self' data: https://alimg.szlcsc.com https://atta.szlcsc.com`；`script-src` /
  `connect-src` 保持 `'self'`。
- `gateway.conf` SHA256：
  `0240fde98f4e7fedaa6ace0818204d6ecf6aa5e378aeee6469620bbefe7fb51b`；headers 文件与旧
  release 一致。
- 切换前 include 备份：`/etc/nginx/conf.d/lc-bore-public.conf.bak-20261215`；
  `nginx -t` 通过，`systemctl reload nginx` 成功；`odoo`、`nginx`、`cloudflared` 均 active。

### 3. 公网与真实资源验证

| 检查 | 结果 |
| --- | --- |
| 公网 `https://team.l-creation.club/team` | HTTP 200，响应 CSP 含两个精确图片 CDN |
| 公网 `team.js` | HTTP 200，包含两个 CDN 主机与 `data-proxy-src` |
| 用户网络直连真实 `alimg.szlcsc.com` 图片 URL | HTTP 200，`image/jpeg` |
| 服务器回环 `https://127.0.0.1:18443/team`（Host 为正式域名） | HTTP 200，CSP 生效 |
| 数据库 `atta.szlcsc.com` 实际样本 | 未找到；仅完成 CSP/JS 契约验证，未做真实 URL 访问 |

本地验证保持原结果：网页纯 Python 232 项（228 通过 / 4 个 Odoo 用例跳过）、器件库图片契约
4 项、网关 CSP 契约 23 项通过；两个 JS 文件通过 Node v24.13.0 语法检查。

## 剩余工作与阻塞

1. 用真实账号登录生产，在浏览器逐页验收器件列表、详情、动态检索与统一器件库图片；如可模拟
   直连失败，确认只回退一次 `/lab/api/asset`，代理仍失败时显示原占位，控制台无 CSP/脚本错误。
2. 有 Odoo 19/PostgreSQL 环境后补跑相关 HttpCase。
3. 根治仍是修正服务器 DNS/代理 fake-ip 规则，避免 `198.18.0.0/15` 被资源代理拒绝；不得放宽
   `_is_blocked_ip`。短期方案生效后，代理回退仍可能 403。
4. 补 `atta.szlcsc.com` 实际图片 URL 样本验证。

## 依赖和产物

- 无新增运行依赖或二进制发布包。
- 部署源为本地暂存包 `local/deploy-image-20261215/bundle.tar.gz`（Git 忽略），SHA256
  `61cb8f5bead8ddd875ea2f9dd843e0433e278dfed982f2bed6076ebdfdd89489`；服务器暂存目录
  `/home/hbut/lc-deploy-image-20261215`。
- 新增部署后 server 源清单
  `maintenance/registry/source-server-image-cdn-deployed-20261215.json` 并切换 active pointer；
  旧源清单、旧 manifest 与 artifact/client-update 登记未改写。
- 生产凭据由用户当轮授权提供，仅用于本次部署，不写入仓库或日志。

## 生产状态和回滚

- 用户明确授权部署后，生产已执行模块升级、网关切换与 nginx reload；未提交或推送 Git。
- Odoo 回滚：使用 `/var/backups/lc-elc/20261215T101441Z-before-upgrade` 中的数据库、filestore
  与旧模块源码，在维护窗口内按既有恢复流程处理；恢复会回退备份后全部业务写入。
- 网关回滚：把 `/etc/nginx/conf.d/lc-bore-public.conf` 恢复为
  `/etc/nginx/conf.d/lc-bore-public.conf.bak-20261215`（指向旧 release
  `p3-public-20261203-v1`），执行 `nginx -t && systemctl reload nginx`；当前未执行回滚。
