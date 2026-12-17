# -*- coding: utf-8 -*-
"""器件团队笔记模型：避坑 / 平替 / 资料。"""

from odoo import api, fields, models
from odoo.exceptions import AccessError, ValidationError

from ..tools import part_notes


class LabPartNote(models.Model):
    _name = 'lab.part.note'
    _description = '器件团队笔记'
    _order = 'create_date desc, id desc'
    _rec_name = 'title'

    catalog_code = fields.Char(string='立创 C 编号', index=True)
    product_tmpl_id = fields.Many2one(
        'product.template', string='本地物料档案',
        ondelete='cascade', index=True,
    )
    kind = fields.Selection(
        [
            ('pitfall', '避坑'),
            ('substitute', '平替'),
            ('doc', '资料'),
        ],
        string='类型',
        required=True,
        default='pitfall',
        index=True,
    )
    title = fields.Char(string='标题')
    body = fields.Text(string='正文', required=True)
    substitute_code = fields.Char(string='平替 C 编号', index=True)
    active = fields.Boolean(string='有效', default=True, index=True)
    author_id = fields.Many2one(
        'res.users', string='作者', required=True,
        default=lambda self: self.env.uid, index=True,
    )

    @api.model
    def _is_note_manager(self):
        if self.env.su:
            return True
        user = self.env.user
        if (user.has_group('base.group_system')
                or user.has_group('lab_catalog.group_lab_catalog_manager')):
            return True
        mgr_group = self.env.ref(
            'lab_workflow.group_lab_manager', raise_if_not_found=False)
        return bool(mgr_group and user.has_group('lab_workflow.group_lab_manager'))

    def _can_archive_record(self):
        self.ensure_one()
        if self._is_note_manager():
            return True
        return self.author_id.id == self.env.uid

    def _to_dict(self):
        self.ensure_one()
        return {
            'id': self.id,
            'note_id': self.id,
            'catalog_code': self.catalog_code or None,
            'product_tmpl_id': self.product_tmpl_id.id or None,
            'kind': self.kind,
            'kind_label': part_notes.NOTE_KIND_LABELS.get(self.kind, self.kind),
            'title': self.title or None,
            'body': self.body or '',
            'substitute_code': self.substitute_code or None,
            'active': bool(self.active),
            'author_id': self.author_id.id or None,
            'author_name': self.author_id.name or None,
            'can_archive': self._can_archive_record(),
            'create_date': (
                fields.Datetime.to_string(self.create_date)
                if self.create_date else None
            ),
            'write_date': (
                fields.Datetime.to_string(self.write_date)
                if self.write_date else None
            ),
        }

    @api.model_create_multi
    def create(self, vals_list):
        cleaned_list = []
        for vals in vals_list:
            try:
                clean = part_notes.validate_note_payload(vals or {})
            except part_notes.PartNoteError as exc:
                raise ValidationError(exc.message) from exc
            record_vals = {
                'catalog_code': clean['catalog_code'] or False,
                'product_tmpl_id': clean['product_tmpl_id'] or False,
                'kind': clean['kind'],
                'title': clean['title'] or False,
                'body': clean['body'],
                'substitute_code': clean['substitute_code'] or False,
                'active': bool((vals or {}).get('active', True)),
                'author_id': (
                    (vals or {}).get('author_id') or self.env.uid
                    if self.env.su else self.env.uid
                ),
            }
            cleaned_list.append(record_vals)
        return super().create(cleaned_list)

    def write(self, vals):
        is_mgr = self._is_note_manager()
        for rec in self:
            if not is_mgr and rec.author_id.id != self.env.uid:
                raise AccessError('只有笔记作者或库存管理员可以修改或归档该笔记。')

        if any(k in vals for k in (
            'catalog_code', 'product_tmpl_id', 'kind', 'title', 'body', 'substitute_code'
        )):
            for rec in self:
                merged = {
                    'catalog_code': vals.get('catalog_code', rec.catalog_code),
                    'product_tmpl_id': vals.get(
                        'product_tmpl_id', rec.product_tmpl_id.id or None),
                    'kind': vals.get('kind', rec.kind),
                    'title': vals.get('title', rec.title),
                    'body': vals.get('body', rec.body),
                    'substitute_code': vals.get('substitute_code', rec.substitute_code),
                }
                try:
                    clean = part_notes.validate_note_payload(merged)
                except part_notes.PartNoteError as exc:
                    raise ValidationError(exc.message) from exc
                per_vals = dict(vals)
                if not is_mgr and 'author_id' in per_vals:
                    per_vals.pop('author_id')
                per_vals.update({
                    'catalog_code': clean['catalog_code'] or False,
                    'product_tmpl_id': clean['product_tmpl_id'] or False,
                    'kind': clean['kind'],
                    'title': clean['title'] or False,
                    'body': clean['body'],
                    'substitute_code': clean['substitute_code'] or False,
                })
                super(LabPartNote, rec).write(per_vals)
            return True

        safe_vals = dict(vals)
        if not is_mgr and 'author_id' in safe_vals:
            safe_vals.pop('author_id')
        return super().write(safe_vals)

    def unlink(self):
        if not self._is_note_manager():
            raise AccessError('只有管理员可以删除笔记；普通成员请使用归档。')
        return super().unlink()

    @api.model
    def list_notes(self, catalog_code=None, product_tmpl_id=None, item_key=None,
                   kind=None, limit=50):
        self.check_access_rights('read')
        norm_code, tid = part_notes.parse_target(
            catalog_code=catalog_code,
            product_tmpl_id=product_tmpl_id,
            item_key=item_key,
        )
        kind_filter = None
        if kind not in (None, '', False):
            kind_filter = part_notes.validate_kind(kind)

        try:
            page_limit = max(1, min(int(limit or 50), 200))
        except (TypeError, ValueError):
            page_limit = 50

        base_domain = [('active', '=', True)]
        if norm_code and tid:
            base_domain += ['|', ('catalog_code', '=', norm_code),
                            ('product_tmpl_id', '=', tid)]
        elif norm_code:
            base_domain.append(('catalog_code', '=', norm_code))
        else:
            base_domain.append(('product_tmpl_id', '=', tid))

        counts = {
            k: self.search_count(base_domain + [('kind', '=', k)])
            for k in part_notes.NOTE_KINDS
        }
        counts['total'] = sum(counts.values())

        domain = list(base_domain)
        if kind_filter:
            domain.append(('kind', '=', kind_filter))

        notes = self.search(domain, order='create_date desc, id desc', limit=page_limit)
        return {
            'notes': [note._to_dict() for note in notes],
            'counts': counts,
        }
