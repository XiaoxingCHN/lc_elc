# 嘉立创 EDA 专业版插件

正式分发版本是 `4.6.0`，统一从 `releases/current/` 取用；`5.0.0` 为 V5 本地候选（`src/jlc-eda/build/lab-inventory-odoo_v5.0.0.eext`，173,061 B / `fceefa80…3c41`），尚未分发。在扩展管理器导入对应 `.eext`，从「连接设置」填写服务器和库存管理员发放的 EDA 密钥。**两个版本均未在真实宿主验收**；插件自身会检查更新并打开下载地址，但仍需手动导入。

4.x 使用 Odoo 的 `lab_eda` 模块直接鉴权。插件没有本机安装服务或 Node 运行时要求。旧 3.x 的桥接资料用于历史维护。正式分发的 4.6.0 负责器件查询、原理图或 PCB 的 BOM 库存对比、手动选替代料和按袋领用；V5 5.0.0 候选已移除库存写入口，只保留只读查询、BOM/iBOM 同步与用料申请。日常库存写入由 Web 与 Flutter 负责。

[插件安装说明](../../src/jlc-eda/README.md) · [成品索引](../../releases/README.md) · [当前状态](../operations/CURRENT_STATE.md)。
