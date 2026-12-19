# 变更日志

## 5.0.0

V5 设计期助手改版：三页签、默认「项目与备料」、移除全部库存写路径（未在真实嘉立创 EDA 宿主验收）。

- **三页签导航**：顶级页签固定为 `项目与备料`、`器件与库存`、`连接与诊断`，默认进入「项目与备料」；旧 `materials`/`bom` 映射到项目与备料对应视图，旧 `settings`/`diagnostics` 映射到连接与诊断对应视图，旧菜单与窗口保活继续可用。
- **项目与备料默认页**：首屏依次为项目与子板绑定、BOM 四桶（充足/替代满足/缺料/需另购）与替代提示、将提交的 BOM 行、用料单申请、只读拣货进度、PCB iBOM 同步、工程资料归档；原「原理图库存」能力并入页内「原理图/BOM 体检」子页签。
- **连接与诊断合并**：服务器/密钥/会话/权限与插件更新放在「连接与更新」，脱敏日志与环境信息放在「诊断日志」。
- **移除库存写接口**：`src/main/api.js` 删除 `issue`、`receipt`、`returnStock`、`outbound`、`issues`、`history`、`picksDispatch`、`picksCancel`；`src/main/index.js` 删除对应 dispatch 分支；`src/shared/outbound.js` 改为只读守卫，对旧版 `inventory.*` 与 `picks.dispatch/cancel/reserve/confirm` 返回中文只读说明；`tab-bom.js` 移除一键出库按钮、确认弹窗与未决出库锁；`tab-materials.js` 的拣货面板改为只读进度与明细。
- **测试与文档**：单元/包测试同步 V5 断言，新增「不存在库存写 API / 端点」检查；`extension.json`、`package.json`、`package-lock.json` 版本升至 `5.0.0`，菜单与安装说明更新为三页签设计期职责。

## 4.9.1

修复 PCB iBOM 模板值显示。

- **原语兜底模板展开**：`src/main/eda_ibom.js` 复用 `resolveTemplateName()`，展开 `getState_Name()` / `getState_ManufacturerId()` 中的 `={Value}`、`={Manufacturer Part}` 与厂商模板，并从 `OtherProperty` 做大小写不敏感回退；不再把模板字面量写入 `ibom_json` 或 BOM 行。

## 4.9.0

器件详情只读战队笔记、BOM 四桶齐套分类与独立「替代料」列（Wave 4）。

- **只读战队笔记**：`src/main/api.js` 新增 `getCatalogNotes`（`POST /lab/api/eda/catalog/notes/list`），`src/main/index.js` 注册 `catalog.notes.list`；`src/iframe/tab-inventory.js` 在器件详情非阻塞加载「战队笔记（避坑 / 平替 / 资料）」，纯文本渲染，突出 `pitfall` 避坑提示，支持点击 `substitute_code` 跳转检索平替器件，并对旧版服务器 404 静默兼容。
- **BOM 独立「替代料」列与四桶状态**：`src/shared/bom.js` 新增 `classifyBomBuckets()`（跨行共享替代料可用库存池防重复归因），按 `充足`、`替代满足`、`缺料`、`需另购` 四桶分类；`src/iframe/tab-bom.js` 顶部汇总区展示四桶标签，对比表新增独立「替代料」列展示候选、归因来源与库存并支持行级「标记需另购」切换。

## 4.8.0

PCB 板图（iBOM）纯静态解析、原语 API 兜底提取与子板同步（Wave 2B）。

