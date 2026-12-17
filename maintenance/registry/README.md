# 维护登记索引

| 要找什么 | 入口 |
| --- | --- |
| 各组件源码入口、版本和必须文件 | [组件登记](components.json) |
| 当前 Flutter、服务端、EDA 源码各自的冻结清单 | [当前源码指针](active-sources.json) |
| 已发布安装包、构建来源和校验值 | [成品登记](releases.json)、[发布入口](../../releases/README.md) |
| 可恢复的 SDK、离线载荷和工具链 | [载荷登记](payloads.json) |
| Odoo 控制器导出的路由清单 | [路由登记](routes.json) |
| 生产当前部署和待验收项 | [运维当前状态](../../docs/operations/CURRENT_STATE.md) |

`source-client-*.json`、`source-server-*.json`、`source-eda-*.json` 是按组件冻结的源码快照。查当前源码时从指针进入。查某个成品时以该成品记录引用的旧快照为准，旧快照与产物保持原位。
