# 维护交接：2026-12-17 网页库存概览 500 修复

## 用户目标与已确认边界

- 用户报告登录后网页出现 `Internal Server Error 内部服务器错误`，并追问从 PartLab 借鉴的功能为何没有上线、EDA 插件项目用料页也未体现。
- 用户澄清 `f860c60a-7a1a-4162-8b16-40211c285abb` 是 Antigravity 会话。已读取该会话生成的 `partlab-survey.md`、`partlab-eda-plugin-study.md`、`next-version-tri-platform-plan.md`。
- 用户随后明确回复「部署」，授权将本修复升级至生产 Odoo。本轮未改公网网关、未改客户端 stable、未改其他 Odoo 模块、未覆盖旧发布包、未提交或推送。

## 当前权威源码、分支和版本

- 仓库：`F:\lc_elc`，分支 `main`，基线提交 `fcf3821`。
- 生产已部署：`lab_team_web` `19.0.1.4.0 → 19.0.1.4.1`。
- 活动 server 清单：`maintenance/registry/source-server-web-overview-percent-20261217.json`（通过 `tools/release.py snapshot --activate` 生成）。
- 生产其余模块保持：`lab_catalog 19.0.2.0.33`、`lab_workflow 19.0.2.0.11`、`lab_eda 19.0.1.0.7`、`lab_inventory 19.0.1.1.3`。

## 已完成工作与实际证据

- 根因：`src/odoo/addons/lab_team_web/views/pages.xml` 在 QWeb 表达式中使用 `'width:%.2f%%' % lc_health_pct...` 和 `'width:%.1f%%' % proj...`。Odoo 19 加载视图时把 `%%` 折成 `%`，渲染前变成 `'width:%.2f%'`，触发 `ValueError: incomplete format`，导致 `/lab/overview` 整页 500；带 BOM 行的项目进度条同样受影响。
- 修复：`tools/paths.py` 新增 `format_width_style()`；`controllers/pages.py` 预计算 `lc_health_styles` 与 `progress_style`；`views/pages.xml` 只输出预计算样式。`__manifest__.py`、`controllers/common.py`、`components.json` 同步升至 `19.0.1.4.1`。
- 回归：`test_paths.py` 增加宽度样式单元测试；`test_wave3b_wave4_web_contract.py` 增加控制器预计算断言、版本断言和所有 `views/*.xml` 禁止 `%%` 的检查。
- 验证：
  - `lab_team_web` 纯 Python 全量 284 项通过 / 4 跳过，exit 0。
  - 隔离 Odoo 19 + PostgreSQL 14 安装、登录后 `/lab/overview` 与 `/team/lab/overview` 均返回 200；页面出现健康条 `width:50.00%` 与项目进度条样式；Odoo 日志无 ERROR/CRITICAL/Traceback/Exception，exit 0。
  - `tools/generate_routes.py` 重新生成 180 条路由，仅 `pages.py` 行号变化；`--check` 通过。
  - 生产只读预检：odoo/nginx/cloudflared active，`lab_team_web 19.0.1.4.0`，其余四模块与基线一致，磁盘剩余约 221 GB。
  - 生产升级：检查脚本以校验和固定后以 root 执行；备份 `/var/backups/lc-elc/20261217T132328Z-before-upgrade`（filestore 归档 sha256 `dbf50a7425adbffbb6d1d886a10d8eb2679650d5b536c63dd3b6f6624e56c241`）；`upgrade_modules.sh` 退出码 0、0 条 ERROR/CRITICAL/Traceback；`lab_team_web 19.0.1.4.1` installed；81 个模块文件逐文件一致；`ir_ui_view` 中 `lab_team_web.page_overview` 已含 `lc_health_styles`；odoo/nginx/cloudflared active；回环 `/web/login` 200；公网 `/team` 200，`/lab/overview` 与 `/team/lab/overview` 匿名 303 跳转登录。
- PartLab 核对结论：库存健康分布、低库存预警、项目配套进度、全局/单件阈值、笔记、CSV 导出、参数对比、4 桶/替代料/自备件、iBOM 等已在网页源码中；概览 500 阻断了其中一部分的可见性。其余功能分散在各业务页，没有单独 PartLab 工作台。整库 CSV/JSON 恢复与版本化备份、空态引导、库位模板等仍未实现。
- EDA 核对结论：`src/jlc-eda` 已到 `4.9.0`（源码候选），但正式分发成品仍登记 `4.6.0`；截图是「项目用料」页签，只显示 PCB iBOM 同步入口，其他新增能力在其他页签或入口，真实宿主验收仍未完成。

## 剩余工作与阻塞

- 生产真实账号登录后的概览、健康条和项目进度条浏览器回归待验收（本轮无生产账号凭据）。
- Odoo HttpCase 本轮未跑。

## 依赖和产物

- 测试用隔离与部署脚本保留在 `local/staging/`（Git 忽略，不进正式仓库）。
- 生产部署状态与日志保留在 `/var/lib/lc-elc-bore/rollout-20261217-web-overview-percent/`。
- 未生成或覆盖任何正式发布包。

## 生产状态和回滚

- 本轮仅变更生产 `lab_team_web` 模块，未改网关、其他模块、客户端 stable 指针。
- 升级前备份：`/var/backups/lc-elc/20261217T132328Z-before-upgrade`；恢复会回退备份后的业务写入，需另行核对。
- 源码回滚清单：`maintenance/registry/source-server-tri-platform-20261217.json`；回滚目标版本 `lab_team_web 19.0.1.4.0`。
