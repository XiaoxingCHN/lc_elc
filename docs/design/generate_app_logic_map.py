# -*- coding: utf-8 -*-
"""从 app-ui-logic.json 生成 Flutter 客户端的 UI 逻辑图 HTML。

用法（仓库根目录）：
    python docs/design/generate_app_logic_map.py

数据来源：docs/design/app-ui-logic.json（由按功能分组的源码提取合并而成）。
每张界面卡片写清：入口、状态来源、状态分支、动作、组件、跳转、后端调用。
底部单独一节列出「接缝」——大改时必须保住的东西。

不要手改 maps/app-logic.html；改 app-ui-logic.json 后重新生成。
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
.wrap{max-width:1560px;margin:0 auto;padding:32px 28px 72px}
header{margin-bottom:26px}
h1{margin:0;font-size:28px;font-weight:700;letter-spacing:.02em}
h1 .v{color:var(--lime-ink);font-weight:500;font-size:15px;margin-left:12px}
.sub{margin:8px 0 0;color:var(--muted);font-size:13px;max-width:1080px}
nav.toc{position:sticky;top:0;z-index:5;margin:0 -28px 24px;padding:10px 28px;
  background:rgba(7,8,9,.93);border-bottom:1px solid var(--line);
  display:flex;gap:6px;flex-wrap:wrap}
nav.toc a{color:var(--muted);text-decoration:none;font-size:12px;
  border:1px solid var(--line);border-radius:999px;padding:2px 10px;white-space:nowrap}
nav.toc a:hover{color:var(--text);border-color:var(--line-strong)}
.kpis{display:flex;gap:10px;flex-wrap:wrap;margin-top:16px}
.kpi{border:1px solid var(--line);border-radius:var(--radius-sm);padding:8px 14px;
  background:var(--panel);font-size:12.5px;color:var(--muted)}
.kpi b{color:var(--text);font-size:17px;font-weight:650;margin-right:6px}
h2{margin:36px 0 14px;font-size:17px;font-weight:650;letter-spacing:.03em;
  padding-bottom:8px;border-bottom:1px solid var(--line);scroll-margin-top:64px}
h2 .n{color:var(--muted);font-weight:400;font-size:13px;margin-left:8px}
/* min() not a bare 460px: a fixed track minimum wider than the viewport makes
   every card overflow on a phone, which is the same class of bug this document
   is about. */
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(460px,100%),1fr));gap:16px}
.card{border:1px solid var(--line);border-radius:var(--radius-md);background:var(--panel);
  padding:16px 18px;display:flex;flex-direction:column;gap:11px;min-width:0}
.card h3{margin:0;font-size:15px;font-weight:650;display:flex;align-items:baseline;
  gap:8px;flex-wrap:wrap;overflow-wrap:anywhere}
.card h3 .id{font-family:"Cascadia Mono",Consolas,monospace;font-size:11px;
  color:var(--muted);font-weight:400}
.entry{font-family:"Cascadia Mono",Consolas,monospace;font-size:11.5px;color:var(--lime-ink);
  background:var(--lime-soft);border-radius:6px;padding:3px 8px;display:inline-block;
  word-break:break-all}
.purpose{margin:0;color:var(--muted);font-size:13px}
.row{display:flex;gap:8px;align-items:baseline;font-size:12.5px}
.row .k{flex:0 0 52px;color:var(--muted);font-size:11.5px;letter-spacing:.04em}
.row .v{flex:1 1 0;min-width:0;display:flex;flex-wrap:wrap;gap:5px}
/* Tags carry sentences, not words: they MUST wrap, or a 110-char state-source
   tag pushes the card past the viewport. nowrap here was the overflow bug. */
.tag{border:1px solid var(--line-strong);border-radius:8px;padding:2px 9px;
  font-size:11.5px;color:var(--text);background:var(--panel-2);
  max-width:100%;overflow-wrap:anywhere}
.tag.s{border-color:rgba(127,231,176,.4);color:var(--success)}
.tag.w{border-color:rgba(217,180,106,.4);color:var(--gold)}
.tag.d{border-color:rgba(255,75,62,.4);color:var(--red)}
.tag.c{border-color:rgba(79,209,197,.4);color:var(--cyan)}
.tag.l{border-color:rgba(201,255,63,.4);color:var(--lime-ink)}
.branches{display:flex;flex-direction:column;gap:6px}
.br{border-left:2px solid var(--line-strong);padding:2px 0 2px 10px;font-size:12.5px;
  overflow-wrap:anywhere}
.br .when{color:var(--gold);font-family:"Cascadia Mono",Consolas,monospace;font-size:11.5px}
.br .renders{color:var(--text);display:block;margin-top:1px}
.br.err{border-left-color:var(--red)}
.br.err .when{color:var(--red)}
.br.ok{border-left-color:var(--success)}
.br.ok .when{color:var(--success)}
.br.load{border-left-color:var(--cyan)}
.br.load .when{color:var(--cyan)}
.acts{display:flex;flex-direction:column;gap:5px;min-width:0}
.act{display:flex;flex-wrap:wrap;gap:2px 8px;align-items:baseline;font-size:12.5px;
  min-width:0}
.act .lbl{flex:0 1 auto;font-weight:600;color:var(--text);min-width:76px;
  max-width:100%;overflow-wrap:anywhere}
.act .eff{flex:1 1 220px;min-width:0;color:var(--muted);overflow-wrap:anywhere}
.kind{font-family:"Cascadia Mono",Consolas,monospace;font-size:10px;border-radius:4px;
  padding:0 5px;flex:0 0 auto}
.kind.navigate{background:rgba(79,209,197,.14);color:var(--cyan)}
.kind.mutate{background:rgba(255,75,62,.16);color:var(--red)}
.kind.query{background:rgba(217,180,106,.14);color:var(--gold)}
.kind.ui{background:rgba(242,244,238,.08);color:var(--muted)}
.kind.dialog{background:rgba(201,255,63,.14);color:var(--lime-ink)}
.src{font-family:"Cascadia Mono",Consolas,monospace;font-size:10.5px;color:var(--muted);
  word-break:break-all;opacity:.8}
.note{border:1px solid rgba(217,180,106,.3);border-radius:var(--radius-sm);
  background:rgba(217,180,106,.06);padding:8px 11px;font-size:12px;color:var(--muted);
  overflow-wrap:anywhere}
.note b{color:var(--gold)}
.comp{border:1px solid var(--line);border-radius:var(--radius-sm);background:var(--bg-soft);
  padding:10px 13px;margin-bottom:9px}
.comp b{font-size:13px}
.comp .role{color:var(--muted);font-size:12.5px;margin-top:3px;overflow-wrap:anywhere}
.comp .where{font-family:"Cascadia Mono",Consolas,monospace;font-size:10.5px;
  color:var(--muted);margin-top:4px;word-break:break-all;opacity:.8}
.seam{border:1px solid rgba(255,75,62,.32);border-radius:var(--radius-md);
  background:rgba(255,75,62,.05);padding:13px 16px;margin-bottom:11px}
.seam h4{margin:0 0 5px;font-size:14px;font-weight:650;color:var(--red);
  overflow-wrap:anywhere}
.seam .why{color:var(--text);font-size:12.5px;overflow-wrap:anywhere}
.seam .impact{color:var(--gold);font-size:12.5px;margin-top:4px;overflow-wrap:anywhere}
.seam .file{font-family:"Cascadia Mono",Consolas,monospace;font-size:10.5px;
  color:var(--muted);margin-top:5px;word-break:break-all;opacity:.85}
.comp b{overflow-wrap:anywhere}
.foot{margin-top:44px;padding-top:16px;border-top:1px solid var(--line);
  color:var(--muted);font-size:12px}
.legend{display:flex;gap:14px;flex-wrap:wrap;margin-top:12px;font-size:12px;color:var(--muted)}
.legend span{display:flex;align-items:center;gap:5px}
.dot{width:9px;height:9px;border-radius:50%;display:inline-block}
@media (max-width:560px){
  .wrap{padding:20px 14px 56px}
  nav.toc{margin:0 -14px 18px;padding:8px 14px}
  h1{font-size:21px}
  .row .k{flex-basis:44px}
}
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
            low = text.lower()
            if any(k in text for k in ('错误', '失败', '拒绝', '无权限', '未知', '缺料',
                                       '不可用', '失效', '禁止')):
                c = 'd'
            elif any(k in text for k in ('空', '加载', '待', '警告', '部分', '离线',
                                         '未决', '超时')):
                c = 'w'
            elif any(k in text for k in ('成功', '完成', '已实现', '正常')):
                c = 's'
            elif any(k in low for k in ('api', 'provider', 'notifier', 'controller')):
                c = 'c'
        out.append('<span class="tag %s">%s</span>' % (c, esc(text[:110])))
    return ''.join(out)


def branch_class(when):
    w = str(when)
    if any(k in w for k in ('错误', '失败', 'error', 'Error', '拒绝', '无权限',
                            '失效', '未知', '未决', '超时')):
        return 'err'
    if any(k in w for k in ('加载', 'loading', 'Loading', '查询中', '处理中', '提交中')):
        return 'load'
    if any(k in w for k in ('成功', '有数据', 'data', '已登录', '正常')):
        return 'ok'
    return ''


def build():
    data = json.load(io.open(os.path.join(HERE, 'app-ui-logic.json'), encoding='utf-8'))
    groups = data.get('groups') or []
    meta = data.get('meta') or {}

    surfaces = [s for g in groups for s in (g.get('surfaces') or [])]
    widgets = [w for g in groups for w in (g.get('sharedWidgets') or [])]
    seams = [x for g in groups for x in (g.get('seams') or [])]

    p = []
    p.append('<!doctype html><html lang="zh-Hans"><head><meta charset="utf-8">')
    p.append('<meta name="viewport" content="width=device-width,initial-scale=1">')
    p.append('<title>力创库存系统 · Flutter 客户端 UI 逻辑图</title>')
    p.append('<style>%s</style></head><body><div class="wrap">' % CSS)

    p.append('<header><h1>Flutter 客户端 UI 逻辑图'
             '<span class="v">%s</span></h1>' % esc(meta.get('version', '')))
    p.append('<p class="sub">大改前的现状图。每个界面写清：从哪里进来、状态从哪来、'
             '有哪些状态分支各自渲染什么、用户能做什么动作、每个动作导致什么。'
             '底部「接缝」一节列出换 UI 时<b style="color:var(--red)">必须保住</b>的东西——'
             '幂等键、权限语义、离线标记、共享 provider。'
             '数据来自 <code>docs/design/app-ui-logic.json</code>。</p>')
    p.append('<div class="kpis">')
    p.append('<div class="kpi"><b>%d</b>界面</div>' % len(surfaces))
    p.append('<div class="kpi"><b>%d</b>共享组件</div>' % len(widgets))
    p.append('<div class="kpi"><b>%d</b>接缝</div>' % len(seams))
    p.append('<div class="kpi"><b>%d</b>状态分支</div>'
             % sum(len(s.get('branches') or []) for s in surfaces))
    p.append('<div class="kpi"><b>%d</b>动作</div>'
             % sum(len(s.get('actions') or []) for s in surfaces))
    p.append('</div>')
    p.append('<div class="legend">')
    p.append('<span><i class="dot" style="background:var(--cyan)"></i>加载中</span>')
    p.append('<span><i class="dot" style="background:var(--red)"></i>错误 / 未决 / 无权限</span>')
    p.append('<span><i class="dot" style="background:var(--success)"></i>有数据 / 成功</span>')
    p.append('<span><i class="dot" style="background:var(--line-strong)"></i>其它分支</span>')
    p.append('</div>')
    p.append('</header>')

    # ---- sticky section nav: the page is ~150k px tall, so jumping matters ---
    nav = []
    if seams:
        nav.append(('seams', '接缝 %d' % len(seams)))
    for i, g in enumerate(groups):
        if not (g.get('surfaces') or []):
            continue
        name = str(g.get('group') or '')
        short = name.split('（')[0].split('(')[0].strip() or name[:10]
        nav.append(('g%d' % i, short))
    if widgets:
        nav.append(('shared', '共享组件 %d' % len(widgets)))
    p.append('<nav class="toc">')
    for sid, label in nav:
        p.append('<a href="#%s">%s</a>' % (sid, esc(label)))
    p.append('</nav>')

    # ---- seams first: they are the point of this document -----------------
    if seams:
        p.append('<h2 id="seams">接缝<span class="n">换 UI 时必须保住 · %d 条</span></h2>'
                 % len(seams))
        for x in seams:
            p.append('<div class="seam"><h4>%s</h4>' % esc(x.get('what')))
            p.append('<div class="why">%s</div>' % esc(x.get('why')))
            if x.get('impact'):
                p.append('<div class="impact">改动影响：%s</div>' % esc(x.get('impact')))
            if x.get('file'):
                p.append('<div class="file">%s</div>' % esc(x.get('file')))
            p.append('</div>')

    # ---- surfaces, grouped ------------------------------------------------
    for gi, g in enumerate(groups):
        gsurfaces = g.get('surfaces') or []
        if not gsurfaces:
            continue
        p.append('<h2 id="g%d">%s<span class="n">%d 个界面</span></h2>'
                 % (gi, esc(g.get('group')), len(gsurfaces)))
        p.append('<div class="grid">')
        for s in gsurfaces:
            p.append('<div class="card">')
            p.append('<h3>%s<span class="id">%s</span></h3>'
                     % (esc(s.get('title')), esc(s.get('id'))))
            if s.get('entry'):
                p.append('<div><span class="entry">%s</span></div>' % esc(s['entry']))
            if s.get('purpose'):
                p.append('<p class="purpose">%s</p>' % esc(s['purpose']))
            if s.get('stateSources'):
                p.append('<div class="row"><span class="k">状态源</span>'
                         '<span class="v">%s</span></div>'
                         % tags(s['stateSources'], 'c'))
            if s.get('branches'):
                p.append('<div class="row"><span class="k">分支</span><span class="v">'
                         '<div class="branches" style="width:100%%">')
                for b in s['branches']:
                    p.append('<div class="br %s"><span class="when">%s</span>'
                             '<span class="renders">%s</span></div>'
                             % (branch_class(b.get('when')),
                                esc(b.get('when')), esc(b.get('renders'))))
                p.append('</div></span></div>')
            if s.get('actions'):
                p.append('<div class="row"><span class="k">动作</span><span class="v">'
                         '<div class="acts" style="width:100%%">')
                for a in s['actions']:
                    kind = esc(a.get('kind') or 'ui')
                    p.append('<div class="act"><span class="kind %s">%s</span>'
                             '<span class="lbl">%s</span>'
                             '<span class="eff">%s</span></div>'
                             % (kind, kind, esc(a.get('label')), esc(a.get('effect'))))
                p.append('</div></span></div>')
            if s.get('components'):
                p.append('<div class="row"><span class="k">组件</span>'
                         '<span class="v">%s</span></div>' % tags(s['components']))
            if s.get('navigatesTo'):
                p.append('<div class="row"><span class="k">跳转</span>'
                         '<span class="v">%s</span></div>'
                         % tags(s['navigatesTo'], 'l'))
            if s.get('apiCalls'):
                p.append('<div class="row"><span class="k">接口</span>'
                         '<span class="v">%s</span></div>' % tags(s['apiCalls'], 'w'))
            if s.get('notes'):
                p.append('<div class="note">%s</div>' % esc(s['notes']))
            src = s.get('file') or ''
            if s.get('lines'):
                src = '%s:%s' % (src, s['lines'])
            if src:
                p.append('<div class="src">%s</div>' % esc(src))
            p.append('</div>')
        p.append('</div>')

    # ---- shared widgets ----------------------------------------------------
    if widgets:
        p.append('<h2 id="shared">共享组件<span class="n">%d 个</span></h2>' % len(widgets))
        for w in widgets:
            p.append('<div class="comp"><b>%s</b>' % esc(w.get('name')))
            if w.get('role'):
                p.append('<div class="role">%s</div>' % esc(w['role']))
            if w.get('variants'):
                p.append('<div class="role">变体：%s</div>'
                         % esc(' / '.join(str(v) for v in w['variants'])[:320]))
            if w.get('usedBy'):
                p.append('<div class="role">使用者：%s</div>'
                         % esc('、'.join(str(u) for u in w['usedBy'])[:420]))
            if w.get('file'):
                p.append('<div class="where">%s</div>' % esc(w['file']))
            p.append('</div>')

    p.append('<div class="foot">本文件由 <code>docs/design/generate_app_logic_map.py</code> '
             '从 <code>app-ui-logic.json</code> 生成，不要手改。'
             'UI 审查见 <code>docs/design/app-ui-review-20261205.md</code>。</div>')
    p.append('</div></body></html>')

    path = os.path.join(OUT, 'app-logic.html')
    io.open(path, 'w', encoding='utf-8', newline='\n').write('\n'.join(p))
    return path, len(surfaces), len(widgets), len(seams)


if __name__ == '__main__':
    path, ns, nw, nse = build()
    print('-> %s  界面=%d 组件=%d 接缝=%d' % (path, ns, nw, nse))
