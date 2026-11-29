# 下版项目用料与到货跟踪 · 开源参考调研

核查日期为 2026-11-25。覆盖 9 个不同的 GitHub 仓库，另核对 CNB 上的 PartLab 扩展。资料来自代码、项目 README、维护者文档和 GitHub 仓库元数据。许可证注明核查范围。引用这些实现作为流程和契约参考。本轮没有安装上游项目、验证其运行行为或移植源码。

## 九份 GitHub 实现

| 仓库与许可 | 确认的实现 | 对本版的启发与边界 |
| --- | --- | --- |
| **InvenTree** · MIT | Build Order 从 BOM 获取需求并把指定库存项分配给工单。分配后库存仍在，实际领用或完工时才消耗；可调整或取消分配。 [仓库](https://github.com/InvenTree/InvenTree) · [分配说明](https://docs.inventree.org/en/stable/manufacturing/allocate/) | 区分现货齐套、库存预留和实际消耗。后续项目预留要绑定真实库存记录，不能仅在项目页减一个显示数字。 |
| **Part-DB** · AGPL-3.0 | 项目 BOM 可计算现有库存能做多少套，也支持成批领用。器件资料与库存批次、库位分离。BOM 通用 CSV 可导入。 [仓库说明](https://github.com/Part-DB/Part-DB-server#features) · [核心模型](https://docs.part-db.de/concepts.html) · [BOM 导入](https://docs.part-db.de/usage/bom_import.html) | 下版先做项目齐套和缺料。保留我们已使用的多袋、多库位和实物追溯粒度。 |
| **Odoo Community 19.0** · `19.0` 根许可证 LGPL-3.0 | `purchase_stock` 的采购行可从库存移动计算实收量。代码对完成状态的移动计量，并区分单位与退回。 [采购行源码](https://github.com/odoo/odoo/blob/19.0/addons/purchase_stock/models/purchase_order_line.py#L51) · [许可证](https://github.com/odoo/odoo/blob/19.0/LICENSE) | 现有采购资料应链接最终真实库存结果。先确认当前部署依赖和权限，再决定使用原生采购模型或项目自己的轻量记录。无论选哪一种，不能再建一份库存总量。 |
| **ERPNext** · GPL-3.0 | Purchase Receipt 的提交更新关联单据状态，并更新库存台账；取消走相应回算。采购、实收和入库是可追溯的业务单据。 [仓库](https://github.com/frappe/erpnext) · [收货提交和取消源码](https://github.com/frappe/erpnext/blob/develop/erpnext/stock/doctype/purchase_receipt/purchase_receipt.py#L374) | 参考订单与实际收货解耦、分批处理与关联记录。我们继续用原待入库袋、Odoo 移动和原单纠错。 |
| **OCA/purchase-workflow** · `purchase_delivery_split_date` 模块 AGPL-3 | 该 `19.0` 模块依赖 `purchase_stock`。确认含不同预计日期的采购单时，按采购行的预计日期生成多笔入库批次。 [仓库](https://github.com/OCA/purchase-workflow/tree/19.0) · [模块 manifest](https://github.com/OCA/purchase-workflow/blob/19.0/purchase_delivery_split_date/__manifest__.py) | 一笔订单可以到多次。首版采购行需允许拆分实收记录，预计到货只是计划字段。暂不引入该模块或它的依赖。 |
| **嘉立创官方器件盒** · Apache-2.0 | README 说明 `.xls`/`.xlsx` 立创订单导入、提取器件和数量，并在重复器件时累加。`package.json` 列出 `xlsx` 解析依赖。 [仓库说明](https://github.com/easyeda/eext-component-box) · [解析依赖](https://github.com/easyeda/eext-component-box/blob/master/package.json) | 可核对商城表格有哪些字段和格式。团队账务需要预览、订单行去重与实物上架确认，不能沿用重复器件直接累加库存的交互。 |
| **EasyEDA Pro Part-DB Integration** · 仓库 README 声明 MIT | README 明确支持读原理图、用 C 码找库存器件、同步 BOM 到 Part-DB 项目及 CSV 导出，并列出取器件和放置对应的 EDA API。 [仓库与流程](https://github.com/Sebbeben/easyeda-partdb-extension#bom-to-part-db-project-sync) · [许可证说明](https://github.com/Sebbeben/easyeda-partdb-extension#license) | 用作独立 API 对照。我们的项目同步仍需真实多板工程验收、旧版本冲突校验和预览确认。 |
| **PartPilot** · AGPL-3.0 | 维护者 README 明确列出库存管理、关联项目、LCSC 器件资料和扫码建档；GitHub 元数据的最近一次推送为 2024-09-26。 [仓库说明](https://github.com/PartPilotLab/PartPilot#features) | 可借鉴轻量的器件检索与资料补全。未据此确认它有齐套预留、同袋并发或原单退料，暂不作为新依赖。 |
| **InteractiveHtmlBom** · MIT | 以板图与可交互 BOM 对照辅助装配，支持定位和高亮。官方示例展示可浏览的板图。 [仓库说明](https://github.com/openscopeproject/InteractiveHtmlBom) · [官方演示](https://openscopeproject.org/InteractiveHtmlBomDemo/) | 验证项目用料导航可以延伸到装配进度。板图定位和焊接进度放在后续项目，首版优先解决现货、缺料和到货。 |

许可证按各仓库 GitHub 元数据、README 或相应分支 LICENSE 核对。Odoo 以 `19.0` 分支为准。EasyEDA Pro Part-DB 扩展的 GitHub 元数据未识别许可证，许可口径来自作者 README。许可引用并不代表本版使用任何上游代码。

## PartLab 的互补证据

PartLab 官方 EDA 扩展源码托管于 CNB，匿名克隆已核准 `v1.1.1` 与 Apache-2.0。公开代码按工程与原理图来源读 BOM，收集缺失和重复位号、多单元身份冲突。预览提交通过 `revision`、`snapshotHash` 校验同步数据。订单上传先预览，再提交逐 SKU 决策；公开扩展中可看到调用与界面，实际订单解析及并发库存逻辑在未核实的网页后端。 [扩展源码](https://cnb.cool/staryooo.com/eext-partlab) · [设计读取](https://cnb.cool/staryooo.com/eext-partlab/-/blob/v1.1.1/src/bridge/eda.ts) · [BOM 校对](https://cnb.cool/staryooo.com/eext-partlab/-/blob/v1.1.1/src/ui/inventory-check/use-inventory-check.ts) · [库存分配](https://cnb.cool/staryooo.com/eext-partlab/-/blob/v1.1.1/src/ui/bom-allocation.ts) · [订单调用](https://cnb.cool/staryooo.com/eext-partlab/-/blob/v1.1.1/src/bridge/index.ts)

## 本机 PartLab 备份的结构证据

已在本机只读检查一份用户提供的 JSON 备份。没有访问 PartLab 账号、向外部发送数据或将备份加入仓库。本节只记录结构和可复核的结论。

| 导出内容 | 本样本能确认的事 | 对方案的影响 |
| --- | --- | --- |
| `components` | 器件行存数量、文本库位以及供应商信息。此样本未见独立库位、袋或批次集合。 | 可以参考器件搜索与采购信息展示。LC_ELC 保留真实库位树与按袋库存，不能用导出的器件总量代替可领用量。 |
| `inventoryTransactions` | 有器件引用、订单或批次引用及变更前数量、变动量、变更后数量。样本逐条计算 `beforeQuantity + delta = afterQuantity`，差异为 0。 | 流水适合保留来源关系。不能据此断言 PartLab 的后台并发或幂等实现。本样本没有独立采购单和采购行的完整导出集合。 |
| `projects`、`projectParts` | 项目与 BOM 行通过 ID 关联，部分行未选定器件；同一项目内有多行指向同一器件。导出包含 `sourceRowKey` 和 `edaSourceId` 字段，此样本未填。 | 保存项目、BOM 行和已确认档案之间的关系，齐套时合计同档案的用量。设计来源和旧预览冲突仍需独立样本和宿主验证。 |
| `reservations` | 本样本为空。 | 无法用它验证预留、释放、冲突或恢复。项目级预留继续留后续。 |

该备份是已处理的数据出口。立创或其他商城的原始订单列、真实退款或取消语义以及服务端写入事务，仍需原始样本和实际验证。

## 已登录 PartLab 工作台只读核对

按用户授权，通过本机已经登录的浏览器查看工作台。使用 Windows UI Automation 确认站点来源及可见导航，并切换元器件库、项目 BOM、库存流水、数据管理和工作台。项目区域可见项目搜索及新建入口，库存与流水区域可见扫码入库、订单导入及出入库相关导航。未上传文件、提交出入库、修改资料或导出数据，未验证其他账号权限。未保存截图或页面业务明细。

可借鉴的是让项目、器件和流水各有明确入口，设计提交后由库存端处理。该核对未证实 PartLab 存在本项目要求的「按库存账户显示用料单」机制。对应账户下单和仓管处理是 LC_ELC 的独立需求。 [工作台](https://partlab.staryooo.com/workspace)

## PartLab 网页与扩展源码分项核查

从主站、工作台、BOM 指南和用户协议实际返回的站内链接出发，读取了 20 个不同的公开页面路径，覆盖工作台 HTML、库存与 BOM 指南、帮助索引、公告、项目广场、设备库和用户协议。匿名访问工作台的 HTML 直接声明 39 个站内 Next.js JavaScript 文件，实际读取 39/39，约 3.39 MB，仅在内存里检查。打包文件中能定位 React、库存数量和预留、BOM 来源与套数、订单及库存流水等标识。这 39 个脚本没有声明 source map URL。本次核查覆盖浏览器匿名收到的工作台脚本，未穷举动态加载的脚本或每条登录后业务记录。 [官网](https://partlab.cc) · [工作台](https://partlab.staryooo.com/workspace) · [库存指南](https://partlab.staryooo.com/%E5%85%83%E5%99%A8%E4%BB%B6%E5%BA%93%E5%AD%98%E7%AE%A1%E7%90%86) · [公开指南索引](https://partlab.staryooo.com/guides)

连接已经登录的浏览器，只读切换了项目 BOM、元器件库、工作台、库存流水、数据管理、实用工具和项目广场七个主入口。该会话未发现可切换的设备库入口，设备库公开页面已另行核对。没有遍历个人项目、库存明细和全部弹窗，也没有抓取登录 Cookie、下载账号导出或执行库存写操作。

| 页面或能力 | 能读到的具体实现 | 证据 |
| --- | --- | --- |
| 元器件库与库位 | 扩展用库存接口查询器件，`LocationOverview` 可汇总、改名或合并库位名称。备份样本里的库位是器件文本字段。网页版实际存储结构未核实。 | [库位界面源码](https://cnb.cool/staryooo.com/eext-partlab/-/blob/v1.1.1/src/ui/LocationOverview.tsx) · [接口类型](https://cnb.cool/staryooo.com/eext-partlab/-/blob/v1.1.1/src/api-v1.ts) |
| 项目 BOM 与齐套 | `ProjectBomManager` 协调缺料、替代料、领料及配单到货。`bom-allocation` 以组件 ID 维护余额，扣除已预留量并逐行分配；这段是公开的预览算法。 | [项目 BOM 源码](https://cnb.cool/staryooo.com/eext-partlab/-/blob/v1.1.1/src/ui/ProjectBomManager.tsx) · [分配算法](https://cnb.cool/staryooo.com/eext-partlab/-/blob/v1.1.1/src/ui/bom-allocation.ts) |
| 配单到货与原理图同步 | 配单到货先用单套用量乘套数，再让人员调整实收；扩展注释说明该界面移植自主站。原理图同步提交带 `revision`、`snapshotHash`。 | [到货源码](https://cnb.cool/staryooo.com/eext-partlab/-/blob/v1.1.1/src/ui/ProjectBomReceiveDialog.tsx) · [同步源码](https://cnb.cool/staryooo.com/eext-partlab/-/blob/v1.1.1/src/ui/inventory-check/use-inventory-check.ts) |
| 订单、流水、数据管理 | 导入前服务端返回预览，再提交逐行决策，后台处理中与完成状态分开。扩展还提供订单记录、器件 CSV 和 JSON 备份的调用。 | [订单状态源码](https://cnb.cool/staryooo.com/eext-partlab/-/blob/v1.1.1/src/ui/data/use-order-import.ts) · [数据管理界面](https://cnb.cool/staryooo.com/eext-partlab/-/blob/v1.1.1/src/ui/DataManagerView.tsx) |

CNB 的 `v1.1.1` 复核到 273 个 TypeScript/TSX 源文件，以上是围绕库存功能追读的关键文件。仓库包含从网站移植进扩展的部分组件，首页来源有独立说明。公开部署的网页脚本并不提供完整网页工程或后端源码。许可证可明确核实的范围仍为 CNB 扩展仓库；网站数据库结构、接口真实事务和服务端实现未获得源码证据。 [扩展仓库](https://cnb.cool/staryooo.com/eext-partlab) · [移植说明](https://cnb.cool/staryooo.com/eext-partlab/-/blob/v1.1.1/src/ui/landing/README.md)

## 登录后的详情页与弹窗逐项核对

使用同一已登录浏览器，只读打开页面和确认弹窗。以下「实看」表示看到当前网页控件，「源码核对」表示只核对了对应扩展代码。未新建任何记录、上传文件、生成扫码会话、点击发料或确认导出。没有保存页面明细或截图。

| 页面或弹窗 | 本次实看结果 | 交互分析 |
| --- | --- | --- |
| 工作台与个人项目列表 | 工作台聚合项目、入库、出库、缺料与近期信息；项目列表可搜索和新建。本次登录状态下显示暂无项目。 | 工作台承担进度入口，个人项目详情只能在有项目的账号验证。 |
| 新建项目 | 弹窗显示项目名称与项目描述，提供创建和取消。实看后取消。 | 保持项目创建表单简短，再在详情管理 BOM。 |
| 项目广场与公开项目详情 | 列表可搜索和排序；打开一条公开项目，看到参考 BOM、器件清单、作者、评论和复刻入口。没有复刻、收藏、点赞。 | 公开展示和个人库存工作分开。参考 BOM 是项目资料的一部分，公开视图无法代证私有项目的领料权限。 |
| 元器件库及录入元器件 | 列表有搜索、封装、位置及库存相关筛选。录入弹窗包括型号、品牌、分类、封装、数量、单位、参数、单价和备注，可保存或取消。本次取消。未找到可从当前列表打开的已有器件样本。 | 将器件主数据、存放位置和初始数量放在录入流程，详情处再展示流水。 |
| 导入订单 | 分别打开立创商城、淘宝及截图识别三个选项。可选择或拖入文件。表格入口与截图入口说明不同，未上传文件。 | 先选来源，再上传到预览确认。真实文件解析、格式边界和后台导入仍未实看。 |
| 库存流水 | 看到全部、入库、出库及数量、时间、原因、订单号。未触发任何库存操作。 | 用户可从数量变动查到来源订单。公开界面的字段只能说明展示能力。 |
| 器件与项目回收站 | 分别打开，看到恢复等控制。未点击恢复、删除或清空。 | 归档记录可在独立入口处理，不宜与正常库存列表混杂。 |
| 数据管理与导出确认 | 看见导入记录、完整 JSON 备份和器件 CSV。分别打开「下载 JSON」「下载 CSV」的确认弹窗，并点取消。 | 把备份和清单导出分开说明，展示作用范围后再确认下载。本轮未核对恢复。 |
| 实用工具 | 可见分压、反馈、电阻凑值、色环、丝印、限流、晶振、续航和走线宽度等入口。 | 属于辅助选型，和库存单据分工明确。 |

### 无法直接打开的详情与确认

- **个人项目详情、按套领料和配单到货。** 当前个人项目列表没有样本，未创建测试项目。扩展源码中的按套领料弹窗有已领套数、本次追加套数及分配预览。配单到货以每套需求乘套数预填，允许逐行改实收或去掉未发的行。 [领料弹窗](https://cnb.cool/staryooo.com/eext-partlab/-/blob/v1.1.1/src/ui/ProjectBomCheckoutDialog.tsx) · [到货弹窗](https://cnb.cool/staryooo.com/eext-partlab/-/blob/v1.1.1/src/ui/ProjectBomReceiveDialog.tsx)
- **已有器件详情及具体库存变动弹窗。** 扩展源码的详情包含参数、库位、手册、关联项目和库存历史。出入库弹窗接受数量与原因，入库支持单价。当前网页没有可从列表打开的样本，本次未保存器件或选择实物出入库。 [详情源码](https://cnb.cool/staryooo.com/eext-partlab/-/blob/v1.1.1/src/ui/DetailsPanel.tsx) · [变动弹窗](https://cnb.cool/staryooo.com/eext-partlab/-/blob/v1.1.1/src/ui/InventoryDialog.tsx)
- **订单文件预览、处理结果。** 未上传文件。扩展中的预览可列出已匹配或新增器件，历史表显示状态及已处理数量。未从网页验证任一笔真实订单详情。 [导入界面源码](https://cnb.cool/staryooo.com/eext-partlab/-/blob/v1.1.1/src/ui/data/OrderImportParts.tsx)

## 取舍

- **首批插件下单与库存账号回显**吸收 Part-DB 的可配套数与 PartLab 的预览差异。用户直接在插件提交，库存端按账号显示项目、缺料及处理状态。
- **本版采购**用嘉立创器件盒核对导出格式，参考 Odoo 与 ERPNext 关联已完成入库，用 OCA 的拆批思路验证多次收货。采购待到、已实收待上架和实物已入库分别记账。
- **EDA 同步**吸收来源绑定、预览版本和共享余额。先验证真实多板、同 SN 与同袋分配及失败后恢复，再独立交付。
- **延后项目专用预留和焊接辅助**。预留后续以真实 Odoo 库存记录为粒度，并测试取消、跨项目竞争与普通领料看到的可用数量。焊接辅助可参考 InteractiveHtmlBom，独立于本版缺料和到货验收。

结合本地库存源码复审后的方案和 19 项验收见[下版规划](../../docs/requirements/NEXT_RELEASE_PROJECT_MATERIALS_PLAN.md)。团队订单样本、代表性库存与并发实收，以及真实 EDA 宿主的验收仍需实际数据与环境。
