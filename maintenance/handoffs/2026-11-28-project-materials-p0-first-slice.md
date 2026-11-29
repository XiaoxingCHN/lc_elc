# 维护交接：2026-11-28 项目用料 P0 第一段

## 用户目标与已确认边界

按 PartLab 对照计划推进下一版。本段先做 EDA 提交用料单、项目/库存账号查单、管理员队列。提交用料单不扣库存、不预留、不生成袋；实际发料已接到现有库存领用事务，按真实袋扣账。

## 当前权威源码、分支和版本

基线 `b3a80fb` 加本轮工作区改动。**最新生产**：`lab_workflow 19.0.2.0.7`、`lab_team_web 19.0.1.3.6`、`lab_eda 19.0.1.0.3`（2026-11-29 扫码整袋修复；备份 `20261128T143134Z-before-upgrade`），网关 release `p3-public-20261128-p0`。源清单 `source-server-project-materials-p0-20261128-r5.json`（active，r2–r4 保留）、`source-eda-project-materials-4.3.0-20261128-r2.json`。客户端 `1.4.3+29` 已构建并发布 stable，清单 `source-client-1.4.3-29-20261128.json`，源提交 `58fd7c2`，备份 `client-stable-before-1.4.3-29-vukxc85v`。`components.json` 已同步。

## 已完成工作与实际证据

- 新增契约 `docs/requirements/PROJECT_MATERIALS_P0_CONTRACT.md`。
- `lab_workflow` 新增 `lab.project`、BOM 版本/行、用料单/行五个模型；项目可见性、记录规则、内部写保护、幂等提交、BOM 复用、真实按袋可用量预览、取消。
- 新增 10 个会话 API：项目列表/创建/详情，用料单预览/提交/我的/队列/详情/取消/发料。项目成员、跨公司、只读账号的权限已按独立审查收紧。
- `lab_team_web` 新增「我的用料单」与管理员「用料单处理」页，显示状态汇总、需求/已发/未发/取消、BOM 来源、选定 SN、替代说明和来源行；取消按钮按服务端 `can_cancel`，管理员可在明细行选真实袋发料。
- 新增 `/lab/api/requisitions/issue`，调用现有 `_lab_issue_once` 库存事务，写回 qty_issued、状态和实际领用行；重复请求号复用原事务，不重复扣库存。
- `lab_eda` 新增 bearer 包装 `/lab/api/eda/projects/list`、`/lab/api/eda/requisitions/submit`，认证后切换到密钥绑定用户再调用同一模型方法。
- EDA 插件源码 4.3.0 新增「项目用料」页签：读取已确认 BOM、选项目/套数、提交、显示单号；不自动选项目/替代料；未知结果保留原请求键并重试。
- 网关模板新增两个页面、10 个会话 API、2 个 EDA bearer 路径；路由登记 133 条。

## 审查修复

独立审查发现并已修复：

1. 跨公司项目详情/预览可被其他公司管理员读取 → `_lab_project_can_view` 强制本公司。
2. 项目成员可读/取消他人单据 → detail/cancel 仅提交人/领用人/管理员；取消再校验 operator 身份和未发余量。
3. 客户端 `snapshot_hash` 可复用旧 BOM 并跳过行校验 → 改为服务端对完整规范化行、来源和解析档案计算；先解析/拒绝歧义再查复用。
4. EDA wrapper 测试未导入 → 已加入 `tests/__init__.py`。
5. 路由登记/源清单过期 → 已重新生成并冻结。
6. Web 明细缺 BOM 来源和选定 SN → 已显示来源/来源引用、SN/档案名、替代说明和来源行。

## 隔离验收（2026-11-28）与二次修复

WSL Ubuntu 22.04 只读 runtime + 私有 mount/PID 命名空间 + 临时 PostgreSQL 14，安装四模块后执行 28 个用例：`LabProjectMaterialsTest` 18、`LabProjectMaterialsHttpTest` 4、`LabTeamWebProjectMaterialsHttpTest` 5、同键重放 1。结果 **0 failed、0 error**；真实 `stock.move` 生成、袋数量 5→3、重放不重复移动。

验收发现并修复：

7. `requisitions.issue` 外层与内层 `inventory.issue` 用同一请求键，请求日志按 `(key,user,company)` 唯一直接判 CONFLICT，发袋接口实际不可用 → 内层改用确定性的 `issue:<sha1(key)>`。
8. 明细响应未返回 `can_issue`，页面永远不渲染「发袋」按钮 → 服务端按管理员身份与单据状态返回，并加入 ORM 断言。
9. 前端 `renderDetail(normalizeDetail(data))` 未写回 `state.detail`，发袋按钮与弹窗读空状态 → 已赋值。
10. 已取消/已完成单据再次取消返回 `NOT_FOUND`（权限助手先行屏蔽）→ 可见性仍按提交人/领用人/管理员，状态与无未发数量改返回 `PRECONDITION_FAILED`，角色不足才 `FORBIDDEN`；`detail.can_cancel` 改为服务端同一判定。
11. 外层重放返回保存的 `replayed=False` → 回放命中时补为 `True`。
12. `lab_team_web` 源码版本仍等于生产 `19.0.1.3.4` → 递增到 `19.0.1.3.5`，README 与 `components.json` 同步。

