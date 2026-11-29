# -*- coding: utf-8 -*-
"""项目用料 P0 纯逻辑测试（不依赖 Odoo/数据库）。

覆盖 ``tools/project_materials.py``：item_key/C 号规范化、套数与单套用量、
C 号与 item_key 冲突、需求归组（同一物料多行相加）、齐套计算（unknown/空 BOM/
重复引用同一 SN）、快照哈希。

运行（在 lab_workflow 目录下）::

    python -m unittest discover -s tests -p "test_project_materials_logic.py" -v
"""

import importlib.util
import os
import sys
import unittest
from decimal import Decimal

_HERE = os.path.dirname(os.path.abspath(__file__))
_TOOLS = os.path.abspath(os.path.join(_HERE, '..', 'tools'))

_spec = importlib.util.spec_from_file_location(
    'project_materials', os.path.join(_TOOLS, 'project_materials.py'))
project_materials = importlib.util.module_from_spec(_spec)
sys.modules['project_materials'] = project_materials
_spec.loader.exec_module(project_materials)


def _row(item_key='lcsc:C1', qty=1, **extra):
    row = {'item_key': item_key, 'quantity_per_set': qty}
    row.update(extra)
    return row


class TestNormalization(unittest.TestCase):

    def test_catalog_code(self):
        normalize = project_materials.normalize_catalog_code
        self.assertEqual(normalize('C1'), 'C1')
        self.assertEqual(normalize('c001'), 'C1')
        self.assertEqual(normalize('C007'), 'C7')
        self.assertEqual(normalize(' 42 '), 'C42')
        for bad in (None, '', 'C', 'Cx', 'C1x', 'C-1'):
            self.assertIsNone(normalize(bad), bad)

    def test_item_key(self):
        normalize = project_materials.normalize_item_key
        self.assertEqual(normalize('lcsc:c123'), 'lcsc:C123')
        self.assertEqual(normalize('C123'), 'lcsc:C123')
        self.assertEqual(normalize('lab:42'), 'lab:42')
        self.assertEqual(normalize('lab:0'), None)
        self.assertEqual(normalize('lab:abc'), None)
        self.assertIsNone(normalize(''))
        self.assertIsNone(normalize('hello'))

    def test_source(self):
        self.assertEqual(project_materials.normalize_source(None), 'manual')
        self.assertEqual(project_materials.normalize_source('EDA'), 'eda')
        with self.assertRaises(project_materials.MaterialError):
            project_materials.normalize_source('excel')


class TestNumbers(unittest.TestCase):

    def test_sets(self):
        parse = project_materials.parse_sets
        self.assertEqual(parse(5), 5)
        self.assertEqual(parse('5'), 5)
        self.assertEqual(parse(5.0), 5)
        for bad in (None, '', 0, -1, 1.5, '1.5', True, float('nan'), float('inf')):
            with self.assertRaises(project_materials.MaterialError, msg=repr(bad)):
                parse(bad)
        with self.assertRaises(project_materials.MaterialError):
            parse(project_materials.MAX_SETS + 1)

    def test_quantity_per_set(self):
        parse = project_materials.parse_quantity_per_set
        self.assertEqual(parse(2), Decimal('2'))
        self.assertEqual(parse('0.5'), Decimal('0.500000'))
        for bad in (None, '', 0, -1, True, float('nan'), float('inf')):
            with self.assertRaises(project_materials.MaterialError, msg=repr(bad)):
                parse(bad)
        with self.assertRaises(project_materials.MaterialError):
            parse(project_materials.MAX_QUANTITY + 1)

    def test_json_number(self):
        self.assertEqual(project_materials.json_number(Decimal('3')), 3)
        self.assertIsInstance(project_materials.json_number(Decimal('3')), int)
        self.assertEqual(project_materials.json_number(Decimal('2.5')), 2.5)
        self.assertIsNone(project_materials.json_number(None))


