# 维护交接：立创开放平台密钥池网页 404 修复（2026-12-20）

## 用户目标与已确认边界

- 用户在网页「立创开放平台密钥」页看到 `接口不可用（404），请联系管理员。`
  要求直接定位并修复。只补公网网关与契约测试，不改密钥模型/业务逻辑，
  不读取或写入真实密钥，不提交、不推送。

## 当前权威源码、分支和版本

- 仓库 `F:\lc_elc`，`main` @ `07e5553`；本地未提交改动仅网关模板、网关契约测试、活动源指针与新快照。
- 活动 server 源清单：`maintenance/registry/source-server-lcsc-key-gateway-20261220-v3.json`（已 `--activate`；v3 含最终 README 文档同步）。
- 生产 Odoo 模块版本不变：`lab_team_web 19.0.1.5.0`、`lab_workflow 19.0.3.0.0`、
  `lab_catalog 19.0.2.0.33`、`lab_eda 19.0.1.0.7`、`lab_inventory 19.0.1.1.3`；
  客户端 stable 不变：`2.0.0+39`。

## 已完成工作与实际证据

- 根因：前端 `lab_team_web/static/src/js/pages/settings.js` 调用 `lcscKeys` /
  `lcscKeyCreate` / `lcscKeyToggle` / `lcscKeyRemove` / `lcscKeyReset`，映射到
  `/lab/api/lcsc/keys`、`/lab/api/lcsc/key_{create,toggle,remove,reset}`；后端
  `lab_catalog/controllers/catalog_api.py` 已注册这 5 条 `POST` `auth='user'` JSON-RPC
  路由；但公网网关模板与生产 `p3-public-20261220-v5/gateway.conf` 均未登记，请求落入
  `location / { return 404; }`。修复前公网 `POST /lab/api/lcsc/keys` 实测返回 `404 146`。
- 修改 `deploy/ubuntu22.04/bore/nginx/bore-public-allowlist.conf.template`：在目录 API
  区块后增加 5 条**精确** `location =`，全部 `limit_except POST { deny all; }` +
  `proxy_pass @UPSTREAM@` + `include bore-proxy-headers.conf;`，无通配/前缀 `location`、
  无 `add_header`。角色边界仍由 `lab_catalog` 模型层校验，任何响应都不含 `secret_key`。
- 修改 `deploy/ubuntu22.04/bore/tests/test_p3_gateway_contract.py`：新增 `P3_LCSC_KEY_PATHS`
  （5 条）、精确 POST 断言、`catalog_api.py` 实际路由交叉核对（`test_lcsc_key_paths_match_catalog_controller`）、
  渲染后保留断言，并把 5 条纳入真 nginx 上游到达测试。
- 本地测试：`deploy/ubuntu22.04/bore` 下 `python -m unittest tests.test_p3_gateway_contract`
  = 40 项（13 跳过，27 通过）；另跑 `test_config_contract`、`test_public_gateway_render`、
  `test_legacy_action_gateway_contract` 共 90 项（20 跳过，70 通过），全部 exit 0。
- 生产网关：渲染新 release
  `/var/lib/lc-elc-bore/releases/p3-public-20261220-v5-lcsc/gateway.conf`
  （40,348 B，SHA-256 `9f98bc8b6f569827c16b2d803fc4b43f40cf2e85629738e02fd30e730a051219`，
  179 个精确 `location =` + 2 条正则，较旧版多 5 条）；`nginx -t` 通过后切换
  `/etc/nginx/conf.d/lc-bore-public.conf` 并 `systemctl reload nginx`；
  切换前 include 备份 `/etc/nginx/conf.d/lc-bore-public.conf.bak-20261220-v5-lcsc`
  （指向旧 release `p3-public-20261220-v5`，旧 release 目录保留未动）。
- 公网核验：5 条 `lcsc` 端点匿名 `POST` 均返回 `200` + Odoo 会话过期 JSON-RPC 错误
  （Odoo `SessionExpiredException`，说明网关已转发到 Odoo 而非 nginx 404）；
  `/team` 200、`/lab/workbench` 303、`POST /lab/api/catalog/search` 200；`odoo` / `nginx` /
  `cloudflared` 均 active。真实管理员登录后的密钥读写 UI 未在本轮逐项点验。

## 剩余工作与阻塞

- 真实管理员账号在生产 `/team/lab/settings` 逐项验证：列表、添加、启停、删除、重置超限、
  非管理员 403 与 SecretKey 不回显。
- 当前生产网关为修复临时 release `p3-public-20261220-v5-lcsc`；下次正式发布应以含
  `lcsc` 5 条规则的模板重新渲染并登记。未纳入本轮：EDA 真实宿主验收、iPad 真机、
  三端真机覆盖安装、生产完整业务链路、`TRC00000959/960/961` 数据修正。

## 依赖和产物

- 源清单 `maintenance/registry/source-server-lcsc-key-gateway-20261220-v3.json` 已激活；
  旧源清单、旧 manifest 与历史交接未改写。
- 本轮无新发布包/客户端包/EDA 包，仅网关模板与契约测试改动。

## 生产状态和回滚

- 已按用户授权修改生产 nginx 网关并 reload：`odoo`/`nginx`/`cloudflared` active，
  公网 `/team` 200、5 条 `lcsc` 路由可达。
- 回滚：将 `/etc/nginx/conf.d/lc-bore-public.conf` 恢复为
  `/etc/nginx/conf.d/lc-bore-public.conf.bak-20261220-v5-lcsc`
  （或直接写回 `include /var/lib/lc-elc-bore/releases/p3-public-20261220-v5/gateway.conf;`），
  执行 `nginx -t && systemctl reload nginx`。回滚会使网页密钥池重新 404。
