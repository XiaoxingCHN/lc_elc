# -*- coding: utf-8 -*-
"""从 app-graph.json 生成 Flutter 客户端的关系图（单文件、离线、无外链）。

用法（仓库根目录）：
    python docs/design/generate_app_graph.py

为什么是「关系图」而不是上一版的卡片清单：清单要人逐张读，图能一眼看出
「谁跳到谁、谁被谁依赖、谁不能碰」。所以这一版只画关系，细节留在
app-logic.html 与 app-refactor-seams.md 里。

三条硬约束：
  1. 不引用任何外链资源（无 CDN、无字体、无脚本库）——内网机器也要能打开。
  2. 节点位置由脚本算好写进 SVG，不靠浏览器里的 JS 布局——所以图片可以
     直接另存、打印、贴进文档。
  3. 图例与颜色遵循 docs/design/tokens.json：荧光绿只做填充或文字强调，
     绝不用白字压在荧光绿上。
"""
import html
import io
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'maps')
os.makedirs(OUT, exist_ok=True)

CSS = """
:root{
  --bg:#070809; --bg-soft:#0b0d10; --panel:#111418; --panel-2:#161a20;
  --text:#f2f4ee; --muted:#9aa199; --line:rgba(242,244,238,.12);
  --line-strong:rgba(242,244,238,.26);
  --lime-ink:#c9ff3f; --lime-soft:rgba(201,255,63,.14);
  --red:#ff4b3e; --gold:#d9b46a; --success:#7fe7b0; --cyan:#4fd1c5;
  --radius-sm:10px; --radius-md:14px;
}
*{box-sizing:border-box}
html,body{margin:0;background:var(--bg);color:var(--text)}
body{font-family:"HarmonyOS Sans SC","PingFang SC","Microsoft YaHei",system-ui,sans-serif;
  font-size:14px;line-height:1.6;-webkit-font-smoothing:antialiased}
.wrap{max-width:1680px;margin:0 auto;padding:28px 24px 72px}
header{margin-bottom:22px}
h1{margin:0;font-size:26px;font-weight:700;letter-spacing:.02em}
h1 .v{color:var(--lime-ink);font-weight:500;font-size:14px;margin-left:10px}
.sub{margin:8px 0 0;color:var(--muted);font-size:13px;max-width:1180px}
.sub b{color:var(--text)}
.kpis{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}
.kpi{border:1px solid var(--line);border-radius:var(--radius-sm);padding:7px 13px;
  background:var(--panel);font-size:12.5px;color:var(--muted)}
.kpi b{color:var(--text);font-size:16px;font-weight:650;margin-right:6px}
h2{margin:34px 0 12px;font-size:17px;font-weight:650;letter-spacing:.03em;
  padding-bottom:8px;border-bottom:1px solid var(--line)}
h2 .n{color:var(--muted);font-weight:400;font-size:13px;margin-left:8px}
.note{border:1px solid rgba(217,180,106,.3);border-radius:var(--radius-sm);
  background:rgba(217,180,106,.06);padding:10px 13px;font-size:12.5px;color:var(--muted);
  margin:0 0 14px}
.note b{color:var(--gold)}
.danger{border-color:rgba(255,75,62,.34);background:rgba(255,75,62,.05)}
.danger b{color:var(--red)}
figure{margin:0 0 8px;border:1px solid var(--line);border-radius:var(--radius-md);
  background:var(--bg-soft);overflow-x:auto}
/* Scale down to fit, but never below a legible size: at 390px a 1634px-wide
   graph scaled to fit becomes 156px tall and unreadable. Below the floor the
   figure scrolls sideways instead, which is what overflow-x is for. */
figure svg{display:block;max-width:100%;height:auto;min-width:760px}
figcaption{padding:10px 16px;border-top:1px solid var(--line);color:var(--muted);
  font-size:12.5px}
.legend{display:flex;gap:16px;flex-wrap:wrap;padding:12px 16px;border-bottom:1px solid var(--line);
  font-size:12px;color:var(--muted);background:var(--panel)}
.legend span{display:flex;align-items:center;gap:6px}
.legend i{display:inline-block;flex:0 0 auto}
.legend .sw{width:26px;height:0;border-top-width:2px;border-top-style:solid}
.legend .box{width:12px;height:12px;border-radius:3px;border:1px solid var(--line-strong)}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(430px,100%),1fr));gap:14px}
.card{border:1px solid var(--line);border-radius:var(--radius-md);background:var(--panel);
  padding:14px 16px;display:flex;flex-direction:column;gap:8px;min-width:0}
.card h3{margin:0;font-size:14.5px;font-weight:650;display:flex;gap:8px;
  align-items:baseline;flex-wrap:wrap;overflow-wrap:anywhere}
.card h3 .id{font-family:"Cascadia Mono",Consolas,monospace;font-size:11px;
  color:var(--muted);font-weight:400}
.badge{border:1px solid var(--line-strong);border-radius:999px;padding:0 8px;
  font-size:11px;color:var(--muted);background:var(--panel-2);white-space:nowrap}
.badge.shell{border-color:rgba(79,209,197,.4);color:var(--cyan)}
.badge.op{border-color:rgba(217,180,106,.4);color:var(--gold)}
.badge.auth{border-color:rgba(127,231,176,.4);color:var(--success)}
.badge.off{border-color:rgba(242,244,238,.3);color:var(--muted)}
.badge.hot{border-color:rgba(255,75,62,.45);color:var(--red)}
.purpose{margin:0;color:var(--muted);font-size:12.5px}
.kv{display:flex;gap:8px;align-items:baseline;font-size:12.5px;min-width:0}
.kv .k{flex:0 0 54px;color:var(--muted);font-size:11.5px;letter-spacing:.04em}
.kv .v{flex:1 1 0;min-width:0;display:flex;flex-wrap:wrap;gap:4px}
.tag{border:1px solid var(--line-strong);border-radius:7px;padding:1px 8px;
  font-size:11.5px;color:var(--text);background:var(--panel-2);
  max-width:100%;overflow-wrap:anywhere}
.tag.out{border-color:rgba(79,209,197,.4);color:var(--cyan)}
.tag.in{border-color:rgba(201,255,63,.35);color:var(--lime-ink)}
.tag.hot{border-color:rgba(255,75,62,.45);color:var(--red)}
.src{font-family:"Cascadia Mono",Consolas,monospace;font-size:10.5px;color:var(--muted);
  overflow-wrap:anywhere;opacity:.85}
.foot{margin-top:40px;padding-top:14px;border-top:1px solid var(--line);
  color:var(--muted);font-size:12px}
@media (max-width:560px){
  .wrap{padding:18px 12px 48px}
  h1{font-size:20px}
  .kv .k{flex-basis:46px}
}
"""

