# -*- coding: utf-8 -*-
"""项目用料 P0 Web 路由 / JSON-RPC 的 HTTP 验收（Odoo 19 HttpCase）。

本文件在**没有 Odoo 运行时**的机器上整模块 SkipTest（见 import 段），
因此本机结果只能记为“未执行 / unexecuted”，不能算 PASS。

隔离库运行（合成账号，不连生产）：
    odoo-bin --addons-path=<odoo>/addons,server/ubuntu22.04/odoo_addons \\
        -d <isolated_db> -i lab_catalog,lab_workflow,lab_team_web --test-enable \\
        --test-tags /lab_team_web --stop-after-init

覆盖：
  * 匿名访问 /team/lab/my-requisitions 与 /team/lab/requisitions → 303 本站登录；
  * lab 用户可开「我的用料单」、不可开管理员队列（403）；
  * 管理员可开队列页（200）；
  * requisitions/mine|list 的 JSON-RPC 端点返回现有信封（端点由 lab_workflow
    业务切片提供；若该切片尚未部署则显式 skip，不把 404 当成功）。
"""
import json
import os

import unittest

try:
    import odoo  # noqa: F401
except ImportError as exc:  # 本机纯 Python 环境：整模块跳过
    raise unittest.SkipTest('需要 Odoo 19 运行时（本机未安装）：%s' % exc) from exc

from odoo.tests import HttpCase, tagged


@tagged('post_install', '-at_install')
class LabTeamWebProjectMaterialsHttpTest(HttpCase):
    PASSWORD = 'p0-project-materials-2026'
    LOGINS = {
        'lab': 'p0_req_lab',
        'manager': 'p0_req_manager',
    }
    GROUPS = {
        'lab': ['base.group_user', 'lab_workflow.group_lab_user'],
        'manager': ['base.group_user', 'lab_workflow.group_lab_user',
                    'lab_workflow.group_lab_operator',
                    'lab_workflow.group_lab_manager'],
    }

    # HttpCase 的类事务在 super() 里建立快照：类级账号必须先提交。
    @classmethod
    def _raw_db_name(cls):
        from odoo.tools import config
        name = ''
        try:
            name = config.get('db_name') or ''
        except Exception:
            name = ''
        if isinstance(name, (list, tuple)):
            name = name[0] if name else ''
        name = str(name).split(',')[0].strip()
        return name or (os.environ.get('DB_NAME')
                        or os.environ.get('PGDATABASE') or '').strip()

    @classmethod
    def _bootstrap_fixtures(cls):
        from odoo import api, sql_db
        dbname = cls._raw_db_name()
        if not dbname:
            raise AssertionError('无法确定测试库名（config db_name 为空）')
        cr = sql_db.db_connect(dbname).cursor()
        env = api.Environment(cr, 1, {})
        try:
            env['ir.config_parameter'].sudo().set_param(
                'lab_team_web.root_aliases', '1')
            env['ir.config_parameter'].sudo().set_param(
                'lab_team_web.management_host', '')
            users = env['res.users'].sudo().with_context(
                active_test=False, no_reset_password=True)
            for role, xmlids in cls.GROUPS.items():
                login = cls.LOGINS[role]
                user = users.search([('login', '=', login)], limit=1)
                values = {
                    'name': login,
                    'login': login,
                    'email': '%s@example.invalid' % login,
                    'password': cls.PASSWORD,
                    'group_ids': [(6, 0, [env.ref(x).id for x in xmlids])],
                }
                if user:
                    user.write(values)
                else:
                    users.create(values)
            cr.commit()
        except Exception:
            cr.rollback()
            raise
        finally:
            cr.close()

    @classmethod
    def setUpClass(cls):
        cls._bootstrap_fixtures()
        super().setUpClass()

    def _login(self, role):
        self.assertTrue(self.authenticate(self.LOGINS[role], self.PASSWORD),
                        '登录失败：%s' % role)

    def _post_json(self, path, params):
        response = self.url_open(
            path, data=json.dumps({
                'jsonrpc': '2.0', 'method': 'call', 'params': params or {}
            }), headers={'Content-Type': 'application/json'},
            timeout=30)
        if response.status_code == 404:
            self.skipTest('JSON-RPC 端点尚未部署（业务切片未合入）：%s' % path)
        self.assertEqual(response.status_code, 200,
                         '端点应返回 200 JSON 信封，实际 %s：%s'
                         % (response.status_code, path))
        return response.json()

    # ------------------------------------------------------------------ 页面
    def test_lab_user_sees_mine_but_not_manager_queue(self):
        self._login('lab')
        response = self.url_open('/team/lab/my-requisitions')
        self.assertEqual(response.status_code, 200,
                         'lab 用户应能打开我的用料单，实际 %s' % response.status_code)
        response = self.url_open('/team/lab/requisitions')
        self.assertEqual(response.status_code, 403,
                         '非管理员打开队列应 403，实际 %s' % response.status_code)

    def test_manager_sees_queue(self):
        self._login('manager')
        response = self.url_open('/team/lab/requisitions')
        self.assertEqual(response.status_code, 200,
                         '管理员应能打开队列，实际 %s' % response.status_code)

    # ------------------------------------------------------------- JSON-RPC
    def test_lab_user_mine_endpoint_returns_envelope(self):
        self._login('lab')
        payload = self._post_json('/lab/api/requisitions/mine',
                                  {'limit': 10})
        self.assertIn('result', payload)
        self.assertIsInstance(payload['result'], dict)

    def test_lab_user_cannot_read_manager_queue(self):
        self._login('lab')
        payload = self._post_json('/lab/api/requisitions/list', {'limit': 10})
        result = payload.get('result') or {}
        self.assertFalse(result.get('ok', True),
                         '普通 lab 用户不应能读取管理员队列')

    def test_manager_queue_endpoint_returns_envelope(self):
        self._login('manager')
        payload = self._post_json('/lab/api/requisitions/list', {'limit': 10})
        self.assertTrue((payload.get('result') or {}).get('ok'),
                        '管理员队列端点应返回 ok=true')


if __name__ == '__main__':
    unittest.main()