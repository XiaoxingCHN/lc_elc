# 下版本三端统一演进规格（网页端 × Flutter 客户端 × 嘉立创 EDA 插件）

制定日期：2026-12-17\
起始基线：`main @ 64c122c`（含 2026-12-16 新源码布局未提交工作区）\
现行源清单指针：`maintenance/registry/active-sources.json`\
- `client`: `maintenance/registry/source-client-desktop-dock-20261216.json`（正式 stable `1.4.10+36`）
- `server`: `maintenance/registry/source-server-src-deploy-layout-20261216.json`（`lab_team_web 19.0.1.3.11` / `lab_catalog 19.0.2.0.32` / `lab_workflow 19.0.2.0.10` / `lab_eda 19.0.1.0.6`）
- `eda`: `maintenance/registry/source-eda-layout-final-20261216.json`（`4.6.0`）

> 版本号原则：客户端（`1.5.0+37`）、EDA 插件（`4.7.0` / `5.0.0`）与各 Odoo 模块版本各自独立递增，绝不混用为单一版本号。

---

## 1. 演进目标与主线

围绕实验室硬件研发的完整作业链路，吸收对标调研（PartLab `v1.3.12` 与主站）的高价值交互模式，把三端与 Odoo 后端串成一条无断点主线：

1. **采购入库**：网页端导入立创订单 Excel/CSV → 逐 SKU 预览与 SMT 优先自动补全 → 批量生成两段式**待入库袋** → 批量打标 + 扫码上架。
2. **画图选型**：EDA 插件内查实验室实时库存与避坑/平替笔记 → **一键放置器件到原理图**（窗口折叠 + 画布焦点归还 + Esc 穿透）→ 窗口 `ping/pong` 保活不丢筛选 → 多页原理图严谨扫描与脏设计体检 → **一键从 PCB 同步板图与 BOM**。
3. **备料与焊板**：网页端项目中心 + Flutter 客户端第四页签「项目」统一提供 **2D 交互式 BOM（iBOM）查看器**，点击焊盘 ↔ BOM 行双向高亮，实时联动实验室在库数、库位码、袋追溯码与缺料状态，直达拣货与领料。

---

## 2. 不可违反的业务与设计边界

1. **单一库存权威**：实验室库存以 Odoo `stock.quant` / `stock.move` 为唯一权威；供应商库存绝不混入实验室账面；不引入第二套余额表。
2. **两段式入库与追溯不降级**：订单导入仅生成待入库袋草稿，必须经打印追溯 QR（`LABB:`）与扫码上架确认后才增加正式库存；领用人必须为系统账号，归还必须关联原领用行。
3. **零脚本执行解析 iBOM**：禁止将嘉立创原版 iBOM HTML 直接塞入 `<iframe>` 执行脚本。所有 HTML 解析均以纯静态文本扫描方式提取结构化 JSON 与矢量 SVG，消除 XSS 与单文件体积风险。
4. **公网网关逐条白名单**：任何新增 `/lab/api/*` 或 `/lab/api/eda/*` 路由必须同步更新 `deploy/ubuntu22.04/bore/nginx/bore-public-allowlist.conf.template` 精确 `location =` 规则并通过 `test_p3_gateway_contract.py`；禁止前缀通配。
5. **三端视觉规范**：所有 UI 改动先核对 `docs/design/tokens.json`、`docs/design/PRINCIPLES.md` 与 `docs/design/components.md`（区分 `accent-fill` 与 `accent-ink`、禁止荧光绿配白字、禁止未定义 CSS 变量、禁止原生 `<select>`、弹层 90% 不透明底色、语义色仅四档）。
6. **克制范围**：不做签到积分、对外项目广场社区、通用设备评测库、同城匀料、内置聊天机器人、3D OBJ 渲染（首期专注 2D iBOM）。
7. **生产安全**：本系列任务仅规划本地开发、测试与候选打包；任何生产部署、数据库升级、网关 reload 均须本轮明确授权。

---

## 3. 统一数据结构规格：`ibom_json`（v1）

复用 `src/odoo/addons/lab_workflow/models/lab_project.py` 中 `lab.project.board.ibom_json` 字段，作为插件、网页与 Flutter 三端共享的唯一板图数据结构。

