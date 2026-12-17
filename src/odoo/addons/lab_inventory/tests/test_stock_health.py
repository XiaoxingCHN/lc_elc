# -*- coding: utf-8 -*-
"""Pure-Python unit tests for lab_inventory.tools.stock_health & model contract."""

import importlib.util
import os
import sys
import unittest

_HERE = os.path.dirname(os.path.abspath(__file__))
_ADDON = os.path.abspath(os.path.join(_HERE, '..'))
_SRC = os.path.join(_ADDON, 'tools', 'stock_health.py')

_spec = importlib.util.spec_from_file_location('stock_health', _SRC)
stock_health = importlib.util.module_from_spec(_spec)
sys.modules['stock_health'] = stock_health
_spec.loader.exec_module(stock_health)


class TestThresholdResolution(unittest.TestCase):

    def test_param_name_and_default(self):
        self.assertEqual(
            stock_health.PARAM_DEFAULT_THRESHOLD,
            'lab_inventory.default_low_stock_threshold',
        )
        self.assertEqual(stock_health.DEFAULT_LOW_STOCK_THRESHOLD, 0)

    def test_inherit_uses_global_default(self):
        self.assertEqual(stock_health.effective_threshold(-1, 0), 0)
        self.assertEqual(stock_health.effective_threshold(None, 0), 0)
        self.assertEqual(stock_health.effective_threshold(False, 5), 5)
        self.assertEqual(stock_health.effective_threshold(-1, 8), 8)
        self.assertEqual(stock_health.effective_threshold('', 4), 4)
        self.assertEqual(stock_health.effective_threshold(-5, 3), 3)

    def test_zero_explicitly_disables_even_when_global_positive(self):
        self.assertEqual(stock_health.effective_threshold(0, 10), 0)
        self.assertEqual(stock_health.effective_threshold('0', 10), 0)

    def test_positive_item_threshold_overrides_global(self):
        self.assertEqual(stock_health.effective_threshold(12, 0), 12)
        self.assertEqual(stock_health.effective_threshold(12, 5), 12)
        self.assertEqual(stock_health.effective_threshold(2, 10), 2)

    def test_negative_global_clamped_to_zero(self):
        self.assertEqual(stock_health.effective_threshold(-1, -7), 0)
        self.assertEqual(stock_health.effective_threshold(None, None), 0)

    def test_parse_threshold_value_validation(self):
        self.assertEqual(stock_health.parse_threshold_value(0, min_value=0), 0)
        self.assertEqual(stock_health.parse_threshold_value(15, min_value=0), 15)
        self.assertEqual(stock_health.parse_threshold_value(-1, min_value=-1), -1)
        self.assertEqual(stock_health.parse_threshold_value('7', min_value=-1), 7)

        for bad in (None, True, False, '', 1.5, 'abc'):
            with self.assertRaises(ValueError):
                stock_health.parse_threshold_value(bad, min_value=-1)
        with self.assertRaises(ValueError):
            stock_health.parse_threshold_value(-1, min_value=0)
        with self.assertRaises(ValueError):
            stock_health.parse_threshold_value(-2, min_value=-1)


class TestStockHealthClassification(unittest.TestCase):

    def test_empty_takes_precedence(self):
        self.assertEqual(stock_health.classify_stock_health(0, 0), 'empty')
        self.assertEqual(stock_health.classify_stock_health(0, 10), 'empty')
        self.assertEqual(stock_health.classify_stock_health(-2, 10), 'empty')
        self.assertEqual(stock_health.classify_stock_health(None, 5), 'empty')

    def test_threshold_zero_never_warns_low(self):
        # Confirmed rule: global default = 0 means unconfigured items only show empty vs ok.
        self.assertEqual(stock_health.classify_stock_health(1, 0), 'ok')
        self.assertEqual(stock_health.classify_stock_health(0.1, 0), 'ok')
        self.assertEqual(stock_health.classify_stock_health(100, 0), 'ok')

    def test_positive_threshold_low_and_ok_boundaries(self):
        self.assertEqual(stock_health.classify_stock_health(0.5, 5), 'low')
        self.assertEqual(stock_health.classify_stock_health(5, 5), 'low')
        self.assertEqual(stock_health.classify_stock_health(5.001, 5), 'ok')
        self.assertEqual(stock_health.classify_stock_health(6, 5), 'ok')


class TestProjectReadinessSort(unittest.TestCase):

    def test_closest_to_complete_first_then_fewest_shortages_then_name(self):
        projects = [
            {'project_id': 1, 'name': 'Beta', 'total_lines': 10, 'ready_lines': 5},
            {'project_id': 2, 'name': 'EmptyProj', 'total_lines': 0},
            {'project_id': 3, 'name': 'DoneA', 'total_lines': 4, 'ready_lines': 4},
            {'project_id': 4, 'name': 'TwoMissing', 'total_lines': 20, 'ready_lines': 18},
            {'project_id': 5, 'name': 'OneMissing', 'total_lines': 10, 'ready_lines': 9},
            {'project_id': 6, 'name': 'AlphaZero', 'total_lines': 3, 'ready_lines': 0},
            {'project_id': 7, 'name': 'DoneB', 'total_lines': 2, 'ready_lines': 2},
        ]
        ordered = stock_health.sort_projects_by_readiness(projects)
        self.assertEqual(
            [p['name'] for p in ordered],
            [
                'OneMissing',   # 0.90, 1 shortage
                'TwoMissing',   # 0.90, 2 shortages
                'Beta',         # 0.50, 5 shortages
                'AlphaZero',    # 0.00, 3 shortages
                'DoneA',        # 1.00 complete
                'DoneB',        # 1.00 complete
                'EmptyProj',    # total_lines == 0 -> dash fallback
            ],
        )
        self.assertEqual(ordered[0]['readiness_display'], '90%')
        self.assertEqual(ordered[0]['shortage_lines'], 1)
        self.assertEqual(ordered[4]['readiness_display'], '100%')
        self.assertIsNone(ordered[-1]['readiness_ratio'])
        self.assertEqual(ordered[-1]['readiness_display'], '—')

    def test_does_not_mutate_input_dicts(self):
        raw = [{'project_id': 1, 'name': 'P1', 'total_lines': 0}]
        ordered = stock_health.sort_projects_by_readiness(raw)
        self.assertNotIn('readiness_display', raw[0])
        self.assertEqual(ordered[0]['readiness_display'], '—')


class TestLabInventoryModelContract(unittest.TestCase):

    def test_product_template_has_threshold_field_default_inherit(self):
        with open(
            os.path.join(_ADDON, 'models', 'product_template.py'),
            encoding='utf-8',
        ) as handle:
            src = handle.read()
        self.assertIn('lab_low_stock_threshold = fields.Integer(', src)
        self.assertIn('default=-1', src)

    def test_manifest_version_bumped(self):
        with open(os.path.join(_ADDON, '__manifest__.py'), encoding='utf-8') as handle:
            src = handle.read()
        self.assertIn("'19.0.1.1.3'", src)


if __name__ == '__main__':
    unittest.main()
