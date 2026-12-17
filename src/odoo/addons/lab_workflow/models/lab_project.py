# -*- coding: utf-8 -*-
"""项目与 BOM 版本：lab.project / lab.project.bom / lab.project.bom.line。

P0 规则：

* 项目是业务记录，不改变 ``product.template.categ_id`` 或库存库位
* BOM 每次 ``snapshot_hash`` 变化生成新版本；相同 hash 复用原版本；历史版本只读
* 同项目同 BOM 可以多行引用同一 item_key，需求分别保留（归组在服务层做）
* 所有写入只允许服务端业务方法（``internal_service``），直接 ORM
  create/write/unlink 一律拒绝；读取由 ACL + 记录规则控制
"""

from odoo import _, api, fields, models
from odoo.exceptions import AccessError, ValidationError

from ..tools import project_materials
from .lab_workflow_common import in_internal_service


class LabProject(models.Model):
    _name = 'lab.project'
    _description = '实验室项目'
    _order = 'id desc'
    _rec_name = 'name'
    _check_company_auto = True

    name = fields.Char(string='项目名称', required=True, index=True)
    description = fields.Text(string='项目说明')
    owner_id = fields.Many2one('res.users', string='负责人', required=True, index=True,
                               default=lambda self: self.env.uid)
    member_ids = fields.Many2many(
        'res.users', 'lab_project_member_rel', 'project_id', 'user_id',
        string='项目成员', help='可见成员（含负责人）。')
    company_id = fields.Many2one('res.company', string='公司', required=True, index=True,
                                 default=lambda self: self.env.company)
    active = fields.Boolean(string='启用', default=True)
    planned_sets = fields.Integer(string='计划套数', default=1,
                                  help='项目计划生产的套数；缺料按单套用量 × 计划套数计算。')
    bom_ids = fields.One2many('lab.project.bom', 'project_id', string='BOM 版本')
    board_ids = fields.One2many('lab.project.board', 'project_id', string='子板')
    requisition_ids = fields.One2many('lab.material.requisition', 'project_id',
                                      string='用料单')

    def _lab_project_dict(self):
        self.ensure_one()
        return {
            'project_id': self.id,
            'name': self.name,
            'description': self.description or None,
            'owner_id': self.owner_id.id,
            'owner_name': self.owner_id.name or None,
            'member_ids': [{'user_id': user.id, 'name': user.name}
                           for user in self.member_ids],
            'company_id': self.company_id.id,
            'active': self.active,
            'planned_sets': self.planned_sets,
            'bom_count': len(self.bom_ids),
            'board_count': len(self.board_ids),
            'requisition_count': len(self.requisition_ids),
            'create_date': fields.Datetime.to_string(self.create_date)
            if self.create_date else None,
        }

    @api.model_create_multi
    def create(self, vals_list):
        self.env['lab.workflow.common'].lab_guard_create('项目')
        return super().create(vals_list)

    def write(self, values):
        if not in_internal_service():
            raise AccessError(_('项目只能通过 /lab/api 项目接口创建或修改。'))
        return super().write(values)

    def unlink(self):
        self.env['lab.workflow.common'].lab_guard_unlink(self, '项目')


