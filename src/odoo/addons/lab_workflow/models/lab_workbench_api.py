# -*- coding: utf-8 -*-
"""V5 工作台只读聚合（POST /lab/api/workbench/summary）。

所有统计与待办都按当前公司、当前账号、角色和对象实时状态计算：

* 数量只读 Odoo ``stock.quant`` / ``stock.move``，不建立第二套库存余额，
  也不混入供应商库存；
* 普通用户只看到自己可处理的队列，管理员专属待办仅管理员可见；
* 每个任务域有完整 ``count``、分页 ``items``、``has_more`` 与 ``next_cursor``；
* 每个条目返回服务端计算的 ``blocked_reason``、``next_action`` 与
  ``capabilities``，前端不自行推断权限或下一步。
"""

from urllib.parse import quote_plus

from odoo import api, fields, models

from ..tools import v5_rules
from .lab_pick import PICK_STATES
from .lab_pick_api import ACTIVE_ORDER_STATES
from .lab_requisition import STATE_SELECTION
from .lab_workflow_common import LabApiError


PENDING_LABELS = {
    'pending': '待入库',
    'entered': '已录入待上架',
}
REQUISITION_LABELS = dict(STATE_SELECTION)
PICK_LABELS = dict(PICK_STATES)
REQUISITION_OPEN_STATES = ('submitted', 'processing', 'partial')


