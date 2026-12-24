# GitHub 仓库、Releases 与离线文件恢复

## 现状

仓库 `XiaoxingCHN/lc_elc` 为公开可见。当前三端 stable 是 `2.0.0+39`，通过登录后的应用内通道
分发，且已于 **2026-12-25** 在 GitHub Release 同步发布最新标签 [`client-v2.0.0+39`](https://github.com/XiaoxingCHN/lc_elc/releases/tag/client-v2.0.0%2B39)
（指向构建提交 `fe844c6`，包含 Windows x64、Android ARM、Linux x64 三端正式包与 `SHA256SUMS.txt`；
历史标签 `client-v1.4.0+26` 保留）。EDA 插件 `4.6.0` 使用独立扩展包，**没有自动分发渠道**，
只能手动导入，且尚未在真实 EDA 宿主验收。

安装包目录由 Git 忽略，只有明确创建 GitHub Release 并上传附件后才会出现在该入口。
Odoo 的应用内更新从正式域名读取另一套已签名清单，状态见[当前状态](CURRENT_STATE.md)。

**当前本地与远端状态（2026-12-25 核对）**：`main` 已包含 V5 生产部署登记与立创密钥池公网网关修复（`67771f7`），
已按用户授权推送到 `origin/main`，并同步推送标签 `client-v2.0.0+39`（对应 `fe844c6`，源清单
`maintenance/registry/source-client-v5-final-20261220.json`、`maintenance/registry/source-server-lcsc-key-gateway-20261220-v3.json`）。
本地 `python tools/repo_check.py` 65 项通过（0 error），云端 `Repository checks` 在 `67771f7` 与 `fe844c6` 上均为 `success`。

`AGENTS.md` 禁止自创远端或未经授权推送；开新分支、发 Release 都需要用户当轮明确指示。

## 对外发布前

- 私有仓库也要检查第三方许可证、内部域名/IP 和证据中的账号标识；公开 Release 可被任何人下载。
- 三端安装包放客户端 Release，`.eext` 与发行 ZIP 放 EDA Release，分别记录版本、精确来源和 SHA-256。
- Windows 与 Android 包含第三方打印运行时，公开上传前须核对包内组件与再分发授权。
- Android 的 APK 签名与服务器清单签名用途不同，不能互相替代。
- 上传前核对签名公证书、许可证、包内配置与发行说明；凭据和内部证据留在受控路径。
- 账号认证用 Git Credential Manager 或 SSH agent，不能把 token 写进 URL 或脚本。

## 推送流程（用户授权后）

仓库约定只保留 `main` 一条长期分支：功能改动在临时分支或 worktree 上完成后合回 `main`，
合完即删，不留并行分支。

1. 检查 `git status`、`git diff --cached --stat`，运行 `python tools/repo_check.py`；
   确认 local、数据库、签名、SDK 和发布大文件没有被暂存。
2. 使用既有 `origin`，不新建远端；不改写已推送的 `main`，不强推。
3. 功能分支合入用快进（`git merge --ff-only`），保持历史线性。
4. `git push origin main`；如有基线 tag，检查后显式 `git push origin <tag>`。
5. 合入后删除临时分支：`git branch -d <branch>`、`git push origin --delete <branch>`，
   并移除对应 worktree（`git worktree remove`）。
6. 记录推送的提交、源清单与 repo_check 结果。本地检查通过不代表云端 CI 或生产验收通过。

## 在另一台机器恢复

```sh
git clone <origin 的 URL> lc_elc
cd lc_elc
python tools/repo_check.py
python tools/fetch_payload.py --list
```

Git 只含源码、规范、锁与登记；未提交离线载荷属正常。按 [dependencies/README](../../dependencies/README.md)
下载锁定上游包，或从可信备份拿到由 `tools/offline_bundle.py` 导出的载荷包，用同工具导入并核对。
下载文件会对登记 hash；哈希不符不得当同版本继续。

完整载荷路径登记在 `maintenance/registry/payloads.json`。离开当前机器前必须先把载荷导出到
另一块盘或受控存储；只复制 Git 文件不能恢复 SQLite 历史数据或既有安装包。

签名私钥另行受控备份，不能包含在 Git、普通离线载荷或聊天附件。缺少匹配密钥无法为已安装应用
延续覆盖升级。

## 自动检查

`.github/workflows/repository.yml` 准备了 GitHub 上的源码与维护工具检查，不连接生产，
不需要私有载荷或账号。所用 action 入口已查官方 [checkout](https://github.com/actions/checkout)
与 [setup-python](https://github.com/actions/setup-python)；仅 `contents:read` 并不保留 checkout 认证。
未来升级 action 须复核上游要求。

## 历史

初始归档只建立本地 Git 维护仓库；2026-10-28 的 P3 分支推送是用户当轮明确授权的一次性操作
（`feat/p3-web-workflows-20261028`，源清单 `source-server-p3-web-20261028.json`，本地 repo_check 52 项通过）。
当时的推送范围、云端与生产边界已归档进 TOMC 记忆 `lc-elc-production-state-2026-11-30`。
