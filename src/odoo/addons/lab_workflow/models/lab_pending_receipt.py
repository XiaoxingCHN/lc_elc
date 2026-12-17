"""Prepare labels without stock; only confirmation delegates to real receipt."""

import base64
import binascii
import json
import math

from odoo import api, fields, models
from odoo.exceptions import AccessError
from odoo.addons.lab_inventory.tools.param_search import search_tokens
from psycopg2 import errors as pg_errors

from ..tools import inventory_codec, lcsc_order_parser
from ..tools.label_parameters import key_parameters
from .lab_workflow_common import LabApiError, LabConcurrencyRetry, internal_only, in_internal_service


class LabTraceCode(models.Model):
    """One database uniqueness boundary for prepared AND direct-receipt codes."""
    _name = 'lab.trace.code'
    _description = '袋码唯一性登记'
    trace_code = fields.Char(required=True, index=True)
    pending_receipt_id = fields.Many2one('lab.pending.receipt', ondelete='restrict')
    _code_unique = models.Constraint('unique(trace_code)', '袋码已被使用。')

    def init(self):
        # Register historical identities during module installation/upgrade.
        self.env.cr.execute("SELECT to_regclass('lab_bag')")
        if self.env.cr.fetchone()[0]:
            self.env.cr.execute('''INSERT INTO lab_trace_code (trace_code)
                SELECT trace_code FROM lab_bag WHERE trace_code IS NOT NULL
                ON CONFLICT (trace_code) DO NOTHING''')

    @api.model_create_multi
    def create(self, vals_list):
        if not in_internal_service():
            raise AccessError('袋码只能由库存服务分配。')
        return super().create(vals_list)

    def write(self, vals):
        raise AccessError('袋码登记不可改写。')

    def unlink(self):
        raise AccessError('袋码登记不可删除或重复使用。')

    def _lab_reserve(self, code, pending=None):
        existing = self.search([('trace_code', '=', code)], limit=1)
        if existing:
            if pending and existing.pending_receipt_id == pending:
                return
            raise LabApiError.conflict('该袋码已使用或预留，请使用原待入库记录。')
        try:
            with self.env.cr.savepoint():
                record = self.create({'trace_code': code,
                    'pending_receipt_id': pending.id if pending else False})
                record.flush_recordset()
        except pg_errors.UniqueViolation as error:
            raise LabConcurrencyRetry('并发袋码分配冲突，刷新事务重试。') from error


