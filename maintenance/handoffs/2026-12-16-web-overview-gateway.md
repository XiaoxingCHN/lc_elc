# 维护交接：库存概览公网网关

## 目标和发布状态

为 `/team/lab/overview` 和 `/lab/overview` 增加仅允许 GET/HEAD 的精确代理规则。页面权限继续由 Odoo 会话和角色判断。

2026-12-15 的模块升级脚本以 `lab_team_web 19.0.1.3.11`、`lab_catalog 19.0.2.0.32` 为目标，退出码 0，日志统计 0 条 ERROR/CRITICAL/Traceback，Odoo 恢复 active，回环 `/web/login` 返回 200。2026-12-16 独立核对生产 124 个模块文件，全部符合部署包哈希。原模块升级备份为 `/var/backups/lc-elc/20261215T134419Z-before-upgrade`。

## 源码与验证

- `main` @ `64c122c`。网关改动冻结在 [source-server-overview-gateway-20261216.json](../registry/source-server-overview-gateway-20261216.json)，332 个文件，`tree_sha256=46986fd4aa8a1b369af8e9e63979c6c785b21fb4252f7d638e6b7d78dc04da61`。
- CI 执行 `python -m unittest discover -s server/ubuntu22.04/bore/tests -p test_p3_gateway_contract.py -k P3AllowlistTextTest -k P3GatewayRenderTest -k test_page_paths_match_web_controllers -v`。17 项通过，退出码 0，覆盖 Odoo 路由与模板对应、精确路径、方法限制及两个渲染器。
- 同一测试文件全量执行共 35 项。21 项通过，13 项真实 Nginx 用例因无可用运行时跳过，1 项既有失败，退出码 1。失败涉及 Odoo 已实现、网关尚未登记的 `POST /lab/api/inventory/pending/enter`，写入口已登记为独立缺口。

## 发布与验收

- 生产已切换到 `p3-public-20261216-overview-v2`。配置 SHA256 为 `495d8ff372a33a21134388823b99b24f923c38a84604f29c6da2f39e2fa4eba4`。
- 第一次切换时立即探测仍为 404，脚本恢复旧配置并确认首页 200。第二次待新 worker 接管后，回环与公网 `/team` 均为 200，两个概览路径均返回 303，登录地址和 `next` 参数分别正确。`nginx -t` 通过，Nginx、Odoo、Cloudflare Tunnel 服务均为 active。
- 回滚 include 为 `/etc/nginx/conf.d/lc-bore-public.conf.bak-20261216-overview-v2`，指向旧的 `p3-public-20261215-v1`。恢复 include 后需验证配置再重载。
- 已用真实会话从「仓库」点击库存概览，再验证规范地址，两个公网入口均显示相同的五项统计、前五个仓位和十个器件。真实检索从 8 条有库存扩展到 32 条，启用「只看有库存」后返回 8 条。独立 SQL 只读查询确认四个模块为 installed。Odoo HttpCase 与供应商合并仍待验证。