```json
{
  "schema_version": 1,
  "unit": "mm",
  "y_up": true,
  "source": {
    "kind": "eda_ibom_html | eda_pcb_api | web_ibom_html",
    "board_name": "MainBoard",
    "pcb_uuid": "optional-uuid",
    "exported_at": "2026-12-17T08:00:00Z"
  },
  "bounds": { "min_x": 0.0, "min_y": 0.0, "max_x": 80.0, "max_y": 50.0 },
  "outline": [
    [[0.0, 0.0], [80.0, 0.0], [80.0, 50.0], [0.0, 50.0]]
  ],
  "components": [
    {
      "designator": "R1",
      "layer": "top",
      "x": 12.34,
      "y": 23.45,
      "rotation": 90.0,
      "footprint": "R0603",
      "value": "10k",
      "lcsc_code": "C25804",
      "pads": [
        {
          "x": 12.34,
          "y": 24.20,
          "width": 0.9,
          "height": 0.8,
          "shape": "rect | oval | ellipse | polygon",
          "rotation": 90.0,
          "layer": "top | bottom | multi",
          "hole": 0.0,
          "points": [[0.0, 0.0]]
        }
      ]
    }
  ],
  "surfaces": {
    "top_svg": "<svg ...>...</svg>",
    "bottom_svg": "<svg ...>...</svg>"
  }
}
```

### 约束与安全校验

- **体量上限**：序列化 JSON 字节数默认上限 `2 MB`（`2 * 1024 * 1024` B），单板最多 `5,000` 个器件、`50,000` 个焊盘；超限时后端明确报错，禁止静默截断。
- **SVG 白名单清洗**：`surfaces.top_svg` / `bottom_svg` 仅允许 `<svg>`、`<g>`、`<path>`、`<circle>`、`<rect>`、`<polygon>` 及几何/描边/填充属性，拒绝 `<script>`、`<foreignObject>`、`on*` 事件属性、`javascript:`、`href`/`xlink:href` 外链。
- **坐标口径**：所有坐标四舍五入至 `0.0001 mm`（4 位小数），Y 轴向上；顶/底面渲染镜像在各端视图层按当前观测面统一变换。
- **解析源一致性**：嘉立创专业版导出的交互式 BOM HTML 通过扫描 `window.files.bom_merge` 与 `window.files.web` 大括号深度完成静态 `JSON.parse`，绝不 `eval` 或挂入可执行 DOM。

---

## 4. 新增接口与网关白名单总览

所有新增接口须按模块归属分别通过会话鉴权（`auth='user'`）或 EDA Bearer 鉴权（`auth='none'` + `@eda_auth`），并在 `deploy/ubuntu22.04/bore/nginx/bore-public-allowlist.conf.template` 逐条登记精确 `location =`：

| Wave | 路径 | 方法 | 鉴权 | 归属模块 | 用途 |
|---|---|---|---|---|---|
| 2A | `/lab/api/projects/board/ibom_save` | POST (JSON-RPC) | `auth='user'` | `lab_workflow` | 网页/客户端保存子板 `ibom_json`（含 schema 与 SVG 清洗校验） |
| 2A | `/lab/api/projects/board/ibom_get` | POST (JSON-RPC) | `auth='user'` | `lab_workflow` | 网页/客户端拉取子板 `ibom_json` + 器件实时库存/库位/袋/缺料联查 |
| 2A | `/lab/api/eda/projects/board/ibom_save` | POST (JSON-RPC) | `@eda_auth` | `lab_eda` | EDA 插件上传「从 PCB 同步」提取的 `ibom_json`（可选附带空板 BOM 导入） |
| 2A | `/lab/api/eda/projects/board/ibom_get` | POST (JSON-RPC) | `@eda_auth` | `lab_eda` | EDA 插件查询子板 iBOM 摘要与同步时间戳 |
| 3A | `/lab/api/inventory/pending/import_preview` | POST (JSON-RPC) | `auth='user'` | `lab_workflow` | 预览立创订单解析结果与本地档案/SMT 匹配状态（只读，不写库） |
| 3A | `/lab/api/inventory/pending/import_commit` | POST (JSON-RPC) | `auth='user'` | `lab_workflow` | 按确认结果与幂等键批量创建两段式待入库袋草稿 |
| 3B | `/lab/api/inventory/threshold_set` | POST (JSON-RPC) | `auth='user'` | `lab_workflow` | 设置单件低库存阈值或全局默认阈值（仅库存管理员） |
| 3B | `/lab/api/export/inventory.csv` | GET | `auth='user'` | `lab_team_web` | 导出实验室在库/器件清单 CSV（只读） |
| 3B | `/lab/api/export/project_shortage.csv` | GET | `auth='user'` | `lab_team_web` | 导出指定项目缺料采购单 CSV（只读） |
| 3B | `/lab/api/export/history.csv` | GET | `auth='user'` | `lab_team_web` | 导出筛选范围内的作业流水 CSV（只读） |
| 4 | `/lab/api/catalog/notes/list` | POST (JSON-RPC) | `auth='user'` | `lab_catalog` | 查询器件团队笔记（避坑/平替/资料） |
| 4 | `/lab/api/catalog/notes/create` | POST (JSON-RPC) | `auth='user'` | `lab_catalog` | 新增器件团队笔记 |
| 4 | `/lab/api/catalog/notes/archive` | POST (JSON-RPC) | `auth='user'` | `lab_catalog` | 归档/撤回自己或管理员指定的笔记 |
| 4 | `/lab/api/eda/catalog/notes/list` | POST (JSON-RPC) | `@eda_auth` | `lab_eda` | EDA 插件只读拉取器件笔记 |

