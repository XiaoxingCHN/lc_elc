# 当前维护交接

更新于 **2026-12-03**。历史交接已归档进 TOMC 记忆，仓库不再保留按日期堆叠的交接列表。

## 现在的状态

生产与版本矩阵见 [CURRENT_STATE](../docs/operations/CURRENT_STATE.md)，未完成项见
[KNOWN_GAPS](../docs/operations/KNOWN_GAPS.md)。一句话：三模块已部署，客户端 `1.4.4+30`
三端已发布 stable；EDA 插件 `4.5.2` 已构建但未在真实宿主验收；`lab_team_web 19.0.1.3.8`
已于 2026-12-03 部署到生产（器件详情页 500 修复）。

## 最近轮次（2026-12-02 修复，2026-12-03 部署）

1. EDA 插件 4.4.1 → 4.4.2：宿主沙箱把全局 `URL` 置为 `undefined`，旧的 `new URL()` 必然抛错，
   「保存并连接」因此永远报地址无效；改为自包含解析器，并按 WHATWG 补齐点段折叠、`%40` 凭据、
   非法 IPv4、控制字符四处差异。
2. `lab_team_web` 19.0.1.3.7 → 19.0.1.3.8：模板对 `datetime` 做 `[:10]` 切片导致器件详情页 500；
   改用 `format_date` 并按用户时区显示，补 7 项测试。
3. 包测试的假宿主沙箱补齐为宿主实际的 116 个被屏蔽全局，新增静态守卫。
4. 已推送 `main`，最新提交 `4a0665e`。
5. 2026-12-03 部署 19.0.1.3.8 到生产：备份 → 停服 → 换码 → `-u` → 健康检查 → 起服，
   退出码 0、0 条 ERROR；同时把生产实装的 `lab_catalog 19.0.2.0.26` 源码同步回仓库。
6. EDA 插件 4.4.2 → 4.5.0：新增「检查更新」与静默检查，读公开端点
   `/lab/api/eda/plugin/latest`。服务端 `lab_eda 19.0.1.0.6` 与网关规则
   `p3-public-20261203-v1` 已部署（GET 200 / POST 403）。公告参数未填，`data` 仍为 `null`。

细节见[本轮交接](handoffs/2026-12-02-eda-4.4.1-config-save-fix.md)。

## 上一轮做了什么（2026-11-30）

1. 服务端升级 `lab_workflow 19.0.2.0.9` / `lab_team_web 19.0.1.3.7` / `lab_eda 19.0.1.0.5`。
2. 网关重建 `p3-public-20261130-v2`（146 location），随后为补 `catalog/value_match` 再发 v3（147）。
3. 公网 530 定位为 cloudflared 缓存 Clash fake-ip 边缘地址，重启后恢复。
4. 客户端 `1.4.4+30` 三端构建、签名、stable 切换，公网清单验签通过。
5. 修复插件端点缺口，新增网关契约测试从后端 bearer 路由反查白名单。
6. 文档重构：删除 208 份按日期堆叠的历史 markdown，内容并入 TOMC 记忆；重写
   README、CURRENT_STATE、KNOWN_GAPS、GITHUB、PROJECT_LAYOUT、各组件入口；新增
   [AUTH_AND_EQUIVALENCE](../docs/architecture/AUTH_AND_EQUIVALENCE.md) 与
   [TEAM_WEB_AUTH_CONTRACT](../docs/architecture/TEAM_WEB_AUTH_CONTRACT.md)。全仓死链 0。

细节见[2026-11-30 交接](handoffs/2026-11-30-deploy-and-client-1.4.4-30.md)。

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

1. **EDA 插件 4.5.2 真实宿主验收**（唯一实质阻塞）。服务端端点已上线，但公告参数与下载地址还没填。
2. 真实设备下载与覆盖安装。
3. v2 架构图后续项：iBOM 预览、替代料向上归因、三层正交权限、BOM 冗余退库、
   采购入库缺料匹配、MOQ 采购导出、历史 project 文本迁移。