- **纯多边形与轮廓工具**（`src/shared/polygon.js`）：实现 `TPCB_PolygonSourceArray`（线段、圆弧、贝塞尔、矩形、圆）离散化（绕开 `IPCB_Polygon.discretize` 未实现）、无序/反向边段拼接封闭环（支持板内挖空）、面积与点包含判定。
- **纯静态 iBOM HTML 解析器**（`src/shared/ibom_parser.js`）：零外部依赖、大括号深度扫描 `window.files.bom_merge` / `window.files.web`，绝不 `eval` / `new Function` / `new URL()`；生成 `ibom_json v1`（含 4 位小数 mm 归一化与可选 `bom_rows`），按后端 SVG 白名单清洗顶/底面 SVG，超出 2 MB 上限优先省略 `surfaces` 二次校验并明确报错。
- **PCB 板图读取与原语兜底**（`src/main/eda_ibom.js`）：汇总 `dmt_Board.getAllBoardsInfo` / `dmt_Pcb.getAllPcbsInfo` / `getCurrentPcbInfo`，切换 PCB 时 `openDocument` 轮询并 settle 500ms；优先 `pcb_ManufactureData.getInteractiveBomFile('board')`，回退原语 API 并处理焊盘 mm/mil 混用启发式、10-mil 钻孔与多边形焊盘坐标偏移，实时推送 `done/total` 进度。
- **接口与项目用料页交互**：`api.js` 接入 `/lab/api/eda/projects/board/ibom_save` 与 `ibom_get`；`index.js` 新增 `pcb.ibom.list`、`pcb.ibom.sync`、`projects.board.ibom_get`；`tab-materials.js` 新增「从 PCB 同步板图（iBOM）」卡片，强制绑定已有项目与已有子板（绝不自动建板），提供多 PCB 自绘下拉选择器、进度条及同步状态摘要。

## 4.7.0

一键放件、窗口保活、全上下文菜单与多页原理图严谨扫描。

- **库存一键放到原理图**：`src/main/eda.js` 新增 `resolveDevice`（`getByLcscIds` 优先、MPN `searchByProperties` 回退、`lib_Device.get` 缓存至 `resolvedItems`）与 `placeDevice`（校验原理图上下文 `NO_SCHEMATIC`、折叠窗口、焦点归还与 `placeComponentWithMouse`）；器件库列表与详情页接入「放到原理图」与多候选选择器。
- **窗口保活与交互**：`panel.js`、`index.js`、`bridge-client.js` 实现 `sys_MessageBus` `ping/pong`（400ms 超时）唤醒既有面板并按主题消息切换页签而不破坏会话状态；支持 `[data-test="fold-up"]` 折窗与 `hideIFrame` 兜底、`#frame_<tabId> canvas` 聚焦及折叠态捕获阶段 `Escape` 透传。
- **全 10 上下文菜单与主题跟随**：`extension.json` 补齐 `home`、`blank`、`sch`、`symbol`、`pcb`、`footprint`、`pcbView`、`panel`、`panelLibrary`、`panelView` 十个菜单入口；初始化与唤醒时读取 `eda.sys_Window.getCurrentTheme()` 同步浅/深色主题。
- **多页原理图扫描与脏设计体检**：多页原理图按 `info.page` 逐页 `openDocument` + 确认当前页 + settle 后读取 `sch_PrimitiveComponent.getAll(undefined, false)`，并在 `finally` 中仅当未切走时还原原页面；升级 `={Attr}` 模板属性展开；一次性收集 `blockSymbol`、`unannotated`、`duplicate`、`unitMismatch` 四类脏设计并在「原理图库存」展示带位号清单。
- **源码模块化与样式规范**：将 `src/iframe/app.js` 拆分为 `state.js`、`ui.js`、`host-ui.js`、`tab-*.js`、`index.js`；`app.css` 补齐 `--space-1`–`--space-6` 与统一圆角 token，合并重复覆盖规则，移除 `.notice.danger`、`.banner*`、`.sep`、`.right`、`.nowrap` 等死 CSS。

## 4.6.0

三端主题统一（`docs/design/tokens.json`）。

- 主色两个主题都改成荧光绿 `#c9ff3f` + 深色字 `#0a0d06`（16.64:1）。此前浅色主题是
  墨绿 `#3d7a00` + 白字，与网页端、Flutter 不一致。
- 强调色拆成填充与文字两个 token：浅色主题下荧光绿当文字只有 1.05:1，不可用，
  所以文字用同色相深绿 `#517000`（5.14:1）。
