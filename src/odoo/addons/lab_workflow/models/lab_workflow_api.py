# -*- coding: utf-8 -*-
"""lab.workflow.common 的业务方法扩展：扫码解析、入库、领用、归还、历史、引导。"""

import logging
import time
import uuid

from odoo import _, api, fields, models

from ..tools import inventory_codec, p3_rules, v5_rules
from .lab_workflow_common import (
    CODE_INTERNAL, PG_CONCURRENCY_ERRORS, LabApiError, LabConcurrencyRetry,
    internal_only,
)

_logger = logging.getLogger(__name__)


class LabWorkflowApiPermission(models.AbstractModel):
    """公开服务方法的服务端权限校验（覆盖 mixin 的最低门槛）。"""

    _inherit = 'lab.workflow.common'

    @api.model
    def _lab_check_service_permission(self, method_name):
        super()._lab_check_service_permission(method_name)
        if self.env.su:
            # 超级用户/system：受控内部调用，跳过 lab 角色门槛
            return True
        operator = ('lab_workflow.group_lab_operator',
                    'lab_workflow.group_lab_manager')
        if method_name in ('lab_receipt', 'lab_issue', 'lab_return'):
            if not any(self.env.user.has_group(g) for g in operator):
                raise LabApiError.forbidden(
                    '当前账号没有库存作业权限（%s）' % method_name,
                    {'group': 'lab_workflow.group_lab_operator'})
        if method_name == 'lab_adopt_untracked_stock':
            if not self.env.user.has_group('lab_workflow.group_lab_manager'):
                raise LabApiError.forbidden(
                    '历史库存分袋适配只有库存管理员可以执行',
                    {'group': 'lab_workflow.group_lab_manager'})
        if method_name == 'lab_bag_void':
            if not self.env.user.has_group('lab_workflow.group_lab_manager'):
                raise LabApiError.forbidden(
                    '实物袋作废只有库存管理员可以执行',
                    {'group': 'lab_workflow.group_lab_manager'})
        return True


def _internal_error(action, exc):
    """内部异常：日志留详细堆栈，对外只给中文提示 + 关联编号。"""
    error_id = uuid.uuid4().hex[:12]
    _logger.exception('lab_workflow %s 失败 [error_id=%s]', action, error_id)
    return LabApiError(
        CODE_INTERNAL,
        '%s失败并已全部回滚。请把「错误编号 %s」提供给管理员，日志里有完整原因。'
        % (action, error_id),
        {'error_id': error_id})


class StockMoveLabOperation(models.Model):
    _inherit = 'stock.move'

    lab_operation_id = fields.Many2one(
        'lab.operation', string='实验室作业单', copy=False, index=True,
        ondelete='set null', check_company=True,
        help='由实验室库存作业创建的移动，便于按作业单追溯。')
    lab_bag_id = fields.Many2one(
        'lab.bag', string='实验室袋', copy=False, index=True, ondelete='set null')
    lab_note = fields.Char(string='实验室作业说明', copy=False)


