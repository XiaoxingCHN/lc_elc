# 任务：立创开放平台密钥池公网 404 修复

- Status: done
- 目标/用户场景：网页设置页「立创开放平台密钥」报 `接口不可用（404），请联系管理员。`
- 当前问题及复现方法：公网 `POST https://team.l-creation.club/lab/api/lcsc/keys` 返回
  nginx 404（146 字节）；后端 `lab_catalog` 已注册 5 条 JSON-RPC 路由，网关白名单漏登记。
- 验收标准：5 条 `lcsc` 路由以精确 POST 加入模板；契约测试通过；生产网关渲染、
  `nginx -t`、reload 后公网请求到达 Odoo（匿名会话过期而非 404）；既有端点不回归。
- 允许修改目录/接口：`deploy/ubuntu22.04/bore/nginx/bore-public-allowlist.conf.template`、
  `deploy/ubuntu22.04/bore/tests/test_p3_gateway_contract.py`、`maintenance/registry/`、
  `maintenance/handoffs/`、`maintenance/tasks/`、`docs/operations/`。
- 业务不变量/依赖：密钥所有读写仍由 `lab_catalog` 模型层校验管理员权限；任何响应不回显
  `secret_key`；网关只做路径与方法白名单，不做角色判断。
- 负责人/协作者及分工：主代理负责定位、改模板与测试、部署与验收。
- 分支/起始commit/源码manifest：`main` @ `07e5553`；修复后 server 源清单
  `source-server-lcsc-key-gateway-20261220-v3.json`。
- 环境与凭据获取方式（只写位置，绝不写值）：生产 `lc-nas`，通过本机 SSH 密钥与既有 sudo 操作；不记录任何值。
- 实施步骤：补模板 5 条精确 POST location → 补契约与渲染测试 → 冻结并激活新 server
  源清单 → 渲染新网关 release → `nginx -t` → 切换 include 并 reload → 公网验证 → 更新文档。
- 测试命令、实际结果与退出码：
  - `python -m unittest tests.test_p3_gateway_contract`（`deploy/ubuntu22.04/bore`）：40 项，13 跳过，exit 0。
  - `python -m unittest tests.test_p3_gateway_contract tests.test_config_contract tests.test_public_gateway_render tests.test_legacy_action_gateway_contract`：90 项，20 跳过，exit 0。
  - 生产：`nginx -t` 成功，公网 5 条 `lcsc` 端点匿名 POST 均为 200（Odoo SessionExpiredException），
    `/team` 200、`/lab/workbench` 303、`/lab/api/catalog/search` 200。
- 未验证项及风险：真实管理员登录后的密钥池 UI 逐项操作、非管理员 403 与 SecretKey 不回显未在本轮点验。
- 发布文件、hash和回滚点：新网关 release
  `/var/lib/lc-elc-bore/releases/p3-public-20261220-v5-lcsc/gateway.conf`
  SHA-256 `9f98bc8b6f569827c16b2d803fc4b43f40cf2e85629738e02fd30e730a051219`；
  回滚 include 备份 `/etc/nginx/conf.d/lc-bore-public.conf.bak-20261220-v5-lcsc`
  （旧 release `p3-public-20261220-v5` 保留未动）。
