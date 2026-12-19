# -*- coding: utf-8 -*-
"""V5 扫码/工作台后端契约的纯逻辑与静态检查（不依赖 Odoo/数据库）。"""

import ast
import importlib.util
import os
import re
import sys
import unittest


_HERE = os.path.dirname(os.path.abspath(__file__))
_MODULE = os.path.abspath(os.path.join(_HERE, '..'))
_TOOLS = os.path.join(_MODULE, 'tools')

_spec = importlib.util.spec_from_file_location(
    'v5_rules', os.path.join(_TOOLS, 'v5_rules.py'))
v5_rules = importlib.util.module_from_spec(_spec)
sys.modules['v5_rules'] = v5_rules
_spec.loader.exec_module(v5_rules)


def _read(*parts):
    with open(os.path.join(_MODULE, *parts), encoding='utf-8') as handle:
        return handle.read()


class TestV5IssueRules(unittest.TestCase):

    def test_project_omitted_defaults_to_personal(self):
        self.assertEqual(v5_rules.resolve_issue_project({}),
                         (None, '个人领用'))
        self.assertEqual(v5_rules.resolve_issue_project({'project': None}),
                         (None, '个人领用'))

    def test_explicit_empty_project_cannot_bypass(self):
        for params, field in (
            ({'project': ''}, 'project'),
            ({'project': '   '}, 'project'),
            ({'project_id': ''}, 'project_id'),
        ):
            with self.assertRaises(v5_rules.V5RuleError) as ctx:
                v5_rules.resolve_issue_project(params)
            self.assertEqual(ctx.exception.field, field)

    def test_project_id_overrides_text_and_missing_id_keeps_text(self):
        self.assertEqual(v5_rules.resolve_issue_project(
            {'project_id': '7', 'project': 'ignored'}), ('7', None))
        self.assertEqual(v5_rules.resolve_issue_project(
            {'project': ' 项目 A '}), (None, '项目 A'))

    def test_borrower_omitted_defaults_current_only_none_treated_same(self):
        self.assertEqual(v5_rules.resolve_issue_borrower({}, 42), 42)
        self.assertEqual(v5_rules.resolve_issue_borrower(
            {'borrower_id': None}, 42), 42)
        self.assertIs(v5_rules.resolve_issue_borrower(
            {'borrower_id': False}, 42), False)
        self.assertEqual(v5_rules.resolve_issue_borrower(
            {'borrower_id': ''}, 42), '')

    def test_void_reason_validation(self):
        self.assertEqual(v5_rules.validate_void_reason('  误建袋  '), '误建袋')
        for bad in (None, '', '   ', 7):
            with self.assertRaises(v5_rules.V5RuleError) as ctx:
                v5_rules.validate_void_reason(bad)
            self.assertEqual(ctx.exception.field, 'reason')
        with self.assertRaises(v5_rules.V5RuleError) as ctx:
            v5_rules.validate_void_reason('x' * 501)
        self.assertEqual(ctx.exception.reason, 'too_long')


class TestV5ContractBuilders(unittest.TestCase):

    def test_capabilities_and_reasons_shape(self):
        caps = v5_rules.build_capabilities(True, True, False)
        self.assertEqual(caps, {
            'can_view': True,
            'can_issue': True,
            'can_return': False,
            'can_issue_for_others': False,
            'can_manage_bag': False,
        })
        reason = v5_rules.capability_reason('NO_STOCK', '没有库存')
        self.assertEqual(reason, {'code': 'NO_STOCK', 'message': '没有库存'})
        reasons = v5_rules.build_capability_reasons(reason, None)
        self.assertEqual(reasons['issue'], reason)
        self.assertIsNone(reasons['return'])

    def test_todo_item_and_group_shape(self):
        action = v5_rules.build_next_action(
            'quick_return', '快捷归还', 'web',
            '/lab/return?issue_line_id=1', enabled=False, reason={
                'code': 'BAG_VOIDED', 'message': '袋已作废'})
        self.assertEqual(action['code'], 'quick_return')
        self.assertEqual(action['label'], '快捷归还')
        self.assertEqual(action['target'], 'web')
        self.assertEqual(action['deep_link'], '/lab/return?issue_line_id=1')
        self.assertFalse(action['enabled'])
        self.assertEqual(action['reason']['code'], 'BAG_VOIDED')

        item = v5_rules.build_todo_item(
            'bag', 9, '袋', 'voided', '已作废',
            {'code': 'BAG_VOIDED', 'message': '已作废'},
            None, None, action, {'can_view': True})
        self.assertEqual(item['entity_type'], 'bag')
        self.assertEqual(item['entity_id'], 9)
        self.assertIsNone(item['owner'])
        for key in ('status', 'status_label', 'blocked_reason',
                    'next_action', 'capabilities'):
            self.assertIn(key, item)

        group = v5_rules.build_todo_group(
            'abnormal_bags', 'abnormal_bags', '异常实物袋',
            3, [item], True, '8')
        self.assertEqual(group['count'], 3)
        self.assertEqual(group['has_more'], True)
        self.assertEqual(group['next_cursor'], '8')
        empty = v5_rules.build_todo_group(
            'returns', 'returns', '待归还', 0, [], False, 'ignored')
        self.assertIsNone(empty['next_cursor'])


