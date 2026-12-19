# -*- coding: utf-8 -*-
"""低库存阈值设置与库存健康汇总服务（/lab/api/inventory/threshold_set & health_summary）。

不变量：
* 实验室可用量与健康档位严格按 Odoo ``stock.quant``（内部启用库位）核算，
  绝不混入供应商 ``catalog_stock``。
* 全局默认低库存阈值为 ``0``（``ir.config_parameter`` ``lab_inventory.default_low_stock_threshold``），
  仅在管理员上调全局默认或单件设置阈值 > 0 时触发 ``'low'`` 预警。
* 修改阈值仅限 ``lab_workflow.group_lab_manager``；服务方法自身复核权限，
  防止经 ``/web/dataset/call_kw`` 绕过控制器守卫。
"""

import logging

from odoo import api, models
from odoo.addons.lab_inventory.tools import stock_health

from ..tools import inventory_codec
from .lab_workflow_common import CODE_UNAUTHORIZED, LabApiError

_logger = logging.getLogger(__name__)

LAB_MANAGER_GROUP = 'lab_workflow.group_lab_manager'
LAB_READ_GROUPS = (
    'lab_workflow.group_lab_manager',
    'lab_workflow.group_lab_operator',
    'lab_workflow.group_lab_user',
)
LOW_STOCK_TOP_LIMIT = 20
PROJECT_READINESS_LIMIT = 50


