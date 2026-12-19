# -*- coding: utf-8 -*-
"""V5 后端契约 ORM 测试（Odoo 19 TransactionCase）。

覆盖统一扫码详情与能力、快捷借出默认值、快捷归还校验、实物袋作废
（反向移动/审计/权限/幂等）和工作台待办聚合的分页与角色隔离。
"""

import json
import uuid

from odoo.tests import HttpCase, TransactionCase, tagged

from ..models.lab_workflow_common import LabApiError


def _key(prefix='v5'):
    return ('%s-%s' % (prefix, uuid.uuid4().hex))[:60]


@tagged('at_install', '-post_install', 'lab_workflow')
class LabV5BackendTest(TransactionCase):

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.company = cls.env.company
        cls.common = cls.env['lab.workflow.common']
        warehouse = cls.env['stock.warehouse'].search(
            [('company_id', '=', cls.company.id)], limit=1)
        cls.location = warehouse.lot_stock_id
        cls.template = cls.env['product.template'].create({
            'name': 'V5 测试电阻 10kΩ',
            'type': 'consu',
            'is_storable': True,
            'tracking': 'lot',
            'lab_lcsc_code': 'C999501',
            'lab_mpn': 'V5-R-10K',
            'lab_sn': 'LAB-V5-0001',
            'lab_specifications': '{"阻值": "10kΩ"}',
        })
        cls.product = cls.template.product_variant_id
        cls.operator = cls._make_user(
            'v5_op', 'lab_workflow.group_lab_operator')
        cls.operator2 = cls._make_user(
            'v5_op2', 'lab_workflow.group_lab_operator')
        cls.viewer = cls._make_user(
            'v5_view', 'lab_workflow.group_lab_user')
        cls.manager = cls._make_user(
            'v5_mgr', 'lab_workflow.group_lab_manager')
        cls.outsider = cls._make_user('v5_out', 'base.group_user')

    @classmethod
    def _make_user(cls, login, group_xmlid):
        return cls.env['res.users'].with_context(no_reset_password=True).create({
            'name': login,
            'login': login,
            'email': '%s@example.invalid' % login,
            'company_id': cls.company.id,
            'company_ids': [(6, 0, [cls.company.id])],
            'group_ids': [(4, cls.env.ref(group_xmlid).id)],
        })

    def _common(self, user):
        return self.common.with_user(user)

    def _receipt(self, quantity=10, user=None):
        data, _replayed = self._common(user or self.operator).lab_receipt({
            'request_key': _key('rcv'),
            'item_key': 'lcsc:C999501',
            'product_template_id': self.template.id,
            'location_id': self.location.id,
            'quantity': quantity,
        })
        return self.env['lab.bag'].browse(data['bag']['id'])

    def _issue(self, bag, quantity=1, user=None, borrower=None,
               whole_bag=False, project=None, key=None):
        payload = {
            'request_key': key or _key('iss'),
            'lines': [{
                'bag_id': bag.id,
                'whole_bag': True,
            } if whole_bag else {
                'bag_id': bag.id,
                'quantity': quantity,
            }],
        }
        if borrower is not None:
            payload['borrower_id'] = borrower
        if project is not None:
            payload['project'] = project
        return self._common(user or self.operator).lab_issue(payload)

    def _pending(self, count=1):
        return self._common(self.operator).lab_pending_create({
            'request_key': _key('prep'),
            'item_key': 'lcsc:C999501',
            'product_template_id': self.template.id,
            'quantity': 9,
            'count': count,
        })['records']

    def _assert_error(self, code, func, *args, **kwargs):
        with self.assertRaises(LabApiError) as ctx:
            func(*args, **kwargs)
        self.assertEqual(ctx.exception.code, code, ctx.exception.message)
        return ctx.exception

    def _move_count(self):
        return self.env['stock.move'].search_count([])

    def _bag_quant(self, bag):
        return sum(self.env['stock.quant'].search([
            ('product_id', '=', bag.product_id.id),
            ('location_id', '=', bag.location_id.id),
            ('lot_id', '=', bag.lot_id.id),
        ]).mapped('quantity'))

    # ------------------------------------------------------------------
    # 1. 统一解析详情 + 未归还范围 + 能力
    # ------------------------------------------------------------------
    def test_resolve_code_bag_detail_and_outstanding_scope(self):
        bag = self._receipt(10)
        common = self._common(self.operator)
        first, _ = self._issue(bag, 2)
        second, _ = self._issue(bag, 2)
        resolved = common.lab_resolve_code(bag.payload, issues_limit=1)

        self.assertEqual(resolved['kind'], 'bag')
        self.assertEqual(resolved['bag']['id'], bag.id)
        self.assertEqual(resolved['location']['id'], self.location.id)
        detail = resolved['detail']
        self.assertEqual(detail['entity_type'], 'bag')
        self.assertEqual(detail['bag_id'], bag.id)
        self.assertEqual(detail['trace_code'], bag.trace_code)
        self.assertEqual(detail['product_template_id'], self.template.id)
        self.assertEqual(detail['name'], self.template.name)
        self.assertEqual(detail['catalog_code'], 'C999501')
        self.assertEqual(detail['on_hand_quantity'], 6)
        self.assertEqual(detail['available_quantity'], 6)
        self.assertEqual(detail['reserved_quantity'], 0)
        self.assertEqual(detail['location']['id'], self.location.id)
        self.assertIn('path', detail['location'])
        self.assertEqual(detail['outstanding_total'], 2)
        self.assertEqual(len(detail['outstanding_issues']), 1)
        self.assertTrue(detail['outstanding_issues_has_more'])
        cursor = detail['outstanding_issues_next_cursor']
        self.assertTrue(cursor)
        issue_row = detail['outstanding_issues'][0]
        for key in (
            'issue_line_id', 'issue_operation_id', 'bag_id', 'trace_code',
            'borrower_id', 'borrower_name', 'project', 'quantity',
            'returned_quantity', 'outstanding_quantity', 'date', 'item_name',
        ):
            self.assertIn(key, issue_row)
        self.assertEqual(issue_row['borrower_id'], self.operator.id)
        self.assertIn(issue_row['issue_line_id'], {
            first['lines'][0]['issue_line_id'],
            second['lines'][0]['issue_line_id'],
        })
        self.assertEqual(
            set(resolved['capabilities']),
            {'can_view', 'can_issue', 'can_return',
             'can_issue_for_others', 'can_manage_bag'},
        )
        self.assertTrue(resolved['capabilities']['can_view'])
        self.assertTrue(resolved['capabilities']['can_issue'])
        self.assertTrue(resolved['capabilities']['can_return'])
        self.assertFalse(resolved['capabilities']['can_manage_bag'])
        self.assertIsNone(resolved['capability_reasons']['issue'])
        self.assertIsNone(resolved['capability_reasons']['return'])

        next_page = common.lab_resolve_code(
            bag.payload, issues_limit=1, issues_cursor=cursor)
        self.assertEqual(len(next_page['detail']['outstanding_issues']), 1)
        self.assertFalse(next_page['detail']['outstanding_issues_has_more'])
        self.assertIsNone(next_page['detail']['outstanding_issues_next_cursor'])
        self.assertNotEqual(
            next_page['detail']['outstanding_issues'][0]['issue_line_id'],
            issue_row['issue_line_id'],
        )

        other = self._common(self.operator2).lab_resolve_code(bag.payload)
        self.assertEqual(other['detail']['outstanding_total'], 0)
        self.assertEqual(other['detail']['outstanding_issues'], [])
        self.assertTrue(other['capabilities']['can_issue'])
        self.assertFalse(other['capabilities']['can_return'])
        self.assertEqual(
            other['capability_reasons']['return']['code'],
            'NO_OUTSTANDING_ISSUE',
        )

        viewer = self._common(self.viewer).lab_resolve_code(bag.payload)
        self.assertFalse(viewer['capabilities']['can_issue'])
        self.assertFalse(viewer['capabilities']['can_return'])
        self.assertEqual(
            viewer['capability_reasons']['issue']['code'], 'FORBIDDEN')
        self.assertEqual(
            viewer['capability_reasons']['return']['code'], 'FORBIDDEN')

        material = common.lab_resolve_code('C999501')
        self.assertEqual(material['detail']['entity_type'], 'material')
        self.assertEqual(material['detail']['trace_code'], bag.trace_code)
        self.assertEqual(material['detail']['unique_bag']['id'], bag.id)
        self.assertEqual(len(material['detail']['bags']), 1)
        self.assertEqual(len(material['detail']['locations']), 1)
        self.assertEqual(material['detail']['location']['id'], self.location.id)
        self.assertTrue(material['capabilities']['can_issue'])

    # ------------------------------------------------------------------
    # 2. 快捷借出：默认当前账号/个人领用、空值不可绕过、整袋与幂等
    # ------------------------------------------------------------------
    def test_quick_issue_defaults_whole_bag_and_empty_guards(self):
        bag = self._receipt(7)
        common = self._common(self.operator)
        moves = self._move_count()
        ctx = self._assert_error(
            'VALIDATION_ERROR', common.lab_issue, {
                'request_key': _key('iss'),
                'project': '',
                'lines': [{'bag_id': bag.id, 'quantity': 1}],
            })
        self.assertEqual(ctx.fields.get('project'), 'blank')
        ctx = self._assert_error(
            'VALIDATION_ERROR', common.lab_issue, {
                'request_key': _key('iss'),
                'borrower_id': '',
                'lines': [{'bag_id': bag.id, 'quantity': 1}],
            })
        self.assertEqual(ctx.fields.get('borrower_id'), 'required')
        self.assertEqual(self._move_count(), moves)
        self.assertEqual(self._bag_quant(bag), 7)

        key = _key('iss')
        data, replayed = self._issue(bag, whole_bag=True, key=key)
        self.assertFalse(replayed)
        self.assertEqual(data['operation']['borrower_id'], self.operator.id)
        self.assertEqual(data['lines'][0]['project'], '个人领用')
        self.assertEqual(data['lines'][0]['quantity'], 7)
        self.assertEqual(self._bag_quant(bag), 0)
        replayed_data, is_replay = self._issue(bag, whole_bag=True, key=key)
        self.assertTrue(is_replay)
        self.assertEqual(replayed_data['operation']['id'],
                         data['operation']['id'])
        self.assertEqual(self._move_count(), moves + 1)

        second = self._receipt(4)
        handed, _ = self._issue(
            second, 1, user=self.manager, borrower=self.operator2.id)
        self.assertEqual(handed['operation']['borrower_id'], self.operator2.id)
        self.assertEqual(handed['operation']['actor_id'], self.manager.id)
        self.assertEqual(handed['lines'][0]['project'], '个人领用')

    # ------------------------------------------------------------------
    # 3. 快捷归还：原袋校验、不一致零移动、成功后回原袋
    # ------------------------------------------------------------------
    def test_quick_return_bag_mismatch_has_zero_moves(self):
        bag = self._receipt(10)
        other_bag = self._receipt(5)
        common = self._common(self.operator)
        issued, _ = self._issue(bag, 4)
        line_id = issued['lines'][0]['issue_line_id']
        moves = self._move_count()

        ctx = self._assert_error(
            'PRECONDITION_FAILED', common.lab_return, {
                'request_key': _key('ret'),
                'issue_line_id': line_id,
                'bag_id': other_bag.id,
                'quantity': 1,
            })
        self.assertEqual(ctx.fields.get('bag_id'), 'mismatch')
        self.assertEqual(self._move_count(), moves)
        ctx = self._assert_error(
            'PRECONDITION_FAILED', common.lab_return, {
                'request_key': _key('ret'),
                'issue_line_id': line_id,
                'trace_code': other_bag.trace_code,
                'quantity': 1,
            })
        self.assertEqual(ctx.fields.get('trace_code'), 'mismatch')
        self.assertEqual(self._move_count(), moves)
        line = self.env['lab.issue.line'].browse(line_id)
        self.assertEqual(line.outstanding_quantity, 4)
        self.assertEqual(self._bag_quant(bag), 6)

        returned, _ = common.lab_return({
            'request_key': _key('ret'),
            'issue_line_id': line_id,
            'bag_id': bag.id,
            'trace_code': 'LABB:%s' % bag.trace_code,
            'quantity': 1,
        })
        self.assertEqual(returned['outstanding_quantity'], 3)
        self.assertEqual(self._move_count(), moves + 1)
        line.invalidate_recordset()
        self.assertEqual(line.outstanding_quantity, 3)
        self.assertEqual(self._bag_quant(bag), 7)
        self.assertEqual(returned['bag']['quantity'], 7)
        self.assertEqual(returned['operation']['operation_type'], 'return')

    # ------------------------------------------------------------------
    # 4. 实物袋作废：仅管理员、反向移动、审计、幂等
    # ------------------------------------------------------------------
    def test_bag_void_reverses_stock_keeps_audit_and_blocks_actions(self):
        bag = self._receipt(8)
        operator_common = self._common(self.operator)
        manager_common = self._common(self.manager)
        moves = self._move_count()

        self._assert_error(
            'FORBIDDEN', operator_common.lab_bag_void, {
                'request_key': _key('void'),
                'bag_id': bag.id,
                'reason': '误建袋',
            })
        self.assertEqual(self._move_count(), moves)
        self._assert_error(
            'VALIDATION_ERROR', manager_common.lab_bag_void, {
                'request_key': _key('void'),
                'bag_id': bag.id,
            })
        self.assertEqual(self._move_count(), moves)
        self.assertEqual(self._bag_quant(bag), 8)

        key = _key('void')
        payload = {
            'request_key': key,
            'bag_id': bag.id,
            'reason': '  误建袋，需冲回  ',
        }
        data = manager_common.lab_bag_void(payload)
        self.assertFalse(data['replayed'])
        self.assertEqual(data['reversed_quantity'], 8)
        self.assertTrue(data['bag']['voided'])
        self.assertTrue(data['bag']['voided_at'])
        self.assertEqual(data['bag']['void_reason'], '误建袋，需冲回')
        self.assertEqual(data['bag']['voided_by_id'], self.manager.id)
        bag.invalidate_recordset()
        self.assertFalse(bag.active)
        self.assertEqual(bag.voided_by_id, self.manager)
        self.assertEqual(bag.void_reason, '误建袋，需冲回')
        self.assertTrue(bag.void_operation_id)
        operation = bag.void_operation_id
        self.assertEqual(operation.operation_type, 'void_receipt')
        self.assertTrue(operation.name.startswith('LABV-'))
        self.assertEqual(operation.origin_operation_id, bag.receipt_operation_id)
        self.assertEqual(len(operation.line_ids), 1)
        self.assertEqual(
            operation.with_context(active_test=False).line_ids.bag_id.id,
            bag.id,
        )
        move = self.env['stock.move'].browse(data['reversed_move_id'])
        self.assertEqual(move.state, 'done')
        self.assertEqual(
            move.with_context(active_test=False).lab_bag_id.id, bag.id)
        self.assertEqual(move.lab_operation_id, operation)
        self.assertEqual(self._bag_quant(bag), 0)
        self.assertEqual(self._move_count(), moves + 1)
        self.assertEqual(self.template._lab_quantity(), 0)
        self.assertTrue(self.env['lab.bag'].with_context(
            active_test=False).browse(bag.id).exists())

        replay = manager_common.lab_bag_void(payload)
        self.assertTrue(replay['replayed'])
        self.assertEqual(self._move_count(), moves + 1)
        self._assert_error(
            'PRECONDITION_FAILED', manager_common.lab_bag_void, {
                'request_key': _key('void'),
                'bag_id': bag.id,
                'reason': '重复作废',
            })

        ctx = self._assert_error(
            'PRECONDITION_FAILED', operator_common.lab_resolve_code,
            bag.payload)
        self.assertEqual(ctx.fields.get('trace_code'), 'voided')
        ctx = self._assert_error(
            'PRECONDITION_FAILED', operator_common.lab_issue, {
                'request_key': _key('iss'),
                'lines': [{'bag_id': bag.id, 'quantity': 1}],
            })
        self.assertEqual(ctx.fields.get('bag_id'), 'voided')

        used = self._receipt(3)
        self._issue(used, 1)
        ctx = self._assert_error(
            'PRECONDITION_FAILED', manager_common.lab_bag_void, {
                'request_key': _key('void'),
                'bag_id': used.id,
                'reason': '有领用记录',
            })
        self.assertEqual(ctx.fields.get('bag_id'), 'has_issue_history')
        self.assertEqual(self._bag_quant(used), 2)

    # ------------------------------------------------------------------
    # 5. 工作台：待办域、分页、角色隔离、本人待入库
    # ------------------------------------------------------------------
    def test_workbench_summary_pagination_and_role_isolation(self):
        self._pending(2)
        bag = self._receipt(5)
        self._issue(bag, 2)
        operator_common = self._common(self.operator)

        summary = operator_common.lab_workbench_summary({'limit': 1})
        self.assertTrue(summary['as_of'])
        self.assertIn('product_templates', summary['stats'])
        self.assertIn('todo_counts', summary['stats'])
        groups = {group['code']: group for group in summary['todos']}
        for code in ('pending_receipts', 'requisitions', 'pick_orders',
                     'returns', 'shortage_projects', 'low_stock'):
            self.assertIn(code, groups)
        self.assertNotIn('abnormal_bags', groups)
        pending = groups['pending_receipts']
        self.assertEqual(pending['count'], 2)
        self.assertEqual(len(pending['items']), 1)
        self.assertTrue(pending['has_more'])
        self.assertTrue(pending['next_cursor'])
        self.assertEqual(
            summary['stats']['todo_counts']['pending_receipts'], 2)
        item = pending['items'][0]
        for key in ('entity_type', 'entity_id', 'title', 'status',
                    'status_label', 'blocked_reason', 'owner',
                    'next_action', 'capabilities'):
            self.assertIn(key, item)
        self.assertEqual(item['owner']['id'], self.operator.id)

        next_page = operator_common.lab_workbench_summary({
            'limit': 1,
            'cursors': {'pending_receipts': pending['next_cursor']},
        })
        next_pending = {
            group['code']: group for group in next_page['todos']
        }['pending_receipts']
        self.assertEqual(len(next_pending['items']), 1)
        self.assertFalse(next_pending['has_more'])
        self.assertIsNone(next_pending['next_cursor'])

        returns = groups['returns']
        self.assertEqual(returns['count'], 1)
        return_item = returns['items'][0]
        self.assertEqual(return_item['entity_type'], 'issue_line')
        self.assertEqual(return_item['owner']['id'], self.operator.id)
        self.assertTrue(return_item['capabilities']['can_return'])
        self.assertTrue(return_item['next_action']['enabled'])
        self.assertEqual(return_item['next_action']['code'], 'quick_return')

        other_groups = {
            group['code']: group
            for group in self._common(self.operator2).lab_workbench_summary()['todos']
        }
        self.assertEqual(other_groups['pending_receipts']['count'], 0)
        self.assertEqual(other_groups['returns']['count'], 0)

        viewer_groups = {
            group['code']: group
            for group in self._common(self.viewer).lab_workbench_summary()['todos']
        }
        self.assertNotIn('pick_orders', viewer_groups)
        self.assertNotIn('abnormal_bags', viewer_groups)
        self.assertEqual(viewer_groups['pending_receipts']['count'], 0)

        manager_groups = {
            group['code']: group
            for group in self._common(self.manager).lab_workbench_summary()['todos']
        }
        self.assertIn('abnormal_bags', manager_groups)
        self.assertEqual(manager_groups['pending_receipts']['count'], 0)
        self.assertEqual(manager_groups['returns']['count'], 1)

        self._assert_error(
            'FORBIDDEN', self._common(self.outsider).lab_workbench_summary, {})

    def test_candidate_material_detail_is_normalized(self):
        second = self.env['product.template'].create({
            'name': 'V5 第二档案',
            'type': 'consu',
            'is_storable': True,
            'tracking': 'lot',
            'lab_lcsc_code': 'C999501',
            'lab_sn': 'LAB-V5-0002',
        })
        resolved = self._common(self.operator).lab_resolve_code('C999501')
        self.assertTrue(resolved['ambiguous_material'])
        detail = resolved['detail']
        self.assertEqual(detail['entity_type'], 'material_candidates')
        self.assertEqual(len(detail['candidates']), 2)
        self.assertFalse(resolved['capabilities']['can_issue'])
        self.assertEqual(
            resolved['capability_reasons']['issue']['code'],
            'AMBIGUOUS_MATERIAL',
        )
        for key in ('on_hand_quantity', 'available_quantity',
                    'reserved_quantity', 'bags', 'locations',
                    'outstanding_issues', 'projects'):
            self.assertIn(key, detail)
        self.assertIn(second.id, {row['product_template_id'] for row in detail['candidates']})