class LabWorkflowApi(models.AbstractModel):
    _inherit = 'lab.workflow.common'

    # ==================================================================
    # V5 统一能力计算（只读）
    # ==================================================================
    @api.model
    def _lab_has_operator_role(self):
        if self.env.su:
            return True
        return (self.env.user.has_group('lab_workflow.group_lab_operator')
                or self.env.user.has_group('lab_workflow.group_lab_manager'))

    @api.model
    def _lab_is_lab_manager(self):
        return bool(self.env.su
                    or self.env.user.has_group('lab_workflow.group_lab_manager'))

    @api.model
    def _lab_can_issue_for_others_v5(self):
        return bool(self._lab_has_operator_role()
                    and self.lab_can_issue_for_others())

    @api.model
    def _lab_v5_page_limit(self, value, default, maximum, field):
        if value in (None, '', False):
            return int(default)
        if isinstance(value, bool):
            raise LabApiError.validation(
                '%s 必须是 1..%s 的整数' % (field, maximum),
                {field: 'not_a_number'})
        try:
            number = int(str(value).strip())
        except (TypeError, ValueError):
            raise LabApiError.validation(
                '%s 必须是 1..%s 的整数' % (field, maximum),
                {field: 'not_a_number'})
        if number < 1 or number > maximum:
            raise LabApiError.validation(
                '%s 必须在 1..%s 之间' % (field, maximum),
                {field: 'too_large' if number > maximum else 'too_small'})
        return number

    @api.model
    def _lab_v5_cursor(self, value, field='cursor'):
        if value in (None, '', False):
            return None
        try:
            return p3_rules.parse_cursor(value)
        except p3_rules.RuleError as error:
            raise LabApiError.validation(error.message, {field: error.reason})

    @api.model
    def _lab_resolve_outstanding(self, bag_ids, limit, cursor_id=None):
        """当前账号可见的未归还领用（精确按袋 + 公司 + 权限过滤）。"""
        bag_ids = sorted({int(bid) for bid in (bag_ids or []) if bid})
        base_limit = int(limit or v5_rules.RESOLVE_ISSUES_DEFAULT_LIMIT)
        empty = {
            'items': [],
            'total': 0,
            'has_more': False,
            'next_cursor': None,
            'limit': base_limit,
            'projects': [],
            'projects_has_more': False,
        }
        if not bag_ids:
            return empty
        company = self.env.company
        base_domain = [
            ('company_id', '=', company.id),
            ('bag_id', 'in', bag_ids),
            ('outstanding_quantity', '>', 0),
        ]
        if not self._lab_can_issue_for_others_v5():
            base_domain.append(('borrower_id', '=', self.env.uid))
        IssueLine = self.env['lab.issue.line'].sudo()
        total = IssueLine.search_count(base_domain)
        domain = list(base_domain)
        if cursor_id is not None:
            domain.append(('id', '<', int(cursor_id)))
        rows = IssueLine.search(domain, limit=base_limit + 1, order='id desc')
        has_more = len(rows) > base_limit
        page = rows[:base_limit]
        items = []
        for line in page:
            item = line._lab_issue_line_dict()
            line_bag = line.bag_id.with_context(active_test=False)
            item['item_name'] = line_bag.product_tmpl_id.name or ''
            item['project_id'] = line.project_id.id or None
            item['board_id'] = line.board_id.id or None
            items.append(item)

        project_rows = IssueLine.search_read(
            base_domain + [('project_id', '!=', False)],
            ['project_id'], order='id desc', limit=200)
        seen = []
        seen_set = set()
        projects_has_more = False
        for row in project_rows:
            pid = row.get('project_id')
            pid = pid[0] if isinstance(pid, (list, tuple)) and pid else (
                int(pid) if isinstance(pid, int) else None)
            if not pid or pid in seen_set:
                continue
            if len(seen) >= 20:
                projects_has_more = True
                break
            seen_set.add(pid)
            seen.append(pid)
        project_names = {}
        if seen:
            for row in self.env['lab.project'].sudo().browse(seen).read(['id', 'name']):
                project_names[row['id']] = row.get('name') or ''
        projects = [{'project_id': pid, 'name': project_names.get(pid, '')}
                    for pid in seen]
        return {
            'items': items,
            'total': total,
            'has_more': has_more,
            'next_cursor': str(page[-1].id) if has_more and page else None,
            'limit': base_limit,
            'projects': projects,
            'projects_has_more': projects_has_more,
        }

    @api.model
    def _lab_resolve_bag_capabilities(self, bag, live=None, outstanding=None):
        live = live or self.lab_live_bag_quantity(bag)
        outstanding = outstanding or {'total': 0}
        operator = self._lab_has_operator_role()
        manager = self._lab_is_lab_manager()
        others = self._lab_can_issue_for_others_v5()
        voided = bool(bag.voided_at or not bag.active)

        issue_reason = None
        if not operator:
            issue_reason = v5_rules.capability_reason(
                'FORBIDDEN', '当前账号没有领料权限，请联系库存管理员开通')
        elif voided:
            issue_reason = v5_rules.capability_reason(
                'BAG_VOIDED', '实物袋已作废，不能领用')
        elif live.get('available_quantity', 0.0) <= 1e-9:
            issue_reason = v5_rules.capability_reason(
                'NO_STOCK', '袋内没有可用库存')
        else:
            blocked = self.env['lab.pick.line'].sudo().search(
                self._lab_pick_active_domain([bag.id]), limit=1)
            if blocked:
                issue_reason = v5_rules.capability_reason(
                    'SOFT_RESERVED',
                    '袋已被拣货单 %s 锁定，请走货架扫码确认或等待过期'
                    % blocked[0].order_id.name)

        return_reason = None
        if not operator:
            return_reason = v5_rules.capability_reason(
                'FORBIDDEN', '当前账号没有归还权限，请联系库存管理员开通')
        elif voided:
            return_reason = v5_rules.capability_reason(
                'BAG_VOIDED', '实物袋已作废，不能归还')
        elif int(outstanding.get('total') or 0) <= 0:
            return_reason = v5_rules.capability_reason(
                'NO_OUTSTANDING_ISSUE', '没有可归还的未归还领用记录')

        capabilities = v5_rules.build_capabilities(
            can_view=True,
            can_issue=issue_reason is None,
            can_return=return_reason is None,
            can_issue_for_others=others,
            can_manage_bag=manager,
        )
        reasons = v5_rules.build_capability_reasons(issue_reason, return_reason)
        return live, capabilities, reasons

    @api.model
    def _lab_resolve_bag_detail(self, bag, issues_limit=None, issues_cursor_id=None):
        template = bag.product_tmpl_id
        location = bag.location_id
        outstanding = self._lab_resolve_outstanding(
            [bag.id], issues_limit, issues_cursor_id)
        live, capabilities, reasons = self._lab_resolve_bag_capabilities(
            bag, outstanding=outstanding)
        detail = {
            'entity_type': 'bag',
            'bag_id': bag.id,
            'trace_code': bag.trace_code,
            'product_template_id': template.id,
            'product_id': bag.product_id.id,
            'item_key': self.lab_item_key_for_template(template),
            'sn': template.lab_sn or None,
            'name': template.name,
            'catalog_code': template.lab_lcsc_code or None,
            'mpn': template.lab_mpn or None,
            'package': template.lab_package or None,
            'on_hand_quantity': live['quantity'],
            'available_quantity': live['available_quantity'],
            'reserved_quantity': live['reserved_quantity'],
            'location': {
                'id': location.id,
                'code': location.lab_code or None,
                'path': location.complete_name or location.display_name,
            },
            'projects': outstanding['projects'],
            'projects_has_more': outstanding['projects_has_more'],
            'outstanding_issues': outstanding['items'],
            'outstanding_total': outstanding['total'],
            'outstanding_issues_has_more': outstanding['has_more'],
            'outstanding_issues_next_cursor': outstanding['next_cursor'],
            'outstanding_issues_limit': outstanding['limit'],
        }
        return detail, capabilities, reasons

    # ==================================================================
    # 扫码解析
    # ==================================================================
    @api.model
    def lab_resolve_code(self, raw, issues_limit=None, issues_cursor=None,
                         bags_limit=None, bags_cursor=None):
        """``/lab/api/inventory/resolve_code``：把任意扫码文本变成业务对象。

        支持：本系统袋追溯码、库位库码、物料 SN、立创 C 码、立创原厂袋二维码。
        V5 在保留旧顶层字段的同时追加规范 ``detail``、``capabilities`` 与
        ``capability_reasons``；所有对象动作都由服务端按当前账号与状态计算。
        """
        parsed = inventory_codec.classify_scan(raw)
        kind = parsed['kind']
        if kind == inventory_codec.KIND_UNKNOWN:
            raise LabApiError.validation(
                '无法识别扫码内容：%r。请扫描本系统的袋标签（LABB:）、库位标签（LABL:）、'
                '物料 SN、立创 C 编号，或立创原厂物料袋二维码。' % (raw,),
                {'raw': 'unknown'})

        data = {
            'kind': kind,
            'raw': raw,
            'normalized': parsed['normalized'],
            'item_key': None,
            'bag': None,
            'location': None,
            'material': None,
            'supplier_metadata': {},
            'detail': None,
            'capabilities': v5_rules.build_capabilities(
                can_view=True, can_issue=False, can_return=False,
                can_issue_for_others=self._lab_can_issue_for_others_v5(),
                can_manage_bag=self._lab_is_lab_manager()),
            'capability_reasons': v5_rules.build_capability_reasons(),
        }
        issue_limit_value = self._lab_v5_page_limit(
            issues_limit, v5_rules.RESOLVE_ISSUES_DEFAULT_LIMIT,
            v5_rules.RESOLVE_ISSUES_MAX_LIMIT, 'issues_limit')
        issues_cursor_id = self._lab_v5_cursor(issues_cursor, 'issues_cursor')
        bags_limit_value = self._lab_v5_page_limit(
            bags_limit, v5_rules.RESOLVE_BAGS_DEFAULT_LIMIT,
            v5_rules.RESOLVE_BAGS_MAX_LIMIT, 'bags_limit')
        bags_cursor_id = self._lab_v5_cursor(bags_cursor, 'bags_cursor')

        if parsed.get('jlc'):
            jlc = parsed['jlc']
            data['supplier_metadata'] = {
                'source': jlc.get('source'),
                'order_no': jlc.get('on'),
                'catalog_code': jlc.get('lcsc_code'),
                'mpn': jlc.get('pm'),
                'quantity': jlc.get('qty'),
                'pdi': jlc.get('pdi'),
                'is_valid': jlc.get('is_valid'),
                'raw': raw,
            }

        if kind == inventory_codec.KIND_BAG:
            pending = self.env['lab.pending.receipt'].sudo().search([
                ('trace_code', '=', parsed['normalized']), ('owner_id', '=', self.env.uid),
                ('company_id', '=', self.env.company.id)], limit=1)
            if pending and pending.state != 'done':
                raise LabApiError.precondition('该袋尚未入库或已取消，请进入“扫码上架”处理。')
            bag = self.lab_bag_by_trace_code(parsed['normalized'], include_voided=True)
            if bag.company_id != self.env.company:
                raise LabApiError.not_found(
                    '没有找到追溯码 %s 对应的袋，可能尚未入库'
                    % inventory_codec.build_bag_payload(parsed['normalized']),
                    {'raw': 'unknown_trace_code'})
            if bag.voided_at or not bag.active:
                raise LabApiError.precondition(
                    '该实物袋已作废，不能领用或归还。',
                    {'trace_code': 'voided', 'bag_id': bag.id})
            data['bag'] = bag._lab_bag_dict()
            data['item_key'] = data['bag']['item_key']
            data['product_template_id'] = bag.product_tmpl_id.id
            data['location'] = bag.location_id._lab_location_dict()
            detail, capabilities, reasons = self._lab_resolve_bag_detail(
                bag, issue_limit_value, issues_cursor_id)
            data['detail'] = detail
            data['capabilities'] = capabilities
            data['capability_reasons'] = reasons
            return data

        if kind == inventory_codec.KIND_LOCATION:
            location = self.lab_location_by_code(parsed['normalized'])
            if location.company_id and location.company_id != self.env.company:
                raise LabApiError.not_found(
                    '没有找到库码 %s 的库位' % parsed['normalized'],
                    {'raw': 'unknown_location_code'})
            data['location'] = location._lab_location_dict()
            data['item_key'] = None
            company = self.env.company
            on_hand = reserved = 0.0
            bag_count = 0
            bag_quantity = 0.0
            if location.usage == 'internal':
                quants = self.env['stock.quant'].sudo().search_read([
                    ('location_id', 'child_of', location.id),
                    ('location_id.usage', '=', 'internal'),
                    ('location_id.active', '=', True),
                    '|', ('company_id', '=', False), ('company_id', '=', company.id),
                ], ['quantity', 'reserved_quantity'])
                on_hand = sum(float(q.get('quantity') or 0.0) for q in quants)
                reserved = sum(float(q.get('reserved_quantity') or 0.0) for q in quants)
                bags = self.env['lab.bag'].sudo().search([
                    ('location_id', 'child_of', location.id),
                    ('company_id', '=', company.id),
                ])
                bag_count = len(bags)
                bag_quantity = sum(float(bag.quantity or 0.0) for bag in bags)
            data['detail'] = {
                'entity_type': 'location',
                'location_id': location.id,
                'id': location.id,
                'code': location.lab_code or None,
                'path': location.complete_name or location.display_name,
                'on_hand_quantity': on_hand,
                'reserved_quantity': reserved,
                'available_quantity': max(0.0, on_hand - reserved),
                'bag_count': bag_count,
                'bag_quantity': bag_quantity,
            }
            data['capabilities'] = v5_rules.build_capabilities(
                can_view=True, can_issue=False, can_return=False,
                can_issue_for_others=self._lab_can_issue_for_others_v5(),
                can_manage_bag=self._lab_is_lab_manager())
            data['capability_reasons'] = v5_rules.build_capability_reasons(
                v5_rules.capability_reason(
                    'LOCATION_NOT_ISSUABLE',
                    '库位码不直接领用，请扫描具体实物袋'),
                v5_rules.capability_reason(
                    'LOCATION_NOT_RETURNABLE',
                    '库位码不直接归还，请扫描具体实物袋或原领用记录'),
            )
            return data

        template = None
        if kind in (inventory_codec.KIND_SN,):
            # 扫到某个 SN：**必须**绑定该 SN 自己的档案（同 C 多档案也不会错绑）
            template = self.lab_template_by_sn(parsed['normalized'])
        elif kind in (inventory_codec.KIND_LCSC, inventory_codec.KIND_JLC):
            code = parsed['normalized']
            candidates = self.lab_candidate_templates(code)
            data['candidates'] = [{
                'product_template_id': candidate.id,
                'product_id': candidate.product_variant_id.id or None,
                'sn': candidate.lab_sn or None,
                'name': candidate.name,
                'mpn': candidate.lab_mpn or None,
                'package': candidate.lab_package or None,
            } for candidate in candidates]
            data['ambiguous_material'] = len(candidates) > 1
            if len(candidates) == 1:
                template = candidates
            elif len(candidates) > 1:
                # 不随机取 first：让界面选择 SN/档案
                data['item_key'] = 'lcsc:%s' % code
                if parsed.get('jlc') and not parsed['jlc'].get('lcsc_code'):
                    data['supplier_metadata']['is_valid'] = False
                reason = v5_rules.capability_reason(
                    'AMBIGUOUS_MATERIAL',
                    'C 编号 %s 命中多个本地档案，请先明确选择档案' % code)
                data['detail'] = {
                    'entity_type': 'material_candidates',
                    'product_template_id': None,
                    'product_id': None,
                    'item_key': data['item_key'],
                    'sn': None,
                    'catalog_code': code,
                    'mpn': None,
                    'package': None,
                    'name': None,
                    'on_hand_quantity': 0.0,
                    'available_quantity': 0.0,
                    'reserved_quantity': 0.0,
                    'bag_count': 0,
                    'unique_bag': None,
                    'location': None,
                    'trace_code': None,
                    'bags': [],
                    'locations': [],
                    'candidates': data['candidates'],
                    'bags_total': 0,
                    'bags_has_more': False,
                    'bags_next_cursor': None,
                    'bags_limit': bags_limit_value,
                    'projects': [],
                    'projects_has_more': False,
                    'outstanding_issues': [],
                    'outstanding_total': 0,
                    'outstanding_issues_has_more': False,
                    'outstanding_issues_next_cursor': None,
                    'outstanding_issues_limit': issue_limit_value,
                }
                data['capabilities'] = v5_rules.build_capabilities(
                    can_view=True, can_issue=False, can_return=False,
                    can_issue_for_others=self._lab_can_issue_for_others_v5(),
                    can_manage_bag=self._lab_is_lab_manager())
                data['capability_reasons'] = v5_rules.build_capability_reasons(
                    reason, reason)
                return data

        if template:
            common = self.env['lab.workflow.common']
            item = template._lab_item_dict()
            item['has_stock'] = template._lab_quantity() > 0
            data['item_key'] = item['item_key']
            data['product_template_id'] = template.id
            data['material'] = item
            company = self.env.company
            template_bags = self.env['lab.bag'].sudo().search([
                ('company_id', '=', company.id),
                ('product_tmpl_id', '=', template.id),
                ('active', '=', True),
            ])
            positive_bags = template_bags.filtered(
                lambda bag: not bag.voided_at
                and common.lab_live_bag_quantity(bag)['quantity'] > 0)
            positive_bags = positive_bags.sorted(lambda bag: bag.id, reverse=True)
            positive_total = len(positive_bags)
            page_candidates = positive_bags
            if bags_cursor_id is not None:
                page_candidates = page_candidates.filtered(
                    lambda bag: bag.id < int(bags_cursor_id))
            page_bags = page_candidates[:bags_limit_value]
            bags_has_more = len(page_candidates) > bags_limit_value
            bags_data = [bag._lab_bag_dict() for bag in page_bags]
            locations_data = [
                location._lab_location_dict()
                for location in page_bags.mapped('location_id')]
            data['bags'] = bags_data
            data['locations'] = locations_data
            data['bags_total'] = positive_total
            data['bags_has_more'] = bags_has_more
            data['bags_next_cursor'] = (
                str(page_bags[-1].id) if bags_has_more and page_bags else None)
            data['bags_limit'] = bags_limit_value
            if parsed.get('jlc') and not parsed['jlc'].get('lcsc_code'):
                data['supplier_metadata']['is_valid'] = False

            variant = template.product_variant_id
            quant_rows = self.env['stock.quant'].sudo().search_read([
                ('product_id', '=', variant.id),
                ('location_id.usage', '=', 'internal'),
                ('location_id.active', '=', True),
                '|', ('company_id', '=', False), ('company_id', '=', company.id),
            ], ['quantity', 'reserved_quantity'])
            on_hand = sum(float(row.get('quantity') or 0.0) for row in quant_rows)
            reserved = sum(float(row.get('reserved_quantity') or 0.0)
                           for row in quant_rows)
            available = max(0.0, on_hand - reserved)
            outstanding = self._lab_resolve_outstanding(
                template_bags.ids, issue_limit_value, issues_cursor_id)
            unique_bag = positive_bags[0] if positive_total == 1 else None
            unique_payload = None
            unique_location = None
            unique_trace_code = None
            issue_reason = None
            if not self._lab_has_operator_role():
                issue_reason = v5_rules.capability_reason(
                    'FORBIDDEN', '当前账号没有领料权限，请联系库存管理员开通')
            elif positive_total <= 0:
                issue_reason = v5_rules.capability_reason(
                    'NO_STOCK', '该物料暂无在库可用实物袋')
            elif positive_total > 1:
                issue_reason = v5_rules.capability_reason(
                    'MULTIPLE_BAGS', '该物料有多个在库实物袋，请选择具体袋后再领用')
            else:
                bag_live, _bag_caps, bag_reasons = self._lab_resolve_bag_capabilities(
                    unique_bag, outstanding=outstanding)
                issue_reason = bag_reasons.get('issue')
                loc = unique_bag.location_id
                unique_payload = unique_bag._lab_bag_dict()
                unique_location = {
                    'id': loc.id,
                    'code': loc.lab_code or None,
                    'path': loc.complete_name or loc.display_name,
                }
                unique_trace_code = unique_bag.trace_code
            return_reason = None
            if not self._lab_has_operator_role():
                return_reason = v5_rules.capability_reason(
                    'FORBIDDEN', '当前账号没有归还权限，请联系库存管理员开通')
            elif int(outstanding.get('total') or 0) <= 0:
                return_reason = v5_rules.capability_reason(
                    'NO_OUTSTANDING_ISSUE', '该物料没有可归还的未归还领用记录')
            detail = {
                'entity_type': 'material',
                'product_template_id': template.id,
                'product_id': variant.id,
                'item_key': item['item_key'],
                'sn': template.lab_sn or None,
                'catalog_code': template.lab_lcsc_code or None,
                'mpn': template.lab_mpn or None,
                'package': template.lab_package or None,
                'name': template.name,
                'on_hand_quantity': on_hand,
                'available_quantity': available,
                'reserved_quantity': reserved,
                'bag_count': positive_total,
                'unique_bag': unique_payload,
                'location': unique_location,
                'trace_code': unique_trace_code,
                'bags': bags_data,
                'locations': locations_data,
                'bags_total': positive_total,
                'bags_has_more': bags_has_more,
                'bags_next_cursor': data['bags_next_cursor'],
                'bags_limit': bags_limit_value,
                'projects': outstanding['projects'],
                'projects_has_more': outstanding['projects_has_more'],
                'outstanding_issues': outstanding['items'],
                'outstanding_total': outstanding['total'],
                'outstanding_issues_has_more': outstanding['has_more'],
                'outstanding_issues_next_cursor': outstanding['next_cursor'],
                'outstanding_issues_limit': outstanding['limit'],
            }
            data['detail'] = detail
            data['capabilities'] = v5_rules.build_capabilities(
                can_view=True,
                can_issue=issue_reason is None,
                can_return=return_reason is None,
                can_issue_for_others=self._lab_can_issue_for_others_v5(),
                can_manage_bag=self._lab_is_lab_manager(),
            )
            data['capability_reasons'] = v5_rules.build_capability_reasons(
                issue_reason, return_reason)
        else:
            # 立创 C 码/原厂袋码尚无本地档案：保留旧元数据，不给快捷写能力。
            code = parsed.get('normalized') or ''
            item_key = 'lcsc:%s' % code if code else None
            reason = v5_rules.capability_reason(
                'MATERIAL_NOT_FOUND', '器件库中没有该物料的本地档案')
            data['detail'] = {
                'entity_type': 'material',
                'product_template_id': None,
                'product_id': None,
                'item_key': item_key,
                'sn': None,
                'catalog_code': code or None,
                'mpn': (data.get('supplier_metadata') or {}).get('mpn') or None,
                'package': None,
                'name': None,
                'on_hand_quantity': 0.0,
                'available_quantity': 0.0,
                'reserved_quantity': 0.0,
                'bag_count': 0,
                'unique_bag': None,
                'location': None,
                'trace_code': None,
                'bags': [],
                'locations': [],
                'bags_total': 0,
                'bags_has_more': False,
                'bags_next_cursor': None,
                'bags_limit': bags_limit_value,
                'projects': [],
                'projects_has_more': False,
                'outstanding_issues': [],
                'outstanding_total': 0,
                'outstanding_issues_has_more': False,
                'outstanding_issues_next_cursor': None,
                'outstanding_issues_limit': issue_limit_value,
            }
            data['capabilities'] = v5_rules.build_capabilities(
                can_view=True, can_issue=False, can_return=False,
                can_issue_for_others=self._lab_can_issue_for_others_v5(),
                can_manage_bag=self._lab_is_lab_manager())
            data['capability_reasons'] = v5_rules.build_capability_reasons(
                reason, reason)
        return data

    # ==================================================================
    # 引导数据
    # ==================================================================
    @api.model
    def lab_bootstrap(self):
        """``/lab/api/inventory/bootstrap``。"""
        common = self.env['lab.workflow.common']
        locations = self.env['stock.location'].search([
            ('usage', '=', 'internal'),
            '|', ('company_id', '=', False), ('company_id', '=', self.env.company.id),
        ]).sorted(lambda loc: loc.complete_name or '')
        borrowers = common.lab_authorized_borrowers()
        permissions = {
            'can_receipt': self.env.user.has_group('lab_workflow.group_lab_operator'),
            'can_issue': self.env.user.has_group('lab_workflow.group_lab_operator'),
            'can_return': self.env.user.has_group('lab_workflow.group_lab_operator'),
            'can_issue_for_others': common.lab_can_issue_for_others(),
            'can_manage_locations': self.env.user.has_group('lab_workflow.group_lab_manager'),
            'can_manage_labels': self.env.user.has_group('lab_workflow.group_lab_operator'),
            'is_manager': self.env.user.has_group('lab_workflow.group_lab_manager'),
            'uid': self.env.uid,
            'user_name': self.env.user.name,
            'company_id': self.env.company.id,
        }
        return {
            'locations': [location._lab_location_dict() for location in locations],
            'borrowers': [{
                'id': user.id,
                'name': user.name,
                'login': user.login,
                'is_self': user.id == self.env.uid,
            } for user in borrowers],
            'permissions': permissions,
            'inventory_revision': self.lab_inventory_revision(),
            'server_time': fields.Datetime.to_string(fields.Datetime.now()),
        }

    @api.model
    def lab_locations(self, with_stats=False, with_tree=False):
        """List internal locations and optionally their view ancestors."""
        location_model = self.env['stock.location']
        company_domain = ['|', ('company_id', '=', False), ('company_id', '=', self.env.company.id)]
        locations = location_model.search([
            ('usage', '=', 'internal'), *company_domain,
        ]).sorted(lambda loc: loc.complete_name or '')
        rows = [location._lab_location_dict() for location in locations]
        if p3_rules.parse_bool(with_stats, False):
            stats = self._lab_location_stats_map(locations)
            for row in rows:
                row.update(stats.get(row['id'], {'bag_count': 0, 'bag_quantity': 0.0,
                                                 'quantity': 0.0}))
        result = {'locations': rows}
        if p3_rules.parse_bool(with_tree, False):
            ancestor_ids = {
                int(part) for path in locations.mapped('parent_path') if path
                for part in path.split('/') if part
            }
            views = location_model.search([
                ('id', 'in', list(ancestor_ids)), ('usage', '=', 'view'), *company_domain,
            ])
            result['ancestors'] = [location._lab_location_dict() for location in views]
        return result

    @api.model
    def lab_location_create(self, name, parent_id=None):
        if not (name or '').strip():
            raise LabApiError.validation('库位名称不能为空', {'name': 'required'})
        parent = False
        if parent_id:
            parent = self.env['stock.location'].browse(
                self.lab_int(parent_id, 'parent_id', minimum=1)).exists()
            if not parent:
                raise LabApiError.not_found('父库位不存在：%s' % parent_id,
                                            {'parent_id': 'not_found'})
            if parent.company_id and parent.company_id != self.env.company:
                raise LabApiError.forbidden('上级库位属于其他公司。', {'parent_id': 'wrong_company'})
            if not parent.active:
                raise LabApiError.precondition('上级库位已停用，请刷新后重新选择。',
                                               {'parent_id': 'inactive'})
            if parent.usage not in ('view', 'internal'):
                raise LabApiError.validation(
                    '父库位「%s」类型是 %s，不能作为内部库位的父级'
                    % (parent.display_name, parent.usage), {'parent_id': 'invalid_usage'})
        location = self.env['stock.location'].create({
            'name': name.strip(),
            'usage': 'internal',
            'location_id': parent.id if parent else False,
            'company_id': self.env.company.id,
        })
        return {'location': location._lab_location_dict()}

    # ==================================================================
    # 入库
    # ==================================================================
    @api.model
    @internal_only
    def lab_receipt(self, params):
        """``/lab/api/inventory/receipt``：登记一个新袋（真实入库移动）。

        REPEATABLE READ 下的并发冲突（SerializationFailure / 唯一约束）
        由 :meth:`lab_run_with_concurrency_retry` 整事务回滚后重试；
        业务错误（LabApiError）不重试，直接抛给客户端。
        """
        return self.lab_run_with_concurrency_retry(
            lambda: self._lab_receipt_once(params))

    def _lab_receipt_once(self, params, prepared=None):
        """入库的一次尝试（被 lab_receipt 的并发重试包裹）。"""
        request_key = self.lab_request_key(params)
        log, replay = self.lab_begin_request(request_key, 'inventory.receipt', params)
        if replay:
            return replay, True

        try:
            with self.lab_savepoint():
                # 物料归属：优先用客户端从扫码/选择结果带回来的确切档案；
                # 只有在该 C 编号下唯一（或首次 on-demand 建档）时才自动选择，
                # 多个档案且未指定 => AMBIGUOUS_MATERIAL + 候选列表，绝不取 first。
                template = None
                scanned_sn = params.get('sn')
                if scanned_sn:
                    # 扫某个 SN 入库：必须绑定该 SN 自己的档案
                    sn_template = self.lab_template_by_sn(scanned_sn)
                    requested_template_id = params.get('product_template_id')
                    if requested_template_id and int(requested_template_id) != sn_template.id:
                        raise LabApiError.validation(
                            '扫描的 SN %s 属于物料档案 #%s，与传入的 '
                            'product_template_id=%s 不一致，已拒绝以免错绑。'
                            % (scanned_sn, sn_template.id, requested_template_id),
                            {'sn': 'template_mismatch',
                             'product_template_id': 'template_mismatch'})
                    # SN 所属档案的 canonical 必须与请求的 item_key 一致，
                    # 否则会出现「请求 A 器件、实际入了 B 器件库存」。
                    item_key = params.get('item_key')
                    if item_key:
                        requested_key = self.lab_normalize_item_key(item_key)
                        sn_key = self.lab_item_key_for_template(sn_template)
                        if requested_key and requested_key != sn_key:
                            raise LabApiError.precondition(
                                '请求的 item_key=%s 与扫描 SN %s 所属档案的物料（%s）不一致，'
                                '已拒绝。请对同一个物料扫码，或改用该 SN 对应的 item_key。'
                                % (item_key, scanned_sn, sn_key),
                                {'sn': 'item_key_mismatch', 'item_key': 'mismatch',
                                 'expected': sn_key})
                    template = sn_template
                if template is None:
                    template = self.lab_search_template(
                        params.get('item_key'),
                        create_if_missing=True,
                        origin='入库',
                        product_template_id=params.get('product_template_id'))
                location = self.lab_location_by_id(params.get('location_id'))
                product = template.product_variant_id
                if not product:
                    raise LabApiError.precondition(
                        '物料「%s」没有可用的物料变体，无法入库' % template.display_name)
                quantity = self.lab_check_quantity(product, params.get('quantity'))
                self.lab_ensure_storable_tracking(template)

                supplier_meta = {}
                supplier_qr = (params.get('supplier_qr') or '').strip()
                if supplier_qr:
                    parsed = inventory_codec.classify_scan(supplier_qr)
                    if parsed.get('kind') == inventory_codec.KIND_BAG:
                        raise LabApiError.precondition(
                            '扫描到的是本系统已有实物袋（%s），不能把它作为新袋再次入库；'
                            '归还请使用「归还」，待入库袋请使用「扫码上架」。'
                            % parsed.get('normalized', supplier_qr),
                            {'supplier_qr': 'existing_bag'})
                    if parsed.get('jlc'):
                        jlc = parsed['jlc']
                        supplier_meta = {
                            'supplier_order': jlc.get('on'),
                            'supplier_mpn': jlc.get('pm'),
                            'supplier_payload': supplier_qr,
                        }
                        if jlc.get('lcsc_code') and jlc['lcsc_code'] != inventory_codec.normalize_lcsc_code(template.lab_lcsc_code):
                            raise LabApiError.validation(
                                '扫描的立创袋是 %s，与目标物料（%s）不一致，入库已拒绝，'
                                '请确认物料或重新扫码'
                                % (jlc['lcsc_code'], template.lab_lcsc_code or template.display_name),
                                {'supplier_qr': 'material_mismatch'})
                    else:
                        supplier_meta = {'supplier_payload': supplier_qr}

                # 追溯码：允许客户端自带（补打历史标签），否则服务端生成
                requested_trace = inventory_codec.normalize_trace_code(params.get('trace_code'))
                bag_model = self.env['lab.bag']
                if requested_trace and bag_model.sudo().search_count(
                        [('trace_code', '=', requested_trace)]):
                    raise LabApiError.precondition(
                        '追溯码「%s」已存在，不能重复建袋；如需补打标签请使用标签打印，'
                        '已有袋请使用归还或扫码上架。' % requested_trace,
                        {'trace_code': 'duplicate'})
                # 内部受控写入：外部调用已经在 @internal_only + 角色校验里把关，
                # 这里用 sudo 完成建档/批次/quant，避免普通操作员被迫拥有
                # lab.bag / stock.lot 的直接 create 权限（外部 dataset 仍不能建）。
                bag = bag_model.sudo().create({
                    'trace_code': requested_trace or False,
                    'pending_receipt_id': prepared.id if prepared else False,
                    'company_id': self.env.company.id,
                    'product_tmpl_id': template.id,
                    'product_id': product.id,
                    'location_id': location.id,
                    'initial_quantity': quantity,
                    'quantity': 0.0,
                    'receipt_date': fields.Datetime.now(),
                    'receipt_operation_id': False,
                    'note': params.get('note') or '',
                    **supplier_meta,
                })

                lot = self.env['stock.lot'].create({
                    'name': bag.trace_code,
                    'product_id': product.id,
                    'company_id': self.env.company.id,
                    'ref': template.lab_lcsc_code or template.lab_sn or '',
                    'lab_bag_id': bag.id,
                })
                bag.lot_id = lot

                # 行锁：同一物料+批次的 quant
                self.lab_quant_lock_domain(product, lot, [location])

                operation = self.env['lab.operation'].create({
                    'operation_type': 'receipt',
                    'actor_id': self.env.uid,
                    'company_id': self.env.company.id,
                    'request_key': request_key,
                    'note': params.get('note') or '',
                })
                bag.receipt_operation_id = operation

                move = self.lab_move_stock(
                    product=product,
                    quantity=quantity,
                    src_location=self.lab_supplier_location(),
                    dest_location=location,
                    lot=lot,
                    reference=operation.name,
                    origin=operation.name,
                    note=_('入库 %s 到 %s（袋 %s）') % (template.display_name,
                                                      location.display_name, bag.trace_code),
                )
                move.write({'lab_operation_id': operation.id, 'lab_bag_id': bag.id})
                self.env['lab.operation.line'].create({
                    'operation_id': operation.id,
                    'product_tmpl_id': template.id,
                    'product_id': product.id,
                    'bag_id': bag.id,
                    'lot_id': lot.id,
                    'quantity': quantity,
                    'src_location_id': move.location_id.id,
                    'dest_location_id': move.location_dest_id.id,
                    'move_id': move.id,
                })

                bag._lab_sync_quantity()
                if abs(bag.quantity - quantity) > 1e-6:
                    raise LabApiError.precondition(
                        '入库后袋内数量 %s 与预期 %s 不一致，已回滚'
                        % (bag.quantity, quantity))
                self.lab_assert_not_negative(product, [location], [lot])

                data = {
                    'operation': operation._lab_operation_dict(),
                    'bag': bag._lab_bag_dict(),
                    'item_key': self.lab_item_key_for_template(template),
                    'product_template_id': template.id,
                    'product_id': product.id,
                    'sn': template.lab_sn or None,
                    'material': {
                        'product_template_id': template.id,
                        'product_id': product.id,
                        'sn': template.lab_sn or None,
                        'name': template.name,
                        'catalog_code': template.lab_lcsc_code or None,
                        'mpn': template.lab_mpn or None,
                    },
                    'lab_quantity': template._lab_quantity(),
                    'inventory_revision': self.lab_inventory_revision(),
                    'replayed': False,
                }
                self.lab_finish_request(log, data)
                return data, False
        except LabApiError as error:
            self.lab_fail_request(log, error)
            raise
        except (LabConcurrencyRetry, ) + PG_CONCURRENCY_ERRORS:
            # 并发冲突：交给 lab_run_with_concurrency_retry 整事务回滚重试
            raise
        except Exception as exc:  # noqa: BLE001 - 统一转成信封错误
            wrapped = _internal_error('入库', exc)
            self.lab_fail_request(log, wrapped)
            raise wrapped

    # ==================================================================
    # 领用
    # ==================================================================
    @api.model
    @internal_only
    def lab_issue(self, params):
        """``/lab/api/inventory/issue``：按袋领用，记领用人与项目。

        REPEATABLE READ 下的并发冲突（行锁等待后 40001 等）由
        :meth:`lab_run_with_concurrency_retry` 整事务回滚后重试，
        重试时用新快照重新校验库存，超领仍然被业务拒绝。
        """
        return self.lab_run_with_concurrency_retry(
            lambda: self._lab_issue_once(params))

    def _lab_issue_once(self, params):
        """领用的一次尝试（被 lab_issue 的并发重试包裹）。"""
        # 并发排查用：分段耗时（只在 debug 级别输出，不影响正常日志）
        _t0 = time.time()

        def _mark(step):
            _logger.info('lab_issue 分段[uid=%s] %s：%.2fs', self.env.uid, step,
                         time.time() - _t0)

        request_key = self.lab_request_key(params)
        _mark('request_key')
        log, replay = self.lab_begin_request(request_key, 'inventory.issue', params)
        _mark('begin_request')
        if replay:
            return replay, True

        try:
            with self.lab_savepoint():
                try:
                    borrower_id = v5_rules.resolve_issue_borrower(
                        params, self.env.uid)
                    project_id, project_text = v5_rules.resolve_issue_project(
                        params)
                except v5_rules.V5RuleError as error:
                    raise LabApiError.validation(error.message, error.fields())
                borrower = self.lab_check_borrower(borrower_id)
                _mark('check_borrower')
                project_rec = False
                if project_id not in (None, False, 0, ''):
                    project_rec = self._lab_project_get(project_id)
                    project = project_rec.name
                else:
                    project = project_text
                board_rec = False
                if params.get('board_id'):
                    if not project_rec:
                        raise LabApiError.validation(
                            '指定 board_id 时必须同时传 project_id',
                            {'board_id': 'project_required'})
                    board_rec = self._lab_project_submit_board(
                        project_rec, {'board_id': params.get('board_id')})
                lines = params.get('lines') or []
                if not isinstance(lines, list) or not lines:
                    raise LabApiError.validation('领用明细不能为空',
                                                 {'lines': 'required'})
                if len(lines) > 100:
                    raise LabApiError.validation('一次领用最多 100 条明细',
                                                 {'lines': 'too_many'})

                # 1) 先锁袋行（按 id 排序，避免死锁），再校验
                bag_ids = []
                for entry in lines:
                    if not isinstance(entry, dict):
                        raise LabApiError.validation('领用明细格式错误：%s' % (entry,),
                                                     {'lines': 'invalid'})
                    if not entry.get('bag_id'):
                        raise LabApiError.validation('每条领用明细都要有 bag_id',
                                                     {'lines': 'bag_id_required'})
                    bag_ids.append(self.lab_int(entry.get('bag_id'), 'bag_id', minimum=1))
                if len(set(bag_ids)) != len(bag_ids):
                    raise LabApiError.validation(
                        '同一袋不能在一次领用中重复出现，请合并数量',
                        {'lines': 'duplicate_bag'})
                self.lab_sql_lock('lab_bag', 'id IN %s', (tuple(sorted(bag_ids)),))
                _mark('lock_bags')
                # 行锁之后必须丢弃 ORM 缓存，否则读到的还是加锁前的旧数量
                bags = self.env['lab.bag'].with_context(
                    active_test=False).browse(sorted(bag_ids)).exists()
                if len(bags) != len(bag_ids):
                    missing = sorted(set(bag_ids) - set(bags.ids))
                    raise LabApiError.not_found('袋不存在或无权访问：%s' % missing,
                                                {'lines': 'bag_not_found'})
                bags.invalidate_recordset(['quantity', 'lot_id', 'location_id',
                                           'product_id', 'company_id',
                                           'active', 'voided_at', 'void_reason'])
                # 子表（领用/归还明细）会以 KEY SHARE 引用袋行；
                # 用同一把锁提前占住，避免与 FOR UPDATE 形成锁环而死锁。
                self.lab_bag_key_share(bags.ids)
                # 软预占：袋被别的拣货单锁定时，普通领用不能直接拿走；
                # 扫码确认会带 pick_line_id，只放行自己那一条。
                pick_line_id = None
                if params.get('pick_line_id'):
                    pick_line_id = self.lab_int(params.get('pick_line_id'),
                                                'pick_line_id', minimum=1)
                blocked = self.env['lab.pick.line'].sudo().search(
                    self._lab_pick_active_domain(bag_ids,
                                                 exclude_line_id=pick_line_id))
                if blocked:
                    raise LabApiError.precondition(
                        '袋 %s 已被拣货单 %s 锁定，请走货架扫码确认或等待过期'
                        % (blocked[0].bag_id.trace_code,
                           blocked[0].order_id.name),
                        {'lines': 'soft_reserved'})
                # 同时锁住涉及的 quant 行，串行化与原生库存操作/其他领用的并发
                for bag in bags:
                    self.lab_quant_lock_domain(bag.product_id, bag.lot_id, [bag.location_id])

                issue_lines_data = []
                for entry in lines:
                    line_bag_id = self.lab_int(entry.get('bag_id'), 'bag_id', minimum=1)
                    bag = bags.filtered(lambda b: b.id == line_bag_id)
                    if bag.company_id != self.env.company:
                        raise LabApiError.forbidden(
                            '袋 %s 属于其他公司，当前账号无权领用' % bag.trace_code,
                            {'lines': 'wrong_company'})
                    if bag.voided_at or not bag.active:
                        raise LabApiError.precondition(
                            '袋 %s 已作废，不能领用' % bag.trace_code,
                            {'lines': 'bag_voided', 'bag_id': 'voided'})
                    # 可领用量按锁后实时 quant 计算（含已预留量）
                    live = self.lab_live_bag_quantity(bag)
                    _mark('live_bag_quantity bag=%s' % bag.id)
                    available = live['available_quantity']
                    if entry.get('whole_bag'):
                        # 整袋领用：数量由服务端在锁后实时可用量决定，客户端不传数量。
                        if available <= 0:
                            raise LabApiError.precondition(
                                '袋 %s 实时可用为 0（可能已被预留或未归还未回库），'
                                '不能整袋领用' % bag.trace_code,
                                {'lines': 'insufficient_stock'})
                        quantity = self.lab_check_quantity(bag.product_id, available)
                    else:
                        quantity = self.lab_check_quantity(
                            bag.product_id, entry.get('quantity'))
                    _mark('check_quantity bag=%s' % bag.id)
                    if quantity - available > 1e-9:
                        raise LabApiError.precondition(
                            '袋 %s 在库位「%s」实时可用 %s %s（在库 %s，已预留 %s），'
                            '本次要领 %s %s，已拒绝'
                            % (bag.trace_code, bag.location_id.display_name,
                               available, bag.uom_id.display_name,
                               live['quantity'], live['reserved_quantity'],
                               quantity, bag.uom_id.display_name),
                            {'lines': 'insufficient_stock'})
                    issue_lines_data.append((bag, quantity, available))

                _mark('issue_line_data done')
                operation = self.env['lab.operation'].create({
                    'operation_type': 'issue',
                    'actor_id': self.env.uid,
                    'borrower_id': borrower.id,
                    'company_id': self.env.company.id,
                    'project': project,
                    'project_id': project_rec.id if project_rec else False,
                    'board_id': board_rec.id if board_rec else False,
                    'request_key': request_key,
                    'note': params.get('note') or '',
                })
                customer_location = self.lab_lab_customer_location()

                for bag, quantity, _available in issue_lines_data:
                    issue_line = self.env['lab.issue.line'].create({
                        'bag_id': bag.id,
                        'company_id': self.env.company.id,
                        'quantity': quantity,
                        'borrower_id': borrower.id,
                        'actor_id': self.env.uid,
                        'project': project,
                        'project_id': project_rec.id if project_rec else False,
                        'board_id': board_rec.id if board_rec else False,
                        'date': fields.Datetime.now(),
                        'note': params.get('note') or '',
                    })
                    move = self.lab_move_stock(
                        product=bag.product_id,
                        quantity=quantity,
                        src_location=bag.location_id,
                        dest_location=customer_location,
                        lot=bag.lot_id,
                        reference=operation.name,
                        origin=operation.name,
                        note=_('领用：%s 领 %s %s（袋 %s）') % (
                            borrower.name, quantity, bag.uom_id.display_name, bag.trace_code),
                    )
                    _mark('move done bag=%s' % bag.id)
                    move.write({'lab_operation_id': operation.id, 'lab_bag_id': bag.id})
                    self.env['lab.operation.line'].create({
                        'operation_id': operation.id,
                        'product_tmpl_id': bag.product_tmpl_id.id,
                        'product_id': bag.product_id.id,
                        'bag_id': bag.id,
                        'lot_id': bag.lot_id.id,
                        'quantity': quantity,
                        'src_location_id': move.location_id.id,
                        'dest_location_id': move.location_dest_id.id,
                        'move_id': move.id,
                        'issue_line_id': issue_line.id,
                    })
                    issue_line.issue_operation_id = operation.id
                    bag._lab_sync_quantity()
                    self.lab_assert_not_negative(bag.product_id, [bag.location_id],
                                                 [bag.lot_id])

                data = {
                    'operation': operation._lab_operation_dict(),
                    'lines': [{
                        'issue_line_id': line.id,
                        'bag_id': line.bag_id.id,
                        'trace_code': line.bag_id.trace_code,
                        'quantity': line.quantity,
                        'outstanding_quantity': line.outstanding_quantity,
                        'borrower_id': line.borrower_id.id,
                        'actor_id': line.actor_id.id,
                        'project': line.project,
                    } for line in operation.issue_line_ids],
                    'inventory_revision': self.lab_inventory_revision(),
                    'replayed': False,
                }
                self.lab_finish_request(log, data)
                return data, False
        except LabApiError as error:
            self.lab_fail_request(log, error)
            raise
        except (LabConcurrencyRetry, ) + PG_CONCURRENCY_ERRORS:
            # 并发冲突：整事务回滚后重试（新快照重新校验库存）
            raise
        except Exception as exc:  # noqa: BLE001
            wrapped = _internal_error('领用', exc)
            self.lab_fail_request(log, wrapped)
            raise wrapped

    # ==================================================================
    # 归还
    # ==================================================================
    @api.model
    @internal_only
    def lab_return(self, params):
        """``/lab/api/inventory/return``：按原领用明细归还，默认回原袋原库位。

        REPEATABLE READ 下的并发冲突由
        :meth:`lab_run_with_concurrency_retry` 整事务回滚后重试；
        重试用新快照重新锁定未归还余额，超还仍然被业务拒绝。
        """
        return self.lab_run_with_concurrency_retry(
            lambda: self._lab_return_once(params))

    def _lab_return_once(self, params):
        """归还的一次尝试（被 lab_return 的并发重试包裹）。"""
        request_key = self.lab_request_key(params)
        log, replay = self.lab_begin_request(request_key, 'inventory.return', params)
        if replay:
            return replay, True

        try:
            with self.lab_savepoint():
                issue_line_id = params.get('issue_line_id')
                if not issue_line_id:
                    raise LabApiError.validation('必须选择原领用记录（issue_line_id）',
                                                 {'issue_line_id': 'required'})
                issue_line_id = self.lab_int(issue_line_id, 'issue_line_id', minimum=1)
                self.lab_sql_lock('lab_issue_line', 'id = %s', (issue_line_id,))
                # security-round2 S2-4：用 search（显式 domain）取代 browse().exists()，
                # 不再依赖"Odoo 读时是否复核记录规则"这一未验证语义。
                # 公司条件写进 domain：不存在/跨公司统一 NOT_FOUND（不泄露存在性）。
                issue_line = self.env['lab.issue.line'].sudo().search([
                    ('id', '=', issue_line_id),
                    ('company_id', '=', self.env.company.id),
                ], limit=1)
                if not issue_line:
                    raise LabApiError.not_found('原领用记录不存在或无权访问：%s'
                                                % issue_line_id,
                                                {'issue_line_id': 'not_found'})
                # security-review S1：跨账号归还必须有服务端校验。
                # 列表接口对非 manager 强制"只看自己"（lab_issues.viewer_only_self），
                # 但归还是写操作，不能只靠"界面看不到"。代他人归还需库存管理员权限。
                if (not self.lab_can_issue_for_others()
                        and issue_line.borrower_id.id != self.env.uid):
                    raise LabApiError.forbidden(
                        '只能归还自己的领用记录；代他人归还需要库存管理员权限',
                        {'issue_line_id': 'not_owner'})
                bag = self.env['lab.bag'].sudo().with_context(
                    active_test=False).browse(issue_line.bag_id.id).exists()
                if not bag or bag.company_id != self.env.company:
                    raise LabApiError.precondition(
                        '原领用记录的袋已不存在，无法归还',
                        {'issue_line_id': 'bag_gone'})
                requested_bag_id = None
                if params.get('bag_id') not in (None, '', False):
                    requested_bag_id = self.lab_int(
                        params.get('bag_id'), 'bag_id', minimum=1)
                    if requested_bag_id != bag.id:
                        raise LabApiError.precondition(
                            '扫描的实物袋与原领用记录不一致，已拒绝归还',
                            {'bag_id': 'mismatch',
                             'issue_line_id': 'bag_mismatch'})
                if params.get('trace_code') not in (None, '', False):
                    requested_trace = inventory_codec.normalize_trace_code(
                        params.get('trace_code'))
                    if not requested_trace:
                        raise LabApiError.validation(
                            '追溯码非法：%r' % (params.get('trace_code'),),
                            {'trace_code': 'invalid'})
                    if requested_trace != bag.trace_code:
                        raise LabApiError.precondition(
                            '扫描的追溯码与原领用记录不一致，已拒绝归还',
                            {'trace_code': 'mismatch',
                             'issue_line_id': 'bag_mismatch'})
                # 行锁后丢弃缓存：returned_quantity / outstanding_quantity 必须重新计算
                issue_line.invalidate_recordset(['quantity', 'returned_quantity',
                                                 'outstanding_quantity'])
                outstanding = issue_line.outstanding_quantity
                if outstanding <= 1e-9:
                    raise LabApiError.precondition(
                        '该领用记录（袋 %s）已经没有未归还数量' % issue_line.bag_id.trace_code,
                        {'issue_line_id': 'already_returned'})
                quantity = self.lab_check_quantity(issue_line.product_id,
                                                   params.get('quantity'))
                if quantity - outstanding > 1e-9:
                    raise LabApiError.precondition(
                        '归还数量 %s 超过未归还数量 %s（原领用 %s，已还 %s）'
                        % (quantity, outstanding, issue_line.quantity,
                           issue_line.returned_quantity),
                        {'quantity': 'exceeds_outstanding'})

                # 行锁袋 + 目标库位 quant
                self.lab_sql_lock('lab_bag', 'id = %s', (bag.id,))
                bag.invalidate_recordset(['active', 'voided_at', 'void_reason',
                                          'location_id', 'lot_id', 'product_id',
                                          'quantity'])
                if bag.voided_at or not bag.active:
                    raise LabApiError.precondition(
                        '原领用记录的实物袋已作废，无法归还',
                        {'issue_line_id': 'bag_gone', 'bag_id': 'voided'})

                operation = self.env['lab.operation'].create({
                    'operation_type': 'return',
                    'actor_id': self.env.uid,
                    'borrower_id': issue_line.borrower_id.id,
                    'company_id': self.env.company.id,
                    'project': issue_line.project,
                    'origin_operation_id': issue_line.issue_operation_id.id,
                    'request_key': request_key,
                    'note': params.get('note') or '',
                })
                move = self.lab_move_stock(
                    product=bag.product_id,
                    quantity=quantity,
                    src_location=self.lab_lab_customer_location(),
                    dest_location=bag.location_id,
                    lot=bag.lot_id,
                    reference=operation.name,
                    origin=operation.name,
                    note=_('归还：%s 归还 %s %s（原领用单 %s，操作人 %s）') % (
                        issue_line.borrower_id.name, quantity, bag.uom_id.display_name,
                        issue_line.issue_operation_id.name, self.env.user.name),
                )
                move.write({'lab_operation_id': operation.id, 'lab_bag_id': bag.id})
                self.env['lab.operation.line'].create({
                    'operation_id': operation.id,
                    'product_tmpl_id': bag.product_tmpl_id.id,
                    'product_id': bag.product_id.id,
                    'bag_id': bag.id,
                    'lot_id': bag.lot_id.id,
                    'quantity': quantity,
                    'src_location_id': move.location_id.id,
                    'dest_location_id': move.location_dest_id.id,
                    'move_id': move.id,
                    'issue_line_id': issue_line.id,
                })
                self.env['lab.return.line'].create({
                    'issue_line_id': issue_line.id,
                    'company_id': self.env.company.id,
                    'quantity': quantity,
                    'actor_id': self.env.uid,
                    'borrower_id': issue_line.borrower_id.id,
                    'operation_id': operation.id,
                    'move_id': move.id,
                    'project': issue_line.project,
                    'date': fields.Datetime.now(),
                })
                issue_line.return_operation_id = operation.id
                bag._lab_sync_quantity()
                self.lab_assert_not_negative(bag.product_id, [bag.location_id], [bag.lot_id])

                if issue_line.outstanding_quantity < -1e-9:
                    raise LabApiError.precondition(
                        '归还后未归还数量为负（%s），已回滚' % issue_line.outstanding_quantity)

                data = {
                    'operation': operation._lab_operation_dict(),
                    'outstanding_quantity': issue_line.outstanding_quantity,
                    'issue_line': issue_line._lab_issue_line_dict(),
                    'bag': bag._lab_bag_dict(),
                    'inventory_revision': self.lab_inventory_revision(),
                    'replayed': False,
                }
                self.lab_finish_request(log, data)
                return data, False
        except LabApiError as error:
            self.lab_fail_request(log, error)
            raise
        except (LabConcurrencyRetry, ) + PG_CONCURRENCY_ERRORS:
            # 并发冲突：整事务回滚后重试（新快照重新校验未归还量）
            raise
        except Exception as exc:  # noqa: BLE001
            wrapped = _internal_error('归还', exc)
            self.lab_fail_request(log, wrapped)
            raise wrapped

    # ==================================================================
    # 实物袋作废（管理员、反向冲回、保留审计）
    # ==================================================================
    @api.model
    @internal_only
    def lab_bag_void(self, params):
        """``/lab/api/inventory/bag_void``：仅库存管理员可作废错误实物袋。

        只允许没有任何领用/归还/后续作业与有效拣货预占的袋；通过反向
        ``stock.move`` 把原入库数量冲回来源库位，保留袋、批次、作业单与移动
        历史，只把袋标记为作废。``request_key`` 重放返回原结果。
        """
        return self.lab_run_with_concurrency_retry(
            lambda: self._lab_bag_void_once(params))

    def _lab_bag_void_once(self, params):
        request_key = self.lab_request_key(params)
        log, replay = self.lab_begin_request(
            request_key, 'inventory.bag_void', params, 'lab.bag')
        if replay:
            data = dict(replay or {})
            data['replayed'] = True
            return data

        try:
            with self.lab_savepoint():
                try:
                    reason = v5_rules.validate_void_reason(
                        params.get('reason'))
                except v5_rules.V5RuleError as error:
                    raise LabApiError.validation(error.message, error.fields())

                bag = self.env['lab.bag']
                if params.get('bag_id') not in (None, '', False):
                    bag_id = self.lab_int(
                        params.get('bag_id'), 'bag_id', minimum=1)
                    bag = self.env['lab.bag'].sudo().with_context(
                        active_test=False).browse(bag_id).exists()
                    if not bag or bag.company_id != self.env.company:
                        raise LabApiError.not_found(
                            '实物袋不存在或无权访问：%s' % bag_id,
                            {'bag_id': 'not_found'})
                if params.get('trace_code') not in (None, '', False):
                    trace_code = inventory_codec.normalize_trace_code(
                        params.get('trace_code'))
                    if not trace_code:
                        raise LabApiError.validation(
                            '追溯码非法：%r' % (params.get('trace_code'),),
                            {'trace_code': 'invalid'})
                    trace_bag = self.lab_bag_by_trace_code(
                        trace_code, include_voided=True)
                    if trace_bag.company_id != self.env.company:
                        raise LabApiError.not_found(
                            '实物袋不存在或无权访问：%s' % trace_code,
                            {'trace_code': 'not_found'})
                    if bag and trace_bag.id != bag.id:
                        raise LabApiError.validation(
                            'bag_id 与 trace_code 不属于同一实物袋',
                            {'trace_code': 'mismatch'})
                    bag = trace_bag
                if not bag:
                    raise LabApiError.validation(
                        '必须提供 bag_id（实物袋）', {'bag_id': 'required'})

                # 与领用/归还保持相同锁序：先锁袋行（含已停用袋），再锁 quant。
                self.lab_sql_lock('lab_bag', 'id = %s', (bag.id,))
                self.lab_bag_key_share([bag.id])
                bag = self.env['lab.bag'].sudo().with_context(
                    active_test=False).browse(bag.id)
                bag.invalidate_recordset()
                if bag.company_id != self.env.company:
                    raise LabApiError.not_found(
                        '实物袋不存在或无权访问：%s' % bag.id,
                        {'bag_id': 'not_found'})
                if bag.voided_at or not bag.active:
                    raise LabApiError.precondition(
                        '实物袋 %s 已作废，不能重复作废' % bag.trace_code,
                        {'bag_id': 'already_voided'})

                if self.env['lab.issue.line'].sudo().search_count(
                        [('bag_id', '=', bag.id)]):
                    raise LabApiError.precondition(
                        '实物袋 %s 已有领用或归还记录，不能作废；请走归还或反向调整。'
                        % bag.trace_code,
                        {'bag_id': 'has_issue_history'})

                receipt_operation = bag.receipt_operation_id
                if not receipt_operation:
                    raise LabApiError.precondition(
                        '实物袋 %s 缺少原入库作业记录，无法反向冲回。'
                        % bag.trace_code,
                        {'bag_id': 'receipt_missing'})
                downstream_line = self.env['lab.operation.line'].sudo().search([
                    ('bag_id', '=', bag.id),
                    ('operation_id', '!=', receipt_operation.id),
                ], limit=1)
                if downstream_line:
                    raise LabApiError.precondition(
                        '实物袋 %s 已有后续库存作业，不能作废。'
                        % bag.trace_code,
                        {'bag_id': 'has_downstream_operations'})
                linked_moves = self.env['stock.move'].sudo().search(
                    [('lab_bag_id', '=', bag.id)])
                if linked_moves.filtered(
                        lambda move: move.lab_operation_id.id
                        != receipt_operation.id):
                    raise LabApiError.precondition(
                        '实物袋 %s 已有后续库存移动，不能作废。'
                        % bag.trace_code,
                        {'bag_id': 'has_downstream_moves'})

                if self.env['lab.pick.line'].sudo().search(
                        self._lab_pick_active_domain([bag.id]), limit=1):
                    raise LabApiError.precondition(
                        '实物袋 %s 已被有效拣货单预占，请先取消或等待过期。'
                        % bag.trace_code,
                        {'bag_id': 'soft_reserved'})

                receipt_moves = linked_moves.filtered(
                    lambda move: move.lab_operation_id.id
                    == receipt_operation.id and move.state == 'done')
                if receipt_moves:
                    source_location = receipt_moves[0].location_id
                elif receipt_operation.operation_type == 'receipt':
                    source_location = self.lab_supplier_location()
                else:
                    source_location = self.env['stock.location']
                if not source_location:
                    raise LabApiError.precondition(
                        '找不到原入库来源库位，无法反向冲回。',
                        {'bag_id': 'receipt_move_missing'})

                self.lab_quant_lock_domain(
                    bag.product_id, bag.lot_id, [bag.location_id])
                live = self.lab_live_bag_quantity(bag)
                if live.get('reserved_quantity', 0.0) > 1e-9:
                    raise LabApiError.precondition(
                        '实物袋 %s 的库存已被预留，不能作废。' % bag.trace_code,
                        {'bag_id': 'reserved'})
                on_hand = float(live.get('quantity') or 0.0)
                if on_hand <= 1e-9:
                    raise LabApiError.precondition(
                        '实物袋 %s 当前没有可冲回的库存。' % bag.trace_code,
                        {'bag_id': 'no_stock'})
                expected = float(bag.initial_quantity or 0.0)
                if expected and abs(on_hand - expected) > 1e-6:
                    raise LabApiError.precondition(
                        '实物袋 %s 当前库存 %s 与原入库数量 %s 不一致，'
                        '请先核对库存后再处理。'
                        % (bag.trace_code, on_hand, expected),
                        {'bag_id': 'quantity_mismatch',
                         'expected': expected, 'actual': on_hand})
                quantity = self.lab_check_quantity(bag.product_id, on_hand)

                operation = self.env['lab.operation'].create({
                    'operation_type': 'void_receipt',
                    'actor_id': self.env.uid,
                    'company_id': self.env.company.id,
                    'origin_operation_id': receipt_operation.id,
                    'request_key': request_key,
                    'note': reason,
                })
                move = self.lab_move_stock(
                    product=bag.product_id,
                    quantity=quantity,
                    src_location=bag.location_id,
                    dest_location=source_location,
                    lot=bag.lot_id,
                    reference=operation.name,
                    origin=operation.name,
                    note=_('作废冲回：%s，数量 %s（原因：%s）') % (
                        bag.trace_code, quantity, reason),
                )
                move.write({
                    'lab_operation_id': operation.id,
                    'lab_bag_id': bag.id,
                })
                self.env['lab.operation.line'].create({
                    'operation_id': operation.id,
                    'product_tmpl_id': bag.product_tmpl_id.id,
                    'product_id': bag.product_id.id,
                    'bag_id': bag.id,
                    'lot_id': bag.lot_id.id,
                    'quantity': quantity,
                    'src_location_id': move.location_id.id,
                    'dest_location_id': move.location_dest_id.id,
                    'move_id': move.id,
                })
                bag._lab_sync_quantity()
                self.lab_assert_not_negative(
                    bag.product_id, [bag.location_id], [bag.lot_id])
                if abs(bag.quantity) > 1e-6:
                    raise LabApiError.precondition(
                        '作废冲回后袋内数量仍为 %s，已回滚。' % bag.quantity,
                        {'bag_id': 'reverse_incomplete'})

                now = fields.Datetime.now()
                bag.write({
                    'active': False,
                    'voided_at': now,
                    'voided_by_id': self.env.uid,
                    'void_reason': reason,
                    'void_operation_id': operation.id,
                })
                data = {
                    'bag': bag._lab_bag_dict(),
                    'operation': operation._lab_operation_dict(),
                    'reversed_quantity': quantity,
                    'reversed_move_id': move.id,
                    'inventory_revision': self.lab_inventory_revision(),
                    'replayed': False,
                }
                self.lab_finish_request(log, data)
                return data
        except LabApiError as error:
            self.lab_fail_request(log, error)
            raise
        except (LabConcurrencyRetry, ) + PG_CONCURRENCY_ERRORS:
            raise
        except Exception as exc:  # noqa: BLE001
            wrapped = _internal_error('作废实物袋', exc)
            self.lab_fail_request(log, wrapped)
            raise wrapped

    # ==================================================================
    # 查询
    # ==================================================================
    @api.model
    def lab_issues(self, query='', outstanding_only=True, cursor=None, limit=50,
                   viewer_only_self=False):
        limit = max(1, min(self.lab_int(limit, 'limit', default=50), 200))
        domain = [('company_id', '=', self.env.company.id)]
        if query:
            domain += ['|', ('bag_id.trace_code', 'ilike', query),
                       ('project', 'ilike', query)]
        if outstanding_only:
            domain.append(('outstanding_quantity', '>', 0))
        if cursor:
            try:
                domain.append(('id', '<', int(cursor)))
            except (TypeError, ValueError):
                raise LabApiError.validation('cursor 非法：%r' % (cursor,),
                                             {'cursor': 'invalid'})
        IssueLine = self.env['lab.issue.line']
        if viewer_only_self:
            domain.append(('borrower_id', '=', self.env.uid))
        records = IssueLine.search(domain, limit=limit + 1, order='id desc')
        has_more = len(records) > limit
        records = records[:limit]
        next_cursor = str(records[-1].id) if has_more and records else None
        return {
            'issues': [line._lab_issue_line_dict() for line in records],
            'next_cursor': next_cursor,
        }

    @api.model
    def lab_history(self, item_key=None, bag_id=None, cursor=None, limit=50,
                    operation_type=None, date_from=None, date_to=None,
                    actor_id=None, borrower_id=None):
        """``/lab/api/inventory/history``：作业流水（只读）。

        P3 新增可选过滤：``operation_type`` / ``date_from`` / ``date_to`` /
        ``actor_id`` / ``borrower_id``；不传时行为与旧版完全一致。
        """
        limit = max(1, min(self.lab_int(limit, 'limit', default=50), 200))
        Move = self.env['stock.move']
        domain = [('state', '=', 'done'),
                  ('company_id', '=', self.env.company.id),
                  ('lab_operation_id', '!=', False)]
        try:
            filters = p3_rules.history_filters({
                'operation_type': operation_type,
                'date_from': date_from,
                'date_to': date_to,
                'actor_id': actor_id,
                'borrower_id': borrower_id,
            })
        except p3_rules.RuleError as error:
            raise LabApiError.validation(error.message, error.fields())
        if filters.get('operation_type'):
            domain.append(('lab_operation_id.operation_type', '=', filters['operation_type']))
        if filters.get('date_start'):
            domain.append(('date', '>=', filters['date_start']))
        if filters.get('date_end'):
            domain.append(('date', '<', filters['date_end']))
        if filters.get('actor_id'):
            domain.append(('lab_operation_id.actor_id', '=', filters['actor_id']))
        if filters.get('borrower_id'):
            domain.append(('lab_operation_id.borrower_id', '=', filters['borrower_id']))
        if item_key:
            template = self.lab_search_template(item_key)
            domain.append(('product_id', '=', template.product_variant_id.id))
        if bag_id:
            bag = self.lab_bag_by_id(bag_id)
            domain.append(('lab_bag_id', '=', bag.id))
        if cursor:
            try:
                domain.append(('id', '<', int(cursor)))
            except (TypeError, ValueError):
                raise LabApiError.validation('cursor 非法：%r' % (cursor,),
                                             {'cursor': 'invalid'})
        moves = Move.search(domain, limit=limit + 1, order='id desc')
        has_more = len(moves) > limit
        moves = moves[:limit]
        next_cursor = str(moves[-1].id) if has_more and moves else None
        return {
            'operations': [{
                'move_id': move.id,
                'operation_id': move.lab_operation_id.id,
                'operation_name': move.lab_operation_id.name,
                'operation_type': move.lab_operation_id.operation_type,
                'bag_id': move.lab_bag_id.id or None,
                'trace_code': move.lab_bag_id.trace_code or None,
                'product_template_id': move.product_id.product_tmpl_id.id,
                'item_key': self.lab_item_key_for_template(move.product_id.product_tmpl_id),
                'lot_name': move.lab_bag_id.lot_id.name or None,
                'quantity': move.quantity,
                'src_location': move.location_id.display_name,
                'dest_location': move.location_dest_id.display_name,
                'actor_id': move.lab_operation_id.actor_id.id,
                'actor_name': move.lab_operation_id.actor_id.name,
                'borrower_id': move.lab_operation_id.borrower_id.id or None,
                'borrower_name': move.lab_operation_id.borrower_id.name or None,
                'project': move.lab_operation_id.project or None,
                'date': fields.Datetime.to_string(move.date) if move.date else None,
            } for move in moves],
            'next_cursor': next_cursor,
        }
