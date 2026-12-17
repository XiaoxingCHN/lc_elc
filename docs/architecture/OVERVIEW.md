# 当前系统架构

## 数据流与责任

```text
Windows / Android / Linux（共享Flutter源） ───HTTP会话───┐
自有 Web 仓库（lab_team_web） ───Odoo 会话────────────┤
嘉立创 EDA 专业版插件 ───EDA 密钥 → lab_eda──────────┤
                                                      ▼
                    Cloudflare Tunnel → nginx 127.0.0.1:18443（精确 location 白名单）
                                                      ▼
Odoo19：lab_catalog + lab_inventory + lab_workflow + lab_team_web + lab_eda
  │ 权限由服务器会话/用户组决定；业务写入走统一库存作业方法
  ▼
PostgreSQL：资料库、物料、库存、袋/批次追溯、领用/归还、项目用料、拣货单、工程资料

立创中文站 → 采集器 → SQLite供应商资料快照
                        │ 独立导入服务（不是直接修改库存数量）
                        └──→ lab_catalog商品/参数/分类
```

公网只经 nginx 的精确 `location =` 白名单放行，未登记路径一律拒绝；新增 EDA bearer 端点
必须同时登记白名单，否则插件在公网拿到 404。契约测试会从 `lab_eda_api.py` 的 `auth='none'`
路由反查白名单，漏一条即失败。

按需抓取以官方 SMT 资料优先；资料完整时跳过 wmsc。缺图片或数据手册的 SMT 条目标记
`lab_enrich_pending`，由 5 分钟后台 cron 非阻塞补全，失败最多尝试 5 次。

Flutter只缓存公开资料和安全登录状态，没有第二套权威库存数据库。供应商库存是商城信息，实验室库存来自stock.quant/stock.move。UI显示隐藏不构成权限控制，所有业务仍要服务端鉴权。

## 组件边界与维护源

| 组件 | 唯一源码 | 责任 |
|---|---|---|
| Flutter客户端 | src/flutter | 三端共享业务、登录、统一搜索、扫码、标签预览、公开缓存 |
| lab_catalog | src/odoo/addons/lab_catalog | 资料导入、分类/参数筛选、统一列表与网页仓库、缓存资产、按需抓取（SMT 优先与后台补全） |
| lab_inventory | 同级lab_inventory | product/stock扩展、SN和库位、库存字段与映射 |
| lab_workflow | 同级lab_workflow | 入库/领用/原单归还、袋追溯、已录入/个人持有与消耗记账、幂等、QR/A4标签、三档业务角色、项目/子板/BOM、拣货单 |
| EDA 插件 | src/jlc-eda/src | 主模块与 iframe，使用 EDA 密钥访问 Odoo，负责器件查询、BOM 领用、项目用料提交与工程资料归档 |
| lab_eda | src/odoo/addons/lab_eda | 校验库存管理员发放的密钥，按绑定用户执行库存业务，管理员代领另记领用人 |
| lab_team_web | src/odoo/addons/lab_team_web | 自有网页入口、库存概览、冻结检索与两阶段加载、库位树、库存管理、项目管理中心与工程资料下载 |
| 采集器 | deploy/ubuntu22.04/crawler | 中文采集、去重、断点、过滤与一致性快照 |
| 导入器 | src/odoo/addons/lab_catalog/tools/import_catalog.py | SQLite到供应商资料模型，保留实验室库存语义 |
| 服务编排 | maintenance/audit/lcsc/systemd | 归档的每日03:30启动/05:30停止 unit；2026-11-08 起日常更新改为按需抓取，两个夜间 timer 已停用（disabled），采集器仅作手工全量重建 |

保留crawler在server的内部相对布局，是为了安装脚本和依赖准备脚本能复用同一源，不在services再复制第二份可编辑源码。services只负责编排和运维入口。

## 主数据与标识

- 供应商器件用立创编号去重，绑定后的实验室物料与资料合并成一张卡片。
- 多库位/批次数量在一张卡汇总，详情展开；有本地库存优先。
- 器件 SN 标识实验室档案，袋或批次使用追溯码，库位使用稳定库码。库位层级来自 Odoo 父级关系，调整路径后保留库位 ID 和库存关联。
- 器件标签只有一个追溯二维码；SN、库位、参数可作文字。库位标签单独用库码。
- 领用绑定系统账号、项目说明和原领料行；归还只回补允许归还的原领用数量，不能随意制造库存。
- 「已录入」是制袋后的个人持有状态，只有 `owner_id` 归属记录，不建立袋/批次/库存移动，不增加可用库存；扫码用 `lab_pending_resolve` 查看详情。
- 库存事务要使用业务API、幂等键和服务端权限，不从客户端直接更新stock.quant。

## 环境分离

已知生产192.168.31.105:8069、数据库LcHardwareHouse、正式 HTTPS 域名 team.l-creation.club（旧域名 lc.rm.com 已停用）仅供定位，真实账号密码与odoo.conf不在仓库。维护者应为本地/测试环境使用独立配置，不把生产作为自动测试默认目标。

deploy/ubuntu22.04/systemd是旧离线安装模板；maintenance/audit/lcsc/systemd是归档时只读导出的实际服务定义。二者用途不同，不可混称同一环境。全新Ubuntu22.04包为cp310；生产已存在cp312，见CURRENT_STATE。
