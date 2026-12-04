# 变更记录

只记录对外可感知的变化。逐日历史与详细证据见 TOMC 记忆与
[本轮交接](maintenance/handoffs/2026-11-30-deploy-and-client-1.4.4-30.md)。

## 2026-12-04 设计系统：三端主题统一 + 三份功能地图

- **主色统一**：网页、Flutter 客户端、EDA 插件在两个主题下都用荧光绿 `#c9ff3f` 作填充，
  配深色字 `#0a0d06`（16.64:1）。插件浅色主题原先是墨绿 `#3d7a00` + 白字，是唯一的例外。
- **强调色拆成两个 token**：荧光绿当文字放在浅色底上只有 1.05:1，不可读；同色相要达到
  4.5:1 必须降到 `#517000`。所以 `accent-fill`（填充）与 `accent-ink`（文字/图标）分开，
  浅色主题的文字强调色用 `#517000`（5.14:1）。Flutter 新增 `accentInk` 字段并迁移 8 处
  文字/描边用法；网页端 `--lime` / `--lime-ink` / `--on-lime` 三个 token 落地。
- **新增 `docs/design/`**：`tokens.json`（唯一权威，含各端变量名对照）、`PRINCIPLES.md`
  （7 条硬规则 + 已知偏离清单）、`components.md`（11 类组件，含真实反例）、
  `maps/{web,app,eda}.html`（三端功能地图）、`inventory-*.json`（清点原始数据）。
- **清点结果**：网页 21 个界面 / 34 个组件 / 21 条不一致；客户端 26 / 31 / 19；
  插件 9 / 25 / 24。客户端那份额外做了对抗性复核，纠正 8 处、补 13 项遗漏；
  网页与插件的复核因 API 额度用尽未执行，地图上已明确标注「未做对抗性复核」。
- **`repo_check` 新增 10 项设计校验**：CSS 不得引用未定义的自定义属性（引用后浏览器会丢掉
  整条声明，元素失去背景而不是回退）、荧光绿填充不得配白字、设计文档与三份地图必须存在。
  注入一个未定义变量验证过会被抓到——同时立刻发现并修掉了 `team.css` 里两处引用未定义的
  `var(--accent)`。
- **插件 4.5.6 → 4.6.0**：`.eext` 141,615 B / `1fa4627f…3f1a`，276 单元 + 22 包测试通过。
  包测试从钉死旧色值改为断言「两个主题都用荧光绿 + 深色字、且不存在白字压荧光绿」。
- **测试**：插件 276 + 22；客户端 `flutter test` 563 通过 / 5 跳过；网页 224 通过 / 4 跳过；
  `repo_check` PASS 65 项 / 0 error。

## 2026-12-03 EDA 插件 4.5.6：剩余原生下拉全部自绘

- 4.5.4 只替换了 `el('select'` 单行写法的三处；换行写法的 7 处漏了（工程资料子板、
  拣货项目/子板/领用人、用料项目/领用人、出库项目/领用人）。
- 新增 `selectBox(attrs, optionEls)`：选项仍用 `el('option', { value }, 文案)`，内部转自绘下拉。
- 包测试改为禁止 iframe 里出现任何 `'select'` 构造。
- 成品 `releases/4.5.6/lab-inventory-odoo_v4.5.6.eext` 140,837 B / `e31803c3…33bd`。

## 2026-12-03 EDA 插件 4.5.5：下拉补玻璃质感

- 4.5.4 的 `.dd-list` 引用了 `--dd-bg` 但没定义，背景声明被浏览器丢弃，列表整块透明，
  下面的文字直接透出来。
- 浅色/深色各定义 `--dd-bg`（约 90% 不透明），加 `backdrop-filter: blur(20px) saturate(150%)`
  和高光内边，变成玻璃质感而不是全透。
- 成品 `releases/4.5.5/lab-inventory-odoo_v4.5.5.eext` 140,220 B / `20cb45bf…c9fb`。

## 2026-12-03 EDA 插件 4.5.4：下拉改成自绘

- 原生下拉的弹出层由浏览器绘制，EDA 内嵌 Chromium 里是白底 + 未选中项浅灰字，
  几乎看不清；`color-scheme: dark` 也不生效。
