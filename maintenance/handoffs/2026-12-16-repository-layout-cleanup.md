# 维护交接：工作区和入口整理

## 已完成

- 厂商 SDK 的四个原始 ZIP 从仓库根移到 [dependencies/vendor-sdk](../../dependencies/vendor-sdk/README.md)，共 398,440,071 字节，移动前后 SHA256 一致。Windows 恢复工具使用该默认位置，兼容旧根目录及显式 `--zip`。隔离恢复与复查均通过，11 个 x64 运行时文件无缺失、无哈希差异。
- 将 2 份独立验收克隆移到 `local/archive/build-checkouts-20261216/`，两份 Git HEAD 均保持一致。9 个已核实的 Flutter 测试临时目录移到 `local/archive/test-scratch-20261216/`。路径与重解析点均已校验，归档过程未删除内容。
- `local/manifests/build-structure-20261216.json` 保留归档临时目录前的分类，78 个构建目录中有 22 个有仓库引用、11 个有链接或未完全遍历、45 个需进一步判定。现存构建和发布历史按原位置保留。Claude 的 1 个注册工作树与 3 个缺少 Git 元数据的目录均保留，未判定会话归属的副本不纳入清理。
- [根 README](../../README.md) 用作导航，[生产状态](../../docs/operations/CURRENT_STATE.md) 集中记录版本与验收，[登记索引](../registry/README.md) 区分当前源码、成品、载荷和历史快照。[工作区配置](../../lc-elc.code-workspace) 隐藏本机大型目录与中间产物。[服务端 README](../../server/README.md) 给出概览、器件库、仓位、作业和网关对应的代码。采集器的安装定义与历史生产快照分别标明用途。
- 从 Flutter 源码退役三个查无引用的旧页面类。旧 `/home`、`/products` 和 `/products/:id` 继续由路由前往现行器件库或器件详情。15 项 Widget/离线路由回归全部通过，Flutter 全量测试 614 通过、5 跳过、0 失败，两轮退出码均为 0。

## 权威入口和恢复方式

- `main` @ `64c122c`。当前源码见 [active-sources.json](../registry/active-sources.json)，本次冻结 [客户端清单](../registry/source-client-layout-cleanup-20261216.json)与[服务端清单](../registry/source-server-layout-cleanup-20261216.json)。旧清单及已发布安装包保留原位。
- 若需复原两个旧验收克隆或旧测试临时目录，从归档目录移回各自原路径。核对目标为空且路径未穿过重解析点。SDK 仍可显式传入 `--zip`。
- 公网网关的发布、真实账号验收及回滚记录见[网关交接](2026-12-16-web-overview-gateway.md)。目录整理没有新增生产配置变更。

## 后续保留事项

现行离线工具链、证据引用、独有载荷及会话未明确的工作树继续保留。大规模腾盘取决于这些历史数据的保留期限和可恢复性，项目功能保持暂缓。
