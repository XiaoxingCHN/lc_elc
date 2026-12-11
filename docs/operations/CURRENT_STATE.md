# 当前状态与已知限制

更新于 **2026-12-10**。历史逐日记录已并入 TOMC 记忆（`lc-elc-production-state-*`），
本文件只描述「现在是什么样」。

## 生产

| 项 | 值 |
|---|---|
| 站点 | `https://team.l-creation.club`（Cloudflare Tunnel → nginx `127.0.0.1:18443` → Odoo `8069`） |
| 数据库 | `LcHardwareHouse` |
| Odoo | `lab_workflow 19.0.2.0.10`、`lab_team_web 19.0.1.3.8`、`lab_eda 19.0.1.0.6`、`lab_catalog 19.0.2.0.27`，全部 installed |
| 网关 | `/var/lib/lc-elc-bore/releases/p3-public-20261203-v1`，148 个精确 `location =`（新增 `/lab/api/eda/plugin/latest`，仅 GET/HEAD） |
| 客户端 stable | `1.4.8+34`（三端，2026-12-11 发布） |

最近两次升级都在 2026-12-03，均退出码 0、0 条 ERROR/CRITICAL/Traceback、`odoo.service`
active、`/web/login` 200：`lab_team_web` 19.0.1.3.7 → 19.0.1.3.8（修器件详情页 500），
随后 `lab_eda` 19.0.1.0.5 → 19.0.1.0.6（新增公开只读的插件更新端点）。升级前备份见下方回滚点。
2026-11-30 那轮新增表 `lab_project_asset`、`lab_project_board`、`lab_pick_order`、
`lab_pick_line` 就位；定时任务「实验室拣货单过期释放」active，5 分钟。

## 客户端

| 平台 | 大小 | SHA-256 前 8 位 |
|---|---|---|
| Windows | 19,088,251 B | `c37b038a` |
| Android | 108,255,004 B | `3697833a` |
| Linux | 16,671,864 B | `f6c7bd36` |

Android versionCode 34 / versionName 1.4.8 / minSdk 24 / targetSdk 36，
签名证书 SHA-256 `8b4c2409…ff43`（自 1.4.0+26 起未变）。
三端 `flutter test` 563 通过 / 5 跳过。公网三份签名清单已独立验签。

## EDA 插件

`4.5.6`，`.eext` 140,837 B / `e31803c3…33bd`，扩展 UUID 沿用 `1329a87d…8b8`。
276 单元 + 22 包测试通过，`verify-package` PASS。4.5.6 把剩余 7 处原生下拉也换成自绘。4.5.5 给自绘下拉补玻璃质感（4.5.4 漏了变量定义导致全透明）。4.5.4 把三处原生下拉改成自绘（原生弹层在 EDA 内嵌
Chromium 里白底浅灰字）。4.5.3 把「需求总数」改为包含无 C 编号的器件
（C 编号只是匹配路径之一，无编号走「值 + 封装」）。4.5.2 把「PCB 板卡」与「原理图库存与库位」
合并成一张「库存对比」卡，并给深色模式补 `color-scheme`（原生下拉弹层不再白底）。4.5.1 修 PCB BOM：带「加入 BOM」
过滤的导出为空时自动不带过滤重导一次，并新增「无 C 编号」计数（原统计只数有立创编号的行，
整块板无编号时看起来像没读到）。4.5.0 新增「检查更新」：调公开端点
`/lab/api/eda/plugin/latest`，有新版本时提示并打开下载地址。4.4.2 补齐了解析器与 WHATWG
的四处差异（点段折叠、`%40` 凭据、非法 IPv4、控制字符）；4.4.1 修的是「保存并连接」永远报
`serverUrl: invalid`：宿主沙箱把全局 `URL` 置为 `undefined`。

**更新端点已上线**：`/lab/api/eda/plugin/latest` 经网关返回
`{"ok": true, "data": null}`（POST 被网关拒绝，403）。`data` 目前是 `null`，因为
`ir.config_parameter` 的四个键还没填；填上版本与可下载地址后插件才会提示升级。

**没有任何自动分发渠道**：网关 0 条 eext 路由，网页无下载入口，只能手动导入。

