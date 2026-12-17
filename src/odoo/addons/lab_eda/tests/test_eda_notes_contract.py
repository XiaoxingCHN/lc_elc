# -*- coding: utf-8 -*-
"""Contract tests for Wave 4A EDA read-only part notes route."""

import os
import re
import unittest

_HERE = os.path.dirname(os.path.abspath(__file__))
_EDA_API = os.path.abspath(os.path.join(
    _HERE, '..', 'controllers', 'lab_eda_api.py'))


class TestEdaNotesContract(unittest.TestCase):

    def setUp(self):
        with open(_EDA_API, encoding='utf-8') as handle:
            self.source = handle.read()

    def test_eda_notes_list_is_bearer_only_and_read_only(self):
        self.assertEqual(self.source.count("API + '/catalog/notes/list'"), 1)
        pattern = re.compile(
            r"@http\.route\(API \+ '/catalog/notes/list',\s*"
            r"type='jsonrpc',\s*auth='none',\s*methods=POST,\s*csrf=False,\s*"
            r"save_session=False\)\s*@eda_auth"
        )
        self.assertIsNotNone(pattern.search(self.source))
        self.assertIn("request.env['lab.part.note'].list_notes(", self.source)
        self.assertIn('PartNoteError', self.source)

        # EDA plugin endpoint is strictly read-only for notes
        self.assertNotIn('/catalog/notes/create', self.source)
        self.assertNotIn('/catalog/notes/archive', self.source)


if __name__ == '__main__':
    unittest.main()
