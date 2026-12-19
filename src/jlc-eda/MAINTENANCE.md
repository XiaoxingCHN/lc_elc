# EDA 4.x 维护入口

当前本机候选 `5.0.0`：`src/jlc-eda/build/lab-inventory-odoo_v5.0.0.eext`。现行分发成品仍为 `4.6.0`，统一成品 `releases/current/lab-inventory-odoo_v4.6.0.eext`（141,615 B / `1fa4627f…3f1a`）。自更新读服务端 `/lab/api/eda/plugin/latest`；该端点与网关规则已随 `lab_eda 19.0.1.0.6` 上线（公告参数未填时返回 `null`）。
**未在真实嘉立创 EDA 宿主验收**，也没有自动分发渠道——只能由用户手动导入。

## 源码布局

| 目录 | 作用 |
|---|---|
| `src/main/` | 扩展主模块：配置、Odoo 客户端、面板桥接 |
| `src/iframe/` | 业务面板界面 |
| `src/shared/` | BOM 解析、等效件与四桶分类、只读边界守卫等纯逻辑 |
| `src/tests/` | 单元测试与打包测试 |
| `scripts/` | 构建与校验 |

4.x 用 EDA 密钥直连 Odoo `lab_eda`，不需要本机桥接，也不需要 Node 运行时；Node 与 npm 只用于构建。
内部消息通道只在扩展与面板之间通信。

## 构建与验证

```sh
npm ci --cache ../../dependencies/npm-cache --no-audit --no-fund
npm run test:all
npm run verify
```

- 构建会清空本组件的 `build/` 与 `dist/`（生成物，Git 排除）；候选打包留在 `local/staging/`，核验后现行成品统一放根 `releases/current/`，旧版本归档到 `releases/history/<版本>/`，不覆盖旧包。
- 构建前冻结 source manifest；`package.json` 与 `extension.json` 的版本号必须一致。
- 单元测试与包测试通过不等于实机通过。真实宿主的导入、面板交互与 `getProjectFile` 结果需另行验收。
- 离线恢复必须先有完整 npm 缓存，不能把「有 node_modules」写成「`npm ci --offline` 通过」。

## 职责边界

插件是设计期助手，不是第二个库存系统。V5 固定三个顶级页签：`项目与备料`（默认）、`器件与库存`、`连接与诊断`。
保留：项目/子板绑定、BOM 四桶与替代提示、iBOM 同步、项目用料申请与只读进度、工程资料归档、只读器件/库存/库位/袋查询、一键放到原理图、连接与诊断日志。

**V5 不提供任何库存写路径。** `src/main/api.js` 不暴露 `issue` / `receipt` / `returnStock` / `outbound` / `picksDispatch` / `picksCancel`，
`src/shared/outbound.js` 仅作只读拒绝守卫，`src/main/index.js` 对旧版 `inventory.*` 与 `picks.dispatch/cancel/reserve/confirm`
请求返回中文只读说明。不要为了「顺手」把写库存状态机加回 iframe：三套状态机正是历史上误报成功与重复领用的来源。
入库（含制袋贴标）、单件领用、按原领用单归还、拣货确认与扫码追溯只在 Odoo 网页端与 Flutter 客户端实现。

## 等效件规则

判定逻辑在 `lab_inventory/tools/equivalent_match.py`（纯逻辑，可离线测试），检索在
`lab.catalog.item.equivalents()`。规则、硬冲突清单与「绝不自动替换」的约束见
[认证与等效件判定](../../docs/architecture/AUTH_AND_EQUIVALENCE.md) 第二节。

## 密钥与权限

密钥由库存管理员在网页端「管理 → EDA 插件密钥」发放，绑定到具体账号，服务端只存 sha256，
不存明文；吊销立即生效。设计细节见
[认证与等效件判定](../../docs/architecture/AUTH_AND_EQUIVALENCE.md) 第一节。

插件端把密钥明文保存在本机 EDA 配置里（EDA 扩展拿不到 Windows DPAPI），与浏览器保存密码同一水位；
其他能读 EDA 配置的本机程序可能取得它，管理员在离职或泄露时吊销即可。

## 历史版本

3.x 的本机 Node 桥接、配对码与 DPAPI 凭证文件已随 4.0.0 移除，相关记录归档进 TOMC 记忆
（`lc-elc-eda-4.0`、`lc-elc-eda-plugin-3.2`）。旧版本的包哈希只对应其自身，不要拿来核对当前成品。
