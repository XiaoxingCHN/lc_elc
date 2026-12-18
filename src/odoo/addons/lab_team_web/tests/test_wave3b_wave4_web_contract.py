# -*- coding: utf-8 -*-
"""Wave 3B + Wave 4 Web static contracts & design-token checks (no Odoo runtime)."""

import ast
import importlib.util
import re
import unittest
from pathlib import Path
from xml.etree import ElementTree as ET

MODULE = Path(__file__).resolve().parent.parent
VIEWS = MODULE / 'views'
CSS_DIR = MODULE / 'static' / 'src' / 'css'
JS_DIR = MODULE / 'static' / 'src' / 'js'
PAGES_JS_DIR = JS_DIR / 'pages'


def read(*parts):
    return MODULE.joinpath(*parts).read_text(encoding='utf-8')


def module_literal(path, name):
    tree = ast.parse(Path(path).read_text(encoding='utf-8'))
    for node in tree.body:
        if isinstance(node, ast.Assign):
            targets = [t.id for t in node.targets if isinstance(t, ast.Name)]
            if name in targets:
                return ast.literal_eval(node.value)
    raise AssertionError('Missing literal %s in %s' % (name, path))


def load_paths_module():
    spec = importlib.util.spec_from_file_location(
        'ltw_paths_wave34', str(MODULE / 'tools' / 'paths.py'))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class ExportEndpointsContractTest(unittest.TestCase):

    def test_export_api_imported_and_routes_defined(self):
        init_src = read('controllers', '__init__.py')
        self.assertIn('export_api', init_src)

        src = read('controllers', 'export_api.py')
        for route in (
            '/lab/api/export/inventory.csv',
            '/lab/api/export/project_shortage.csv',
            '/lab/api/export/history.csv',
        ):
            with self.subTest(route=route):
                self.assertIn(route, src)
        self.assertEqual(src.count("@http.route("), 3)
        self.assertEqual(len(re.findall(r"@http\.route\([^)]*auth='user'", src)), 3)
        self.assertEqual(len(re.findall(r"@http\.route\([^)]*methods=\['GET', 'HEAD'\]", src)), 3)
        self.assertIn('Content-Disposition', src)
        self.assertIn('attachment; filename=', src)
        self.assertIn("('Cache-Control', 'no-store')", src)
        self.assertIn('csv_export.export_csv', src)

    def test_export_routes_not_blocked_by_root_alias_switch(self):
        paths = load_paths_module()
        for route in (
            '/lab/api/export/inventory.csv',
            '/lab/api/export/project_shortage.csv',
            '/lab/api/export/history.csv',
        ):
            self.assertFalse(paths.is_root_alias_path(route))

    def test_export_buttons_and_confirm_dialogs_wired(self):
        pages_xml = read('views', 'pages.xml')
        proj_xml = read('views', 'workflow_project.xml')
        issue_xml = read('views', 'workflow_issue.xml')
        team_js = read('static', 'src', 'js', 'team.js')
        proj_js = read('static', 'src', 'js', 'pages', 'projects.js')
        hist_js = read('static', 'src', 'js', 'pages', 'history.js')
        core_js = read('static', 'src', 'js', 'workflow_core.js')

        self.assertIn('data-lc-action="export-inventory"', pages_xml)
        self.assertIn('data-lc-action="proj-export-shortage"', proj_xml)
        self.assertIn('data-lc-action="history-export"', issue_xml)

        self.assertIn('function confirmExport(', core_js)
        self.assertIn('exportInventoryCsv', team_js)
        self.assertIn('exportProjectShortageCsv', proj_js)
        self.assertIn('exportHistoryCsv', hist_js)
        self.assertIn('confirmExport(', team_js)
        self.assertIn('confirmExport(', proj_js)
        self.assertIn('confirmExport(', hist_js)


