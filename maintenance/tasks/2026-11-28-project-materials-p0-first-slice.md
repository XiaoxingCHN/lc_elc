# 任务：项目用料 P0 第一段

- Status: done（已部署生产；客户端候选未构建）
- 目标：实现项目、BOM 版本、用料单提交/查询/取消，管理员按真实实物袋发料，以及 Web 我的用料单和管理员队列。
- 验收：契约中的 10 个项目/用料接口、同账号可见、BOM 快照、按袋可用量预览、提交无库存写入、跨公司与成员权限、按实袋发料并回写进度。
- 允许修改目录/接口：`lab_workflow`、`lab_team_web`、`lab_eda`、`plugins/jlc-eda`、bore 网关模板与测试、需求文档。
- 业务不变量：提交不扣库存；实物发料调用现有库存事务；同 C/SN/袋关系不变；管理员角色服务端校验。
- 基线/源清单：`b3a80fb`；server `source-server-project-materials-p0-20261128-r4.json`（active），EDA `source-eda-project-materials-4.3.0-20261128-r2.json`；client `source-client-1.4.2-28-20261128.json`（active，未构建）。
- 实施：契约 → 后端模型/API → Web 查单/队列/发袋 → EDA 提交 → 审查修复 → 隔离 ORM/HTTP 验收 → 浏览器验收 → 源清单。
- 测试（2026-11-28 复跑）：后端纯 26、Web 静态 23、Node 5、EDA 166、网关配置 22、Flutter 定向 18；隔离 Odoo 19（WSL 命名空间 + PostgreSQL 14）**29/29**、0 failed 0 error；headless Chrome 两条整袋链路通过；仓库检查 PASS（0 错误、16 条既有载荷告警）。
- 部署：2026-11-28 生产升级三模块，退出码 0、0 ERROR、服务 active、`/web/login` 200；网关 release `p3-public-20261128-p0` 已 reload；公网新页面 303、接口到达 Odoo。备份 `/var/backups/lc-elc/20261128T122243Z-before-upgrade`。
- 验收中修复：外层/内层请求键冲突、详情缺 `can_issue`、前端未保存 `state.detail`、二次取消错误码、回放标记未返回、候选版本未递增。
- 扫袋整袋：2026-11-29 实现 `whole_bag` 协议、客户端扫袋入口与网页自动加袋；服务端 .7/.6 已部署，客户端 1.4.3+29 三端已构建并发布 stable（547 通过/5 跳过）。
- 未验证/未做：真实账号真机扫码整袋、真实 EDA 宿主提交、Web 端项目创建/提交表单、P1 采购到货与结项。
- 发布：服务端已部署；客户端仅源码候选；未提交 Git。

[交接](../handoffs/2026-11-28-project-materials-p0-first-slice.md) · [P0 契约](../../docs/requirements/PROJECT_MATERIALS_P0_CONTRACT.md)