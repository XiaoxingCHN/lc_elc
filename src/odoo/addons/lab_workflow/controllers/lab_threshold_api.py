# -*- coding: utf-8 -*-
"""低库存阈值设置与库存健康汇总 JSON-RPC 控制器。"""

from odoo import http
from odoo.http import request

from .lab_api_common import envelope, params, require_group

API = '/lab/api'
POST = ['POST']


class LabThresholdApi(http.Controller):

    @http.route(API + '/inventory/threshold_set', type='jsonrpc', auth='user',
                methods=POST, csrf=False)
    @envelope
    def inventory_threshold_set(self, **kwargs):
        require_group(
            'lab_workflow.group_lab_manager',
            '只有库存管理员可以修改低库存阈值',
        )
        return request.env['lab.workflow.common'].lab_inventory_threshold_set(
            params()
        )

    @http.route(API + '/inventory/health_summary', type='jsonrpc', auth='user',
                methods=POST, csrf=False)
    @envelope
    def inventory_health_summary(self, **kwargs):
        return request.env['lab.workflow.common'].lab_inventory_health_summary(
            params()
        )
