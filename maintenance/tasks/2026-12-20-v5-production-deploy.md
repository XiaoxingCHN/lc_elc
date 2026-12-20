# 任务：V5 统一工作空间生产部署与发布登记

- Status: ready-for-human
- Category: enhancement
- 目标/用户场景：将已完成的 V5 统一工作空间版本部署到生产：升级 Odoo 后端与公网网关，发布 Flutter Windows/Android/Linux 三端 stable，并补齐发布、运维、开发与需求文档。
- 当前问题及复现方法：生产原为 `lab_team_web 19.0.1.4.2` / `lab_workflow 19.0.2.0.12` / 客户端 `1.5.1+38`；V5 候选已通过本地测试与视觉验证但未上线。
- 验收标准：生产升级退出码 0 且 0 条 ERROR/CRITICAL/Traceback；三服务 active；回环 `/web/login` 200、公网 `/team` 200、V5 路由匿名 303、更新端点 200；三端 stable 切换至 `2.0.0+39` 且回环与公网清单一致、独立 Ed25519 验签通过、Android 证书延续；文档与登记同步；不覆盖旧发布包/manifest/历史交接。
- 允许修改目录/接口：生产部署（用户本轮授权）、`releases/current`、`releases/history/2.0.0+39/`、`maintenance/registry/`、现行文档与 `tools/collect_current_releases.py`；不修改活动冻结的业务源码。
- 业务不变量/依赖：Odoo 是库存唯一事实源；不引入第二套库存；不修改 `TRC00000959/960/961` 生产数据；不写入密码、token、真实配置或私钥。
- 负责人/协作者及分工：主代理负责部署、验签、文档与本地提交；用户本轮授权部署与本地提交，禁止 push。
- 分支/起始commit/源码manifest：`main`，起点 `fe844c656df337360d35ce6d4c5e2d0359c19338`；客户端源清单 `source-client-v5-final-20261220.json`，服务端 `source-server-v5-20261220.json`。
- 环境与凭据获取方式（只写位置，绝不写值）：生产 SSH 凭据沿用本机受控配置，不在仓库记录。
- 实施步骤：备份 → 上传并校验部署包 → 升级两个 Odoo 模块 → 切换网关 release 并重载 nginx → 健康与路由核验 → 三端 stable 切换并验签 → 归档与登记 → 文档同步 → 最终检查与本地提交。
- 测试命令、实际结果与退出码：升级退出码 0；`repo_check.py` 65 项 PASS、`--verify-payloads` 93 项 PASS（详见交接终检）；三端回环与公网验签通过；Flutter 661 通过 / 5 跳过 / 0 失败；隔离 Odoo 19 全量 0 failed；具体命令见交接。
- 未验证项及风险：EDA 5.0.0 真实嘉立创 EDA 宿主验收 blocked；iPad Safari 真机、三端真机覆盖安装、真实摄像头扫码/扫码枪、真实账号生产逐页完整链路、真实 nginx 二进制网关链路（本轮未设 `LC_P3_NGINX_BIN`）未验证；`TRC00000959/960/961` 数据未修正。
- 发布文件、hash和回滚点：客户端 `2.0.0+39` 三端大小/哈希见 `maintenance/registry/client-update-2.0.0-39.json`；服务端部署包 `deploy-v5-20261220.tar.gz` SHA-256 `f861425f0ed80a38a1b8ad650dc0729361ce87e02c695a74a058cefe76c09d30`；后端备份 `/var/backups/lc-elc/20261220T083627Z-before-upgrade`；客户端旧指针备份 `/var/backups/lc-elc/client-stable-before-2.0.0-39-20261220`；网关旧 release `p3-public-20261217-build37` 与旧 include 备份 `/etc/nginx/conf.d/lc-bore-public.conf.bak-20261220-v5`。
