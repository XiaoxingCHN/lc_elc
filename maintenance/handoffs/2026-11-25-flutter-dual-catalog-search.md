# 维护交接：2026-11-25 Flutter 双源检索

## 用户目标与边界

器件库和作业选料只搜一次，同时查本地和立创；本地先出，立创补入同一列表。同 C 合卡，立创数量不算实验室库存，不自动选料。

## 权威源码和版本

`clients/app` 共用源码；基线 `7bf6433`。后续已构建并发布 `1.4.1+27` 三端 stable。

## 已完成工作与实际证据

- 新增 `catalog_supplier.dart`：供应商响应模型、C 号规范化、同 C 合并和仅库存规则。
- `LabApiClient` 新增 `/lab/api/catalog/supplier_search`，限制查询长度，`limit ≤ 20`。
- `CatalogNotifier` 并行请求，本地先发布；`_seq` 丢弃切换查询后的迟到供应商结果；供应商超时独立。
- 器件库和 `CatalogSuggestField` 共用同一合并行为；纯立创候选可以选中但绝不自动提交；卡片明确显示「立创资料 / 含立创资料」和商城库存。
- 迁移两条旧断言，从「全部请求只有一个」改成只数本地检索调用，避免把新增供应商调用误判为回归。

| 命令 | 实际结果 | 退出码 |
| --- | --- | --- |
| `flutter test test/features/unified/dual_source_catalog_test.dart --no-pub` | 17 通过 | 0 |
| `flutter test test/features/unified/catalog_suggest_search_test.dart --no-pub` | 28 通过 | 0 |
| `flutter test --no-pub` | 543 通过，5 跳过 | 0 |
| `flutter analyze` | 无 error / warning；130 条 info（含本次 4 条构造函数风格提示） | 1（项目 info 规则） |

## 剩余工作与阻塞

真实服务端端点、真实立创网络、Windows/Android/Linux 实机、离线缓存和切换账号需后续验收。Flutter 子代理在运行中被外部 API 积分中断，主会话接管并完成测试修复。

## 依赖和产物

无新依赖或产物；源码可继续构建。发布前需升客户端版本、冻结源清单并构建三端。

## 生产状态和回滚

生产与 stable 未变更。回滚只需放弃本次客户端源码；旧成品不受影响。