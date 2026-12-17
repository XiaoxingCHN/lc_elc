# -*- coding: utf-8 -*-
"""项目用料 P0 JSON-RPC 控制器。

全部 ``type='jsonrpc'`` + ``auth='user'`` + ``methods=['POST']`` + ``csrf=False``；
``@envelope`` 统一信封与 lab 角色门槛，身份只取 ``request.env.uid``。
参数/角色细节在模型层（``lab.workflow.common`` 的 lab_project_api 扩展），
控制器只做"取参数 -> 调模型"。
"""

import logging

from odoo import http
from odoo.http import request

from .lab_api_common import envelope, params

_logger = logging.getLogger(__name__)

API = '/lab/api'
POST = ['POST']


class LabProjectApi(http.Controller):

    # ------------------------------------------------------------------
    # 项目
    # ------------------------------------------------------------------
    @http.route(API + '/projects/list', type='jsonrpc', auth='user',
                methods=POST, csrf=False)
    @envelope
    def projects_list(self, **kwargs):
        data = params()
        return request.env['lab.workflow.common'].lab_projects_list(
            query=data.get('query'),
            cursor=data.get('cursor'),
            limit=data.get('limit'),
        )

    @http.route(API + '/projects/create', type='jsonrpc', auth='user',
                methods=POST, csrf=False)
    @envelope
    def projects_create(self, **kwargs):
        return request.env['lab.workflow.common'].lab_project_create(params())

    @http.route(API + '/projects/detail', type='jsonrpc', auth='user',
                methods=POST, csrf=False)
    @envelope
    def projects_detail(self, **kwargs):
        data = params()
        return request.env['lab.workflow.common'].lab_project_detail(
            data.get('project_id'))

    @http.route(API + '/projects/boards', type='jsonrpc', auth='user',
                methods=POST, csrf=False)
    @envelope
    def projects_boards(self, **kwargs):
        data = params()
        return request.env['lab.workflow.common'].lab_project_boards(
            data.get('project_id'))

    @http.route(API + '/projects/board_create', type='jsonrpc', auth='user',
                methods=POST, csrf=False)
    @envelope
    def projects_board_create(self, **kwargs):
        return request.env['lab.workflow.common'].lab_project_board_create(params())

    @http.route(API + '/projects/board/ibom_save', type='jsonrpc', auth='user',
                methods=POST, csrf=False)
    @envelope
    def projects_board_ibom_save(self, **kwargs):
        data = params()
        return request.env['lab.workflow.common'].lab_board_ibom_save(
            board_id=data.get('board_id'),
            ibom=data.get('ibom'),
            project_id=data.get('project_id'),
            import_bom_lines=data.get('import_bom_lines'),
        )

    @http.route(API + '/projects/board/ibom_get', type='jsonrpc', auth='user',
                methods=POST, csrf=False)
    @envelope
    def projects_board_ibom_get(self, **kwargs):
        data = params()
        include_layout = data.get('include_layout')
        if include_layout is None:
            include_layout = True
        return request.env['lab.workflow.common'].lab_board_ibom_get(
            board_id=data.get('board_id'),
            project_id=data.get('project_id'),
            include_layout=bool(include_layout),
        )

    @http.route(API + '/projects/occupancy', type='jsonrpc', auth='user',
                methods=POST, csrf=False)
    @envelope
    def projects_occupancy(self, **kwargs):
        data = params()
        return request.env['lab.workflow.common'].lab_project_occupancy(
            data.get('project_id'))

    @http.route(API + '/projects/shortage', type='jsonrpc', auth='user',
                methods=POST, csrf=False)
    @envelope
    def projects_shortage(self, **kwargs):
        data = params()
        return request.env['lab.workflow.common'].lab_project_shortage(
            data.get('project_id'))

    @http.route(API + '/projects/bom_line/update', type='jsonrpc', auth='user',
                methods=POST, csrf=False)
    @envelope
    def projects_bom_line_update(self, **kwargs):
        return request.env['lab.workflow.common'].lab_bom_line_update(params())

    @http.route(API + '/projects/assets/list', type='jsonrpc', auth='user',
                methods=POST, csrf=False)
    @envelope
    def projects_assets_list(self, **kwargs):
        return request.env['lab.workflow.common'].lab_project_assets(params())

    @http.route(API + '/projects/assets/detail', type='jsonrpc', auth='user',
                methods=POST, csrf=False)
    @envelope
    def projects_assets_detail(self, **kwargs):
        return request.env['lab.workflow.common'].lab_project_asset_detail(
            params())

    # ------------------------------------------------------------------
    # 拣货单（软预占 / 扫码确认）
    # ------------------------------------------------------------------
    @http.route(API + '/picks/dispatch', type='jsonrpc', auth='user',
                methods=POST, csrf=False)
    @envelope
    def picks_dispatch(self, **kwargs):
        return request.env['lab.workflow.common'].lab_pick_dispatch(params())

    @http.route(API + '/picks/reserve', type='jsonrpc', auth='user',
                methods=POST, csrf=False)
    @envelope
    def picks_reserve(self, **kwargs):
        return request.env['lab.workflow.common'].lab_pick_reserve(params())

    @http.route(API + '/picks/list', type='jsonrpc', auth='user',
                methods=POST, csrf=False)
    @envelope
    def picks_list(self, **kwargs):
        data = params()
        return request.env['lab.workflow.common'].lab_pick_list(
            state=data.get('state'), channel=data.get('channel'),
            mine=bool(data.get('mine')), cursor=data.get('cursor'),
            limit=data.get('limit'))

    @http.route(API + '/picks/detail', type='jsonrpc', auth='user',
                methods=POST, csrf=False)
    @envelope
    def picks_detail(self, **kwargs):
        data = params()
        return request.env['lab.workflow.common'].lab_pick_detail(
            data.get('pick_order_id'))

    @http.route(API + '/picks/cancel', type='jsonrpc', auth='user',
                methods=POST, csrf=False)
    @envelope
    def picks_cancel(self, **kwargs):
        return request.env['lab.workflow.common'].lab_pick_cancel(params())

    @http.route(API + '/picks/confirm', type='jsonrpc', auth='user',
                methods=POST, csrf=False)
    @envelope
    def picks_confirm(self, **kwargs):
        return request.env['lab.workflow.common'].lab_pick_confirm(params())

    # ------------------------------------------------------------------
    # 用料单
    # ------------------------------------------------------------------
    @http.route(API + '/requisitions/preview', type='jsonrpc', auth='user',
                methods=POST, csrf=False)
    @envelope
    def requisitions_preview(self, **kwargs):
        return request.env['lab.workflow.common'].lab_requisition_preview(params())

    @http.route(API + '/requisitions/submit', type='jsonrpc', auth='user',
                methods=POST, csrf=False)
    @envelope
    def requisitions_submit(self, **kwargs):
        return request.env['lab.workflow.common'].lab_requisition_submit(params())

    @http.route(API + '/requisitions/mine', type='jsonrpc', auth='user',
                methods=POST, csrf=False)
    @envelope
    def requisitions_mine(self, **kwargs):
        data = params()
        return request.env['lab.workflow.common'].lab_requisitions_mine(
            state=data.get('state'),
            cursor=data.get('cursor'),
            limit=data.get('limit'),
        )

    @http.route(API + '/requisitions/list', type='jsonrpc', auth='user',
                methods=POST, csrf=False)
    @envelope
    def requisitions_list(self, **kwargs):
        data = params()
        return request.env['lab.workflow.common'].lab_requisitions_list(
            state=data.get('state'),
            cursor=data.get('cursor'),
            limit=data.get('limit'),
        )

    @http.route(API + '/requisitions/detail', type='jsonrpc', auth='user',
                methods=POST, csrf=False)
    @envelope
    def requisitions_detail(self, **kwargs):
        data = params()
        return request.env['lab.workflow.common'].lab_requisition_detail(
            data.get('requisition_id'))

    @http.route(API + '/requisitions/issue', type='jsonrpc', auth='user',
                methods=POST, csrf=False)
    @envelope
    def requisitions_issue(self, **kwargs):
        return request.env['lab.workflow.common'].lab_requisition_issue(params())

    @http.route(API + '/requisitions/cancel', type='jsonrpc', auth='user',
                methods=POST, csrf=False)
    @envelope
    def requisitions_cancel(self, **kwargs):
        return request.env['lab.workflow.common'].lab_requisition_cancel(params())