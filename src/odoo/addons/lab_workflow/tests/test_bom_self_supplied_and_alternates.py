# -*- coding: utf-8 -*-
"""Wave 4B pure-Python tests: BOM 4-bucket evaluation, self-supplied, and alternates."""

import ast
import importlib.util
import os
import re
import sys
import unittest
from decimal import Decimal

_HERE = os.path.dirname(os.path.abspath(__file__))
_ADDON = os.path.abspath(os.path.join(_HERE, '..'))
_TOOLS = os.path.join(_ADDON, 'tools')

_spec = importlib.util.spec_from_file_location(
    'project_materials', os.path.join(_TOOLS, 'project_materials.py'))
project_materials = importlib.util.module_from_spec(_spec)
sys.modules['project_materials'] = project_materials
_spec.loader.exec_module(project_materials)


def _read(rel_path):
    with open(os.path.join(_ADDON, rel_path), encoding='utf-8') as handle:
        return handle.read()


class TestBackwardCompatibility(unittest.TestCase):

    def test_omitted_is_self_supplied_preserves_legacy_behavior(self):
        rows = project_materials.parse_rows([
            {'item_key': 'lcsc:C1', 'quantity_per_set': 2, 'product_template_id': 7},
        ])
        self.assertFalse(rows[0]['is_self_supplied'])
        self.assertEqual(rows[0]['alternates'], [])

        # Snapshot hash stays deterministic and ignores omitted defaults
        h1 = project_materials.snapshot_hash(
            [{'item_key': 'lcsc:C1', 'quantity_per_set': 2}], 'eda', 'b.pcb')
        h2 = project_materials.snapshot_hash(
            [{'item_key': 'lcsc:C1', 'quantity_per_set': 2,
              'is_self_supplied': False, 'alternates': []}], 'eda', 'b.pcb')
        self.assertEqual(h1, h2)

        preview = project_materials.build_preview(
            [{'item_key': 'lcsc:C1', 'quantity_per_set': 2, 'product_template_id': 7}],
            5,
            {'lab:7': {'confirmed': True, 'available_qty': 6}},
        )
        self.assertEqual(preview['can_build_sets'], 3)
        self.assertEqual(preview['shortage'][0]['shortage'], 4)

    def test_self_supplied_in_preview_does_not_drag_can_build_sets(self):
        preview = project_materials.build_preview(
            [
                {'item_key': 'lcsc:C1', 'quantity_per_set': 1, 'product_template_id': 7},
                {'item_key': 'lcsc:C999', 'quantity_per_set': 2, 'is_self_supplied': True},
            ],
            3,
            {'lab:7': {'confirmed': True, 'available_qty': 6}},
        )
        # C999 is unconfirmed in warehouse, yet self-supplied so it does not mark unknown or 0 sets
        self.assertFalse(preview['unknown'])
        self.assertEqual(preview['can_build_sets'], 6)
        self.assertEqual(preview['shortage'], [])


class TestAlternatesParsing(unittest.TestCase):

    def test_parse_alternates_normalizes_and_deduplicates(self):
        parsed = project_materials.parse_alternates([
            {'lcsc_code': 'c00200', 'source': 'equivalent', 'note': '  pin compatible  '},
            {'lcsc_code': 'C200', 'source': 'manual'},  # duplicate C200 skipped
            {'catalog_code': 'c300', 'source': 'VALUE_MATCH'},
            {'lcsc_code': 'C400'},  # omitted source defaults to manual
        ])
        self.assertEqual(parsed, [
            {'lcsc_code': 'C200', 'source': 'equivalent', 'note': 'pin compatible'},
            {'lcsc_code': 'C300', 'source': 'value_match'},
            {'lcsc_code': 'C400', 'source': 'manual'},
        ])
        serialized = project_materials.serialize_alternates(parsed)
        self.assertEqual(project_materials.parse_alternates(serialized), parsed)

    def test_parse_alternates_rejects_invalid_inputs(self):
        for bad in (
            'not-json',
            {'lcsc_code': 'C1'},
            [{'lcsc_code': 'BAD'}],
            [{'lcsc_code': 'C1', 'source': 'unknown_src'}],
            [{'lcsc_code': 'C%d' % i, 'source': 'manual'} for i in range(1, 25)],
        ):
            with self.assertRaises(project_materials.MaterialError, msg=repr(bad)):
                project_materials.parse_alternates(bad)


