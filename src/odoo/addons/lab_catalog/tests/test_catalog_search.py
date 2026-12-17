# -*- coding: utf-8 -*-
"""Dual-source search behavior, without an Odoo runtime or network."""
import importlib.util
import os
import unittest

_HERE = os.path.dirname(os.path.abspath(__file__))
_SRC = os.path.abspath(os.path.join(_HERE, '..', 'tools', 'catalog_search.py'))


def load():
    spec = importlib.util.spec_from_file_location('catalog_search_test', _SRC)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class QueryKindTest(unittest.TestCase):

    def test_c_code_takes_smt_and_keyword_takes_candidate_search(self):
        search = load()
        self.assertEqual(search.query_plan(' C17414 '),
                         {'kind': 'c_code', 'query': 'C17414'})
        self.assertEqual(search.query_plan('0805W8F1002T5E'),
                         {'kind': 'mpn', 'query': '0805W8F1002T5E'})
        self.assertEqual(search.query_plan(' 10uF 16V '),
                         {'kind': 'keyword', 'query': '10uF 16V'})

    def test_local_identifier_is_not_sent_to_supplier(self):
        search = load()
        self.assertIsNone(search.query_plan('LAB-000025'))
        self.assertIsNone(search.query_plan(''))


class SupplierResponseTest(unittest.TestCase):

    def setUp(self):
        self.search = load()

    def test_smt_becomes_supplier_only_card(self):
        card = self.search.smt_card({'componentId': 18102, 'componentCode': 'C17414',
            'componentName': '10kΩ ±1% 125mW 厚膜电阻',
            'componentType': '贴片电阻', 'componentModel': '0805W8F1002T5E',
            'componentSpecification': '0805', 'componentBrand': '厚声',
            'stockNum': 100, 'paramTextAll': '阻值:10kΩ,精度:±1%'})
        self.assertEqual(card['item_key'], 'lcsc:C17414')
        self.assertEqual(card['source'], 'lcsc_smt')
        self.assertIsNone(card['lab_quantity'])
        self.assertFalse(card['has_stock'])
        self.assertEqual(card['catalog_stock'], 100)
        self.assertEqual(card['category_name'], '贴片电阻')
        self.assertEqual(card['parameters'][0], {'name': '阻值', 'value': '10kΩ'})

    def test_smt_first_tier_price_is_displayed_without_inventing_one(self):
        row = {'componentCode': 'C1', 'smtComponentPriceInfoVOList': [
            {'startNumber': 100, 'endNumber': -1, 'productPrice': 0.02},
            {'startNumber': 1, 'endNumber': 99, 'productPrice': 0.03}]}
        self.assertEqual(self.search.smt_card(row)['price'], 0.03)
        self.assertIsNone(self.search.smt_card({'componentCode': 'C1'})['price'])

    def test_smt_mismatch_cannot_impersonate_the_query(self):
        with self.assertRaises(ValueError):
            self.search.smt_card({'componentCode': 'C2'}, expected='C17414')

    def test_candidate_card_is_explicitly_supplier_only(self):
        card = self.search.candidate_card({'catalog_code': 'C2', 'name': '10uF',
            'mpn': 'ABC-10', 'brand': 'Example', 'package': 'C0603'})
        self.assertEqual(card['source'], 'lcsc_search')
        self.assertFalse(card['has_stock'])
        self.assertEqual(card['catalog_stock'], None)


class MergeTest(unittest.TestCase):

    def test_same_c_code_merges_without_overwriting_local_identity(self):
        search = load()
        local = [{'item_key': 'lcsc:C17414', 'catalog_code': 'C17414',
                  'name': 'LAB-000025', 'lab_quantity': 48,
                  'lab_available_quantity': 40, 'has_stock': True,
                  'lab_template_ids': [25]}]
        supplier = [{'item_key': 'lcsc:C17414', 'name': '10kΩ 电阻',
                     'catalog_stock': 100, 'mpn': '0805W8F1002T5E'}]
        merged = search.merge_results(local, supplier)
        self.assertEqual(len(merged), 1)
        self.assertEqual(merged[0]['name'], 'LAB-000025')
        self.assertEqual(merged[0]['lab_quantity'], 48)
        self.assertEqual(merged[0]['lab_available_quantity'], 40)
        self.assertEqual(merged[0]['lab_template_ids'], [25])
        self.assertEqual(merged[0]['mpn'], '0805W8F1002T5E')
        self.assertEqual(merged[0]['catalog_stock'], 100)
        self.assertEqual(merged[0]['supplier_status'], 'ready')

    def test_unrelated_results_remain_separate(self):
        search = load()
        merged = search.merge_results(
            [{'item_key': 'lab:25', 'lab_quantity': 4, 'has_stock': True}],
            [{'item_key': 'lcsc:C2', 'lab_quantity': None, 'has_stock': False}])
        self.assertEqual([item['item_key'] for item in merged], ['lab:25', 'lcsc:C2'])

    def test_stock_only_does_not_hide_supplier_facts_for_local_card(self):
        search = load()
        local = [{'item_key': 'lcsc:C1', 'has_stock': True, 'lab_quantity': 1}]
        supplier = [{'item_key': 'lcsc:C1', 'catalog_stock': 100},
                    {'item_key': 'lcsc:C2', 'catalog_stock': 100}]
        self.assertEqual(len(search.merge_results(local, supplier, stock_only=True)), 1)


if __name__ == '__main__':
    unittest.main()
