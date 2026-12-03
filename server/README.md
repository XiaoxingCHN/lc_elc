# Odoo 服务端维护入口

## 当前服务

正式入口 `https://team.l-creation.club`（Cloudflare Tunnel → nginx `127.0.0.1:18443` → Odoo `8069`）。

| 模块 | 版本 |
|---|---|
| lab_workflow | 19.0.2.0.9 |
| lab_team_web | 19.0.1.3.7（源码 19.0.1.3.8，未部署） |
| lab_eda | 19.0.1.0.5 |
| lab_catalog | 19.0.2.0.26 |
| lab_inventory | 19.0.1.1.2 |
| lab_theme | 19.0.1.0.2 |
| lab_site | 19.0.1.0.0 |

客户端 stable 为 `1.4.4+30`（三端），EDA 插件 `4.4.2`。版本矩阵、备份路径与未验证项见
[运维状态](../docs/operations/CURRENT_STATE.md)。历史上线记录已归档进 TOMC 记忆。

## 源码与部署

- 唯一源码：`server/ubuntu22.04/odoo_addons/`
- 运维脚本与本目录同级：`install_offline.sh`、`upgrade_modules.sh`、`odoo_backup.py`、`odoo_restore.py`
- 网关：`server/ubuntu22.04/bore/`（nginx 精确 location 白名单 + 渲染脚本 + 契约测试）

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