NODE_W = 168
NODE_H = 56


def esc(s):
    return html.escape(str(s if s is not None else ''), quote=True)


def truncate(s, n):
    s = str(s or '')
    return s if len(s) <= n else s[:n - 1] + '…'


def text_width(s, size):
    """Rough rendered width. CJK glyphs are full-width; ASCII is about 0.58em.

    Estimating every glyph at one width made the label boxes too narrow, so the
    collision check passed while the real text still overlapped.
    """
    w = 0.0
    for ch in str(s or ''):
        o = ord(ch)
        if o > 0x2E7F:          # CJK and full-width punctuation
            w += size * 1.0
        elif ch == ' ':
            w += size * 0.30
        else:
            w += size * 0.58
    return w


# --------------------------------------------------------------------------
# layered layout (Sugiyama-lite): longest-path layering, barycentre ordering,
# then straight x positions. Deterministic, no randomness.
# --------------------------------------------------------------------------

def layer_nodes(nodes, edges):
    """Longest-path layering over the DAG formed by `edges` (src -> dst)."""
    ids = [n['id'] for n in nodes]
    idx = {nid: i for i, nid in enumerate(ids)}
    succ = {nid: [] for nid in ids}
    indeg = {nid: 0 for nid in ids}
    for e in edges:
        a, b = e['from'], e['to']
        if a in idx and b in idx and a != b:
            succ[a].append(b)
            indeg[b] += 1

    layer = {nid: 0 for nid in ids}
    # Kahn topological order; a back edge (cycle) simply never raises indeg to 0
    queue = [nid for nid in ids if indeg[nid] == 0]
    seen = set()
    order = []
    while queue:
        n = queue.pop(0)
        if n in seen:
            continue
        seen.add(n)
        order.append(n)
        for m in succ[n]:
            layer[m] = max(layer[m], layer[n] + 1)
            indeg[m] -= 1
            if indeg[m] == 0:
                queue.append(m)
    # anything left is in a cycle: place it after its deepest predecessor
    for nid in ids:
        if nid not in seen:
            best = 0
            for e in edges:
                if e['to'] == nid and e['from'] in layer:
                    best = max(best, layer[e['from']] + 1)
            layer[nid] = best
    return layer, order


