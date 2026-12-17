# -*- coding: utf-8 -*-
"""项目用料 P0 服务方法（/lab/api/projects/* 与 /lab/api/requisitions/*）。

边界（与 PROJECT_MATERIALS_P0_CONTRACT.md 一致）：

* 调用者身份只取 ``env.uid``；请求体不能覆盖提交人/公司
* 项目可见性：管理员看本公司全部；普通 lab 用户只看 owner/member 含自己的项目
* 预览只读：数量来自本公司内部库位、真实 quant、按袋去重后的可用量
* 提交幂等：``request_key + user + company + 接口``，重试返回原结果，异内容拒绝
* 提交**不**创建 stock.move、不改 stock.quant、不生成袋
* 取消只影响尚未发出的数量；已发记录（下一段）不变

纯校验/数量计算在 ``tools/project_materials.py``，本文件只做 ORM 解析与权限。
"""

import hashlib
import json
import logging
import uuid
from decimal import Decimal

from psycopg2 import errors as pg_errors

from odoo import api, fields, models

from ..tools import ibom_schema, p3_rules, project_materials
from .lab_requisition import STATE_SELECTION
from .lab_workflow_common import (
    CODE_INTERNAL, PG_CONCURRENCY_ERRORS, LabApiError, LabConcurrencyRetry,
    internal_only,
)

_logger = logging.getLogger(__name__)

LAB_MANAGER_GROUP = 'lab_workflow.group_lab_manager'

SUBMIT_METHOD = 'requisitions.submit'
CANCEL_METHOD = 'requisitions.cancel'


def _inner_issue_key(request_key):
    """按用料单发料时，内层库存领用事务使用的确定性请求键。

    请求日志按 (request_key, user, company) 唯一，接口名仅在指纹里；
    外层与内层必须用不同键，否则同键异接口会被判 CONFLICT。
    """
    digest = hashlib.sha1(request_key.encode('utf-8')).hexdigest()
    return 'issue:%s' % digest


def _internal_error(action, exc):
    error_id = uuid.uuid4().hex[:12]
    _logger.exception('lab_workflow %s 失败 [error_id=%s]', action, error_id)
    return LabApiError(
        CODE_INTERNAL,
        '%s失败并已全部回滚。请把「错误编号 %s」提供给管理员，日志里有完整原因。'
        % (action, error_id),
        {'error_id': error_id})


