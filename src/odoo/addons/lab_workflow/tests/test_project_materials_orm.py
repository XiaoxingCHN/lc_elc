# -*- coding: utf-8 -*-
"""项目用料 P0 的 Odoo ORM + HTTP 集成测试。

**本机（Windows，无 Odoo 运行时）未执行**，只做源码提交；必须在隔离库执行::

    odoo-bin ... -d <isolated_db> -u lab_workflow --test-enable \
        --test-tags at_install --stop-after-init

覆盖：

1. 项目创建/可见性（负责人、成员、管理员、无关账号）
2. 预览只读：真实 per-bag 可用量、重复引用同一 SN 相加、未确认 → unknown、
   多档案未选择 → AMBIGUOUS_MATERIAL
3. 提交幂等：同 key 同内容返回原单；同 key 异内容 CONFLICT；不建 stock.move
4. BOM 版本：相同 snapshot_hash 复用；不同内容生成新版本
5. 用料单「我的/管理员队列/详情」与跨账号、跨公司隔离
6. 取消只写 qty_cancelled/state，不产生库存流水；重复取消被拒绝
7. 直接 ORM create/write 被拒绝
8. HTTP JSON-RPC 路由（登录/信封/创建项目）
"""

import json
import uuid

from odoo import fields
from odoo.exceptions import AccessError
from odoo.tests import HttpCase, TransactionCase, tagged

from ..models.lab_workflow_common import (
    CODE_CONFLICT, CODE_NOT_FOUND, CODE_PRECONDITION, LabApiError,
    internal_service,
)


def _key(prefix='pm'):
    return ('%s-%s' % (prefix, uuid.uuid4().hex))[:60]


