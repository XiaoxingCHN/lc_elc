# -*- coding: utf-8 -*-
"""Category navigation visibility, shared by Web and JSON API."""
import importlib.util
import os
import unittest

_HERE = os.path.dirname(os.path.abspath(__file__))
_SRC = os.path.abspath(os.path.join(_HERE, '..', 'tools', 'catalog_visibility.py'))


def load():
    spec = importlib.util.spec_from_file_location('catalog_visibility_test', _SRC)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class VisibleCategoryTest(unittest.TestCase):

    def test_web_and_api_both_use_the_shared_visibility(self):
        root = os.path.abspath(os.path.join(_HERE, '..', '..'))
        for name in ('lab_catalog/controllers/catalog_api.py',
                     'lab_team_web/controllers/pages.py'):
            with open(os.path.join(root, name), encoding='utf-8') as handle:
                self.assertIn('visible_categories()', handle.read(), name)

    def test_allowed_roots_and_their_descendants_only(self):
        visible = load().visible_catalog_ids([
            {'catalog_id': 300, 'parent_id': None},
            {'catalog_id': 380, 'parent_id': 300},
            {'catalog_id': 381, 'parent_id': 380},
            {'catalog_id': 382, 'parent_id': 381},
            {'catalog_id': 999, 'parent_id': 300},
        ], {380})
        self.assertEqual(visible, [380, 381, 382])

    def test_orphan_or_broken_parent_does_not_open_a_hidden_tree(self):
        visible = load().visible_catalog_ids([
            {'catalog_id': 999, 'parent_id': 999},
            {'catalog_id': 0, 'parent_id': None},
            {'catalog_id': 380, 'parent_id': None},
        ], {380})
        self.assertEqual(visible, [380])

    def test_empty_policy_never_falls_back_to_the_whole_tree(self):
        self.assertEqual(load().visible_catalog_ids(
            [{'catalog_id': 380, 'parent_id': None}], set()), [])


if __name__ == '__main__':
    unittest.main()