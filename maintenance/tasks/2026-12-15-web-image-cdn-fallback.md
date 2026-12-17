# 任务：网页端器件图片 CDN 直连与代理回退

- Status: ready-for-human
- Category: bug

> 本地实现与契约测试已完成（2026-12-15）；用户随后明确授权生产部署，`lab_team_web 19.0.1.3.9`、`lab_catalog 19.0.2.0.31` 与网关 `p3-public-20261215-v1` 已上线并核验。Odoo HttpCase 和真实账号浏览器逐页验收仍待补。

- 目标/用户场景：手机端器件图片正常，网页端长期无图。网页端图片改为对白名单 CDN 直连，失败时回退到既有 `/lab/api/asset` 代理，再失败才显示占位；不修改手机端、项目模块或生产部署。
- 当前问题及复现方法：生产 nginx 日志 2026-12-01 08:53 至 2026-12-15 16:52 中 `/lab/api/asset` 有 1,028 次 403；服务器 DNS 将 `alimg.szlcsc.com`、`atta.szlcsc.com` 解析到 Clash fake-ip 段，`lab_catalog` 的安全校验拒绝后返 403。网页 CSP 仅允许 `img-src 'self' data:`，不能像手机端一样直接取 CDN。
- 验收标准：
  1. 网页端（`lab_team_web` 服务端渲染与动态检索卡片、`lab_catalog` 统一器件库后端动作）对 `alimg.szlcsc.com`、`atta.szlcsc.com` 使用 HTTPS 直连图片；
  2. 直连失败后只尝试一次 `/lab/api/asset` 代理，代理仍失败才隐藏图片并显示原占位；
  3. 非白名单主机、非 HTTPS、异常端口或带用户信息的 URL 不直连，继续走代理；
  4. 网关 CSP 的 `img-src` 只扩到上述两个精确主机，`connect-src` / `script-src` 不放宽；
  5. 服务端渲染 `<img>` 与动态图片都带 `referrerpolicy="no-referrer"`，风险与回退有测试覆盖；
  6. 更新源码后生成并激活新 server 源清单，旧清单和成品登记不改写；`repo_check` 与相关单元/契约测试通过。
- 允许修改目录/接口：`server/ubuntu22.04/odoo_addons/lab_team_web/`、`server/ubuntu22.04/odoo_addons/lab_catalog/`、`server/ubuntu22.04/bore/` 的相关源码/测试/README，`docs/operations/KNOWN_GAPS.md`，以及 `maintenance/tasks/`、`maintenance/handoffs/`、`maintenance/HANDOFF_CURRENT.md` 和新的 server 源清单。不改手机端、项目模块、旧 manifest、旧发布包；初始实现阶段不部署生产，后续用户明确授权部署。
- 业务不变量/依赖：库存权威、权限、幂等、离线缓存与 SSRF 防护不变；`/lab/api/asset` 继续严格校验域名/地址，不放宽 `_is_blocked_ip`；直连只针对图片，手册/资料链接仍保留原代理路径。
- 负责人/协作者及分工：Codex 单人完成；未使用并行子代理。
- 分支/起始commit/源码manifest：当前工作区分支 `main` @ `64c122c`；按要求不新建分支、不提交。起始 active server 源清单为 `maintenance/registry/source-server-catalog-19.0.2.0.30-docsync-20261215.json`。
- 环境与凭据获取方式（只写位置，绝不写值）：本机仓库与 Git 元数据；Python 3.12.9（`D:\msys64\ucrt64\bin\python.exe`）、Node v24.13.0（仅用于静态 JS 语法检查）；初始实现阶段不连接生产、不读凭据，部署阶段使用用户当轮授权提供的凭据，不写入仓库或日志。
- 实施步骤：
  1. 在 `lab_team_web/tools/paths.py` 增加纯函数图片直连/代理来源判定并接入 `pages.py`；
  2. 更新服务端模板与 `team.js`、统一器件库模板与 JS；
  3. 调整网关 CSP 的 `img-src` 精确白名单；
  4. 增加 Python 纯函数、模板/JS 契约与网关 CSP 测试，更新相关 README/缺口说明；
  5. 运行检查、生成并激活新的 server 源清单、写交接。
