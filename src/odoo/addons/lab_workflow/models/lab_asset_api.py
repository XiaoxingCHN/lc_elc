# -*- coding: utf-8 -*-
"""项目工程资料的上传/查询/下载（服务端校验与去重）。"""

import base64
import hashlib

from odoo import api, models

from .lab_workflow_common import LabApiError, internal_only

MAX_ASSET_BYTES = 128 * 1024 * 1024
ASSET_KINDS = {
    'project_archive', 'bom_csv', 'pnp_csv', 'pcb_pdf', 'ibom_html',
    'thumbnail', 'other',
}


class LabWorkflowAssetApi(models.AbstractModel):
    _inherit = 'lab.workflow.common'

    @api.model
    def _lab_asset_project(self, params):
        project = self._lab_project_get(params.get('project_id'))
        board = None
        if params.get('board_id'):
            board = self._lab_project_submit_board(project, params)
        return project, board

    @api.model
    @internal_only
    def lab_project_asset_store(self, params):
        project, board = self._lab_asset_project(params)
        kind = params.get('kind')
        if kind not in ASSET_KINDS:
            raise LabApiError.validation('资料类型无效', {'kind': 'invalid'})
        content = params.get('content')
        if not isinstance(content, (bytes, bytearray)) or not content:
            raise LabApiError.validation('文件内容为空', {'file': 'required'})
        if len(content) > MAX_ASSET_BYTES:
            raise LabApiError.validation(
                '单个文件不能超过 %s MB' % (MAX_ASSET_BYTES // 1024 // 1024),
                {'file': 'too_large'})
        name = (params.get('name') or 'file').strip()[:200] or 'file'
        digest = hashlib.sha256(content).hexdigest()
        Asset = self.env['lab.project.asset'].sudo()
        existing = Asset.search([
            ('project_id', '=', project.id),
            ('board_id', '=', board.id if board else False),
            ('kind', '=', kind),
            ('sha256', '=', digest),
        ], limit=1)
        if existing:
            data = existing._lab_asset_dict()
            data['duplicated'] = True
            return data
        asset = Asset.create({
            'name': name,
            'project_id': project.id,
            'board_id': board.id if board else False,
            'kind': kind,
            'mimetype': (params.get('mimetype') or '')[:120] or False,
            'size': len(content),
            'sha256': digest,
            'file': base64.b64encode(bytes(content)),
            'uploaded_by': self.env.uid,
            'source': params.get('source') if params.get('source') in (
                'eda', 'web', 'manual') else 'web',
            'eda_project_uuid': (params.get('eda_project_uuid') or '')[:64] or False,
            'eda_board_uuid': (params.get('eda_board_uuid') or '')[:64] or False,
            'note': (params.get('note') or '')[:2000] or False,
        })
        data = asset._lab_asset_dict()
        data['duplicated'] = False
        return data

    @api.model
    def lab_project_assets(self, params):
        project, board = self._lab_asset_project(params)
        domain = [('project_id', '=', project.id)]
        if board:
            domain.append(('board_id', '=', board.id))
        kind = params.get('kind')
        if kind:
            if kind not in ASSET_KINDS:
                raise LabApiError.validation('资料类型无效', {'kind': 'invalid'})
            domain.append(('kind', '=', kind))
        assets = self.env['lab.project.asset'].sudo().search(
            domain, limit=100, order='id desc')
        return {
            'project_id': project.id,
            'board_id': board.id if board else None,
            'assets': [asset._lab_asset_dict() for asset in assets],
        }

    @api.model
    def lab_project_asset_detail(self, params):
        asset_id = self.lab_int(params.get('asset_id'), 'asset_id',
                                minimum=1, required=True)
        asset = self.env['lab.project.asset'].sudo().browse(asset_id).exists()
        if not asset:
            raise LabApiError.not_found('工程资料不存在',
                                        {'asset_id': 'not_found'})
        self._lab_project_get(asset.project_id.id)
        return asset._lab_asset_dict(with_content=bool(params.get('content')))

    @api.model
    def lab_project_asset_content(self, asset_id):
        asset_id = self.lab_int(asset_id, 'asset_id', minimum=1, required=True)
        asset = self.env['lab.project.asset'].sudo().browse(asset_id).exists()
        if not asset:
            raise LabApiError.not_found('工程资料不存在',
                                        {'asset_id': 'not_found'})
        self._lab_project_get(asset.project_id.id)
        return asset