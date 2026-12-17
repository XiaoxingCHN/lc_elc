# 任务：整理日常工作区和维护入口

- Status: ready-for-human
- Category: enhancement

- 目标：按[目录审查](../handoffs/2026-12-16-repository-layout-audit.md)缩减根目录和构建工作区杂项，集中查找现行源码、发布登记和生产状态。
- 验收：原始 SDK 搬移前后文件哈希一致，默认恢复路径可用；归档无引用的验收克隆和测试临时目录，保留历史根、签名材料、部署包、工作树及受链接影响的构建目录；旧 Flutter 路由保持兼容。
- 范围：厂商原包、明确可归档的本机验收输出、维护导航、客户端未引用页面和源码清单。概览网关部署见[独立交接](../handoffs/2026-12-16-web-overview-gateway.md)。
- 基线：`main` @ `64c122c`，保留既有未提交改动。检查 Windows 路径与重解析点、Git 工作树、脚本引用和发布记录后归档。
- 交付：[目录整理交接](../handoffs/2026-12-16-repository-layout-cleanup.md)。
