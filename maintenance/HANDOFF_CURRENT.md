# 当前维护交接

更新于 **2026-11-30**。历史交接已归档进 TOMC 记忆，仓库不再保留按日期堆叠的交接列表。

## 现在的状态

生产与版本矩阵见 [CURRENT_STATE](../docs/operations/CURRENT_STATE.md)，未完成项见
[KNOWN_GAPS](../docs/operations/KNOWN_GAPS.md)。一句话：三模块已部署，客户端 `1.4.4+30`
三端已发布 stable，EDA 插件 `4.4.0` 已构建但未在真实宿主验收。

## 本轮做了什么（2026-11-30）

1. 服务端升级 `lab_workflow 19.0.2.0.9` / `lab_team_web 19.0.1.3.7` / `lab_eda 19.0.1.0.5`。
2. 网关重建 `p3-public-20261130-v2`（146 location），随后为补 `catalog/value_match` 再发 v3（147）。
3. 公网 530 定位为 cloudflared 缓存 Clash fake-ip 边缘地址，重启后恢复。
4. 客户端 `1.4.4+30` 三端构建、签名、stable 切换，公网清单验签通过。
5. 修复插件端点缺口，新增网关契约测试从后端 bearer 路由反查白名单。
6. 文档重构：删除 208 份按日期堆叠的历史 markdown，内容并入 TOMC 记忆；重写
   README、CURRENT_STATE、KNOWN_GAPS、GITHUB、PROJECT_LAYOUT、各组件入口；新增
   [AUTH_AND_EQUIVALENCE](../docs/architecture/AUTH_AND_EQUIVALENCE.md) 与
   [TEAM_WEB_AUTH_CONTRACT](../docs/architecture/TEAM_WEB_AUTH_CONTRACT.md)。全仓死链 0。

细节见[本轮交接](handoffs/2026-11-30-deploy-and-client-1.4.4-30.md)。

## 接手时先看

| 事项 | 位置 |
|---|---|
| 版本矩阵与生产状态 | [docs/operations/CURRENT_STATE.md](../docs/operations/CURRENT_STATE.md) |
| 架构与业务不变量 | [docs/architecture/OVERVIEW.md](../docs/architecture/OVERVIEW.md) |
| 认证与等效件规则 | [docs/architecture/AUTH_AND_EQUIVALENCE.md](../docs/architecture/AUTH_AND_EQUIVALENCE.md) |
| 网页认证与路由契约 | [docs/architecture/TEAM_WEB_AUTH_CONTRACT.md](../docs/architecture/TEAM_WEB_AUTH_CONTRACT.md) |
| 安全与权限边界 | [AGENTS.md](../AGENTS.md) |
| 项目知识快照 | TOMC 记忆 `lc-elc-architecture-current`、`lc-elc-build-and-release-playbook`、`lc-elc-open-work` |

## 下一步

1. **EDA 插件 4.4.0 真实宿主验收**（唯一实质阻塞）。
2. 真实设备下载与覆盖安装。
3. v2 架构图后续项：iBOM 预览、替代料向上归因、三层正交权限、BOM 冗余退库、
   采购入库缺料匹配、MOQ 采购导出、历史 project 文本迁移。
