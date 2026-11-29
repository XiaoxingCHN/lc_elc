# 维护交接：2026-11-25 器件图片与分类精简评估

## 用户目标与已确认边界

先交付服务端小版本的评估。重点是立创器件图片、电子元器件目录，以及 Web 和现行 Flutter 客户端的兼容性。报告把分类精简定义为浏览导航范围调整，并保留有效历史筛选和详情链接。这是本轮技术建议。

## 当前权威源码、分支和版本

源码基线为 `feat/receipt-param-search` 的 `7bf643339986890d460973dba793e3586979f088`。生产最近一次记录为 `lab_catalog 19.0.2.0.23`、`lab_team_web 19.0.1.3.1`，本地 `lab_catalog 19.0.2.0.24` 为另一处修正的候选。Flutter 现行 stable 为 `1.4.0+26`。[当前状态](../../docs/operations/CURRENT_STATE.md)

## 已完成工作与实际证据

首版定位了官方兜底空媒体、媒体指纹缺项、快照提前跳过和全量分类导航。修订版进一步核对了 URL 缓存与服务端淘汰逻辑，建议将分类独立交付，图片试点使用版本化 Odoo 附件和同源读取。验收新增同地址换图、并发失败、上游中断、备份恢复和账号切换。[评估报告](../audit/2026-11-25-catalog-images-and-categories-assessment.md)

本机 Windows，Python 3.15.0。以下为首版评估已执行的现有基线，属于现有实现的测试记录。修订版未验证新增设计。

| 命令 | 实际结果 | 退出码 |
| --- | --- | --- |
| `python server/ubuntu22.04/odoo_addons/lab_catalog/tests/test_lcsc_remote.py` | 25 项通过，网络模拟 | 0 |
| `python server/ubuntu22.04/odoo_addons/lab_catalog/tests/test_lcsc_openapi.py` | 23 项通过，网络模拟 | 0 |
| `python server/ubuntu22.04/odoo_addons/lab_catalog/tests/test_asset_cache.py` | 23 项通过，现有缓存和代理测试 | 0 |
| `python tools/repo_check.py` | 55 项通过，0 错误，16 条本机载荷或准备状态告警，生产访问及严格载荷模式均关闭 | 0 |

## 剩余工作与阻塞

实施前采集限定样本的生产基线，核对官方图片字段和权限，确认分类分布及当前客户端取图情况。隔离 ORM、HTTP、Web 和 Flutter 三端视觉验收，以及回填和回滚演练均未执行。以报告中的验收矩阵作为实施检查项。

## 依赖和产物

评估报告、任务记录与本交接均为本地 Markdown。若实施需要历史快照，按 registry 的 `catalog-sqlite-file` 找到已获授权的位置并只读访问。本机仓库检查列出该载荷缺失，本轮使用源码与模拟样本完成评估。

[任务记录](../tasks/2026-11-25-catalog-images-and-categories-assessment.md)

## 生产状态和回滚

本轮工作限于本地源码审查、现有测试及文档，生产无变更。实施时分别准备旧模块和本批媒体字段的恢复依据，按报告中定义的批次写入范围演练。
