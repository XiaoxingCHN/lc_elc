# -*- coding: utf-8 -*-
"""product.template 扩展：立创商城信息与实验室自有字段。

映射关系（源系统 components 表）：
    internal_code      -> default_code（内部参考，唯一）
    part_number(C码)   -> lab_lcsc_code
    mpn                -> lab_mpn
    brand              -> lab_brand
    package_name       -> lab_package
    description        -> lab_description
    specifications     -> lab_specifications（JSON 字符串）
    datasheet_url      -> lab_datasheet_url
    source_url         -> lab_source_url
    image_url          -> image_1920
"""
from odoo import api, fields, models
from odoo.exceptions import ValidationError

from ..tools.param_search import build_search_specs

import logging

_logger = logging.getLogger(__name__)

# SN 序列标识（ir.sequence）
SN_SEQUENCE_CODE = 'lab.component.sn'


class ProductTemplate(models.Model):
    _inherit = 'product.template'

    def _default_lab_sn(self):
        """生成实验室内部 SN：LAB-000001 / LAB-000002 ...

        序列不存在时懒创建（省掉一个额外的 data 文件，也避免升级顺序问题）。
        沿用源系统 internal_code 的 LAB-%06d 格式，手机端 / EDA 插件无需改动即可识别。
        """
        val = self.env['ir.sequence'].next_by_code(SN_SEQUENCE_CODE)
        if not val:
            self.env['ir.sequence'].sudo().create({
                'name': '实验室元器件 SN',
                'code': SN_SEQUENCE_CODE,
                'prefix': 'LAB-',
                'padding': 6,
                'number_increment': 1,
                'number_next': 1,
                'company_id': False,
            })
            val = self.env['ir.sequence'].next_by_code(SN_SEQUENCE_CODE)
        return val or ''

    lab_sn = fields.Char(
        string='SN 码', copy=False, index=True,
        default=_default_lab_sn,
        help='实验室内部唯一编号，独立于立创商城。'
             '自来料 / 立创上没有的器件靠它做唯一识别，可打印成条码贴在料盒上。')

    lab_lcsc_code = fields.Char(
        string='立创商城编号', copy=False, index=True,
        help='立创商城 C 编号，如 C123456；手动物料留空')
    lab_mpn = fields.Char(
        string='制造商型号 (MPN)', index=True)
    lab_brand = fields.Char(string='品牌')
    lab_package = fields.Char(string='封装')
    lab_description = fields.Text(string='器件描述')
    lab_specifications = fields.Text(
        string='规格参数 (JSON)',
        help='键值对 JSON 字符串，例如 {"阻值": "270Ω", "精度": "±1%"}')
    lab_search_specs = fields.Text(
        string='参数检索文本', compute='_compute_lab_search_specs', store=True,
        help='由规格参数归一化得到的只读检索文本；不可手工编辑。')
    lab_datasheet_url = fields.Char(string='数据手册链接')
    lab_source_url = fields.Char(string='来源链接')
    lab_low_stock_threshold = fields.Integer(
        string='低库存阈值',
        default=-1,
        help='-1 表示继承全局默认；0 表示关闭该件低库存预警；>0 为单件阈值。',
    )

    @api.constrains('lab_low_stock_threshold')
    def _check_lab_low_stock_threshold(self):
        for rec in self:
            if rec.lab_low_stock_threshold is not False and rec.lab_low_stock_threshold < -1:
                raise ValidationError(
                    '低库存阈值不能小于 -1（-1 表示继承全局默认，0 表示关闭预警，正数为单件阈值）。'
                )

    @api.depends('lab_specifications')
    def _compute_lab_search_specs(self):
        for rec in self:
            rec.lab_search_specs = build_search_specs(rec.lab_specifications or '')

    def init(self):
        """Create the optional trigram index without breaking an installation."""
        cr = self.env.cr
        cr.execute('SAVEPOINT lc_inv_trgm')
        try:
            cr.execute('CREATE EXTENSION IF NOT EXISTS pg_trgm')
            cr.execute(
                'CREATE INDEX IF NOT EXISTS product_template_lab_search_specs_trgm_idx '
                'ON product_template USING gin (lab_search_specs gin_trgm_ops)')
            cr.execute('RELEASE SAVEPOINT lc_inv_trgm')
            _logger.info('lab_inventory: product_template trigram index ready')
        except Exception as exc:
            cr.execute('ROLLBACK TO SAVEPOINT lc_inv_trgm')
            _logger.warning('lab_inventory: trigram index skipped: %s', exc)

    @api.constrains('lab_sn')
    def _check_lab_sn_unique(self):
        """SN 必须全局唯一（同一 SN 不能挂两个物料）。"""
        for rec in self:
            if not rec.lab_sn:
                continue
            dup = self.search([('lab_sn', '=', rec.lab_sn),
                               ('id', '!=', rec.id)], limit=1)
            if dup:
                raise ValidationError(
                    'SN 码「%s」已被「%s」占用，请换一个！'
                    % (rec.lab_sn, dup.display_name))
