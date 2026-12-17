# -*- coding: utf-8 -*-
"""Pure-Python unit and contract tests for lab.part.note & catalog notes API."""

import ast
import importlib.util
import pathlib
import re
import sys
import unittest

MODULE = pathlib.Path(__file__).resolve().parents[1]
TOOLS_PATH = MODULE / 'tools' / 'part_notes.py'

_spec = importlib.util.spec_from_file_location('part_notes', str(TOOLS_PATH))
part_notes = importlib.util.module_from_spec(_spec)
sys.modules['part_notes'] = part_notes
_spec.loader.exec_module(part_notes)


class TestPartNotesValidation(unittest.TestCase):

    def test_valid_kinds_and_invalid_kinds(self):
        self.assertEqual(part_notes.validate_kind('pitfall'), 'pitfall')
        self.assertEqual(part_notes.validate_kind(' SUBSTITUTE '), 'substitute')
        self.assertEqual(part_notes.validate_kind('Doc'), 'doc')
        for bad in (None, '', False, True, 'other', 'warning', 123):
            with self.assertRaises(part_notes.PartNoteError, msg=repr(bad)):
                part_notes.validate_kind(bad)

    def test_catalog_code_normalization(self):
        norm = part_notes.normalize_catalog_code
        self.assertEqual(norm('C1'), 'C1')
        self.assertEqual(norm(' c 12345 '), 'C12345')
        self.assertEqual(norm('\ufeffｃ９９\u200b'), 'C99')
        for bad in (None, '', False, True, 'C0', 'C000', '123', 'C12A', 'lab:1'):
            self.assertIsNone(norm(bad), repr(bad))

    def test_body_strips_rejects_empty_and_enforces_2000_char_limit(self):
        self.assertEqual(part_notes.validate_body('  引脚 1 与 3 反了  '), '引脚 1 与 3 反了')
        self.assertEqual(
            part_notes.validate_body('a' * part_notes.MAX_BODY_LEN),
            'a' * part_notes.MAX_BODY_LEN,
        )
        for bad in (None, '', '   ', '\n\t '):
            with self.assertRaises(part_notes.PartNoteError, msg=repr(bad)):
                part_notes.validate_body(bad)
        with self.assertRaises(part_notes.PartNoteError) as ctx:
            part_notes.validate_body('a' * (part_notes.MAX_BODY_LEN + 1))
        self.assertEqual(ctx.exception.reason, 'too_long')

    def test_plain_text_rejects_html_and_allows_electronics_inequalities(self):
        # Legitimate engineering math with < / > must be accepted
        safe_notes = [
            'VDD < 3.6V 时工作正常，Vgs > 2.5V 才完全导通',
            '实测 R1<10k 且 C1>=100nF，温漂 < 50ppm',
            'Pin1=GND, Pin2=TX, Pin3=RX\n注意焊接温度 <= 260℃',
        ]
        for text in safe_notes:
            self.assertEqual(part_notes.validate_body(text), text)

        xss_vectors = [
            '<script>alert(1)</script>',
            '注意 <img src=x onerror=alert(1)> 引脚',
            '<svg/onload=alert(1)>',
            '<b>加粗</b> 不允许',
            '<!-- comment -->',
            '<![CDATA[x]]>',
            '点击 javascript:alert(1)',
            'data:text/html,<script>alert(1)</script>',
            'bad\x00byte',
        ]
        for vec in xss_vectors:
            with self.assertRaises(part_notes.PartNoteError, msg=repr(vec)):
                part_notes.validate_body(vec)
            with self.assertRaises(part_notes.PartNoteError, msg=repr(vec)):
                part_notes.validate_title(vec)

    def test_validate_note_payload_targets_and_substitute_code(self):
        res = part_notes.validate_note_payload({
            'catalog_code': 'c456',
            'kind': 'substitute',
            'title': '  可用 C789 平替  ',
            'body': '封装与耐压完全兼容',
            'substitute_code': ' c789 ',
        })
        self.assertEqual(res['catalog_code'], 'C456')
        self.assertIsNone(res['product_tmpl_id'])
        self.assertEqual(res['kind'], 'substitute')
        self.assertEqual(res['title'], '可用 C789 平替')
        self.assertEqual(res['substitute_code'], 'C789')

        # item_key fallback
        local = part_notes.validate_note_payload({
            'item_key': 'lab:42',
            'kind': 'doc',
            'body': '内部测试报告见资料库 #12',
        })
        self.assertIsNone(local['catalog_code'])
        self.assertEqual(local['product_tmpl_id'], 42)
        self.assertIsNone(local['substitute_code'])

        # substitute_code cleared for non-substitute kind
        pitfall = part_notes.validate_note_payload({
            'catalog_code': 'C10',
            'kind': 'pitfall',
            'body': '丝印批次 2401 有虚标',
            'substitute_code': 'C20',
        })
        self.assertIsNone(pitfall['substitute_code'])

        # Invalid substitute_code rejected
        with self.assertRaises(part_notes.PartNoteError):
            part_notes.validate_note_payload({
                'catalog_code': 'C10',
                'kind': 'substitute',
                'body': '平替说明',
                'substitute_code': 'BAD',
            })

        # Missing target rejected
        with self.assertRaises(part_notes.PartNoteError):
            part_notes.validate_note_payload({
                'kind': 'pitfall',
                'body': '没有目标器件',
            })


