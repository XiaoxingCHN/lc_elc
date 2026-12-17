# -*- coding: utf-8 -*-
"""EDA project-material wrappers stay bearer-only."""
import os
import re
import unittest

_HERE = os.path.dirname(os.path.abspath(__file__))
_SRC = os.path.join(_HERE, '..', 'controllers', 'lab_eda_api.py')


class EdaProjectRouteContractTest(unittest.TestCase):

    def setUp(self):
        with open(_SRC, encoding='utf-8') as handle:
            self.source = handle.read()

    def test_bearer_wrappers_exist_and_forward_the_same_model_methods(self):
        for path, method in (
                ('/projects/list', 'lab_projects_list'),
                ('/projects/create', 'lab_project_create'),
                ('/projects/boards', 'lab_project_boards'),
                ('/projects/board_create', 'lab_project_board_create'),
                ('/projects/occupancy', 'lab_project_occupancy'),
                ('/projects/shortage', 'lab_project_shortage'),
                ('/requisitions/submit', 'lab_requisition_submit')):
            self.assertEqual(self.source.count("API + '%s'" % path), 1, path)
            self.assertIn('.%s(' % method, self.source)
        self.assertIn('@eda_auth', self.source)

    def test_wrappers_are_not_cookie_authenticated(self):
        start = self.source.index("API + '/projects/list'")
        end = self.source.index('# ---------------------------------------------------------------------- 工具')
        block = self.source[start:end]
        self.assertNotIn("auth='user'", block)
        self.assertIn("auth='none'", block)
        self.assertIn('save_session=False', block)


if __name__ == '__main__':
    unittest.main()