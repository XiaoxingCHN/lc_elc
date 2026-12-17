# -*- coding: utf-8 -*-
"""Static/contract regressions for the dual-source catalog endpoint."""
import os
import re
import unittest

_HERE = os.path.dirname(os.path.abspath(__file__))
_ROOT = os.path.abspath(os.path.join(_HERE, '..', '..'))
_API = os.path.join(_ROOT, 'lab_catalog', 'controllers', 'catalog_api.py')
_COMMON = os.path.join(_ROOT, 'lab_team_web', 'controllers', 'common.py')
_TEAM_JS = os.path.join(_ROOT, 'lab_team_web', 'static', 'src', 'js', 'team.js')


def read(path):
    with open(path, encoding='utf-8') as handle:
        return handle.read()


class SupplierEndpointTest(unittest.TestCase):

    def test_supplier_route_is_session_authenticated(self):
        source = read(_API)
        self.assertRegex(source, r"@http\.route\('/lab/api/catalog/supplier_search'[^)]*auth='user'")

    def test_supplier_route_never_writes_stock(self):
        source = read(_API)
        start = source.index("def catalog_supplier_search")
        end = source.index('@http.route', start)
        body = source[start:end]
        self.assertNotIn('stock.move', body)
        self.assertNotIn('stock.quant', body)
        self.assertNotIn('lab_move_stock', body)

    def test_web_exposes_endpoint(self):
        self.assertIn("'catalogSupplierSearch': '/lab/api/catalog/supplier_search'",
                      read(_COMMON))


class DualSourceClientTest(unittest.TestCase):

    def test_web_requests_both_sources_and_merges_by_item_key(self):
        source = read(_TEAM_JS)
        self.assertIn('SUPPLIER_ENDPOINT', source)
        self.assertIn('mergeCatalogResults', source)
        self.assertLess(source.index('SEARCH_ENDPOINT'), source.index('SUPPLIER_ENDPOINT'))
        self.assertRegex(source, r'catalogStock|supplierStatus')


if __name__ == '__main__':
    unittest.main()