- 新增 `dropdown()`：按钮 + 固定定位列表，深色底、当前项高亮；选一项、点外面、Esc、
  滚动或缩放关闭，打开时聚焦当前项。三处原生下拉（分类、对比来源、PCB 板卡）全部替换。
- 包测试新增：iframe 里不得再出现原生 select。
- 成品 `releases/4.5.4/lab-inventory-odoo_v4.5.4.eext` 139,751 B / `6b72be62…fee5`。

## 2026-12-03 EDA 插件 4.5.3：需求总数包含无 C 编号器件

- 统计口径修正：`需求总数` = 有编号行的需求 + 无编号器件的数量。无编号器件本来就按
  「值 + 封装」比较，需求属于这张板；旧口径只数有编号的行，整块板无编号时显示 0。
- 统计下方注明：无编号器件的需求计入总数，但不计入可用量与缺口。
- 成品 `releases/4.5.3/lab-inventory-odoo_v4.5.3.eext` 138,308 B / `7d23e556…e41e`。

## 2026-12-03 EDA 插件 4.5.2：合并「库存对比」卡片，修深色下拉

- 「PCB 板卡」与「原理图库存与库位」合并为一张「库存对比」卡：单一下拉「对比来源」
  （选中器件 / 当前图页 / 已加载图页 / 当前工程 BOM / PCB BOM），选 PCB BOM 才出现板卡下拉。
  换来源清空上一次结果，板卡选择保留。
- 深色模式下 `<select>` 弹出层是白底：给 `:root` 补 `color-scheme: dark`。
- 成品 `releases/4.5.2/lab-inventory-odoo_v4.5.2.eext` 137,853 B / `97258915…4059`；
  276 单元 + 21 包测试通过（新增「只有一个 BOM 面板」）。

## 2026-12-03 EDA 插件 4.5.1：读取 PCB BOM 后统计全为 0

- 现象：点「读取该 PCB BOM」后，BOM 行数/需求/缺口全是 0，看起来没读到任何东西。
- 第一处：`BOM 行数` 只数有立创 C 编号的行；没有编号的器件按值+封装并进主表，
  但统计里没有对应计数。新增「无 C 编号」，两者都为 0 时再给一句明确提示。
- 第二处：`readPcbBom` 只试一次带 `Add into BOM` 过滤的导出。个别 EDA 版本不认这个过滤，
  会回一份只有表头的 CSV；项目 BOM 路径一直有「不带过滤再试一次」的兜底，PCB 路径漏了。
  现在补上，重试成功会留一条 warning。
- 成品 `releases/4.5.1/lab-inventory-odoo_v4.5.1.eext` 137,239 B / `f2480eea…b278`；
  276 单元 + 20 包测试通过。

## 2026-12-03 部署 lab_eda 19.0.1.0.6 与网关更新端点

- `lab_eda` 19.0.1.0.5 → 19.0.1.0.6：新增公开只读的 `GET /lab/api/eda/plugin/latest`。
  走 `upgrade_modules.sh`，备份 `/var/backups/lc-elc/20261203T104735Z-before-upgrade`，
  退出码 0，0 条 ERROR/CRITICAL/Traceback；`ir_module_module` 显示 19.0.1.0.6 installed。
- 网关新增 release `p3-public-20261203-v1`（148 条精确 location），加
  `location = /lab/api/eda/plugin/latest { limit_except GET HEAD ... }`；
  `nginx -t` 通过后 reload，cloudflared 仍 active。旧 v3 保留可回滚。
- 验证（本机 18443 监听）：GET 返回 `{"ok": true, "data": null}`（200），
  POST 返回 403，`GET /team` 200，`POST /lab/api/eda/bootstrap` 仍返回 MISSING_TOKEN 信封。
- 公告参数尚未填写，所以 `data` 为 `null`，插件暂不会提示更新。

## 2026-12-03 EDA 插件 4.5.0：自更新检查

- 新增菜单「检查更新」：GET 公开端点 `/lab/api/eda/plugin/latest`，比较版本号，
  有新版本时打开服务器登记的下载地址，并提示用扩展管理器重新导入。