- 补齐 `--text-soft`、`--line-strong`。
- 包测试从钉死旧色值改为断言「两个主题都用荧光绿 + 深色字，且不存在白字压荧光绿」。

## 4.5.6

上一版漏掉的 7 处原生下拉。

- 4.5.4 只匹配了 `el('select'` 单行写法；`el(
 'select', ...)` 这种换行写法漏了 7 处
  （工程资料子板、拣货项目/子板/领用人、用料项目/领用人、出库项目/领用人）。
- 新增 `selectBox(attrs, optionEls)`：沿用 `el('option', { value }, 文案)` 的选项写法，
  内部转成自绘下拉；`onChange` 写在 attrs 里。
- 包测试从「HTML 里没有 <select 标签」改成「iframe 里不存在 'select' 构造」。

## 4.5.5

下拉列表「全透明」修复。

- 4.5.4 的 `.dd-list` 写了 `background: var(--dd-bg)`，但 `--dd-bg` 从未定义，
  背景声明无效 → 整块透明，下面的文字直接透出来。
- 现在浅色/深色各定义 `--dd-bg`（≈90% 不透明），并加 `backdrop-filter: blur(20px) saturate(150%)`
  与高光内边，得到玻璃质感而不是全透。

## 4.5.4

原生下拉弹层看不清的问题。

- 新增 `dropdown()`：按钮 + 固定定位列表，颜色、宽度、层级全部自控；选一项、点外面、
  Esc、滚动或缩放时关闭，打开时聚焦当前项。
- 三处原生 `<select>` 全部替换：器件库分类、对比来源、PCB 板卡。
- `color-scheme: dark` 保留，但不再依赖它来解决弹层配色。
- 包测试新增：iframe 里不得再出现原生 select。

## 4.5.3

修正统计口径：C 编号不是匹配库存的唯一条件。

- `需求总数` = 有编号行的需求 + 无编号器件的数量。无编号器件本来就走「值 + 封装」比较，
  需求属于这张板；旧口径只数有编号的行，整块板无编号时显示 0。
- 统计下方补一句说明：无编号器件的需求计入总数，但不计入可用量与缺口。
- 面板合并后逻辑不变，只改显示与提示。

## 4.5.2

界面合并与深色下拉修复。

- 「PCB 板卡」与「原理图库存与库位」合并为一张「库存对比」：单一下拉「对比来源」
  （选中器件 / 当前图页 / 已加载图页 / 当前工程 BOM / PCB BOM），选 PCB BOM 才显示板卡下拉。
  换来源会清空上一次结果，板卡选择保留。
- `<select>` 的弹出层由浏览器绘制，`color-scheme: light dark` 下会按系统主题选，
  EDA 内嵌 Chromium 里出现过深色面板弹白底列表；深色分支固定 `color-scheme: dark`。
- 包测试新增「只有一个 BOM 面板且有来源下拉」，防止两张卡又长回来。

## 4.5.1

修「读取该 PCB BOM 之后整块统计全是 0」。

- `readPcbBom`：带 `Add into BOM` 过滤的导出没有数据行时，自动不带过滤重导一次
  （`readProjectBomText` 一直这么做，PCB 路径漏了）。重试成功会带一条 warning 说明。
- 面板统计新增「无 C 编号」：`BOM 行数` 只数有立创编号的行，没有编号的器件按值+封装
  并进主表，之前没有任何计数，导致整块板无编号时看起来「什么都没读到」。
- 两者都没有时显示明确提示，建议检查导出内容与「加入 BOM」勾选。
- 测试：`eda-assets.test.js` 新增 2 项（过滤兜底、只重试一次）。

## 4.5.0

新增自更新检查。

- 菜单「检查更新」：GET `/lab/api/eda/plugin/latest`，比较版本号；有新版本就打开
  服务器登记的下载页，并提示「下载后用扩展管理器重新导入」。
