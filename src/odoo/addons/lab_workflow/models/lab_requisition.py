# -*- coding: utf-8 -*-
"""项目用料单：lab.material.requisition / lab.material.requisition.line。

P0 只保存需求快照：

* 提交不创建 ``stock.move``、不改 ``stock.quant``、不生成新袋
* 单号 ``LR-000001`` 由 ``ir.sequence`` 生成
* 同一公司 + 提交账号 + ``request_key`` 幂等（服务层用 lab.request.log 记账）
* 行状态预留 ``partial/done/short``；实际发袋回填在下一段实现
"""

import logging

from odoo import _, api, fields, models
from odoo.exceptions import AccessError, ValidationError

from .lab_workflow_common import in_internal_service

_logger = logging.getLogger(__name__)

REQUISITION_SEQUENCE = 'lab.material.requisition'

STATE_SELECTION = [
    ('submitted', '已提交'),
    ('processing', '处理中'),
    ('partial', '部分领用'),
    ('done', '已完成'),
    ('cancelled', '已取消'),
]

LINE_STATE_SELECTION = [
    ('pending', '待处理'),
    ('partial', '部分领用'),
    ('done', '已领用'),
    ('short', '缺料'),
    ('cancelled', '已取消'),
]


class LabMaterialRequisition(models.Model):
    _name = 'lab.material.requisition'
    _description = '项目用料单'
    _order = 'id desc'
    _rec_name = 'name'
    _check_company_auto = True

    name = fields.Char(string='用料单号', required=True, index=True, copy=False,
                       default=lambda self: _('新建'))
    board_id = fields.Many2one('lab.project.board', string='项目子板', index=True,
                               ondelete='set null', check_company=True)
    project_id = fields.Many2one('lab.project', string='项目', required=True,
                                 index=True, ondelete='restrict', check_company=True)
    bom_id = fields.Many2one('lab.project.bom', string='BOM 版本', index=True,
                             ondelete='restrict', check_company=True)
    sets = fields.Integer(string='套数', required=True, default=1)
    submitted_by = fields.Many2one('res.users', string='提交人', required=True,
                                   index=True, default=lambda self: self.env.uid)
    borrower_id = fields.Many2one('res.users', string='领用人', required=True,
                                  index=True, default=lambda self: self.env.uid,
                                  help='实际领用账号；普通操作员只能是本人。')
    company_id = fields.Many2one('res.company', string='公司', required=True, index=True,
                                 default=lambda self: self.env.company)
    request_key = fields.Char(string='请求号', index=True, copy=False)
    state = fields.Selection(STATE_SELECTION, string='状态', default='submitted',
                             required=True, index=True)
    kind = fields.Selection([('material', '用料单'), ('shortage', '缺料单')],
                            string='单据类型', default='material',
                            required=True, index=True)
    note = fields.Text(string='备注')
    line_ids = fields.One2many('lab.material.requisition.line', 'requisition_id',
                               string='用料行', copy=False)
    cancelled_by = fields.Many2one('res.users', string='取消人', copy=False)
    cancelled_at = fields.Datetime(string='取消时间', copy=False)
    cancel_request_key = fields.Char(string='取消请求号', copy=False)

    _request_key_uniq = models.Constraint(
        'unique(request_key, submitted_by, company_id)',
        '同一提交账号在同一公司的同一次请求号只能生成一张用料单。',
    )

    @api.constrains('sets')
    def _check_sets(self):
        for requisition in self:
            if requisition.sets <= 0:
                raise ValidationError(_('用料单套数必须大于 0。'))

    @api.model_create_multi
    def create(self, vals_list):
        self.env['lab.workflow.common'].lab_guard_create('用料单')
        for vals in vals_list:
            if not vals.get('name') or vals['name'] == _('新建'):
                vals['name'] = self._lab_next_name()
        return super().create(vals_list)

    @api.model
    def _lab_next_name(self):
        sequence = self.env['ir.sequence'].sudo().search(
            [('code', '=', REQUISITION_SEQUENCE)], limit=1)
        if not sequence:
            sequence = self.env['ir.sequence'].sudo().create({
                'name': '项目用料单号',
                'code': REQUISITION_SEQUENCE,
                'prefix': 'LR-',
                'padding': 6,
                'company_id': False,
            })
        return sequence.next_by_code(REQUISITION_SEQUENCE)

    def write(self, values):
        if not in_internal_service():
            raise AccessError(_('用料单只能通过 /lab/api 用料接口提交或取消。'))
        return super().write(values)

    def unlink(self):
        self.env['lab.workflow.common'].lab_guard_unlink(self, '用料单')

    def _lab_progress(self):
        self.ensure_one()
        total_required = sum(self.line_ids.mapped('qty_required'))
        total_issued = sum(self.line_ids.mapped('qty_issued'))
        total_cancelled = sum(self.line_ids.mapped('qty_cancelled'))
        return {
            'total_required': total_required,
            'total_issued': total_issued,
            'total_cancelled': total_cancelled,
            'total_outstanding': max(0.0, total_required - total_issued - total_cancelled),
        }

    def _lab_requisition_dict(self, with_lines=False):
        self.ensure_one()
        data = {
            'requisition_id': self.id,
            'name': self.name,
            'project_id': self.project_id.id,
            'project_name': self.project_id.name,
            'bom_id': self.bom_id.id or None,
            'bom_version': self.bom_id.version or None,
            'bom_snapshot_hash': self.bom_id.snapshot_hash or None,
            'sets': self.sets,
            'submitted_by': self.submitted_by.id,
            'submitted_by_name': self.submitted_by.name or None,
            'borrower_id': self.borrower_id.id,
            'borrower_name': self.borrower_id.name or None,
            'company_id': self.company_id.id,
            'request_key': self.request_key or None,
            'state': self.state,
            'kind': self.kind,
            'note': self.note or None,
            'cancelled_by': self.cancelled_by.id or None,
            'cancelled_at': fields.Datetime.to_string(self.cancelled_at)
            if self.cancelled_at else None,
            'create_date': fields.Datetime.to_string(self.create_date)
            if self.create_date else None,
            'progress': self._lab_progress(),
        }
        if with_lines:
            data['lines'] = [line._lab_line_dict() for line in self.line_ids]
            if self.bom_id:
                data['bom'] = self.bom_id._lab_bom_dict(with_lines=True)
        return data