class LabWorkflowThresholdApi(models.AbstractModel):
    _inherit = 'lab.workflow.common'

    @api.model
    def _lab_threshold_require_lab_read(self):
        if not self.env.uid or self.env.user._is_public():
            raise LabApiError(
                CODE_UNAUTHORIZED,
                '未登录或会话已过期，请重新登录后查看库存健康概览',
                {'auth': 'anonymous'},
            )
        if self.env.su:
            return True
        user = self.env.user
        if any(user.has_group(xmlid) for xmlid in LAB_READ_GROUPS):
            return True
        raise LabApiError.forbidden(
            '当前账号没有实验室库存查看权限',
            {'group': 'lab_workflow.group_lab_user'},
        )

    @api.model
    def _lab_threshold_require_manager(self):
        if not self.env.uid or self.env.user._is_public():
            raise LabApiError(
                CODE_UNAUTHORIZED,
                '未登录或会话已过期，请重新登录',
                {'auth': 'anonymous'},
            )
        if self.env.su or self.env.user.has_group(LAB_MANAGER_GROUP):
            return True
        raise LabApiError.forbidden(
            '只有库存管理员可以修改低库存阈值；当前账号没有「实验室库存 / 管理员」组',
            {'group': LAB_MANAGER_GROUP},
        )

    @api.model
    def lab_default_low_stock_threshold(self):
        raw = self.env['ir.config_parameter'].sudo().get_param(
            stock_health.PARAM_DEFAULT_THRESHOLD,
            str(stock_health.DEFAULT_LOW_STOCK_THRESHOLD),
        )
        return stock_health.coerce_global_default(raw)

    @api.model
    def _lab_resolve_threshold_template(self, params):
        Template = self.env['product.template'].sudo()
        if params.get('product_template_id') not in (None, '', False):
            tid = self.lab_int(
                params.get('product_template_id'), 'product_template_id', minimum=1
            )
            template = Template.browse(tid).exists()
            if not template:
                raise LabApiError.not_found(
                    '物料档案 #%s 不存在' % tid,
                    {'product_template_id': 'not_found'},
                )
        elif params.get('product_id') not in (None, '', False):
            pid = self.lab_int(params.get('product_id'), 'product_id', minimum=1)
            product = self.env['product.product'].sudo().browse(pid).exists()
            template = product.product_tmpl_id if product else Template
            if not template:
                raise LabApiError.not_found(
                    '物料 #%s 不存在' % pid,
                    {'product_id': 'not_found'},
                )
        elif params.get('item_key') not in (None, '', False):
            template = self.lab_search_template(
                params.get('item_key'), create_if_missing=False
            )
        else:
            raise LabApiError.validation(
                '设置单件阈值必须提供 product_id、product_template_id 或 item_key',
                {'product_id': 'required'},
            )

        if template.company_id and template.company_id != self.env.company:
            raise LabApiError.forbidden(
                '物料档案 #%s 属于其他公司，当前账号无权修改' % template.id,
                {'product_id': 'wrong_company'},
            )
        return template

    @api.model
    def lab_inventory_threshold_set(self, params=None):
        """设置全局默认或单件低库存阈值（仅库存管理员）。"""
        self._lab_threshold_require_manager()
        params = params or {}
        if not isinstance(params, dict):
            raise LabApiError.validation('请求参数必须是对象', {'params': 'invalid'})

        raw_scope = params.get('scope')
        if raw_scope in (None, '', False):
            has_product = any(
                params.get(k) not in (None, '', False)
                for k in ('product_id', 'product_template_id', 'item_key')
            )
            if not has_product:
                raise LabApiError.validation(
                    '请指定 scope（global 或 product）或目标物料标识',
                    {'scope': 'required'},
                )
            scope = 'product'
        else:
            scope = str(raw_scope).strip().lower()

        if scope == 'global':
            try:
                threshold = stock_health.parse_threshold_value(
                    params.get('threshold'), min_value=0, field_name='threshold'
                )
            except ValueError as exc:
                raise LabApiError.validation(str(exc), {'threshold': 'invalid'})
            self.env['ir.config_parameter'].sudo().set_param(
                stock_health.PARAM_DEFAULT_THRESHOLD, str(threshold)
            )
            return {
                'scope': 'global',
                'default_threshold': threshold,
                'threshold': threshold,
            }

        if scope == 'product':
            try:
                threshold = stock_health.parse_threshold_value(
                    params.get('threshold'), min_value=-1, field_name='threshold'
                )
            except ValueError as exc:
                raise LabApiError.validation(str(exc), {'threshold': 'invalid'})
            template = self._lab_resolve_threshold_template(params)
            template.sudo().write({'lab_low_stock_threshold': threshold})
            default_threshold = self.lab_default_low_stock_threshold()
            return {
                'scope': 'product',
                'product_template_id': template.id,
                'product_id': template.product_variant_id.id or None,
                'item_key': self.lab_item_key_for_template(template),
                'threshold': threshold,
                'effective_threshold': stock_health.effective_threshold(
                    threshold, default_threshold
                ),
                'default_threshold': default_threshold,
            }

        raise LabApiError.validation(
            'scope 必须是 global 或 product：%r' % (raw_scope,),
            {'scope': 'invalid'},
        )

    @api.model
    def _lab_project_readiness_rows(self, limit=PROJECT_READINESS_LIMIT):
        """批量聚合可见活跃项目的配套率，按最接近齐料优先排序。"""
        company = self.env.company
        domain = self._lab_project_visible_domain() + [('active', '=', True)]
        projects = self.env['lab.project'].sudo().search_read(
            domain,
            ['id', 'name', 'planned_sets', 'owner_id'],
            order='id desc',
            limit=(200 if limit == PROJECT_READINESS_LIMIT else None),
        )
        if not projects:
            return []

        project_ids = [row['id'] for row in projects]
        boards = self.env['lab.project.board'].sudo().search_read(
            [('project_id', 'in', project_ids), ('active', '=', True)],
            ['id', 'project_id', 'multiplier', 'sequence'],
            order='sequence asc, id asc',
        )
        boards_by_project = {}
        for board in boards:
            pid = board['project_id'][0]
            boards_by_project.setdefault(pid, []).append(board)

        boms = self.env['lab.project.bom'].sudo().search_read(
            [('project_id', 'in', project_ids)],
            ['id', 'project_id', 'board_id', 'version'],
            order='version desc, id desc',
        )
        latest_board_bom = {}
        latest_legacy_bom = {}
        for bom in boms:
            pid = bom['project_id'][0]
            bid = bom['board_id'][0] if bom.get('board_id') else None
            if bid:
                key = (pid, bid)
                if key not in latest_board_bom:
                    latest_board_bom[key] = bom['id']
            elif pid not in latest_legacy_bom:
                latest_legacy_bom[pid] = bom['id']

        project_bom_multipliers = {}
        needed_bom_ids = set()
        for proj in projects:
            pid = proj['id']
            pairs = []
            for board in boards_by_project.get(pid, ()):
                bom_id = latest_board_bom.get((pid, board['id']))
                if bom_id:
                    pairs.append((bom_id, int(board.get('multiplier') or 1)))
                    needed_bom_ids.add(bom_id)
            if not pairs and pid in latest_legacy_bom:
                bom_id = latest_legacy_bom[pid]
                pairs.append((bom_id, 1))
                needed_bom_ids.add(bom_id)
            project_bom_multipliers[pid] = pairs

        lines_by_bom = {}
        if needed_bom_ids:
            bom_lines = self.env['lab.project.bom.line'].sudo().search_read(
                [('bom_id', 'in', list(needed_bom_ids))],
                [
                    'bom_id', 'item_key', 'product_tmpl_id',
                    'selected_template_id', 'qty_per_set',
                ],
            )
            for line in bom_lines:
                bom_id = line['bom_id'][0]
                lines_by_bom.setdefault(bom_id, []).append(line)

        occupied_by_proj_tmpl = {}
        issue_lines = self.env['lab.issue.line'].sudo().search_read(
            [
                ('project_id', 'in', project_ids),
                ('company_id', '=', company.id),
                ('outstanding_quantity', '>', 0),
            ],
            ['project_id', 'product_tmpl_id', 'outstanding_quantity'],
        )
        for line in issue_lines:
            if not line.get('product_tmpl_id'):
                continue
            pid = line['project_id'][0]
            tid = line['product_tmpl_id'][0]
            proj_occ = occupied_by_proj_tmpl.setdefault(pid, {})
            proj_occ[tid] = proj_occ.get(tid, 0.0) + float(
                line.get('outstanding_quantity') or 0.0
            )

        rows = []
        for proj in projects:
            pid = proj['id']
            sets = int(proj.get('planned_sets') or 0)
            pairs = project_bom_multipliers.get(pid, ())
            required = {}
            if sets > 0:
                for bom_id, multiplier in pairs:
                    for line in lines_by_bom.get(bom_id, ()):
                        sel = line.get('selected_template_id')
                        base = line.get('product_tmpl_id')
                        tid = (sel[0] if sel else (base[0] if base else None))
                        key = tid if tid else 'key:%s' % (line.get('item_key') or '')
                        slot = required.setdefault(
                            key,
                            {'tmpl_id': tid, 'required_qty': 0.0},
                        )
                        slot['required_qty'] += (
                            float(line.get('qty_per_set') or 0.0) * sets * multiplier
                        )

            total_lines = len(required)
            ready_lines = 0
            shortage_lines = 0
            total_shortage = 0.0
            proj_occ = occupied_by_proj_tmpl.get(pid, {})
            for slot in required.values():
                tid = slot['tmpl_id']
                issued = proj_occ.get(tid, 0.0) if tid else 0.0
                shortage = max(0.0, slot['required_qty'] - issued)
                if shortage <= 1e-9:
                    ready_lines += 1
                else:
                    shortage_lines += 1
                    total_shortage += shortage

            rows.append({
                'project_id': pid,
                'name': proj.get('name') or '',
                'planned_sets': sets,
                'owner_id': (proj.get('owner_id')[0]
                             if isinstance(proj.get('owner_id'), (list, tuple))
                             and proj.get('owner_id') else None),
                'owner_name': (proj.get('owner_id')[1]
                               if isinstance(proj.get('owner_id'), (list, tuple))
                               and len(proj.get('owner_id')) > 1 else None),
                'total_lines': total_lines,
                'ready_lines': ready_lines,
                'shortage_lines': shortage_lines,
                'total_shortage': round(total_shortage, 6),
            })

        ordered = stock_health.sort_projects_by_readiness(rows)
        if limit is None:
            return ordered
        return ordered[:int(limit)]

    @api.model
    def lab_inventory_health_summary(self, params=None,
                                     low_limit=LOW_STOCK_TOP_LIMIT):
        """库存健康总览与低库存预警（严格基于 Odoo stock.quant）。"""
        self._lab_threshold_require_lab_read()
        company = self.env.company
        default_threshold = self.lab_default_low_stock_threshold()

        templates = self.env['product.template'].search_read(
            [
                ('active', '=', True),
                ('type', '=', 'consu'),
                ('is_storable', '=', True),
                '|', ('company_id', '=', False), ('company_id', '=', company.id),
            ],
            [
                'id', 'name', 'lab_sn', 'lab_lcsc_code', 'lab_mpn',
                'lab_package', 'lab_low_stock_threshold', 'product_variant_id',
            ],
            order='id asc',
        )

        pid2tid = {}
        for tmpl in templates:
            variant = tmpl.get('product_variant_id')
            if variant:
                pid2tid[variant[0]] = tmpl['id']

        quants = self.env['stock.quant'].search_read(
            [
                ('location_id.usage', '=', 'internal'),
                ('location_id.active', '=', True),
                '|', ('company_id', '=', False), ('company_id', '=', company.id),
            ],
            ['product_id', 'location_id', 'quantity', 'reserved_quantity'],
        )

        missing_pids = sorted({
            q['product_id'][0]
            for q in quants
            if q.get('product_id') and q['product_id'][0] not in pid2tid
        })
        if missing_pids:
            for prod in self.env['product.product'].browse(missing_pids).read(
                ['id', 'product_tmpl_id']
            ):
                if prod.get('product_tmpl_id'):
                    pid2tid[prod['id']] = prod['product_tmpl_id'][0]

        on_hand_by_tid = {}
        avail_by_tid = {}
        loc_avail_by_tid = {}
        loc_qty_by_tid = {}
        for q in quants:
            prod = q.get('product_id')
            loc = q.get('location_id')
            if not prod:
                continue
            tid = pid2tid.get(prod[0])
            if not tid:
                continue
            qty = float(q.get('quantity') or 0.0)
            reserved = float(q.get('reserved_quantity') or 0.0)
            avail_delta = qty - reserved
            on_hand_by_tid[tid] = on_hand_by_tid.get(tid, 0.0) + qty
            avail_by_tid[tid] = avail_by_tid.get(tid, 0.0) + avail_delta
            if loc:
                loc_id = loc[0]
                if avail_delta > 0:
                    loc_map = loc_avail_by_tid.setdefault(tid, {})
                    loc_map[loc_id] = loc_map.get(loc_id, 0.0) + avail_delta
                if qty > 0:
                    qty_map = loc_qty_by_tid.setdefault(tid, {})
                    qty_map[loc_id] = qty_map.get(loc_id, 0.0) + qty

        counts = {
            stock_health.HEALTH_OK: 0,
            stock_health.HEALTH_LOW: 0,
            stock_health.HEALTH_EMPTY: 0,
            'total': 0,
        }
        low_candidates = []
        for tmpl in templates:
            tid = tmpl['id']
            avail = max(0.0, round(avail_by_tid.get(tid, 0.0), 6))
            on_hand = max(0.0, round(on_hand_by_tid.get(tid, 0.0), 6))
            item_thr = tmpl.get('lab_low_stock_threshold')
            if item_thr is False or item_thr is None:
                item_thr = -1
            else:
                item_thr = int(item_thr)
            eff_thr = stock_health.effective_threshold(item_thr, default_threshold)
            health = stock_health.classify_stock_health(avail, eff_thr)
            counts[health] += 1
            counts['total'] += 1

            if health == stock_health.HEALTH_LOW:
                ratio = avail / float(eff_thr) if eff_thr > 0 else 1.0
                loc_scores = loc_avail_by_tid.get(tid) or loc_qty_by_tid.get(tid) or {}
                primary_loc_id = None
                if loc_scores:
                    primary_loc_id = max(
                        loc_scores.items(), key=lambda pair: (pair[1], -pair[0])
                    )[0]
                low_candidates.append((
                    (ratio, avail, (tmpl.get('name') or '').lower(), tid),
                    tmpl,
                    avail,
                    on_hand,
                    item_thr,
                    eff_thr,
                    primary_loc_id,
                ))

        low_candidates.sort(key=lambda item: item[0])
        if low_limit is None:
            top_low = low_candidates[:LOW_STOCK_TOP_LIMIT]
        elif int(low_limit) <= 0:
            top_low = low_candidates
        else:
            top_low = low_candidates[:int(low_limit)]

        loc_ids = sorted({item[6] for item in top_low if item[6]})
        loc_info = {}
        if loc_ids:
            for loc in self.env['stock.location'].browse(loc_ids).read(
                ['id', 'lab_code', 'name', 'complete_name']
            ):
                loc_info[loc['id']] = loc

        low_stock_items = []
        for _key, tmpl, avail, on_hand, item_thr, eff_thr, primary_loc_id in top_low:
            tid = tmpl['id']
            code = inventory_codec.normalize_lcsc_code(tmpl.get('lab_lcsc_code'))
            item_key = 'lcsc:%s' % code if code else 'lab:%d' % tid
            loc = loc_info.get(primary_loc_id) or {}
            variant = tmpl.get('product_variant_id')
            low_stock_items.append({
                'product_template_id': tid,
                'product_id': variant[0] if variant else None,
                'item_key': item_key,
                'catalog_code': code or None,
                'sn': tmpl.get('lab_sn') or None,
                'name': tmpl.get('name') or '',
                'mpn': tmpl.get('lab_mpn') or None,
                'package': tmpl.get('lab_package') or None,
                'available_qty': avail,
                'on_hand_qty': on_hand,
                'item_threshold': item_thr,
                'effective_threshold': eff_thr,
                'stock_health': stock_health.HEALTH_LOW,
                'primary_location_id': primary_loc_id,
                'primary_location_code': loc.get('lab_code') or None,
                'primary_location_name': loc.get('complete_name') or loc.get('name') or None,
            })

        return {
            'default_threshold': default_threshold,
            'counts': counts,
            'low_stock_items': low_stock_items,
            'project_readiness': self._lab_project_readiness_rows(),
        }
