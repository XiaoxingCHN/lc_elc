# -*- coding: utf-8 -*-
"""Contract and pure-Python logic tests for Wave 3B threshold & health summary API."""

import ast
import importlib.util
import os
import re
import sys
import unittest

_HERE = os.path.dirname(os.path.abspath(__file__))
_WORKFLOW = os.path.abspath(os.path.join(_HERE, '..'))
_INVENTORY = os.path.abspath(os.path.join(_WORKFLOW, '..', 'lab_inventory'))

_MODEL_PATH = os.path.join(_WORKFLOW, 'models', 'lab_threshold_api.py')
_MODEL_INIT = os.path.join(_WORKFLOW, 'models', '__init__.py')
_CTRL_PATH = os.path.join(_WORKFLOW, 'controllers', 'lab_threshold_api.py')
_CTRL_INIT = os.path.join(_WORKFLOW, 'controllers', '__init__.py')
_STOCK_HEALTH_PATH = os.path.join(_INVENTORY, 'tools', 'stock_health.py')

_spec = importlib.util.spec_from_file_location('stock_health_wf_test', _STOCK_HEALTH_PATH)
stock_health = importlib.util.module_from_spec(_spec)
sys.modules['stock_health_wf_test'] = stock_health
_spec.loader.exec_module(stock_health)


def _read(path):
    with open(path, encoding='utf-8') as handle:
        return handle.read()


class TestThresholdControllerAndModelContract(unittest.TestCase):

    def test_init_files_wire_threshold_api(self):
        self.assertIn('from . import lab_threshold_api', _read(_MODEL_INIT))
        self.assertIn('from . import lab_threshold_api', _read(_CTRL_INIT))

    def test_controller_routes_and_auth(self):
        src = _read(_CTRL_PATH)
        for route, method in (
            ('/inventory/threshold_set', 'lab_inventory_threshold_set'),
            ('/inventory/health_summary', 'lab_inventory_health_summary'),
        ):
            self.assertEqual(src.count("API + '%s'" % route), 1, route)
            self.assertIn('.%s(' % method, src)

        pattern = re.compile(
            r"@http\.route\(API \+ '/inventory/(?:threshold_set|health_summary)',\s*"
            r"type='jsonrpc',\s*auth='user',\s*methods=POST,\s*csrf=False\)\s*"
            r"@envelope"
        )
        self.assertEqual(len(pattern.findall(src)), 2)

        # threshold_set must gate on group_lab_manager
        ts_idx = src.index('/inventory/threshold_set')
        hs_idx = src.index('/inventory/health_summary')
        self.assertIn('lab_workflow.group_lab_manager', src[ts_idx:hs_idx])

    def test_model_invariants_no_catalog_stock_and_manager_guard(self):
        src = _read(_MODEL_PATH)
        tree = ast.parse(src)

        docstring_ids = {
            id(n.body[0].value)
            for n in ast.walk(tree)
            if isinstance(
                n, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)
            )
            and n.body
            and isinstance(n.body[0], ast.Expr)
            and isinstance(n.body[0].value, ast.Constant)
        }
        for node in ast.walk(tree):
            if isinstance(node, ast.Attribute):
                self.assertNotEqual(node.attr, 'catalog_stock')
            elif isinstance(node, ast.Name):
                self.assertNotEqual(node.id, 'catalog_stock')
            elif (
                isinstance(node, ast.Constant)
                and isinstance(node.value, str)
                and id(node) not in docstring_ids
            ):
                self.assertNotIn('catalog_stock', node.value)
                self.assertNotEqual(node.value, 'lab.catalog.item')

        methods = {
            node.name: node
            for node in ast.walk(tree)
            if isinstance(node, ast.FunctionDef)
        }
        for name in (
            'lab_inventory_threshold_set',
            'lab_inventory_health_summary',
            '_lab_project_readiness_rows',
        ):
            self.assertIn(name, methods)

        set_src = ast.get_source_segment(src, methods['lab_inventory_threshold_set'])
        self.assertIn('_lab_threshold_require_manager', set_src)
        self.assertIn('lab_low_stock_threshold', set_src)
        self.assertIn('PARAM_DEFAULT_THRESHOLD', set_src)

        summary_src = ast.get_source_segment(src, methods['lab_inventory_health_summary'])
        self.assertIn('_lab_threshold_require_lab_read', summary_src)
        self.assertIn("self.env['stock.quant']", summary_src)
        self.assertIn("'default_threshold':", summary_src)
        self.assertIn("'counts':", summary_src)
        self.assertIn("'low_stock_items':", summary_src)
        self.assertIn("'project_readiness':", summary_src)
        self.assertIn('LOW_STOCK_TOP_LIMIT', summary_src)


class TestThresholdAndReadinessBehavior(unittest.TestCase):

    def test_global_default_zero_behavior(self):
        # Unconfigured items (-1) with global default 0 only distinguish empty vs ok.
        eff = stock_health.effective_threshold(-1, 0)
        self.assertEqual(eff, 0)
        self.assertEqual(stock_health.classify_stock_health(0, eff), 'empty')
        self.assertEqual(stock_health.classify_stock_health(1, eff), 'ok')

        # Item override > 0 triggers low warning when 0 < qty <= eff.
        item_eff = stock_health.effective_threshold(5, 0)
        self.assertEqual(item_eff, 5)
        self.assertEqual(stock_health.classify_stock_health(5, item_eff), 'low')
        self.assertEqual(stock_health.classify_stock_health(6, item_eff), 'ok')

        # Admin raises global default to 10; explicit item_threshold=0 still opts out.
        self.assertEqual(stock_health.effective_threshold(-1, 10), 10)
        self.assertEqual(stock_health.effective_threshold(0, 10), 0)
        self.assertEqual(stock_health.classify_stock_health(3, 0), 'ok')

    def test_project_readiness_ordering_and_dash_fallback(self):
        ordered = stock_health.sort_projects_by_readiness([
            {'project_id': 10, 'name': 'Unplanned', 'total_lines': 0},
            {'project_id': 11, 'name': 'HalfDone', 'total_lines': 10, 'ready_lines': 5},
            {'project_id': 12, 'name': 'AlmostReady', 'total_lines': 10, 'ready_lines': 9},
            {'project_id': 13, 'name': 'Completed', 'total_lines': 8, 'ready_lines': 8},
        ])
        self.assertEqual(
            [p['project_id'] for p in ordered],
            [12, 11, 13, 10],
        )
        self.assertEqual(ordered[0]['readiness_display'], '90%')
        self.assertEqual(ordered[2]['readiness_display'], '100%')
        self.assertIsNone(ordered[3]['readiness_ratio'])
        self.assertEqual(ordered[3]['readiness_display'], '—')


if __name__ == '__main__':
    unittest.main()
