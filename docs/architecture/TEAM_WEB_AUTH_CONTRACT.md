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
- 库存概览 `/team/lab/overview` 的准入门槛是 `can_catalog` 或 `can_lab` 任一；已登录但两者都无
  返回 403 `no_warehouse_role`。只拥有一个权限时，只显示该权限对应的数据区块。

## 3. 核心路由与回跳

| 规范路径 | 根级别别名 | 方法 | auth / CSRF | 匿名 | 已登录无目录角色 | 有目录角色 | 备注 |
|---|---|---|---|---|---|---|---|
| `/team`、`/team/` | — | GET | public | 200 | 200 | 200 | 欢迎页 |
| `/team/login` | `/login` | GET | public | 200 | 303 → next | 303 → next | 已登录不再显示表单；next 先 normalize |
| `/team/logout` | `/logout` | POST | public，`csrf=True` | 400/403（无 token） | 400/403（无 token） | 303 → `/team/login` | 成功后清 session |
| `/team/lab/overview` | `/lab/overview` | GET | public | 303 → 登录 | 403 `no_warehouse_role` | 200（`can_catalog` 或 `can_lab`） | 库存概览；无权限的数据源降级不阻断另一部分 |
| `/team/lab` | `/lab` | GET | public | 303 → 登录 | 403 | 200 | `search_unified`；参数 q / category_id / cursor / stock_only / limit |
| `/team/lab/items/<key>` | `/lab/items/<key>` | GET | public | 303 → 登录 | 403 | 200 / 404 / 400 | 守卫 → 校验 → detail |
| `/team/api/session` | `/api/team/session` | POST | jsonrpc，public | 200 JSON | 200 JSON | 200 JSON | 不复制业务接口 |

### 作业页（`controllers/workflow_pages.py`）

所有作业页统一走 `_page(page_id)`：先 `workflow_root_denied()`（`root_aliases=0` 且非 management Host
时直接 404），再 `guard_page(need)` 判定，最后渲染。`need` 取值与含义：

| `need` | 放行条件 | 不满足时 |
|---|---|---|
| `user` | 已登录（非 public） | 303 → 登录 |
| `lab` | `has_lab_access()`（`group_lab_user` / `group_lab_operator` / `group_lab_manager`） | 403 `no_lab_role` |
| `manager` | `is_lab_manager()` | 403 `manager_only` |
| `catalog` | `has_catalog_access()`（catalog user / manager / `base.group_system`） | 403 `no_catalog_role` |

| 规范路径 | 根级别别名 | 页面 | `need` |
|---|---|---|---|
| `/team/lab/receipts` | `/lab/receipts` | 采购入库 | lab |
| `/team/scan` | `/scan` | 扫码 | lab |
| `/team/lab/bags` | `/lab/bags` | 实物袋 | lab |
| `/team/lab/bags/<int:bag_id>` | `/lab/bags/<int:bag_id>` | 袋追溯（非法 id → 404） | lab |
| `/team/lab/labels` | `/lab/labels` | 标签中心 | lab |
| `/team/lab/issues/new` | `/lab/issues/new` | 领用 | lab |
| `/team/lab/issues` | `/lab/issues` | 领用记录 | lab |
| `/team/lab/history` | `/lab/history` | 作业流水 | lab |
| `/team/lab/projects` | `/lab/projects` | 项目管理中心 | lab |
| `/team/lab/my-requisitions` | `/lab/my-requisitions` | 我的用料单 | lab |
| `/team/lab/requisitions` | `/lab/requisitions` | 用料单处理 | manager |
| `/team/lab/locations` | `/lab/locations` | 库位 | lab |
| `/team/lab/location-mappings` | `/lab/location-mappings` | 类别映射 | manager |
| `/team/lab/settings` | `/lab/settings` | 管理（EDA 密钥发放等） | manager |
| `/team/lab/materials` | `/lab/materials` | 器件档案 | catalog |
| `/team/account` | `/account` | 我的账号 | user |

作业页的写操作全部经 JSON-RPC 走服务端业务方法；页面本身不直接写 `stock.quant`，
`need` 只是第一道门槛，模型层与 ACL 仍会再判一次。

### 基址选择

| 请求路径 | `root_aliases=1` | `root_aliases=0` |
|---|---|---|
| `/team`、`/team/...` | `/team` | `/team` |
| `/login`、`/logout`、`/lab`、`/lab/items/...`、`/scan`、`/account` | 空串（根级别链接） | `/team` |
| 其它（`/web/login`、`/odoo`、`/`） | `/team` | `/team` |

`ROOT_ALIASES`（决定基址）只含 `/login`、`/logout`、`/lab`、`/scan`、`/account`；
`is_root_alias_path()`（决定 404）额外覆盖 `/lab/items/...` 与 `WORKFLOW_ROOT_PATHS` 里
逐个精确列出的作业页及其子路径。

关闭 `root_aliases` 时，`workflow_root_denied()` 让这些根级别路径直接返回 **404**
（management Host 命中时除外）。这不是重定向，不能用 303 代替。规范 `/team` 路径不受影响。

**刻意不匹配** `/lab/api`、`/lab/scan`、`/lab/labels/plan`、`/lab/labels/download`、
`/lab/client/updates/*`：这些是 lab_workflow / lab_catalog 的路由，不受 `root_aliases`
开关影响，也不能被本模块的 404 逻辑误伤。

## 4. 必须始终成立的不变量

1. **认证边界**：页面路由用 `auth="public"` + 控制器内显式判定；匿名访问仓库/详情/作业页必须
   303 到本站 `/team/login?next=...`，不能跳 Odoo 原生 `/web/login`，也不能先渲染再由前端跳转。
2. **权限边界**：仓库与详情读取要求 lab_catalog 读取角色
   （`group_lab_catalog_user` / `group_lab_catalog_manager` / `base.group_system` 任一）；
   已登录但无该角色必须 **403**，不是 200、404 或 500。
3. **作业页边界**：`need='lab'` 的页面只对实验室角色放行；`need='manager'` 只对
   `group_lab_manager` 放行。403 必须渲染 `page_denied`，不得以空页或跳转掩盖。
4. **根别名边界**：关闭 `root_aliases` 时根级别别名必须 404，且只影响别名，不影响 `/team` 规范路径。
5. **写入边界**：页面不直接改库存；所有写操作经 JSON-RPC 调用服务端业务方法，
   由模型层 ACL 与幂等键兜底。UI 隐藏不构成权限控制。
6. **概览边界**：库存概览的器件汇总来自 `search_unified`，仓位/袋数/在库数量来自
   `lab_locations(with_stats=True)`；权限不足的数据区块不渲染，不把供应商库存混入实验室口径。