class TestV5StaticContract(unittest.TestCase):

    def test_manifest_version(self):
        src = _read('__manifest__.py')
        match = re.search(r"'version':\s*'([^']+)'", src)
        self.assertEqual(match.group(1), '19.0.3.0.0')

    def test_new_model_and_routes_wired(self):
        model_init = _read('models', '__init__.py')
        self.assertIn('from . import lab_workbench_api', model_init)
        workbench = _read('models', 'lab_workbench_api.py')
        self.assertIn('def lab_workbench_summary', workbench)
        for code in ('pending_receipts', 'requisitions', 'pick_orders',
                     'returns', 'shortage_projects', 'low_stock',
                     'abnormal_bags'):
            self.assertIn(code, workbench)
        self.assertNotIn('catalog_stock', workbench)
        self.assertIn("'stock.quant'", workbench)
        self.assertIn("_lab_threshold_require_lab_read", workbench)

        controller = _read('controllers', 'lab_inventory_api.py')
        self.assertIn("API + '/workbench/summary'", controller)
        self.assertIn("API + '/inventory/bag_void'", controller)
        self.assertIn("API + '/inventory/resolve_code'", controller)
        self.assertIn('group_lab_manager', controller)
        self.assertEqual(
            controller.count("type='jsonrpc', auth='user',"),
            controller.count('@http.route(API +'))
        self.assertEqual(
            controller.count('methods=POST, csrf=False)'),
            controller.count('@http.route(API +'))

    def test_bag_void_model_v5_rules(self):
        api = _read('models', 'lab_workflow_api.py')
        tree = ast.parse(api)
        methods = {
            node.name: node for node in ast.walk(tree)
            if isinstance(node, ast.FunctionDef)
        }
        for name in ('lab_bag_void', '_lab_bag_void_once',
                     'lab_issue', '_lab_issue_once',
                     'lab_return', '_lab_return_once',
                     'lab_resolve_code'):
            self.assertIn(name, methods)
        void_src = ast.get_source_segment(api, methods['_lab_bag_void_once'])
        for token in ('validate_void_reason', 'lab_begin_request',
                      'lab_sql_lock', 'lab_quant_lock_domain',
                      'lab_move_stock', 'void_receipt', "'active': False",
                      "'voided_at'"):
            self.assertIn(token, void_src)
        self.assertIn("method_name == 'lab_bag_void'",
                      ast.get_source_segment(api, methods['_lab_check_service_permission']))
        issue_src = ast.get_source_segment(api, methods['_lab_issue_once'])
        self.assertIn('resolve_issue_project', issue_src)
        self.assertIn('resolve_issue_borrower', issue_src)
        self.assertIn('whole_bag', issue_src)
        self.assertIn('bag_voided', issue_src)
        return_src = ast.get_source_segment(api, methods['_lab_return_once'])
        self.assertIn("params.get('bag_id')", return_src)
        self.assertIn("params.get('trace_code')", return_src)
        self.assertIn("'bag_id': 'mismatch'", return_src)
        self.assertIn("'trace_code': 'mismatch'", return_src)

    def test_operation_type_registered_everywhere(self):
        self.assertIn('void_receipt', _read('tools', 'p3_rules.py'))
        self.assertIn('void_receipt', _read('models', 'lab_operation.py'))
        self.assertIn("'void_receipt': 'LABV'",
                      _read('models', 'lab_operation.py'))

    def test_bag_void_fields_keep_legacy_dict(self):
        bag = _read('models', 'lab_bag.py')
        for field in ('voided_at', 'voided_by_id', 'void_reason',
                      'void_operation_id'):
            self.assertIn(field, bag)
        for old_key in ("'id':", "'trace_code':", "'payload':",
                        "'quantity':", "'available_quantity':"):
            self.assertIn(old_key, bag)


if __name__ == '__main__':
    unittest.main()