class LabProjectBoard(models.Model):
    _name = 'lab.project.board'
    _description = '项目子板（一块 PCB）'
    _order = 'sequence, id'
    _check_company_auto = True

    project_id = fields.Many2one('lab.project', string='项目', required=True,
                                 index=True, ondelete='cascade', check_company=True)
    company_id = fields.Many2one('res.company', string='公司', store=True,
                                 related='project_id.company_id')
    name = fields.Char(string='板卡名称', required=True)
    code = fields.Char(string='EDA 板卡标识', index=True,
                       help='EDA 工程里的 PCB 名称/UUID，用于同步时对齐。')
    multiplier = fields.Integer(string='单机倍率', default=1,
                                help='这块板在一台整机中的数量；缺料按计划套数 × 倍率 × 单套用量计算。')
    sequence = fields.Integer(string='顺序', default=10)
    active = fields.Boolean(string='启用', default=True)
    note = fields.Text(string='备注')
    thumbnail = fields.Binary(string='PCB 缩略图', attachment=True)
    ibom_json = fields.Text(string='iBOM 坐标/底图元数据')
    ibom_sha256 = fields.Char(string='iBOM 摘要', index=True)
    ibom_updated_at = fields.Datetime(string='iBOM 更新时间')
    bom_ids = fields.One2many('lab.project.bom', 'board_id', string='BOM 版本')

    @api.constrains('multiplier')
    def _check_multiplier(self):
        for board in self:
            if board.multiplier < 1:
                raise ValidationError(_('单机倍率必须大于 0。'))

    def _lab_board_dict(self):
        self.ensure_one()
        return {
            'board_id': self.id,
            'project_id': self.project_id.id,
            'name': self.name,
            'code': self.code or None,
            'multiplier': self.multiplier,
            'sequence': self.sequence,
            'active': self.active,
            'note': self.note or None,
            'has_thumbnail': bool(self.thumbnail),
            'has_ibom': bool(self.ibom_json),
            'ibom_sha256': self.ibom_sha256 or None,
            'ibom_updated_at': fields.Datetime.to_string(self.ibom_updated_at)
            if self.ibom_updated_at else None,
            'bom_count': len(self.bom_ids),
        }

    @api.model_create_multi
    def create(self, vals_list):
        self.env['lab.workflow.common'].lab_guard_create('项目子板')
        return super().create(vals_list)

    def write(self, values):
        if not in_internal_service():
            raise AccessError(_('项目子板只能通过项目接口创建或修改。'))
        return super().write(values)

    def unlink(self):
        self.env['lab.workflow.common'].lab_guard_unlink(self, '项目子板')


class LabProjectBom(models.Model):
    _name = 'lab.project.bom'
    _description = '项目 BOM 版本'
    _order = 'version desc, id desc'
    _rec_name = 'version'
    _check_company_auto = True

    project_id = fields.Many2one('lab.project', string='项目', required=True,
                                 index=True, ondelete='cascade', check_company=True)
    board_id = fields.Many2one('lab.project.board', string='项目子板', index=True,
                               ondelete='set null', check_company=True)
    version = fields.Integer(string='版本', required=True, index=True)
    source = fields.Selection([('eda', 'EDA'), ('csv', 'CSV'), ('manual', '手工')],
                              string='来源', default='manual', required=True)
    source_ref = fields.Char(string='来源引用', help='EDA 工程名或导入文件名。')
    snapshot_hash = fields.Char(string='快照哈希', required=True, index=True)
    state = fields.Selection([('draft', '草稿'), ('confirmed', '已确认')],
                             string='状态', default='draft', required=True, index=True)
    created_by = fields.Many2one('res.users', string='创建人', required=True,
                                 default=lambda self: self.env.uid)
    confirmed_at = fields.Datetime(string='确认时间')
    company_id = fields.Many2one('res.company', string='公司', store=True,
                                 related='project_id.company_id')
    line_ids = fields.One2many('lab.project.bom.line', 'bom_id', string='BOM 行',
                               copy=False)

    _version_uniq = models.Constraint(
        'unique(project_id, version)',
        '同一项目的 BOM 版本号必须唯一。',
    )
    _snapshot_uniq = models.Constraint(
        'unique(project_id, board_id, snapshot_hash)',
        '同一项目同一子板的相同 BOM 快照只能保存一次。',
    )

    @api.constrains('version')
    def _check_version(self):
        for bom in self:
            if bom.version <= 0:
                raise ValidationError(_('BOM 版本号必须大于 0。'))

    def _lab_bom_dict(self, with_lines=False):
        self.ensure_one()
        data = {
            'bom_id': self.id,
            'project_id': self.project_id.id,
            'board_id': self.board_id.id or None,
            'version': self.version,
            'source': self.source,
            'source_ref': self.source_ref or None,
            'snapshot_hash': self.snapshot_hash,
            'state': self.state,
            'created_by': self.created_by.id,
            'created_by_name': self.created_by.name or None,
            'confirmed_at': fields.Datetime.to_string(self.confirmed_at)
            if self.confirmed_at else None,
            'line_count': len(self.line_ids),
        }
        if with_lines:
            data['lines'] = [line._lab_bom_line_dict() for line in self.line_ids]
        return data

    @api.model_create_multi
    def create(self, vals_list):
        self.env['lab.workflow.common'].lab_guard_create('BOM 版本')
        return super().create(vals_list)

    def write(self, values):
        if not in_internal_service():
            raise AccessError(_('BOM 版本只能由服务端业务方法写入，历史版本不可直接修改。'))
        return super().write(values)

    def unlink(self):
        self.env['lab.workflow.common'].lab_guard_unlink(self, 'BOM 版本')


