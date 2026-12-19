# -*- coding: utf-8 -*-
"""拣货单业务方法：软预占、查询、取消、过期与扫码确认。

软预占只锁业务行/拣货单，不写 stock.quant 或 stock.move；确认时复用
``_lab_issue_once`` 产生真实库存事务。
"""

import hashlib
import logging
import uuid

from odoo import api, fields, models

from .lab_workflow_common import (
    LabApiError, LabConcurrencyRetry, PG_CONCURRENCY_ERRORS, internal_only,
    internal_service,
)


_logger = logging.getLogger(__name__)


def _internal_error(action, exc):
    error_id = uuid.uuid4().hex[:12]
    _logger.exception('%s失败 [error_id=%s]', action, error_id)
    return LabApiError('INTERNAL_ERROR', '服务器内部错误（编号 %s）' % error_id,
                       {'error_id': error_id})


RESERVE_METHOD = 'picks.reserve'
CONFIRM_METHOD = 'picks.confirm'
CANCEL_METHOD = 'picks.cancel'
PICK_TTL_HOURS = 2
ACTIVE_ORDER_STATES = ('reserved', 'picking', 'partial')
ACTIVE_LINE_STATES = ('reserved', 'picking')


class LabWorkflowPickApi(models.AbstractModel):
    _inherit = 'lab.workflow.common'

    # ------------------------------------------------------------------
    # 工具
    # ------------------------------------------------------------------
    @api.model
    def _lab_pick_active_domain(self, bag_ids=None, exclude_line_id=None):
        domain = [
            ('state', 'in', ACTIVE_LINE_STATES),
            ('order_id.state', 'in', ACTIVE_ORDER_STATES),
            ('order_id.expires_at', '>', fields.Datetime.now()),
        ]
        if bag_ids is not None:
            domain.append(('bag_id', 'in', list(bag_ids)))
        if exclude_line_id:
            domain.append(('id', '!=', exclude_line_id))
        return domain

    @api.model
    def _lab_pick_soft_used(self, bag_ids, exclude_line_id=None):
        lines = self.env['lab.pick.line'].sudo().search(
            self._lab_pick_active_domain(bag_ids, exclude_line_id))
        used = {}
        for line in lines:
            used[line.bag_id.id] = used.get(line.bag_id.id, 0.0) + line.quantity
        return used

    @api.model
    def _lab_pick_get(self, order_id, for_write=False):
        oid = self.lab_int(order_id, 'pick_order_id', minimum=1, required=True)
        order = self.env['lab.pick.order'].sudo().browse(oid).exists()
        if not order or order.company_id != self.env.company:
            raise LabApiError.not_found('拣货单不存在或无权访问：%s' % (order_id,),
                                        {'pick_order_id': 'not_found'})
        uid = self.env.uid
        if not (order.requester_id.id == uid or order.borrower_id.id == uid
                or self._lab_project_is_manager()
                or self.env.user.has_group('lab_workflow.group_lab_operator')):
            raise LabApiError.not_found('拣货单不存在或无权访问：%s' % (order_id,),
                                        {'pick_order_id': 'not_found'})
        if for_write and order.requester_id.id != uid \
                and not self._lab_project_is_manager():
            raise LabApiError.forbidden('只有发起人或管理员可以修改拣货单',
                                        {'pick_order_id': 'forbidden'})
        return order

    # ------------------------------------------------------------------
    # 软预占
    # ------------------------------------------------------------------
    @api.model
    @internal_only
    def lab_pick_reserve(self, params):
        request_key = self.lab_request_key(params)
        return self.lab_run_with_concurrency_retry(
            lambda: self._lab_pick_reserve_once(params, request_key))

    def _lab_pick_reserve_once(self, params, request_key):
        log, replay = self.lab_begin_request(
            request_key, RESERVE_METHOD, params, 'lab.pick.order')
        if replay:
            replay = dict(replay or {})
            replay['replayed'] = True
            return replay
        try:
            with self.lab_savepoint():
                project = self._lab_project_get(params.get('project_id'))
                board = self._lab_project_submit_board(project, params)
                borrower = self._lab_project_submit_borrower(
                    params.get('borrower_id'))
                channel = params.get('channel') or 'web'
                if channel not in ('eda', 'web', 'client'):
                    raise LabApiError.validation('来源无效',
                                                 {'channel': 'invalid'})
                entries = params.get('lines')
                if not isinstance(entries, list) or not entries:
                    raise LabApiError.validation('拣货明细不能为空',
                                                 {'lines': 'required'})
                if len(entries) > 100:
                    raise LabApiError.validation('一次最多 100 条拣货明细',
                                                 {'lines': 'too_many'})
                bag_ids = []
                parsed = []
                for entry in entries:
                    if not isinstance(entry, dict):
                        raise LabApiError.validation('拣货明细格式错误',
                                                     {'lines': 'invalid'})
                    bag_id = self.lab_int(entry.get('bag_id'), 'bag_id',
                                          minimum=1)
                    if bag_id in bag_ids:
                        raise LabApiError.validation('同一袋不能重复预占',
                                                     {'lines': 'duplicate'})
                    bag_ids.append(bag_id)
                    parsed.append((bag_id, entry.get('quantity'),
                                   bool(entry.get('whole_bag'))))
                self.lab_sql_lock('lab_bag', 'id IN %s',
                                  (tuple(sorted(bag_ids)),))
                bags = self.env['lab.bag'].sudo().with_context(
                    active_test=False).browse(sorted(bag_ids)).exists()
                if len(bags) != len(bag_ids):
                    raise LabApiError.not_found('袋不存在或无权访问',
                                                {'lines': 'bag_not_found'})
                bags.invalidate_recordset(['quantity', 'lot_id', 'location_id',
                                           'product_id', 'company_id',
                                           'active', 'voided_at', 'void_reason'])
                self.lab_bag_key_share(bags.ids)
                soft = self._lab_pick_soft_used(bag_ids)
                lines = []
                for bag_id, raw_qty, whole in parsed:
                    bag = bags.filtered(lambda row: row.id == bag_id)
                    if bag.company_id != self.env.company:
                        raise LabApiError.forbidden(
                            '袋 %s 属于其他公司，不能预占' % bag.trace_code,
                            {'lines': 'wrong_company'})
                    if bag.voided_at or not bag.active:
                        raise LabApiError.precondition(
                            '袋 %s 已作废，不能预占' % bag.trace_code,
                            {'lines': 'bag_voided', 'bag_id': 'voided'})
                    available = self.lab_live_bag_quantity(bag)[
                        'available_quantity'] - soft.get(bag.id, 0.0)
                    if available <= 0:
                        raise LabApiError.precondition(
                            '袋 %s 已被其他拣货单锁定或没有可用库存'
                            % bag.trace_code, {'lines': 'insufficient_stock'})
                    if whole:
                        quantity = self.lab_check_quantity(
                            bag.product_id, available)
                    else:
                        quantity = self.lab_check_quantity(
                            bag.product_id, raw_qty)
                        if quantity - available > 1e-9:
                            raise LabApiError.precondition(
                                '袋 %s 可预占 %s，本次要 %s'
                                % (bag.trace_code, available, quantity),
                                {'lines': 'insufficient_stock'})
                    lines.append((0, 0, {
                        'bag_id': bag.id,
                        'quantity': quantity,
                        'state': 'reserved',
                        'active_key': str(bag.id),
                    }))
                expires = fields.Datetime.add(
                    fields.Datetime.now(), hours=PICK_TTL_HOURS)
                order = self.env['lab.pick.order'].sudo().create({
                    'project_id': project.id,
                    'board_id': board.id if board else False,
                    'requester_id': self.env.uid,
                    'borrower_id': borrower.id,
                    'channel': channel,
                    'state': 'reserved',
                    'request_key': request_key,
                    'source_ref': params.get('source_ref') or False,
                    'note': params.get('note') or False,
                    'expires_at': expires,
                    'line_ids': lines,
                })
                data = order._lab_pick_dict(with_lines=True)
                data['replayed'] = False
                self.lab_finish_request(log, data)
                return data
        except LabApiError as error:
            if log:
                self.lab_fail_request(log, error)
            raise
        except (LabConcurrencyRetry,) + PG_CONCURRENCY_ERRORS:
            raise
        except Exception as exc:  # noqa: BLE001
            wrapped = _internal_error('拣货预占', exc)
            if log:
                self.lab_fail_request(log, wrapped)
            raise wrapped

    # ------------------------------------------------------------------
    # 查询 / 取消
    # ------------------------------------------------------------------
    @api.model
    def lab_pick_list(self, state=None, channel=None, mine=False,
                      cursor=None, limit=None):
        cursor_id, page_limit = self._lab_project_page(cursor, limit)
        domain = [('company_id', '=', self.env.company.id)]
        if state:
            if state not in dict(self.env['lab.pick.order']._fields['state'].selection):
                raise LabApiError.validation('拣货单状态无效', {'state': 'invalid'})
            domain.append(('state', '=', state))
        if channel:
            domain.append(('channel', '=', channel))
        uid = self.env.uid
        if mine or not (self._lab_project_is_manager()
                        or self.env.user.has_group('lab_workflow.group_lab_operator')):
            domain += ['|', ('requester_id', '=', uid), ('borrower_id', '=', uid)]
        if cursor_id is not None:
            domain.append(('id', '<', int(cursor_id)))
        orders = self.env['lab.pick.order'].sudo().search(
            domain, limit=page_limit + 1, order='id desc')
        has_more = len(orders) > page_limit
        page = orders[:page_limit]
        return {
            'pick_orders': [order._lab_pick_dict() for order in page],
            'next_cursor': str(page[-1].id) if has_more and page else None,
        }

    @api.model
    def lab_pick_detail(self, pick_order_id):
        order = self._lab_pick_get(pick_order_id)
        return order._lab_pick_dict(with_lines=True)

    @api.model
    @internal_only
    def lab_pick_cancel(self, params):
        order = self._lab_pick_get(params.get('pick_order_id'), for_write=True)
        if order.state not in ACTIVE_ORDER_STATES:
            raise LabApiError.precondition(
                '拣货单 %s 当前状态 %s，不能取消' % (order.name, order.state),
                {'pick_order_id': 'not_cancellable'})
        order.line_ids.sudo().write({'state': 'cancelled',
                                     'active_key': False})
        order.sudo().write({'state': 'cancelled'})
        return order._lab_pick_dict(with_lines=True)

    # ------------------------------------------------------------------
    # 扫码确认（真实库存事务）
    # ------------------------------------------------------------------
    @api.model
    @internal_only
    def lab_pick_confirm(self, params):
        order = self._lab_pick_get(params.get('pick_order_id'))
        line_id = self.lab_int(params.get('pick_line_id'), 'pick_line_id',
                               minimum=1, required=True)
        line = order.line_ids.filtered(lambda row: row.id == line_id)
        if not line:
            raise LabApiError.not_found('拣货明细不属于该拣货单',
                                        {'pick_line_id': 'not_found'})
        if line.state != 'reserved' or order.state not in ACTIVE_ORDER_STATES:
            raise LabApiError.precondition('该拣货明细已处理或单据已关闭',
                                           {'pick_line_id': 'not_reserved'})
        if order.expires_at <= fields.Datetime.now():
            order.line_ids.sudo().write({'state': 'expired',
                                         'active_key': False})
            order.sudo().write({'state': 'expired'})
            raise LabApiError.precondition('拣货单已过期，请重新预占',
                                           {'pick_order_id': 'expired'})
        request_key = params.get('request_key') or (
            'pick-confirm:%s:%s' % (order.id, line.id))
        request_key = self.lab_request_key({'request_key': request_key})
        log, replay = self.lab_begin_request(
            request_key, CONFIRM_METHOD, params, 'lab.pick.order')
        if replay:
            replay = dict(replay or {})
            replay['replayed'] = True
            return replay
        inner_key = 'pick-issue:%s' % hashlib.sha1(
            request_key.encode('utf-8')).hexdigest()
        try:
            result, replayed = self._lab_issue_once({
                'request_key': inner_key,
            'borrower_id': order.borrower_id.id,
            'project_id': order.project_id.id,
            'project': order.project_id.name,
            'board_id': order.board_id.id if order.board_id else None,
                'pick_line_id': line.id,
                'lines': [{'bag_id': line.bag_id.id, 'quantity': line.quantity}],
                'note': order.note or '',
            })
        except LabApiError as error:
            if log:
                self.lab_fail_request(log, error)
            raise
        issue_row = None
        for row in result.get('lines') or []:
            if row.get('bag_id') == line.bag_id.id:
                issue_row = row
                break
        if not issue_row:
            raise LabApiError.precondition('库存事务未返回该袋的领用行',
                                           {'pick_line_id': 'missing_issue'})
        line.sudo().write({
            'state': 'picked',
            'active_key': False,
            'issue_line_id': issue_row['issue_line_id'],
            'picked_by': self.env.uid,
            'picked_at': fields.Datetime.now(),
        })
        remaining = order.line_ids.filtered(lambda row: row.state == 'reserved')
        picked = order.line_ids.filtered(lambda row: row.state == 'picked')
        new_state = 'picked' if not remaining else (
            'partial' if picked else order.state)
        order.sudo().write({'state': new_state})
        data = order._lab_pick_dict(with_lines=True)
        data['issue'] = result
        data['replayed'] = bool(replayed)
        self.lab_finish_request(log, data)
        return data

    # ------------------------------------------------------------------
    # 过期释放（cron）
    # ------------------------------------------------------------------
    @api.model
    def _lab_expire_picks(self):
        now = fields.Datetime.now()
        expired = self.env['lab.pick.order'].sudo().search([
            ('state', 'in', ACTIVE_ORDER_STATES),
            ('expires_at', '<=', now),
        ])
        if expired:
            with internal_service():
                expired.line_ids.sudo().write({'state': 'expired',
                                               'active_key': False})
                expired.sudo().write({'state': 'expired'})
        return len(expired)

    # ------------------------------------------------------------------
    # 两个领取方向：需求补领 / 整项目出库（按袋 / 按实际数量）
    # ------------------------------------------------------------------
    @api.model
    def _lab_pick_board_shortages(self, project, only_board=None):
        """按子板最新 BOM 计算未覆盖数量；占用按 board_id 归属。"""
        Bom = self.env['lab.project.bom'].sudo()
        boards = [only_board] if only_board else list(project.board_ids)
        if not boards:
            boards = [None]
        occupancy = {}
        for line in self.env['lab.issue.line'].sudo().search([
                ('project_id', '=', project.id),
                ('company_id', '=', self.env.company.id),
                ('outstanding_quantity', '>', 0)]):
            key = (line.board_id.id or None, line.product_tmpl_id.id or 0)
            occupancy[key] = occupancy.get(key, 0.0) + line.outstanding_quantity
        rows = []
        sets = project.planned_sets or 0
        for board in boards:
            domain = [('project_id', '=', project.id),
                      ('board_id', '=', board.id if board else False)]
            bom = Bom.search(domain, order='version desc, id desc', limit=1)
            if not bom or sets <= 0:
                continue
            multiplier = board.multiplier if board else 1
            for line in bom.line_ids:
                template = line.selected_template_id or line.product_tmpl_id
                required = line.qty_per_set * sets * multiplier
                issued = occupancy.get(
                    (board.id if board else None,
                     template.id if template else 0), 0.0)
                shortage = max(0.0, required - issued)
                if shortage <= 1e-9:
                    continue
                rows.append({
                    'board': board,
                    'bom': bom,
                    'bom_line': line,
                    'template': template,
                    'required_quantity': required,
                    'issued_quantity': issued,
                    'shortage_quantity': shortage,
                })
        return rows

    @api.model
    @internal_only
    def lab_pick_dispatch(self, params):
        request_key = self.lab_request_key(params)
        return self.lab_run_with_concurrency_retry(
            lambda: self._lab_pick_dispatch_once(params, request_key))

    def _lab_pick_dispatch_once(self, params, request_key):
        log, replay = self.lab_begin_request(
            request_key, 'picks.dispatch', params, 'lab.pick.order')
        if replay:
            replay = dict(replay or {})
            replay['replayed'] = True
            return replay
        try:
            with self.lab_savepoint():
                project = self._lab_project_get(params.get('project_id'))
                board = self._lab_project_submit_board(project, params)
                borrower = self._lab_project_submit_borrower(
                    params.get('borrower_id'))
                direction = params.get('direction')
                mode = params.get('mode')
                if direction not in ('refill', 'whole'):
                    raise LabApiError.validation('领取方向无效',
                                                 {'direction': 'invalid'})
                if mode not in ('bag', 'exact'):
                    raise LabApiError.validation('领取方式无效',
                                                 {'mode': 'invalid'})
                rows = self._lab_pick_board_shortages(project, board)
                soft_used = {}
                pick_lines = []
                uncovered = []
                for row in rows:
                    template = row['template']
                    remaining = row['shortage_quantity']
                    if not template:
                        uncovered.append(row)
                        continue
                    bags = self.env['lab.bag'].sudo().search([
                        ('product_tmpl_id', '=', template.id),
                        ('company_id', '=', self.env.company.id),
                    ], order='id')
                    for bag in bags:
                        if remaining <= 1e-9:
                            break
                        live = self.lab_live_bag_quantity(bag)[
                            'available_quantity']
                        used = soft_used.get(bag.id, 0.0)
                        available = live - used
                        if available <= 1e-9:
                            continue
                        if mode == 'bag':
                            quantity = self.lab_check_quantity(
                                bag.product_id, available)
                        else:
                            quantity = self.lab_check_quantity(
                                bag.product_id, min(remaining, available))
                        if quantity <= 1e-9:
                            continue
                        soft_used[bag.id] = used + quantity
                        pick_lines.append((0, 0, {
                            'bag_id': bag.id,
                            'quantity': quantity,
                            'state': 'reserved',
                            'active_key': str(bag.id),
                        }))
                        remaining -= quantity
                    if remaining > 1e-9:
                        gap = dict(row)
                        gap['shortage_quantity'] = remaining
                        uncovered.append(gap)
                order = None
                if pick_lines:
                    expires = fields.Datetime.add(
                        fields.Datetime.now(), hours=PICK_TTL_HOURS)
                    order = self.env['lab.pick.order'].sudo().create({
                        'project_id': project.id,
                        'board_id': board.id if board else False,
                        'requester_id': self.env.uid,
                        'borrower_id': borrower.id,
                        'channel': params.get('channel') or 'web',
                        'state': 'reserved',
                        'request_key': request_key,
                        'source_ref': params.get('source_ref') or False,
                        'note': params.get('note') or False,
                        'expires_at': expires,
                        'line_ids': pick_lines,
                    })
                shortages = []
                if direction == 'whole' and uncovered:
                    groups = {}
                    for row in uncovered:
                        board_key = row['board'].id if row['board'] else 0
                        groups.setdefault((board_key, row['bom'].id), []).append(row)
                    digest = hashlib.sha1(request_key.encode('utf-8')).hexdigest()
                    for (board_key, bom_id), group in groups.items():
                        target_board = group[0]['board']
                        target_bom = group[0]['bom']
                        items = [{
                            'bom_line_id': item['bom_line'].id,
                            'item_key': item['bom_line'].item_key,
                            'catalog_code': item['bom_line'].catalog_code,
                            'product_template_id': (
                                item['template'].id if item['template'] else None),
                            'name': item['bom_line'].name,
                            'shortage_quantity': item['shortage_quantity'],
                        } for item in group]
                        req = self._lab_project_create_shortage_requisition(
                            project, target_board, target_bom, items,
                            'shortage:%s:%s' % (digest[:32], board_key))
                        if req:
                            shortages.append(req._lab_requisition_dict(
                                with_lines=True))
                data = {
                    'direction': direction,
                    'mode': mode,
                    'pick_order': order._lab_pick_dict(with_lines=True)
                    if order else None,
                    'uncovered': [{
                        'board_id': row['board'].id if row['board'] else None,
                        'board_name': row['board'].name if row['board'] else None,
                        'bom_id': row['bom'].id,
                        'bom_version': row['bom'].version,
                        'item_key': row['bom_line'].item_key,
                        'name': row['bom_line'].name,
                        'required_quantity': row['required_quantity'],
                        'issued_quantity': row['issued_quantity'],
                        'shortage_quantity': row['shortage_quantity'],
                    } for row in uncovered],
                    'shortage_requisitions': shortages,
                    'replayed': False,
                }
                self.lab_finish_request(log, data)
                return data
        except LabApiError as error:
            if log:
                self.lab_fail_request(log, error)
            raise
        except (LabConcurrencyRetry,) + PG_CONCURRENCY_ERRORS:
            raise
        except Exception as exc:  # noqa: BLE001
            wrapped = _internal_error('领取派单', exc)
            if log:
                self.lab_fail_request(log, wrapped)
            raise wrapped