- 打开面板时静默检查一次；同一版本每个进程只提示一次，网络失败只写 debug 日志。
- 端点公开、不带密钥：密钥过期或被吊销时仍然能知道该升级。
- 服务端 `lab_eda 19.0.1.0.6` 新增该路由（只公布 `ir.config_parameter` 里登记的
  版本/地址/哈希/说明，服务端与插件两端都校验版本形状和地址），网关加一条
  GET/HEAD 精确 location。**两者都尚未部署**，所以 4.5.0 的检查现在会静默失败。
- 测试：插件 274 单元 + 20 包；`lab_eda` 新增 8 项纯逻辑用例；网关契约与渲染测试通过。
- 成品 `releases/4.5.0/lab-inventory-odoo_v4.5.0.eext` 136,332 B / `d94674f1…bd38`。

## 2026-12-03 部署 lab_team_web 19.0.1.3.8，仓库对齐生产

- 生产 `lab_team_web` 19.0.1.3.7 → 19.0.1.3.8（器件详情页 500 修复）。走 `upgrade_modules.sh`：
  备份 `/var/backups/lc-elc/20261203T021338Z-before-upgrade` → 停服 → 换码 → `-u` → 健康检查 → 起服。
  退出码 0，0 条 ERROR/CRITICAL/Traceback，`odoo.service` active，`/web/login` 200，
  `ir_module_module` 显示 `lab_team_web 19.0.1.3.8 installed`。
- 核对生产时发现 `lab_catalog` 生产实装 `19.0.2.0.26`，仓库源码还停在 `19.0.2.0.25`，
  且差的不只是版本号：生产多一处 `mark_used` 的 `SerializationFailure` 处理及其测试。
  已按生产实物同步回仓库（`__manifest__.py`、`models/lab_lcsc_key.py`、
  `tests/test_catalog_fetch_inline.py`），`components.json` 改为 `.26`。
  不同步的话，下次从仓库部署会把这一修复覆盖掉。

## 2026-12-02 EDA 插件 4.4.2：补齐 URL 解析器与 WHATWG 的差异

- 4.4.1 用自包含解析替掉了宿主不可用的 `new URL()`，但四处行为与 WHATWG 不一致：
  点段不折叠（`/odoo/../web`）、authority 里的 `%40` 绕过凭据检查、非法 IPv4
  （`1.2.3.4.5`）被接受、控制字符被原样保留。四者都已补齐，合法地址行为不变。
- 验证：260 单元 + 20 包测试通过；34 个合法输入与 Node `new URL()` 差分 0 处不一致，
  19 个非法输入全部拒绝。`.eext` 133,868 B / `6634c6a6…ed6a`，源清单
  `source-eda-4.4.2-20261202-r6.json`。仍未在真实宿主验收。
- 包测试的假宿主沙箱补齐为宿主实际的 116 个被屏蔽全局（原先只挡 13 个），并新增静态守卫：
  运行时代码出现 `new <被屏蔽全局>(` 或 `structuredClone()` 之类即失败。这两处改动不参与打包，
  成品字节不变。

## 2026-12-02 网页端器件详情 500（lab_team_web 19.0.1.3.8）

- 现象：`https://team.l-creation.club/lab/items/lcsc:C2887273` 返回
  `Internal Server Error`，日志里是
  `TypeError: 'datetime.datetime' object is not subscriptable`，
  模板 `lab_team_web.page_detail`，元素 `<td t-esc="(bag.get('receipt_date') or '')[:10]"/>`。
- 根因：Odoo 19 的 `search_read` 经 `Field.convert_to_read` 返回**真正的
  `datetime.datetime`**（不是字符串），模板对它做 `[:10]` 必然抛错，整页 500。
  之前只在 JSON 接口路径上验证过（那里由 `json_default` 转成字符串），
  网页模板路径没有测试覆盖。
- 修复：`tools/paths.py` 新增 `format_date()`（接受 datetime/date/ISO 字符串，
  空值给占位符，不抛异常）；`shell_context()` 注入 `format_date`；
  模板改为 `format_date(bag.get('receipt_date'))`。
- 测试：新增 6 项纯 Python 用例（datetime/date/ISO/空值/未知形状）和 1 项静态契约
  （模板不得再对 `receipt_date` 切片）。`lab_team_web` 224 项离线测试通过（4 跳过）。