class LabProjectBomLine(models.Model):
    _name = 'lab.project.bom.line'
    _description = '项目 BOM 行'
    _order = 'sequence, id'
    _check_company_auto = True

    bom_id = fields.Many2one('lab.project.bom', string='BOM 版本', required=True,
                             index=True, ondelete='cascade', check_company=True)
    sequence = fields.Integer(string='顺序', default=10)
    item_key = fields.Char(string='物料键', required=True, index=True,
                           help='lcsc:C123 或 lab:<id>')
    catalog_code = fields.Char(string='立创 C 编号', index=True)
    product_tmpl_id = fields.Many2one('product.template', string='已确认物料档案',
                                      ondelete='restrict', index=True,
                                      help='确认后的本地档案；未匹配可为空。')
    selected_template_id = fields.Many2one(
        'product.template', string='用户选定 SN 档案', ondelete='restrict',
        help='同一 C 号有多个本地档案时，用户明确选择的那个。')
    name = fields.Char(string='名称')
    mpn = fields.Char(string='型号')
    package = fields.Char(string='封装')
    designators = fields.Text(string='位号')
    qty_per_set = fields.Float(string='单套用量', digits='Product Unit', required=True)
    source_row = fields.Char(string='来源行号')
    substitute_note = fields.Text(string='替代说明')
    is_self_supplied = fields.Boolean(
        string='需另购/自备件', default=False,
        help='勾选后该行归入独立「需另购/自备」桶，不计入实验室仓库缺料，也不压低项目配套率。')
    alternate_codes_json = fields.Text(
        string='替代料清单 (JSON)',
        help='JSON 数组：[{"lcsc_code": "C123", "source": "equivalent|value_match|manual", "note": "..."}]')
    company_id = fields.Many2one('res.company', string='公司', store=True,
                                 related='bom_id.company_id')

    @api.constrains('qty_per_set')
    def _check_qty_per_set(self):
        for line in self:
            if line.qty_per_set <= 0:
                raise ValidationError(_('BOM 行的单套用量必须大于 0。'))

    def _lab_bom_line_dict(self):
        self.ensure_one()
        try:
            alternates = project_materials.parse_alternates(self.alternate_codes_json)
        except project_materials.MaterialError:
            alternates = []
        return {
            'bom_line_id': self.id,
            'sequence': self.sequence,
            'item_key': self.item_key,
            'catalog_code': self.catalog_code or None,
            'product_template_id': self.product_tmpl_id.id or None,
            'selected_template_id': self.selected_template_id.id or None,
            'name': self.name or None,
            'mpn': self.mpn or None,
            'package': self.package or None,
            'designators': self.designators or None,
            'qty_per_set': self.qty_per_set,
            'source_row': self.source_row or None,
            'substitute_note': self.substitute_note or None,
            'is_self_supplied': bool(self.is_self_supplied),
            'alternates': alternates,
        }

    @api.model_create_multi
    def create(self, vals_list):
        self.env['lab.workflow.common'].lab_guard_create('BOM 行')
        return super().create(vals_list)

    def write(self, values):
        if not in_internal_service():
            raise AccessError(_('BOM 行只能由服务端业务方法写入，历史版本不可直接修改。'))
        return super().write(values)

    def unlink(self):
        self.env['lab.workflow.common'].lab_guard_unlink(self, 'BOM 行')