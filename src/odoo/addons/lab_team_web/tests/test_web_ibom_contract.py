# -*- coding: utf-8 -*-
"""Static & cross-schema contract tests for Web 2D iBOM Viewer (Wave 2C)."""

import ast
import importlib.util
import json
import re
import shutil
import subprocess
import unittest
from pathlib import Path
from xml.etree import ElementTree as ET

MODULE = Path(__file__).resolve().parent.parent
ROOT = MODULE.parents[3]
VIEWS = MODULE / 'views'
JS_DIR = MODULE / 'static' / 'src' / 'js'
CSS_DIR = MODULE / 'static' / 'src' / 'css'
CONTROLLERS_DIR = MODULE / 'controllers'
IBOM_SCHEMA_PATH = ROOT / 'src' / 'odoo' / 'addons' / 'lab_workflow' / 'tools' / 'ibom_schema.py'

FORBIDDEN_JS = (
    r'\beval\s*\(',
    r'new\s+Function\s*\(',
    r'\.innerHTML\b',
    r'\.outerHTML\b',
    r'insertAdjacentHTML\s*\(',
    r'document\.write\s*\(',
    r'\bfetch\s*\(',
    r'new\s+XMLHttpRequest',
)


def _read(path):
    return Path(path).read_text(encoding='utf-8')


def _strip_js_comments(text):
    text = re.sub(r'/\*.*?\*/', '', text, flags=re.S)
    kept = []
    for line in text.splitlines():
        stripped = line.strip()
        if stripped.startswith('//') or stripped.startswith('*') or stripped.startswith('/*'):
            continue
        kept.append(line)
    return '\n'.join(kept)


def _strip_xml_comments(text):
    return re.sub(r'<!--.*?-->', '', text, flags=re.S)


def _css_preludes(text):
    text = re.sub(r'/\*.*?\*/', '', text, flags=re.S)
    preludes = []
    buf = []
    for ch in text:
        if ch == '{':
            selector = ''.join(buf).strip()
            buf = []
            if selector and not selector.startswith('@'):
                preludes.append(selector)
        elif ch == '}':
            buf = []
        else:
            buf.append(ch)
    return preludes