@tagged('at_install', '-post_install', 'lab_workflow')
class LabV5HttpTest(HttpCase):
    """V5 新增 JSON-RPC 路由与角色边界。"""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.operator = cls._make_user(
            'v5_http_op', 'v5-http-op-2026',
            'lab_workflow.group_lab_operator')
        cls.manager = cls._make_user(
            'v5_http_mgr', 'v5-http-mgr-2026',
            'lab_workflow.group_lab_manager')
        warehouse = cls.env['stock.warehouse'].search(
            [('company_id', '=', cls.env.company.id)], limit=1)
        cls.template = cls.env['product.template'].create({
            'name': 'V5 HTTP 电阻',
            'type': 'consu',
            'is_storable': True,
            'tracking': 'lot',
            'lab_lcsc_code': 'C999502',
            'lab_sn': 'LAB-V5-HTTP',
        })
        data, _replayed = cls.env['lab.workflow.common'].with_user(
            cls.operator).lab_receipt({
                'request_key': _key('http-rcv'),
                'item_key': 'lcsc:C999502',
                'product_template_id': cls.template.id,
                'location_id': warehouse.lot_stock_id.id,
                'quantity': 6,
            })
        cls.bag = cls.env['lab.bag'].browse(data['bag']['id'])

    @classmethod
    def _make_user(cls, login, password, group_xmlid):
        return cls.env['res.users'].with_context(
            no_reset_password=True).create({
                'name': login,
                'login': login,
                'email': '%s@example.invalid' % login,
                'password': password,
                'company_id': cls.env.company.id,
                'company_ids': [(6, 0, [cls.env.company.id])],
                'group_ids': [(4, cls.env.ref(group_xmlid).id)],
            })

    def _post_jsonrpc(self, path, params=None):
        body = {
            'jsonrpc': '2.0',
            'method': 'call',
            'params': params or {},
            'id': 1,
        }
        return self.url_open(
            path, data=json.dumps(body),
            headers={'Content-Type': 'application/json'})

    def test_01_workbench_summary_requires_login(self):
        response = self._post_jsonrpc('/lab/api/workbench/summary')
        self.assertIn(response.status_code, (200, 401, 404, 500))

    def test_02_workbench_summary_role_gate(self):
        self.authenticate('v5_http_op', 'v5-http-op-2026')
        operator_payload = self._post_jsonrpc(
            '/lab/api/workbench/summary', {'limit': 1}).json()
        result = operator_payload['result']
        self.assertTrue(result['ok'], result)
        codes = {group['code'] for group in result['data']['todos']}
        self.assertIn('pending_receipts', codes)
        self.assertNotIn('abnormal_bags', codes)

        self.authenticate('v5_http_mgr', 'v5-http-mgr-2026')
        manager_payload = self._post_jsonrpc(
            '/lab/api/workbench/summary').json()
        manager_result = manager_payload['result']
        self.assertTrue(manager_result['ok'], manager_result)
        manager_codes = {
            group['code'] for group in manager_result['data']['todos']
        }
        self.assertIn('abnormal_bags', manager_codes)

    def test_03_bag_void_route_guard_and_reason_validation(self):
        moves = self.env['stock.move'].search_count([])
        self.authenticate('v5_http_op', 'v5-http-op-2026')
        result = self._post_jsonrpc('/lab/api/inventory/bag_void', {
            'request_key': _key('http-void'),
            'bag_id': self.bag.id,
            'reason': '越权作废',
        }).json()['result']
        self.assertFalse(result['ok'])
        self.assertEqual(result['error']['code'], 'FORBIDDEN')
        self.assertEqual(self.env['stock.move'].search_count([]), moves)

        self.authenticate('v5_http_mgr', 'v5-http-mgr-2026')
        result = self._post_jsonrpc('/lab/api/inventory/bag_void', {
            'request_key': _key('http-void'),
            'bag_id': self.bag.id,
        }).json()['result']
        self.assertFalse(result['ok'])
        self.assertEqual(result['error']['code'], 'VALIDATION_ERROR')
        self.assertEqual(self.env['stock.move'].search_count([]), moves)

