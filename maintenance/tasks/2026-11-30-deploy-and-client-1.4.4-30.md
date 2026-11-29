# 任务：项目用料 v2 生产部署与客户端 1.4.4+30 发布

- 目标/用户场景：用户要求「部署并推送客户端更新」。把已完成的项目用料 v2 第二段（工程资料同步、拣货队列）部署到生产，并把客户端更新通道切换到包含拣货单队列的 `1.4.4+30`。
- 当前问题及复现方法：生产模块版本串与工作树相同但缺四个新模型文件，直接 `-u` 不会建表；网关 release 缺 27 个新路径；公网全站 530。
- 验收标准：
  1. 三模块升级退出码 0、无 ERROR/CRITICAL/Traceback、服务 active、新表与定时任务就位。
  2. 公网网页入口与新增 API 到达 Odoo（匿名 303、EDA 缺密钥 `MISSING_TOKEN`）。
  3. 三端 1.4.4+30 构建与测试通过，产物可核验（版本、签名证书、顶层布局、执行位）。
  4. stable 原子切换，旧指针有备份，公网三份签名清单可独立验签。
- 允许修改目录/接口：`clients/app/`、`maintenance/registry/`、`maintenance/`、`docs/operations/`、`CHANGELOG.md`、`tools/package_client_release.py`、`server/ubuntu22.04/odoo_addons/*/__manifest__.py`、生产 `/opt/odoo`、`/var/lib/lc-elc-bore`、`/etc/nginx`。
- 业务不变量/依赖：资料只归档，不写库存、不生成领用单；网关只允许逐 URL 精确 location；客户端更新私钥只在 `local/private/signing`，不进包、服务器或 Git。
- 负责人/协作者及分工：单人完成。
- 分支/起始commit/源码manifest：`feat/receipt-param-search`，发布提交 `810c8f9`；client `source-client-1.4.4-30-20261130.json`，server `source-server-project-materials-v2-20261130-r8.json`，eda `source-eda-4.4.0-20261129-r5.json`。
- 环境与凭据获取方式（只写位置，绝不写值）：服务器 SSH 别名 `lc-nas`；sudo 密码由用户本轮提供，未写入任何文件。
- 实施步骤：
  1. 递增三模块版本并重新冻结 server 清单 r8。
  2. 升级部署三模块，核对表、定时任务与服务状态。
  3. 按模板重建网关 release 并 reload，核对公网路径。
  4. 排查并恢复公网 530（定位到 cloudflared fake-ip 缓存）。
  5. 三端构建 → 打包 → 冻结 client 清单 → 签名 → 九成员 tar → promote → 公网验签。
- 测试命令、实际结果与退出码：
  - 三端 `flutter test`：各 **563 passed / 5 skipped**，exit 0。
  - `tools/repo_check.py`：errors 0（16 条 payload-missing 为既有 warning）。
  - 公网验签脚本：三份清单 `RESULT PASS`。
- 未验证项及风险：
  - 未做真实设备下载与覆盖安装、Windows/Linux 原生升级、WSLg 首帧。
  - EDA 插件 4.4.0 未在真实宿主安装验收。
  - 未推送远端。
  - `lc-bore-*` 废弃 unit 仍在空转（未清理）。
- 发布文件、hash和回滚点：见 `maintenance/registry/client-update-1.4.4-30.json`；服务端备份 `/var/backups/lc-elc/20261129T170517Z-before-upgrade`；网关回滚文件 `/var/lib/lc-elc-bore/releases/p3-public-20261130-v2/rollback-lc-bore-public.conf.before`；客户端旧指针 `/opt/odoo/backups/client-stable-before-1.4.4-30-pod6b0iu`。