class TestFourBucketEvaluation(unittest.TestCase):

    def test_four_buckets_and_readiness_excludes_self_supplied(self):
        lines = [
            # 1) stocked: req 10, occupied 4 -> net 6 <= primary 8
            {
                'item_key': 'lcsc:C10',
                'catalog_code': 'C10',
                'required_qty': 10,
                'occupied_qty': 4,
            },
            # 2) alternate_satisfied: req 5, primary 2 -> rem 3 <= alt C11 (5)
            {
                'item_key': 'lcsc:C20',
                'catalog_code': 'C20',
                'required_qty': 5,
                'occupied_qty': 0,
                'alternates': [{'lcsc_code': 'C11', 'source': 'equivalent'}],
            },
            # 3) shortage: req 8, primary 1, alt C12 only has 2 < rem 7
            {
                'item_key': 'lcsc:C30',
                'catalog_code': 'C30',
                'required_qty': 8,
                'occupied_qty': 0,
                'alternates': [{'lcsc_code': 'C12', 'source': 'value_match'}],
            },
            # 4) self_supplied: req 100, warehouse stock 0 -> excluded from shortage & denominator
            {
                'item_key': 'lcsc:C40',
                'catalog_code': 'C40',
                'required_qty': 100,
                'occupied_qty': 0,
                'is_self_supplied': True,
            },
            # 5) another self_supplied
            {
                'item_key': 'lab:99',
                'required_qty': 50,
                'is_self_supplied': True,
            },
        ]
        stock = {'C10': 8, 'C20': 2, 'C11': 5, 'C30': 1, 'C12': 2}
        res = project_materials.evaluate_bom_buckets(lines, stock_by_code=stock)

        self.assertEqual([item['bucket'] for item in res['items']], [
            'stocked',
            'alternate_satisfied',
            'shortage',
            'self_supplied',
            'self_supplied',
        ])
        self.assertEqual(res['bucket_counts'], {
            'stocked': 1,
            'alternate_satisfied': 1,
            'shortage': 1,
            'self_supplied': 2,
        })
        # Self-supplied lines have 0 shortage; only C30 contributes (8 - 1 = 7)
        self.assertEqual(res['items'][0]['shortage_qty'], 0)
        self.assertEqual(res['items'][1]['shortage_qty'], 0)
        self.assertEqual(res['items'][1]['alternate_used']['lcsc_code'], 'C11')
        self.assertEqual(res['items'][1]['alternate_used']['source'], 'equivalent')
        self.assertEqual(res['items'][1]['alternate_used']['used_quantity'], 3)
        self.assertEqual(res['items'][2]['shortage_qty'], 7)
        self.assertIsNone(res['items'][2]['alternate_used'])
        self.assertEqual(res['items'][3]['shortage_qty'], 0)
        self.assertEqual(res['items'][4]['shortage_qty'], 0)
        self.assertEqual(res['warehouse_shortage_total'], 7)

        # Readiness denominator is 3 (stocked + alternate_satisfied + shortage), NOT 5!
        self.assertEqual(res['readiness_denominator'], 3)
        self.assertEqual(res['readiness_satisfied'], 2)
        self.assertAlmostEqual(res['readiness_ratio'], round(2 / 3, 4))

    def test_no_double_counting_alternates_across_two_bom_lines(self):
        # Shared alternate C999 has 10 units in lab stock.
        # Line 1 needs 6 -> satisfied by C999 (leaves 4).
        # Line 2 needs 6 -> only 4 remains in C999 -> MUST be shortage, not alternate_satisfied!
        lines = [
            {
                'item_key': 'lcsc:C101',
                'catalog_code': 'C101',
                'required_qty': 6,
                'alternates': [{'lcsc_code': 'C999', 'source': 'equivalent'}],
            },
            {
                'item_key': 'lcsc:C102',
                'catalog_code': 'C102',
                'required_qty': 6,
                'alternates': [{'lcsc_code': 'C999', 'source': 'value_match'}],
            },
        ]
        res = project_materials.evaluate_bom_buckets(lines, stock_by_code={'C999': 10})
        self.assertEqual(res['items'][0]['bucket'], 'alternate_satisfied')
        self.assertEqual(res['items'][0]['shortage_qty'], 0)
        self.assertEqual(res['items'][0]['alternate_used']['used_quantity'], 6)

        self.assertEqual(res['items'][1]['bucket'], 'shortage')
        self.assertEqual(res['items'][1]['shortage_qty'], 6)
        self.assertIsNone(res['items'][1]['alternate_used'])
        self.assertEqual(res['warehouse_shortage_total'], 6)

    def test_primary_demand_takes_priority_over_other_line_alternate(self):
        # Line 1 needs C200 as alternate (appearing first in BOM).
        # Line 2 needs C200 as PRIMARY material.
        # C200 has 10 units; Line 2 needs 7 as primary -> leaves 3 for Line 1 alternate.
        # Line 1 needs 5 -> only 3 left -> Line 1 is shortage, Line 2 is stocked!
        lines = [
            {
                'item_key': 'lcsc:C100',
                'catalog_code': 'C100',
                'required_qty': 5,
                'alternates': [{'lcsc_code': 'C200', 'source': 'manual'}],
            },
            {
                'item_key': 'lcsc:C200',
                'catalog_code': 'C200',
                'required_qty': 7,
            },
        ]
        res = project_materials.evaluate_bom_buckets(lines, stock_by_code={'C200': 10})
        self.assertEqual(res['items'][0]['bucket'], 'shortage')
        self.assertEqual(res['items'][0]['shortage_qty'], 5)
        self.assertEqual(res['items'][1]['bucket'], 'stocked')
        self.assertEqual(res['items'][1]['shortage_qty'], 0)

    def test_insufficient_first_line_does_not_lock_alternate_away_from_second_line(self):
        # C999 has 5 units. Line 1 needs 8 (cannot be satisfied by C999),
        # Line 2 needs 4 -> Line 2 CAN still be alternate_satisfied by C999!
        lines = [
            {
                'item_key': 'lcsc:C1',
                'catalog_code': 'C1',
                'required_qty': 8,
                'alternates': [{'lcsc_code': 'C999', 'source': 'equivalent'}],
            },
            {
                'item_key': 'lcsc:C2',
                'catalog_code': 'C2',
                'required_qty': 4,
                'alternates': [{'lcsc_code': 'C999', 'source': 'equivalent'}],
            },
        ]
        res = project_materials.evaluate_bom_buckets(lines, stock_by_code={'C999': 5})
        self.assertEqual(res['items'][0]['bucket'], 'shortage')
        self.assertEqual(res['items'][1]['bucket'], 'alternate_satisfied')
        self.assertEqual(res['items'][1]['alternate_used']['used_quantity'], 4)

    def test_all_self_supplied_readiness_is_100_percent(self):
        res = project_materials.evaluate_bom_buckets([
            {'item_key': 'lcsc:C1', 'required_qty': 2, 'is_self_supplied': True},
        ])
        self.assertEqual(res['bucket_counts']['self_supplied'], 1)
        self.assertEqual(res['readiness_denominator'], 0)
        self.assertEqual(res['readiness_ratio'], 1.0)
        self.assertEqual(res['warehouse_shortage_total'], 0)