class TestRows(unittest.TestCase):

    def test_parse_basic_row(self):
        row = project_materials.parse_rows([_row('lcsc:c007', '0.5',
                                                  name='电阻',
                                                  designators=['R1', 'R2'])])[0]
        self.assertEqual(row['item_key'], 'lcsc:C7')
        self.assertEqual(row['catalog_code'], 'C7')
        self.assertEqual(row['qty_per_set'], Decimal('0.500000'))
        self.assertEqual(row['designators'], 'R1,R2')

    def test_qty_alias(self):
        row = project_materials.parse_rows(
            [{'item_key': 'lab:9', 'qty_per_set': 2}])[0]
        self.assertEqual(row['product_template_id'], 9)
        self.assertEqual(row['qty_per_set'], Decimal('2'))

    def test_catalog_conflict(self):
        with self.assertRaises(project_materials.MaterialError) as ctx:
            project_materials.parse_rows(
                [_row('lcsc:C1', 1, catalog_code='C2')])
        self.assertEqual(ctx.exception.reason, 'conflict')

    def test_lab_key_template_conflict(self):
        with self.assertRaises(project_materials.MaterialError) as ctx:
            project_materials.parse_rows(
                [{'item_key': 'lab:9', 'qty_per_set': 1,
                  'product_template_id': 10}])
        self.assertEqual(ctx.exception.reason, 'conflict')

    def test_invalid_item_key(self):
        with self.assertRaises(project_materials.MaterialError):
            project_materials.parse_rows([{'qty_per_set': 1}])
        with self.assertRaises(project_materials.MaterialError):
            project_materials.parse_rows([_row('lab:0')])

    def test_required_rows(self):
        with self.assertRaises(project_materials.MaterialError) as ctx:
            project_materials.parse_rows([], required=True)
        self.assertEqual(ctx.exception.reason, 'required')
        self.assertEqual(project_materials.parse_rows([]), [])

    def test_too_many_rows(self):
        rows = [_row() for _ in range(project_materials.MAX_ROWS + 1)]
        with self.assertRaises(project_materials.MaterialError):
            project_materials.parse_rows(rows)


