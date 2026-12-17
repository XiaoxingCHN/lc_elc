# 嘉立创 EDA 专业版插件

当前本机成品是 `4.6.0`，统一从 `releases/current/` 取用。在扩展管理器导入 `lab-inventory-odoo_v4.6.0.eext`，从「连接设置」填写服务器和库存管理员发放的 EDA 密钥。**该版本未在真实宿主验收**；插件自身会检查更新并打开下载地址，但仍需手动导入。

4.x 使用 Odoo 的 `lab_eda` 模块直接鉴权。插件没有本机安装服务或 Node 运行时要求。旧 3.x 的桥接资料用于历史维护。EDA 负责器件查询、原理图或 PCB 的 BOM 库存对比、手动选替代料和按袋领用。Web 与 Flutter 继续负责日常库存管理。

[插件安装说明](../../src/jlc-eda/README.md) · [成品索引](../../releases/README.md) · [当前状态](../operations/CURRENT_STATE.md)。