def order_rows(rows, edges, iterations=6):
    """Barycentre ordering to reduce edge crossings, per layer."""
    ids = {nid for row in rows for nid in row}
    up = {nid: [] for nid in ids}
    down = {nid: [] for nid in ids}
    for e in edges:
        a, b = e['from'], e['to']
        if a in ids and b in ids:
            down[a].append(b)
            up[b].append(a)

    pos = {}
    for row in rows:
        for i, nid in enumerate(row):
            pos[nid] = i

    for _ in range(iterations):
        for row in rows[1:]:
            row.sort(key=lambda n: (sum(pos[p] for p in up[n]) / len(up[n])
                                   if up[n] else pos[n], pos[n]))
            for i, nid in enumerate(row):
                pos[nid] = i
        for row in reversed(rows[:-1]):
            row.sort(key=lambda n: (sum(pos[s] for s in down[n]) / len(down[n])
                                    if down[n] else pos[n], pos[n]))
            for i, nid in enumerate(row):
                pos[nid] = i
    return rows


def layout(nodes, edges, col_gap=34, row_gap=92, pad_x=26, pad_y=26,
           max_cols=0):
    """Return ({id: (x, y)}, width, height, rows) with rows stacked top to bottom.

    `max_cols` wraps a layer wider than that into several physical rows. Without
    it a layer of 30 nodes becomes one 6040px row, which is unreadable and
    defeats the point of a graph.
    """
    # A node may carry an explicit `layer`. When every node has one, trust it:
    # the four shell sections link to each other in a cycle, so inferred
    # longest-path layering chains them into four separate single-node rows
    # instead of the side-by-side row they really are.
    if nodes and all('layer' in n for n in nodes):
        layer = dict((n['id'], n['layer']) for n in nodes)
    else:
        layer, _ = layer_nodes(nodes, edges)
    by_layer = {}
    for n in nodes:
        by_layer.setdefault(layer[n['id']], []).append(n['id'])
    rows = [by_layer[k] for k in sorted(by_layer)]
    rows = order_rows(rows, edges)

    if max_cols and max_cols > 0:
        wrapped = []
        for row in rows:
            if len(row) <= max_cols:
                wrapped.append(row)
            else:
                for i in range(0, len(row), max_cols):
                    wrapped.append(row[i:i + max_cols])
        rows = wrapped

    widest = max(len(r) for r in rows) if rows else 1
    inner = widest * NODE_W + (widest - 1) * col_gap
    width = inner + pad_x * 2
    height = len(rows) * NODE_H + (len(rows) - 1) * row_gap + pad_y * 2

    pos = {}
    for r, row in enumerate(rows):
        row_w = len(row) * NODE_W + (len(row) - 1) * col_gap
        x0 = (width - row_w) / 2.0
        for c, nid in enumerate(row):
            pos[nid] = (x0 + c * (NODE_W + col_gap), pad_y + r * (NODE_H + row_gap))
    return pos, width, height, rows


# --------------------------------------------------------------------------
# SVG drawing
# --------------------------------------------------------------------------

EDGE_STYLE = {
    # kind -> (stroke colour, dash, width, label colour, opacity)
    'push':     ('#4fd1c5', '',      1.7, '#4fd1c5', '.9'),
    'replace':  ('#ff4b3e', '6 3',   1.7, '#ff4b3e', '.95'),
    'go':       ('#7fe7b0', '',      1.7, '#7fe7b0', '.9'),
    'redirect': ('#9aa199', '5 4',   1.4, '#9aa199', '.7'),
    'offline':  ('#d9b46a', '3 4',   1.6, '#d9b46a', '.9'),
    # 20 of these form a full 4x4 mesh between the shell sections. They are
    # real, but drawn at full weight they drown the edges that matter.
    'shell':    ('#c9ff3f', '',      1.1, '#c9ff3f', '.3'),
    'dead':     ('#ff4b3e', '2 4',   1.3, '#ff4b3e', '.6'),
    'compat':   ('#9aa199', '2 5',   1.2, '#9aa199', '.6'),
    # non-navigation graphs
    'watch':    ('#4fd1c5', '',      1.4, '#4fd1c5', '.8'),
    'read':     ('#9aa199', '4 4',   1.2, '#9aa199', '.6'),
    'listen':   ('#d9b46a', '',      1.4, '#d9b46a', '.8'),
    'select':   ('#7fe7b0', '3 3',   1.3, '#7fe7b0', '.7'),
    'uses':     ('#9aa199', '',      1.1, '#9aa199', '.6'),
    'depends':  ('#4fd1c5', '',      1.3, '#4fd1c5', '.55'),
}