class EndpointsAndVersionContractTest(unittest.TestCase):

    REQUIRED_ENDPOINTS = {
        'inventoryHealthSummary': '/lab/api/inventory/health_summary',
        'inventoryThresholdSet': '/lab/api/inventory/threshold_set',
        'catalogNotesList': '/lab/api/catalog/notes/list',
        'catalogNotesCreate': '/lab/api/catalog/notes/create',
        'catalogNotesArchive': '/lab/api/catalog/notes/archive',
        'catalogFacets': '/lab/api/catalog/facets',
        'catalogEquivalents': '/lab/api/catalog/equivalents',
        'projectsBomLineUpdate': '/lab/api/projects/bom_line/update',
        'exportInventoryCsv': '/lab/api/export/inventory.csv',
        'exportProjectShortageCsv': '/lab/api/export/project_shortage.csv',
        'exportHistoryCsv': '/lab/api/export/history.csv',
    }

    def test_common_and_core_register_all_wave3b_wave4_endpoints(self):
        endpoints = module_literal(MODULE / 'controllers' / 'common.py', 'WORKFLOW_ENDPOINTS')
        core_js = read('static', 'src', 'js', 'workflow_core.js')
        for key, path in self.REQUIRED_ENDPOINTS.items():
            with self.subTest(endpoint=key):
                self.assertEqual(endpoints.get(key), path)
                self.assertIn("%s: '%s'" % (key, path), core_js)

    def test_version_matches_manifest(self):
        manifest = ast.literal_eval(read('__manifest__.py'))
        common = read('controllers', 'common.py')
        self.assertEqual(manifest['version'], '19.0.1.4.2')
        self.assertIn("'lc_version': '19.0.1.4.2'", common)


class OverviewAndThresholdsContractTest(unittest.TestCase):

    def test_overview_percent_styles_are_precomputed_in_controller(self):
        pages_py = read('controllers', 'pages.py')
        pages_xml = read('views', 'pages.xml')
        self.assertIn('format_width_style(', pages_py)
        self.assertIn('lc_health_styles', pages_py)
        self.assertIn("'progress_style':", pages_py)
        self.assertIn("lc_health_styles.get('ok'", pages_xml)
        self.assertIn("lc_health_styles.get('low'", pages_xml)
        self.assertIn("lc_health_styles.get('empty'", pages_xml)
        self.assertIn("proj.get('progress_style'", pages_xml)

    def test_no_double_percent_in_any_qweb_view(self):
        for view_path in sorted(VIEWS.glob('*.xml')):
            with self.subTest(view=view_path.name):
                self.assertNotIn(
                    '%%',
                    view_path.read_text(encoding='utf-8'),
                    'Odoo 会把 QWeb 中的 %% 折成 %，格式化表达式会渲染成 500',
                )

    def test_overview_renders_health_alerts_and_readiness(self):
        pages_py = read('controllers', 'pages.py')
        pages_xml = read('views', 'pages.xml')
        self.assertIn('lab_inventory_health_summary()', pages_py)
        self.assertIn('data-lc-overview-health="1"', pages_xml)
        self.assertIn('data-lc-overview-low-stock="1"', pages_xml)
        self.assertIn('data-lc-overview-projects="1"', pages_xml)
        self.assertIn('充足', pages_xml)
        self.assertIn('偏低', pages_xml)
        self.assertIn('缺货', pages_xml)
        self.assertIn('全局默认低库存阈值为 0', pages_xml)
        self.assertIn("else '—'", pages_py)

    def test_settings_has_global_threshold_card(self):
        inv_xml = read('views', 'workflow_inventory.xml')
        settings_js = read('static', 'src', 'js', 'pages', 'settings.js')
        self.assertIn('data-lc-form="global-threshold"', inv_xml)
        self.assertIn('inventoryHealthSummary', settings_js)
        self.assertIn('inventoryThresholdSet', settings_js)
        self.assertIn("scope: 'global'", settings_js)

    def test_detail_has_item_threshold_and_part_notes(self):
        pages_xml = read('views', 'pages.xml')
        team_js = read('static', 'src', 'js', 'team.js')
        self.assertIn('data-lc-item-threshold-form="1"', pages_xml)
        self.assertIn('data-lc-notes-section="1"', pages_xml)
        self.assertIn('器件笔记（避坑 / 平替 / 资料）', pages_xml)
        self.assertIn("scope: 'product'", team_js)
        self.assertIn('catalogNotesList', team_js)
        self.assertIn('catalogNotesCreate', team_js)
        self.assertIn('catalogNotesArchive', team_js)
        self.assertNotIn('.innerHTML', team_js)


