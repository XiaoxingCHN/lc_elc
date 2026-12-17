# -*- coding: utf-8 -*-
"""Contract tests for Wave 2A board iBOM models, service layer, and controller."""

import ast
import os
import re
import unittest

_HERE = os.path.dirname(os.path.abspath(__file__))
_ADDON = os.path.abspath(os.path.join(_HERE, '..'))
_PROJECT_MODEL = os.path.join(_ADDON, 'models', 'lab_project.py')
_PROJECT_API_MODEL = os.path.join(_ADDON, 'models', 'lab_project_api.py')
_PROJECT_CONTROLLER = os.path.join(_ADDON, 'controllers', 'lab_project_api.py')


def _read(path):
    with open(path, encoding='utf-8') as handle:
        return handle.read()


class TestIbomBackendContract(unittest.TestCase):

    def test_board_model_has_sha256_and_updated_at_fields(self):
        src = _read(_PROJECT_MODEL)
        self.assertIn("ibom_json = fields.Text(", src)
        self.assertIn("ibom_sha256 = fields.Char(", src)
        self.assertIn("ibom_updated_at = fields.Datetime(", src)
        self.assertIn("'has_ibom': bool(self.ibom_json)", src)
        self.assertIn("'ibom_sha256': self.ibom_sha256 or None", src)
        self.assertIn("'ibom_updated_at':", src)

    def test_controller_exposes_exact_jsonrpc_user_routes(self):
        src = _read(_PROJECT_CONTROLLER)
        for route, method in (
            ('/projects/board/ibom_save', 'lab_board_ibom_save'),
            ('/projects/board/ibom_get', 'lab_board_ibom_get'),
        ):
            self.assertEqual(src.count("API + '%s'" % route), 1, route)
            self.assertIn('.%s(' % method, src)
        pattern = re.compile(
            r"@http\.route\(API \+ '/projects/board/ibom_(?:save|get)',\s*"
            r"type='jsonrpc',\s*auth='user',\s*methods=POST,\s*csrf=False\)\s*"
            r"@envelope"
        )
        self.assertEqual(len(pattern.findall(src)), 2)

    def test_service_method_signatures_and_invariants(self):
        src = _read(_PROJECT_API_MODEL)
        tree = ast.parse(src)
        methods = {}
        for node in ast.walk(tree):
            if isinstance(node, ast.FunctionDef) and node.name in (
                'lab_board_ibom_save',
                'lab_board_ibom_get',
                '_lab_board_stock_index',
            ):
                methods[node.name] = node

        save_fn = methods['lab_board_ibom_save']
        self.assertEqual(
            [a.arg for a in save_fn.args.args],
            ['self', 'board_id', 'ibom', 'project_id', 'import_bom_lines'],
        )
        save_decs = [ast.unparse(d) for d in save_fn.decorator_list]
        self.assertIn('internal_only', save_decs)

        get_fn = methods['lab_board_ibom_get']
        self.assertEqual(
            [a.arg for a in get_fn.args.args],
            ['self', 'board_id', 'project_id', 'include_layout'],
        )

        # Business invariants: never mix catalog_stock, never auto-create board,
        # never overwrite confirmed BOM. Check AST nodes (excluding docstrings).
        docstring_ids = {
            id(n.body[0].value)
            for n in ast.walk(tree)
            if isinstance(n, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef))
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
        self.assertIn("ibom_schema.validate_and_sanitize_ibom", src)
        self.assertIn("confirmed_bom_exists", src)

        stock_src = ast.get_source_segment(src, methods['_lab_board_stock_index'])
        self.assertIsNotNone(stock_src)
        for required_key in (
            "'lcsc_code':",
            "'item_key':",
            "'name':",
            "'product_id':",
            "'available_qty':",
            "'on_hand_qty':",
            "'primary_location_code':",
            "'primary_location_name':",
            "'bags':",
            "'occupied_qty':",
            "'shortage_qty':",
        ):
            self.assertIn(required_key, stock_src)
        self.assertIn("self.env['stock.quant']", stock_src)
        self.assertIn("self.env['lab.bag']", stock_src)


if __name__ == '__main__':
    unittest.main()
