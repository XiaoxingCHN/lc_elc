# 维护交接：1.5.0+37 生产发布

## 用户目标与已确认边界

先升级生产 Odoo 与项目公网网关，再发布 Windows、Android、Linux stable。生产部署和本地发布提交均已获授权。

## 当前权威源码、分支和版本

- 发布源码提交 `fcf382148bbc48ee67f61cd3f7221cbb1ea855a3`，本地 `main`，未推送。
- 客户端 `1.5.0+37`。生产 Odoo 已安装 `lab_inventory 19.0.1.1.3`、`lab_catalog 19.0.2.0.33`、`lab_workflow 19.0.2.0.11`、`lab_team_web 19.0.1.4.0`、`lab_eda 19.0.1.0.7`。EDA 扩展的独立分发版本仍为 4.6.0。

## 已完成工作与实际证据

- 预检实测生产 `lab_inventory` 安装版本与磁盘清单均为 `19.0.1.1.1`。按该基线在 Ubuntu 22.04 WSL / PostgreSQL 14 隔离数据库复跑升级，五模块和七项新增表/字段核验通过，退出 0。较早的完整集成旧/新版对照仍是各 237 项、相同的 7 失败和 1 错误。
- 生产 `upgrade_modules.sh` 退出 0，升级日志无 ERROR/CRITICAL/Traceback，五模块 SQL 状态均为 installed，核对 278 个模块文件。Odoo 恢复 active，回环 `/web/login` 返回 200。
- 网关按现用对外参数 16443、回环 TLS 18443 渲染。切换到 `p3-public-20261217-build37` 前后 `nginx -t` 均通过，168 条精确 location。公网 `/team` 返回 200，项目和概览页面匿名返回 303，iBOM、库存健康、笔记的只读 API 匿名请求均由端点响应。
- 三端指针切换后核对回环清单，公网再用既有 Ed25519 公钥独立验签，三端均为 build 37，本地登记哈希一致。三个资产的匿名请求均返回 303。正式桌面包使用 `bundle/` 结构，安卓 APK 证书和签名保持延续。
- 发布后复验：维护测试 17 项通过、`repo_check --verify-payloads` 93 项通过，既有生产 Python 3.12 离线重建警告保留；正式包哈希和 `git diff --check` 均通过。

## 剩余工作与阻塞

真机覆盖升级、登录后的生产实测以及 EDA 4.9.0 宿主验收待完成。库存健康彩条缺失仍是已知视觉问题。

## 依赖和产物

线上签名记录及完整哈希见 `maintenance/registry/client-update-1.5.0-37.json`。本机正式包位于 `releases/current/`，同哈希副本归档于 `releases/history/1.5.0+37/`。

## 生产状态和回滚

- Odoo 备份 `/var/backups/lc-elc/20261217T120113Z-before-upgrade`，含数据库、filestore 和旧模块源码。恢复会回退备份后的写入，应另行核对。
- 网关备份 `/etc/nginx/conf.d/lc-bore-public.conf.bak-20261217-build37`，原 release 为 `p3-public-20261216-overview-v2`。新配置 SHA-256 为 `8167e43f8a382ca639c43097fe0c98280eb659c936426e9851e2d56fc1fdd965`。
- stable 指针备份 `/var/backups/lc-elc/client-stable-before-1.5.0-37-20261217`。已装入 build 37 的客户端按递增 build 发布修复。
