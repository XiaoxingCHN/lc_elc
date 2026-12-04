# -*- coding: utf-8 -*-
"""从 inventory-*.json 生成三端功能地图 HTML。

用法（仓库根目录）：python docs/design/generate_maps.py

每份地图：顶部概览 + 界面卡片网格（入口、用途、区块、动作、状态）+ 组件清单 + 已知不一致。
纯静态，无连线——界面之间的流转靠 entry 文本表达。
不要手改 maps/*.html；改 inventory-*.json 后重新生成。
"""
import html
import io
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'maps')
os.makedirs(OUT, exist_ok=True)

TITLES = {
    'web': ('网页端功能地图', 'lab_team_web 19.0.1.3.8'),
    'app': ('客户端功能地图', 'Flutter 1.4.4+30'),
    'eda': ('插件功能地图', 'EDA 插件 4.6.0'),
}

CSS = """
:root{
  --bg:#070809; --bg-soft:#0b0d10; --panel:#111418; --panel-2:#161a20;
  --text:#f2f4ee; --muted:#9aa199; --line:rgba(242,244,238,.12);
  --line-strong:rgba(242,244,238,.26);
  --lime-ink:#c9ff3f; --lime-soft:rgba(201,255,63,.14);
  --red:#ff4b3e; --gold:#d9b46a; --success:#7fe7b0;
  --radius-sm:10px; --radius-md:14px;
}
*{box-sizing:border-box}
html,body{margin:0;background:var(--bg);color:var(--text)}
body{font-family:"HarmonyOS Sans SC","PingFang SC","Microsoft YaHei",system-ui,sans-serif;
  font-size:14px;line-height:1.6;-webkit-font-smoothing:antialiased}
.wrap{max-width:1400px;margin:0 auto;padding:32px 28px 64px}
header{margin-bottom:28px}
h1{margin:0;font-size:28px;font-weight:700;letter-spacing:.02em}
h1 .v{color:var(--lime-ink);font-weight:500;font-size:15px;margin-left:12px}
.sub{margin:8px 0 0;color:var(--muted);font-size:13px;max-width:980px}
.kpis{display:flex;gap:10px;flex-wrap:wrap;margin-top:16px}
.kpi{border:1px solid var(--line);border-radius:var(--radius-sm);padding:8px 14px;
  background:var(--panel);font-size:12.5px;color:var(--muted)}
.kpi b{color:var(--text);font-size:17px;font-weight:650;margin-right:6px}
h2{margin:34px 0 14px;font-size:17px;font-weight:650;letter-spacing:.03em;
  padding-bottom:8px;border-bottom:1px solid var(--line)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(420px,1fr));gap:16px}
.card{border:1px solid var(--line);border-radius:var(--radius-md);background:var(--panel);
  padding:16px 18px;display:flex;flex-direction:column;gap:10px}
.card h3{margin:0;font-size:15px;font-weight:650;display:flex;align-items:baseline;gap:8px;
  flex-wrap:wrap}
.card h3 .id{font-family:"Cascadia Mono",Consolas,monospace;font-size:11px;color:var(--muted);
  font-weight:400}
.entry{font-family:"Cascadia Mono",Consolas,monospace;font-size:11.5px;color:var(--lime-ink);
  background:var(--lime-soft);border-radius:6px;padding:3px 8px;display:inline-block;
  word-break:break-all}
.purpose{margin:0;color:var(--muted);font-size:13px}
.row{display:flex;gap:8px;align-items:baseline;font-size:12.5px}
.row .k{flex:0 0 42px;color:var(--muted);font-size:11.5px;letter-spacing:.04em}
.row .v{flex:1;display:flex;flex-wrap:wrap;gap:5px}
.tag{border:1px solid var(--line-strong);border-radius:999px;padding:1px 9px;font-size:11.5px;
  color:var(--text);background:var(--panel-2);white-space:nowrap}
.tag.s{border-color:rgba(127,231,176,.4);color:var(--success)}
.tag.w{border-color:rgba(217,180,106,.4);color:var(--gold)}
.tag.d{border-color:rgba(255,75,62,.4);color:var(--red)}
.src{font-family:"Cascadia Mono",Consolas,monospace;font-size:10.5px;color:var(--muted);
  word-break:break-all;opacity:.8}
.comp{border:1px solid var(--line);border-radius:var(--radius-sm);background:var(--bg-soft);
  padding:10px 13px;margin-bottom:9px}
.comp b{font-size:13px}
.comp .role{color:var(--muted);font-size:12.5px;margin-top:3px}
.comp .where{font-family:"Cascadia Mono",Consolas,monospace;font-size:10.5px;color:var(--muted);
  margin-top:4px;word-break:break-all;opacity:.8}
ul.inc{margin:0;padding-left:20px;color:var(--muted);font-size:12.5px;line-height:1.75}
ul.inc li{margin-bottom:6px}
ul.inc li b{color:var(--text);font-weight:600}
.foot{margin-top:40px;padding-top:16px;border-top:1px solid var(--line);color:var(--muted);
  font-size:12px}
.warn{border:1px solid rgba(217,180,106,.4);border-radius:var(--radius-sm);
  background:rgba(217,180,106,.07);padding:12px 15px;margin-top:14px;font-size:12.5px;
  color:var(--text)}
.warn b{color:var(--gold)}
"""


