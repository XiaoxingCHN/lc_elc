# -*- coding: utf-8 -*-
"""Pure-Python unit tests for LCSC order parser and backend import contracts."""

import ast
import importlib.util
import io
import os
import sys
import unittest
import zipfile

_HERE = os.path.dirname(os.path.abspath(__file__))
_ADDON = os.path.abspath(os.path.join(_HERE, '..'))
_PARSER_PATH = os.path.join(_ADDON, 'tools', 'lcsc_order_parser.py')

_spec = importlib.util.spec_from_file_location('lcsc_order_parser', _PARSER_PATH)
parser = importlib.util.module_from_spec(_spec)
sys.modules['lcsc_order_parser'] = parser
_spec.loader.exec_module(parser)


def _make_xlsx(sheet_xml, shared_strings_xml=None, workbook_xml=None, rels_xml=None,
               sheet_path='xl/worksheets/sheet1.xml', compress_type=zipfile.ZIP_DEFLATED):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', compression=compress_type) as zf:
        zf.writestr('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>')
        if workbook_xml is not None:
            zf.writestr('xl/workbook.xml', workbook_xml)
        if rels_xml is not None:
            zf.writestr('xl/_rels/workbook.xml.rels', rels_xml)
        if shared_strings_xml is not None:
            zf.writestr('xl/sharedStrings.xml', shared_strings_xml)
        zf.writestr(sheet_path, sheet_xml)
    return buf.getvalue()


class TestLcscOrderParserCsv(unittest.TestCase):

    def test_utf8_bom_chinese_headers_and_normalization(self):
        csv_text = (
            '订单编号,商品编号,商品名称,厂家型号,品牌,封装,购买数量,商品单价(元)\r\n'
            'SO202612170001, c225521 ,10kΩ 0603电阻,RC0603FR-0710KL,YAGEO(国巨),0603,"1,000",¥0.0123\r\n'
            ',C14663,100nF 电容,CL10B104KB8NNNC,SAMSUNG,0603,200,0.025\r\n'
        )
        raw = csv_text.encode('utf-8-sig')
        res = parser.parse_order_file(raw, filename='export.csv')
        self.assertEqual(res['format'], 'csv')
        self.assertEqual(res['order_no'], 'SO202612170001')
        self.assertEqual(len(res['rows']), 2)

        r1 = res['rows'][0]
        self.assertTrue(r1['valid'])
        self.assertEqual(r1['lcsc_code'], 'C225521')
        self.assertEqual(r1['quantity'], 1000.0)
        self.assertAlmostEqual(r1['unit_price'], 0.0123, places=6)
        self.assertEqual(r1['mpn'], 'RC0603FR-0710KL')
        self.assertEqual(r1['brand'], 'YAGEO(国巨)')
        self.assertEqual(r1['package'], '0603')

        r2 = res['rows'][1]
        self.assertTrue(r2['valid'])
        self.assertEqual(r2['lcsc_code'], 'C14663')
        self.assertEqual(r2['quantity'], 200.0)

    def test_gb18030_csv_decoding(self):
        csv_text = (
            '立创编号,名称,型号,厂家,封装,发货数量,单价\n'
            'C307331,STM32微控制器,STM32F103C8T6,ST,LQFP-48,10,8.50\n'
        )
        raw = csv_text.encode('gb18030')
        res = parser.parse_order_file(raw, filename='LCSC_WM202612170088.csv')
        self.assertEqual(res['order_no'], 'WM202612170088')
        self.assertEqual(len(res['rows']), 1)
        self.assertEqual(res['rows'][0]['name'], 'STM32微控制器')
        self.assertEqual(res['rows'][0]['brand'], 'ST')
        self.assertEqual(res['rows'][0]['quantity'], 10.0)
        self.assertEqual(res['rows'][0]['unit_price'], 8.5)

    def test_english_aliases_and_banner_order_no(self):
        csv_text = (
            '立创商城导出订单明细\n'
            '订单号：SO202612179999\n'
            'LCSC Part #,Description,Manufacturer Part,Brand,Package,Qty,Unit Price\n'
            'lcsc:C12345,AMS1117-3.3,AMS1117-3.3,AMS,SOT-223,50,$0.22\n'
        )
        res = parser.parse_order_file(csv_text.encode('utf-8'), filename='order.csv')
        self.assertEqual(res['order_no'], 'SO202612179999')
        self.assertEqual(len(res['rows']), 1)
        self.assertEqual(res['rows'][0]['lcsc_code'], 'C12345')
        self.assertEqual(res['rows'][0]['unit_price'], 0.22)

    def test_warnings_for_empty_summary_invalid_and_duplicate_rows(self):
        csv_text = (
            '商品编号,商品名称,购买数量,商品单价\n'
            'C100,电阻A,100,0.01\n'
            ',,,\n'
            ',缺少编码器件,20,0.5\n'
            '12345,无C前缀,10,0.5\n'
            'C200,数量非法,0,0.5\n'
            'C100,电阻A第二卷,50,bad_price\n'
            '合计,,,100.00\n'
        )
        res = parser.parse_order_file(csv_text.encode('utf-8'), filename='test.csv')
        # Empty and summary rows are skipped; 5 data rows remain
        self.assertEqual(len(res['rows']), 5)
        self.assertTrue(res['rows'][0]['valid'])
        self.assertFalse(res['rows'][1]['valid'])  # missing code
        self.assertFalse(res['rows'][2]['valid'])  # invalid code
        self.assertFalse(res['rows'][3]['valid'])  # zero qty
        self.assertTrue(res['rows'][4]['valid'])   # duplicate code + invalid price warned
        self.assertIsNone(res['rows'][4]['unit_price'])

        warn_codes = [w['code'] for w in res['warnings']]
        for expected in ('empty_row', 'missing_lcsc_code', 'invalid_lcsc_code',
                         'invalid_quantity', 'duplicate_lcsc_code', 'invalid_unit_price',
                         'summary_row'):
            self.assertIn(expected, warn_codes)

    def test_missing_headers_reports_detected_headers(self):
        csv_text = '序号,物料描述,备注\n1,电阻,无\n'
        with self.assertRaises(parser.OrderParseError) as ctx:
            parser.parse_order_file(csv_text.encode('utf-8'), filename='bad.csv')
        self.assertEqual(ctx.exception.code, 'MISSING_HEADERS')
        self.assertIn('物料描述', ctx.exception.message)

    def test_rejects_zip_disguised_as_csv(self):
        xlsx = _make_xlsx('<worksheet><sheetData/></worksheet>')
        with self.assertRaises(parser.OrderParseError) as ctx:
            parser.parse_order_file(xlsx, filename='fake.csv')
        self.assertEqual(ctx.exception.code, 'FORMAT_MISMATCH')