- 打开面板时静默检查一次，同一版本每个进程只提示一次；任何失败都只写 debug 日志。
- 端点公开（不带 Authorization），密钥失效时仍可检查。
- 服务端返回的数据按不可信处理：版本号必须是数字段，地址必须是 http(s)、
  不含内嵌凭据，sha256 必须是 64 位十六进制，说明文案截断到 300 字。
- 测试：`update.test.js`（10 项）与 `update-check.test.js`（4 项），覆盖恶意地址、
  非字符串版本、空响应与网络失败。

## 4.4.2

4.4.1 修掉了「宿主没有全局 URL」这一条，但自包含解析器本身还有四处与
WHATWG 语义不一致，逐条补齐：

- **点段不折叠**：`http://host:8069/odoo/../web` 现在归一成 `/web`，
  与旧 `new URL()` 一致；否则 base + 接口路径会落到不同路由。
- **`%40` 绕过凭据检查**：authority 里出现百分号编码的 `@`/`:`（如
  `http://user%3Apass%40host`）现在按凭据拒绝。
- **非法 IPv4 被接受**：`192.168.31.1055`、`1.2.3.4.5`、`999.999.999.999`
  现在拒绝，合法点分四段仍接受。
- **控制字符被放过**：字符串里含 C0 控制字符（含内部换行/制表符）现在拒绝，
  它们会被原样拼进请求 URL。

测试：新增 4 组用例（IPv4、百分号凭据、点段折叠、控制字符），
34 个合法输入与 Node `new URL()` 差分比对 0 处不一致，19 个非法输入全部拒绝。
260 单元 + 19 包测试通过，`verify-package` PASS。

4.4.1 的包与登记保持原样不覆盖（仓库规则：旧 manifest 与产物关联不可改写），
本版本单独登记。

## 4.4.1

- **修复「保存并连接」永远报服务器地址无效**：EDA 专业版把扩展入口放在
  `with (sandbox) { ... }` 里执行，宿主沙箱对象把全局 `URL` / `URLSearchParams`
  显式置为 `undefined`（pro-api `0.3.93` 的 `fc()` 字面量）。旧实现用
  `new URL(text)`，必然抛 `TypeError`，被 catch 误报成
  `CONFIG / 服务器地址必须是完整的 http(s) URL / {"serverUrl":"invalid"}`。
  改为自包含解析：协议白名单、禁止凭据/查询/锚点、主机小写、默认端口归一、
  保留路径前缀、支持 IPv6 字面量；校验分支与 `fields` 代码不变。
- **测试**：新增「宿主把 `URL` 置为 undefined 时仍能解析」的单元用例
  （修复前复现生产原文报错）；`entry-host.test.js` 的假宿主同步 `URL: undefined`
  并直接走 `config.save`。256 单元 + 19 包测试通过，`verify-package` PASS。
- 成品在 `releases/4.4.1/`；哈希、大小与源清单见同目录的 `SHA256.txt` 与
  `release-manifest.json`。**本文件随包发布，所以不写自己的哈希**——写进去会让
  每次重建都改变包内容。仍未在真实宿主验收。

## 4.4.0

- **新增「同步工程资料」面板（项目用料页）**：把当前工程备份到服务器项目，只做资料归档，不动库存、不生成领用单。
  - **整工程备份**：`sys_FileManager.getProjectFile`（回退 `dmt_Project.getProjectFile`）导出 `.epro2`/`.epro`，超过 32 MB 不内联上传并明确提示改用 EDA 手动导出。
  - **PCB BOM / 位号坐标 / PCB PDF**：复用 `pcb.bom`、`pcb.pnp`、`pcb.pdf`，在面板侧重建标准 CSV 后上传；任一来源失败只影响该项，其余继续。
  - **子板匹配**：按 EDA 板卡 uuid 或名称匹配项目子板；未匹配时不自动建板，需勾选后才调用 `projects/board_create`。
  - 逐项结果（已上传 / 已存在 / 跳过 / 失败）与失败原因原样展示；重复内容按服务端 sha256 去重。
