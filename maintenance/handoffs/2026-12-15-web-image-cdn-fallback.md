# 维护交接：2026-12-15 网页器件图片短期修复

## 用户目标与已确认边界

手机端有器件图片、网页端长期无图。用户确认先做短期方案：网页图片优先直连白名单 CDN，失败回退
既有 `/lab/api/asset` 代理，再失败才显示原占位。本轮仅改本地源码、文档、测试和登记：
不改手机端、项目模块、生产环境、旧发布包、旧 manifest 或历史交接；不提交、不推送、不部署，
不放宽 `_is_blocked_ip`。

## 当前权威源码、分支和版本

- 仓库：`main` @ `64c122c`；相对 `origin/main`（`914a849`）领先 22 个提交，尚未推送。
  工作区累计包含 2026-12-15 文档同步与本轮图片修复，均未提交。
- 本地待部署源码：`lab_team_web 19.0.1.3.9`、`lab_catalog 19.0.2.0.31`。
- 生产已记录版本仍是：`lab_workflow 19.0.2.0.10`、`lab_team_web 19.0.1.3.8`、
  `lab_eda 19.0.1.0.6`、`lab_catalog 19.0.2.0.30`；**本轮未部署，也未重新连接生产复核**。
- 当前 active server 源清单：
  `maintenance/registry/source-server-image-cdn-20261215.json`（329 文件，
  `tree_sha256=da02755a5067c9372fd238f4e875d9ce120360f985c6073b82ac83adb925a368`）。
  旧 docs-sync 清单及 client/eda 源清单保持不变。

## 根因与本地实现

### 根因

- 生产 nginx 日志 2026-12-01 08:53 至 2026-12-15 16:52 中 `/lab/api/asset` 有 1,028 次 403。
- 服务器 DNS 把 `alimg.szlcsc.com`、`atta.szlcsc.com` 解析到 Clash fake-ip 段
  `198.18.0.0/15`，`lab_catalog` 的 SSRF 校验拒绝代理；这是正确的安全行为。
- 网页 CSP 原先只允许 `img-src 'self' data:`，不能像手机端一样匿名直连 CDN。

### 源码改动

- `lab_team_web/tools/paths.py`：新增 `DIRECT_IMAGE_HOSTS`、`direct_image_url`、
  `image_proxy_url`、`image_sources`。仅两个精确主机、HTTPS、默认/443 端口、无用户信息、无空白/
  控制字符/反斜杠/畸形 URL 可直连；其余一律回退代理。
- `lab_team_web/controllers/pages.py` 与 `views/pages.xml`：列表、详情同时输出首选地址与
  `data-proxy-src`，图片带 `referrerpolicy="no-referrer"`。
- `lab_team_web/static/src/js/team.js`：服务端图片和动态卡片先直连；每张图只尝试一次代理回退，
  仍失败才换原无图占位。回退标记记录失败 URL，图片节点复用换图后仍可重新回退。
- `lab_catalog/static/src/unified/unified_catalog.{js,xml}`：统一器件库卡片与详情同样直连 +
  单次代理回退 + 占位；手册/资料链接继续只用 `assetUrl` 代理。
- `bore/nginx/bore-public-allowlist.conf.template`：`img-src` 只增加
  `https://alimg.szlcsc.com https://atta.szlcsc.com`；`script-src` / `connect-src` 保持 `'self'`。
- `lab_team_web` / `lab_catalog` manifest 与页面 `lc_version`、`components.json` 同步递增；
  `routes.json` 重新生成，仍为 162 条。

### 实际验证

| 检查 | 结果 |
| --- | --- |
| `lab_team_web` 全量纯 Python discover | 232 项：228 通过 / 4 个需 Odoo 用例跳过，exit 0 |
| `lab_catalog` 图片契约 | 4/4 通过，exit 0 |
| `bore/test_config_contract.py` | 23/23 通过，exit 0 |
| Node v24.13.0 JS 语法 | `team.js`、`unified_catalog.js` 均通过，exit 0 |
| `tools/repo_check.py` | PASS：65 项 / 0 error / 1 既有 warning，exit 0 |
| `tools/generate_routes.py --check` | 162 条一致，exit 0 |
| `git diff --check` | exit 0，仅 CRLF 提示 |

另外尝试全量 `bore/tests/test_*.py` 得到 243 项中 50 failure / 7 error / 21 skipped：
包含 Windows 下 Bash `E_ACCESSDENIED`、symlink 夹具限制，以及既有网关模板与 P3 控制器端点
未对齐；均不由本图片改动引入，不计作通过。本轮未跑 Odoo HttpCase（本机无 Odoo/PostgreSQL），
未部署，也未做真实浏览器 CDN/代理连通性验收。

## 剩余工作与阻塞

1. 获得生产授权并备份后，同时部署 `lab_team_web 19.0.1.3.9`、`lab_catalog 19.0.2.0.31`
   与含精确图片 CDN 白名单的新网关 CSP；只部署其中一项不能完成修复。
2. 部署后在用户网络浏览器验证：白名单 CDN 直连成功；阻断直连后只回退一次代理；代理仍失败时显示
   占位；控制台无 CSP/脚本错误。
3. 本机有 Odoo 19/PostgreSQL 后补跑相关 HttpCase。
4. 根治仍是修正服务器 DNS/代理规则，消除 `198.18.0.0/15` fake-ip 对资源代理的影响；不得放宽
   `_is_blocked_ip`。短期方案生效后，代理回退仍可能受该根因影响而 403。

## 依赖和产物

- 无新增运行依赖、无新构建包或产物 hash。
- 新源清单：`maintenance/registry/source-server-image-cdn-20261215.json`；旧源清单与
  artifact/client-update 登记未改写。
- 未读取或写入凭据、私钥、真实配置或生产数据库。

## 生产状态和回滚

- 本轮没有生产写入、升级、重启、部署或回滚；生产发布记录见
  [CURRENT_STATE](../../docs/operations/CURRENT_STATE.md)。
- 回滚基准为改动前 `main` @ `64c122c` 与旧 server 指针
  `maintenance/registry/source-server-catalog-19.0.2.0.30-docsync-20261215.json`；未执行回滚。
