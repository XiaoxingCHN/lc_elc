# 人机共同维护规范

先读 README.md、maintenance/registry/components.json、docs/operations/CURRENT_STATE.md 和 docs/development/WORKFLOW.md。当前工作不是旧原型。目录可移动，不要把本机用户名或F盘路径写入正式脚本。

## 权威源码

- src/flutter：三端共享Flutter源码，一处修改后验证受影响平台。releases/current 与已登记的历史成品是不可变产物，不能当源码改；旧组件 releases 目录只作历史登记与保留。
- src/odoo/addons：本项目 Odoo 模块的唯一源码。deploy/ubuntu22.04 保留运维脚本与辅助 Python 的同级布局及 crawler，生产 unit 历史快照在 maintenance/audit/lcsc/systemd。
- src/jlc-eda：EDA 4.x 扩展源码，通过 Odoo `lab_eda` 与绑定用户的 EDA 密钥连接。Node 和 npm 仅用于构建，旧本机桥接随历史版本保管。
- dependencies：恢复工具和离线载荷；本机数据、归档实物和成品由 Git 排除；各目录的索引、恢复说明和来源登记随仓库维护。

## 每次接手

1. 查看 git status，阅读相关目录README和最近交接文档，确认需求、当前版本、未完成项。
2. 以 registry/component、release-source与验收记录为准；文件存在或构建exit0不等于业务通过；历史通过不等于当前已重测。
3. 用 maintenance/templates/TASK.md 记录任务目标、可修改目录、依赖、测试和交付。不相互覆盖源码。并行只在用户授权或指令要求时使用。
4. 改动前确定是否只是归档、文档、本地开发或生产部署。不得因读到历史脚本而自动执行上线/清库/卸载模块。

## 设计系统

三端（网页 / Flutter 客户端 / EDA 插件）的视觉规范在 `docs/design/`：

- `tokens.json`：色板、圆角、间距、模糊的**唯一权威**，含各端现有变量名对照
- `PRINCIPLES.md`：不可违反的硬规则 + 已知偏离清单
- `components.md`：组件结构、状态与反例
- `maps/{web,app,eda}.html`：三端功能地图
- `inventory-*.json`：界面/组件/不一致的清点数据（带 file:line）

改任何 UI 之前先读 `tokens.json` 与 `components.md`。`repo_check` 会校验
「CSS 不引用未定义的自定义属性」与「荧光绿填充不配白字」。

## 业务不变量

实验室数量以Odoo stock.quant/stock.move为权威；供应商库存不能混入。绑定同立创料号应统一展示、有本地库存前置、库位/袋在详情展开。领用人必须系统账号；归还关联原领料。实物标签仅一个追溯QR，库位另用库码。Flutter 离线仅访问已缓存的公开资料，连续十天无成功登录时重新验证，登录凭据使用 OS 安全存储。EDA 密钥保存在扩展的本机配置，由库存管理员发放和吊销。

## 安全与权限边界

- 禁止把密码、cookie、token、真实odoo.conf、Android签名私钥、数据库或聊天日志提交到Git，即使是私有仓库。诊断输出只显示路径、计数和哈希。
- 模板是模板；192.168.31.105、LcHardwareHouse、team.l-creation.club只是既有环境说明，不是默认测试靶场。
- 生产写入、重启、升级、恢复、卸载、导入、爬虫启动/计划任务注册需本轮用户授权或持续有效的明确授权。归档任务不授权这些动作。
- 库存依赖stock/product/mrp等不能按应用名字删除。服务器只允许项目相关更改；Docker/网络/其他业务服务不在范围内。
- 备份、恢复、递归删除需校验绝对目标包含关系；不要跨junction/symlink破坏原目录。不得读取真实凭据来补文档。

## 完成与发布

运行 python tools/repo_check.py，必要时 --verify-payloads。对改动运行有意义的组件测试，保存命令、环境、退出码、非零测试数量和未测试项。无法执行的检查标blocked/skipped，禁止算PASS。

发布前冻结完整源清单，用 tools/release.py snapshot 登记文件和版本；新快照用--activate更新active-sources.json，旧manifest和产物关联不可改写；成品必须记录source manifest、SHA256、构建环境和签名公证书。客户端版本不要与Odoo模块版本混为一个版本。更新CHANGELOG和CURRENT_STATE；旧包不可覆盖。

任务结束写maintenance/templates/HANDOFF.md规定的交接，不记录隐私。没有通过的事项写清剩余工作。不要自创远端仓库或推送；GitHub准备流程见docs/operations/GITHUB.md。

## 本机 TOMC 记忆

项目笔记存在两个 TOMC 存储，都不进 Git：

- **用户级（现行）**：已安装的 TOMC MCP 服务写入 `~/.tomc/memory.sqlite3`。当前 `lc-elc-*`
  notebook（架构、生产状态、构建与发布、项目用料、安全边界、未完成项）都在这里。
- **仓库级（旧）**：`<仓库>/.tomc/memory.sqlite3`，用 `python .tomc/memory.py list|recall|remember`
  读写，说明见 `.tomc/README.md`。内容是更早的文档快照。

两个存储互不同步；接手时先看用户级，再按需读仓库级。记忆是有日期的文档快照，不替代最新源码、
登记表和验收证据，也不扩大生产授权。只显式保存已授权项目资料，不自动收集当前对话或任何凭据。
两个目录都不存在时直接按上述权威文档接手，无需阻塞维护。

## Agent skills

### Issue tracker

任务单以 `maintenance/tasks/` 下的 Markdown 文件为准，模板为 `maintenance/templates/TASK.md`。See `docs/agents/issue-tracker.md`.

### Triage labels

使用默认的五个 triage 状态角色，记录在任务文件顶部的 `- Status:` 行。See `docs/agents/triage-labels.md`.

### Domain docs

Single-context：根目录 `GLOSSARY.md` + `docs/adr/`。See `docs/agents/domain.md`.
