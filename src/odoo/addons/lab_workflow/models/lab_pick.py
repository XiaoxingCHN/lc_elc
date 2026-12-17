# -*- coding: utf-8 -*-
"""拣货单：EDA/Web 先软预占实物袋，货架扫码后才过 stock.move。

软预占不写 stock.quant / stock.move，只锁业务行与拣货单状态；过期自动释放。
"""

from odoo import _, api, fields, models
from odoo.exceptions import AccessError

from .lab_workflow_common import in_internal_service

PICK_STATES = [
    ('reserved', '待拣货'),
    ('picking', '拣货中'),
    ('partial', '部分完成'),
    ('picked', '已完成'),
    ('expired', '已过期'),
    ('cancelled', '已取消'),
]

PICK_LINE_STATES = [
    ('reserved', '待拣'),
    ('picked', '已拣'),
    ('cancelled', '已取消'),
    ('expired', '已过期'),
]


class LabPickOrder(models.Model):
    _name = 'lab.pick.order'
    _description = '实验室拣货单'
    _order = 'id desc'
    _rec_name = 'name'
    _check_company_auto = True

    name = fields.Char(string='拣货单号', required=True, index=True, copy=False)
    company_id = fields.Many2one('res.company', string='公司', required=True,
                                 index=True, default=lambda self: self.env.company)
    project_id = fields.Many2one('lab.project', string='项目', required=True,
                                 index=True, ondelete='restrict', check_company=True)
    board_id = fields.Many2one('lab.project.board', string='项目子板', index=True,
                               ondelete='set null', check_company=True)
    requester_id = fields.Many2one('res.users', string='发起人', required=True,
                                   index=True, default=lambda self: self.env.uid)
    borrower_id = fields.Many2one('res.users', string='领用人', required=True,
                                  index=True)
    channel = fields.Selection([('eda', 'EDA 插件'), ('web', '网页'),
                                ('client', '客户端')],
                               string='来源', default='web', required=True)
    state = fields.Selection(PICK_STATES, string='状态', default='reserved',
                             required=True, index=True)
    request_key = fields.Char(string='请求号', index=True, copy=False)
    source_ref = fields.Char(string='来源说明')
    note = fields.Text(string='备注')
    expires_at = fields.Datetime(string='过期时间', required=True, index=True)
    line_ids = fields.One2many('lab.pick.line', 'order_id', string='明细')

    @api.model_create_multi
    def create(self, vals_list):
        self.env['lab.workflow.common'].lab_guard_create('拣货单')
        for values in vals_list:
            if not values.get('name'):
                values['name'] = self.env['ir.sequence'].next_by_code(
                    'lab.pick.order') or 'PK-NEW'
        return super().create(vals_list)

    def write(self, values):
        if not in_internal_service():
            raise AccessError(_('拣货单只能通过 /lab/api 拣货接口修改。'))
        return super().write(values)

    def unlink(self):
        self.env['lab.workflow.common'].lab_guard_unlink(self, '拣货单')

    @api.model
    def _lab_expire_picks(self):
        """cron 入口：过期拣货单释放（不写库存）。"""
        return self.env['lab.workflow.common']._lab_expire_picks()

    def _lab_pick_dict(self, with_lines=False):
        self.ensure_one()
        data = {
            'pick_order_id': self.id,
            'name': self.name,
            'project_id': self.project_id.id,
            'project_name': self.project_id.name,
            'board_id': self.board_id.id or None,
            'board_name': self.board_id.name if self.board_id else None,
            'requester_id': self.requester_id.id,
            'borrower_id': self.borrower_id.id,
            'channel': self.channel,
            'state': self.state,
            'expires_at': fields.Datetime.to_string(self.expires_at),
            'source_ref': self.source_ref or None,
            'note': self.note or None,
            'line_count': len(self.line_ids),
        }
        if with_lines:
            data['lines'] = [line._lab_pick_line_dict() for line in self.line_ids]
        return data


class LabPickLine(models.Model):
    _name = 'lab.pick.line'
    _description = '拣货单明细'
    _order = 'id'
    _check_company_auto = True

    order_id = fields.Many2one('lab.pick.order', string='拣货单', required=True,
                               index=True, ondelete='cascade', check_company=True)
    company_id = fields.Many2one('res.company', string='公司', store=True,
                                 related='order_id.company_id')
    bag_id = fields.Many2one('lab.bag', string='实物袋', required=True,
                             index=True, ondelete='restrict', check_company=True)
    product_tmpl_id = fields.Many2one('product.template', string='物料',
                                      related='bag_id.product_tmpl_id', store=True)
    quantity = fields.Float(string='预占数量', digits='Product Unit', required=True)
    state = fields.Selection(PICK_LINE_STATES, string='状态', default='reserved',
                             required=True, index=True)
    issue_line_id = fields.Many2one('lab.issue.line', string='实际领用行',
                                    ondelete='set null', copy=False)
    picked_by = fields.Many2one('res.users', string='拣货人', ondelete='set null')
    picked_at = fields.Datetime(string='拣货时间')
    note = fields.Text(string='备注')
    active_key = fields.Char(string='活动占用键', index=True, copy=False,
                             help='活动明细写入袋 id，关闭后置空；唯一约束防止同袋双锁。')

    _active_uniq = models.Constraint(
        'unique(active_key)',
        '同一实物袋同时只能有一个活动拣货明细。',
    )

    def _lab_pick_line_dict(self):
        self.ensure_one()
        bag = self.bag_id
        return {
            'pick_line_id': self.id,
            'pick_order_id': self.order_id.id,
            'bag_id': bag.id,
            'trace_code': bag.trace_code,
            'product_template_id': bag.product_tmpl_id.id,
            'item_key': self.env['lab.workflow.common'].lab_item_key_for_template(
                bag.product_tmpl_id),
            'sn': bag.product_tmpl_id.lab_sn or None,
            'name': bag.product_tmpl_id.name or None,
            'location_code': bag.location_id.lab_code or None,
            'location_path': bag.location_id.complete_name or bag.location_id.display_name,
            'quantity': self.quantity,
            'state': self.state,
            'issue_line_id': self.issue_line_id.id or None,
            'picked_at': fields.Datetime.to_string(self.picked_at)
            if self.picked_at else None,
        }