- **桥接改为 JSON + base64**：EDA 侧文件以 base64 过桥，主模块还原成 Blob 再走 multipart，避免在 iframe 里直接持网络凭据。
- **新增 dispatch 分支**：`pcb.archive`、`projects.board_create`、`assets.upload`、`projects.assets.list`、`projects.assets.detail`。
- 单元测试 254 项通过（新增 `assets` 19 项、整工程备份 5 项、API 4 项），18 项包测试通过。

## 4.3.1

- **修复项目选择器为空**：服务端项目行使用 `project_id`，面板原先按 `id` 过滤；现在归一为 `id`，并支持 `next_cursor` 分页（每次 100 条），既有项目可直接选择。
- **修复 EDA 领用人**：面板改从 `/lab/api/eda/borrowers` 读取可选领用人（bootstrap 按设计不返回），一键出库与用料单代领人不再被误判为空；普通操作员只拿到自己。
- **字段上限与服务端对齐**：mpn 120、package 80、designators 2000、替代说明 500，避免客户端误拒或误放行。
- **bearer 并发重试**：领用与用料单提交的 EDA 包装不再套外层 savepoint，避免模型整事务回滚后 RELEASE 报错。
- **回放标记**：用料单提交命中同请求号时返回 `replayed: true`，与网页/发料一致。
- 成品与哈希见 `releases/4.3.1/`（release-manifest.json / SHA256.txt），不在包内自引用。

## 4.3.0

- **新增「项目用料」页签（P0）**：在嘉立创 EDA 里选有权限的库存项目、填计划套数，把「原理图库存」读取并确认的 BOM 行提交为项目用料单，返回单号与状态。
  - 只提交有 C 编号的设计行，`qty_per_set` = 单套用量，总需求由服务端按 `qty_per_set × sets` 计算；提交不扣库存、不占料、不生成袋。
  - **不自动选项目、不自动选替代料**：项目必须由操作员从服务端返回的权限内列表选择，或填写新项目名称；对比表里勾选的替代料只写入 `substitute_note` 留痕，不改写所申请的物料身份。
  - 复用 EDA 密钥 bearer 传输与面板桥接；请求带 `source=eda`、`source_ref`、`snapshot_hash` 与 `request_key`。结果未知时保存同一请求号，重开面板后可「原样重试」；网络/超时不会显示已提交。
  - 新增 bearer 端点调用：`POST /lab/api/eda/projects/list`、`POST /lab/api/eda/requisitions/submit`（参数/返回与 P0 契约一致）。
- **成品**：`releases/4.3.0/lab-inventory-odoo_v4.3.0.eext`（107,872 B，SHA-256 `5ff5d0a5…8e2c`）与 bundle（113,152 B，`b529d2c6…7360`）。166 单元 + 18 包测试通过，`verify-package` PASS；未在真实 EDA 宿主安装验收。

## 4.2.0

- **出库未决锁**：结果未知的出库（超时、断网、响应丢失）写入本机配置并在重开面板后恢复。重新读取、切换范围、仅刷新都不会清掉它，新的出库被阻止；只能「原样重试（同一请求号）」或以核对为前提「核对后放弃」。记录按服务器地址与登录用户隔离，不含密钥。
- **主按钮对比度**：新增 `--primary` / `--primary-hover` / `--on-primary` 成对令牌。深色 `#C9FF3F` 配 `#0A0D06`（16.64:1），浅色 `#3D7A00` 配 `#FFFFFF`（5.27:1），替换白字压蓝色渐变（深色最低 1.83:1）。
- **文案与导航**：连接入口统一为「连接设置」，删除与页签重复的头部按钮；未连接页与网络提示改为密钥连接的说法，不再提已移除的本机桥接与配对码。
- **BOM 表格**：「需求/可用/缺口」列不再逐字断行，表头不换行，窄窗口由表格容器横向滚动承担。
- **可读性与焦点**：信息性小字提升到 12 px；确认弹窗带 `aria-labelledby`，初始焦点落在第一个输入或「取消」，Tab/Shift+Tab 限制在弹窗内，Esc 关闭并把焦点还给触发控件。