浏览器验收：Windows headless Chrome 连接隔离实例（不经过公网），管理员登录 → 队列 → 明细 → 选真实袋 `TRC00000001`（可用 5）→ 发 2。页面显示「已完成 / 已发 2 / 未发 0」，`requisitions/detail` 返回 `issued=2、state=done、can_issue=false`，`inventory/bags` 返回袋 `quantity=3、available=3`。截图与结果在 `local/build/p0-orm-20261128/browser-requisition-issued.png`、`browser-result.json`（`local/` 不进 Git）。发料成功后的状态区文本为空（动作成功、明细已刷新），未据此判失败，记录为 UI 文案待观察项。

## EDA 插件 4.3.1（2026-11-29）

独立审查 4.3.0 发现两个阻断：项目列表 `project_id` vs `id` 导致空列表；领用人从 bootstrap 取而该端点不含 borrowers。4.3.1 修复：项目归一与分页、`/lab/api/eda/borrowers`、字段上限对齐（mpn 120/package 80/designators 2000）、领用与提交的 bearer 包装不再套外层 savepoint、提交回放补 `replayed`。成品 `releases/4.3.1/lab-inventory-odoo_v4.3.1.eext` 108,670 B `f9b817d9…87cd`，168+18 测试与 verify PASS。服务端补丁 `19.0.2.0.8 / 19.0.1.0.4` 已部署（备份 `20261129T043146Z-before-upgrade`），r6 源清单。真实 EDA 宿主未验收。

## 扫袋直接整袋领用（2026-11-29，用户再次确认的真实操作方式）

用户要的是**以袋为单位**：扫袋码后一次领走整袋，不找器件、不勾选、不填数量。此前只做了“勾选后预填数量”，未满足。

- 协议：`inventory.issue` 与 `requisitions.issue` 明细支持 `whole_bag: true`；数量由服务端在锁住袋与实时 quant 后按可用量计算，可用为 0 返回 `insufficient_stock`。部分领用/整袋超需求规则保留。
- 客户端：领料页新增「扫描袋码，整袋领用」，识别 `LABB:` 后解析器件与袋，自动加入整袋行；器件详情每个袋新增「整袋领用」；`/issue?bag_id=…&whole=1` 自动预选。`IssueBagLine` 增加 `whole` 意图，提交发送 `whole_bag`。
- 网页：`/lab/issues/new?bag_id=` 自动把整袋加入明细（不再需点“整袋加入”）；用料单发袋的「整袋」也发送 `whole_bag`。
- 验证：隔离 Odoo **31/31**（新增库存/用料单整袋意图）；浏览器按袋链接自动整袋提交、袋清零；Flutter 全量 547 通过/5 跳过、analyze 0 error。
- 发布：服务端 .7/.6 已部署；客户端 1.4.3+29 三端 stable 已切换，正式域名清单验签通过。真机覆盖安装与首帧未验收。

## 整袋领取（2026-11-28 第一版：按数量）

原实现没有整袋语义：网页独立领用页默认 1 件、Flutter 勾袋后数量为空且上限用袋的在库量（`quantity`）而服务器用可用量（`quantity − reserved`），用料单发袋则把数量硬限制在未发数量。

- 规则：整袋 = 该袋实时可用量。用料单发袋允许整袋超过本行未发数量，超出部分计入已发、扣真实库存，可按原领用行归还；非整袋的任意部分超发仍 `PRECONDITION_FAILED`。数据库约束改为只限制已取消不超过需求。
- 网页：发袋弹窗增加「整袋」并显示超发提示；独立领用页按钮改「整袋加入」、加袋即填可用量、明细提供「整袋」。
- Flutter：勾选袋子即预填可用量，新增「整袋」按钮，标签与上限改用 `available_quantity`；新增 2 项定向测试。
- 浏览器：用料单需求 2，整袋 5 提交后进度 `2/5`、状态已完成、袋清零；独立领用整袋 5 提交成功 `LABI-000002`、袋清零。

## 生产部署（2026-11-28）