---

## 5. 任务书索引与执行依赖

| 序号 | Wave | 任务书 | 涉及目录 | 状态 | 前置依赖 |
|---|---|---|---|---|---|
| 1 | Wave 1 | [EDA 插件一键放件、窗口保活与多页扫描](../../maintenance/tasks/2026-12-17-eda-placement-keepalive-scan.md) | `src/jlc-eda/` | `ready-for-agent` | 无（可立即开工） |
| 2 | Wave 2A | [后端 iBOM 结构化契约、读写接口与网关白名单](../../maintenance/tasks/2026-12-17-backend-ibom-contract-and-gateway.md) | `src/odoo/addons/lab_workflow/`、`lab_eda/`、`deploy/ubuntu22.04/bore/` | `ready-for-agent` | 无（可与 Wave 1 并行） |
| 3 | Wave 2B | [EDA 插件从 PCB 同步板图与 iBOM 解析](../../maintenance/tasks/2026-12-17-eda-pcb-ibom-sync.md) | `src/jlc-eda/` | `ready-for-agent` | 依赖 任务 1、任务 2 |
| 4 | Wave 2C | [网页端 2D 交互式 BOM（iBOM）查看器与上传](../../maintenance/tasks/2026-12-17-web-ibom-2d-viewer.md) | `src/odoo/addons/lab_team_web/` | `ready-for-agent` | 依赖 任务 2 |
| 5 | Wave 2D | [Flutter 客户端项目页签与原生 2D iBOM 查看器](../../maintenance/tasks/2026-12-17-flutter-projects-and-ibom-2d.md) | `src/flutter/` | `ready-for-agent` | 依赖 任务 2 |
| 6 | Wave 3A | [网页端立创订单批量导入预演与待入库袋生成](../../maintenance/tasks/2026-12-17-web-lcsc-order-import-pending.md) | `src/odoo/addons/lab_workflow/`、`lab_team_web/`、`deploy/ubuntu22.04/bore/` | `ready-for-agent` | 无（可独立推进） |
| 7 | Wave 3B | [三端低库存预警工作台与网页只读 CSV 导出](../../maintenance/tasks/2026-12-17-tri-platform-low-stock-and-export.md) | `lab_workflow/`、`lab_team_web/`、`src/flutter/`、`deploy/ubuntu22.04/bore/` | `needs-info` | 需确认默认阈值（`0` 或 `5`） |
| 8 | Wave 4 | [器件团队笔记、BOM 替代料/自备件与网页体验收口](../../maintenance/tasks/2026-12-17-tri-platform-notes-alternates-ux.md) | `lab_catalog/`、`lab_workflow/`、`lab_team_web/`、`lab_eda/`、`src/flutter/`、`src/jlc-eda/`、`deploy/ubuntu22.04/bore/` | `needs-info` | 需确认自备件口径；依赖前序基础 |

---

## 6. 全量校验与发布准入门槛

任意 Wave 合入前必须满足：
1. `python tools/repo_check.py` 通过（0 error）；
2. `python tools/generate_routes.py --check` 通过；
3. `python -m unittest discover -s maintenance/checks -v` 通过；
4. 对应组件单测与契约测试全部非零通过（无法在无 Odoo/无 EDA 宿主环境下运行的项显式标 `blocked` / `skipped`，严禁冒充 PASS）；
5. 更新 `maintenance/registry/components.json`，按 `tools/release.py snapshot --component <id> --activate` 冻结新源清单，严禁改写历史 manifest 与历史成品。