## 4.1.4

- 原理图同编号器件保留已有的值和封装，支持带尺寸的贴片封装写法。
- 替代料按实验室 SN 展示，长位号在单元格内换行，查询结束后提示未匹配的行。
- 通过解包后的扩展在模拟 EDA 宿主中测试读取、请求、候选展开和勾选。

## 3.2.0

### 免登录（凭证存在桥接，不在插件）

以前每次重开 EDA 都要重新输密码，因为桥接的 Odoo `session_id` cookie 和插件的
`globalThis` 运行时**两处都是内存态**。现在：

- 桥接新增 `POST /session/restore`：先把上次的 cookie 灌回 jar 并探测
  `/web/session/get_session_info`；有效就直接登录，失效就用保存的密码自动重登，
  都失败返回 `restored: 'none'`，插件照常显示登录表单。
- 凭证落在 `bridge/lab-credentials.dat`，内容是 **Windows DPAPI 加密**后的 JSON
  （cookie 与密码同一个文件——`session_id` 本身就是 bearer 凭证）。
- 「注销」会**删除保存的密码**，下次必须手动输。
- `--no-save-credentials` 启动参数不读写任何凭证文件，供公用机器。
- 非 Windows（Linux 桥接）不存密码，退回手动登录。
- 插件端仍然一个密码都不碰：`sys_Storage` 只有明文键值，自加密等于没加密。

DPAPI 防的是「文件被拷到别的机器 / 别的账户读取」，**防不住以同一 Windows 账户
身份运行的其他程序**。这与浏览器保存密码同一水位。

### 等效件（S5 同型号不同编号）

BOM 缺料时，不再只是显示「缺料」了事——会列出实验室里规格相符、只是 C 编号/
品牌不同的器件，供操作员勾选替换。

- 服务端新增 `/lab/api/catalog/equivalents`，**一次请求处理整张 BOM**，共享一次
  库存快照（100 行不会触发 100 次 quant 查询）。
- 判定：容值/阻值不同，或耐压/功率**低于**需求 → 硬冲突，**直接丢弃不展示**
  （一个 25V 电容摆在 50V 需求旁边，即使标灰也迟早被误勾）。
- 参数不足时退化为「同封装 + 同类别」，标 `confidence: 'weak'` 并显式提示依据较弱。
- 候选必须有可用库存，没库存的不展示。
- **绝不自动替换**：默认出库只含 C 编号精确匹配的行；勾选后才进入分配，领用备注
  写明 `C14663 → C1525 替代`。
- 主表列定义与 C 编号精确匹配逻辑完全不变（S5 规则 1）。

### 版本

`package.json`、`extension.json`、`src/main/index.js`、`src/iframe/app.js` 的
VERSION 统一为 3.2.0。

## 3.1.0

### 定位调整：画图助手

插件只在画原理图/PCB 时提供价值：查这个器件有没有库存、有的话在哪个库位和袋、整张 BOM 一键出库。

### 移除

- **入库（receipt）、手动领用（issue）、归还（return）、袋/库位追溯（trace）四个页签与菜单。**
  这些能力在 Odoo 网页端和 Flutter 客户端已经完整存在，在 EDA 里重复实现等于维护三套
  写库存状态机，也是误报成功与重复领用的来源。
- 移除对应 `renderReceipt` / `renderReceiptSuccess` / `queryReceiptItem` /
  `buildReceiptPayload` / `submitReceipt`、`renderIssue` / `renderIssueSuccess` /
  `prefillIssueBag` / `resolveIssueBag` / `buildIssuePayload` / `submitIssue`、
  `renderReturn` / `renderReturnSuccess` / `loadReturnIssues` / `buildReturnPayload` /
  `submitReturn`、`renderTrace` / `resolveTrace`，以及 `state.receipt` / `state.issue` /
  `state.return` / `state.trace`。
