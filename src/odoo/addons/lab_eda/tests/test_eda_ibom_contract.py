# -*- coding: utf-8 -*-
"""Contract tests for Wave 2A EDA iBOM bearer routes and manifest hygiene."""

import ast
import os
import re
import unittest

_HERE = os.path.dirname(os.path.abspath(__file__))
_EDA_ADDON = os.path.abspath(os.path.join(_HERE, '..'))
_EDA_API = os.path.join(_EDA_ADDON, 'controllers', 'lab_eda_api.py')
_MANIFEST = os.path.join(_EDA_ADDON, '__manifest__.py')
_ALLOWLIST = os.path.abspath(os.path.join(
    _EDA_ADDON, '..', '..', '..', '..',
    'deploy', 'ubuntu22.04', 'bore', 'nginx', 'bore-public-allowlist.conf.template',
))


def _read(path):
    with open(path, encoding='utf-8') as handle:
        return handle.read()


class TestEdaIbomContract(unittest.TestCase):

    def test_eda_ibom_routes_are_bearer_only_and_forward_to_lab_workflow(self):
        src = _read(_EDA_API)
        for path, method in (
            ('/projects/board/ibom_save', 'lab_board_ibom_save'),
            ('/projects/board/ibom_get', 'lab_board_ibom_get'),
        ):
            self.assertEqual(src.count("API + '%s'" % path), 1, path)
            self.assertIn('.%s(' % method, src)

        pattern = re.compile(
            r"@http\.route\(API \+ '/projects/board/ibom_(?:save|get)',\s*"
            r"type='jsonrpc',\s*auth='none',\s*methods=POST,\s*csrf=False,\s*"
            r"save_session=False\)\s*@eda_auth"
        )
        self.assertEqual(len(pattern.findall(src)), 2)

        # ibom_save needs savepoint=False because lab_board_ibom_save uses
        # lab_run_with_concurrency_retry; ibom_get defaults include_layout to False.
        self.assertIn("@eda_endpoint(savepoint=False)", src)
        self.assertIn("include_layout=bool(include_layout) if include_layout is not None else False", src)

    def test_manifest_version_bumped_and_docutils_spacing_fixed(self):
        raw = _read(_MANIFEST)
        manifest = ast.literal_eval(raw)
        self.assertEqual(manifest['version'], '19.0.1.0.7')
        self.assertIn('**不改动** 现有', manifest['description'])
        self.assertNotIn('**不改动**现有', manifest['description'])

    def test_public_allowlist_registers_eda_ibom_routes(self):
        allowlist = _read(_ALLOWLIST)
        self.assertIn('location = /lab/api/eda/projects/board/ibom_save', allowlist)
        self.assertIn('location = /lab/api/eda/projects/board/ibom_get', allowlist)
        save_line = next(
            line for line in allowlist.splitlines()
            if 'location = /lab/api/eda/projects/board/ibom_save' in line
        )
        self.assertIn('client_max_body_size 4m;', save_line)
        self.assertIn('limit_except POST { deny all; }', save_line)


if __name__ == '__main__':
    unittest.main()