GROUP_FILL = {
    'auth':   '#12241d',
    'shell':  '#101c22',
    'op':     '#211c12',
    'offline': '#1a1a1a',
    'aux':    '#111418',
    'data':   '#161a20',
    'design': '#161a20',
    'widget': '#111418',
}
GROUP_STROKE = {
    'auth':   '#7fe7b0',
    'shell':  '#4fd1c5',
    'op':     '#d9b46a',
    'offline': '#9aa199',
    'aux':    '#9aa199',
    'data':   '#4fd1c5',
    'design': '#c9ff3f',
    'widget': '#9aa199',
}


def path_for(p0, p1, curved=True):
    """Vertical-first bezier from the bottom of p0 to the top of p1.

    Same-row pairs cannot use that: both ends are at the same y, so the curve
    would be a zero-height line hidden behind the nodes. They get a loop that
    leaves the bottom of the source, dips into the gap and enters the top of
    the target from below.
    """
    if abs(p0[1] - p1[1]) < 1:
        x0, y0 = p0[0] + NODE_W / 2.0, p0[1] + NODE_H
        x1, y1 = p1[0] + NODE_W / 2.0, p1[1] + NODE_H
        dip = 34
        return 'M %0.1f %0.1f C %0.1f %0.1f %0.1f %0.1f %0.1f %0.1f' % (
            x0, y0, x0, y0 + dip, x1, y1 + dip, x1, y1)

    x0, y0 = p0[0] + NODE_W / 2.0, p0[1] + NODE_H
    x1, y1 = p1[0] + NODE_W / 2.0, p1[1]
    if not curved:
        return 'M %0.1f %0.1f L %0.1f %0.1f' % (x0, y0, x1, y1)
    dy = (y1 - y0) * 0.5
    return 'M %0.1f %0.1f C %0.1f %0.1f %0.1f %0.1f %0.1f %0.1f' % (
        x0, y0, x0, y0 + dy, x1, y1 - dy, x1, y1)


def draw_graph(nodes, edges, title, marker_prefix, label_edges=True,
               col_gap=34, row_gap=92, max_labels=60, max_cols=0,
               node_w=NODE_W, title_chars=12):
    """Render one graph as an <svg> string. Returns (svg, width, height, rows).

    `node_w` / `title_chars` widen the box for graphs whose names are long
    identifiers rather than short Chinese titles.
    """
    global NODE_W
    saved_w = NODE_W
    NODE_W = node_w
    try:
        return _draw_graph(nodes, edges, title, marker_prefix, label_edges,
                           col_gap, row_gap, max_labels, max_cols, title_chars)
    finally:
        NODE_W = saved_w