class LabPendingReceipt(models.Model):
    _name = 'lab.pending.receipt'
    _description = '待入库袋'
    _rec_name = 'trace_code'
    _order = 'id desc'

    trace_code = fields.Char(required=True, index=True, copy=False)
    company_id = fields.Many2one('res.company', required=True, index=True)
    owner_id = fields.Many2one('res.users', required=True, index=True)
    product_tmpl_id = fields.Many2one('product.template', required=True, ondelete='restrict')
    initial_quantity = fields.Float(required=True)
    quantity = fields.Float(required=True)
    note = fields.Text()
    selected = fields.Boolean(default=True)
    state = fields.Selection([('pending', '待入库'), ('entered', '已录入'),
                              ('done', '已入库'), ('cancelled', '已取消')],
                             default='pending', required=True)
    bag_id = fields.Many2one('lab.bag', ondelete='restrict')
    confirmed_by = fields.Many2one('res.users')
    confirmed_at = fields.Datetime()
    # 已录入：袋在个人手里、库存仍为 0。领用人直接用 owner_id（只有制袋人
    # 可见、只有他能录入，所以 holder 恒等于 owner），不新增 holder_id。
    entered_at = fields.Datetime()
    # 消耗记账只在入库那一刻按「初始数量 − 实际入库数量」估算，未录入直接
    # 入库时恒为 0（供应商少发不得记成个人消耗）。
    consumed_quantity = fields.Float(default=0.0)
    supplier_order = fields.Char(string='来源订单号', index=True, copy=False)
    unit_price = fields.Float(string='参考单价', digits=(16, 4), copy=False)
    _trace_unique = models.Constraint('unique(trace_code)', '袋码不能重复。')

    @api.model_create_multi
    def create(self, vals_list):
        if not in_internal_service():
            raise AccessError('请通过待入库服务创建记录。')
        return super().create(vals_list)

    def write(self, vals):
        if not in_internal_service():
            raise AccessError('请通过待入库服务修改记录。')
        return super().write(vals)

    def unlink(self):
        raise AccessError('待入库记录保留追溯，请使用取消。')

    def _lab_pending_dict(self):
        self.ensure_one()
        template = self.product_tmpl_id
        return {
            'id': self.id, 'trace_code': self.trace_code,
            'payload': inventory_codec.build_bag_payload(self.trace_code),
            'state': self.state, 'selected': self.selected,
            'quantity': self.quantity, 'initial_quantity': self.initial_quantity,
            'product_template_id': template.id,
            'item_key': self.env['lab.workflow.common'].lab_item_key_for_template(template),
            'name': template.name, 'mpn': template.lab_mpn or '',
            'package': template.lab_package or '', 'sn': template.lab_sn or '',
            'parameters': template._lab_parse_specifications() if template.lab_specifications else [],
            'bag_id': self.bag_id.id or None, 'note': self.note or '',
            'owner_id': self.owner_id.id or None,
            'owner_name': self.owner_id.name or '',
            'entered_at': fields.Datetime.to_string(self.entered_at) if self.entered_at else None,
            'consumed_quantity': self.consumed_quantity,
            'supplier_order': self.supplier_order or None,
            'unit_price': self.unit_price if self.unit_price else None,
        }

    def _lab_label_facts(self):
        self.ensure_one()
        if self.state == 'cancelled':
            raise LabApiError.precondition('已取消的袋不能打印标签。')
        if self.bag_id:
            facts = self.bag_id._lab_label_facts()
        else:
            template = self.product_tmpl_id
            facts = {
                **self._lab_pending_dict(), 'kind': 'pending', 'ref_id': self.id,
                'title': template.lab_mpn or template.name,
                'item_name': template.name, 'catalog_code': template.lab_lcsc_code or '',
                'brand': template.lab_brand or '',
            }
        facts['initial_quantity'] = self.initial_quantity
        facts['parameters'] = key_parameters(facts.get('parameters'))
        # Initial labels stay valid after shelving; location is intentionally absent.
        return facts