- `extension.json` 删除 `openReceipt`、`openIssue`、`openReturn`、`openTrace` 菜单
  （含 PCB 菜单的 `openTrace`）；`src/main/index.js` 删除同名导出。

### 变更

- **「BOM 对比」改名「原理图库存」**：菜单标题、页签、页面标题同步；说明改为
  “选中器件后可直接查看库存与库位”。
- **默认范围改为「选中器件」**（原为「当前工程 BOM」），仍保留工程 BOM / 当前图页 /
  已加载图页三个选项。
- **对比结果新增「袋」列**：在「库位」之后显示该行袋追溯码，最多 3 个，超出显示
  `+N`；复制对比表（TSV）与导出 CSV 同步增加该列。
- 保留「器件库」「原理图库存」「连接/账户」「诊断」四个页签；「一键出库」仍在
  原理图库存页内，行为不变。
- 器件详情页移除「入库此器件」按钮与袋列表的「领用」按钮，改为提示到网页端/客户端办理。

### 版本

- `package.json`、`extension.json`、`src/iframe/app.js` 的 VERSION 统一为 3.1.0。

## 3.0.3

### 修复

- 真机 BOM 对比报 `EDA 消息总线调用失败：undefined`：`getBomFile` 是 @beta 接口，
  在原理图编辑器里调用 `pcb_ManufactureData.getBomFile` 可能一直不返回，导致桥接
  30 秒超时（宿主超时的 rejection 值是 `undefined`，于是显示成 `undefined`）。
  现在：
  - 按当前编辑器优先使用 **`eda.sch_ManufactureData.getBomFile`**（原理图 BOM 导出），
    再试 `eda.pcb_ManufactureData.getBomFile`；
  - 每次导出调用都被 `withTimeout()` 限时 7 秒，超时/失败立即回退到原理图读取，
    绝不再让面板整体卡死；
  - 失败原因写进页签警告，页脚显示实际来源（`sch` / `pcb` / 原理图）。
- 桥接错误信息改为带方法名与超时秒数（例如
  `EDA 消息总线调用失败（eda.bom）：宿主在 45 秒内没有响应…`），并新增 `TIMEOUT`
  错误码提示，不再出现 `undefined`。
- 新增 `src/tests/unit/bom-scan.test.js`：覆盖导出接口优先顺序、挂起导出限时回退、
  无接口时的显式报错。

## 3.0.2

### 新增

- **当前工程 BOM 对比**：改用 EDA 制造数据接口
  `pcb_ManufactureData.getBomFile(name, 'csv')` 导出整份工程 BOM（覆盖全部图页，
  不依赖图页是否已加载），解析 CSV（位号/数量/立创编号/名称/型号/封装）后按 C 编号
  归并，再逐行对比 Odoo 实时可用库存；导出不可用时自动回退原理图读取。
  BOM 页签默认范围改为「当前工程 BOM」，并显示数据来源。
- **一键出库**：BOM 对比结果页新增「一键出库」。按领用人 + 项目，把每个型号的需求量
  按袋 FIFO 分配到具体 `bag_id`（先预览分配计划，库存不足则一行都不扣），确认后调用
  真实 `/lab/api/inventory/issue` 生成领用单，幂等 `request_key` 防止重复扣减。
- 新增共享逻辑 `parseBomCsv`、`allocateBags`（`src/shared/bom.js`）与桥接方法
  `eda.bom`、`inventory.outbound`（支持 `dry_run` 预演）。
- **Apple 液态玻璃视觉**：多层渐变网格背景、半透明毛玻璃面板/页签/表格/弹窗、
  胶囊按钮与分段控件、深色玻璃模式、`prefers-reduced-motion` 适配。

### 修复

