# 任务：PC 顶部 Dock 铺满可用宽度

- Status: ready-for-human
- Category: enhancement

- 目标：Windows / Linux 宽窗口的顶部 Dock 跨满内容宽度，四个分区等宽。
- 当前问题：顶部 Dock 最大宽度 420，靠左放置后首行右侧大片留空。
- 验收：桌面宽窗口两侧对齐正文，选中高亮占一格，能切换分区。桌面窄窗口与安卓版式沿用现有布局。
- 范围：Flutter 仓库外壳、分区切换器、相关测试和设计文档。
- 依赖：沿用玻璃 Dock、分区顺序、900 逻辑像素断点及大字号处理。
- 基线：`main` @ `64c122c` 的本地迁移工作区。
- 环境：本地 Windows Flutter，离线 SDK 与 Pub 缓存。
- 测试：Flutter 全量 620 通过、5 跳过、0 失败；载荷检查 93 项通过。桌面和窄屏测试渲染已检查；Windows 候选构建退出码 0，真实登录后验收待做。
- 交接：[PC Dock 宽度变更](../handoffs/2026-12-16-desktop-dock-width.md)。
