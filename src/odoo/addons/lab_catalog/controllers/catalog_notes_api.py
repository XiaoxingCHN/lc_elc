# -*- coding: utf-8 -*-
"""器件团队笔记 JSON-RPC 接口（/lab/api/catalog/notes/*）。"""

from odoo import http
from odoo.http import request

from odoo.addons.lab_catalog.tools import part_notes

from .envelope import (
    FORBIDDEN, NOT_FOUND, VALIDATION_ERROR, LabApiError, api_route,
    as_int, require,
)


class LabCatalogNotesController(http.Controller):

    @http.route('/lab/api/catalog/notes/list', type='jsonrpc', auth='user',
                methods=['POST'], csrf=False)
    @api_route
    def catalog_notes_list(self, params):
        limit = as_int(params.get('limit'), 'limit', default=50,
                       minimum=1, maximum=200)
        raw_tmpl = params.get('product_tmpl_id')
        if raw_tmpl in (None, '', False):
            raw_tmpl = params.get('product_template_id')
        try:
            return request.env['lab.part.note'].list_notes(
                catalog_code=params.get('catalog_code'),
                product_tmpl_id=raw_tmpl,
                item_key=params.get('item_key'),
                kind=params.get('kind'),
                limit=limit,
            )
        except part_notes.PartNoteError as exc:
            raise LabApiError(VALIDATION_ERROR, exc.message, exc.fields()) from exc

    @http.route('/lab/api/catalog/notes/create', type='jsonrpc', auth='user',
                methods=['POST'], csrf=False)
    @api_route
    def catalog_notes_create(self, params):
        try:
            clean = part_notes.validate_note_payload(params)
        except part_notes.PartNoteError as exc:
            raise LabApiError(VALIDATION_ERROR, exc.message, exc.fields()) from exc

        tid = clean.get('product_tmpl_id')
        if tid:
            tmpl = request.env['product.template'].browse(tid).exists()
            if not tmpl:
                raise LabApiError(
                    NOT_FOUND,
                    '本地物料档案不存在或无权访问（id=%s）。' % tid,
                    {'product_tmpl_id': 'not_found'},
                )

        Note = request.env['lab.part.note']
        Note.check_access_rights('create')
        note = Note.create({
            'catalog_code': clean['catalog_code'] or False,
            'product_tmpl_id': tid or False,
            'kind': clean['kind'],
            'title': clean['title'] or False,
            'body': clean['body'],
            'substitute_code': clean['substitute_code'] or False,
            'author_id': request.env.uid,
        })
        return {
            'note_id': note.id,
            'note': note._to_dict(),
        }

    @http.route('/lab/api/catalog/notes/archive', type='jsonrpc', auth='user',
                methods=['POST'], csrf=False)
    @api_route
    def catalog_notes_archive(self, params):
        raw_id = params.get('note_id')
        if raw_id in (None, '', False):
            raw_id = params.get('id')
        note_id = as_int(raw_id, 'note_id', minimum=1)
        require(note_id, '缺少 note_id。', {'note_id': 'required'})

        Note = request.env['lab.part.note']
        note = Note.with_context(active_test=False).browse(note_id).exists()
        if not note:
            raise LabApiError(
                NOT_FOUND,
                '笔记不存在（id=%s）。' % note_id,
                {'note_id': 'not_found'},
            )
        if not note._can_archive_record():
            raise LabApiError(
                FORBIDDEN,
                '只有笔记作者或库存管理员可以归档该笔记。',
                {'note_id': 'forbidden'},
            )
        if note.active:
            note.write({'active': False})
        return {
            'note_id': note.id,
            'archived': True,
        }