class TestRequirements(unittest.TestCase):

    def test_same_item_multiple_rows_are_summed(self):
        rows = project_materials.parse_rows([
            _row('lcsc:C1', 1, product_template_id=7),
            _row('lcsc:C1', 1, product_template_id=7),
        ])
        groups = project_materials.aggregate_requirements(rows, 5)
        self.assertEqual(len(groups), 1)
        self.assertEqual(groups[0]['key'], 'lab:7')
        self.assertEqual(groups[0]['row_count'], 2)
        self.assertEqual(groups[0]['qty_per_set'], Decimal('2'))
        self.assertEqual(groups[0]['qty_required'], Decimal('10'))

    def test_distinct_templates_stay_separate(self):
        rows = project_materials.parse_rows([
            _row('lcsc:C1', 1, product_template_id=7),
            _row('lcsc:C1', 1, product_template_id=8),
        ])
        groups = project_materials.aggregate_requirements(rows, 1)
        self.assertEqual({group['key'] for group in groups}, {'lab:7', 'lab:8'})

    def test_empty_bom_is_zero_sets_not_infinite(self):
        result = project_materials.evaluate_requirements([], {})
        self.assertEqual(result['can_build_sets'], 0)
        self.assertFalse(result['unknown'])
        self.assertEqual(result['requirement'], [])

    def test_can_build_sets_and_shortage(self):
        rows = project_materials.parse_rows([_row('lcsc:C1', 2,
                                                  product_template_id=7)])
        groups = project_materials.aggregate_requirements(rows, 5)
        availability = {
            'lab:7': {'confirmed': True, 'available_qty': 6, 'unknown': False}}
        result = project_materials.evaluate_requirements(groups, availability)
        self.assertEqual(result['can_build_sets'], 3)
        self.assertFalse(result['unknown'])
        self.assertEqual(result['requirement'][0]['qty_required'], 10)
        self.assertEqual(result['requirement'][0]['shortage'], 4)
        self.assertEqual(result['shortage'][0]['shortage'], 4)

    def test_two_rows_same_sn_share_available_stock(self):
        rows = project_materials.parse_rows([
            _row('lab:7', 1),
            _row('lab:7', 1),
        ])
        groups = project_materials.aggregate_requirements(rows, 5)
        result = project_materials.evaluate_requirements(
            groups, {'lab:7': {'confirmed': True, 'available_qty': 6}})
        self.assertEqual(result['can_build_sets'], 3)
        self.assertEqual(result['requirement'][0]['qty_required'], 10)

    def test_unknown_row_makes_result_unknown(self):
        rows = project_materials.parse_rows([_row('lcsc:C1', 1)])
        groups = project_materials.aggregate_requirements(rows, 1)
        result = project_materials.evaluate_requirements(
            groups, {'lcsc:C1': {'confirmed': False, 'unknown': True,
                                 'reason': 'not_bound'}})
        self.assertIsNone(result['can_build_sets'])
        self.assertTrue(result['unknown'])
        self.assertEqual(result['unknown_items'][0]['reason'], 'not_bound')

    def test_missing_availability_is_unknown_not_zero(self):
        rows = project_materials.parse_rows([_row('lab:7', 1)])
        groups = project_materials.aggregate_requirements(rows, 1)
        result = project_materials.evaluate_requirements(groups, {})
        self.assertIsNone(result['can_build_sets'])
        self.assertTrue(result['unknown'])

    def test_zero_available_is_known_zero(self):
        rows = project_materials.parse_rows([_row('lab:7', 1)])
        groups = project_materials.aggregate_requirements(rows, 2)
        result = project_materials.evaluate_requirements(
            groups, {'lab:7': {'confirmed': True, 'available_qty': 0}})
        self.assertEqual(result['can_build_sets'], 0)
        self.assertFalse(result['unknown'])
        self.assertEqual(result['shortage'][0]['shortage'], 2)

    def test_fractional_quantities(self):
        rows = project_materials.parse_rows([_row('lab:7', '0.5')])
        groups = project_materials.aggregate_requirements(rows, 3)
        result = project_materials.evaluate_requirements(
            groups, {'lab:7': {'confirmed': True, 'available_qty': 2}})
        # 单套 0.5，需求 1.5，现货 2 -> 4 套
        self.assertEqual(result['can_build_sets'], 4)
        self.assertEqual(result['requirement'][0]['qty_required'], 1.5)

    def test_build_preview_entry(self):
        result = project_materials.build_preview(
            [_row('lcsc:C1', 1, product_template_id=7)],
            2,
            {'lab:7': {'confirmed': True, 'available_qty': 4}},
        )
        self.assertEqual(result['sets'], 2)
        self.assertEqual(result['can_build_sets'], 4)
        self.assertEqual(result['available_qty'][0]['available_qty'], 4)


class TestSnapshot(unittest.TestCase):

    def test_stable_hash(self):
        rows = [_row('lcsc:C1', 1, name='电阻')]
        first = project_materials.snapshot_hash(rows, 'eda', 'board.kicad_sch')
        second = project_materials.snapshot_hash(rows, 'eda', 'board.kicad_sch')
        self.assertEqual(first, second)
        other = project_materials.snapshot_hash(
            [{'item_key': 'lcsc:C1', 'quantity_per_set': 2, 'name': '电阻'}],
            'eda', 'board.kicad_sch')
        self.assertNotEqual(first, other)

    def test_source_changes_hash(self):
        rows = [_row('lcsc:C1', 1)]
        self.assertNotEqual(
            project_materials.snapshot_hash(rows, 'eda'),
            project_materials.snapshot_hash(rows, 'csv'))

    def test_hash_is_hex_sha256(self):
        value = project_materials.snapshot_hash([_row()])
        self.assertEqual(len(value), 64)
        self.assertTrue(all(char in '0123456789abcdef' for char in value))


if __name__ == '__main__':
    unittest.main(verbosity=2)