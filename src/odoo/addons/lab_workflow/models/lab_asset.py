# -*- coding: utf-8 -*-
"""项目工程资料：整工程备份、BOM/坐标 CSV、PCB PDF/iBOM、缩略图。"""

from odoo import _, api, fields, models
from odoo.exceptions import AccessError

from .lab_workflow_common import in_internal_service

ASSET_KINDS = [
    ('project_archive', '整工程备份'),
    ('bom_csv', 'BOM CSV'),
    ('pnp_csv', '位号坐标 CSV'),
    ('pcb_pdf', 'PCB PDF'),
    ('ibom_html', '交互式 BOM'),
    ('thumbnail', 'PCB 缩略图'),
    ('other', '其他'),
]


class LabProjectAsset(models.Model):
    _name = 'lab.project.asset'
    _description = '项目工程资料'
    _order = 'id desc'
    _rec_name = 'name'
    _check_company_auto = True

    name = fields.Char(string='文件名', required=True)
    project_id = fields.Many2one('lab.project', string='项目', required=True,
                                 index=True, ondelete='cascade', check_company=True)
    board_id = fields.Many2one('lab.project.board', string='项目子板', index=True,
                               ondelete='set null', check_company=True)
    company_id = fields.Many2one('res.company', string='公司', store=True,
                                 related='project_id.company_id')
    kind = fields.Selection(ASSET_KINDS, string='资料类型', required=True, index=True)
    mimetype = fields.Char(string='MIME')
    size = fields.Integer(string='字节数', required=True)
    sha256 = fields.Char(string='SHA-256', required=True, index=True)
    file = fields.Binary(string='文件', attachment=True, required=True)
    uploaded_by = fields.Many2one('res.users', string='上传人', index=True,
                                  default=lambda self: self.env.uid)
    source = fields.Selection([('eda', 'EDA 插件'), ('web', '网页'),
                               ('manual', '手工')],
                              string='来源', default='web', required=True)
    eda_project_uuid = fields.Char(string='EDA 工程 UUID', index=True)
    eda_board_uuid = fields.Char(string='EDA 板卡 UUID', index=True)
    note = fields.Text(string='备注')

    @api.model_create_multi
    def create(self, vals_list):
        self.env['lab.workflow.common'].lab_guard_create('项目工程资料')
        return super().create(vals_list)

    def write(self, values):
        if not in_internal_service():
            raise AccessError(_('项目工程资料只能由上传接口写入。'))
        return super().write(values)

    def unlink(self):
        self.env['lab.workflow.common'].lab_guard_unlink(self, '项目工程资料')

    def _lab_asset_dict(self, with_content=False):
        self.ensure_one()
        data = {
            'asset_id': self.id,
            'project_id': self.project_id.id,
            'board_id': self.board_id.id or None,
            'name': self.name,
            'kind': self.kind,
            'mimetype': self.mimetype or None,
            'size': self.size,
            'sha256': self.sha256,
            'source': self.source,
            'uploaded_by': self.uploaded_by.id,
            'uploaded_by_name': self.uploaded_by.name or None,
            'create_date': fields.Datetime.to_string(self.create_date)
            if self.create_date else None,
            'eda_project_uuid': self.eda_project_uuid or None,
            'eda_board_uuid': self.eda_board_uuid or None,
            'note': self.note or None,
        }
        if with_content:
            data['file_base64'] = self.file.decode('ascii') if self.file else None
        return data