class LabWorkbenchApi(models.AbstractModel):
    _inherit = 'lab.workflow.common'

    # ------------------------------------------------------------------
    # 入口与分页
    # ------------------------------------------------------------------
    @api.model
    def lab_workbench_summary(self, params=None):
        """返回 ``as_of`` / ``stats`` / ``todos`` 的只读工作台快照。"""
        self._lab_threshold_require_lab_read()
        params = params if params is not None else {}
        if not isinstance(params, dict):
            raise LabApiError.validation(
                '请求参数必须是对象', {'params': 'invalid'})
        limit = self._lab_v5_page_limit(
            params.get('limit'), v5_rules.DEFAULT_TODO_LIMIT,
            v5_rules.MAX_TODO_LIMIT, 'limit')
        raw_cursors = params.get('cursors')
        if raw_cursors not in (None, '', False) and not isinstance(
                raw_cursors, dict):
            raise LabApiError.validation(
                'cursors 必须是按任务域编码映射的对象', {'cursors': 'invalid'})
        cursors = raw_cursors or {}

        operator = self._lab_has_operator_role()
        manager = self._lab_is_lab_manager()
        company_id = self.env.company.id
        uid = self.env.uid
        now = fields.Datetime.now()

        # 与 /inventory/health_summary 同源；low_limit=0 取全量低库存候选，
        # 由工作台自己分页，避免把已截断的前 20 条伪装成完整队列。
        health = self.lab_inventory_health_summary(low_limit=0)

        todos = [
            self._lab_wb_pending_receipts(
                company_id, uid, operator, manager, limit, params, cursors),
            self._lab_wb_requisitions(
                company_id, uid, manager, limit, params, cursors),
        ]
        if operator:
            todos.append(self._lab_wb_pick_orders(
                company_id, uid, manager, operator, now, limit, params, cursors))
        todos.append(self._lab_wb_returns(
            company_id, uid, operator, limit, params, cursors))
        todos.append(self._lab_wb_shortage_projects(
            manager, limit, params, cursors))
        todos.append(self._lab_wb_low_stock(
            health, manager, limit, params, cursors))
        if manager:
            todos.append(self._lab_wb_abnormal_bags(
                company_id, limit, params, cursors))

        stats = self._lab_wb_stats(health, company_id)
        stats['todo_counts'] = {
            group['code']: group['count'] for group in todos
        }
        return {
            'as_of': fields.Datetime.to_string(fields.Datetime.now()),
            'stats': stats,
            'todos': todos,
        }

    @api.model
    def _lab_wb_cursor(self, code, params, cursors):
        raw = cursors.get(code)
        if raw is None:
            raw = params.get('%s_cursor' % code)
        return self._lab_v5_cursor(raw, '%s_cursor' % code)

    @api.model
    def _lab_wb_model_page(self, model_name, base_domain, cursor_id, limit,
                           active_test=True):
        Model = self.env[model_name].sudo()
        if not active_test:
            Model = Model.with_context(active_test=False)
        total = Model.search_count(base_domain)
        domain = list(base_domain)
        if cursor_id is not None:
            domain.append(('id', '<', int(cursor_id)))
        rows = Model.search(domain, limit=limit + 1, order='id desc')
        has_more = len(rows) > limit
        page = rows[:limit]
        next_cursor = str(page[-1].id) if has_more and page else None
        return page, total, has_more, next_cursor

    @api.model
    def _lab_wb_list_page(self, rows, cursor_id, limit):
        rows = sorted(rows, key=lambda row: int(row.get('_entity_id') or 0),
                      reverse=True)
        total = len(rows)
        if cursor_id is not None:
            rows = [row for row in rows
                    if int(row.get('_entity_id') or 0) < int(cursor_id)]
        has_more = len(rows) > limit
        page = rows[:limit]
        next_cursor = (str(page[-1]['_entity_id'])
                       if has_more and page else None)
        return page, total, has_more, next_cursor

    @api.model
    def _lab_wb_item(self, entity_type, entity_id, title, status, status_label,
                     blocked_reason, owner_id, owner_name, next_action,
                     capabilities, metadata=None):
        return v5_rules.build_todo_item(
            entity_type=entity_type,
            entity_id=entity_id,
            title=title,
            status=status,
            status_label=status_label,
            blocked_reason=blocked_reason,
            owner_id=owner_id,
            owner_name=owner_name,
            next_action=next_action,
            capabilities=capabilities,
            metadata=metadata,
        )

    # ------------------------------------------------------------------
    # 待入库 / 待上架
    # ------------------------------------------------------------------
    @api.model
    def _lab_wb_pending_receipts(self, company_id, uid, operator, manager,
                                 limit, params, cursors):
        code = 'pending_receipts'
        cursor_id = self._lab_wb_cursor(code, params, cursors)
        domain = [
            ('company_id', '=', company_id),
            ('state', 'in', ('pending', 'entered')),
            ('owner_id', '=', uid),
        ]
        page, total, has_more, next_cursor = self._lab_wb_model_page(
            'lab.pending.receipt', domain, cursor_id, limit)
        items = []
        for record in page:
            payload = record._lab_pending_dict()
            is_owner = record.owner_id.id == uid
            can_act = bool(operator and is_owner)
            blocked = None
            if not is_owner:
                blocked = v5_rules.capability_reason(
                    'NOT_OWNER', '只有制袋人可以处理该待入库袋')
            elif not operator:
                blocked = v5_rules.capability_reason(
                    'FORBIDDEN', '当前账号没有入库作业权限')
            if can_act and record.state == 'entered':
                action_code = 'shelve_pending'
                action_label = '扫码上架'
                deep_link = '/scan?raw=%s' % quote_plus(
                    payload.get('payload') or record.trace_code)
            elif can_act:
                action_code = 'record_pending'
                action_label = '确认录入'
                deep_link = '/lab/receipts?pending_id=%s' % record.id
            else:
                action_code = 'view_pending'
                action_label = '查看待入库袋'
                deep_link = '/lab/receipts?pending_id=%s' % record.id
            next_action = v5_rules.build_next_action(
                action_code, action_label, 'web', deep_link,
                enabled=can_act, reason=None if can_act else blocked)
            capabilities = {
                'can_view': True,
                'can_enter': bool(can_act and record.state == 'pending'),
                'can_confirm': can_act,
                'can_cancel': bool(can_act and record.state in ('pending', 'entered')),
                'can_print': can_act,
            }
            items.append(self._lab_wb_item(
                'pending_receipt', record.id,
                '%s · %s' % (record.trace_code, record.product_tmpl_id.name),
                record.state, PENDING_LABELS.get(record.state, record.state),
                blocked, record.owner_id.id, record.owner_id.name,
                next_action, capabilities, {
                    'trace_code': record.trace_code,
                    'state': record.state,
                    'quantity': record.quantity,
                    'initial_quantity': record.initial_quantity,
                    'item_key': payload.get('item_key'),
                    'bag_id': record.bag_id.id or None,
                    'entered_at': payload.get('entered_at'),
                    'consumed_quantity': record.consumed_quantity,
                }))
        return v5_rules.build_todo_group(
            code, code, '待入库 / 待上架', total, items, has_more, next_cursor)

    # ------------------------------------------------------------------
    # 待处理用料单
    # ------------------------------------------------------------------
    @api.model
    def _lab_wb_requisitions(self, company_id, uid, manager, limit,
                             params, cursors):
        code = 'requisitions'
        cursor_id = self._lab_wb_cursor(code, params, cursors)
        domain = [
            ('company_id', '=', company_id),
            ('state', 'in', REQUISITION_OPEN_STATES),
        ]
        if not manager:
            domain += ['|', ('submitted_by', '=', uid),
                       ('borrower_id', '=', uid)]
        page, total, has_more, next_cursor = self._lab_wb_model_page(
            'lab.material.requisition', domain, cursor_id, limit)
        items = []
        for record in page:
            if manager:
                next_action = v5_rules.build_next_action(
                    'process_requisition', '处理用料单', 'web',
                    '/lab/requisitions?tab=pending&requisition_id=%s' % record.id)
            else:
                next_action = v5_rules.build_next_action(
                    'view_requisition', '查看用料单', 'web',
                    '/lab/requisitions?tab=mine&requisition_id=%s' % record.id)
            capabilities = {
                'can_view': True,
                'can_process': manager,
                'can_issue': manager,
                'can_cancel': self._lab_project_can_cancel(record),
            }
            items.append(self._lab_wb_item(
                'requisition', record.id,
                '%s · %s' % (record.name, record.project_id.name),
                record.state,
                REQUISITION_LABELS.get(record.state, record.state),
                None,
                record.submitted_by.id, record.submitted_by.name,
                next_action, capabilities, {
                    'name': record.name,
                    'project_id': record.project_id.id,
                    'project_name': record.project_id.name,
                    'borrower_id': record.borrower_id.id,
                    'borrower_name': record.borrower_id.name,
                    'sets': record.sets,
                    'progress': record._lab_progress(),
                }))
        return v5_rules.build_todo_group(
            code, code, '待处理用料单', total, items, has_more, next_cursor)

    # ------------------------------------------------------------------
    # 待拣货
    # ------------------------------------------------------------------
    @api.model
    def _lab_wb_pick_orders(self, company_id, uid, manager, operator, now,
                            limit, params, cursors):
        code = 'pick_orders'
        cursor_id = self._lab_wb_cursor(code, params, cursors)
        domain = [
            ('company_id', '=', company_id),
            ('state', 'in', ACTIVE_ORDER_STATES),
            ('expires_at', '>', now),
        ]
        if not (manager or operator):
            domain += ['|', ('requester_id', '=', uid),
                       ('borrower_id', '=', uid)]
        page, total, has_more, next_cursor = self._lab_wb_model_page(
            'lab.pick.order', domain, cursor_id, limit)
        items = []
        for record in page:
            can_confirm = bool(operator or manager)
            can_cancel = bool(manager or record.requester_id.id == uid)
            next_action = v5_rules.build_next_action(
                'confirm_pick', '扫码拣货', 'client', '/pick',
                enabled=can_confirm,
                reason=None if can_confirm else v5_rules.capability_reason(
                    'FORBIDDEN', '当前账号没有拣货确认权限'))
            items.append(self._lab_wb_item(
                'pick_order', record.id,
                '%s · %s' % (record.name, record.project_id.name),
                record.state, PICK_LABELS.get(record.state, record.state),
                None,
                record.requester_id.id, record.requester_id.name,
                next_action, {
                    'can_view': True,
                    'can_confirm': can_confirm,
                    'can_cancel': can_cancel,
                }, {
                    'name': record.name,
                    'project_id': record.project_id.id,
                    'project_name': record.project_id.name,
                    'borrower_id': record.borrower_id.id,
                    'channel': record.channel,
                    'expires_at': fields.Datetime.to_string(record.expires_at),
                    'line_count': len(record.line_ids),
                }))
        return v5_rules.build_todo_group(
            code, code, '待拣货', total, items, has_more, next_cursor)

    # ------------------------------------------------------------------
    # 待归还
    # ------------------------------------------------------------------
    @api.model
    def _lab_wb_returns(self, company_id, uid, operator, limit,
                        params, cursors):
        code = 'returns'
        cursor_id = self._lab_wb_cursor(code, params, cursors)
        domain = [
            ('company_id', '=', company_id),
            ('outstanding_quantity', '>', 0),
        ]
        if not self._lab_can_issue_for_others_v5():
            domain.append(('borrower_id', '=', uid))
        page, total, has_more, next_cursor = self._lab_wb_model_page(
            'lab.issue.line', domain, cursor_id, limit)
        items = []
        for line in page:
            bag_id = line.bag_id.id
            bag = (self.env['lab.bag'].sudo().with_context(active_test=False)
                   .browse(bag_id).exists()) if bag_id else self.env['lab.bag']
            voided = bool(not bag or bag.voided_at or not bag.active)
            can_return = bool(
                operator
                and (self._lab_can_issue_for_others_v5()
                     or line.borrower_id.id == uid)
                and not voided)
            blocked = None
            if not bag:
                blocked = v5_rules.capability_reason(
                    'BAG_MISSING', '原领用记录的袋不存在')
            elif voided:
                blocked = v5_rules.capability_reason(
                    'BAG_VOIDED', '原领用记录的实物袋已作废')
            elif not operator:
                blocked = v5_rules.capability_reason(
                    'FORBIDDEN', '当前账号没有归还权限')
            elif not (self._lab_can_issue_for_others_v5()
                      or line.borrower_id.id == uid):
                blocked = v5_rules.capability_reason(
                    'NOT_OWNER', '只能归还自己的领用记录')
            next_action = v5_rules.build_next_action(
                'quick_return' if can_return else 'view_issue',
                '快捷归还' if can_return else '查看领用记录',
                'web', '/lab/return?issue_line_id=%s' % line.id,
                enabled=can_return,
                reason=None if can_return else blocked)
            issue = line._lab_issue_line_dict()
            issue['project_id'] = line.project_id.id or None
            issue['board_id'] = line.board_id.id or None
            items.append(self._lab_wb_item(
                'issue_line', line.id,
                '%s · %s' % (bag.trace_code if bag else '',
                             bag.product_tmpl_id.name if bag else ''),
                'outstanding', '待归还', blocked,
                line.borrower_id.id, line.borrower_id.name,
                next_action, {
                    'can_view': True,
                    'can_return': can_return,
                }, issue))
        return v5_rules.build_todo_group(
            code, code, '待归还', total, items, has_more, next_cursor)

    # ------------------------------------------------------------------
    # 缺料项目
    # ------------------------------------------------------------------
    @api.model
    def _lab_wb_shortage_projects(self, manager, limit, params, cursors):
        code = 'shortage_projects'
        cursor_id = self._lab_wb_cursor(code, params, cursors)
        rows = [
            row for row in self._lab_project_readiness_rows(limit=None)
            if float(row.get('total_shortage') or 0.0) > 1e-9
        ]
        for row in rows:
            row['_entity_id'] = row['project_id']
        page, total, has_more, next_cursor = self._lab_wb_list_page(
            rows, cursor_id, limit)
        items = []
        for row in page:
            shortage_lines = int(row.get('shortage_lines') or 0)
            shortage_qty = float(row.get('total_shortage') or 0.0)
            blocked = v5_rules.capability_reason(
                'MATERIAL_SHORTAGE',
                '缺料 %d 项，缺口 %g' % (shortage_lines, shortage_qty))
            next_action = v5_rules.build_next_action(
                'view_shortage', '查看项目缺料', 'web',
                '/lab/projects?project_id=%s' % row['project_id'])
            items.append(self._lab_wb_item(
                'project', row['project_id'], row.get('name') or '',
                'shortage', '缺料', blocked,
                row.get('owner_id'), row.get('owner_name'),
                next_action, {
                    'can_view': True,
                    'can_open_ibom': True,
                    'can_manage_project': manager,
                }, {
                    'planned_sets': row.get('planned_sets'),
                    'total_lines': row.get('total_lines'),
                    'ready_lines': row.get('ready_lines'),
                    'shortage_lines': shortage_lines,
                    'total_shortage': shortage_qty,
                }))
        return v5_rules.build_todo_group(
            code, code, '缺料项目', total, items, has_more, next_cursor)

    # ------------------------------------------------------------------
    # 低库存
    # ------------------------------------------------------------------
    @api.model
    def _lab_wb_low_stock(self, health, manager, limit, params, cursors):
        code = 'low_stock'
        cursor_id = self._lab_wb_cursor(code, params, cursors)
        rows = []
        for row in health.get('low_stock_items') or []:
            item = dict(row)
            item['_entity_id'] = item.get('product_template_id')
            rows.append(item)
        page, total, has_more, next_cursor = self._lab_wb_list_page(
            rows, cursor_id, limit)
        items = []
        for row in page:
            available = float(row.get('available_qty') or 0.0)
            threshold = float(row.get('effective_threshold') or 0.0)
            blocked = v5_rules.capability_reason(
                'LOW_STOCK',
                '可用量 %g 低于生效阈值 %g' % (available, threshold))
            item_key = quote_plus(row.get('item_key') or '')
            if manager:
                next_action = v5_rules.build_next_action(
                    'adjust_threshold', '调整阈值', 'web',
                    '/lab/settings?tab=thresholds&item_key=%s' % item_key)
            else:
                next_action = v5_rules.build_next_action(
                    'view_material', '查看器件', 'web',
                    '/lab?view=materials&item_key=%s' % item_key)
            metadata = dict(row)
            metadata.pop('_entity_id', None)
            items.append(self._lab_wb_item(
                'material', row.get('product_template_id'),
                row.get('name') or '', 'low_stock', '低库存', blocked,
                None, None, next_action, {
                    'can_view': True,
                    'can_set_threshold': manager,
                }, metadata))
        return v5_rules.build_todo_group(
            code, code, '低库存预警', total, items, has_more, next_cursor)

    # ------------------------------------------------------------------
    # 异常实物袋（仅管理员）
    # ------------------------------------------------------------------
    @api.model
    def _lab_wb_abnormal_bags(self, company_id, limit, params, cursors):
        code = 'abnormal_bags'
        cursor_id = self._lab_wb_cursor(code, params, cursors)
        domain = [
            ('company_id', '=', company_id),
            '|', ('active', '=', False), ('voided_at', '!=', False),
        ]
        page, total, has_more, next_cursor = self._lab_wb_model_page(
            'lab.bag', domain, cursor_id, limit, active_test=False)
        items = []
        for bag in page:
            payload = bag._lab_bag_dict()
            next_action = v5_rules.build_next_action(
                'view_bag', '查看实物袋', 'web', '/lab/bags/%s' % bag.id)
            items.append(self._lab_wb_item(
                'bag', bag.id,
                '%s · %s' % (bag.trace_code, bag.product_tmpl_id.name),
                'voided', '已作废', None, None, None,
                next_action, {
                    'can_view': True,
                    'can_manage_bag': True,
                    'can_restore': False,
                }, {
                    'trace_code': bag.trace_code,
                    'item_key': payload.get('item_key'),
                    'name': payload.get('name'),
                    'voided_at': payload.get('voided_at'),
                    'voided_by_id': payload.get('voided_by_id'),
                    'voided_by_name': payload.get('voided_by_name'),
                    'void_reason': payload.get('void_reason'),
                    'void_operation_id': payload.get('void_operation_id'),
                }))
        return v5_rules.build_todo_group(
            code, code, '异常实物袋', total, items, has_more, next_cursor)

    # ------------------------------------------------------------------
    # 统计（只读 stock.quant / 实物袋，不读供应商库存）
    # ------------------------------------------------------------------
    @api.model
    def _lab_wb_stats(self, health, company_id):
        company_domain = ['|', ('company_id', '=', False),
                          ('company_id', '=', company_id)]
        quants = self.env['stock.quant'].sudo().search_read(
            [
                ('location_id.usage', '=', 'internal'),
                ('location_id.active', '=', True),
                *company_domain,
            ],
            ['product_id', 'quantity', 'reserved_quantity'],
        )
        product_ids = sorted({
            row['product_id'][0] for row in quants
            if row.get('product_id')
        })
        pid_to_tid = {}
        if product_ids:
            for row in self.env['product.product'].sudo().browse(
                    product_ids).read(['id', 'product_tmpl_id']):
                if row.get('product_tmpl_id'):
                    pid_to_tid[row['id']] = row['product_tmpl_id'][0]
        on_hand_by_tid = {}
        on_hand = reserved = 0.0
        for row in quants:
            product = row.get('product_id')
            if not product:
                continue
            qty = float(row.get('quantity') or 0.0)
            res = float(row.get('reserved_quantity') or 0.0)
            on_hand += qty
            reserved += res
            tid = pid_to_tid.get(product[0])
            if tid:
                on_hand_by_tid[tid] = on_hand_by_tid.get(tid, 0.0) + qty
        stocked_templates = sum(
            1 for qty in on_hand_by_tid.values() if qty > 1e-9)
        locations = self.env['stock.location'].sudo().search_count([
            ('usage', '=', 'internal'),
            ('active', '=', True),
            *company_domain,
        ])
        bags = self.env['lab.bag'].sudo().search_count([
            ('company_id', '=', company_id),
            ('active', '=', True),
        ])
        counts = health.get('counts') or {}
        return {
            'product_templates': int(counts.get('total') or 0),
            'stocked_templates': stocked_templates,
            'empty_templates': int(counts.get('empty') or 0),
            'healthy_templates': int(counts.get('ok') or 0),
            'low_stock_templates': int(counts.get('low') or 0),
            'locations': locations,
            'bags': bags,
            'on_hand_quantity': round(on_hand, 6),
            'reserved_quantity': round(reserved, 6),
            'available_quantity': round(max(0.0, on_hand - reserved), 6),
            'default_low_stock_threshold': health.get('default_threshold', 0),
        }