class TestWorkflowBomContract(unittest.TestCase):

    def test_bom_line_model_exposes_self_supplied_and_alternates(self):
        src = _read(os.path.join('models', 'lab_project.py'))
        self.assertIn('is_self_supplied = fields.Boolean(', src)
        self.assertIn('alternate_codes_json = fields.Text(', src)
        self.assertIn("'is_self_supplied': bool(self.is_self_supplied)", src)
        self.assertIn("'alternates': alternates", src)

    def test_controller_and_service_expose_bom_line_update_and_shortage_buckets(self):
        ctrl = _read(os.path.join('controllers', 'lab_project_api.py'))
        self.assertEqual(ctrl.count("API + '/projects/bom_line/update'"), 1)
        pattern = re.compile(
            r"@http\.route\(API \+ '/projects/bom_line/update',\s*"
            r"type='jsonrpc',\s*auth='user',\s*methods=POST,\s*csrf=False\)\s*@envelope"
        )
        self.assertIsNotNone(pattern.search(ctrl))
        self.assertIn('lab_bom_line_update(', ctrl)

        api_src = _read(os.path.join('models', 'lab_project_api.py'))
        tree = ast.parse(api_src)
        methods = {
            node.name: node for node in ast.walk(tree)
            if isinstance(node, ast.FunctionDef)
        }
        self.assertIn('lab_bom_line_update', methods)
        decs = [ast.unparse(d) for d in methods['lab_bom_line_update'].decorator_list]
        self.assertIn('internal_only', decs)

        shortage_src = ast.get_source_segment(api_src, methods['lab_project_shortage'])
        for key in (
            "'is_self_supplied':",
            "'alternates':",
            "'bucket':",
            "'bucket_counts':",
            "'warehouse_shortage_total':",
            "'readiness_ratio':",
            'evaluate_bom_buckets',
        ):
            self.assertIn(key, shortage_src)

        # Invariant: lab_project_api never mixes catalog_stock or lab.catalog.item
        docstring_ids = {
            id(n.body[0].value)
            for n in ast.walk(tree)
            if isinstance(n, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef))
            and n.body and isinstance(n.body[0], ast.Expr)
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


if __name__ == '__main__':
    unittest.main()