def _draw_graph(nodes, edges, title, marker_prefix, label_edges,
                col_gap, row_gap, max_labels, max_cols, title_chars):
    pos, w, h, rows = layout(nodes, edges, col_gap=col_gap, row_gap=row_gap,
                             max_cols=max_cols)

    # which row each node landed on, so a label can be placed only where there
    # is a free gap to put it
    row_of = {}
    for r, row in enumerate(rows):
        for nid in row:
            row_of[nid] = r

    out = []
    out.append('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" '
               'width="%d" height="%d" role="img" aria-label="%s">'
               % (w, h, w, h, esc(title)))
    out.append('<defs>')
    for kind, (col, _dash, _wd, _lc, _op) in EDGE_STYLE.items():
        out.append('<marker id="%s-%s" viewBox="0 0 10 10" refX="9" refY="5" '
                   'markerWidth="7" markerHeight="7" orient="auto-start-reverse">'
                   '<path d="M 0 0 L 10 5 L 0 10 z" fill="%s"/></marker>'
                   % (marker_prefix, kind, col))
    out.append('</defs>')
    out.append('<rect x="0" y="0" width="%d" height="%d" fill="#0b0d10"/>' % (w, h))

    # edges first so nodes paint over them
    # Seed the collision set with every node box, so a label can never be
    # placed on top of a node in the row below or above.
    placed = [(x, y, x + NODE_W, y + NODE_H) for (x, y) in pos.values()]
    labelled = 0
    for e in edges:
        if e['from'] not in pos or e['to'] not in pos:
            continue
        kind = e.get('kind', 'uses')
        col, dash, wd, lcol, op = EDGE_STYLE.get(kind, EDGE_STYLE['uses'])
        d = path_for(pos[e['from']], pos[e['to']])
        dash_attr = ' stroke-dasharray="%s"' % dash if dash else ''
        out.append('<path d="%s" fill="none" stroke="%s" stroke-width="%.1f"%s '
                   'marker-end="url(#%s-%s)" opacity="%s">'
                   '<title>%s → %s · %s</title></path>'
                   % (d, col, wd, dash_attr, marker_prefix, kind, op,
                      esc(e['from']), esc(e['to']), esc(e.get('trigger') or kind)))
        if not label_edges or labelled >= max_labels or not e.get('trigger'):
            continue
        # Shell edges are 20 near-identical "分区切换器选「X」" labels; the
        # legend already says what a shell edge is, and the per-screen cards
        # below list every one of them. Labelling them only adds noise.
        if kind == 'shell':
            continue
        # Only label an edge that spans exactly one row: its midpoint sits in
        # the free gap between two rows. A longer edge's midpoint lands on top
        # of whatever node happens to sit in the middle row.
        span = abs(row_of.get(e['from'], -9) - row_of.get(e['to'], -9))
        if span != 1:
            continue
        x0, y0 = pos[e['from']][0] + NODE_W / 2.0, pos[e['from']][1] + NODE_H
        x1, y1 = pos[e['to']][0] + NODE_W / 2.0, pos[e['to']][1]
        mx, my = (x0 + x1) / 2.0, (y0 + y1) / 2.0
        txt = truncate(e['trigger'], 12)
        tw = text_width(txt, 10.5) + 14
        th = 18

        # Slide the label along the gap until it stops colliding with one
        # already placed. Converging edges all want the same midpoint, which
        # is how 29 labels produced 42 overlaps.
        best = None
        for dy in (0, -20, 20, -40, 40, -60, 60, -80, 80):
            cy = my + dy
            box = (mx - tw / 2.0, cy - 13, mx + tw / 2.0, cy + 5)
            if box[0] < 2 or box[2] > w - 2:
                continue
            hit = False
            for q in placed:
                if (box[0] < q[2] and q[0] < box[2]
                        and box[1] < q[3] and q[1] < box[3]):
                    hit = True
                    break
            if not hit:
                best = (box, cy)
                break
        if best is None:
            continue          # no room: the <title> tooltip still explains it
        box, cy = best
        placed.append(box)
        out.append('<rect x="%.1f" y="%.1f" width="%.1f" height="%d" rx="4" '
                   'fill="#0b0d10" opacity=".94"/>'
                   % (box[0], box[1], tw, th))
        out.append('<text x="%.1f" y="%.1f" text-anchor="middle" '
                   'font-size="10.5" fill="%s" font-family="HarmonyOS Sans SC,'
                   'PingFang SC,Microsoft YaHei,sans-serif">%s</text>'
                   % (mx, cy, lcol, esc(txt)))
        labelled += 1

    # nodes
    for n in nodes:
        if n['id'] not in pos:
            continue
        x, y = pos[n['id']]
        g = n.get('group', 'aux')
        fill = GROUP_FILL.get(g, '#111418')
        stroke = GROUP_STROKE.get(g, '#9aa199')
        sw = 2.0 if n.get('hot') else 1.2
        if n.get('hot'):
            stroke = '#ff4b3e'
        out.append('<g>')
        out.append('<title>%s\n%s</title>' % (esc(n.get('title')), esc(n.get('file') or '')))
        out.append('<rect x="%.1f" y="%.1f" width="%d" height="%d" rx="9" '
                   'fill="%s" stroke="%s" stroke-width="%.1f"/>'
                   % (x, y, NODE_W, NODE_H, fill, stroke, sw))
        out.append('<text x="%.1f" y="%.1f" font-size="12.5" font-weight="650" '
                   'fill="#f2f4ee" font-family="HarmonyOS Sans SC,PingFang SC,'
                   'Microsoft YaHei,sans-serif">%s</text>'
                   % (x + 10, y + 22, esc(truncate(n.get('title'), title_chars))))
        sub = n.get('route') or n.get('file') or ''
        out.append('<text x="%.1f" y="%.1f" font-size="10" fill="#9aa199" '
                   'font-family="Cascadia Mono,Consolas,monospace">%s</text>'
                   % (x + 10, y + 40, esc(truncate(sub, 24))))
        out.append('</g>')

    out.append('</svg>')
    return '\n'.join(out), w, h, rows


