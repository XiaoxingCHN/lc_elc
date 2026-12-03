# 维护交接：2026-12-03 部署 lab_team_web 19.0.1.3.8 + 仓库对齐生产

## 用户目标与已确认边界

用户本轮明确授权「开始部署」。部署对象是上一轮已修好但未上线的
`lab_team_web 19.0.1.3.8`（器件详情页 500）。只升级这一个模块，
不动 `lab_workflow` / `lab_catalog` / `lab_eda`，不改网关，不改客户端。
另用户询问 EDA 插件是否必须走立创更新渠道（结论见末节）。

## 当前权威源码、分支和版本

- 分支 `main`，本轮起点 `4a0665e`（文档对齐），部署用源码取工作树。
- 服务端模块：`lab_team_web 19.0.1.3.8`、`lab_catalog 19.0.2.0.26`（本轮由生产同步回仓库）、
  `lab_workflow 19.0.2.0.9`、`lab_eda 19.0.1.0.5`、`lab_inventory 19.0.1.1.2`、
  `lab_theme 19.0.1.0.2`、`lab_site 19.0.1.0.0`。
- 源清单：server `source-server-19.0.1.3.8-20261203-r5.json`（本轮重冻并激活）；
  eda `source-eda-4.4.2-20261202-r6.json`；client `source-client-1.4.4-30-docsync2-20261130.json`。

## 已完成工作与实际证据

### 1. 升级前核对

用 `git archive` 取出 `cade6be^`（19.0.1.3.7）的模块树，与生产
`/opt/odoo/custom-addons/lab_team_web` 逐文件比 sha256（先统一换行）：

- 69 个文件，文件名集合完全一致。
- 归一换行后仅 3 个文件不同：`README.md`、`tests/test_paths.py`、`tests/test_team_web_http.py`，
  均不参与运行。说明生产运行代码与仓库 19.0.1.3.7 一致，换码只会引入本轮的修复。
- 生产该目录为 CRLF，仓库为混合换行；归一后内容一致。

### 2. 上传与校验

- 暂存目录 `/home/hbut/lc-deploy-teamweb-20261203/`（`modules/` + 运维脚本副本）。
- `tar` 上传后逐文件 sha256 比对：**69/69 完全一致**。
- 暂存 `__manifest__.py` 为 `19.0.1.3.8`，`tools/paths.py` 含 `def format_date`。

### 3. 生产升级（授权内）

命令（sudo）：

```text
bash /home/hbut/lc-deploy-teamweb-20261203/upgrade_modules.sh \
  --code-dir /home/hbut/lc-deploy-teamweb-20261203/modules --modules lab_team_web
```

脚本按「备份 → 停服 → 换码 → -u → 健康检查 → 起服」执行，结果：

- 备份：`/var/backups/lc-elc/20261203T021338Z-before-upgrade`
  （归档 sha256 `71ff38ec4d9392101779f7fb24471c09bfe9ed73c8632c93523fc8f575cea436`，
  旧模块源码在同一备份的 `module-source-before-upgrade/lab_team_web`）。
- 旧代码保留、归属校验为 `132:141`（odoo:odoo）。
- `-u` 退出码 0，ERROR/CRITICAL/Traceback 行数 0。
- `odoo.service` active；`http://127.0.0.1:8069/web/login` 200。
- `ir_module_module`：`lab_team_web | 19.0.1.3.8 | installed`。
- 生产文件核对：`views/pages.xml:392` 为 `format_date(bag.get('receipt_date'))`，
  `tools/paths.py:299` 为 `def format_date`。

### 4. 顺带发现的仓库漂移（已修）

核对生产时发现：

- 生产 `lab_catalog` 的 `__manifest__.py` 与 `ir_module_module` 都是 `19.0.2.0.26`，
  仓库是 `19.0.2.0.25`；
- 差的不是版本号：生产 `models/lab_lcsc_key.py` 多一处 `mark_used` 的
  `SerializationFailure` 处理（savepoint + flush），并多一条对应测试
  `test_smt_result_survives_usage_timestamp_flush_conflict`。
- 全模块 51 个文件比对，差异仅 `__manifest__.py`、`models/lab_lcsc_key.py`、
  `tests/test_catalog_fetch_inline.py` 三个。

处理：按生产实物把这三个文件同步回仓库（归一为 LF），`components.json` 的
`lab_catalog` 改为 `19.0.2.0.26`，并重冻 server 源清单为 r5。
**不同步的后果**：下次从仓库部署 `lab_catalog` 会把这一并发修复覆盖掉。

## 剩余工作与阻塞

1. **器件详情页需要用真实登录会话复测**。匿名访问
   `/team/lab/items/lcsc:C2887273` 返回 303（跳登录），`/lab/items/...` 返回 404
   （生产 `lab_team_web.root_aliases = 0`，根别名按设计关闭）。请登录后打开
   `https://team.l-creation.club/team/lab/items/lcsc:C2887273` 确认 200。
2. **EDA 插件 4.4.2 真实宿主验收**仍是唯一实质阻塞（见上一份交接）。
3. `lab_catalog` 的 `.26` 改动已进仓库，但没有在隔离环境重跑它的 ORM 测试
   （本机无 odoo 模块，`test_catalog_fetch_inline` 等 3 个用例在纯 Python 下只能 skip/error）。

## 依赖和产物

- 运维脚本：`/home/hbut/lc-deploy-dual-20261125/` 的 `upgrade_modules.sh`、
  `odoo_backup.py`、`lc_odoo_conf.py`、`lc_service.py`、`odoo_restore.py` 等，已复制到暂存目录。
- 仓库侧无新增二进制；`releases/` 仍不含服务端产物。
- 无新增凭据写入仓库。

## 生产状态和回滚

- **本轮改动了生产**：只执行 `lab_team_web` 的 `-u` 与代码替换，未动数据库结构、
  未卸载模块、未改网关与 systemd 单元（除 `odoo.service` 的启停）。
- 回滚代码：旧模块在
  `/var/backups/lc-elc/20261203T021338Z-before-upgrade/module-source-before-upgrade/lab_team_web`；
  按 `upgrade_modules.sh` 的错误提示操作时，先把失败的新代码移出 addons 扫描目录，再移回旧代码。
- 回滚数据：`sudo python3 odoo_restore.py --backup /var/backups/lc-elc/20261203T021338Z-before-upgrade
  --db LcHardwareHouse --yes`。恢复会覆盖备份之后的业务写入，必须先另备当前数据。
- 客户端回滚仍受 seq 单调限制，不能降序。

## 附：EDA 插件是否必须走立创渠道

不是。`extension.json` 的 `uuid` 固定为 `1329a87d576b4b8cbb8592b1c1012b8b`，
把新的 `.eext` 通过「扩展管理器 → 导入」覆盖安装即可原地升级，配置（服务器地址与密钥）
保存在扩展自己的 `sys_Storage` 里，不随导入丢失。走立创官方市场才能获得**自动更新**，
那条渠道需要开发者账号、审核与平台签名，本项目没有采用。插件当前也没有任何自更新代码，
所以每次发版都要用户手动导入一次。