- 登录会话在切换菜单后失效：宿主每次点击菜单都会重新执行整份 bundle，模块级状态被
  清空。现在把运行时（配置、会话客户端、配对码、桥接）挂在
  `globalThis.__LAB_ODOO_V3_RUNTIME__`，登录在多个菜单之间保持，密码/会话 Cookie
  仍然不写入 `sys_Storage`。

## 3.0.1

### 修复

- 修复真机点击「库存联动」菜单后面板打不开：EDA 宿主把扩展入口包在
  `new Function('sandbox', 'with (sandbox) { ... }')` 里执行，扩展 API 只以
  `eda` 这个注入绑定存在；3.0.0 读取的是 `globalThis.eda`（真实宿主不设置），
  因此每次菜单调用都在 `getEda()` 处抛「未检测到 EDA 扩展 API」，`openIFrame`
  从未被调用。现在统一通过 `resolveEda()` 优先使用注入绑定，`globalThis.eda`
  仅作为测试/独立环境的兜底。
- 同步修正 `transport.js`、`panel.js`、`index.js` 的 API 解析；`detectSdk()`
  在真实宿主里也能正确报告 SDK 能力。
- 新增回归测试 `src/tests/package/entry-host.test.js`：按宿主的方式
  （`with (sandbox)`、屏蔽 `window/document`、不设 `globalThis.eda`）执行构建产物，
  断言菜单能打开面板且私有 MessageBus 桥接可用。

## 3.0.0

### 重写

- 从旧 FastAPI/Bearer 协议迁移到 Odoo 19 JSON-RPC 会话协议。
- 移除旧版硬编码 `admin/admin123` 登录和旧 `lab_inventory_token`。
- 身份改为契约规定的 `lcsc:C123` / `lab:42`，不再使用 `LAB-` 内部码。
- 源码重组为 `src/main`、`src/iframe`、`src/shared`、`src/tests`、`src/scripts`。
- 保留 extension UUID `1329a87d576b4b8cbb8592b1c1012b8b`，版本升为 3.0.0。

### 新增

- 默认改为「EDA → 本机 relay → Odoo」；relay 用原生 node:http/https 管理 CookieJar，解决真实 Cookie 与跨域。
- 本机 relay 只绑定 127.0.0.1:49621，随机配对码仅内存，固定上游 `http://lc.rm.com` / `LcHardwareHouse`，接口 allowlist、无开放代理/重定向、请求/响应限制。
- 直接 Odoo 模式保留为高级选项；登录后强制探测 `session_id`，不伪造登录状态，不再尝试设置 Cookie 头。
- 统一器件库检索、分页、分类、详情、参数、图片、实时库存、库位、袋/批次、未归还记录。
- BOM 只读数量对比（选中器件 / 当前图页 / 已加载图页）。
- 袋码/库位码/SN/C 编号/立创原厂袋二维码解析。
- 按袋入库、按系统账号 + 项目领用、按原 `issue_line_id` 归还。
- 确认弹窗、请求号幂等、网络超时用同一请求号重试、`replayed` 标识。
- iframe 优先使用官方私有 `SYS_MessageBus.rpcService/rpcCall`，nonce 校验；同源父桥保留。
- 删除 sys_Storage RPC 队列，密码/配对码/登录不落盘；sys_Storage 只传初始化 nonce 和非敏感配置。
- 外部商城图片转换为 Odoo `/lab/api/asset?url=`，经 relay 带会话取回；兼容 catalog detail 的许多2one袋/领用形状。
- `/web/session/destroy` 无 result 的现网返回已兼容。
- 诊断日志脱敏、SDK 能力面板、错误码中文提示。
- 真实 Node 测试、确定性 ZIP 打包、包内容校验。

### 已知限制

- EDA `getAll('part', true)` 只覆盖已加载图页；未打开图页不计入 BOM。
- 直接 Odoo 模式仍依赖 EDA 客户端保留 Cookie，生产推荐本机 relay。
- 未安装真实 EDA、未执行生产库存写操作。
- 标签 PDF/二维码仍由 Odoo 现有功能生成，插件不生成前端二维码。