def legend_html(kinds, node_groups):
    out = ['<div class="legend">']
    for kind, label in kinds:
        col, dash, _wd, _lc, _op = EDGE_STYLE.get(kind, EDGE_STYLE['uses'])
        da = 'border-top-style:dashed' if dash else 'border-top-style:solid'
        out.append('<span><i class="sw" style="border-top-color:%s;%s"></i>%s</span>'
                   % (col, da, esc(label)))
    for g, label in node_groups:
        out.append('<span><i class="box" style="background:%s;border-color:%s"></i>%s</span>'
                   % (GROUP_FILL.get(g, '#111418'), GROUP_STROKE.get(g, '#9aa199'), esc(label)))
    out.append('</div>')
    return ''.join(out)


def build():
    data = json.load(io.open(os.path.join(HERE, 'app-graph.json'), encoding='utf-8'))
    meta = data.get('meta') or {}
    screens = data.get('screens') or []
    providers = data.get('providers') or []
    widgets = data.get('widgets') or []
    nav = data.get('navEdges') or []
    sp = data.get('screenProviders') or []
    sw = data.get('screenWidgets') or []
    pd = data.get('providerDeps') or []
    pw = data.get('providerWriters') or []

    p = []
    p.append('<!doctype html><html lang="zh-Hans"><head><meta charset="utf-8">')
    p.append('<meta name="viewport" content="width=device-width,initial-scale=1">')
    p.append('<title>力创库存系统 · Flutter 客户端 UI 关系图</title>')
    p.append('<style>%s</style></head><body><div class="wrap">' % CSS)

    p.append('<header><h1>Flutter 客户端 UI 关系图'
             '<span class="v">%s</span></h1>' % esc(meta.get('version', '')))
    p.append('<p class="sub">上一版是按界面列的卡片清单——要逐张读才看得懂。'
             '这一版只画<b>关系</b>：谁跳到谁、谁被谁依赖、哪个节点碰不得。'
             '节点位置由脚本算好写死在 SVG 里，所以这张图可以直接另存、打印、贴进文档。'
             '细节（分支、动作、接缝全文）仍在 <code>app-logic.html</code> 与 '
             '<code>app-refactor-seams.md</code>。</p>')
    p.append('<div class="kpis">')
    for label, n in (('界面', len(screens)), ('跳转', len(nav)),
                     ('数据源', len(providers)), ('共享组件', len(widgets)),
                     ('界面→数据源', len(sp)), ('界面→组件', len(sw)),
                     ('数据源依赖', len(pd)), ('写入点', len(pw))):
        p.append('<div class="kpi"><b>%d</b>%s</div>' % (n, label))
    p.append('</div></header>')

    # ---- graph 1: navigation ------------------------------------------------
    p.append('<h2>一、跳转关系图<span class="n">用户从哪个界面能到哪个界面 · %d 条边</span></h2>'
             % len(nav))
    p.append('<div class="note">箭头方向 = 用户前进的方向。'
             '<b>实线</b>是 push（保留返回栈），<b>虚线</b>是 go / redirect（替换整栈）。'
             '<b>红框节点</b>是「改 UI 时最容易出事」的地方。'
             '鼠标停在任意箭头或节点上有说明；手机上长按。'
             '<br><b>⚠ 一处真实缺陷</b>：登录成功后有两个写者抢落点——'
             '<code>app_router.dart:63</code> 去 <code>/stock</code>，'
             '<code>login_screen.dart:364</code> 去 <code>/catalog</code>，'
             '两处注释自相矛盾。哪条生效取决于谁先跑，大改前必须先定一个。</div>')
    svg, w, h, rows = draw_graph(screens, nav, '客户端跳转关系图', 'nav')
    p.append('<figure>')
    p.append(legend_html([
        ('push', 'push · 压栈返回'),
        ('replace', 'pushReplacement · 先弹再压'),
        ('go', 'go · 替换整栈'),
        ('redirect', 'redirect · 路由守卫'),
        ('shell', 'shell · 底部/顶部分区切换'),
        ('offline', 'offline · 仅离线只读'),
        ('compat', 'compat · 旧路径兼容'),
    ], [('auth', '登录/启动'), ('shell', '四大分区'), ('op', '全屏操作页'),
        ('offline', '离线只读'), ('aux', '辅助')]))
    p.append(svg)
    p.append('<figcaption>自上而下：启动与登录 → 四大分区（壳层）→ 全屏操作页。'
             '同一层的节点之间没有前后依赖，箭头只从上往下或平级弧线。</figcaption>')
    p.append('</figure>')

    # ---- per-screen card: what each screen leads to / depends on ------------
    out_edges = {}
    in_edges = {}
    for e in nav:
        out_edges.setdefault(e['from'], []).append(e)
        in_edges.setdefault(e['to'], []).append(e)
    prov_by_screen = {}
    for e in sp:
        prov_by_screen.setdefault(e['screen'], []).append(e)
    wid_by_screen = {}
    for e in sw:
        wid_by_screen.setdefault(e['screen'], []).append(e)

    p.append('<h2>二、逐个界面看关系<span class="n">出边 / 入边 / 依赖</span></h2>')
    p.append('<div class="cards">')
    order = [s for s in screens if s.get('group') in ('auth', 'shell', 'op', 'offline')]
    for s in order:
        sid = s['id']
        p.append('<div class="card">')
        p.append('<h3>%s<span class="id">%s</span></h3>'
                 % (esc(s.get('title')), esc(s.get('route') or '')))
        p.append('<div>')
        for g, lab in (('auth', '启动/登录'), ('shell', '壳层分区'),
                       ('op', '全屏操作页'), ('offline', '离线只读'), ('aux', '辅助')):
            if s.get('group') == g:
                p.append('<span class="badge %s">%s</span> ' % (g, lab))
        if s.get('hot'):
            p.append('<span class="badge hot">%s</span>' % esc(s.get('hotReason') or '高危'))
        p.append('</div>')
        if s.get('purpose'):
            p.append('<p class="purpose">%s</p>' % esc(s['purpose']))
        outs = out_edges.get(sid) or []
        ins = in_edges.get(sid) or []
        if outs:
            p.append('<div class="kv"><span class="k">能去哪</span><span class="v">%s</span></div>'
                     % ''.join('<span class="tag out">%s</span>'
                               % esc('%s · %s' % (e['to'], truncate(e.get('trigger'), 22)))
                               for e in outs))
        if ins:
            p.append('<div class="kv"><span class="k">从哪来</span><span class="v">%s</span></div>'
                     % ''.join('<span class="tag in">%s</span>'
                               % esc('%s · %s' % (e['from'], truncate(e.get('trigger'), 22)))
                               for e in ins))
        ps = prov_by_screen.get(sid) or []
        if ps:
            p.append('<div class="kv"><span class="k">数据源</span><span class="v">%s</span></div>'
                     % ''.join('<span class="tag%s">%s</span>'
                               % (' hot' if e.get('hot') else '', esc(e['provider']))
                               for e in ps))
        ws = wid_by_screen.get(sid) or []
        if ws:
            p.append('<div class="kv"><span class="k">组件</span><span class="v">%s</span></div>'
                     % ''.join('<span class="tag">%s</span>' % esc(e['widget']) for e in ws))
        if s.get('file'):
            p.append('<div class="src">%s</div>' % esc(s['file']))
        p.append('</div>')
    p.append('</div>')

    # ---- graph 2: the critical data subgraph --------------------------------
    core_nodes = data.get('coreNodes') or []
    core_edges = data.get('coreEdges') or []
    if core_nodes:
        p.append('<h2>三、不能动的数据契约'
                 '<span class="n">%d 个节点 · %d 条边（全量 %d 个数据源画出来是一团乱麻）</span></h2>'
                 % (len(core_nodes), len(core_edges), len(providers)))
        p.append('<div class="note danger"><b>这一张是「不能动」的清单。</b>'
                 'UI 可以整体重做，但下面这些连线是业务契约。'
                 '只画两条链：<b>会话作用域链</b>（一个根，所有业务 provider 都挂在它下面，'
                 '改它会重建 API 客户端、轮换请求令牌、切换缓存目录）'
                 '和<b>刷新总线</b>（<code>dataRevisionProvider</code>，'
                 '9 个依赖者、7 个写入点）。'
                 '任何一条被「新界面自己缓存了一份」打断，'
                 '后果是重复建袋 / 未登录看到库存 / 写完库存不刷新。</div>')
        svg2, w2, h2, rows2 = draw_graph(core_nodes, core_edges, '数据契约关系图',
                                         'dep', label_edges=False, col_gap=18,
                                         row_gap=70, max_cols=5, node_w=318,
                                         title_chars=38)
        p.append('<figure>')
        p.append(legend_html([('depends', '依赖（ref.watch / read）'),
                              ('watch', '写入（bump）')],
                             [('data', '数据源'), ('op', '界面（直接写总线）')]))
        p.append(svg2)
        p.append('<figcaption>箭头指向<b>被依赖</b>的那一端，所以'
                 '<code>effectiveSessionScopeProvider</code> 和 '
                 '<code>dataRevisionProvider</code> 是两个汇聚点——'
                 '它们各被 27 和 10 条边指向，是全仓最不能碰的两个 provider。</figcaption>')
        p.append('</figure>')

    # ---- graph 3: shared widgets -------------------------------------------
    if widgets and sw:
        p.append('<h2>四、共享组件被谁用<span class="n">%d 个组件 · %d 处使用</span></h2>'
                 % (len(widgets), len(sw)))
        used = {}
        for e in sw:
            used.setdefault(e['widget'], []).append(e['screen'])
        rows_html = []
        for wgt in sorted(widgets, key=lambda x: -len(used.get(x['id'], []))):
            users = used.get(wgt['id']) or []
            rows_html.append(
                '<tr><td class="wn">%s</td><td class="wc">%d</td>'
                '<td class="wl">%s</td><td class="wf">%s</td></tr>'
                % (esc(wgt.get('title') or wgt['id']), len(users),
                   ''.join('<span class="tag">%s</span>' % esc(u) for u in users)
                   or '<span class="tag">零调用点</span>',
                   esc(truncate(wgt.get('file') or '', 60))))
        p.append('<figure><table class="wtable"><thead><tr>'
                 '<th>组件</th><th>被几个界面用</th><th>使用者</th><th>定义处</th>'
                 '</tr></thead><tbody>%s</tbody></table></figure>'
                 % ''.join(rows_html))
        p.append('<style>.wtable{width:100%;border-collapse:collapse;font-size:12.5px}'
                 '.wtable th{text-align:left;padding:9px 14px;color:var(--muted);'
                 'font-weight:500;border-bottom:1px solid var(--line);'
                 'background:var(--panel);white-space:nowrap}'
                 '.wtable td{padding:8px 14px;border-bottom:1px solid var(--line);'
                 'vertical-align:top;overflow-wrap:anywhere}'
                 '.wtable tr:last-child td{border-bottom:none}'
                 '.wtable .wn{font-weight:600;white-space:nowrap}'
                 '.wtable .wc{color:var(--muted);text-align:center;width:90px}'
                 '.wtable .wl{display:flex;flex-wrap:wrap;gap:4px}'
                 '.wtable .wf{font-family:"Cascadia Mono",Consolas,monospace;'
                 'font-size:10.5px;color:var(--muted);opacity:.85}'
                 '@media (max-width:560px){'
                 '.wtable th,.wtable td{padding:7px 9px}'
                 '.wtable .wn{white-space:normal}'
                 '.wtable .wc{width:56px}}'
                 '</style>')

    p.append('<div class="foot">本文件由 <code>docs/design/generate_app_graph.py</code> '
             '从 <code>app-graph.json</code> 生成，不要手改。'
             '数据来源：<code>app-ui-logic.json</code>（界面与接缝）＋ 源码实测（跳转与依赖）。'
             '配套：<code>app-logic.html</code>（逐界面细节）、'
             '<code>app-refactor-critical.md</code>（最危险的 14 条）。</div>')
    p.append('</div></body></html>')

    path = os.path.join(OUT, 'app-graph.html')
    io.open(path, 'w', encoding='utf-8', newline='\n').write('\n'.join(p))
    return path, len(screens), len(nav), len(providers), len(widgets)


if __name__ == '__main__':
    path, ns, nn, npv, nw = build()
    print('-> %s  界面=%d 跳转=%d 数据源=%d 组件=%d' % (path, ns, nn, npv, nw))