- `upgrade_modules.sh --code-dir /home/hbut/lc-deploy-20261128-p0/modules --modules lab_workflow,lab_team_web,lab_eda`：备份 → 停服 → 换代码 → `-u` 退出码 0、ERROR/CRITICAL/Traceback 0 → 起服 active → `/web/login` 200。
- 备份 `/var/backups/lc-elc/20261128T122243Z-before-upgrade`（`db.dump` 120,559,335 B、`filestore.tar.gz` 20,639,082 B、`module-source-before-upgrade/`、`MANIFEST.json`）。
- 网关 release `/var/lib/lc-elc-bore/releases/p3-public-20261128-p0`，include 切换，`nginx -t` 通过并 reload；回滚 include 在 release 的 `rollback/gateway-include.before`，旧 release `p3-public-20261126-admin` 未改写。
- 公网核对：两个新页面及根级别名匿名 303；`requisitions/{mine,list,detail,issue,cancel}`、`/lab/api/eda/projects/list` 到达 Odoo（200 会话过期 / `MISSING_TOKEN`），非 404。

## 客户端 1.4.2+28 构建（未发布）

- 三端从同一源码构建，各端完整 `flutter test` **545 通过、5 跳过**，release 构建 exit 0。Windows 在短路径 `F:\lc_elc\local\build\client-p0-20261128` 构建（工作树长路径触发 MSVC FTK1011）；Linux 用私有 sysroot 的 `PKG_CONFIG_PATH`，并在本机 `dependencies/pub-cache-linux` 的 printing 5.15.1 CMake 中加入本机 `LC_PDFIUM_DIR` 离线分支（该缓存 Git 排除），避免 GitHub pdfium 下载卡住。
- 成品：Windows `clients/windows/releases/1.4.2+28/` 37,763,783 B `350263ca…00ec`；Android `clients/android/releases/1.4.2+28/` 108,173,292 B `02f724c3…7fa3`，versionCode 28，证书 `8b4c2409…ff43`；Linux `clients/linux/releases/1.4.2+28/` 16,498,859 B `d25635ba…c8c2`，程序/升级助手 755。三份 `ARTIFACT.json` 与 `SOURCE_MANIFEST.json` 已写入。
- 已发布：源提交 `6256428249ff9bd42b82b1463e62ea5109cd353d`；三份清单用 `release-20261019` 签名，归档 `lc-elc-update-1.4.2-28.tar` 162,467,840 B `3512063d…c837`，生产原子切换输出 `STABLE_SWITCH_COMPLETE`；备份 `/opt/odoo/backups/client-stable-before-1.4.2-28-hnsugd6i`；正式域名三份清单重新验签通过。登记 `maintenance/registry/client-update-1.4.2-28.json`。未做真机覆盖安装/首帧。
- 发布回滚：备份目录内按平台保存旧 `stable.json` 与 `.sha256`；恢复对应指针即可，不可变 release 目录保留。设备已看到 build 28 后可能拒绝回到 28 以下，需要更高 build 修正。

## 测试与未验证

- 隔离 Odoo 19（WSL 命名空间、PostgreSQL 14、四模块安装）：**29 用例 0 failed、0 error**，含 18 个 TransactionCase、4 个工作流 HttpCase、5 个 Web HttpCase、同键重放与整袋超需求各 1。
- Flutter 定向 18 通过、`flutter analyze` 0 error；Web 静态 23、Node 5、后端纯逻辑 26。
- `lab_workflow` 纯逻辑 26；`lab_team_web` 静态契约 23；Node 核心 5/5；EDA 插件 166。
- 网关契约：`test_config_contract` 22 通过；`test_p3_gateway_contract` 34 项仍有 1 条既有失败（`catalog/equivalents` 未公开放行，不是本段新增），13 条因环境跳过。
- `repo_check.py` PASS，0 错误、16 条既有载荷告警。
- 未执行：真实账号在生产页面/客户端做整袋领用、真实 EDA 4.3.0 宿主 bearer 提交、`.eext` 实机导入；Web 中不提供项目创建/用料单提交表单（EDA 为提交入口），P1 采购到货与结项未开始；客户端候选未构建/发布。
- `lab_catalog` 工作区源码仍为 `19.0.2.0.25`；若其他分支已产生更高版本（例如制袋补全的 catalog 改动），部署前需先合入并重新冻结，不能直接用本清单发版。

## 依赖和产物

契约和计划在 `docs/requirements/`；任务见 [P0 第一段任务](../tasks/2026-11-28-project-materials-p0-first-slice.md)。隔离验收脚本与证据在 `local/build/p0-orm-20261128/`，部署暂存在服务器 `/home/hbut/lc-deploy-20261128-p0/`（Git 排除）。未构建 `.eext` 或客户端。

## 生产状态和回滚

生产已升级三模块并切换网关 include。代码回滚：把对应模块从 `/var/backups/lc-elc/20261128T122243Z-before-upgrade/module-source-before-upgrade/<模块>` 移回（先把当前代码移出 addons 扫描范围，勿对旧代码再 `-u`）。网关回滚：把 `/etc/nginx/conf.d/lc-bore-public.conf` 恢复为 `/var/lib/lc-elc-bore/releases/p3-public-20261128-p0/rollback/gateway-include.before`，`nginx -t && systemctl reload nginx`。数据回滚会回退备份之后的业务写入，需另备当前数据；代码/网关可单独回滚。