# Odoo 服务端维护入口

## 当前服务

正式入口 `https://team.l-creation.club`（Cloudflare Tunnel → nginx `127.0.0.1:18443` → Odoo `8069`）。

| 模块 | 生产已记录版本 |
|---|---|
| lab_workflow | 19.0.3.0.0 |
| lab_team_web | 19.0.1.5.0 |
| lab_eda | 19.0.1.0.7 |
| lab_catalog | 19.0.2.0.33 |
| lab_inventory | 19.0.1.1.3 |
| lab_theme | 19.0.1.0.2 |
| lab_site | 19.0.1.0.0 |

2026-12-20 已部署 V5：`lab_team_web 19.0.1.4.2 → 19.0.1.5.0` 与
`lab_workflow 19.0.2.0.12 → 19.0.3.0.0`；升级前备份 `/var/backups/lc-elc/20261220T083627Z-before-upgrade`；
公网网关先切换 `/var/lib/lc-elc-bore/releases/p3-public-20261220-v5`，随后为补齐
`/lab/api/lcsc/*` 5 条密钥接口切到 `p3-public-20261220-v5-lcsc`；旧 include 备份
`/etc/nginx/conf.d/lc-bore-public.conf.bak-20261220-v5`。三端客户端 stable 已切到 `2.0.0+39`，
旧指针备份 `/var/backups/lc-elc/client-stable-before-2.0.0-39-20261220`。EDA 5.0.0 仅本地候选、未分发。

2026-12-18 历史：已部署 `lab_team_web 19.0.1.4.1 → 19.0.1.4.2` 与
`lab_workflow 19.0.2.0.11 → 19.0.2.0.12`，升级前备份
`/var/backups/lc-elc/20261218T072104Z-before-upgrade`；公网网关保持
`p3-public-20261217-build37`。三端客户端 stable 已切到 `1.5.1+38`，旧指针备份
`/var/backups/lc-elc/client-stable-before-1.5.1-38-20261218`。

2026-12-15 已部署 `lab_catalog 19.0.2.0.31`、网页图片短期的精确 HTTPS CDN 直连/单次代理回退，
以及含图片白名单的网关 `p3-public-20261215-v1`。同日随后将 `lab_team_web`
`19.0.1.3.9 → 19.0.1.3.10` 部署生产，增加网页外壳与器件卡片网格自适应；
升级前备份为 `/var/backups/lc-elc/20261215T120600Z-before-upgrade`。

后续两模块升级脚本已执行成功。新增库存概览、桌面冻结检索栏与两阶段检索。
概览公网网关规则已发布，匿名跳转及真实账号页面均已验证。

客户端 stable 为 `2.0.0+39`（三端），EDA 插件正式分发 `4.6.0`、候选 `5.0.0`。版本矩阵、备份路径与未验证项见
[运维状态](../docs/operations/CURRENT_STATE.md)。历史上线记录已归档进 TOMC 记忆。

`lab_catalog 19.0.2.0.33`（自 `.31` 起）的抓取链路以官方 SMT 资料优先；缺少图片或数据手册的条目由
5 分钟后台 cron 非阻塞补全，失败最多尝试 5 次，不把供应商数量混入实验室库存。

## 源码与部署

- 唯一源码：`src/odoo/addons/`
- 运维脚本位于 `deploy/ubuntu22.04/`：`install_offline.sh`、`upgrade_modules.sh`、`odoo_backup.py`、`odoo_restore.py`。
- 用 `python tools/prepare_server_package.py --source-manifest <server清单> --output local/staging/<新目录>` 组装暂存包。
- 网关：`deploy/ubuntu22.04/bore/`（nginx 精确 location 白名单 + 渲染脚本 + 契约测试）

| 网页入口 | 页面和模板 | 数据与业务 |
| --- | --- | --- |
| 库存概览 | [pages.py](../src/odoo/addons/lab_team_web/controllers/pages.py)、[pages.xml](../src/odoo/addons/lab_team_web/views/pages.xml) | 统一器件目录、实验室库存与库位汇总 |
| 器件库、器件详情 | 同上 | [lab_catalog](../src/odoo/addons/lab_catalog/) 负责目录、检索与资料 |
| 库位、实物袋、入库、领用、归还、标签 | [workflow_pages.py](../src/odoo/addons/lab_team_web/controllers/workflow_pages.py)、[作业模板](../src/odoo/addons/lab_team_web/views/) | [lab_workflow](../src/odoo/addons/lab_workflow/) 与 [lab_inventory](../src/odoo/addons/lab_inventory/) |
| 公网转发 | [精确路由模板](ubuntu22.04/bore/nginx/bore-public-allowlist.conf.template) | 路径和方法限制在网关，会话和角色验证在 Odoo |

## 部署要点

```sh
upgrade_modules.sh --code-dir <dir> --modules <modules>
```

备份 → 停服 → 换码 → `-u` → 健康检查 → 启动。旧源码保存在
`module-backup/module-source-before-upgrade/<模块>`。

- **新增模型文件时必须递增 `__manifest__.py` 版本**，否则 `-u` 不会建表。
- 升级后核对：0 条 ERROR/CRITICAL/Traceback、`odoo.service` active、新表存在。
- 旧模块目录不要改名成 `.pre-upgrade-*` 留在 addons 根——Odoo 19 会把它当非法模块名扫描，
  导致升级失败。

详细流程见[服务器维护](../docs/operations/SERVER.md)与[发布流程](../docs/development/RELEASE.md)。