- 测试命令、实际结果与退出码：
  - `D:\msys64\ucrt64\bin\python.exe -m unittest discover -s server/ubuntu22.04/odoo_addons/lab_team_web/tests -v`：232 项，228 通过 / 4 个需 Odoo 用例跳过，`OK (skipped=4)`，退出码 0。
  - `D:\msys64\ucrt64\bin\python.exe -m unittest discover -s server/ubuntu22.04/odoo_addons/lab_catalog/tests -p "test_unified_catalog_image_contract.py" -v`：4/4 通过，退出码 0。
  - `D:\msys64\ucrt64\bin\python.exe -m unittest discover -s server/ubuntu22.04/bore/tests -p "test_config_contract.py" -v`：23/23 通过，退出码 0。
  - `node --check server/ubuntu22.04/odoo_addons/lab_team_web/static/src/js/team.js` 与 `Get-Content -Raw .../unified_catalog.js | node --input-type=module --check`：两个文件均通过，Node v24.13.0，退出码 0。
  - `D:\msys64\ucrt64\bin\python.exe tools/repo_check.py`：PASS，65 项通过 / 0 error，1 条既有 warning `known-payload-not-built`，退出码 0。
  - `D:\msys64\ucrt64\bin\python.exe tools/generate_routes.py --check`：162 条一致，退出码 0。
  - `git diff --check`：退出码 0，仅 CRLF 提示、无空白错误。
  - 另尝试全量 `bore/tests/test_*.py`：243 项中 50 failure / 7 error / 21 skipped，退出码 1。失败包含 Windows 下 Bash `E_ACCESSDENIED`、symlink 夹具限制，以及既有网关模板与 P3 控制器端点未对齐；均与本图片改动无关，不作为通过项；本改动对应网关契约以 23/23 的 `test_config_contract.py` 为准。
  - 生产部署验证（2026-12-15）：`lab_team_web 19.0.1.3.9`、`lab_catalog 19.0.2.0.31` 经 `upgrade_modules.sh` 升级，退出码 0、0 条 ERROR/CRITICAL/Traceback、`odoo.service` active、`/web/login` 200；网关切换至 `p3-public-20261215-v1`，`nginx -t` 通过并重载，公网 `/team` 200 且 CSP 生效；用户网络直连真实 `alimg` 图片返回 200 `image/jpeg`。
- 未验证项及风险：已生产部署并完成版本、文件哈希、服务、CSP、公网响应与单张真实 `alimg` 图片检查；未跑 Odoo HttpCase，未做真实账号登录后的浏览器逐页验收，数据库未见 `atta.szlcsc.com` 实际图片样本；服务器 DNS fake-ip 根因未修，直连失败后的代理回退仍可能 403。
- 发布文件、hash和回滚点：无新发布包；新增实现快照 `maintenance/registry/source-server-image-cdn-20261215.json`（329 个文件，`tree_sha256=da02755a5067c9372fd238f4e875d9ce120360f985c6073b82ac83adb925a368`）与部署后快照 `maintenance/registry/source-server-image-cdn-deployed-20261215.json`（329 个文件，`tree_sha256=5456b66fcfdd0220499b00d38a6b8d079cbc33ca9e9b5689bfd039b7158d2f7c`），旧清单和产物登记不改写。生产回滚点：Odoo `/var/backups/lc-elc/20261215T101441Z-before-upgrade`；网关 include 备份 `/etc/nginx/conf.d/lc-bore-public.conf.bak-20261215`（旧 release `p3-public-20261203-v1`）；代码基线 `main` @ `64c122c`。