class LabMaterialRequisitionLine(models.Model):
    _name = 'lab.material.requisition.line'
    _description = '项目用料单行'
    _order = 'id'
    _check_company_auto = True

    requisition_id = fields.Many2one('lab.material.requisition', string='用料单',
                                     required=True, index=True, ondelete='cascade',
                                     check_company=True)
    bom_line_id = fields.Many2one('lab.project.bom.line', string='来源 BOM 行',
                                  index=True, ondelete='restrict', check_company=True)
    item_key = fields.Char(string='物料键', required=True, index=True)
    catalog_code = fields.Char(string='立创 C 编号', index=True)
    product_tmpl_id = fields.Many2one('product.template', string='物料档案',
                                      index=True, ondelete='restrict')
    name = fields.Char(string='名称')
    mpn = fields.Char(string='型号')
    package = fields.Char(string='封装')
    designators = fields.Text(string='位号')
    source_row = fields.Char(string='来源行号')
    substitute_note = fields.Text(string='替代说明')
    qty_required = fields.Float(string='需求数量', digits='Product Unit',
                                required=True)
    qty_issued = fields.Float(string='已发数量', digits='Product Unit', default=0.0)
    qty_cancelled = fields.Float(string='已取消数量', digits='Product Unit',
                                 default=0.0)
    state = fields.Selection(LINE_STATE_SELECTION, string='状态', default='pending',
                             required=True, index=True)
    company_id = fields.Many2one('res.company', string='公司', store=True,
                                 related='requisition_id.company_id')
    issue_line_ids = fields.Many2many(
        'lab.issue.line', 'lab_requisition_line_issue_line_rel',
        'requisition_line_id', 'issue_line_id', string='实际领用明细',
        help='下一段按单发袋时回填；P0 不写入。')

    @api.constrains('qty_required', 'qty_issued', 'qty_cancelled')
    def _check_quantities(self):
        for line in self:
            if line.qty_required <= 0:
                raise ValidationError(_('用料行的需求数量必须大于 0。'))
            if line.qty_issued < 0 or line.qty_cancelled < 0:
                raise ValidationError(_('已发/已取消数量不能为负数。'))
            # 整袋交付允许已发超过需求（多出的留在项目/借用人处，可走原单归还）；
            # 取消只针对尚未发出的需求，仍不得超过需求数量。
            if line.qty_cancelled > line.qty_required + 1e-9:
                raise ValidationError(_('已取消数量不能超过需求数量。'))

    def _lab_line_dict(self):
        self.ensure_one()
        return {
            'requisition_line_id': self.id,
            'bom_line_id': self.bom_line_id.id or None,
            'item_key': self.item_key,
            'catalog_code': self.catalog_code or None,
            'product_template_id': self.product_tmpl_id.id or None,
            'product_template_name': self.product_tmpl_id.name or None,
            'sn': self.product_tmpl_id.lab_sn or None,
            'name': self.name or None,
            'mpn': self.mpn or None,
            'package': self.package or None,
            'designators': self.designators or None,
            'source_row': self.source_row or None,
            'substitute_note': self.substitute_note or None,
            'qty_required': self.qty_required,
            'qty_issued': self.qty_issued,
            'qty_cancelled': self.qty_cancelled,
            'qty_outstanding': max(0.0, self.qty_required - self.qty_issued
                                   - self.qty_cancelled),
            'state': self.state,
        }

    @api.model_create_multi
    def create(self, vals_list):
        self.env['lab.workflow.common'].lab_guard_create('用料行')
        return super().create(vals_list)

    def write(self, values):
        if not in_internal_service():
            raise AccessError(_('用料行只能由服务端用料流程写入。'))
        return super().write(values)

    def unlink(self):
        self.env['lab.workflow.common'].lab_guard_unlink(self, '用料行')