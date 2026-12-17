# -*- coding: utf-8 -*-
"""Stock-status filter contract for the unified catalog search (pure text)."""
import ast
import pathlib
import unittest


MODULE = pathlib.Path(__file__).resolve().parents[1]
MODEL = (MODULE / 'models' / 'lab_catalog_item.py').read_text(encoding='utf-8')
API = (MODULE / 'controllers' / 'catalog_api.py').read_text(encoding='utf-8')


class StockFilterContractTest(unittest.TestCase):
    def test_search_unified_accepts_out_of_stock_only_mode(self):
        self.assertIn('without_stock=False', MODEL)
        self.assertIn('stock_rank = 0 if stock_only else (1 if without_stock else None)', MODEL)
        self.assertIn("outer.append('rank = %s')", MODEL)
        self.assertIn("count_page_where = ' WHERE rank = %s'", MODEL)
        self.assertIn('count_args.append(stock_rank)', MODEL)

    def test_api_forwards_without_stock_and_does_not_offer_fetch_suggestion(self):
        self.assertIn(
            "without_stock=bool(params.get('without_stock'))", API)
        self.assertIn("or params.get('without_stock')", API)

    def test_catalog_version_was_bumped_for_the_api_change(self):
        manifest = ast.literal_eval(
            (MODULE / '__manifest__.py').read_text(encoding='utf-8'))
        parts = tuple(int(part) for part in manifest['version'].split('.'))
        self.assertGreaterEqual(parts, (19, 0, 2, 0, 32))


if __name__ == '__main__':
    unittest.main()
