# lab_team_web 认证与路由契约

> 代码注释（`tests/test_paths.py`、`tests/test_team_web_http.py`）引用这里。
> 原先写在 `maintenance/audit/team-web-phase1-test-plan.md`，该文件已删除。

## 1. 角色

- **匿名**：未登录 / public user
- **登录无角色**：内部用户，仅 `base.group_user`
- **角色用户**：`base.group_user` + `lab_catalog.group_lab_catalog_user` + `lab_workflow.group_lab_user`
  （后端组已 imply 前者；测试仍显式加入三者，避免建出非内部用户）
- **管理员**：`lab_workflow.group_lab_manager`（imply operator → user → catalog user，并 imply catalog manager）
- **系统管理员**：仅 `base.group_system`，不属于实验室角色，单独列一行防止误判

## 2. 权限矩阵

| 身份 | 欢迎 `/team` | 登录 `/team/login` | 仓库 `/team/lab` | 详情 `/team/lab/items/<key>` | 会话 `/team/api/session` |
|---|---|---|---|---|---|
| 匿名 | 200 | 200 | 303 → `/team/login?next=...` | 303 → 登录（守卫先于 key 校验） | 200；`ok=true`；`authenticated=false`；三项权限 false |
| 登录无角色 | 200 | 303 → next | 403 | 403 | 200；`authenticated=true`；三项权限 false |
| 角色用户 | 200 | 303 → next | 200 | 200 或 404 | 200；`can_catalog=true`；`can_lab=true`；`is_manager=false` |
| 管理员 | 200 | 303 → next | 200 | 200 或 404 | 200；三项权限 true |
| 系统管理员 | 200 | 303 → next | 200（`can_catalog` 走 `base.group_system`） | 200 或 404 | 200；`can_catalog=true`；`can_lab=false`；`is_manager=false` |

补充：

- 非法 itemKey 的 400 只在「已登录且有目录权限」时可达；匿名先 303，登录无角色先 403。
- 403 必须渲染 `page_denied`，不得用 303 回后台或 200 空页代替。
- 权限判定以服务端 `has_group` 为准；会话接口在前端只作导航提示。

## 3. 路由与回跳

| 规范路径 | 根级别别名 | 方法 | auth / CSRF | 匿名 | 已登录无目录角色 | 有目录角色 | 备注 |
|---|---|---|---|---|---|---|---|
| `/team`、`/team/` | — | GET | public | 200 | 200 | 200 | 欢迎页 |
| `/team/login` | `/login` | GET | public | 200 | 303 → next | 303 → next | 已登录不再显示表单；next 先 normalize |
| `/team/logout` | `/logout` | POST | public，`csrf=True` | 400/403（无 token） | 400/403（无 token） | 303 → `/team/login` | 成功后清 session |
| `/team/lab` | `/lab` | GET | public | 303 → 登录 | 403 | 200 | `search_unified`；参数 q / category_id / cursor / stock_only / limit |
| `/team/lab/items/<key>` | `/lab/items/<key>` | GET | public | 303 → 登录 | 403 | 200 / 404 / 400 | 守卫 → 校验 → detail |
| `/team/api/session` | `/api/team/session` | POST | jsonrpc，public | 200 JSON | 200 JSON | 200 JSON | 不复制业务接口 |

### 基址选择

| 请求路径 | `root_aliases=1` | `root_aliases=0` |
|---|---|---|
| `/team`、`/team/...` | `/team` | `/team` |
| `/login`、`/logout`、`/lab`、`/lab/items/...` | 空串（根级别链接） | `/team` |
| 其它（`/web/login`、`/odoo`、`/`） | `/team` | `/team` |

关闭 `root_aliases` 时，`root_alias_denied()` 让 `/login`、`/logout`、`/lab`、`/lab/items/...`
直接返回 **404**（management Host 命中时除外）。这不是重定向，不能用 303 代替。规范 `/team` 路径不受影响。

## 4. 必须始终成立的不变量

1. **认证边界**：页面路由用 `auth="public"` + 控制器内显式判定；匿名访问仓库/详情必须
   303 到本站 `/team/login?next=...`，不能跳 Odoo 原生 `/web/login`，也不能先渲染再由前端跳转。
2. **权限边界**：仓库与详情读取要求 lab_catalog 读取角色
   （`group_lab_catalog_user` / `group_lab_catalog_manager` / `base.group_system` 任一）；
   已登录但无该角色必须 **403**，不是 200、404 或 500。
