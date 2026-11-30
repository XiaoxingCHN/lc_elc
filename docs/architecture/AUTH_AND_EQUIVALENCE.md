# 认证与等效件判定（代码注释引用的设计依据）

> 本文件承载原先写在 `maintenance/tasks/` 里的设计要点。代码注释指向这里，
> 删除历史任务单后这些约束仍需可查。

## 一、EDA 密钥认证（`lab.eda.token`）

代码位置：`server/ubuntu22.04/odoo_addons/lab_eda/tools/eda_token.py`、
`tests/test_eda_token.py`。

### 为什么不用 Odoo 原生 API Key

Odoo 原生 `res.users.apikeys` 做不到「发放权锁在管理员」：普通用户在自己的偏好设置里
**仍能自己生成 Key**（`res_users.py` 的 `check_access_make_key()` 只检查 `_is_internal()`）。
这是原生行为，不改源码改不掉。业务要求 API 发放权必须锁在库存管理员，且每个 Key 权属清楚，
所以自建 `lab.eda.token`。

### 表结构

| 字段 | 类型 | 说明 |
|---|---|---|
| `user_id` | Many2one `res.users`，required | 绑定的 Odoo 用户；出库时 `env.uid` 就是它 |
| `token_hash` | Char，required，index | `sha256(token)`；**明文不落库** |
| `name` | Char | 备注 |
| `active` | Boolean，default True | 吊销开关 |
| `expires_at` | Datetime | 默认发放时 +1 年 |
| `create_uid` / `create_date` | 原生 | 谁发的、何时 |
| `last_used_at` | Datetime | 最近使用，便于清理僵尸 Key |

明文 token 只在生成时显示一次，之后只存哈希；管理员丢失只能重发。

### 权限

```
lab.eda.token   group_lab_manager: read=1, write=1, create=1, unlink=1
lab.eda.token   group_user:        read=1, write=0, create=0, unlink=0
```

ir.rule：`group_lab_manager` 全公司可见（要能替任何人发/吊销）；
其他用户只能看到 `[('user_id', '=', user.id)]`。发放权只在 `group_lab_manager`。

### 格式与校验

- 格式：`eda_` + 32 字节 `secrets.token_urlsafe(32)`，带前缀便于识别与脱敏
- 校验：`sha256(token)` 查表 → 检查 `active` 且未过期 → 取 `user_id`
- 比较用 `hmac.compare_digest`（恒定时间）

### 装饰器行为

```python
def eda_auth(handler):
    @functools.wraps(handler)
    def wrapper(self, *args, **kwargs):
        header = request.httprequest.headers.get('Authorization', '')
        if not header.lower().startswith('bearer '):
            return _error(401, 'MISSING_TOKEN', '请在插件里填写 EDA 密钥。')
        token = header[7:].strip()
        rec = request.env['lab.eda.token'].sudo()._resolve(token)
        if not rec:
            return _error(401, 'INVALID_TOKEN', 'EDA 密钥无效、已过期或已吊销。')
        request.update_env(user=rec.user_id.id)
        rec._touch()
        return handler(self, *args, **kwargs)
    return wrapper
```

`request.update_env(user=...)` 是 Odoo 19 公开 API，`_auth_method_bearer` 自己也这么用。

**调用方注意**：用 `@eda_endpoint(savepoint=False)` 修饰会内部整体重试的方法，
避免外层 savepoint 与内层重试互相干扰。

## 二、BOM 等效件判定规则

代码位置：`server/ubuntu22.04/odoo_addons/lab_catalog/models/lab_catalog_item.py`
的 `equivalents(lines, limit_per_line)`（每行调 `_equivalents_for_code`）；
比对逻辑是纯函数，在 `server/ubuntu22.04/odoo_addons/lab_inventory/tools/equivalent_match.py`
的 `compare()` / `confidence()`。

对每条 BOM 行：

1. 按 C 编号取源器件。**资料库没有这个编号**时，退回用 EDA 给的「值 + 封装」
   去实验室库存找候选（`_equivalents_by_value`）；值或封装缺失则 `basis='none'`、不猜。
2. 源器件没有封装 → `basis='none'`，返回空候选。否则以 `封装 + 同分类（含祖先路径）`
   在 `lab_catalog_item` 里取最多 400 个候选，**排除同 C 编号**。
3. 整批只算一次库存快照（`_live_state()`）；候选必须有 `available > 0`，没库存的不展示。
   参数一次性批量取出，避免 400 个候选变成 N+1 查询。
4. 对每个候选 `compare(source_params, candidate_params)`，返回 `matched / conflicts / hard / compared`：
   - **容值 / 阻值**（`_IDENTITY_KEYS`）：归一化后必须完全一致，否则记为**硬冲突**（`hard=True`）。
   - **耐压 / 工作电压 / 功率**：解析数值比较，候选低于需求或不覆盖需求区间 → 硬冲突。
     工作电压是**区间**，候选必须完整覆盖需求区间，只看下限会让 `2.0V~2.5V` 冒充 `1.71V~3.63V`。
   - **精度 / 介质**：不一致只记软冲突，不置 `hard`。
   - `compared` 记录实际比对过的关键参数个数；为 0 表示无从判定。
5. `confidence()` 的映射：`hard` 或 `compared == 0` → `None`（**直接丢弃**）；
   有软冲突 → `weak`（展示但提示参数有差异）；无冲突 → `strong`。
   唯一例外：源器件本身没有参数可比（`basis='package_category'`）且不 hard 时降级为 `weak`。
6. 按可用量降序，取前 `limit_per_line` 条（上限 20）。

实现复用 `_workflow_overlay()` 拿库位/袋，复用 `param_search.normalize_value()` 做归一化；
控制器只做参数转换。`basis` 取值：`params`（有参数可比）、`package_category`（退化）、`none`（不猜）。