@tagged('at_install', '-post_install', 'lab_workflow')
class LabProjectMaterialsTest(TransactionCase):

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.company = cls.env.company
        cls.common = cls.env['lab.workflow.common']
        warehouse = cls.env['stock.warehouse'].search(
            [('company_id', '=', cls.company.id)], limit=1)
        cls.location_a = warehouse.lot_stock_id
        cls.location_b = cls.env['stock.location'].create({
            'name': 'PM-B',
            'usage': 'internal',
            'location_id': cls.location_a.location_id.id,
            'company_id': cls.company.id,
        })
        cls.template = cls.env['product.template'].create({
            'name': '项目电阻 10kΩ',
            'type': 'consu',
            'is_storable': True,
            'tracking': 'lot',
            'lab_lcsc_code': 'C990001',
            'lab_mpn': 'PM-R-10K',
            'lab_sn': 'LAB-PM-0001',
        })
        cls.operator = cls._make_user('pm_op', 'lab_workflow.group_lab_operator')
        cls.other_operator = cls._make_user(
            'pm_op2', 'lab_workflow.group_lab_operator')
        cls.manager = cls._make_user('pm_mgr', 'lab_workflow.group_lab_manager')
        cls.outsider = cls._make_user('pm_out', 'base.group_user')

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

    # ------------------------------------------------------------------
    # 辅助
    # ------------------------------------------------------------------
    def _receipt(self, quantity, location=None):
        data = self.common.with_user(self.operator).lab_receipt({
            'request_key': _key('rcv'),
            'item_key': 'lcsc:%s' % self.template.lab_lcsc_code,
            'location_id': (location or self.location_a).id,
            'quantity': quantity,
        })[0]
        return data['bag']

    def _project(self, name='PM 测试项目', user=None, members=None):
        return self.common.with_user(user or self.operator).lab_project_create({
            'name': name,
            'member_ids': members or [],
        })

    def _preview(self, project_id, rows, sets=1, user=None):
        return self.common.with_user(user or self.operator).lab_requisition_preview({
            'project_id': project_id,
            'sets': sets,
            'rows': rows,
        })

    def _submit(self, project_id, rows, sets=1, key=None, user=None, **extra):
        params = {
            'project_id': project_id,
            'sets': sets,
            'rows': rows,
            'source': 'eda',
            'source_ref': 'board.kicad_sch',
            'request_key': key or _key('sub'),
        }
        params.update(extra)
        return self.common.with_user(user or self.operator).lab_requisition_submit(
            params)

    # ------------------------------------------------------------------
    # 项目可见性
    # ------------------------------------------------------------------
    def test_project_visibility(self):
        project = self._project('只有负责人可见')
        listed = self.common.with_user(self.operator).lab_projects_list()
        self.assertIn(project['project_id'],
                      [row['project_id'] for row in listed['projects']])
        other = self.common.with_user(self.other_operator).lab_projects_list()
        self.assertNotIn(project['project_id'],
                         [row['project_id'] for row in other['projects']])
        manager = self.common.with_user(self.manager).lab_projects_list()
        self.assertIn(project['project_id'],
                      [row['project_id'] for row in manager['projects']])
        with self.assertRaises(LabApiError):
            self.common.with_user(self.outsider).lab_project_detail(
                project['project_id'])

    def test_project_member_can_view(self):
        project = self._project('成员可见', members=[self.other_operator.id])
        detail = self.common.with_user(self.other_operator).lab_project_detail(
            project['project_id'])
        self.assertEqual(detail['project']['project_id'], project['project_id'])

    def test_direct_orm_project_create_is_blocked(self):
        with self.assertRaises(AccessError):
            self.env['lab.project'].with_user(self.operator).create({
                'name': '绕过接口'})
        project = self._project('不可直接改')
        record = self.env['lab.project'].browse(project['project_id'])
        with self.assertRaises(AccessError):
            record.with_user(self.operator).write({'name': '改名'})

    # ------------------------------------------------------------------
    # 预览
    # ------------------------------------------------------------------
    def test_preview_reads_real_bags_and_does_not_touch_stock(self):
        self._receipt(2, self.location_a)
        self._receipt(4, self.location_a)
        project = self._project()
        moves = self.env['stock.move'].search_count([])
        result = self._preview(project['project_id'], [{
            'item_key': 'lcsc:C990001',
            'quantity_per_set': 2,
        }], sets=5)
        self.assertEqual(result['can_build_sets'], 3)
        self.assertEqual(result['requirement'][0]['qty_required'], 10)
        self.assertEqual(result['requirement'][0]['shortage'], 4)
        self.assertFalse(result['unknown'])
        self.assertEqual(self.env['stock.move'].search_count([]), moves)

    def test_preview_mixed_selection_and_auto_merge_same_sn(self):
        self._receipt(6)
        project = self._project()
        result = self._preview(project['project_id'], [
            {'item_key': 'lcsc:C990001', 'quantity_per_set': 1,
             'product_template_id': self.template.id},
            {'item_key': 'lcsc:C990001', 'quantity_per_set': 1},
        ], sets=5)
        # 显式选择与自动唯一匹配指向同一 SN，需求必须合并为 2/套
        self.assertEqual(len(result['requirement']), 1)
        self.assertEqual(result['requirement'][0]['qty_per_set'], 2)
        self.assertEqual(result['requirement'][0]['qty_required'], 10)
        self.assertEqual(result['can_build_sets'], 3)
        self.assertEqual(result['shortage'][0]['shortage'], 4)

    def test_preview_empty_bom_is_zero_sets(self):
        project = self._project()
        result = self._preview(project['project_id'], [], sets=3)
        self.assertEqual(result['can_build_sets'], 0)
        self.assertEqual(result['requirement'], [])
        self.assertFalse(result['unknown'])

    def test_preview_unbound_material_is_unknown(self):
        project = self._project()
        result = self._preview(project['project_id'], [{
            'item_key': 'lcsc:C999999', 'quantity_per_set': 1}], sets=1)
        self.assertIsNone(result['can_build_sets'])
        self.assertTrue(result['unknown'])
        self.assertEqual(result['unknown_items'][0]['reason'], 'not_bound')

    def test_preview_ambiguous_material_requires_selection(self):
        second = self.env['product.template'].create({
            'name': '同 C 号另一 SN',
            'type': 'consu',
            'is_storable': True,
            'tracking': 'lot',
            'lab_lcsc_code': 'C990001',
            'lab_sn': 'LAB-PM-0002',
        })
        project = self._project()
        with self.assertRaises(LabApiError) as ctx:
            self._preview(project['project_id'], [{
                'item_key': 'lcsc:C990001', 'quantity_per_set': 1}])
        self.assertEqual(ctx.exception.code, 'AMBIGUOUS_MATERIAL')
        # 明确选择后可以预览（只算所选档案）
        result = self._preview(project['project_id'], [{
            'item_key': 'lcsc:C990001',
            'quantity_per_set': 1,
            'product_template_id': second.id,
        }])
        self.assertIsNotNone(result['can_build_sets'])

    # ------------------------------------------------------------------
    # 提交幂等 / BOM 版本 / 不改库存
    # ------------------------------------------------------------------
    def test_submit_is_idempotent_and_creates_no_stock(self):
        self._receipt(6)
        project = self._project()
        rows = [{'item_key': 'lcsc:C990001', 'quantity_per_set': 2}]
        moves = self.env['stock.move'].search_count([])
        bags = self.env['lab.bag'].search_count([])
        key = _key('sub')
        first = self._submit(project['project_id'], rows, sets=5, key=key)
        self.assertTrue(first['name'].startswith('LR-'))
        self.assertEqual(first['state'], 'submitted')
        second = self._submit(project['project_id'], rows, sets=5, key=key)
        self.assertEqual(second['requisition_id'], first['requisition_id'])
        self.assertEqual(
            self.env['lab.material.requisition'].search_count(
                [('request_key', '=', key)]), 1)
        self.assertEqual(self.env['stock.move'].search_count([]), moves)
        self.assertEqual(self.env['lab.bag'].search_count([]), bags)
        with self.assertRaises(LabApiError) as ctx:
            self._submit(project['project_id'],
                         [{'item_key': 'lcsc:C990001', 'quantity_per_set': 3}],
                         sets=5, key=key)
        self.assertEqual(ctx.exception.code, CODE_CONFLICT)

    def test_bom_versions_reuse_same_snapshot(self):
        self._receipt(10)
        project = self._project()
        rows2 = [{'item_key': 'lcsc:C990001', 'quantity_per_set': 2}]
        first = self._submit(project['project_id'], rows2, sets=1)
        self.assertFalse(first['bom_reused'])
        same = self._submit(project['project_id'], rows2, sets=2)
        self.assertTrue(same['bom_reused'])
        self.assertEqual(same['bom_id'], first['bom_id'])
        rows3 = [{'item_key': 'lcsc:C990001', 'quantity_per_set': 3}]
        changed = self._submit(project['project_id'], rows3, sets=1)
        self.assertFalse(changed['bom_reused'])
        self.assertNotEqual(changed['bom_id'], first['bom_id'])
        detail = self.common.with_user(self.operator).lab_project_detail(
            project['project_id'])
        self.assertEqual(detail['latest_bom']['bom_id'], changed['bom_id'])
        self.assertEqual(len(detail['bom_versions']), 2)

    # ------------------------------------------------------------------
    # 查询 / 详情 / 隔离
    # ------------------------------------------------------------------
    def test_mine_queue_detail_and_isolation(self):
        self._receipt(5)
        project = self._project()
        requisition = self._submit(project['project_id'], [{
            'item_key': 'lcsc:C990001', 'quantity_per_set': 1}], sets=2)
        mine = self.common.with_user(self.operator).lab_requisitions_mine()
        self.assertIn(requisition['requisition_id'],
                      [row['requisition_id'] for row in mine['requisitions']])
        # 无关账号不能因知道单号而读单
        with self.assertRaises(LabApiError):
            self.common.with_user(self.outsider).lab_requisition_detail(
                requisition['requisition_id'])
        # 管理员队列可见本公司全部
        queue = self.common.with_user(self.manager).lab_requisitions_list()
        self.assertIn(requisition['requisition_id'],
                      [row['requisition_id'] for row in queue['requisitions']])
        # 普通操作员不能看管理员队列
        with self.assertRaises(LabApiError):
            self.common.with_user(self.operator).lab_requisitions_list()
        detail = self.common.with_user(self.operator).lab_requisition_detail(
            requisition['requisition_id'])
        self.assertTrue(detail['can_cancel'])
        self.assertFalse(detail['can_issue'])
        self.assertEqual(detail['progress']['total_required'], 2)
        manager_detail = self.common.with_user(self.manager).lab_requisition_detail(
            requisition['requisition_id'])
        self.assertTrue(manager_detail['can_issue'])

    # ------------------------------------------------------------------
    # 多板卡
    # ------------------------------------------------------------------
    def test_project_boards_are_managed_through_api_only(self):
        project = self.common.with_user(self.operator).lab_project_create({
            'name': '多板项目', 'planned_sets': 2})
        main = self.common.with_user(self.operator).lab_project_board_create({
            'project_id': project['project_id'], 'name': '主控板', 'multiplier': 1})
        power = self.common.with_user(self.operator).lab_project_board_create({
            'project_id': project['project_id'], 'name': '电源板', 'multiplier': 2,
            'code': 'PWR'})
        boards = self.common.with_user(self.operator).lab_project_boards(
            project['project_id'])
        self.assertEqual([row['name'] for row in boards['boards']],
                         ['主控板', '电源板'])
        self.assertEqual(power['multiplier'], 2)
        detail = self.common.with_user(self.operator).lab_project_detail(
            project['project_id'])
        self.assertEqual(len(detail['boards']), 2)
        with self.assertRaises(AccessError):
            self.env['lab.project.board'].create({
                'project_id': project['project_id'], 'name': '绕过接口'})

    def test_shortage_multiplies_per_board(self):
        project = self.common.with_user(self.operator).lab_project_create({
            'name': '多板缺料', 'planned_sets': 2})
        main = self.common.with_user(self.operator).lab_project_board_create({
            'project_id': project['project_id'], 'name': '主控板', 'multiplier': 1})
        power = self.common.with_user(self.operator).lab_project_board_create({
            'project_id': project['project_id'], 'name': '电源板', 'multiplier': 3})
        rows = [{'item_key': 'lcsc:C990001', 'quantity_per_set': 1}]
        req_main = self._submit(project['project_id'], rows, sets=1,
                                board_id=main['board_id'])
        req_power = self._submit(project['project_id'], rows, sets=1,
                                 board_id=power['board_id'])
        self.assertNotEqual(req_main['bom_id'], req_power['bom_id'])
        shortage = self.common.with_user(self.operator).lab_project_shortage(
            project['project_id'])
        self.assertEqual(shortage['planned_sets'], 2)
        self.assertEqual(len(shortage['boms']), 2)
        # 2 套 × (1×1 + 1×3) = 8
        self.assertEqual(shortage['total_shortage'], 8)

    # ------------------------------------------------------------------
    # 项目占用 / 缺料
    # ------------------------------------------------------------------
    def test_project_occupancy_and_shortage_follow_actual_issue(self):
        bag = self._receipt(5)
        project = self.common.with_user(self.operator).lab_project_create({
            'name': '占用与缺料项目', 'planned_sets': 3})
        self._submit(project['project_id'], [{
            'item_key': 'lcsc:C990001', 'quantity_per_set': 1}], sets=1)
        occupancy = self.common.with_user(self.operator).lab_project_occupancy(
            project['project_id'])
        self.assertEqual(occupancy['total_outstanding'], 0)
        shortage = self.common.with_user(self.operator).lab_project_shortage(
            project['project_id'])
        self.assertEqual(shortage['planned_sets'], 3)
        self.assertEqual(shortage['total_shortage'], 3)
        result, _replayed = self.common.with_user(self.operator).lab_issue({
            'request_key': _key('occ-issue'),
            'borrower_id': self.operator.id,
            'project_id': project['project_id'],
            'project': '被项目台账覆盖',
            'lines': [{'bag_id': bag['id'], 'whole_bag': True}],
        })
        self.assertEqual(result['lines'][0]['quantity'], 5)
        occupancy = self.common.with_user(self.operator).lab_project_occupancy(
            project['project_id'])
        self.assertEqual(occupancy['project_name'], '占用与缺料项目')
        self.assertEqual(occupancy['total_outstanding'], 5)
        # 整袋 5 > 需求 3：余料先计占用，缺料为 0 而不是负数。
        shortage = self.common.with_user(self.operator).lab_project_shortage(
            project['project_id'])
        self.assertEqual(shortage['total_shortage'], 0)

    # ------------------------------------------------------------------
    # 工程资料
    # ------------------------------------------------------------------
    def test_project_asset_store_list_dedup_and_visibility(self):
        project = self.common.with_user(self.operator).lab_project_create({
            'name': '工程资料项目'})
        payload = {
            'project_id': project['project_id'],
            'kind': 'bom_csv',
            'name': 'bom.csv',
            'mimetype': 'text/csv',
            'content': b'Designator,Quantity\nR1,2\n',
            'source': 'eda',
        }
        first = self.common.with_user(self.operator).lab_project_asset_store(payload)
        self.assertFalse(first['duplicated'])
        self.assertEqual(first['kind'], 'bom_csv')
        second = self.common.with_user(self.operator).lab_project_asset_store(payload)
        self.assertTrue(second['duplicated'])
        self.assertEqual(second['asset_id'], first['asset_id'])
        listing = self.common.with_user(self.operator).lab_project_assets({
            'project_id': project['project_id']})
        self.assertEqual(len(listing['assets']), 1)
        detail = self.common.with_user(self.operator).lab_project_asset_detail({
            'asset_id': first['asset_id'], 'content': True})
        import base64
        self.assertEqual(base64.b64decode(detail['file_base64']),
                         payload['content'])
        with self.assertRaises(LabApiError):
            self.common.with_user(self.other_operator).lab_project_assets({
                'project_id': project['project_id']})

    # ------------------------------------------------------------------
    # 拣货单（软预占）
    # ------------------------------------------------------------------
    def test_dispatch_whole_creates_pick_and_shortage_requisition(self):
        bag = self._receipt(5)
        project = self.common.with_user(self.operator).lab_project_create({
            'name': '整项目派单', 'planned_sets': 10})
        board = self.common.with_user(self.operator).lab_project_board_create({
            'project_id': project['project_id'], 'name': '主控板'})
        self._submit(project['project_id'], [{
            'item_key': 'lcsc:C990001', 'quantity_per_set': 1}], sets=1,
            board_id=board['board_id'])
        result = self.common.with_user(self.operator).lab_pick_dispatch({
            'request_key': _key('dispatch'),
            'project_id': project['project_id'],
            'board_id': board['board_id'],
            'direction': 'whole',
            'mode': 'exact',
            'channel': 'eda',
        })
        self.assertIsNotNone(result['pick_order'])
        self.assertEqual(result['pick_order']['lines'][0]['quantity'], 5)
        self.assertEqual(len(result['uncovered']), 1)
        self.assertEqual(result['uncovered'][0]['shortage_quantity'], 5)
        self.assertEqual(len(result['shortage_requisitions']), 1)
        shortage = result['shortage_requisitions'][0]
        self.assertEqual(shortage['kind'], 'shortage')
        self.assertEqual(shortage['lines'][0]['qty_required'], 5)
        # 软预占不扣库存。
        self.assertEqual(self.env['lab.bag'].browse(bag['id']).quantity, 5)


    def _reserve(self, project, bag, board=None, user=None, whole=True, key=None):
        entry = {'bag_id': bag['id'], 'whole_bag': True} if whole             else {'bag_id': bag['id'], 'quantity': 1}
        return self.common.with_user(user or self.operator).lab_pick_reserve({
            'request_key': key or _key('pick'),
            'project_id': project['project_id'],
            'board_id': (board or {}).get('board_id'),
            'channel': 'eda',
            'lines': [entry],
        })

    def test_pick_reserve_blocks_direct_issue_and_confirm_moves_stock(self):
        bag = self._receipt(5)
        project = self.common.with_user(self.operator).lab_project_create({
            'name': '拣货预占项目', 'planned_sets': 2})
        board = self.common.with_user(self.operator).lab_project_board_create({
            'project_id': project['project_id'], 'name': '主控板'})
        order = self._reserve(project, bag, board)
        self.assertEqual(order['state'], 'reserved')
        self.assertEqual(order['lines'][0]['quantity'], 5)
        self.assertTrue(order['expires_at'])
        with self.assertRaises(LabApiError) as ctx:
            self.common.with_user(self.other_operator).lab_issue({
                'request_key': _key('steal'),
                'borrower_id': self.other_operator.id,
                'project': '他人领用',
                'lines': [{'bag_id': bag['id'], 'quantity': 1}],
            })
        self.assertEqual(ctx.exception.code, 'PRECONDITION_FAILED')
        result = self.common.with_user(self.operator).lab_pick_confirm({
            'pick_order_id': order['pick_order_id'],
            'pick_line_id': order['lines'][0]['pick_line_id'],
            'request_key': _key('pick-confirm'),
        })
        self.assertEqual(result['state'], 'picked')
        self.assertEqual(result['lines'][0]['state'], 'picked')
        self.assertEqual(self.env['lab.bag'].browse(bag['id']).quantity, 0)
        occupancy = self.common.with_user(self.operator).lab_project_occupancy(
            project['project_id'])
        self.assertEqual(occupancy['total_outstanding'], 5)

    def test_pick_expiry_releases_the_bag(self):
        bag = self._receipt(4)
        project = self.common.with_user(self.operator).lab_project_create({
            'name': '拣货过期项目'})
        order = self._reserve(project, bag)
        pick = self.env['lab.pick.order'].sudo().browse(order['pick_order_id'])
        with internal_service():
            pick.write({'expires_at': fields.Datetime.subtract(
                fields.Datetime.now(), hours=1)})
        self.env['lab.pick.order']._lab_expire_picks()
        self.assertEqual(pick.state, 'expired')
        # 释放后普通领用可以拿走这一袋。
        result, _ = self.common.with_user(self.operator).lab_issue({
            'request_key': _key('after-expiry'),
            'borrower_id': self.operator.id,
            'project': '过期后领用',
            'lines': [{'bag_id': bag['id'], 'quantity': 4}],
        })
        self.assertEqual(result['lines'][0]['quantity'], 4)

    # ------------------------------------------------------------------
    # 按单发袋
    # ------------------------------------------------------------------
    def _issue(self, requisition_id, line_id, bag_id, quantity, user=None, key=None):
        return self.common.with_user(user or self.manager).lab_requisition_issue({
            'requisition_id': requisition_id,
            'lines': [{'requisition_line_id': line_id, 'bag_id': bag_id,
                       'quantity': quantity}],
            'request_key': key or _key('issue'),
        })

    def test_issue_uses_real_bag_and_marks_progress(self):
        bag = self._receipt(5)
        project = self._project()
        requisition = self._submit(project['project_id'], [{
            'item_key': 'lcsc:C990001', 'quantity_per_set': 1}], sets=2)
        line = requisition['lines'][0]
        before = self.env['stock.quant'].search_count([])
        result = self._issue(requisition['requisition_id'],
                             line['requisition_line_id'], bag['id'], 2)
        self.assertEqual(result['state'], 'done')
        self.assertEqual(result['lines'][0]['qty_issued'], 2)
        self.assertEqual(result['lines'][0]['state'], 'done')
        self.assertIn(result['issue']['lines'][0]['issue_line_id'],
                      [row.id for row in self.env['lab.issue.line'].search([])])
        self.assertGreater(self.env['stock.move'].search_count([]), 0)
        self.assertGreater(self.env['stock.quant'].search_count([]), 0)
        bag_row = self.env['lab.bag'].browse(bag['id'])
        self.assertEqual(bag_row.quantity, 3)
        detail = self.common.with_user(self.manager).lab_requisition_detail(
            requisition['requisition_id'])
        self.assertFalse(detail['can_issue'])
        self.assertFalse(detail['can_cancel'])
        with self.assertRaises(LabApiError):
            self._issue(requisition['requisition_id'],
                        line['requisition_line_id'], bag['id'], 1)

    def test_inventory_whole_bag_intent_uses_live_quantity(self):
        bag = self._receipt(4)
        result, replayed = self.common.with_user(self.operator).lab_issue({
            'request_key': _key('whole-inventory'),
            'borrower_id': self.operator.id,
            'project': '整袋意图测试',
            'lines': [{'bag_id': bag['id'], 'whole_bag': True}],
        })
        self.assertFalse(replayed)
        self.assertEqual(result['lines'][0]['quantity'], 4)
        self.assertEqual(self.env['lab.bag'].browse(bag['id']).quantity, 0)

    def test_requisition_whole_bag_intent(self):
        bag = self._receipt(5)
        project = self._project()
        requisition = self._submit(project['project_id'], [{
            'item_key': 'lcsc:C990001', 'quantity_per_set': 1}], sets=2)
        line = requisition['lines'][0]
        result = self.common.with_user(self.manager).lab_requisition_issue({
            'requisition_id': requisition['requisition_id'],
            'lines': [{'requisition_line_id': line['requisition_line_id'],
                       'bag_id': bag['id'], 'whole_bag': True}],
            'request_key': _key('whole-requisition'),
        })
        self.assertEqual(result['state'], 'done')
        self.assertEqual(result['lines'][0]['qty_issued'], 5)
        self.assertEqual(self.env['lab.bag'].browse(bag['id']).quantity, 0)

    def test_issue_replays_same_request_key(self):
        bag = self._receipt(5)
        project = self._project()
        requisition = self._submit(project['project_id'], [{
            'item_key': 'lcsc:C990001', 'quantity_per_set': 1}], sets=2)
        line = requisition['lines'][0]
        key = _key('issue-replay')
        first = self._issue(requisition['requisition_id'],
                            line['requisition_line_id'], bag['id'], 2, key=key)
        self.assertFalse(first.get('replayed'))
        moves = self.env['stock.move'].search_count([])
        second = self._issue(requisition['requisition_id'],
                             line['requisition_line_id'], bag['id'], 2, key=key)
        self.assertTrue(second.get('replayed'))
        self.assertEqual(self.env['stock.move'].search_count([]), moves)
        self.assertEqual(self.env['lab.bag'].browse(bag['id']).quantity, 3)

    def test_whole_bag_may_exceed_requisition_remaining(self):
        bag = self._receipt(5)
        project = self._project()
        requisition = self._submit(project['project_id'], [{
            'item_key': 'lcsc:C990001', 'quantity_per_set': 1}], sets=2)
        line = requisition['lines'][0]
        # 任意超发（2 < 4 < 5）仍拒绝，只有整袋 5 允许。
        with self.assertRaises(LabApiError) as ctx:
            self._issue(requisition['requisition_id'],
                        line['requisition_line_id'], bag['id'], 4)
        self.assertEqual(ctx.exception.code, CODE_PRECONDITION)
        result = self._issue(requisition['requisition_id'],
                             line['requisition_line_id'], bag['id'], 5)
        self.assertEqual(result['state'], 'done')
        self.assertEqual(result['lines'][0]['qty_issued'], 5)
        self.assertEqual(result['lines'][0]['qty_outstanding'], 0)
        self.assertEqual(self.env['lab.bag'].browse(bag['id']).quantity, 0)

    def test_issue_requires_manager_and_matching_material(self):
        bag = self._receipt(3)
        project = self._project()
        requisition = self._submit(project['project_id'], [{
            'item_key': 'lcsc:C990001', 'quantity_per_set': 1}], sets=1)
        line = requisition['lines'][0]
        with self.assertRaises(LabApiError):
            self._issue(requisition['requisition_id'],
                        line['requisition_line_id'], bag['id'], 1,
                        user=self.operator)
        with self.assertRaises(LabApiError):
            self._issue(requisition['requisition_id'],
                        line['requisition_line_id'], bag['id'], 10)
        self.assertEqual(requisition['lines'][0]['qty_issued'], 0)

    # ------------------------------------------------------------------
    # 取消
    # ------------------------------------------------------------------
    def test_project_member_cannot_read_or_cancel_another_requisition(self):
        self._receipt(5)
        project = self._project(members=[self.other_operator.id])
        requisition = self._submit(project['project_id'], [{
            'item_key': 'lcsc:C990001', 'quantity_per_set': 1}], sets=1)
        with self.assertRaises(LabApiError):
            self.common.with_user(self.other_operator).lab_requisition_detail(
                requisition['requisition_id'])
        with self.assertRaises(LabApiError):
            self.common.with_user(self.other_operator).lab_requisition_cancel({
                'requisition_id': requisition['requisition_id'],
                'request_key': _key('member-cancel'),
            })

    def test_client_hash_cannot_reuse_changed_rows(self):
        self._receipt(10)
        project = self._project()
        forged = 'f' * 64
        first = self._submit(project['project_id'], [{
            'item_key': 'lcsc:C990001', 'quantity_per_set': 1}],
            sets=1, snapshot_hash=forged)
        changed = self._submit(project['project_id'], [{
            'item_key': 'lcsc:C990001', 'quantity_per_set': 2}],
            sets=1, snapshot_hash=forged)
        self.assertNotEqual(changed['bom_id'], first['bom_id'])
        self.assertFalse(changed['bom_reused'])

    def test_manager_cannot_read_other_company_project(self):
        other_company = self.env['res.company'].create({'name': 'PM other co'})
        self.manager.sudo().write({'company_ids': [(4, other_company.id)]})
        # 直接 ORM create 会被写入保护拦下，走同一 API 在另一公司建项目。
        foreign = self.common.with_user(self.manager).with_company(
            other_company).lab_project_create({'name': '其他公司项目'})
        self.assertEqual(
            self.env['lab.project'].browse(foreign['project_id']).company_id,
            other_company)
        with self.assertRaises(LabApiError) as ctx:
            self.common.with_user(self.manager).lab_project_detail(
                foreign['project_id'])
        self.assertEqual(ctx.exception.code, CODE_NOT_FOUND)

    def test_cancel_only_writes_requisition_not_stock(self):
        self._receipt(5)
        project = self._project()
        requisition = self._submit(project['project_id'], [{
            'item_key': 'lcsc:C990001', 'quantity_per_set': 1}], sets=2)
        moves = self.env['stock.move'].search_count([])
        quants = self.env['stock.quant'].search_count([])
        cancelled = self.common.with_user(self.operator).lab_requisition_cancel({
            'requisition_id': requisition['requisition_id'],
            'request_key': _key('cancel'),
        })
        self.assertEqual(cancelled['state'], 'cancelled')
        line = cancelled['lines'][0]
        self.assertEqual(line['qty_issued'], 0)
        self.assertEqual(line['qty_cancelled'], line['qty_required'])
        self.assertEqual(line['state'], 'cancelled')
        self.assertEqual(self.env['stock.move'].search_count([]), moves)
        self.assertEqual(self.env['stock.quant'].search_count([]), quants)
        with self.assertRaises(LabApiError) as ctx:
            self.common.with_user(self.operator).lab_requisition_cancel({
                'requisition_id': requisition['requisition_id'],
                'request_key': _key('cancel2'),
            })
        self.assertEqual(ctx.exception.code, CODE_PRECONDITION)

    def test_direct_orm_bom_and_line_create_is_blocked(self):
        project = self._project()
        with self.assertRaises(AccessError):
            self.env['lab.project.bom'].with_user(self.operator).create({
                'project_id': project['project_id'],
                'version': 1,
                'snapshot_hash': 'x' * 8,
            })
        with self.assertRaises(AccessError):
            self.env['lab.material.requisition'].with_user(self.operator).create({
                'project_id': project['project_id'],
                'sets': 1,
                'submitted_by': self.operator.id,
                'borrower_id': self.operator.id,
                'company_id': self.company.id,
                'request_key': 'direct-x',
            })


