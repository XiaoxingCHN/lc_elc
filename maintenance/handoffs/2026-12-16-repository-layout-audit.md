# 维护交接：2026-12-16 仓库目录审查

## 用户目标与已确认边界

审查整个仓库，找出目录难查、内容堆积和容易误操作的原因。使用工作区实际文件、Git 清单和源码引用作为证据。项目功能按用户要求暂缓。

## 当前权威源码、分支和版本

`main` @ `64c122c`，包含既有未提交改动。审查开始时有 1,063 个 Git 跟踪文件及 22 个未跟踪且未忽略的候选文件。组件版本以 [components.json](../registry/components.json) 为准，当前源码以 [active-sources.json](../registry/active-sources.json) 为准，生产版本以独立的部署证据为准。

## 已完成工作与实际证据

| 优先级 | 发现与影响 | 证据 |
| --- | --- | --- |
| P0 | 库存概览的 Odoo 路由和公网网关规则分开维护。两个概览路径都在路由登记中，但按仓库模板渲染出的网关均无对应规则，会落到默认 404。路由登记检查通过无法覆盖这个缺口。 | [Odoo 控制器](../../server/ubuntu22.04/odoo_addons/lab_team_web/controllers/pages.py)、[网关模板](../../server/ubuntu22.04/bore/nginx/bore-public-allowlist.conf.template)、[路由生成脚本](../../tools/generate_routes.py) |
| P1 | 工作区约 94 GiB 的主要体积集中在四个目录。构建历史和复制的工作树让同一个文件出现多次，也使 Git 枚举遇到 Windows 长路径警告。 | `local/` 45.12 GiB（其中 `local/build/` 25.54 GiB、`local/archive/` 18.96 GiB），`.claude/worktrees/` 24.18 GiB，`dependencies/` 21.45 GiB，`data/` 3.31 GiB。Claude 目录下有 4 份工作目录，其中 1 份仍登记在 Git worktree。 |
| P1 | 网页与部署入口散在多个目录。仓库前台在 `lab_team_web`，目录和检索在 `lab_catalog`，库存业务与作业接口分别涉及 `lab_inventory`、`lab_workflow`，公网入口另外走 `bore`。采集器安装用的 unit 和历史生产快照同名，状态输出间隔分别为 0.1 秒和 5 秒。 | [模块登记](../registry/components.json)、[安装用 unit](../../server/ubuntu22.04/systemd/lcsc-crawler.service)、[历史生产快照](../../services/lcsc/systemd-production/lcsc-crawler.service) |
| P1 | 当前状态与流水账混放。登记目录 270 个文件，其中 196 个为 `source-*.json`，约占本轮 Git 候选文件的 18%。版本信息在根 README、当前状态、服务器 README、交接中并行维护，上一轮升级脚本已报告成功，交接与状态文件仍描述候选未部署。 | [当前状态](../../docs/operations/CURRENT_STATE.md)、[当前交接](../HANDOFF_CURRENT.md)、[冻结脚本](../../tools/release.py) |
| P2 | 客户端平台目录有两层同名路径。以 Android 为例，`clients/app/android/` 是工程，`clients/android/` 是平台说明和成品。Flutter 内部还有旧首页和产品页面文件，现行旧路由已重定向到统一入口。 | [客户端入口](../../clients/README.md)、[路由](../../clients/app/lib/routes/app_router.dart) |
| P2 | 根目录有四个 Git 忽略的 SDK ZIP，合计约 380 MiB，另有 `Python/` 和名称为 `%SystemDrive%/` 的本机目录。Windows 标签 SDK 恢复脚本默认从根目录找 ZIP，直接搬会使默认恢复失效。 | [恢复脚本](../../tools/restore_niimbot_runtime.py)、[载荷登记](../registry/payloads.json) |

容量为文件逻辑大小，跳过重解析点、私有目录及不可读路径。历史压缩包和实际可回收容量需要按用途逐项核对。

`repo_check.py` 退出码 0，65 项通过，保留既有 `production-py312-rebuild` 警告。`generate_routes.py --check` 退出码 0，164 条一致。独立离线测试用占位 TLS 路径渲染，确认两条概览路由的状态均为已登记、未放行。线上网关配置及公网返回码本轮未实测。

## 剩余工作与阻塞

1. 对齐公网精确路由与现有认证规则，并在发布检查中覆盖指定的公开页面和对应网关规则。升级交接分别记录 Odoo 模块已升级、路由已放行、实际页面已验收。
2. 先整理本机树。识别工作树所属会话和未提交内容，检查构建目录是否被发布或回滚记录引用，再按可重建性分类。将日常 IDE 搜索集中在源码和现行文档。SDK 改路径前更新恢复工具、登记和说明。
3. 收敛日常入口。根 README 只做导航，当前生产状态集中在 `CURRENT_STATE.md`，变更历史保留在任务、交接、审计和冻结清单中。给登记目录提供按组件和当前/历史区分的索引。给采集器安装定义和生产历史快照分别标用途。
4. 源码逐组件整理。网页先按概览、器件、仓位、作业梳理入口及对应模块。客户端先核对旧页面的引用、路由兼容和测试，再决定退役范围。项目功能暂缓。

## 依赖和产物

保留已登记的 Odoo、Flutter、EDA 源码根及组件各自的 `releases/<version>/`。迁移现行路径时同时核对安装脚本、打包脚本、CI、文档链接和恢复流程，生成新源清单并保留旧清单与成品关联。这次记录只有审查任务与交接。

## 生产状态和回滚

本次结构审查只做本地验证。上一轮升级脚本报告完成并生成独立回滚点，公网入口与终验应在对应部署记录中核实。