class BomAndWarehouseAndRackContractTest(unittest.TestCase):

    def test_projects_has_four_buckets_alternates_and_self_supplied(self):
        proj_xml = read('views', 'workflow_project.xml')
        proj_js = read('static', 'src', 'js', 'pages', 'projects.js')
        self.assertIn('data-lc-proj="bucket-chips"', proj_xml)
        self.assertIn('替代料', proj_xml)
        for label in ('库存充足', '替代满足', '缺料', '需另购'):
            self.assertIn(label, proj_js)
        self.assertIn('projectsBomLineUpdate', proj_js)
        self.assertIn('is_self_supplied', proj_js)
        self.assertIn('catalogEquivalents', proj_js)

    def test_warehouse_has_package_filter_compare_drawer_and_custom_dropdown(self):
        pages_xml = read('views', 'pages.xml')
        team_js = read('static', 'src', 'js', 'team.js')
        core_js = read('static', 'src', 'js', 'workflow_core.js')
        self.assertNotIn('<select', pages_xml.lower())
        self.assertIn('data-lc-package-dd="1"', pages_xml)
        self.assertIn('data-lc-compare-bar="1"', pages_xml)
        self.assertIn('data-lc-compare-modal="1"', pages_xml)
        self.assertIn('catalogFacets', team_js)
        self.assertIn('renderCompareTable', team_js)
        self.assertIn('is-diff', team_js)
        self.assertIn('function createDropdown(', core_js)
        self.assertIn('function enhanceSelects(', core_js)

    def test_locations_has_rack_grid_view_without_mutating_location_ids(self):
        inv_xml = read('views', 'workflow_inventory.xml')
        loc_js = read('static', 'src', 'js', 'pages', 'locations.js')
        self.assertIn('data-lc-action="locations-view-tree"', inv_xml)
        self.assertIn('data-lc-action="locations-view-rack"', inv_xml)
        self.assertIn('data-lc-inv-rack-panel="locations"', inv_xml)
        self.assertIn('data-lc-inv-rack-grid="locations"', inv_xml)
        self.assertIn('loadRackLayout', loc_js)
        self.assertIn('saveRackLayout', loc_js)
        self.assertIn('is-match', loc_js)
        self.assertIn("LC.rpc('bags'", loc_js)


class DesignSystemCssAndXmlAuditTest(unittest.TestCase):

    def test_all_css_custom_properties_are_defined(self):
        team_css = read('static', 'src', 'css', 'team.css')
        all_css = '\n'.join(p.read_text(encoding='utf-8') for p in sorted(CSS_DIR.glob('*.css')))
        js_all = '\n'.join(
            p.read_text(encoding='utf-8')
            for p in list(JS_DIR.glob('*.js')) + list(PAGES_JS_DIR.glob('*.js'))
        )
        defined = set(re.findall(r'(--[A-Za-z0-9_-]+)\s*:', all_css))
        defined |= set(re.findall(r"setProperty\(\s*'(--[A-Za-z0-9_-]+)'", js_all))
        # Ensure core tokens including --dd-bg and --success are defined in team.css
        for token in ('--lime', '--lime-ink', '--on-lime', '--red', '--gold', '--success', '--dd-bg'):
            self.assertIn(token + ':', team_css)

        used = set(re.findall(r'var\(\s*(--[A-Za-z0-9_-]+)', all_css))
        undefined = sorted(used - defined)
        self.assertEqual(undefined, [], 'Undefined CSS custom properties: %s' % undefined)

    def test_no_white_text_on_lime_fill(self):
        for css_path in sorted(CSS_DIR.glob('*.css')):
            text = re.sub(r'/\*.*?\*/', '', css_path.read_text(encoding='utf-8'), flags=re.S)
            for block in re.finditer(r'\{([^}]*)\}', text):
                body = block.group(1)
                if re.search(r'background(?:-color)?\s*:\s*var\(--lime\)', body):
                    self.assertNotRegex(
                        body,
                        r'color\s*:\s*(?:#fff(?:fff)?|white|rgb\(\s*255\s*,\s*255\s*,\s*255\s*\))',
                        'White text on --lime fill in %s' % css_path.name,
                    )

    def test_all_views_valid_xml_and_no_dangerous_js(self):
        for xml_path in sorted(VIEWS.glob('*.xml')):
            ET.fromstring(xml_path.read_text(encoding='utf-8'))
        for js_path in list(JS_DIR.glob('*.js')) + list(PAGES_JS_DIR.glob('*.js')):
            raw = re.sub(r'/\*.*?\*/', '', js_path.read_text(encoding='utf-8'), flags=re.S)
            raw = '\n'.join(
                line for line in raw.splitlines()
                if not line.strip().startswith('//')
            )
            self.assertNotIn('.innerHTML', raw, js_path.name)
            self.assertIsNone(re.search(r'\beval\s*\(', raw), js_path.name)
            self.assertIsNone(re.search(r'new\s+Function\s*\(', raw), js_path.name)


if __name__ == '__main__':
    unittest.main()