def esc(s):
    return html.escape(str(s or ''), quote=True)


def tags(items, cls=''):
    if not items:
        return '<span class="tag">—</span>'
    out = []
    for it in items:
        text = str(it)
        c = cls
        if not c:
            if any(k in text for k in ('错误', '失败', '拒绝', '无权限', '未知', '缺料', '不可用')):
                c = 'd'
            elif any(k in text for k in ('空', '加载', '待', '警告', '部分')):
                c = 'w'
            elif any(k in text for k in ('成功', '完成', '已实现', '正常')):
                c = 's'
        out.append('<span class="tag %s">%s</span>' % (c, esc(text[:90])))
    return ''.join(out)


def build(slug):
    inv = json.load(io.open(os.path.join(HERE, 'inventory-%s.json' % slug), encoding='utf-8'))
    title, ver = TITLES[slug]
    surfaces = inv.get('surfaces') or []
    comps = inv.get('components') or []
    incs = inv.get('inconsistencies') or []
    review = inv.get('review') or {}
    disputed = review.get('disputed') or []
    missing = review.get('missing') or []

    p = []
    p.append('<!doctype html><html lang="zh-Hans"><head><meta charset="utf-8">')
    p.append('<meta name="viewport" content="width=device-width,initial-scale=1">')
    p.append('<title>力创库存系统 · %s</title>' % esc(title))
    p.append('<style>%s</style></head><body><div class="wrap">' % CSS)

    p.append('<header><h1>%s<span class="v">%s</span></h1>' % (esc(title), esc(ver)))
    p.append('<p class="sub">由 <code>docs/design/inventory-%s.json</code> 生成。'
             '每张卡片是一个界面：入口、用途、区块、动作、状态。'
             '设计 token 见 <code>docs/design/tokens.json</code>，'
             '硬规则见 <code>docs/design/PRINCIPLES.md</code>。</p>' % slug)
    p.append('<div class="kpis">')
    p.append('<div class="kpi"><b>%d</b>界面</div>' % len(surfaces))
    p.append('<div class="kpi"><b>%d</b>组件</div>' % len(comps))
    p.append('<div class="kpi"><b>%d</b>已知不一致</div>' % len(incs))
    if disputed:
        p.append('<div class="kpi"><b>%d</b>待复核</div>' % len(disputed))
    p.append('</div>')
    if missing:
        p.append('<div class="warn"><b>清点复核发现 %d 项遗漏</b>，已列在页面底部；'
                 '合并进 inventory 之前不要当它们不存在。</div>' % len(missing))
    if not review.get('verified'):
        p.append('<div class="warn"><b>本份清点未做对抗性复核</b>（复核阶段因 API 额度用尽未执行）。'
                 '界面/组件的条目只用了一次遍历得出；引用前请按 <code>file:line</code> 抽查。</div>')
    p.append('</header>')

    p.append('<h2>界面（%d）</h2><div class="grid">' % len(surfaces))
    for s in surfaces:
        p.append('<div class="card">')
        p.append('<h3>%s<span class="id">%s</span></h3>' % (esc(s.get('title')), esc(s.get('id'))))
        if s.get('entry'):
            p.append('<div><span class="entry">%s</span></div>' % esc(s['entry']))
        if s.get('purpose'):
            p.append('<p class="purpose">%s</p>' % esc(s['purpose']))
        if s.get('sections'):
            p.append('<div class="row"><span class="k">区块</span><span class="v">%s</span></div>'
                     % tags(s['sections']))
        if s.get('actions'):
            p.append('<div class="row"><span class="k">动作</span><span class="v">%s</span></div>'
                     % tags(s['actions']))
        if s.get('states'):
            p.append('<div class="row"><span class="k">状态</span><span class="v">%s</span></div>'
                     % tags(s['states']))
        if s.get('evidence'):
            p.append('<div class="src">%s</div>' % esc(s['evidence']))
        p.append('</div>')
    p.append('</div>')

    p.append('<h2>组件（%d）</h2>' % len(comps))
    for c in comps:
        p.append('<div class="comp"><b>%s</b>' % esc(c.get('name')))
        if c.get('role'):
            p.append('<div class="role">%s</div>' % esc(c['role']))
        if c.get('variants'):
            p.append('<div class="role">变体：%s</div>'
                     % esc(' / '.join(str(v) for v in c['variants'])[:300]))
        if c.get('where'):
            p.append('<div class="where">%s</div>' % esc(c['where']))
        if c.get('notes'):
            p.append('<div class="role">%s</div>' % esc(str(c['notes'])[:400]))
        p.append('</div>')

    if incs:
        p.append('<h2>已知不一致（%d）</h2><ul class="inc">' % len(incs))
        for i in incs:
            p.append('<li>%s</li>' % esc(i))
        p.append('</ul>')

    if review.get('wrongInconsistencies'):
        p.append('<h2>复核否掉的不一致</h2><ul class="inc">')
        for i in review['wrongInconsistencies']:
            p.append('<li>%s</li>' % esc(i))
        p.append('</ul>')

    if disputed:
        p.append('<h2>待复核（%d）</h2><ul class="inc">' % len(disputed))
        for d in disputed:
            p.append('<li><b>%s</b>：%s</li>' % (esc(d.get('id')), esc(d.get('problem'))))
            if d.get('corrected'):
                p.append('<li>　→ %s</li>' % esc(d['corrected']))
        p.append('</ul>')

    if missing:
        p.append('<h2>复核发现的遗漏（%d）</h2><ul class="inc">' % len(missing))
        for m in missing:
            p.append('<li><b>[%s] %s</b> @ %s<br>%s</li>' % (
                esc(m.get('kind')), esc(m.get('name')), esc(m.get('where')), esc(m.get('detail'))))
        p.append('</ul>')

    p.append('<div class="foot">本文件由 <code>docs/design/generate_maps.py</code> 从清点数据生成，'
             '不要手改；改 <code>inventory-*.json</code> 后重新生成。</div>')
    p.append('</div></body></html>')

    path = os.path.join(OUT, '%s.html' % slug)
    io.open(path, 'w', encoding='utf-8', newline='\n').write('\n'.join(p))
    return path, len(surfaces), len(comps), len(incs)


if __name__ == '__main__':
    for slug in ('web', 'app', 'eda'):
        path, ns, nc, ni = build(slug)
        print('%-4s -> %s  界面=%d 组件=%d 不一致=%d' % (slug, path, ns, nc, ni))