class LabWorkflowProjectApi(models.AbstractModel):
    _inherit = 'lab.workflow.common'

    # ==================================================================
    # 权限与错误转换
    # ==================================================================
    @api.model
    def _lab_project_is_manager(self):
        return bool(self.env.su
                    or self.env.user.has_group(LAB_MANAGER_GROUP))

    @api.model
    def _lab_project_require_manager(self, action):
        if self._lab_project_is_manager():
            return True
        raise LabApiError.forbidden(
            '只有库存管理员可以%s；当前账号没有「实验室库存 / 管理员」组' % action,
            {'group': LAB_MANAGER_GROUP})

    @api.model
    def _lab_project_material_error(self, error):
        return LabApiError(error.code, error.message, error.fields())

    @api.model
    def _lab_project_rule_error(self, error):
        return LabApiError.validation(error.message, error.fields())

    # ==================================================================
    # 可见性
    # ==================================================================
    @api.model
    def _lab_project_visible_domain(self):
        domain = [('company_id', '=', self.env.company.id)]
        if self._lab_project_is_manager():
            return domain
        uid = self.env.uid
        return domain + ['|', ('owner_id', '=', uid), ('member_ids', 'in', [uid])]

    @api.model
    def _lab_project_can_view(self, project):
        if not project or project.company_id.id != self.env.company.id:
            return False
        if self._lab_project_is_manager():
            return True
        uid = self.env.uid
        return project.owner_id.id == uid or uid in project.member_ids.ids

    @api.model
    def _lab_project_get(self, project_id):
        try:
            pid = self.lab_int(project_id, 'project_id', minimum=1, required=True)
        except LabApiError:
            raise
        project = self.env['lab.project'].sudo().browse(pid).exists()
        if not project or not self._lab_project_can_view(project):
            raise LabApiError.not_found('项目不存在或无权访问：%s' % (project_id,),
                                        {'project_id': 'not_found'})
        return project

    @api.model
    def _lab_project_board_get(self, board_id, project_id=None):
        bid = self.lab_int(board_id, 'board_id', minimum=1, required=True)
        board = self.env['lab.project.board'].sudo().browse(bid).exists()
        if not board:
            raise LabApiError.not_found(
                '项目子板不存在或无权访问：%s' % (board_id,),
                {'board_id': 'not_found'})
        if project_id not in (None, '', False):
            project = self._lab_project_get(project_id)
            if board.project_id.id != project.id:
                raise LabApiError.not_found(
                    '项目子板不存在或不属于该项目：%s' % (board_id,),
                    {'board_id': 'not_found'})
        else:
            project = self._lab_project_get(board.project_id.id)
        return project, board

    @api.model
    def _lab_project_require_lab_read(self):
        if not self.env.uid or self.env.user._is_public():
            raise LabApiError('UNAUTHORIZED', '未登录，不能查看项目 iBOM',
                              {'auth': 'anonymous'})
        if self.env.su:
            return True
        user = self.env.user
        for xmlid in ('lab_workflow.group_lab_manager',
                      'lab_workflow.group_lab_operator',
                      'lab_workflow.group_lab_user'):
            if user.has_group(xmlid):
                return True
        raise LabApiError.forbidden(
            '当前账号没有实验室库存查看权限',
            {'group': 'lab_workflow.group_lab_user'})

    # ==================================================================
    # 分页/文本
    # ==================================================================
    @api.model
    def _lab_project_page(self, cursor=None, limit=None, default=24, maximum=100):
        try:
            cursor_id = p3_rules.parse_cursor(cursor)
            page_limit = p3_rules.clamp_limit(limit, default=default, maximum=maximum)
        except p3_rules.RuleError as error:
            raise self._lab_project_rule_error(error)
        return cursor_id, page_limit

    @api.model
    def _lab_project_query(self, query):
        try:
            return p3_rules.parse_text(query, 'query', p3_rules.MAX_QUERY_LEN)
        except p3_rules.RuleError as error:
            raise self._lab_project_rule_error(error)

    @api.model
    def _lab_project_state(self, state):
        if state in (None, '', False):
            return None
        text = str(state).strip()
        if text not in [item[0] for item in STATE_SELECTION]:
            raise LabApiError.validation('state 非法：%r' % (state,),
                                         {'state': 'invalid'})
        return text

    # ==================================================================
    # 项目：列表 / 创建 / 详情
    # ==================================================================
    @api.model
    def lab_projects_list(self, query=None, cursor=None, limit=None):
        cursor_id, page_limit = self._lab_project_page(cursor, limit)
        query_text = self._lab_project_query(query)
        domain = self._lab_project_visible_domain()
        if query_text:
            domain += ['|', ('name', 'ilike', query_text),
                       ('description', 'ilike', query_text)]
        if cursor_id is not None:
            domain.append(('id', '<', int(cursor_id)))
        projects = self.env['lab.project'].sudo().search(
            domain, limit=page_limit + 1, order='id desc')
        has_more = len(projects) > page_limit
        page = projects[:page_limit]
        return {
            'projects': [project._lab_project_dict() for project in page],
            'next_cursor': str(page[-1].id) if has_more and page else None,
        }

    @api.model
    @internal_only
    def lab_project_create(self, params):
        params = params or {}
        try:
            name = project_materials.normalize_text(
                params.get('name'), 'name', 200, required=True)
            description = project_materials.normalize_text(
                params.get('description'), 'description', 2000)
        except project_materials.MaterialError as error:
            raise self._lab_project_material_error(error)
        member_ids = self._lab_project_validate_members(params.get('member_ids'))
        owner_id = self.env.uid
        member_ids = list(dict.fromkeys([owner_id] + member_ids))
        planned_sets = self.lab_int(params.get('planned_sets') or 1,
                                    'planned_sets', minimum=1)
        if planned_sets > project_materials.MAX_SETS:
            raise LabApiError.validation(
                '计划套数不能超过 %s' % project_materials.MAX_SETS,
                {'planned_sets': 'too_large'})
        project = self.env['lab.project'].sudo().create({
            'name': name,
            'description': description or False,
            'owner_id': owner_id,
            'member_ids': [(6, 0, member_ids)],
            'company_id': self.env.company.id,
            'planned_sets': planned_sets,
        })
        return project._lab_project_dict()

    @api.model
    def _lab_project_validate_members(self, values):
        if values in (None, '', False):
            return []
        if not isinstance(values, (list, tuple)):
            raise LabApiError.validation('member_ids 必须是账号 id 数组',
                                         {'member_ids': 'invalid'})
        ids = []
        for raw in values:
            user_id = self.lab_int(raw, 'member_ids', minimum=1)
            if user_id and user_id not in ids:
                ids.append(user_id)
        if not ids:
            return []
        users = self.env['res.users'].sudo().browse(ids).exists()
        missing = sorted(set(ids) - set(users.ids))
        if missing:
            raise LabApiError.validation(
                '项目成员账号不存在：%s' % missing, {'member_ids': 'not_found'})
        company = self.env.company
        for user in users:
            if not user.active:
                raise LabApiError.validation('账号「%s」已停用' % user.name,
                                             {'member_ids': 'inactive'})
            if user.share:
                raise LabApiError.validation('「%s」是门户用户，不能作为项目成员'
                                             % user.name,
                                             {'member_ids': 'portal_user'})
            if user.company_ids and company not in user.company_ids:
                raise LabApiError.forbidden(
                    '账号「%s」不属于当前公司' % user.name,
                    {'member_ids': 'wrong_company'})
        return ids

    @api.model
    def lab_project_boards(self, project_id):
        project = self._lab_project_get(project_id)
        return {
            'project_id': project.id,
            'project_name': project.name,
            'boards': [board._lab_board_dict() for board in project.board_ids],
        }

    @api.model
    @internal_only
    def lab_project_board_create(self, params):
        params = params or {}
        try:
            project = self._lab_project_get(params.get('project_id'))
            name = project_materials.normalize_text(
                params.get('name'), 'name', 200, required=True)
            code = project_materials.normalize_text(
                params.get('code'), 'code', 200)
            note = project_materials.normalize_text(
                params.get('note'), 'note', 2000)
        except project_materials.MaterialError as error:
            raise self._lab_project_material_error(error)
        multiplier = self.lab_int(params.get('multiplier') or 1,
                                  'multiplier', minimum=1)
        if multiplier > 1000:
            raise LabApiError.validation('单机倍率不能超过 1000',
                                         {'multiplier': 'too_large'})
        board = self.env['lab.project.board'].sudo().create({
            'project_id': project.id,
            'name': name,
            'code': code or False,
            'multiplier': multiplier,
            'note': note or False,
        })
        return board._lab_board_dict()

    # ==================================================================
    # 子板 iBOM 读写与实时库存联查
    # ==================================================================
    @api.model
    @internal_only
    def lab_board_ibom_save(self, board_id, ibom=None, project_id=None,
                            import_bom_lines=None):
        return self.lab_run_with_concurrency_retry(
            lambda: self._lab_board_ibom_save_once(
                board_id, ibom, project_id=project_id,
                import_bom_lines=import_bom_lines))

    def _lab_board_ibom_save_once(self, board_id, ibom=None, project_id=None,
                                  import_bom_lines=None):
        with self.lab_savepoint():
            project, board = self._lab_project_board_get(
                board_id, project_id=project_id)
            if not board.active:
                raise LabApiError.precondition(
                    '项目子板已停用，不能保存 iBOM',
                    {'board_id': 'inactive'})
            if ibom in (None, False, ''):
                raise LabApiError.validation('缺少 ibom 数据', {'ibom': 'required'})
            try:
                clean_ibom = ibom_schema.validate_and_sanitize_ibom(ibom)
            except ibom_schema.IbomValidationError as error:
                raise LabApiError.validation(error.message, error.fields())

            summary = ibom_schema.summarize_ibom(clean_ibom)
            serialized = ibom_schema.serialize_ibom(clean_ibom)
            now = fields.Datetime.now()
            board.sudo().write({
                'ibom_json': serialized,
                'ibom_sha256': summary['sha256'],
                'ibom_updated_at': now,
            })

            bom_imported = False
            bom_id = None
            bom_version = None
            bom_reused = False
            bom_skipped_reason = None

            if import_bom_lines not in (None, False):
                if not isinstance(import_bom_lines, (list, tuple)):
                    raise LabApiError.validation(
                        'import_bom_lines 必须是数组',
                        {'import_bom_lines': 'invalid'})
                if import_bom_lines:
                    has_confirmed = bool(self.env['lab.project.bom'].sudo().search_count([
                        ('project_id', '=', project.id),
                        ('board_id', '=', board.id),
                        ('state', '=', 'confirmed'),
                    ]))
                    if has_confirmed:
                        bom_skipped_reason = 'confirmed_bom_exists'
                    else:
                        source_kind = ((clean_ibom.get('source') or {}).get('kind') or '')
                        source = 'eda' if source_kind.startswith('eda') else 'csv'
                        source_ref = (
                            (clean_ibom.get('source') or {}).get('board_name')
                            or board.name
                        )
                        try:
                            parsed = project_materials.parse_rows(
                                import_bom_lines, required=True)
                            snapshot = project_materials.snapshot_hash(
                                parsed, source, source_ref)
                        except project_materials.MaterialError as error:
                            raise self._lab_project_material_error(error)
                        bom, bom_reused = self._lab_project_bom_for_snapshot(
                            project, parsed, source, source_ref, snapshot,
                            board=board)
                        bom_imported = True
                        bom_id = bom.id
                        bom_version = bom.version

            return {
                'board_id': board.id,
                'project_id': project.id,
                'board_name': board.name,
                'has_ibom': True,
                'ibom_sha256': summary['sha256'],
                'ibom_updated_at': fields.Datetime.to_string(now),
                'summary': summary,
                'bom_imported': bom_imported,
                'bom_id': bom_id,
                'bom_version': bom_version,
                'bom_reused': bom_reused,
                'bom_skipped_reason': bom_skipped_reason,
            }

    @api.model
    def lab_board_ibom_get(self, board_id, project_id=None, include_layout=True):
        self._lab_project_require_lab_read()
        project, board = self._lab_project_board_get(board_id, project_id=project_id)
        clean_ibom = json.loads(board.ibom_json) if board.ibom_json else None
        summary = ibom_schema.summarize_ibom(clean_ibom) if clean_ibom else None
        stock_index = (
            self._lab_board_stock_index(project, board, clean_ibom)
            if clean_ibom else {}
        )
        return {
            'board_id': board.id,
            'project_id': project.id,
            'board_name': board.name,
            'has_ibom': bool(board.ibom_json),
            'ibom_sha256': board.ibom_sha256 or (summary['sha256'] if summary else None),
            'ibom_updated_at': (
                fields.Datetime.to_string(board.ibom_updated_at)
                if board.ibom_updated_at else None
            ),
            'summary': summary,
            'ibom': clean_ibom if include_layout else None,
            'stock_index': stock_index,
        }

    @api.model
    def _lab_board_stock_index(self, project, board, clean_ibom):
        """按规范化 lcsc_code 联查 Odoo stock.quant 实时可用量、主库位、实物袋、占用与缺料。

        严格以 Odoo stock.quant / lab.bag / lab.issue.line / lab.project.bom 为准，
        绝不混入供应商 catalog_stock。
        """
        codes = ibom_schema.extract_lcsc_codes(clean_ibom)
        if not codes:
            return {}

        company = self.env.company
        latest_bom = self.env['lab.project.bom'].sudo().search([
            ('project_id', '=', project.id),
            ('board_id', '=', board.id),
        ], order='version desc, id desc', limit=1)

        required_by_code = {}
        preferred_tmpl_by_code = {}
        sets = project.planned_sets or 0
        multiplier = board.multiplier or 1
        if latest_bom:
            for line in latest_bom.line_ids:
                tmpl = line.selected_template_id or line.product_tmpl_id
                code = ibom_schema.normalize_lcsc_code(line.catalog_code)
                if not code and str(line.item_key or '').startswith('lcsc:'):
                    code = ibom_schema.normalize_lcsc_code(
                        line.item_key.split(':', 1)[1])
                if not code and tmpl and tmpl.lab_lcsc_code:
                    code = ibom_schema.normalize_lcsc_code(tmpl.lab_lcsc_code)
                if not code:
                    continue
                if sets > 0:
                    required_by_code[code] = (
                        required_by_code.get(code, 0.0)
                        + line.qty_per_set * sets * multiplier
                    )
                if tmpl and code not in preferred_tmpl_by_code:
                    preferred_tmpl_by_code[code] = tmpl

        issue_lines = self.env['lab.issue.line'].sudo().search([
            ('project_id', '=', project.id),
            ('company_id', '=', company.id),
            ('outstanding_quantity', '>', 0),
        ], order='id')
        occupied_by_tmpl = {}
        for line in issue_lines:
            if line.product_tmpl_id:
                tid = line.product_tmpl_id.id
                occupied_by_tmpl[tid] = (
                    occupied_by_tmpl.get(tid, 0.0) + line.outstanding_quantity
                )

        templates_by_code = {}
        all_templates = self.env['product.template']
        for code in codes:
            candidates = self.lab_candidate_templates(code)
            templates_by_code[code] = candidates
            all_templates |= candidates

        bags_by_tmpl = {}
        quant_avail = {}
        quant_on_hand = {}
        allowed_locations = set()
        if all_templates:
            bags = self.env['lab.bag'].sudo().search([
                ('company_id', '=', company.id),
                ('product_tmpl_id', 'in', all_templates.ids),
                ('location_id.usage', '=', 'internal'),
                ('location_id.active', '=', True),
                ('lot_id', '!=', False),
            ], order='id')
            if bags:
                allowed_locations = set(self.env['stock.location'].search([
                    ('id', 'in', list(set(bags.mapped('location_id').ids))),
                    ('usage', '=', 'internal'),
                ]).ids)
            if allowed_locations:
                allowed_bags = bags.filtered(
                    lambda b: b.location_id.id in allowed_locations)
                for bag in allowed_bags:
                    bags_by_tmpl.setdefault(bag.product_tmpl_id.id, []).append(bag)
                quants = self.env['stock.quant'].sudo().search([
                    ('product_id', 'in', list(set(allowed_bags.mapped('product_id').ids))),
                    ('lot_id', 'in', list(set(allowed_bags.mapped('lot_id').ids))),
                    ('location_id', 'in', list(allowed_locations)),
                    ('location_id.usage', '=', 'internal'),
                ])
                for quant in quants:
                    key = (quant.product_id.id, quant.lot_id.id, quant.location_id.id)
                    quant_on_hand[key] = quant_on_hand.get(key, 0.0) + quant.quantity
                    quant_avail[key] = (
                        quant_avail.get(key, 0.0)
                        + (quant.quantity - quant.reserved_quantity)
                    )

        stock_index = {}
        for code in codes:
            candidates = templates_by_code.get(code)
            seen_keys = set()
            loc_totals = {}
            loc_records = {}
            bag_entries = []
            avail_by_tmpl = {}

            for tmpl in candidates:
                if not (tmpl.is_storable and tmpl.tracking in ('lot', 'serial')):
                    continue
                tmpl_keys = set()
                for bag in bags_by_tmpl.get(tmpl.id, ()):
                    key = (bag.product_id.id, bag.lot_id.id, bag.location_id.id)
                    bag_avail = max(0.0, quant_avail.get(key, 0.0))
                    bag_on_hand = max(0.0, quant_on_hand.get(key, 0.0))
                    if bag_avail > 1e-9 or bag_on_hand > 1e-9:
                        bag_entries.append({
                            'bag_id': bag.id,
                            'trace_code': bag.trace_code,
                            'qty': round(bag_avail, 6),
                            'location_code': bag.location_id.lab_code or None,
                        })
                    if key not in seen_keys:
                        seen_keys.add(key)
                        loc_id = bag.location_id.id
                        loc_records[loc_id] = bag.location_id
                        loc_totals[loc_id] = loc_totals.get(loc_id, 0.0) + bag_avail
                    if key not in tmpl_keys:
                        tmpl_keys.add(key)
                        avail_by_tmpl[tmpl.id] = (
                            avail_by_tmpl.get(tmpl.id, 0.0) + bag_avail
                        )

            available_qty = sum(max(0.0, quant_avail.get(k, 0.0)) for k in seen_keys)
            on_hand_qty = sum(max(0.0, quant_on_hand.get(k, 0.0)) for k in seen_keys)

            primary_loc = None
            positive_locs = [
                (qty, -lid, loc_records[lid])
                for lid, qty in loc_totals.items()
                if qty > 1e-9
            ]
            if positive_locs:
                positive_locs.sort(reverse=True)
                primary_loc = positive_locs[0][2]

            primary_tmpl = preferred_tmpl_by_code.get(code)
            if not primary_tmpl or primary_tmpl not in candidates:
                if candidates:
                    primary_tmpl = max(
                        candidates,
                        key=lambda t: (avail_by_tmpl.get(t.id, 0.0), -t.id),
                    )
                else:
                    primary_tmpl = None

            occupied_qty = sum(
                occupied_by_tmpl.get(t.id, 0.0) for t in candidates
            ) if candidates else 0.0
            required_qty = required_by_code.get(code, 0.0)
            shortage_qty = max(0.0, required_qty - occupied_qty)

            stock_index[code] = {
                'lcsc_code': code,
                'item_key': (
                    self.lab_item_key_for_template(primary_tmpl)
                    if primary_tmpl else 'lcsc:%s' % code
                ),
                'name': primary_tmpl.name if primary_tmpl else None,
                'product_id': (
                    (primary_tmpl.product_variant_id.id or None)
                    if primary_tmpl else None
                ),
                'available_qty': round(available_qty, 6),
                'on_hand_qty': round(on_hand_qty, 6),
                'primary_location_code': (
                    (primary_loc.lab_code or None) if primary_loc else None
                ),
                'primary_location_name': (
                    (primary_loc.display_name or primary_loc.name or None)
                    if primary_loc else None
                ),
                'bags': bag_entries,
                'occupied_qty': round(occupied_qty, 6),
                'shortage_qty': round(shortage_qty, 6),
            }

        return stock_index

    @api.model
    def lab_project_detail(self, project_id):
        project = self._lab_project_get(project_id)
        boms = self.env['lab.project.bom'].sudo().search(
            [('project_id', '=', project.id)], order='version desc, id desc')
        Requisition = self.env['lab.material.requisition'].sudo()
        base_domain = [('project_id', '=', project.id)]
        by_state = {
            state[0]: Requisition.search_count(base_domain + [('state', '=', state[0])])
            for state in STATE_SELECTION
        }
        latest = boms[:1]
        return {
            'project': project._lab_project_dict(),
            'boards': [board._lab_board_dict() for board in project.board_ids],
            'latest_bom': latest._lab_bom_dict(with_lines=True) if latest else None,
            'bom_versions': [bom._lab_bom_dict() for bom in boms],
            'requisitions_summary': {
                'total': Requisition.search_count(base_domain),
                'by_state': by_state,
            },
        }

    # ==================================================================
    # 物料解析与可用量（预览只读）
    # ==================================================================
    @api.model
    def _lab_project_assert_template_company(self, template):
        if (template and template.company_id
                and template.company_id != self.env.company):
            raise LabApiError.forbidden(
                '物料档案 #%s 属于其他公司，当前账号无权使用' % template.id,
                {'product_template_id': 'wrong_company'})
        return template

    @api.model
    def _lab_project_template_for_id(self, template_id, expected_code=None):
        template = self.env['product.template'].sudo().browse(int(template_id)).exists()
        if not template:
            return self.env['product.template']
        self._lab_project_assert_template_company(template)
        if expected_code:
            actual = project_materials.normalize_catalog_code(template.lab_lcsc_code)
            if actual and actual != expected_code:
                raise LabApiError.validation(
                    '物料档案 #%s 的 C 编号 %s 与本次行要求的 %s 不一致，已拒绝'
                    % (template.id, actual, expected_code),
                    {'product_template_id': 'catalog_mismatch',
                     'expected': expected_code, 'actual': actual})
        return template

    @api.model
    def _lab_project_resolve_row_template(self, row):
        """把一行需求解析成唯一已确认档案；多候选必须用户明确选择。"""
        if row.get('product_template_id'):
            template = self._lab_project_template_for_id(
                row['product_template_id'], row.get('catalog_code'))
            if not template:
                raise LabApiError.not_found(
                    '物料档案 #%s 不存在' % row['product_template_id'],
                    {'product_template_id': 'not_found'})
            return template
        item_key = row.get('item_key') or ''
        if item_key.startswith('lcsc:'):
            code = row.get('catalog_code') or item_key.split(':', 1)[1]
            candidates = self.lab_candidate_templates(code)
            if len(candidates) > 1:
                raise self.lab_ambiguous_material_error(code, candidates)
            if len(candidates) == 1:
                return self._lab_project_assert_template_company(candidates)
            return self.env['product.template']
        return self.env['product.template']

    @api.model
    def _lab_project_template_availability(self, templates):
        """按袋去重后的真实可用量：只算本公司内部、启用库位、有批次的可领实物。"""
        result = {template.id: {'available_qty': 0.0, 'unknown': False}
                  for template in templates}
        if not templates:
            return result
        for template in templates:
            if not (template.is_storable and template.tracking in ('lot', 'serial')):
                result[template.id] = {
                    'available_qty': None, 'unknown': True,
                    'reason': 'not_bag_trackable'}
        try:
            company = self.env.company
            bags = self.env['lab.bag'].sudo().search([
                ('company_id', '=', company.id),
                ('product_tmpl_id', 'in', templates.ids),
                ('location_id.usage', '=', 'internal'),
                ('location_id.active', '=', True),
                ('lot_id', '!=', False),
            ])
            keys_by_template = {}
            products = set()
            lots = set()
            locations = set()
            for bag in bags:
                key = (bag.product_id.id, bag.lot_id.id, bag.location_id.id)
                keys_by_template.setdefault(bag.product_tmpl_id.id, set()).add(key)
                products.add(bag.product_id.id)
                lots.add(bag.lot_id.id)
                locations.add(bag.location_id.id)
            if not keys_by_template:
                return result
            # 记录规则/权限下的库位：无权库位上的实物不得进入可领量（BOM-05）
            allowed_locations = set(self.env['stock.location'].search([
                ('id', 'in', list(locations)),
                ('usage', '=', 'internal'),
            ]).ids)
            if not allowed_locations:
                return result
            quants = self.env['stock.quant'].sudo().search([
                ('product_id', 'in', list(products)),
                ('lot_id', 'in', list(lots)),
                ('location_id', 'in', list(allowed_locations)),
                ('location_id.usage', '=', 'internal'),
            ])
            available = {}
            for quant in quants:
                key = (quant.product_id.id, quant.lot_id.id, quant.location_id.id)
                value = quant.quantity - quant.reserved_quantity
                available[key] = available.get(key, 0.0) + value
            for template_id, keys in keys_by_template.items():
                if result.get(template_id, {}).get('unknown'):
                    continue
                allowed_keys = {key for key in keys
                                if key[2] in allowed_locations}
                total = sum(max(0.0, available.get(key, 0.0))
                            for key in allowed_keys)
                result[template_id] = {
                    'available_qty': round(total, 6), 'unknown': False}
            return result
        except Exception:  # noqa: BLE001 - 读取失败必须显示「无法确认」
            _logger.exception('lab_workflow 项目用料读取可用库存失败')
            return {
                template.id: {'available_qty': None, 'unknown': True,
                              'reason': 'inventory_read_failed'}
                for template in templates
            }

    @api.model
    def _lab_project_requirement_availability(self, requirements):
        availability = {}
        template_by_key = {}
        templates = self.env['product.template']
        for requirement in requirements:
            key = requirement['key']
            template = self.env['product.template']
            if requirement.get('product_template_id'):
                template = self._lab_project_template_for_id(
                    requirement['product_template_id'],
                    requirement.get('catalog_code'))
                if not template:
                    availability[key] = {
                        'confirmed': False, 'unknown': True,
                        'reason': 'template_not_found'}
                    continue
            elif str(requirement.get('item_key') or '').startswith('lcsc:'):
                code = (requirement.get('catalog_code')
                        or requirement['item_key'].split(':', 1)[1])
                candidates = self.lab_candidate_templates(code)
                if len(candidates) > 1:
                    raise self.lab_ambiguous_material_error(code, candidates)
                if len(candidates) == 1:
                    template = self._lab_project_assert_template_company(candidates)
                else:
                    availability[key] = {
                        'confirmed': False, 'unknown': True,
                        'reason': 'not_bound'}
                    continue
            else:
                availability[key] = {
                    'confirmed': False, 'unknown': True,
                    'reason': 'unconfirmed'}
                continue
            template_by_key[key] = template
            templates |= template
        if not templates:
            return availability
        by_template = self._lab_project_template_availability(templates)
        for key, template in template_by_key.items():
            info = by_template.get(template.id) or {
                'available_qty': None, 'unknown': True,
                'reason': 'inventory_unknown'}
            availability[key] = {
                'confirmed': not info.get('unknown'),
                'available_qty': info.get('available_qty'),
                'unknown': bool(info.get('unknown')),
                'reason': info.get('reason'),
            }
        return availability

    @api.model
    def lab_project_occupancy(self, project_id):
        """当前项目物料占用：所有来源的未归还领用，整袋按实际出库量计入。"""
        project = self._lab_project_get(project_id)
        lines = self.env['lab.issue.line'].sudo().search([
            ('project_id', '=', project.id),
            ('company_id', '=', self.env.company.id),
            ('outstanding_quantity', '>', 0),
        ], order='id')
        items = {}
        for line in lines:
            tmpl = line.product_tmpl_id
            key = tmpl.id or 0
            row = items.setdefault(key, {
                'product_template_id': tmpl.id or None,
                'item_key': self.lab_item_key_for_template(tmpl) if tmpl else None,
                'name': tmpl.name if tmpl else None,
                'sn': tmpl.lab_sn if tmpl else None,
                'catalog_code': tmpl.lab_lcsc_code if tmpl else None,
                'outstanding_quantity': 0.0,
                'bags': [],
            })
            row['outstanding_quantity'] += line.outstanding_quantity
            row['bags'].append({
                'issue_line_id': line.id,
                'bag_id': line.bag_id.id,
                'trace_code': line.bag_id.trace_code,
                'quantity': line.outstanding_quantity,
            })
        rows = sorted(items.values(), key=lambda row: (row['item_key'] or ''))
        return {
            'project_id': project.id,
            'project_name': project.name,
            'planned_sets': project.planned_sets,
            'items': rows,
            'total_outstanding': sum(row['outstanding_quantity'] for row in rows),
        }

    @api.model
    def lab_project_shortage(self, project_id):
        """项目缺料：各子板最新 BOM × 计划套数 × 子板倍率 − 未归还占用 + 四桶归因。"""
        project = self._lab_project_get(project_id)
        Bom = self.env['lab.project.bom'].sudo()
        board_boms = []
        for board in project.board_ids.sorted(lambda row: (row.sequence, row.id)):
            bom = Bom.search([
                ('project_id', '=', project.id),
                ('board_id', '=', board.id),
            ], order='version desc, id desc', limit=1)
            if bom:
                board_boms.append((board, bom))
        if not board_boms:
            # 兼容尚未分子板的旧项目：项目级 BOM 视为 1 块板、倍率 1。
            legacy = Bom.search([
                ('project_id', '=', project.id),
                ('board_id', '=', False),
            ], order='version desc, id desc', limit=1)
            if legacy:
                board_boms.append((None, legacy))
        occupancy_by_key = {
            'lab:%d' % row['product_template_id']: row['outstanding_quantity']
            for row in self.lab_project_occupancy(project.id)['items']
            if row['product_template_id']
        }
        sets = project.planned_sets or 0
        required = {}
        boms = []
        all_templates = self.env['product.template']
        codes_to_lookup = set()
        if sets > 0:
            for board, bom in board_boms:
                multiplier = board.multiplier if board else 1
                boms.append({
                    'bom_id': bom.id,
                    'bom_version': bom.version,
                    'board_id': board.id if board else None,
                    'board_name': board.name if board else None,
                    'multiplier': multiplier,
                })
                for line in bom.line_ids:
                    tmpl = line.selected_template_id or line.product_tmpl_id
                    if tmpl:
                        all_templates |= tmpl
                    code = project_materials.normalize_catalog_code(line.catalog_code)
                    if not code and str(line.item_key or '').startswith('lcsc:'):
                        code = project_materials.normalize_catalog_code(
                            line.item_key.split(':', 1)[1])
                    if not code and tmpl and tmpl.lab_lcsc_code:
                        code = project_materials.normalize_catalog_code(tmpl.lab_lcsc_code)
                    if code:
                        codes_to_lookup.add(code)

                    try:
                        alternates = project_materials.parse_alternates(
                            line.alternate_codes_json)
                    except project_materials.MaterialError:
                        alternates = []
                    is_self_supplied = bool(line.is_self_supplied)
                    if not is_self_supplied:
                        for alt in alternates:
                            codes_to_lookup.add(alt['lcsc_code'])

                    base_key = tmpl.id if tmpl else 'key:%s' % line.item_key
                    alt_sig = json.dumps(
                        alternates, ensure_ascii=False, sort_keys=True,
                        separators=(',', ':'))
                    group_key = (base_key, is_self_supplied, alt_sig)
                    row = required.setdefault(group_key, {
                        'bom_line_id': line.id,
                        'bom_line_ids': [],
                        'product_template_id': tmpl.id if tmpl else None,
                        'item_key': (
                            self.lab_item_key_for_template(tmpl)
                            if tmpl else line.item_key
                        ),
                        'catalog_code': code,
                        'name': (tmpl.name if tmpl else line.name) or None,
                        'sn': (tmpl.lab_sn if tmpl else None),
                        'is_self_supplied': is_self_supplied,
                        'alternates': alternates,
                        'required_qty': 0.0,
                    })
                    row['bom_line_ids'].append(line.id)
                    row['required_qty'] += line.qty_per_set * sets * multiplier

        candidates_by_code = {}
        for code in sorted(codes_to_lookup):
            candidates = self.lab_candidate_templates(code)
            candidates_by_code[code] = candidates
            all_templates |= candidates

        avail_by_tmpl = (
            self._lab_project_template_availability(all_templates)
            if all_templates else {}
        )
        stock_by_key = {}
        for tmpl in all_templates:
            info = avail_by_tmpl.get(tmpl.id) or {}
            if not info.get('unknown') and info.get('available_qty') is not None:
                stock_by_key['lab:%d' % tmpl.id] = max(0.0, float(info['available_qty']))
        stock_by_code = {}
        for code, candidates in candidates_by_code.items():
            total = 0.0
            for tmpl in candidates:
                info = avail_by_tmpl.get(tmpl.id) or {}
                if not info.get('unknown') and info.get('available_qty') is not None:
                    total += max(0.0, float(info['available_qty']))
            stock_by_code[code] = round(total, 6)

        eval_res = project_materials.evaluate_bom_buckets(
            list(required.values()),
            stock_by_code=stock_by_code,
            stock_by_key=stock_by_key,
            occupancy_by_key=occupancy_by_key,
        )
        items = []
        for row in eval_res['items']:
            req_qty = float(row['required_quantity'] or 0.0)
            issued_qty = float(row['occupied_quantity'] or 0.0)
            legacy_shortage = (
                0.0 if row['is_self_supplied']
                else max(0.0, round(req_qty - issued_qty, 6))
            )
            items.append({
                'bom_line_id': row['bom_line_id'],
                'bom_line_ids': row['bom_line_ids'],
                'product_template_id': row['product_template_id'],
                'item_key': row['item_key'],
                'catalog_code': row.get('catalog_code'),
                'name': row['name'],
                'sn': row['sn'],
                'required_quantity': req_qty,
                'issued_quantity': issued_qty,
                'shortage_quantity': legacy_shortage,
                'available_quantity': row['available_quantity'],
                'warehouse_shortage_quantity': row['warehouse_shortage_quantity'],
                'is_self_supplied': row['is_self_supplied'],
                'alternates': row['alternates'],
                'bucket': row['bucket'],
                'alternate_used': row['alternate_used'],
            })
        items.sort(key=lambda row: (row['item_key'] or '', row['bom_line_id'] or 0))
        missing_boards = [
            board.name for board in project.board_ids
            if board.active and not Bom.search_count([
                ('project_id', '=', project.id), ('board_id', '=', board.id)])
        ]
        return {
            'project_id': project.id,
            'project_name': project.name,
            'planned_sets': sets,
            'boms': boms,
            'missing_bom_boards': missing_boards,
            'items': items,
            'total_shortage': sum(row['shortage_quantity'] for row in items),
            'warehouse_shortage_total': eval_res['warehouse_shortage_total'],
            'bucket_counts': eval_res['bucket_counts'],
            'readiness_denominator': eval_res['readiness_denominator'],
            'readiness_satisfied': eval_res['readiness_satisfied'],
            'readiness_ratio': eval_res['readiness_ratio'],
        }

    @api.model
    @internal_only
    def lab_bom_line_update(self, params):
        """切换 BOM 行的自备件标记（is_self_supplied）或绑定/解绑替代料。"""
        params = params or {}
        line_id = self.lab_int(
            params.get('bom_line_id'), 'bom_line_id', minimum=1, required=True)
        line = self.env['lab.project.bom.line'].sudo().browse(line_id).exists()
        if not line:
            raise LabApiError.not_found(
                'BOM 行不存在或无权访问：%s' % (params.get('bom_line_id'),),
                {'bom_line_id': 'not_found'})

        project = self._lab_project_get(line.bom_id.project_id.id)
        if params.get('project_id') not in (None, '', False):
            req_project = self._lab_project_get(params.get('project_id'))
            if req_project.id != project.id:
                raise LabApiError.not_found(
                    'BOM 行不属于该项目：%s' % (params.get('bom_line_id'),),
                    {'bom_line_id': 'not_found'})

        has_self = 'is_self_supplied' in params
        has_alts = 'alternates' in params
        has_add = 'add_alternate' in params
        has_rem = 'remove_alternate_code' in params
        if not (has_self or has_alts or has_add or has_rem):
            raise LabApiError.validation(
                '请提供要更新的字段（is_self_supplied 或 alternates）。',
                {'params': 'empty'})

        vals = {}
        if has_self:
            raw_flag = params.get('is_self_supplied')
            if isinstance(raw_flag, bool):
                vals['is_self_supplied'] = raw_flag
            elif raw_flag in (0, 1):
                vals['is_self_supplied'] = bool(raw_flag)
            else:
                raise LabApiError.validation(
                    'is_self_supplied 必须是布尔值',
                    {'is_self_supplied': 'invalid'})

        try:
            if has_alts:
                vals['alternate_codes_json'] = project_materials.serialize_alternates(
                    params.get('alternates'))
            elif has_add or has_rem:
                current = project_materials.parse_alternates(line.alternate_codes_json)
                if has_rem:
                    rem_code = project_materials.normalize_catalog_code(
                        params.get('remove_alternate_code'))
                    if not rem_code:
                        raise LabApiError.validation(
                            'remove_alternate_code 无效',
                            {'remove_alternate_code': 'invalid'})
                    current = [a for a in current if a['lcsc_code'] != rem_code]
                if has_add:
                    added = project_materials.parse_alternates([params.get('add_alternate')])
                    if added:
                        entry = added[0]
                        current = [
                            a for a in current if a['lcsc_code'] != entry['lcsc_code']
                        ] + [entry]
                vals['alternate_codes_json'] = project_materials.serialize_alternates(current)
        except project_materials.MaterialError as error:
            raise self._lab_project_material_error(error)

        with self.lab_savepoint():
            line.sudo().write(vals)

        result = line._lab_bom_line_dict()
        result['project_id'] = project.id
        result['bom_id'] = line.bom_id.id
        return result

    @api.model
    def lab_requisition_preview(self, params):
        params = params or {}
        project = self._lab_project_get(params.get('project_id'))
        try:
            sets = project_materials.parse_sets(params.get('sets'))
            # 预览允许空 BOM：返回 can_build_sets=0，而不是“无限套”或报错
            parsed = project_materials.parse_rows(params.get('rows'), required=False)
        except project_materials.MaterialError as error:
            raise self._lab_project_material_error(error)
        # 先把可唯一确认的行解析成实际档案，再归组：显式选择与自动唯一匹配
        # 若指向同一 SN，需求必须合并（否则可配套数会被高估）。
        resolved_rows = []
        for row in parsed:
            template = self._lab_project_resolve_row_template(row)
            row = dict(row)
            if template:
                row['product_template_id'] = template.id
            resolved_rows.append(row)
        requirements = project_materials.aggregate_requirements(resolved_rows, sets)
        availability = self._lab_project_requirement_availability(requirements)
        data = project_materials.evaluate_requirements(requirements, availability)
        data.update({
            'project_id': project.id,
            'project_name': project.name,
            'computed_at': fields.Datetime.to_string(fields.Datetime.now()),
        })
        return data

    # ==================================================================
    # 提交
    # ==================================================================
    @api.model
    @internal_only
    def lab_requisition_submit(self, params):
        request_key = self.lab_request_key(params)
        return self.lab_run_with_concurrency_retry(
            lambda: self._lab_requisition_submit_once(params, request_key))

    def _lab_requisition_submit_once(self, params, request_key):
        log, replay = self.lab_begin_request(
            request_key, SUBMIT_METHOD, params, 'lab.material.requisition')
        if replay:
            replay = dict(replay or {})
            replay['replayed'] = True
            return replay
        try:
            with self.lab_savepoint():
                parsed, sets, source, source_ref, snapshot = \
                    self._lab_project_parse_submit(params)
                project = self._lab_project_submit_project(params)
                board = self._lab_project_submit_board(project, params)
                borrower = self._lab_project_submit_borrower(
                    params.get('borrower_id'))
                bom, reused = self._lab_project_bom_for_snapshot(
                    project, parsed, source, source_ref, snapshot, board)
                requisition = self._lab_project_create_requisition(
                    project, bom, sets, borrower, request_key,
                    params.get('note'), board)
                data = requisition._lab_requisition_dict(with_lines=True)
                data['bom_reused'] = reused
                self.lab_finish_request(log, data)
                return data
        except LabApiError as error:
            self.lab_fail_request(log, error)
            raise
        except (LabConcurrencyRetry,) + PG_CONCURRENCY_ERRORS:
            raise
        except Exception as exc:  # noqa: BLE001 - 对外只给关联编号
            wrapped = _internal_error('提交项目用料单', exc)
            self.lab_fail_request(log, wrapped)
            raise wrapped

    @api.model
    def _lab_project_parse_submit(self, params):
        try:
            parsed = project_materials.parse_rows(params.get('rows'), required=True)
            sets = project_materials.parse_sets(params.get('sets'))
            source = project_materials.normalize_source(params.get('source'))
            source_ref = project_materials.normalize_text(
                params.get('source_ref'), 'source_ref', 200)
            # Client hashes are hints only. Reuse is keyed by the server's
            # canonical hash over every normalized row field; never trust a
            # client-supplied hash to select an older BOM snapshot.
            snapshot = project_materials.snapshot_hash(
                params.get('rows'), source, source_ref)
        except project_materials.MaterialError as error:
            raise self._lab_project_material_error(error)
        return parsed, sets, source, source_ref, snapshot

    @api.model
    def _lab_project_submit_project(self, params):
        project_id = params.get('project_id')
        if project_id not in (None, '', False):
            return self._lab_project_get(project_id)
        try:
            name = project_materials.normalize_text(
                params.get('project_name'), 'project_name', 200, required=True)
        except project_materials.MaterialError as error:
            raise self._lab_project_material_error(error)
        domain = self._lab_project_visible_domain() + [
            ('name', '=', name), ('active', '=', True)]
        projects = self.env['lab.project'].sudo().search(domain)
        if len(projects) == 1:
            return projects
        if len(projects) > 1:
            raise LabApiError.validation(
                '存在 %d 个同名可见项目「%s」，请传 project_id 明确选择'
                % (len(projects), name), {'project_id': 'ambiguous'})
        return self.env['lab.project'].sudo().create({
            'name': name,
            'owner_id': self.env.uid,
            'member_ids': [(6, 0, [self.env.uid])],
            'company_id': self.env.company.id,
        })

    @api.model
    def _lab_project_submit_board(self, project, params):
        board_id = params.get('board_id')
        if board_id in (None, '', False):
            return None
        bid = self.lab_int(board_id, 'board_id', minimum=1)
        board = self.env['lab.project.board'].sudo().browse(bid).exists()
        if not board or board.project_id.id != project.id:
            raise LabApiError.not_found('项目子板不存在或不属于该项目',
                                        {'board_id': 'not_found'})
        if not board.active:
            raise LabApiError.precondition('项目子板已停用，不能提交',
                                           {'board_id': 'inactive'})
        return board

    @api.model
    def _lab_project_submit_borrower(self, borrower_id):
        if borrower_id in (None, '', False):
            borrower = self.env.user
        else:
            resolved = self.lab_int(borrower_id, 'borrower_id', minimum=1)
            borrower = (self.env.user if resolved == self.env.uid
                        else self.lab_check_borrower(resolved))
        if not borrower.active:
            raise LabApiError.validation('领用人账号已停用，不能领料',
                                         {'borrower_id': 'inactive'})
        if borrower.share:
            raise LabApiError.validation('领用人不能是门户用户',
                                         {'borrower_id': 'portal_user'})
        return borrower

    @api.model
    def _lab_project_bom_for_snapshot(self, project, parsed, source, source_ref,
                                      snapshot, board=None):
        Bom = self.env['lab.project.bom'].sudo()
        # Resolve and validate every row BEFORE any snapshot reuse. Ambiguous
        # C codes must fail even when the same visible fields already exist.
        resolved = []
        for row in parsed:
            template = self._lab_project_resolve_row_template(row)
            resolved.append((row, template))

        canonical_rows = []
        for row, template in resolved:
            item = dict(row)
            if template and not item.get('product_template_id'):
                item['product_template_id'] = template.id
            canonical_rows.append(item)
        snapshot = project_materials.snapshot_hash(
            canonical_rows, source, source_ref)

        existing = Bom.search([
            ('project_id', '=', project.id),
            ('board_id', '=', board.id if board else False),
            ('snapshot_hash', '=', snapshot),
        ], limit=1)
        if existing:
            return existing, True

        # 同项目并发提交：项目行作为短临界区锁，版本唯一约束兜底
        self.lab_sql_lock('lab_project', 'id = %s', (project.id,))
        existing = Bom.search([
            ('project_id', '=', project.id),
            ('board_id', '=', board.id if board else False),
            ('snapshot_hash', '=', snapshot),
        ], limit=1)
        if existing:
            return existing, True

        version = self._lab_project_next_bom_version(project)
        line_vals = []
        for index, (row, template) in enumerate(resolved, start=1):
            line_vals.append((0, 0, {
                'sequence': index * 10,
                'item_key': row['item_key'],
                'catalog_code': row.get('catalog_code') or False,
                'product_tmpl_id': template.id if template else False,
                'selected_template_id': (template.id
                                         if template and row.get('product_template_id')
                                         else False),
                'name': row.get('name') or False,
                'mpn': row.get('mpn') or False,
                'package': row.get('package') or False,
                'designators': row.get('designators') or False,
                'qty_per_set': float(row['qty_per_set']),
                'source_row': row.get('source_row') or False,
                'substitute_note': row.get('substitute_note') or False,
                'is_self_supplied': bool(row.get('is_self_supplied')),
                'alternate_codes_json': project_materials.serialize_alternates(
                    row.get('alternates')),
            }))
        try:
            bom = Bom.create({
                'project_id': project.id,
                'board_id': board.id if board else False,
                'version': version,
                'source': source,
                'source_ref': source_ref or False,
                'snapshot_hash': snapshot,
                'state': 'confirmed',
                'created_by': self.env.uid,
                'confirmed_at': fields.Datetime.now(),
                'line_ids': line_vals,
            })
        except pg_errors.UniqueViolation:
            # RR 快照看不到并发事务刚提交的版本：整事务回滚后重试
            raise LabConcurrencyRetry('BOM 版本并发冲突，整事务重试')
        return bom, False

    @api.model
    def _lab_project_next_bom_version(self, project):
        self.env.cr.execute(
            'SELECT COALESCE(MAX(version), 0) FROM lab_project_bom '
            'WHERE project_id = %s', (project.id,))
        return int(self.env.cr.fetchone()[0]) + 1

    @api.model
    @api.model
    def _lab_project_create_shortage_requisition(self, project, board, bom,
                                                 items, request_key, note=None):
        """整项目出库未覆盖部分：按子板 BOM 生成缺料单（kind=shortage）。"""
        if not items:
            return None
        lines = []
        for item in items:
            quantity = float(item['shortage_quantity'])
            if quantity <= 0:
                continue
            lines.append((0, 0, {
                'bom_line_id': item.get('bom_line_id') or False,
                'item_key': item['item_key'],
                'catalog_code': item.get('catalog_code') or False,
                'product_tmpl_id': item.get('product_template_id') or False,
                'name': item.get('name') or False,
                'qty_required': quantity,
                'state': 'pending',
            }))
        if not lines:
            return None
        return self.env['lab.material.requisition'].sudo().create({
            'project_id': project.id,
            'board_id': board.id if board else False,
            'bom_id': bom.id,
            'sets': 1,
            'kind': 'shortage',
            'submitted_by': self.env.uid,
            'borrower_id': self.env.uid,
            'company_id': self.env.company.id,
            'request_key': request_key,
            'state': 'submitted',
            'note': note or False,
            'line_ids': lines,
        })

    def _lab_project_create_requisition(self, project, bom, sets, borrower,
                                        request_key, note, board=None):
        try:
            note_text = project_materials.normalize_text(note, 'note', 2000)
        except project_materials.MaterialError as error:
            raise self._lab_project_material_error(error)
        lines = []
        for bom_line in bom.line_ids.sorted(lambda line: (line.sequence, line.id)):
            qty_per_set = project_materials.parse_quantity_per_set(
                bom_line.qty_per_set, 'qty_per_set')
            qty_required = qty_per_set * Decimal(sets)
            lines.append((0, 0, {
                'bom_line_id': bom_line.id,
                'item_key': bom_line.item_key,
                'catalog_code': bom_line.catalog_code or False,
                'product_tmpl_id': bom_line.product_tmpl_id.id or False,
                'name': bom_line.name or False,
                'mpn': bom_line.mpn or False,
                'package': bom_line.package or False,
                'designators': bom_line.designators or False,
                'source_row': bom_line.source_row or False,
                'substitute_note': bom_line.substitute_note or False,
                'qty_required': float(qty_required),
                'state': 'pending',
            }))
        return self.env['lab.material.requisition'].sudo().create({
            'project_id': project.id,
            'board_id': board.id if board else False,
            'bom_id': bom.id,
            'sets': sets,
            'submitted_by': self.env.uid,
            'borrower_id': borrower.id,
            'company_id': self.env.company.id,
            'request_key': request_key,
            'state': 'submitted',
            'note': note_text or False,
            'line_ids': lines,
        })

    # ==================================================================
    # 发料（调用现有 lab_issue 库存事务）
    # ==================================================================
    @api.model
    @internal_only
    def lab_requisition_issue(self, params):
        self._lab_project_require_manager('按用料单发料')
        request_key = self.lab_request_key(params)
        return self.lab_run_with_concurrency_retry(
            lambda: self._lab_requisition_issue_once(params, request_key))

    def _lab_requisition_issue_once(self, params, request_key):
        log, replay = self.lab_begin_request(
            request_key, 'requisitions.issue', params, 'lab.material.requisition')
        if replay:
            # 首次执行保存的是 replayed=False；回放命中时补回真实标记。
            replay = dict(replay or {})
            replay['replayed'] = True
            return replay
        try:
            with self.lab_savepoint():
                requisition = self._lab_project_requisition_get(
                    params.get('requisition_id'))
                if requisition.state in ('cancelled', 'done'):
                    raise LabApiError.precondition(
                        '用料单 %s 当前状态是 %s，不能继续发料'
                        % (requisition.name, requisition.state),
                        {'requisition_id': 'not_issuable'})
                entries = params.get('lines')
                if not isinstance(entries, list) or not entries:
                    raise LabApiError.validation('发料明细不能为空',
                                                 {'lines': 'required'})
                if len(entries) > 100:
                    raise LabApiError.validation('一次最多发 100 条明细',
                                                 {'lines': 'too_many'})
                req_ids, bag_ids, parsed = [], [], []
                for entry in entries:
                    if not isinstance(entry, dict):
                        raise LabApiError.validation('发料明细格式错误',
                                                     {'lines': 'invalid'})
                    req_id = self.lab_int(entry.get('requisition_line_id'),
                                          'requisition_line_id', minimum=1)
                    bag_id = self.lab_int(entry.get('bag_id'), 'bag_id', minimum=1)
                    if bag_id in bag_ids or req_id in req_ids:
                        raise LabApiError.validation(
                            '同一袋或同一用料行不能在一次发料中重复出现',
                            {'lines': 'duplicate'})
                    req_ids.append(req_id)
                    bag_ids.append(bag_id)
                    parsed.append((req_id, bag_id, entry.get('quantity'),
                                   bool(entry.get('whole_bag'))))
                self.lab_sql_lock('lab_material_requisition', 'id = %s',
                                  (requisition.id,))
                self.lab_sql_lock('lab_material_requisition_line', 'id IN %s',
                                  (tuple(sorted(req_ids)),))
                ReqLine = self.env['lab.material.requisition.line'].sudo().browse(
                    sorted(req_ids)).exists()
                if len(ReqLine) != len(req_ids):
                    raise LabApiError.not_found('用料行不存在或无权访问',
                                                {'lines': 'not_found'})
                Bags = self.env['lab.bag'].sudo().browse(sorted(bag_ids)).exists()
                if len(Bags) != len(bag_ids):
                    raise LabApiError.not_found('实物袋不存在或无权访问',
                                                {'lines': 'bag_not_found'})
                issue_lines, mapped = [], {}
                for req_id, bag_id, raw_qty, whole in parsed:
                    line = ReqLine.filtered(lambda row: row.id == req_id)
                    bag = Bags.filtered(lambda row: row.id == bag_id)
                    if line.requisition_id.id != requisition.id:
                        raise LabApiError.not_found('用料行不属于该用料单',
                                                    {'lines': 'not_in_requisition'})
                    if not line.product_tmpl_id or bag.product_tmpl_id.id != line.product_tmpl_id.id:
                        raise LabApiError.validation(
                            '袋 %s 的物料与用料行选定档案不一致，请重新选袋'
                            % bag.trace_code, {'lines': 'wrong_material'})
                    if bag.company_id != self.env.company:
                        raise LabApiError.forbidden('袋属于其他公司，不能发料',
                                                    {'lines': 'wrong_company'})
                    if line.state in ('cancelled', 'done'):
                        raise LabApiError.precondition(
                            '用料行 %s 已完成或已取消' % line.item_key,
                            {'lines': 'line_closed'})
                    remaining = (line.qty_required - line.qty_issued
                                 - line.qty_cancelled)
                    available = self.lab_live_bag_quantity(bag)['available_quantity']
                    if whole:
                        # 整袋发料：数量由服务端按锁后实时可用量决定。
                        if available <= 0:
                            raise LabApiError.precondition(
                                '袋 %s 实时可用为 0，不能整袋发料'
                                % bag.trace_code, {'lines': 'insufficient_stock'})
                        quantity = self.lab_check_quantity(bag.product_id, available)
                    else:
                        quantity = self.lab_check_quantity(bag.product_id, raw_qty)
                        if quantity - remaining > 1e-9:
                            # 整袋交付：允许一次领走整袋，但数量必须正好等于该袋
                            # 当前全部可用量；任意超过未发量的部分数量仍然拒绝。
                            if abs(quantity - available) > 1e-9:
                                raise LabApiError.precondition(
                                    '用料行 %s 未发数量只有 %s；只允许按整袋可用量 %s '
                                    '一次交付，不能发 %s'
                                    % (line.item_key, remaining, available, quantity),
                                    {'lines': 'exceeds_remaining'})
                    entry_line = {'bag_id': bag.id, 'quantity': quantity}
                    if whole:
                        entry_line['whole_bag'] = True
                    issue_lines.append(entry_line)
                    mapped[bag.id] = line
                issue_data, replayed = self._lab_issue_once({
                    # 外层 requisitions.issue 与内层 inventory.issue 各有自己的
                    # 请求日志；同一 (key,user,company) 不能记两种接口，故派生内层键。
                    'request_key': _inner_issue_key(request_key),
                    'borrower_id': requisition.borrower_id.id,
                    'project': requisition.name,
                    'note': params.get('note') or '',
                    'lines': issue_lines,
                })
                for row in issue_data.get('lines') or []:
                    line = mapped.get(row.get('bag_id'))
                    if line:
                        line.sudo().write({'issue_line_ids': [(4, row['issue_line_id'])]})
                all_closed = True
                any_issued = False
                for line in requisition.line_ids:
                    issued = sum(line.issue_line_ids.mapped('quantity'))
                    remaining = line.qty_required - line.qty_cancelled
                    if issued + 1e-9 >= remaining:
                        status = 'done'
                    elif issued > 1e-9:
                        status = 'partial'
                    elif line.qty_cancelled > 1e-9:
                        status = 'cancelled'
                    else:
                        status = 'pending'
                    line.sudo().write({'qty_issued': issued, 'state': status})
                    if status not in ('done', 'cancelled'):
                        all_closed = False
                    any_issued = any_issued or issued > 1e-9
                requisition.sudo().write({
                    'state': ('done' if all_closed else
                              ('partial' if any_issued else 'processing'))
                })
                data = requisition._lab_requisition_dict(with_lines=True)
                data['issue'] = issue_data
                data['replayed'] = bool(replayed)
                self.lab_finish_request(log, data)
                return data
        except LabApiError as error:
            if log:
                self.lab_fail_request(log, error)
            raise
        except (LabConcurrencyRetry,) + PG_CONCURRENCY_ERRORS:
            raise
        except Exception as exc:  # noqa: BLE001
            wrapped = _internal_error('按用料单发料', exc)
            if log:
                self.lab_fail_request(log, wrapped)
            raise wrapped

    # ==================================================================
    # 查询：我的 / 管理员队列 / 详情
    # ==================================================================
    @api.model
    def _lab_project_requisition_page(self, domain, cursor=None, limit=None):
        cursor_id, page_limit = self._lab_project_page(cursor, limit,
                                                       default=50, maximum=200)
        domain = list(domain)
        if cursor_id is not None:
            domain.append(('id', '<', int(cursor_id)))
        records = self.env['lab.material.requisition'].sudo().search(
            domain, limit=page_limit + 1, order='id desc')
        has_more = len(records) > page_limit
        page = records[:page_limit]
        return {
            'requisitions': [record._lab_requisition_dict() for record in page],
            'next_cursor': str(page[-1].id) if has_more and page else None,
        }

    @api.model
    def _lab_project_state_counts(self, base_domain):
        Requisition = self.env['lab.material.requisition'].sudo()
        return {
            state[0]: Requisition.search_count(
                list(base_domain) + [('state', '=', state[0])])
            for state in STATE_SELECTION
        }

    @api.model
    def lab_requisitions_mine(self, state=None, cursor=None, limit=None):
        state_value = self._lab_project_state(state)
        uid = self.env.uid
        base_domain = [
            ('company_id', '=', self.env.company.id),
            '|', ('submitted_by', '=', uid), ('borrower_id', '=', uid),
        ]
        counts = self._lab_project_state_counts(base_domain)
        domain = list(base_domain)
        if state_value:
            domain.append(('state', '=', state_value))
        data = self._lab_project_requisition_page(domain, cursor, limit)
        data['state_counts'] = counts
        return data

    @api.model
    def lab_requisitions_list(self, state=None, cursor=None, limit=None):
        self._lab_project_require_manager('查看本公司用料单队列')
        state_value = self._lab_project_state(state)
        base_domain = [('company_id', '=', self.env.company.id)]
        counts = self._lab_project_state_counts(base_domain)
        domain = list(base_domain)
        if state_value:
            domain.append(('state', '=', state_value))
        data = self._lab_project_requisition_page(domain, cursor, limit)
        data['state_counts'] = counts
        return data

    @api.model
    def _lab_project_requisition_get(self, requisition_id):
        try:
            rid = self.lab_int(requisition_id, 'requisition_id', minimum=1,
                               required=True)
        except LabApiError:
            raise
        requisition = self.env['lab.material.requisition'].sudo().browse(rid).exists()
        if not requisition:
            raise LabApiError.not_found('用料单不存在或无权访问：%s'
                                        % (requisition_id,),
                                        {'requisition_id': 'not_found'})
        if not self.env.su and requisition.company_id != self.env.company:
            raise LabApiError.not_found('用料单不存在或无权访问：%s'
                                        % (requisition_id,),
                                        {'requisition_id': 'not_found'})
        uid = self.env.uid
        is_actor = requisition.submitted_by.id == uid
        is_borrower = requisition.borrower_id.id == uid
        if not (self._lab_project_is_manager() or is_borrower or is_actor):
            raise LabApiError.not_found('用料单不存在或无权访问：%s'
                                        % (requisition_id,),
                                        {'requisition_id': 'not_found'})
        return requisition

    @api.model
    def _lab_project_can_cancel(self, requisition):
        if not requisition or requisition.company_id != self.env.company:
            return False
        if requisition.state in ('cancelled', 'done'):
            return False
        outstanding = any(line.qty_required - line.qty_issued - line.qty_cancelled > 1e-9
                          for line in requisition.line_ids)
        if not outstanding:
            return False
        user = self.env.user
        is_operator = user.has_group('lab_workflow.group_lab_operator')
        is_manager = self._lab_project_is_manager()
        if is_manager:
            return True
        return is_operator and requisition.submitted_by.id == self.env.uid

    @api.model
    def lab_requisition_detail(self, requisition_id):
        requisition = self._lab_project_requisition_get(requisition_id)
        data = requisition._lab_requisition_dict(with_lines=True)
        data['can_cancel'] = self._lab_project_can_cancel(requisition)
        data['can_issue'] = (
            requisition.state not in ('cancelled', 'done')
            and self._lab_project_is_manager())
        return data

    # ==================================================================
    # 取消
    # ==================================================================
    @api.model
    @internal_only
    def lab_requisition_cancel(self, params):
        request_key = self.lab_request_key(params)
        return self.lab_run_with_concurrency_retry(
            lambda: self._lab_requisition_cancel_once(params, request_key))

    def _lab_requisition_cancel_once(self, params, request_key):
        log, replay = self.lab_begin_request(
            request_key, CANCEL_METHOD, params, 'lab.material.requisition')
        if replay:
            return replay
        try:
            with self.lab_savepoint():
                requisition = self._lab_project_requisition_get(
                    params.get('requisition_id'))
                if requisition.state in ('cancelled', 'done'):
                    raise LabApiError.precondition(
                        '用料单 %s 当前状态是 %s，不能再次取消'
                        % (requisition.name, requisition.state),
                        {'requisition_id': 'not_cancellable'})
                if not self._lab_project_can_cancel(requisition):
                    outstanding = any(
                        line.qty_required - line.qty_issued - line.qty_cancelled > 1e-9
                        for line in requisition.line_ids)
                    if not outstanding:
                        raise LabApiError.precondition(
                            '用料单 %s 没有未发数量可取消' % requisition.name,
                            {'requisition_id': 'nothing_to_cancel'})
                    raise LabApiError.forbidden(
                        '只有提交该用料单的库存操作员或管理员可以取消',
                        {'requisition_id': 'forbidden'})
                self.lab_sql_lock('lab_material_requisition', 'id = %s',
                                  (requisition.id,))
                any_issued = False
                all_cancelled = True
                for line in requisition.line_ids:
                    remaining = (line.qty_required - line.qty_issued
                                 - line.qty_cancelled)
                    if remaining > 1e-9:
                        new_cancelled = line.qty_cancelled + remaining
                        line.sudo().write({
                            'qty_cancelled': new_cancelled,
                            'state': ('cancelled' if line.qty_issued <= 1e-9
                                      else 'partial'),
                        })
                    if line.qty_issued > 1e-9:
                        any_issued = True
                    if line.qty_cancelled < line.qty_required - 1e-9:
                        all_cancelled = False
                values = {
                    'cancel_request_key': request_key,
                    'cancelled_by': self.env.uid,
                    'cancelled_at': fields.Datetime.now(),
                }
                if all_cancelled and not any_issued:
                    values['state'] = 'cancelled'
                elif any_issued:
                    values['state'] = 'partial'
                requisition.sudo().write(values)
                data = requisition._lab_requisition_dict(with_lines=True)
                self.lab_finish_request(log, data)
                return data
        except LabApiError as error:
            self.lab_fail_request(log, error)
            raise
        except (LabConcurrencyRetry,) + PG_CONCURRENCY_ERRORS:
            raise
        except Exception as exc:  # noqa: BLE001
            wrapped = _internal_error('取消项目用料单', exc)
            self.lab_fail_request(log, wrapped)
            raise wrapped