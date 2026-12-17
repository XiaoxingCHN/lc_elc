# -*- coding: utf-8 -*-
"""Pure-Python unit tests for tools/csv_export.py (zero Odoo dependency)."""

import csv
import importlib.util
import io
import unittest
from pathlib import Path

MODULE = Path(__file__).resolve().parent.parent
CSV_EXPORT_PATH = MODULE / 'tools' / 'csv_export.py'


def load_csv_export():
    spec = importlib.util.spec_from_file_location('ltw_csv_export', str(CSV_EXPORT_PATH))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


csv_export = load_csv_export()


class CsvExportTest(unittest.TestCase):

    def test_utf8_bom_and_rfc4180_quoting(self):
        headers = ['立创编号', '名称', '数量']
        rows = [
            ['C12345', '电阻, 10k "精度1%"\n贴片', 25],
            ['C99999', '普通电容', 0],
        ]
        raw_bytes = csv_export.render_csv_bytes(headers, rows)
        self.assertTrue(raw_bytes.startswith(b'\xef\xbb\xbf'))
        text = raw_bytes.decode('utf-8')
        self.assertTrue(text.startswith('\ufeff'))
        self.assertIn('\r\n', text)

        parsed = list(csv.reader(io.StringIO(text.lstrip('\ufeff'))))
        self.assertEqual(parsed[0], headers)
        self.assertEqual(parsed[1], ['C12345', '电阻, 10k "精度1%"\n贴片', '25'])
        self.assertEqual(parsed[2], ['C99999', '普通电容', '0'])

    def test_formula_injection_defense_all_prefixes(self):
        payloads = [
            '=SUM(A1:A2)',
            '+cmd|"/C calc"!A0',
            '-2+3+cmd|"/C calc"!A0',
            '@SUM(1+1)*cmd|"/C calc"!A0',
            '\t=1+1',
            '\r=1+1',
            '  =1+1',
            ' +1+1',
            ' -1+1',
            ' @SUM(1)',
        ]
        for raw in payloads:
            with self.subTest(payload=raw):
                cleaned = csv_export.sanitize_cell(raw)
                self.assertTrue(cleaned.startswith("'"), cleaned)
                self.assertEqual(cleaned[1:], raw)

    def test_normal_values_and_booleans_and_nulls(self):
        self.assertEqual(csv_export.sanitize_cell(None), '')
        self.assertEqual(csv_export.sanitize_cell(False), '')
        self.assertEqual(csv_export.sanitize_cell(True), '是')
        self.assertEqual(csv_export.sanitize_cell(0), '0')
        self.assertEqual(csv_export.sanitize_cell(0.0), '0')
        self.assertEqual(csv_export.sanitize_cell(3.140000), '3.14')
        self.assertEqual(csv_export.sanitize_cell(float('nan')), '')
        self.assertEqual(csv_export.sanitize_cell(float('inf')), '')
        self.assertEqual(csv_export.sanitize_cell('STM32F405RGT6'), 'STM32F405RGT6')
        self.assertEqual(csv_export.sanitize_cell('a\x00b'), 'ab')

    def test_max_row_cap_enforced_at_10000(self):
        self.assertEqual(csv_export.MAX_ROWS, 10000)
        rows = [['C%d' % i, i] for i in range(10050)]
        result = csv_export.export_csv(['code', 'idx'], rows)
        self.assertEqual(result['row_count'], 10000)
        self.assertTrue(result['truncated'])

        lines = list(csv.reader(io.StringIO(result['text'].lstrip('\ufeff'))))
        self.assertEqual(len(lines), 10001)  # 1 header + 10000 rows

    def test_safe_filename_sanitization(self):
        self.assertEqual(csv_export.safe_filename('../../evil\r\nname".csv'), 'evil-name-.csv')
        self.assertEqual(csv_export.safe_filename('lab-inventory'), 'lab-inventory.csv')
        self.assertEqual(csv_export.safe_filename(''), 'export.csv')


if __name__ == '__main__':
    unittest.main()
