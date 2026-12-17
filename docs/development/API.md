# API维护入口

[源码路由表](../../maintenance/registry/routes.json)由 `tools/generate_routes.py` 解析纳入维护的控制器生成。表中包含 URL、处理器和路由选项，动态拼接路径在登记里写作 `dynamic-route`，实际路径查对应控制器。生产是否部署某条路由以[运维状态](../operations/CURRENT_STATE.md)为准。

两阶段入库新增 pending 接口与标签类型的请求、权限、幂等和返回语义见[实现契约](TWO_STAGE_RECEIPT_IMPLEMENTATION.md)。
2026-12-10 起待入库新增 `POST /lab/api/inventory/pending/enter`（已录入/个人持有，不写库存）；
列表 `state` 支持 `open`（待入库+已录入）与 `entered`，详见同一契约。

```sh
python tools/generate_routes.py
python tools/generate_routes.py --check
```

变更API时同时检查server方法的真实输入、返回JSON信封、权限和幂等语义，更新客户端lab_api_client.dart与EDA调用方。路由表不是完整业务schema，不会自动证明权限或库存事务正确。

旧business_api_contract.json/catalog_api_contract.json原稿保存在local/archive/docs-original，可能早于最近修复，不能用它们覆盖当前实现。确认其内容后才可作为新的契约基线。

客户端更新器新增两个普通GET接口，独立于上述库存JSON-RPC：`/lab/client/updates/manifest`为匿名最小签名清单，`/lab/client/updates/assets/{release_id}/{filename}`要求合法登录及lab角色。状态码、签名载荷、平台匹配及发布布局见[实现契约](CLIENT_UPDATE_IMPLEMENTATION.md)。三端正式 stable 的版本和候选状态见[当前状态](../operations/CURRENT_STATE.md)。

`/lab/api/inventory/locations` 返回 `locations`；`with_tree: true` 增加 `ancestors`，`with_stats: true` 返回本库位统计。创建库位可传 `parent_id`。移动走 `/lab/api/inventory/location_update`，发送 `update_parent: true`、`parent_id` 和 `request_key`；顶层用 `parent_id: false`。同一次移动重试复用请求号，创建端点未采用同样的重放契约。写入必须通过服务端库存管理员权限校验。EDA 扩展使用 `lab_eda` 的独立密钥接口，Web 和 Flutter 继续使用 Odoo 会话。

器件抓取 `/lab/api/catalog/fetch` 以官方 SMT 资料优先：资料完整时不再请求 wmsc；缺图片/手册的
SMT 条目由 `lab_enrich_pending` 标记并交 5 分钟后台 cron 非阻塞补全（失败最多 5 次）。
抓取只更新目录与供应商资料，不创建本地库存。

统一检索 `/lab/api/catalog/search` 支持 `stock_only`（仅有库存）与 `without_stock`（仅无库存）；
两者同时传入时 `stock_only` 优先。网页器件检索首屏只拉有库存页，翻完后由「加载更多」按需切换
无库存页；`without_stock` 与 `stock_only` 同时受游标分页约束，均不混入供应商数量。
网页库存概览页面路由为 `/team/lab/overview` / `/lab/overview`，数据来自同一 `search_unified`
与 `/lab/api/inventory/locations` 背后的 `lab_locations(with_stats=True)`，不新增写接口。

## 手机 App ↔ 服务器接口总览

网页与 Flutter 共用 Odoo 会话：Flutter 向 `/web/session/authenticate` 提交登录并取得
`session_id` cookie，随后通过同一会话调用 `/lab/api/...` JSON-RPC。EDA 不使用该浏览器会话，
而是用 `lab_eda` 发放的 bearer 密钥。按功能分组的入口如下：

| 分组 | 路径 / 契约 |
| --- | --- |
| 会话与资源 | Odoo `/web/session/*`；`/lab/api/asset`（登录后读取器件图片/手册资源） |
| 器件资料 | `/lab/api/catalog/{search,supplier_search,detail,equivalents,categories,facets,fetch,fetch_status,bind,create_material}` |
| 库存作业 | `/lab/api/inventory/{bootstrap,locations,location_create,location_update,bags,bag,resolve_code,receipt,issue,return,issues,history,pending/*,legacy_stock,adopt_stock}` |
| 权限、库位与密钥 | `/lab/api/inventory/{mapping_*,members,member_set_role}`、`/lab/api/admin/*`；`/lab/api/lcsc/keys` 与 `key_*` 为管理员维护的立创开放平台密钥池 |
| 项目、拣货与领料单 | `/lab/api/projects/*`、`/lab/api/picks/*`、`/lab/api/requisitions/*` |
| 标签 | `/lab/api/labels/plan`、`/lab/api/labels/preview`；PDF 为 `/lab/labels/pdf`（POST + CSRF） |
| EDA | `/lab/api/eda/*`（bearer）；公开只读更新公告 `/lab/api/eda/plugin/latest` |
| 客户端更新 | `/lab/client/updates/manifest`（匿名签名清单）与 `/lab/client/updates/assets/{release_id}/{filename}`（登录后下载） |

本表与客户端常量 `src/flutter/lib/services/lab_api_client.dart`、当前控制器对应；完整路由登记见
`maintenance/registry/routes.json`（AST 派生 164 条，动态拼接路径登记为 `dynamic-route`，实际路径以
控制器为准）。字段、权限、幂等与错误语义仍以各契约文档及源码为准，不能只凭路由存在推断业务正确。