class TestLcscOrderParserXlsx(unittest.TestCase):

    def test_valid_xlsx_with_shared_strings_sparse_cells_and_custom_sheet(self):
        shared_strings = (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="6" uniqueCount="6">'
            '<si><t>商品编号</t></si>'
            '<si><r><t>商品</t></r><r><t>名称</t></r></si>'
            '<si><t>购买数量</t></si>'
            '<si><t>商品单价</t></si>'
            '<si><t>C2962235</t></si>'
            '<si><t>ESP32-S3 模组</t></si>'
            '</sst>'
        )
        sheet_xml = (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            '<sheetData>'
            '<row r="1">'
            '<c r="A1" t="s"><v>0</v></c>'
            '<c r="C1" t="s"><v>1</v></c>'
            '<c r="D1" t="s"><v>2</v></c>'
            '<c r="E1" t="s"><v>3</v></c>'
            '</row>'
            '<row r="2">'
            '<c r="A2" t="s"><v>4</v></c>'
            '<c r="C2" t="s"><v>5</v></c>'
            '<c r="D2"><v>25</v></c>'
            '<c r="E2"><v>19.8</v></c>'
            '</row>'
            '<row r="3">'
            '<c r="A3" t="inlineStr"><is><t>C1234</t></is></c>'
            '<c r="C3" t="inlineStr"><is><t>Type-C 接口</t></is></c>'
            '<c r="D3"><v>50</v></c>'
            '</row>'
            '</sheetData>'
            '</worksheet>'
        )
        wb_xml = (
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            '<sheets><sheet name="订单" sheetId="1" r:id="rId1"/></sheets>'
            '</workbook>'
        )
        rels_xml = (
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Target="worksheets/custom_sheet.xml"/>'
            '</Relationships>'
        )
        raw = _make_xlsx(
            sheet_xml,
            shared_strings_xml=shared_strings,
            workbook_xml=wb_xml,
            rels_xml=rels_xml,
            sheet_path='xl/worksheets/custom_sheet.xml',
        )
        res = parser.parse_order_file(raw, filename='SO202612170077.xlsx')
        self.assertEqual(res['format'], 'xlsx')
        self.assertEqual(res['order_no'], 'SO202612170077')
        self.assertEqual(len(res['rows']), 2)
        self.assertEqual(res['rows'][0]['lcsc_code'], 'C2962235')
        self.assertEqual(res['rows'][0]['name'], 'ESP32-S3 模组')
        self.assertEqual(res['rows'][0]['quantity'], 25.0)
        self.assertEqual(res['rows'][0]['unit_price'], 19.8)
        self.assertEqual(res['rows'][1]['lcsc_code'], 'C1234')
        self.assertEqual(res['rows'][1]['quantity'], 50.0)
        self.assertIsNone(res['rows'][1]['unit_price'])

    def test_rejects_oversized_file_over_5mb(self):
        oversized = b'A' * (parser.MAX_FILE_BYTES + 1)
        with self.assertRaises(parser.OrderParseError) as ctx:
            parser.parse_order_file(oversized, filename='big.csv')
        self.assertEqual(ctx.exception.code, 'FILE_TOO_LARGE')

    def test_rejects_too_many_rows_over_500(self):
        lines = ['商品编号,购买数量']
        for i in range(1, parser.MAX_DATA_ROWS + 2):
            lines.append('C%d,10' % (1000 + i))
        raw = '\n'.join(lines).encode('utf-8')
        with self.assertRaises(parser.OrderParseError) as ctx:
            parser.parse_order_file(raw, filename='many.csv')
        self.assertEqual(ctx.exception.code, 'TOO_MANY_ROWS')

    def test_rejects_zip_bomb_xml_expansion_over_20mb(self):
        # Highly compressible XML payload > 20 MB uncompressed, < 100 KB compressed
        huge_padding = ' ' * (parser.MAX_UNCOMPRESSED_XML_BYTES + 4096)
        sheet_xml = '<worksheet><sheetData>' + huge_padding + '</sheetData></worksheet>'
        raw = _make_xlsx(sheet_xml)
        self.assertLess(len(raw), parser.MAX_FILE_BYTES)
        with self.assertRaises(parser.OrderParseError) as ctx:
            parser.parse_order_file(raw, filename='bomb.xlsx')
        self.assertEqual(ctx.exception.code, 'ZIP_BOMB')

    def test_rejects_doctype_entity_xxe(self):
        evil_xml = (
            '<?xml version="1.0"?>'
            '<!DOCTYPE foo [<!ENTITY xxe "boom">]>'
            '<worksheet><sheetData/></worksheet>'
        )
        raw = _make_xlsx(evil_xml)
        with self.assertRaises(parser.OrderParseError) as ctx:
            parser.parse_order_file(raw, filename='xxe.xlsx')
        self.assertEqual(ctx.exception.code, 'UNSAFE_XML')

    def test_rejects_path_traversal_in_rels(self):
        wb_xml = (
            '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            '<sheets><sheet name="S1" sheetId="1" r:id="rId1"/></sheets>'
            '</workbook>'
        )
        rels_xml = (
            '<Relationships>'
            '<Relationship Id="rId1" Target="../../etc/passwd"/>'
            '</Relationships>'
        )
        raw = _make_xlsx('<worksheet><sheetData/></worksheet>', workbook_xml=wb_xml, rels_xml=rels_xml)
        with self.assertRaises(parser.OrderParseError) as ctx:
            parser.parse_order_file(raw, filename='traversal.xlsx')
        self.assertEqual(ctx.exception.code, 'UNSAFE_XML')