class LabPendingReceiptService(models.AbstractModel):
    _inherit = 'lab.workflow.common'

    def _lab_pending_record(self, pending_id, lock=False):
        try:
            record_id = int(pending_id)
        except (TypeError, ValueError):
            raise LabApiError.validation('请选择待入库袋。')
        record = self.env['lab.pending.receipt'].search([
            ('id', '=', record_id), ('owner_id', '=', self.env.uid),
            ('company_id', '=', self.env.company.id)], limit=1)
        if not record:
            raise LabApiError.not_found('待入库袋不存在或无权访问。')
        if lock:
            self.lab_sql_lock('lab_pending_receipt', 'id = %s', (record.id,))
            record.invalidate_recordset()
        return record

    @api.model
    @internal_only
    def lab_pending_list(self, cursor=None, query=None, state=None):
        """List the caller's pending bags with optional keyword/state filters.

        ``state`` is optional for backward compatibility: old clients that do
        not send it keep seeing every state (the previous behavior).  The Web
        page explicitly sends ``pending`` unless the user changes the filter.
        """
        domain = [('owner_id', '=', self.env.uid),
                  ('company_id', '=', self.env.company.id)]
        for token in search_tokens(query):
            leaves = [
                ('trace_code', 'ilike', token),
                ('product_tmpl_id.name', 'ilike', token),
                ('product_tmpl_id.lab_mpn', 'ilike', token),
                ('product_tmpl_id.lab_package', 'ilike', token),
                ('product_tmpl_id.lab_sn', 'ilike', token),
                ('supplier_order', 'ilike', token),
            ]
            domain += ['|'] * (len(leaves) - 1) + leaves
        state = str(state or '').strip().lower()
        if state and state != 'all':
            if state not in ('open', 'pending', 'entered', 'done', 'cancelled'):
                raise LabApiError.validation('不支持的待入库状态。')
            if state == 'open':
                # 待入库与已录入同时展示：两者都还没有真正入库。
                domain.append(('state', 'in', ('pending', 'entered')))
            else:
                domain.append(('state', '=', state))
        total = self.env['lab.pending.receipt'].search_count(domain)
        if cursor:
            domain.append(('id', '<', int(cursor)))
        records = self.env['lab.pending.receipt'].search(domain, limit=101)
        page = records[:100]
        return {'records': [r._lab_pending_dict() for r in page],
                'cursor': page[-1].id if len(records) > 100 else None,
                'total': total}

    @api.model
    @internal_only
    def lab_pending_create(self, params):
        return self.lab_run_with_concurrency_retry(lambda: self._lab_pending_create_once(params))

    def _lab_pending_create_once(self, params):
        key = self.lab_request_key(params)
        log, replay = self.lab_begin_request(key, 'pending.create', params)
        if replay:
            return replay
        with self.lab_savepoint():
            count = params.get('count', 1)
            if isinstance(count, bool) or not isinstance(count, int) or not 1 <= count <= 100:
                raise LabApiError.validation('每次可创建 1～100 袋。')
            if params.get('item_key'):
                template = self.lab_search_template(params.get('item_key'), create_if_missing=True,
                    origin='待入库', product_template_id=params.get('product_template_id'))
            else:
                material = params.get('material') or {}
                if not isinstance(material, dict) or not str(material.get('name') or '').strip():
                    raise LabApiError.validation('新建器件必须填写名称。')
                # `is_storable` + `tracking` are NOT optional here. Without them
                # the template is created non-storable, and the moment the bag is
                # put away `lab_ensure_storable_tracking` refuses it with
                # "物料当前未开启库存管理（is_storable=False）" - i.e. the operator
                # could create a bag code but never receive it. Every other
                # creation path (`_lab_create_minimal_material`, catalog bind)
                # sets both; this branch was the only one that did not.
                template = self.env['product.template'].sudo().create({
                    'name': str(material['name']).strip(), 'type': 'consu',
                    'is_storable': True, 'tracking': 'lot',
                    'company_id': self.env.company.id, 'purchase_ok': False, 'sale_ok': False,
                    'lab_mpn': str(material.get('mpn') or '').strip(),
                    'lab_package': str(material.get('package') or '').strip(),
                    'lab_brand': str(material.get('brand') or '').strip(),
                    'lab_specifications': json.dumps({'规格': str(material.get('specification') or '').strip()}, ensure_ascii=False),
                })
            quantity = self.lab_check_quantity(template.product_variant_id, params.get('quantity'))
            records = self.env['lab.pending.receipt'].sudo()
            for _ in range(count):
                code = self.env['lab.bag'].sudo()._lab_next_trace_code()
                records |= records.create({
                    'trace_code': code, 'owner_id': self.env.uid,
                    'company_id': self.env.company.id, 'product_tmpl_id': template.id,
                    'initial_quantity': quantity, 'quantity': quantity, 'note': params.get('note') or '',
                })
                self.env['lab.trace.code'].sudo()._lab_reserve(code, records[-1])
            data = {'records': [r._lab_pending_dict() for r in records]}
            self.lab_finish_request(log, data)
            return data

    @api.model
    @internal_only
    def lab_pending_enter(self, params):
        """确定录入系统：袋进入个人持有，但**不写任何库存**。"""
        return self.lab_run_with_concurrency_retry(lambda: self._lab_pending_enter_once(params))

    def _lab_pending_enter_once(self, params):
        key = self.lab_request_key(params)
        log, replay = self.lab_begin_request(key, 'pending.enter', params)
        if replay:
            return replay
        with self.lab_savepoint():
            record = self._lab_pending_record(params.get('pending_id'), lock=True)
            if record.state == 'entered':
                # 状态幂等：新的 request_key 不是重放，但已录入就原样返回，
                # 绝不覆盖 entered_at。
                data = {'record': record._lab_pending_dict()}
            elif record.state == 'pending':
                record.sudo().write({'state': 'entered',
                                     'entered_at': fields.Datetime.now()})
                data = {'record': record._lab_pending_dict()}
            else:
                raise LabApiError.precondition('该袋已入库或已取消，不能录入。')
            self.lab_finish_request(log, data)
            return data

    @api.model
    @internal_only
    def lab_pending_update(self, params):
        return self.lab_run_with_concurrency_retry(lambda: self._lab_pending_update_once(params))

    def _lab_pending_update_once(self, params):
        with self.lab_savepoint():
            record = self._lab_pending_record(params.get('pending_id'), lock=True)
            action = params.get('action')
            if action == 'cancel':
                if record.state == 'done':
                    raise LabApiError.precondition('已入库记录不能取消，请走库存纠错流程。')
                # 已录入也可取消；取消后不再有「录入时间」。
                record.sudo().write({'state': 'cancelled', 'selected': False,
                                     'entered_at': False})
            elif action == 'select':
                if record.state == 'cancelled':
                    raise LabApiError.precondition('已取消记录不能打印。')
                if not isinstance(params.get('selected'), bool):
                    raise LabApiError.validation('打印选择必须为布尔值。')
                record.sudo().write({'selected': params['selected']})
            else:
                raise LabApiError.validation('不支持的待入库操作。')
            return {'record': record._lab_pending_dict()}

    @api.model
    @internal_only
    def lab_pending_confirm(self, params):
        return self.lab_run_with_concurrency_retry(lambda: self._lab_pending_confirm_once(params))

    def _lab_pending_confirm_once(self, params):
        key = self.lab_request_key(params)
        log, replay = self.lab_begin_request(key, 'pending.confirm', params)
        if replay:
            return {**replay, 'replayed': True}
        with self.lab_savepoint():
            record = self._lab_pending_record(params.get('pending_id'), lock=True)
            if record.state == 'cancelled':
                raise LabApiError.precondition('该袋已取消，不能入库。')
            if record.state == 'done':
                data = {'record': record._lab_pending_dict(), 'replayed': True}
            else:
                was_entered = record.state == 'entered'
                quantity = self.lab_check_quantity(record.product_tmpl_id.product_variant_id,
                                                   params.get('quantity'))
                receipt, _ = self._lab_receipt_once({
                    'request_key': 'pending-stock-%s' % record.id,
                    'item_key': self.lab_item_key_for_template(record.product_tmpl_id),
                    'product_template_id': record.product_tmpl_id.id,
                    'trace_code': record.trace_code, 'quantity': quantity,
                    'location_id': params.get('location_id'), 'note': record.note or '',
                    # 扫码上架时允许把立创原厂袋二维码/SN 一并带上：
                    # 直连 receipt 早就有这两个参数，两阶段路径此前漏传，
                    # 导致"先制袋再扫码"永远记不到供应商订单号（backend-audit G1）。
                    'supplier_qr': (params.get('supplier_qr') or None),
                    'sn': (params.get('sn') or None),
                }, prepared=record)
                vals = {'state': 'done', 'selected': False, 'quantity': quantity,
                    'bag_id': receipt['bag']['id'], 'confirmed_by': self.env.uid,
                    'confirmed_at': fields.Datetime.now()}
                if was_entered:
                    # 只有「已录入」的袋在入库时记个人消耗；owner_id / entered_at
                    # 保留，否则消耗数字没有归属。pending 直接入库保持 0。
                    vals['consumed_quantity'] = max(
                        0.0, record.initial_quantity - quantity)
                record.sudo().write(vals)
                if record.supplier_order and receipt.get('bag', {}).get('id'):
                    bag_rec = self.env['lab.bag'].sudo().browse(receipt['bag']['id']).exists()
                    if bag_rec and not bag_rec.supplier_order:
                        bag_rec.write({'supplier_order': record.supplier_order})
                data = {**receipt, 'record': record._lab_pending_dict()}
            self.lab_finish_request(log, data)
            return data

    @api.model
    @internal_only
    def lab_pending_resolve(self, raw):
        parsed = inventory_codec.classify_scan(raw)
        if parsed['kind'] != inventory_codec.KIND_BAG:
            raise LabApiError.validation('请扫描本系统袋追溯码。')
        record = self.env['lab.pending.receipt'].search([
            ('trace_code', '=', parsed['normalized']), ('owner_id', '=', self.env.uid),
            ('company_id', '=', self.env.company.id)], limit=1)
        if not record:
            bag = self.lab_bag_by_trace_code(parsed['normalized'])
            return {'bag': bag._lab_bag_dict(), 'record': None, 'recommendations': []}
        template = record.product_tmpl_id
        templates = (self.lab_candidate_templates(template.lab_lcsc_code)
                     if template.lab_lcsc_code else template)
        # 推荐顺序（Lead decision 4）：相同器件 → 类别映射(priority) → 同类器件。
        # 映射只是**排序参考**：不会自动选中库位，也不写任何库存。
        recommendations = []
        seen_locations = set()

        def _add(location, reason):
            if not location or location.id in seen_locations:
                return
            seen_locations.add(location.id)
            recommendations.append({
                'id': location.id,
                'name': location.display_name,
                'reason': reason,
            })

        bags = self.env['lab.bag'].search([
            ('company_id', '=', self.env.company.id),
            ('location_id.usage', '=', 'internal'), ('product_tmpl_id', 'in', templates.ids)])
        bags = bags.filtered(lambda bag: self.lab_bag_display_quantity(bag) > 0)
        for location in bags.mapped('location_id'):
            _add(location, '相同器件')
        mapping_locations = self.env['lab.location.mapping'].lab_mapping_locations_for_category(
            template.categ_id, limit=20)
        for location, _mapping in mapping_locations:
            _add(location, '类别映射')
        if template.categ_id.parent_id:
            peers = self.env['lab.bag'].search([
                ('company_id', '=', self.env.company.id),
                ('location_id.usage', '=', 'internal'),
                ('product_tmpl_id.categ_id', '=', template.categ_id.id)], limit=200)
            peers = peers.filtered(lambda bag: self.lab_bag_display_quantity(bag) > 0)
            for location in peers.mapped('location_id'):
                _add(location, '同类器件')
        return {'record': record._lab_pending_dict(), 'recommendations': recommendations[:20]}

    # ------------------------------------------------------------------
    # 立创订单批量导入：只读预演 + 幂等建袋（绝不直接改 stock.quant）
    # ------------------------------------------------------------------
    @staticmethod
    def _decode_order_file_base64(raw_b64):
        if not isinstance(raw_b64, str) or not raw_b64.strip():
            raise LabApiError.validation('请上传订单文件（缺少文件内容）。', {'file_content': 'required'})
        payload = raw_b64.strip()
        if payload.startswith('data:') and ';base64,' in payload[:128]:
            payload = payload.split(';base64,', 1)[1]
        if len(payload) > 8 * 1024 * 1024:
            raise LabApiError.validation('订单文件过大（原始文件上限 5 MB）。', {'file_content': 'too_large'})
        try:
            raw_bytes = base64.b64decode(payload, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise LabApiError.validation('订单文件内容编码无效（必须为 Base64）。', {'file_content': 'invalid_base64'}) from exc
        if len(raw_bytes) > lcsc_order_parser.MAX_FILE_BYTES:
            raise LabApiError.validation('订单文件大小超过上限（最大 5 MB）。', {'file_content': 'too_large'})
        return raw_bytes

    def _local_templates_by_code(self, codes):
        """Return {canonical_code: [product.template, ...]} accessible to caller."""
        if not codes:
            return {}
        Template = self.env['product.template']
        code_field = 'lab_lcsc_code_norm' if 'lab_lcsc_code_norm' in Template._fields else 'lab_lcsc_code'
        found = Template.search([
            (code_field, 'in', sorted(codes)),
            '|', ('company_id', '=', False), ('company_id', '=', self.env.company.id),
        ], order='id')
        grouped = {}
        for tpl in found:
            norm = lcsc_order_parser.normalize_lcsc_code(tpl.lab_lcsc_code)
            if norm:
                grouped.setdefault(norm, []).append(tpl)
        return grouped

    def _catalog_items_by_code(self, codes):
        if not codes or 'lab.catalog.item' not in self.env:
            return {}
        items = self.env['lab.catalog.item'].sudo().search([('catalog_code', 'in', sorted(codes))])
        return {item.catalog_code: item for item in items if item.catalog_code}

    def _check_duplicate_order_no(self, order_no):
        order_no = (order_no or '').strip()
        if not order_no:
            return {'detected': False, 'order_no': '', 'pending_count': 0, 'bag_count': 0, 'message': ''}
        company_id = self.env.company.id
        pending_count = self.env['lab.pending.receipt'].sudo().search_count([
            ('company_id', '=', company_id),
            ('supplier_order', '=', order_no),
            ('state', '!=', 'cancelled'),
        ])
        bag_count = self.env['lab.bag'].sudo().search_count([
            ('company_id', '=', company_id),
            ('supplier_order', '=', order_no),
            ('active', '=', True),
        ])
        detected = bool(pending_count or bag_count)
        message = ''
        if detected:
            parts = []
            if pending_count:
                parts.append('%d 个未取消待入库袋' % pending_count)
            if bag_count:
                parts.append('%d 个已入库实物袋' % bag_count)
            message = '检测到订单号「%s」已存在历史记录（%s），请核对后再确认生成，避免重复制袋。' % (
                order_no, '、'.join(parts))
        return {
            'detected': detected,
            'order_no': order_no,
            'pending_count': pending_count,
            'bag_count': bag_count,
            'message': message,
        }

    @api.model
    def lab_pending_import_preview(self, params):
        """Read-only preview of an LCSC order spreadsheet. NEVER writes to DB."""
        self._lab_check_service_permission('lab_pending_import_preview')
        data = params or {}
        filename = str(data.get('filename') or '').strip()
        raw_b64 = data.get('file_content') if data.get('file_content') is not None else data.get('content_base64')
        raw_bytes = self._decode_order_file_base64(raw_b64)
        explicit_order_no = str(data.get('order_no') or '').strip() or None

        try:
            parsed = lcsc_order_parser.parse_order_file(raw_bytes, filename=filename, order_no=explicit_order_no)
        except lcsc_order_parser.OrderParseError as exc:
            raise LabApiError.validation(exc.message, {'file': exc.code}) from exc

        valid_codes = {r['lcsc_code'] for r in parsed['rows'] if r.get('valid') and r.get('lcsc_code')}
        local_by_code = self._local_templates_by_code(valid_codes)
        catalog_by_code = self._catalog_items_by_code(valid_codes)

        counts = {'matched_local': 0, 'matched_catalog': 0, 'missing_catalog': 0, 'invalid': 0}
        preview_lines = []
        for idx, row in enumerate(parsed['rows'], 1):
            code = row.get('lcsc_code') or ''
            if not row.get('valid') or not code:
                status = 'invalid'
                counts['invalid'] += 1
                preview_lines.append({
                    'line_index': idx,
                    'row_number': row['row_number'],
                    'include': False,
                    'status': status,
                    'lcsc_code': row.get('raw_lcsc_code') or '',
                    'item_key': '',
                    'name': row.get('name') or '',
                    'mpn': row.get('mpn') or '',
                    'brand': row.get('brand') or '',
                    'package': row.get('package') or '',
                    'quantity': row.get('quantity'),
                    'raw_quantity': row.get('raw_quantity') or '',
                    'unit_price': row.get('unit_price'),
                    'product_template_id': None,
                    'ambiguous': False,
                    'candidates': [],
                    'errors': row.get('errors') or [],
                })
                continue

            local_list = local_by_code.get(code) or []
            cat_item = catalog_by_code.get(code)
            candidates = [{
                'product_template_id': tpl.id,
                'name': tpl.name,
                'mpn': tpl.lab_mpn or '',
                'package': tpl.lab_package or '',
                'brand': tpl.lab_brand or '',
                'sn': tpl.lab_sn or '',
            } for tpl in local_list]

            if local_list:
                status = 'matched_local'
                counts['matched_local'] += 1
                single = local_list[0] if len(local_list) == 1 else None
                name = (single.name if single else '') or (cat_item.name if cat_item else '') or row.get('name') or ''
                mpn = (single.lab_mpn if single else '') or (cat_item.mpn if cat_item else '') or row.get('mpn') or ''
                pkg = (single.lab_package if single else '') or (cat_item.package if cat_item else '') or row.get('package') or ''
                brand = (single.lab_brand if single else '') or (cat_item.brand if cat_item else '') or row.get('brand') or ''
                tpl_id = single.id if single else None
                ambiguous = len(local_list) > 1
            elif cat_item:
                status = 'matched_catalog'
                counts['matched_catalog'] += 1
                name = cat_item.name or row.get('name') or ''
                mpn = cat_item.mpn or row.get('mpn') or ''
                pkg = cat_item.package or row.get('package') or ''
                brand = cat_item.brand or row.get('brand') or ''
                tpl_id = None
                ambiguous = False
            else:
                status = 'missing_catalog'
                counts['missing_catalog'] += 1
                name = row.get('name') or ''
                mpn = row.get('mpn') or ''
                pkg = row.get('package') or ''
                brand = row.get('brand') or ''
                tpl_id = None
                ambiguous = False

            preview_lines.append({
                'line_index': idx,
                'row_number': row['row_number'],
                'include': True,
                'status': status,
                'lcsc_code': code,
                'item_key': 'lcsc:%s' % code,
                'name': name,
                'mpn': mpn,
                'brand': brand,
                'package': pkg,
                'quantity': row['quantity'],
                'raw_quantity': row.get('raw_quantity') or '',
                'unit_price': row.get('unit_price'),
                'product_template_id': tpl_id,
                'ambiguous': ambiguous,
                'candidates': candidates,
                'errors': [],
            })

        effective_order_no = explicit_order_no or parsed.get('order_no') or ''
        duplicate_info = self._check_duplicate_order_no(effective_order_no)

        return {
            'filename': filename,
            'format': parsed['format'],
            'order_no': effective_order_no,
            'duplicate_order': duplicate_info,
            'headers': parsed['headers'],
            'warnings': parsed['warnings'],
            'summary': {
                'total_rows': len(preview_lines),
                'valid_rows': len(preview_lines) - counts['invalid'],
                **counts,
            },
            'lines': preview_lines,
        }

    def _enqueue_catalog_fetch_if_missing(self, code):
        """Queue an async SMT-first catalog fetch for a missing C-code without failing commit."""
        if not code or 'lab.catalog.fetch.request' not in self.env:
            return False
        Fetch = self.env['lab.catalog.fetch.request'].sudo()
        existing = Fetch.search([
            ('query_norm', '=', code),
            ('state', 'in', ('queued', 'resolving', 'fetching')),
        ], limit=1)
        if existing:
            return False
        try:
            with self.env.cr.savepoint():
                Fetch.create({
                    'query_raw': code,
                    'query_norm': code,
                    'query_kind': 'c_code',
                    'requested_by': self.env.uid,
                })
            return True
        except Exception:
            return False

    @api.model
    @internal_only
    def lab_pending_import_commit(self, params):
        """Idempotently create draft lab.pending.receipt bags from confirmed order lines."""
        return self.lab_run_with_concurrency_retry(
            lambda: self._lab_pending_import_commit_once(params))

    def _lab_pending_import_commit_once(self, params):
        norm_params = dict(params or {})
        if not norm_params.get('request_key') and norm_params.get('request_id'):
            norm_params['request_key'] = norm_params.pop('request_id')
        key = self.lab_request_key(norm_params)
        log, replay = self.lab_begin_request(key, 'pending.import_commit', norm_params)
        if replay:
            return {**replay, 'replayed': True}

        with self.lab_savepoint():
            lines = norm_params.get('lines')
            if not isinstance(lines, list) or not lines:
                raise LabApiError.validation('请至少保留一行有效器件后再生成待入库袋。', {'lines': 'required'})
            if len(lines) > lcsc_order_parser.MAX_DATA_ROWS:
                raise LabApiError.validation(
                    '单次最多批量生成 %d 条待入库袋。' % lcsc_order_parser.MAX_DATA_ROWS,
                    {'lines': 'too_many'})

            order_no = str(norm_params.get('order_no') or '').strip()[:64]
            batch_note = str(norm_params.get('note') or '').strip()[:200]
            fetch_missing = bool(norm_params.get('fetch_missing', True))
            catalog_items_cache = {}
            if 'lab.catalog.item' in self.env:
                codes_to_check = {
                    lcsc_order_parser.normalize_lcsc_code(ln.get('lcsc_code') or '')
                    for ln in lines if isinstance(ln, dict)
                }
                codes_to_check.discard(None)
                catalog_items_cache = self._catalog_items_by_code(codes_to_check)

            Pending = self.env['lab.pending.receipt'].sudo()
            records = Pending
            queued_fetch_codes = []

            for idx, line in enumerate(lines, 1):
                if not isinstance(line, dict):
                    raise LabApiError.validation('第 %d 行数据格式无效。' % idx, {'lines': 'invalid_row'})

                raw_code = line.get('lcsc_code') or ''
                norm_code = lcsc_order_parser.normalize_lcsc_code(raw_code)
                item_key = ('lcsc:%s' % norm_code) if norm_code else self.lab_normalize_item_key(line.get('item_key'))
                if not item_key:
                    raise LabApiError.validation(
                        '第 %d 行缺少有效的立创商品编号（C 码）。' % idx,
                        {'lines': 'invalid_lcsc_code'})

                template_id = line.get('product_template_id') or None
                if template_id is not None:
                    try:
                        template_id = int(template_id)
                    except (TypeError, ValueError) as exc:
                        raise LabApiError.validation(
                            '第 %d 行的本地档案选择无效。' % idx,
                            {'lines': 'invalid_template'}) from exc

                template = self.lab_search_template(
                    item_key,
                    create_if_missing=True,
                    origin='立创订单导入',
                    product_template_id=template_id,
                )

                if norm_code and norm_code not in catalog_items_cache:
                    # Fill empty descriptive fields on freshly created stub from spreadsheet row
                    patch = {}
                    line_name = str(line.get('name') or '').strip()
                    line_mpn = str(line.get('mpn') or '').strip()
                    line_brand = str(line.get('brand') or '').strip()
                    line_pkg = str(line.get('package') or '').strip()
                    if line_name and template.name == ('立创物料 %s（待补全）' % norm_code):
                        patch['name'] = line_name
                    if line_mpn and not template.lab_mpn:
                        patch['lab_mpn'] = line_mpn
                    if line_brand and not template.lab_brand:
                        patch['lab_brand'] = line_brand
                    if line_pkg and not template.lab_package:
                        patch['lab_package'] = line_pkg
                    if patch:
                        template.sudo().write(patch)
                    if fetch_missing and self._enqueue_catalog_fetch_if_missing(norm_code):
                        queued_fetch_codes.append(norm_code)

                quantity = self.lab_check_quantity(
                    template.product_variant_id, line.get('quantity'), field='quantity')

                raw_price = line.get('unit_price')
                unit_price = 0.0
                if raw_price is not None and raw_price != '':
                    if isinstance(raw_price, bool):
                        raise LabApiError.validation('第 %d 行单价无效。' % idx, {'unit_price': 'invalid'})
                    try:
                        unit_price = float(raw_price)
                    except (TypeError, ValueError) as exc:
                        raise LabApiError.validation('第 %d 行单价无效。' % idx, {'unit_price': 'invalid'}) from exc
                    if not math.isfinite(unit_price) or unit_price < 0:
                        raise LabApiError.validation('第 %d 行单价不能为负数。' % idx, {'unit_price': 'invalid'})

                line_note = str(line.get('note') or '').strip()[:200] or batch_note
                if order_no and not line_note:
                    line_note = '立创订单 %s' % order_no

                trace_code = self.env['lab.bag'].sudo()._lab_next_trace_code()
                rec = Pending.create({
                    'trace_code': trace_code,
                    'owner_id': self.env.uid,
                    'company_id': self.env.company.id,
                    'product_tmpl_id': template.id,
                    'initial_quantity': quantity,
                    'quantity': quantity,
                    'note': line_note,
                    'supplier_order': order_no or False,
                    'unit_price': unit_price,
                    'selected': True,
                })
                self.env['lab.trace.code'].sudo()._lab_reserve(trace_code, rec)
                records |= rec

            data = {
                'order_no': order_no,
                'created_count': len(records),
                'ids': records.ids,
                'trace_codes': records.mapped('trace_code'),
                'labels_ready': bool(records),
                'queued_fetch_codes': queued_fetch_codes,
                'records': [r._lab_pending_dict() for r in records],
            }
            self.lab_finish_request(log, data)
            return data
