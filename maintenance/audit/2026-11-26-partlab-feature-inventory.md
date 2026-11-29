# PartLab 功能证据清单

整理日期为 2026-11-26，证据时点为 2026-11-25。范围是仓库内历史审计记录直接采集的一方证据，涵盖浏览器实看、公开页面、网页脚本、官方 CNB 扩展和备份结构摘要。相关交接未提供独立的 PartLab 证据。本轮只读取仓库记录，未重新访问外部站点、账号、生产环境或私有备份。各表末列的 `L` 表示原审计文件的行号。 [原审计](2026-11-25-next-version-github-research.md#L21-L79)

## 已登录网页实看

先前审计用 Windows UI Automation 确认来源和可见导航，再用同一已登录会话只读切换页面、打开部分弹窗。下表记录实际看到的内容。标为「入口」的功能只确认入口可见。 [L38–42](2026-11-25-next-version-github-research.md#L38-L42) · [L48](2026-11-25-next-version-github-research.md#L48) · [L59–63](2026-11-25-next-version-github-research.md#L59-L63)

| 功能 | 实看范围与限制 | 原审计 |
| --- | --- | --- |
| 主导航 | 七个已切换入口为工作台、项目 BOM、元器件库、库存流水、数据管理、实用工具、项目广场。该会话未发现可切换的设备库入口。 | [L48](2026-11-25-next-version-github-research.md#L48) |
| 工作台 | 聚合项目、入库、出库、缺料与近期信息。 | [L65](2026-11-25-next-version-github-research.md#L65) |
| 个人项目列表 | 支持搜索，提供新建入口。本次会话显示暂无项目。 | [L40](2026-11-25-next-version-github-research.md#L40) · [L65](2026-11-25-next-version-github-research.md#L65) |
| 新建项目 | 弹窗有项目名称、项目描述、创建和取消。审计打开后取消。 | [L66](2026-11-25-next-version-github-research.md#L66) |
| 项目广场 | 公开项目列表有搜索与排序。 | [L67](2026-11-25-next-version-github-research.md#L67) |
| 公开项目详情 | 一条公开详情中可见参考 BOM、器件清单、作者、评论及复刻入口。复刻、收藏与点赞操作均未执行，审计只明确记录了复刻入口可见。 | [L67](2026-11-25-next-version-github-research.md#L67) |
| 元器件库检索 | 列表有搜索以及封装、位置、库存相关筛选。在当次列表中无可打开的已有器件样本。 | [L68](2026-11-25-next-version-github-research.md#L68) |
| 录入元器件 | 弹窗显示型号、品牌、分类、封装、数量、单位、参数、单价、备注及保存、取消。审计打开后取消。 | [L68](2026-11-25-next-version-github-research.md#L68) |
| 扫码入库与出入库导航 | 库存与流水区域可见扫码入库、订单导入及出入库相关导航。没有生成扫码会话，扫码载体、设备联动和实物提交结果均未知。 | [L40](2026-11-25-next-version-github-research.md#L40) · [L61](2026-11-25-next-version-github-research.md#L61) |
| 订单导入来源与文件选择 | 打开过立创商城、淘宝、截图识别三个选项。可选取或拖入文件，表格与截图入口的说明不同。没有上传文件。 | [L69](2026-11-25-next-version-github-research.md#L69) |
| 库存流水 | 可见全部、入库、出库及数量、时间、原因、订单号。审计没有触发库存操作。 | [L70](2026-11-25-next-version-github-research.md#L70) |
| 器件回收站与项目回收站 | 分别打开了两个回收站，看到恢复等控件。恢复、删除与清空均未执行。 | [L71](2026-11-25-next-version-github-research.md#L71) |
| 数据管理 | 可见导入记录、完整 JSON 备份和器件 CSV。分别打开「下载 JSON」「下载 CSV」确认框并取消。下载输出和恢复流程本次未验证。 | [L72](2026-11-25-next-version-github-research.md#L72) |
| 实用工具 | 可见分压、反馈、电阻凑值、色环、丝印、限流、晶振、续航、走线宽度等入口。历史审计未记录各工具的计算结果。 | [L73](2026-11-25-next-version-github-research.md#L73) |

## 公开页面与匿名网页脚本

| 证据来源 | 原审计记录的内容 | 原审计 |
| --- | --- | --- |
| 公开页面与文档 | 沿主站、工作台、BOM 指南、用户协议实际返回的站内链接，读取了 20 个不同路径。记录明确列出的范围为工作台 HTML、库存与 BOM 指南、帮助索引、公告、项目广场、设备库、用户协议。设备库仅有公开页面证据。审计未逐页记录指南条款、设备字段或设备管理操作。 | [L46–48](2026-11-25-next-version-github-research.md#L46-L48) |
| 网页 JS 标识 | 匿名工作台 HTML 声明的 39 份站内 Next.js JS 已读 39/39，约 3.39 MB，脚本均未声明 source map URL。可定位 React，以及库存数量与预留、BOM 来源与套数、订单、库存流水的标识。这些标识只证明匿名打包文件中可见相应概念。 | [L46](2026-11-25-next-version-github-research.md#L46) |
| 网页源码范围 | 该次网页检查范围为匿名工作台返回的脚本。动态加载的脚本未穷举，网页完整工程及后端源代码未取得。 | [L46](2026-11-25-next-version-github-research.md#L46) · [L57](2026-11-25-next-version-github-research.md#L57) |

## CNB 官方 EDA 扩展源码

先前审计通过匿名克隆核对 `v1.1.1` 的 Apache-2.0 许可证，记录该树有 273 个 TypeScript/TSX 文件，并追查如下库存相关模块。许可证结论适用于 CNB 扩展仓库。仓库含从网站移植的组件，首页有独立的来源说明，配单到货界面也有移植注释。对网页行为的判断仍以实际网页证据为准。 [L23](2026-11-25-next-version-github-research.md#L23) · [L54–57](2026-11-25-next-version-github-research.md#L54-L57)

| 功能 | 扩展源码证据与范围 | 原审计 |
| --- | --- | --- |
| 库存器件查询 | 扩展通过库存接口查询器件，审计列出 `api-v1.ts` 接口类型。 | [L52](2026-11-25-next-version-github-research.md#L52) |
| 库位总览、改名和合并 | `LocationOverview` 汇总库位，并可改名或合并库位名称。网页版存储结构未知。 | [L52](2026-11-25-next-version-github-research.md#L52) |
| 器件详情 | `DetailsPanel` 含参数、库位、手册、关联项目和库存历史。已有器件详情在已登录网页没有样本可打开。 | [L68](2026-11-25-next-version-github-research.md#L68) · [L78](2026-11-25-next-version-github-research.md#L78) |
| 手工出入库与单价 | `InventoryDialog` 接收数量与原因，入库还可填单价。网页具体库存操作弹窗和提交结果未验证。 | [L78](2026-11-25-next-version-github-research.md#L78) |
| 项目 BOM 管理 | `ProjectBomManager` 协调缺料、替代料、领料和配单到货。替代料匹配规则、个人项目权限和网页操作结果未记录。 | [L53](2026-11-25-next-version-github-research.md#L53) · [L65](2026-11-25-next-version-github-research.md#L65) · [L77](2026-11-25-next-version-github-research.md#L77) |
| 齐套和库存分配预览 | `bom-allocation` 按组件 ID 维护共享余额，扣除已预留量，再逐行分配。证据范围是公开预览算法。 | [L53](2026-11-25-next-version-github-research.md#L53) |
| 按套领料 | `ProjectBomCheckoutDialog` 有已领套数、本次追加套数和分配预览。登录后的个人项目列表无样本，网页详情和提交未验证。 | [L77](2026-11-25-next-version-github-research.md#L77) |
| 配单到货 | `ProjectBomReceiveDialog` 按单套用量乘套数预填，允许逐行调整实收或移除未发的行。实际收货记账及多次到货语义未验证。 | [L54](2026-11-25-next-version-github-research.md#L54) · [L77](2026-11-25-next-version-github-research.md#L77) |
| EDA 工程与原理图 BOM 读取 | `eda.ts` 按工程与原理图来源读取 BOM。`use-inventory-check.ts` 的校对流程收集缺失位号、重复位号和多单元身份冲突。 | [L23](2026-11-25-next-version-github-research.md#L23) |
| 原理图 BOM 同步 | 预览与提交使用 `revision`、`snapshotHash` 校验同步数据。真实 EDA 宿主运行结果、服务端应用同步及处理旧预览冲突的行为未验证。 | [L23](2026-11-25-next-version-github-research.md#L23) · [L54](2026-11-25-next-version-github-research.md#L54) |
| 订单上传、预览与选择 | 公开扩展调用先向服务端取预览，再提交逐 SKU 或逐行决策。`OrderImportParts` 可列出已匹配或新增器件。网页上只实看了上传入口。 | [L23](2026-11-25-next-version-github-research.md#L23) · [L55](2026-11-25-next-version-github-research.md#L55) · [L69](2026-11-25-next-version-github-research.md#L69) · [L79](2026-11-25-next-version-github-research.md#L79) |
| 订单处理状态、历史与导出 | 扩展区分后台处理中和完成，历史表显示状态和已处理数量。扩展可发起订单记录、器件 CSV 和 JSON 备份调用。真实订单详情、输出内容和任务失败后的行为未验证。 | [L55](2026-11-25-next-version-github-research.md#L55) · [L79](2026-11-25-next-version-github-research.md#L79) |

## 备份结构事实

以下事实来自原审计对单份用户提供的 JSON 样本所作的结构摘要。它记录的是已处理的数据出口。 [L25–36](2026-11-25-next-version-github-research.md#L25-L36)

| 集合 | 样本记录 | 原审计 |
| --- | --- | --- |
| `components` | 器件行保存数量、文本库位和供应商信息。样本未见独立库位、袋或批次集合。 | [L31](2026-11-25-next-version-github-research.md#L31) |
| `inventoryTransactions` | 含器件引用、订单或批次引用，以及变更前数量、变动量、变更后数量。原审计逐条核对 `beforeQuantity + delta = afterQuantity`，差异 0。样本未见独立采购单及采购行的完整导出集合。 | [L32](2026-11-25-next-version-github-research.md#L32) |
| `projects`、`projectParts` | 项目和 BOM 行按 ID 关联。部分行未选器件，同一项目内多行可指向同一器件。样本包含 `sourceRowKey` 和 `edaSourceId` 字段，两个字段在样本中未填。 | [L33](2026-11-25-next-version-github-research.md#L33) |
| `reservations` | 样本为空。不能从样本验证预留、释放、冲突或恢复。 | [L34](2026-11-25-next-version-github-research.md#L34) |

## 推断与尚未核实的功能

| 项目 | 现有证据能支持的判断 | 原审计 |
| --- | --- | --- |
| 网页与扩展的功能对应 | 到货窗口有从主站移植的源码注释，可据此推断两端曾共享该界面。个人项目详情、网页按套领料、配单到货及库存变动仍缺实际网页确认。 | [L54](2026-11-25-next-version-github-research.md#L54) · [L57](2026-11-25-next-version-github-research.md#L57) · [L75–78](2026-11-25-next-version-github-research.md#L75-L78) |
| 设备管理 | 有公开设备库页面证据；登录后的入口可见性、设备录入和维护操作未知。 | [L46–48](2026-11-25-next-version-github-research.md#L46-L48) |
| 角色、账号和可见性 | 只观察一个已登录会话。其他角色、跨账号访问规则、私有项目领料权限及「按库存账户显示用料单」机制均未证实。 | [L40–42](2026-11-25-next-version-github-research.md#L40-L42) · [L65–67](2026-11-25-next-version-github-research.md#L65-L67) |
| 实物、预留与库存账务 | 文本库位和数量字段描述导出形态。库位层级、独立袋或批次库存实体、预留写入与释放、并发冲突和恢复、幂等、事务边界与数据库结构均未知。 | [L31–34](2026-11-25-next-version-github-research.md#L31-L34) · [L52–53](2026-11-25-next-version-github-research.md#L52-L53) · [L57](2026-11-25-next-version-github-research.md#L57) |
| 采购和订单服务端 | 记录覆盖入口、扩展调用和已处理流水。原始商城列、格式边界、截图识别准确率、退款或取消、逐行决策的持久化、重试和并发实收仍未知。 | [L23](2026-11-25-next-version-github-research.md#L23) · [L32–36](2026-11-25-next-version-github-research.md#L32-L36) · [L69](2026-11-25-next-version-github-research.md#L69) · [L79](2026-11-25-next-version-github-research.md#L79) |
| 导出、恢复和回收站结果 | 网页只打开导出确认和回收站；完整恢复、CSV 实际字段、回收站删除及恢复后的状态未验证。 | [L61](2026-11-25-next-version-github-research.md#L61) · [L71–72](2026-11-25-next-version-github-research.md#L71-L72) |
