# -*- coding: utf-8 -*-
"""网页库存概览 + 检索两阶段分页 + 粘性搜索栏契约（纯文本，不依赖 Odoo）。"""
import ast
import json
import re
import unittest
from pathlib import Path


MODULE = Path(__file__).resolve().parent.parent
ROOT = MODULE.parents[3]
PAGES = (MODULE / 'controllers' / 'pages.py').read_text(encoding='utf-8')
COMMON = (MODULE / 'controllers' / 'common.py').read_text(encoding='utf-8')
PATHS = (MODULE / 'tools' / 'paths.py').read_text(encoding='utf-8')
XML = (MODULE / 'views' / 'pages.xml').read_text(encoding='utf-8')
INVENTORY_XML = (MODULE / 'views' / 'workflow_inventory.xml').read_text(encoding='utf-8')
WORKBENCH_JS = (MODULE / 'static' / 'src' / 'js' / 'pages' / 'workbench.js').read_text(encoding='utf-8')
JS = (MODULE / 'static' / 'src' / 'js' / 'team.js').read_text(encoding='utf-8')
CSS = (MODULE / 'static' / 'src' / 'css' / 'team.css').read_text(encoding='utf-8')
ROUTES = (ROOT / 'maintenance' / 'registry' / 'routes.json').read_text(encoding='utf-8')


class WarehouseStagingContractTest(unittest.TestCase):
    def test_initial_warehouse_load_requests_stocked_rows_only(self):
        lab = PAGES.split('def lab(', 1)[1].split('def overview(', 1)[0]
        self.assertIn('stock_only=True', lab)
        self.assertIn('limit=1', lab)
        self.assertIn('has_unstocked = total > stock_total', lab)
        self.assertNotIn('restart_all', PAGES)
        self.assertNotIn('restart-all', XML)

    def test_template_exposes_two_phase_state_and_labels(self):
        for marker in (
            'data-stock-total',
            'data-stage',
            'data-has-unstocked',
            '加载更多有库存',
            '加载更多无库存',
            '有库存 <span class="lc-stock-total"',
        ):
            self.assertIn(marker, PAGES + XML)

    def test_js_switches_to_without_stock_only_after_stocked_cursor_is_done(self):
        self.assertIn('without_stock = true', JS)
        self.assertIn("state.stage = 'unstock'", JS)
        self.assertIn('state.stockCursor', JS)
        self.assertIn('state.unstockCursor', JS)
        self.assertIn('state.hasUnstocked', JS)
        self.assertIn('syncMoreButton', JS)

    def test_searchbar_is_sticky_and_offsets_follow_rendered_heights(self):
        search_rule = CSS.split('body.lc-body .lc-searchbar {', 1)[1].split('}', 1)[0]
        self.assertIn('position: sticky;', search_rule)
        self.assertIn('top: var(--lc-header-h, 72px);', search_rule)
        self.assertIn('z-index: 30;', search_rule)
        self.assertIn('var(--lc-header-h, 72px) + var(--lc-search-h, 72px)', CSS)
        self.assertIn('function initStickySearchOffsets()', JS)
        self.assertIn("setProperty('--lc-header-h'", JS)
        self.assertIn("setProperty('--lc-search-h'", JS)
        self.assertIn('new ResizeObserver(sync)', JS)
        self.assertIn('initStickySearchOffsets();', JS)

    def test_sticky_searchbar_is_disabled_on_narrow_screens(self):
        rule = re.search(
            r'@media \(max-width: 899px\) \{\s*body\.lc-body \.lc-searchbar \{([^}]*)\}',
            CSS,
        )
        self.assertIsNotNone(rule)
        self.assertIn('position: static;', rule.group(1))


class OverviewContractTest(unittest.TestCase):
    def test_overview_route_has_team_and_root_alias_and_role_guard(self):
        self.assertIn("@http.route(['/team/lab/overview', '/lab/overview']", PAGES)
        self.assertIn("return render_denied(403, 'no_warehouse_role')", PAGES)
        self.assertIn('/lab/overview', PATHS)
        self.assertIn("'overview': base + '/lab/overview'", COMMON)
        overview_routes = [route for route in json.loads(ROUTES)['routes']
                           if route.get('path') in ('/lab/overview', '/team/lab/overview')]
        self.assertGreaterEqual(len(overview_routes), 2)

    def test_five_domain_navigation_keeps_workbench_first(self):
        tree = ast.parse(COMMON)
        domains = None
        for node in tree.body:
            if (isinstance(node, ast.Assign)
                    and any(isinstance(t, ast.Name) and t.id == 'WORKFLOW_DOMAINS'
                            for t in node.targets)):
                domains = ast.literal_eval(node.value)
                break
        self.assertIsNotNone(domains)
        self.assertEqual(
            [domain[0] for domain in domains],
            ['workbench', 'projects', 'operations', 'inventory', 'admin'])
        self.assertEqual(
            [domain[1] for domain in domains],
            ['工作台', '项目与备料', '作业', '库存与追溯', '管理'])

    def test_overview_redirects_to_workbench_summary(self):
        overview = PAGES.split('def overview(', 1)[1].split('def item(', 1)[0]
        self.assertIn("base + '/lab/workbench'", overview)
        self.assertIn('request.httprequest.query_string', overview)
        self.assertIn('return redirect(target, code=303)', overview)
        self.assertNotIn('search_unified(', overview)
        self.assertIn("LC.rpc('workbenchSummary'", WORKBENCH_JS)
        self.assertIn('data-lc-wb="unavailable"', INVENTORY_XML)
        self.assertIn('本页不会用估算数字代替', INVENTORY_XML)

    def test_overview_template_reuses_direct_image_with_proxy_fallback(self):
        page = XML.split('template id="page_overview"', 1)[1].split(
            'template id="page_lab"', 1)[0]
        self.assertIn('lc-overview-img', page)
        self.assertIn('data-proxy-src', page)
        self.assertIn('referrerpolicy="no-referrer"', page)
        self.assertIn('lc-overview-img', JS)
        self.assertIn('lc-overview-thumb', JS)

    def test_overview_layout_is_adaptive_and_print_safe(self):
        self.assertIn(
            'grid-template-columns: repeat(auto-fit, minmax(min(100%, 176px), 1fr));',
            CSS,
        )
        self.assertIn(
            'grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr));',
            CSS,
        )
        self.assertIn('@media (max-width: 900px)', CSS)
        self.assertIn('grid-template-columns: repeat(2, minmax(0, 1fr));', CSS)


if __name__ == '__main__':
    unittest.main()