class TestBackendImportContract(unittest.TestCase):

    def test_parser_uses_only_python_stdlib(self):
        with open(_PARSER_PATH, 'r', encoding='utf-8') as f:
            source = f.read()
        tree = ast.parse(source)
        imported = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    imported.add(alias.name.split('.')[0])
            elif isinstance(node, ast.ImportFrom) and node.module:
                imported.add(node.module.split('.')[0])
        allowed = {'csv', 'io', 'math', 'os', 'posixpath', 're', 'unicodedata', 'xml', 'zipfile'}
        self.assertEqual(imported - allowed, set())

    def test_controller_routes_and_permissions(self):
        api_path = os.path.join(_ADDON, 'controllers', 'lab_inventory_api.py')
        with open(api_path, 'r', encoding='utf-8') as f:
            src = f.read()
        self.assertIn("API + '/inventory/pending/import_preview'", src)
        self.assertIn("API + '/inventory/pending/import_commit'", src)
        self.assertIn("require_group('lab_workflow.group_lab_operator'", src)

    def test_pending_model_fields_and_two_stage_authority(self):
        model_path = os.path.join(_ADDON, 'models', 'lab_pending_receipt.py')
        with open(model_path, 'r', encoding='utf-8') as f:
            src = f.read()
        self.assertIn('supplier_order = fields.Char(', src)
        self.assertIn('unit_price = fields.Float(', src)
        preview_block = src.split('def lab_pending_import_preview(', 1)[1].split('def _enqueue_catalog_fetch_if_missing', 1)[0]
        self.assertNotIn('stock.quant', preview_block)
        self.assertNotIn('stock.move', preview_block)
        self.assertNotIn('.create(', preview_block)
        self.assertNotIn('.write(', preview_block)

        commit_block = src.split('def _lab_pending_import_commit_once(', 1)[1]
        self.assertIn('self.lab_begin_request(key,', commit_block)
        self.assertIn('self.lab_finish_request(log, data)', commit_block)
        self.assertNotIn('stock.quant', commit_block)
        self.assertNotIn('stock.move', commit_block)


if __name__ == '__main__':
    unittest.main()