- **未部署**：生产仍是 19.0.1.3.7，需要本轮授权后 `-u lab_team_web`。

## 2026-12-02 EDA 插件 4.4.1：修复「保存并连接」永远报地址无效

- 现象：面板填 `http://192.168.31.105:8069`（或任何地址）点「保存并连接」，反复返回
  `CONFIG / 服务器地址必须是完整的 http(s) URL / {"serverUrl":"invalid"}`，状态始终未连接。
- 根因：EDA 专业版把扩展入口放在 `with (sandbox) { ... }` 里执行，宿主沙箱对象把全局
  `URL` / `URLSearchParams` 显式置为 `undefined`（`pro-api 0.3.93` 的 `fc()` 字面量）。
  `normalizeBaseUrl` 的 `new URL(text)` 因此必然抛 `TypeError`，被 catch 当成格式非法。
  这与插件早已为 `btoa`/`atob`/`TextDecoder` 做兜底是同一类宿主限制。
- 修复：`normalizeBaseUrl` 改为自包含解析（协议白名单、禁止凭据/查询/锚点、主机小写、
  默认端口归一、保留路径前缀），不再依赖任何全局 URL 构造器。
- 回归：新增「宿主沙箱把 URL 置为 undefined」的单元测试，并在 `entry-host.test.js` 的
  假宿主里同步 `URL: undefined`，直接走 `config.save`。
- 验证：256 单元 + 19 包测试通过，`verify-package` PASS；`.eext` 132,142 B /
  `f3a3f25c…d8d4`，源清单 `source-eda-4.4.1-20261202-r5.json`。仍未在真实宿主验收。
- 随后的代码审查又发现解析器与 WHATWG 的四处差异（点段、`%40` 凭据、非法 IPv4、
  控制字符），已在 **4.4.2** 修复并单独登记；4.4.1 的包与登记保持原样不覆盖。

## 2026-11-30 项目用料 v2 上线；客户端 1.4.4+30

- 服务端 `lab_workflow 19.0.2.0.9`、`lab_team_web 19.0.1.3.7`、`lab_eda 19.0.1.0.5` 已部署，
  工程资料、子板与拣货单模型随 `-u` 建表；网关重建为 `p3-public-20261130-v2`。
- 公网全站 530 定位为 cloudflared 缓存 Clash fake-ip 边缘地址、地址池耗尽；
  重启 cloudflared 后恢复。`lc-bore-*` 为废弃入口，与本故障无关。
- 客户端 `1.4.4+30` 新增货架拣货页（`/pick`：拣货单列表、扫袋匹配、确认、取消；未知结果不自动
  重试）与项目下拉；工程资料的列表与下载只在网页端。三端构建通过（563 通过 / 5 跳过），
  已签名并切换 stable，公网三份清单验签通过。未做真实设备安装，未推送远端。
- EDA 插件 4.4.0：公网网关漏登记 `/lab/api/eda/catalog/value_match`（插件每次跑 BOM 都会 404），
  网关发布 `p3-public-20261130-v3` 补齐；新增契约测试从 `lab_eda_api.py` 的 bearer 路由反查白名单，
  缺一条即失败。插件包重建后与已发布产物逐字节一致。

## 2026-11-29 项目用料 v2 第二段（EDA 4.4.0 + 网页拣货队列）

- 插件新增「同步工程资料」面板：整工程备份 / PCB BOM / 位号坐标 / PCB PDF，
  各来源独立失败、sha256 去重、子板需勾选才创建。
- 网页新增工程资料列表与下载、拣货单队列/明细/取消（软预占，不改库存）。

## 2026-11-29 扫袋直接整袋领用（客户端 1.4.3+29）

- 领料改为以袋为单位：扫 `LABB:` 袋码后按服务端实时可用量整袋提交；
  接口新增 `whole_bag: true`，数量由服务端锁后决定。

## 2026-11-28 项目用料 P0 上线；支持整袋领取

- 项目/子板/BOM 快照、占用与缺料、按袋发料；网页项目管理中心。

## 更早

归档前的记录（2026-10 至 2026-11-27）已并入 TOMC 记忆
`lc-elc-production-state-*` 与各组件 README 的「当前版本」段落，
不再逐条保留在本文件。
