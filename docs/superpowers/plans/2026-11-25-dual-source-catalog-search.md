# 联合检索实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 用户一次搜索同时得到 Odoo 本地库存与立创资料，本地先显示，按 C 号合并。

**Architecture:** 保持 `/lab/api/catalog/search` 契约不变，新增独立供应商查询端点。共享纯函数负责查询类型、响应身份和按 C 号合并；Web 与 Flutter 独立处理两路请求、代次与错误。

**Tech Stack:** Odoo 19/Python 纯逻辑测试、原生 JavaScript、Flutter/Dart。

**Spec:** `docs/requirements/NEXT_RELEASE_CATALOG_SEARCH_PLAN.md`

## Global Constraints

- 实验室数量以 Odoo quant/move 为权威，供应商库存只能独立展示。
- 同一 C 号合卡，不生成新绑定，不自动选择不同料号。
- 查询不修改库存；生产部署和上游调用需单独授权。
- 旧搜索契约保持兼容，新接口返回来源和状态。

## Review Focus

- 旧响应不能覆盖新查询；查询中切换账号或公司必须丢弃旧响应。
- 同 C 多 SN 不能重复计量，供应商结果不能覆盖本地库存。
- 仅库存时允许返回同号立创资料，但不能出现独立供应商卡。
- SMT 返回不同 C 号、未知分类或损坏字段时不可冒充精确命中。
- 上游超时与限流不得阻断本地检索，失败必须有可区分状态。

## Tasks

### 1. 纯逻辑契约与测试
- [ ] 创建查询分类、SMT 响应转换、候选转换与按 C 合并的失败测试。
- [ ] 实现共享纯逻辑并运行测试，包括同 C、无 C、错误身份和仅库存。

### 2. Odoo 供应商端点与目录可见性
- [ ] 编写离线控制器测试，验证 C 号调 SMT、型号调候选、超时和上游错误。
- [ ] 新增 `/lab/api/catalog/supplier_search`，不传库存或账号信息，接入现有限时和去重。
- [ ] 共享电子元器件分类可见性，Web/API 使用相同 PG ID。

### 3. Web 双源器件库
- [ ] 先写双源客户端和状态契约测试。
- [ ] 并行请求，本地先绘制，供应商后合并，处理代次、错误、仅库存和分页。
- [ ] 用真实浏览器验证可见卡片、来源和布局。

### 4. Flutter 三端共用实现
- [ ] 由独立实现代理按同一接口契约写客户端测试、模型与控制器。
- [ ] 运行受影响 Flutter 测试与静态分析，返回实际结果。

### 5. 联合检查与发布准备
- [ ] 运行组件测试、仓库检查并记录所有未验证项。
- [ ] 核对版本、源清单与部署前置条件，不在未授权时部署。