## 已知限制

1. **EDA 插件 4.5.0 未在真实宿主验收**——唯一实质阻塞。`getProjectFile` 的工程名参数因
   EDA 版本而异，且需要「工程管理 > 下载工程」权限，两者都无法离线证明。
2. 客户端未做真实设备下载与覆盖安装；Windows/Linux 原生升级演练未做；WSLg 首帧未检查。
3. 未用真实账号在生产跑完整链路：网页端拣货单队列与工程资料下载、客户端 `/pick` 扫袋拣货
   （确认与取消会真正移动库存，只验证过隔离环境）。
4. 生产 cp312 与隔离环境 cp310 不等价，不能混装，也不能声称等价。
5. 仓库现在只有 `main` 一个分支，本地与远端同步于 `40920b8`；合并前的功能分支与工作树已清理，
   未提交内容备份在 `F:/lc_elc_presync_backup_20261130`（Git 之外）。

## 制袋后「确定录入系统」与个人持有（2026-12-10 已上线服务端）

2026-12-10 已把服务端 `lab_workflow`（19.0.2.0.9→19.0.2.0.10）与 `lab_team_web` 升级到生产，
经 `upgrade_modules.sh`：备份→停服→换码→`-u`→启动，退出码 0、0 条 ERROR/CRITICAL/Traceback、
`odoo.service` active、`/web/login` 200。上线前已在服务器隔离 scratch 库（真实 Odoo19/cp312）
跑过本模块测试：`0 failures of 132`（另 3 个 HttpCase 因离线 `--stop-after-init` 绑不到端口而 setUpClass 报错，与功能无关）。

- 新增待入库状态「已录入」：制袋后「确定录入系统」→ 袋进入个人持有、**库存仍为 0**（只有归属记录）；
  入库数量默认初始、可改、可多于初始；消耗按 `初始−实际` 记为个人消耗。
- **客户端（三端）已发布 1.4.8+34**（2026-12-11）：打开/刷新待入库列表时，带「（待补全）」的记录**自动**按 C 码抓取补全、刷新为真名（无需点标题）；配合服务端 lab_catalog 19.0.2.0.27 的官方 SMT 兜底，C19398 这类只在中文站/私有库的料号也能补全。三端构建+Ed25519 签名+推送+端点验签；APK 证书一致。全量 flutter test 634/5/0。真机覆盖安装未验收。
- 源码尚未 commit/push，server/client 快照 manifest 仍未重登记（`repo_check` frozen-source 会失配）。
- 交接与证据见 `maintenance/handoffs/2026-12-10-bag-entry-holding.md`。

## 运维注意

- **公网入口是 Cloudflare Tunnel，不是 bore。** `lc-bore-public` / `lc-bore-netlify` 是废弃
  unit，仍在 `activating auto-restart` 空转（重启计数 1500+），日志刷 `159.223.110.159:7835`
  连接失败。排查公网问题时不要被它们误导。
- 公网 530 的常见原因是 cloudflared 缓存了 Clash fake-ip 的 `198.18.0.x` 边缘地址；
  `systemctl restart cloudflared` 让它重新解析真实边缘即可恢复。
- `nginx -t` 必须 root 执行；普通账号读不到 letsencrypt 证书会报 `Permission denied`，
  那是权限问题不是配置错误。

## 回滚点

| 对象 | 位置 |
|---|---|
| 服务端升级前（2026-12-10 lab_workflow+lab_team_web） | `/var/backups/lc-elc/20261210T122059Z-before-upgrade` |
| 服务端升级前（2026-12-03 lab_eda） | `/var/backups/lc-elc/20261203T104735Z-before-upgrade` |
| 服务端升级前（2026-12-03 lab_team_web） | `/var/backups/lc-elc/20261203T021338Z-before-upgrade` |
| 网关 | 各 release 目录下的 `rollback-lc-bore-public.conf.before` |
| 客户端通道 | `/opt/odoo/backups/client-stable-before-1.4.4-30-pod6b0iu` |

注意：已见过 seq 30 的客户端会拒绝 seq 29，客户端回滚要用更高 build 修复，不能降序。