class TestPartNotesBackendContract(unittest.TestCase):

    def test_model_acl_and_imports_present(self):
        model_src = (MODULE / 'models' / 'lab_part_note.py').read_text(encoding='utf-8')
        for token in (
            "_name = 'lab.part.note'",
            'catalog_code = fields.Char(',
            "product_tmpl_id = fields.Many2one(",
            "('pitfall', '避坑')",
            "('substitute', '平替')",
            "('doc', '资料')",
            'title = fields.Char(',
            'body = fields.Text(',
            'substitute_code = fields.Char(',
            'active = fields.Boolean(',
            'author_id = fields.Many2one(',
            'group_lab_catalog_manager',
            'group_lab_manager',
        ):
            self.assertIn(token, model_src)

        models_init = (MODULE / 'models' / '__init__.py').read_text(encoding='utf-8')
        self.assertIn('from . import lab_part_note', models_init)

        acl = (MODULE / 'security' / 'ir.model.access.csv').read_text(encoding='utf-8')
        self.assertIn('access_lab_part_note_user,lab.part.note user,model_lab_part_note,group_lab_catalog_user,1,1,1,0', acl)
        self.assertIn('access_lab_part_note_manager,lab.part.note manager,model_lab_part_note,group_lab_catalog_manager,1,1,1,1', acl)

    def test_controller_routes_and_manifest_bumped(self):
        ctrl_src = (MODULE / 'controllers' / 'catalog_notes_api.py').read_text(encoding='utf-8')
        for route in (
            '/lab/api/catalog/notes/list',
            '/lab/api/catalog/notes/create',
            '/lab/api/catalog/notes/archive',
        ):
            self.assertEqual(ctrl_src.count(route), 1, route)
            pattern = re.compile(
                r"@http\.route\('%s',\s*type='jsonrpc',\s*auth='user',\s*"
                r"methods=\['POST'\],\s*csrf=False\)\s*@api_route" % re.escape(route)
            )
            self.assertIsNotNone(pattern.search(ctrl_src), route)

        ctrl_init = (MODULE / 'controllers' / '__init__.py').read_text(encoding='utf-8')
        self.assertIn('from . import catalog_notes_api', ctrl_init)

        manifest = ast.literal_eval(
            (MODULE / '__manifest__.py').read_text(encoding='utf-8'))
        self.assertEqual(manifest['version'], '19.0.2.0.33')


if __name__ == '__main__':
    unittest.main()