class WebIbomContractTest(unittest.TestCase):

    def test_workflow_core_registers_ibom_endpoints(self):
        core = _read(JS_DIR / 'workflow_core.js')
        self.assertIn("boardIbomGet: '/lab/api/projects/board/ibom_get'", core)
        self.assertIn("boardIbomSave: '/lab/api/projects/board/ibom_save'", core)

        common = _read(CONTROLLERS_DIR / 'common.py')
        self.assertIn("'boardIbomGet': '/lab/api/projects/board/ibom_get'", common)
        self.assertIn("'boardIbomSave': '/lab/api/projects/board/ibom_save'", common)

    def test_workflow_pages_passes_ibom_asset_versions_on_projects(self):
        src = _read(CONTROLLERS_DIR / 'workflow_pages.py')
        ast.parse(src)
        self.assertIn('asset_version', src)
        self.assertIn("'lc_ibom_css_v': asset_version('static/src/css/workflow_ibom.css')", src)
        self.assertIn("'lc_ibom_parser_v': asset_version('static/src/js/ibom_parser.js')", src)
        self.assertIn("'lc_ibom_viewer_v': asset_version('static/src/js/ibom_viewer.js')", src)

    def test_workflow_project_xml_has_ibom_modals_csp_safe_and_no_select(self):
        raw = _read(VIEWS / 'workflow_project.xml')
        ET.fromstring(raw)
        visible = _strip_xml_comments(raw)

        for marker in (
            'data-lc-ibom-upload-modal=""',
            'data-lc-ibom-dropzone=""',
            'data-lc-ibom-file=""',
            'data-lc-action="ibom-upload-confirm"',
            'data-lc-ibom-modal=""',
            'data-lc-ibom-layer="top"',
            'data-lc-ibom-layer="bottom"',
            'data-lc-ibom-layer="both"',
            'data-lc-ibom="bom-list"',
            'data-lc-ibom="canvas"',
            'data-lc-ibom="inspector-body"',
            'workflow_ibom.css',
            'ibom_parser.js',
            'ibom_viewer.js',
        ):
            with self.subTest(marker=marker):
                self.assertIn(marker, visible)

        self.assertIsNone(re.search(r'<script(?![^>]*\bsrc=)[^>]*>', visible))
        self.assertIsNone(re.search(r'\son[a-z]+\s*=', visible, re.I))
        self.assertNotIn('javascript:', visible.lower())
        self.assertNotIn('http://', visible.lower())
        self.assertNotIn('https://', visible.lower())

        for comment in re.findall(r'<!--(.*?)-->', raw, flags=re.S):
            self.assertNotIn('--', comment)

        ibom_section = visible.split('data-lc-ibom-upload-modal=""', 1)[1]
        self.assertNotIn('<select', ibom_section.lower())

    def test_js_modules_are_csp_safe_and_avoid_stock_writes(self):
        for rel in ('ibom_parser.js', 'ibom_viewer.js', 'pages/projects.js'):
            text = _strip_js_comments(_read(JS_DIR / rel))
            for pattern in FORBIDDEN_JS:
                with self.subTest(file=rel, pattern=pattern):
                    self.assertIsNone(re.search(pattern, text), '%s 含禁止写法: %s' % (rel, pattern))
            for forbidden_model in ('stock.quant', 'stock.move', 'lab_move_stock'):
                with self.subTest(file=rel, model=forbidden_model):
                    self.assertNotIn(forbidden_model, text)

    def test_projects_js_wires_ibom_open_and_upload_with_permission_gate(self):
        js = _strip_js_comments(_read(JS_DIR / 'pages' / 'projects.js'))
        self.assertIn("LC.rpc('boardIbomGet'", js)
        self.assertIn("LC.rpc('boardIbomSave'", js)
        self.assertIn('function canEditProject(project)', js)
        self.assertIn('LC_IBOM_PARSER.parseIbomHtml', js)
        self.assertIn('LC_IBOM_VIEWER.open', js)
        self.assertIn('打开交互式 BOM', js)
        self.assertIn('上传 iBOM HTML', js)

    def test_ibom_viewer_js_implements_mirror_highlight_inventory_and_local_progress(self):
        js = _strip_js_comments(_read(JS_DIR / 'ibom_viewer.js'))
        self.assertIn("state.viewLayer === 'bottom'", js)
        self.assertIn('2 * state.cx -', js)
        self.assertIn("localStorage", js)
        self.assertIn("'lc_ibom_progress:'", js)
        self.assertIn('stock_index', js)
        self.assertIn('primary_location_code', js)
        self.assertIn('trace_code', js)
        self.assertIn('shortage_qty', js)
        self.assertIn('DOMParser', js)
        self.assertNotIn('supplier_search', js)

    def test_ibom_viewer_preserves_desktop_bom_scroll_and_syncs_progress_in_place(self):
        js = _strip_js_comments(_read(JS_DIR / 'ibom_viewer.js'))

        def function_body(name):
            marker = '    function ' + name + '('
            start = js.find(marker)
            self.assertGreaterEqual(start, 0, '缺少函数 ' + name)
            end = js.find('\n    function ', start + len(marker))
            return js[start:end if end != -1 else len(js)]

        for name in ('resetProgress', 'toggleDesignatorFlag', 'toggleGroupFlag'):
            body = function_body(name)
            with self.subTest(function=name):
                self.assertIn('syncBomProgressState();', body)
                self.assertNotIn('renderBomList(', body)

        self.assertIn('function syncBomProgressState()', js)
        self.assertIn('var previousScrollTop = els.bomList.scrollTop;', js)
        self.assertIn('els.bomList.scrollTop = previousScrollTop;', js)
        self.assertIn('renderBomList({ resetScroll: true });', js)
        self.assertIn('data-lc-ibom-flag', js)
        self.assertIn('data-lc-ibom-designator', js)
        self.assertIn('function groupDisplayValue(group)', js)
        self.assertIn('isTemplateText(group.value)', js)

    def test_workflow_ibom_css_tokens_scoping_and_responsive(self):
        team_css = _read(CSS_DIR / 'team.css')
        ibom_css = _read(CSS_DIR / 'workflow_ibom.css')

        defined = set(re.findall(r'(--[A-Za-z0-9_-]+)\s*:', team_css + '\n' + ibom_css))
        referenced = set(re.findall(r'var\(\s*(--[A-Za-z0-9_-]+)\s*\)', ibom_css))
        self.assertEqual(sorted(referenced - defined), [])

        # All selectors scoped under body.lc-body
        preludes = _css_preludes(ibom_css)
        self.assertTrue(preludes)
        unscoped = [s for s in preludes if not all(part.strip().startswith('body.lc-body') for part in s.split(','))]
        self.assertEqual(unscoped, [], 'Unscoped CSS selectors: %s' % unscoped)

        # No lime fill with white text
        for block in re.findall(r'\{([^}]*)\}', ibom_css):
            if 'var(--lime)' in block and re.search(r'background\s*:\s*var\(--lime\)', block):
                self.assertNotRegex(block, r'color\s*:\s*#(?:fff|ffffff)\b', re.I)

        # Opaque dialog backgrounds & responsive rules
        self.assertIn('rgba(17, 20, 24, 0.96)', ibom_css)
        self.assertIn('@media (max-width: 1199px)', ibom_css)
        self.assertIn('@media (max-width: 900px)', ibom_css)
        self.assertIn('@media (max-width: 560px)', ibom_css)
        self.assertIn('@media (any-pointer: coarse)', ibom_css)

    def test_parser_output_passes_backend_ibom_schema_validator(self):
        node = shutil.which('node')
        if not node or not IBOM_SCHEMA_PATH.is_file():
            self.skipTest('node 或 lab_workflow/tools/ibom_schema.py 不可用')

        spec = importlib.util.spec_from_file_location('ibom_schema_check', str(IBOM_SCHEMA_PATH))
        ibom_schema = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(ibom_schema)

        fixture_html = (
            '<!DOCTYPE html><html><body><script>'
            'window.files = {};'
            'window.files.bom_merge = {"bom":[{"Designator":"R1","Value":"10k","Footprint":"R0603","Supplier Part":"C25804"}]};'
            'window.files.web = {"boardName":"ContractBoard","outline":[[[0,0],[50,0],[50,30],[0,30]],[[10,10],[15,10],[15,15],[10,15]]],'
            '"layers":{"1":[{"start":[1,2],"end":[5,6],"width":0.2}]},"components":[{"ref":"R1","layer":"F","x":12,"y":18,"rotation":90,'
            '"pads":[{"pos":[12,18.7],"size":[0.9,0.8],"shape":"rect","angle":90,"layers":["F"]}]}]};'
            '</script></body></html>'
        )
        script = (
            "const parser = require(%s);"
            "const res = parser.parseIbomHtml(%s);"
            "process.stdout.write(JSON.stringify(res.ibom));"
        ) % (json.dumps(str(JS_DIR / 'ibom_parser.js')), json.dumps(fixture_html))

        proc = subprocess.run([node, '-e', script], capture_output=True, text=True, check=True)
        clean = ibom_schema.validate_and_sanitize_ibom(proc.stdout)
        self.assertEqual(clean['schema_version'], 1)
        self.assertEqual(clean['unit'], 'mm')
        self.assertIs(clean['y_up'], True)
        self.assertEqual(len(clean['outline']), 2)
        self.assertEqual(clean['components'][0]['lcsc_code'], 'C25804')
        self.assertIn('top_svg', clean['surfaces'])


if __name__ == '__main__':
    unittest.main()