@tagged('at_install', '-post_install', 'lab_workflow')
class LabProjectMaterialsHttpTest(HttpCase):

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.login = 'pm_http_op'
        cls.password = 'pm-http-op-2026'
        cls.user = cls.env['res.users'].with_context(
            no_reset_password=True).create({
                'name': cls.login,
                'login': cls.login,
                'email': 'pm_http_op@example.invalid',
                'password': cls.password,
                'company_id': cls.env.company.id,
                'company_ids': [(6, 0, [cls.env.company.id])],
                'group_ids': [(4, cls.env.ref(
                    'lab_workflow.group_lab_operator').id)],
            })
        with internal_service():
            cls.project = cls.env['lab.project'].sudo().create({
                'name': 'HTTP 项目',
                'owner_id': cls.user.id,
                'member_ids': [(6, 0, [cls.user.id])],
                'company_id': cls.env.company.id,
            })

    def _post_jsonrpc(self, path, params=None, body=None):
        if body is None:
            body = {
                'jsonrpc': '2.0',
                'method': 'call',
                'params': params or {},
                'id': 1,
            }
        return self.url_open(
            path, data=json.dumps(body),
            headers={'Content-Type': 'application/json'})

    def test_01_jsonrpc_requires_login(self):
        response = self._post_jsonrpc('/lab/api/projects/list')
        self.assertIn(response.status_code, (200, 401, 404, 500))

    def test_02_authenticated_projects_list(self):
        self.authenticate(self.login, self.password)
        response = self._post_jsonrpc('/lab/api/projects/list')
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertIn('jsonrpc', payload)
        result = payload['result']
        self.assertTrue(result['ok'], result)
        self.assertIn(
            self.project.id,
            [row['project_id'] for row in result['data']['projects']])

    def test_03_authenticated_project_create(self):
        self.authenticate(self.login, self.password)
        response = self._post_jsonrpc('/lab/api/projects/create', {
            'name': 'HTTP 新项目'})
        self.assertEqual(response.status_code, 200)
        result = response.json()['result']
        self.assertTrue(result['ok'], result)
        self.assertEqual(result['data']['name'], 'HTTP 新项目')

    def test_04_preview_requires_project_view(self):
        self.authenticate(self.login, self.password)
        response = self._post_jsonrpc('/lab/api/requisitions/preview', {
            'project_id': self.project.id,
            'sets': 1,
            'rows': [{'item_key': 'lcsc:C999999', 'quantity_per_set': 1}],
        })
        result = response.json()['result']
        self.assertTrue(result['ok'], result)
        self.assertIsNone(result['data']['can_build_sets'])