# -*- coding: utf-8 -*-
"""Static contract tests for Web LCSC Order Import UI (Wave 3A)."""

import re
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

MODULE = Path(__file__).resolve().parent.parent
VIEWS = MODULE / 'views'
JS_DIR = MODULE / 'static' / 'src' / 'js'
CSS_DIR = MODULE / 'static' / 'src' / 'css'


def _read(path):
    return path.read_text(encoding='utf-8')


class LcscOrderWebContractTest(unittest.TestCase):

    def test_workflow_core_registers_import_endpoints(self):
        core = _read(JS_DIR / 'workflow_core.js')
        self.assertIn("pendingImportPreview: '/lab/api/inventory/pending/import_preview'", core)
        self.assertIn("pendingImportCommit: '/lab/api/inventory/pending/import_commit'", core)

    def test_workflow_receipt_xml_contains_import_panel_and_lock(self):
        raw = _read(VIEWS / 'workflow_receipt.xml')
        ET.fromstring(raw)
        visible = re.sub(r'<!--.*?-->', '', raw, flags=re.S)
        self.assertIn('data-lc-import="order"', visible)
        self.assertIn('data-lc-lock="import"', visible)
        self.assertIn('data-lc-lock-scope="receipts/import-commit"', visible)
        self.assertIn('data-lc-lock-endpoint="pendingImportCommit"', visible)
        self.assertIn('accept=".csv,.xlsx"', visible)
        self.assertIn('data-lc-table="import-preview"', visible)
        self.assertIn('data-lc-action="import-commit"', visible)
        self.assertIn('data-lc-action="import-print-created"', visible)
        # No native <select> added inside import section
        import_block = visible.split('data-lc-import="order"', 1)[1].split('</section>', 1)[0]
        self.assertNotIn('<select', import_block)
        # All <th> have scope="col"
        for match in re.finditer(r'<th\b[^>]*>', import_block):
            self.assertIn('scope="col"', match.group(0))

    def test_receipts_js_import_flow_and_safety(self):
        js = _read(JS_DIR / 'pages' / 'receipts.js')
        self.assertIn("endpoint: 'pendingImportCommit'", js)
        self.assertIn("LC.rpc('pendingImportPreview'", js)
        self.assertIn('ORDER_FILE_MAX_BYTES = 5 * 1024 * 1024', js)
        self.assertIn('matched_local', js)
        self.assertIn('matched_catalog', js)
        self.assertIn('missing_catalog', js)
        self.assertIn('invalid', js)
        self.assertIn("tone: 'success'", js)
        self.assertIn("tone: 'ok'", js)
        self.assertIn("tone: 'warn'", js)
        self.assertIn("tone: 'bad'", js)
        # Custom dropdown picker instead of native <select>
        self.assertIn('function buildTemplatePicker', js)
        self.assertNotIn("LC.el('select'", js.split('立创订单批量导入', 1)[1])
        # Post-commit batch label print hook
        self.assertIn("submitPdf('pending', createdIds", js)

    def test_workflow_receipt_css_tokens_and_responsive_stacking(self):
        team_css = _read(CSS_DIR / 'team.css')
        receipt_css = _read(CSS_DIR / 'workflow_receipt.css')
        defined = set(re.findall(r'(--[A-Za-z0-9_-]+)\s*:', team_css + '\n' + receipt_css))
        referenced = set(re.findall(r'var\(\s*(--[A-Za-z0-9_-]+)\s*\)', receipt_css))
        self.assertEqual(sorted(referenced - defined), [])

        # All selectors inside import section must be scoped under body.lc-body
        import_css = receipt_css.split('立创订单批量导入', 1)[1]
        cleaned = re.sub(r'/\*.*?\*/', '', import_css, flags=re.S)
        for line in cleaned.splitlines():
            s = line.strip()
            if s.endswith('{') and not s.startswith('@'):
                self.assertTrue(s.startswith('body.lc-body'), 'Unscoped selector: %s' % s)

        self.assertIn('data-lc-table="import-preview"', import_css)
        self.assertIn('min-width: 0', import_css)
        self.assertIn('content: attr(data-label)', import_css)
        self.assertIn('rgba(26, 30, 40, 0.96)', import_css)


if __name__ == '__main__':
    unittest.main()
