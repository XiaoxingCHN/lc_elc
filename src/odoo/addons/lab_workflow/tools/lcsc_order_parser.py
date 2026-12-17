# -*- coding: utf-8 -*-
"""Pure-Python stdlib parser for LCSC mall exported order files (.csv / .xlsx).

Zero third-party dependencies: uses Python standard library ONLY so it runs
both inside Odoo and in offline unit tests without openpyxl/chardet.
"""

import csv
import io
import math
import os
import posixpath
import re
import unicodedata
import xml.etree.ElementTree as ET
import zipfile

MAX_FILE_BYTES = 5 * 1024 * 1024            # 5 MB compressed/raw input cap
MAX_UNCOMPRESSED_XML_BYTES = 20 * 1024 * 1024  # 20 MB XML expansion cap
MAX_DATA_ROWS = 500
MAX_HEADER_SCAN_ROWS = 20
_CHUNK_SIZE = 65536

_LCSC_RE = re.compile(r'^C([0-9]+)$')
_CELL_REF_RE = re.compile(r'^([A-Za-z]+)([0-9]+)$')
_UNSAFE_XML_RE = re.compile(rb'<!\s*(?:DOCTYPE|ENTITY)\b', re.IGNORECASE)
_ORDER_BANNER_RE = re.compile(
    r'(?:订单编号|订单号|order\s*(?:no|number|id))\s*[:：]?\s*([A-Za-z0-9_-]{6,})',
    re.IGNORECASE,
)
_ORDER_FILENAME_RE = re.compile(
    r'(?:^|[^A-Za-z0-9])((?:SO|WM|SZ|LC)[A-Z0-9-]{6,}|20\d{8,})(?:[^A-Za-z0-9]|$)',
    re.IGNORECASE,
)

_SUMMARY_KEYWORDS = (
    '合计', '总计', '小计', '总金额', '商品总额', '运费', '优惠',
    '实付', '应付', '快递费', 'subtotal', 'grand total', 'total',
    'shipping', 'freight', 'discount',
)

_HEADER_ALIASES = {
    'lcsc_code': (
        '商品编号', '立创编号', '商城编号', '立创料号', '物料编号',
        '器件编号', '商品编码', 'lcsc part #', 'lcsc part', 'lcsc_code',
        'lcsc code', 'lcsc', 'part #', 'part no', 'lcsc part number',
    ),
    'quantity': (
        '购买数量', '发货数量', '订购数量', '采购数量', '实发数量',
        '数量', 'qty', 'quantity', 'order qty', 'shipped qty',
    ),
    'unit_price': (
        '商品单价', '含税单价', '未税单价', '成交单价', '单价',
        'unit price', 'unit_price', 'price',
    ),
    'mpn': (
        '厂家型号', '原厂型号', '规格型号', '型号', 'mpn',
        'manufacturer part', 'manufacturer part number', 'part number',
        'mfr part', 'mfr part #',
    ),
    'brand': (
        '品牌', '厂家', '厂商', '制造商', 'brand', 'manufacturer', 'mfr',
    ),
    'package': (
        '封装', '封装/规格', '封装规格', 'package', 'footprint', 'case',
    ),
    'name': (
        '商品名称', '器件名称', '物料名称', '品名', '名称', '描述',
        '商品描述', 'name', 'description', 'product name',
    ),
    'order_no': (
        '订单编号', '订单号', '立创订单号', '来源订单号',
        'order no', 'order number', 'order_no', 'order id',
    ),
}


class OrderParseError(Exception):
    """Structured parse error with machine code and human-readable message."""

    def __init__(self, message, code='PARSE_ERROR', details=None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = details or {}


def _fold(text):
    if text is None:
        return ''
    return unicodedata.normalize('NFKC', str(text)).strip().strip('\ufeff').replace('\u200b', '')


def normalize_lcsc_code(value):
    """Normalize an LCSC part code like 'c225521' or 'lcsc:C225521' -> 'C225521'."""
    text = _fold(value)
    if not text:
        return None
    text = re.sub(r'^lcsc\s*:\s*', '', text, flags=re.IGNORECASE)
    text = ''.join(text.split()).upper()
    match = _LCSC_RE.match(text)
    if not match:
        return None
    digits = match.group(1)
    if int(digits) <= 0:
        return None
    return 'C' + digits


def _normalize_header(text):
    s = _fold(text).lower()
    s = re.sub(r'\s+', ' ', s)
    s = s.strip('*:：•· \t\r\n')
    # Strip trailing unit annotations like "(元)" or "（PCS）"
    s_no_unit = re.sub(r'\s*[\(（][^\)）]{1,16}[\)）]\s*$', '', s).strip()
    return s, s_no_unit


def _match_header_field(header_text):
    raw_norm, no_unit = _normalize_header(header_text)
    if not raw_norm:
        return None
    for candidate in (raw_norm, no_unit):
        for field, aliases in _HEADER_ALIASES.items():
            if candidate in aliases:
                return field
    return None


def _decode_csv_bytes(raw_bytes):
    if raw_bytes.startswith(b'PK\x03\x04'):
        raise OrderParseError(
            '文件内容为压缩/Excel 格式，但文件名为 .csv，请确认文件格式或改用 .xlsx 扩展名。',
            code='FORMAT_MISMATCH',
        )
    for encoding in ('utf-8-sig', 'gb18030'):
        try:
            return raw_bytes.decode(encoding)
        except UnicodeDecodeError:
            continue
    raise OrderParseError(
        'CSV 文件编码无法识别（请使用 UTF-8、UTF-8-BOM 或 GB18030/GBK 编码导出）。',
        code='ENCODING_ERROR',
    )


def _parse_csv_rows(raw_bytes):
    text = _decode_csv_bytes(raw_bytes)
    if not text.strip():
        raise OrderParseError('订单 CSV 文件为空。', code='EMPTY_FILE')
    delimiter = ','
    for line in text.splitlines():
        if line.strip():
            if ',' not in line and '\t' in line:
                delimiter = '\t'
            break
    reader = csv.reader(io.StringIO(text, newline=''), delimiter=delimiter)
    return [[cell.strip() for cell in row] for row in reader]


def _read_zip_member_bounded(zf, member_name, budget_remaining):
    try:
        info = zf.getinfo(member_name)
    except KeyError as exc:
        raise OrderParseError(
            'XLSX 文件缺少必要结构：%s' % member_name,
            code='INVALID_XLSX',
        ) from exc
    if info.file_size > budget_remaining:
        raise OrderParseError(
            'XLSX 解压体积超过安全上限（最大 20 MB），已拒绝解析。',
            code='ZIP_BOMB',
        )
    chunks = []
    total = 0
    with zf.open(info, 'r') as handle:
        while True:
            chunk = handle.read(_CHUNK_SIZE)
            if not chunk:
                break
            total += len(chunk)
            if total > budget_remaining:
                raise OrderParseError(
                    'XLSX 解压体积超过安全上限（最大 20 MB），已拒绝解析。',
                    code='ZIP_BOMB',
                )
            chunks.append(chunk)
    data = b''.join(chunks)
    if _UNSAFE_XML_RE.search(data):
        raise OrderParseError(
            'XLSX 内部 XML 包含不安全的 DTD/实体声明，已拒绝解析。',
            code='UNSAFE_XML',
        )
    return data


def _local_tag(tag):
    if '}' in tag:
        return tag.split('}', 1)[1]
    return tag


def _col_index_from_ref(ref):
    if not ref:
        return None
    match = _CELL_REF_RE.match(ref.strip())
    if not match:
        return None
    letters = match.group(1).upper()
    idx = 0
    for ch in letters:
        idx = idx * 26 + (ord(ch) - ord('A') + 1)
    return idx - 1


def _resolve_first_sheet_path(zf, budget):
    names = set(zf.namelist())
    if 'xl/workbook.xml' in names and 'xl/_rels/workbook.xml.rels' in names:
        wb_bytes = _read_zip_member_bounded(zf, 'xl/workbook.xml', budget[0])
        budget[0] -= len(wb_bytes)
        rels_bytes = _read_zip_member_bounded(zf, 'xl/_rels/workbook.xml.rels', budget[0])
        budget[0] -= len(rels_bytes)
        try:
            wb_root = ET.fromstring(wb_bytes)
            rels_root = ET.fromstring(rels_bytes)
        except ET.ParseError as exc:
            raise OrderParseError('XLSX 工作簿 XML 格式损坏。', code='INVALID_XLSX') from exc

        rel_targets = {}
        for rel in rels_root:
            if _local_tag(rel.tag) == 'Relationship':
                rid = rel.attrib.get('Id')
                target = rel.attrib.get('Target')
                if rid and target:
                    rel_targets[rid] = target

        for elem in wb_root.iter():
            if _local_tag(elem.tag) == 'sheet':
                rid = None
                for k, v in elem.attrib.items():
                    if _local_tag(k) == 'id':
                        rid = v
                        break
                target = rel_targets.get(rid)
                if target:
                    target = target.lstrip('/')
                    if not target.startswith('xl/'):
                        target = posixpath.normpath(posixpath.join('xl', target))
                    else:
                        target = posixpath.normpath(target)
                    if not target.startswith('xl/') or '..' in target.split('/'):
                        raise OrderParseError('XLSX 工作表路径非法。', code='UNSAFE_XML')
                    if target in names:
                        return target
                break

    if 'xl/worksheets/sheet1.xml' in names:
        return 'xl/worksheets/sheet1.xml'
    sheets = sorted(n for n in names if n.startswith('xl/worksheets/') and n.endswith('.xml'))
    if sheets:
        return sheets[0]
    raise OrderParseError('XLSX 文件中未找到任何工作表。', code='INVALID_XLSX')


def _parse_shared_strings(xml_bytes):
    try:
        root = ET.fromstring(xml_bytes)
    except ET.ParseError as exc:
        raise OrderParseError('XLSX 共享字符串表损坏。', code='INVALID_XLSX') from exc
    strings = []
    for si in root:
        if _local_tag(si.tag) != 'si':
            continue
        parts = []
        for elem in si.iter():
            if _local_tag(elem.tag) == 't' and elem.text:
                parts.append(elem.text)
        strings.append(''.join(parts))
    return strings


def _extract_cell_text(cell, shared_strings):
    ctype = cell.attrib.get('t', '')
    if ctype == 'inlineStr':
        parts = []
        for elem in cell.iter():
            if _local_tag(elem.tag) == 't' and elem.text:
                parts.append(elem.text)
        return ''.join(parts).strip()

    val = None
    for child in cell:
        if _local_tag(child.tag) == 'v':
            val = child.text
            break
    if val is None:
        return ''
    if ctype == 's':
        try:
            idx = int(val)
        except (TypeError, ValueError):
            return ''
        if 0 <= idx < len(shared_strings):
            return shared_strings[idx].strip()
        return ''
    if ctype == 'b':
        return 'TRUE' if str(val).strip() == '1' else 'FALSE'
    return str(val).strip()


def _parse_xlsx_rows(raw_bytes):
    try:
        zf = zipfile.ZipFile(io.BytesIO(raw_bytes), 'r')
    except zipfile.BadZipFile as exc:
        raise OrderParseError('无法打开 XLSX 文件：压缩包格式无效或文件已损坏。', code='INVALID_XLSX') from exc

    budget = [MAX_UNCOMPRESSED_XML_BYTES]
    with zf:
        names = set(zf.namelist())
        sheet_path = _resolve_first_sheet_path(zf, budget)
        shared_strings = []
        if 'xl/sharedStrings.xml' in names:
            ss_bytes = _read_zip_member_bounded(zf, 'xl/sharedStrings.xml', budget[0])
            budget[0] -= len(ss_bytes)
            shared_strings = _parse_shared_strings(ss_bytes)

        sheet_bytes = _read_zip_member_bounded(zf, sheet_path, budget[0])
        budget[0] -= len(sheet_bytes)

    try:
        root = ET.fromstring(sheet_bytes)
    except ET.ParseError as exc:
        raise OrderParseError('XLSX 工作表 XML 格式损坏。', code='INVALID_XLSX') from exc

    rows = []
    sheet_data = None
    for elem in root:
        if _local_tag(elem.tag) == 'sheetData':
            sheet_data = elem
            break
    if sheet_data is None:
        return rows

    for row_elem in sheet_data:
        if _local_tag(row_elem.tag) != 'row':
            continue
        cells_by_col = {}
        seq_col = 0
        max_col = -1
        for cell in row_elem:
            if _local_tag(cell.tag) != 'c':
                continue
            col_idx = _col_index_from_ref(cell.attrib.get('r'))
            if col_idx is None:
                col_idx = seq_col
            seq_col = col_idx + 1
            if col_idx > 256:
                continue
            cells_by_col[col_idx] = _extract_cell_text(cell, shared_strings)
            if col_idx > max_col:
                max_col = col_idx
        if max_col < 0:
            rows.append([])
        else:
            rows.append([cells_by_col.get(i, '') for i in range(max_col + 1)])
    return rows


def _detect_format(raw_bytes, filename):
    ext = os.path.splitext((filename or '').strip().lower())[1]
    if ext == '.xlsx':
        return 'xlsx'
    if ext == '.csv':
        return 'csv'
    if raw_bytes.startswith(b'PK\x03\x04'):
        return 'xlsx'
    if ext:
        raise OrderParseError(
            '不支持的文件类型「%s」（仅支持 .csv 和 .xlsx）。' % ext,
            code='UNSUPPORTED_FORMAT',
        )
    return 'csv'


def _locate_header_row(raw_rows):
    best_guess_headers = []
    scan_limit = min(len(raw_rows), MAX_HEADER_SCAN_ROWS)
    banner_order_no = None
    for idx in range(scan_limit):
        row = raw_rows[idx]
        non_empty = [c for c in row if _fold(c)]
        if non_empty and not best_guess_headers:
            best_guess_headers = non_empty
        joined = ' '.join(non_empty)
        if not banner_order_no and joined:
            m = _ORDER_BANNER_RE.search(joined)
            if m:
                banner_order_no = m.group(1).strip()
        col_map = {}
        for col_idx, cell in enumerate(row):
            field = _match_header_field(cell)
            if field and field not in col_map:
                col_map[field] = col_idx
        if 'lcsc_code' in col_map and 'quantity' in col_map:
            return idx, col_map, row, banner_order_no
    raise OrderParseError(
        '无法识别订单表头，缺少「商品编号（立创编号）」或「数量」列。检测到的首行内容：%s'
        % ('、'.join(best_guess_headers[:10]) if best_guess_headers else '空文件'),
        code='MISSING_HEADERS',
        details={'detected_headers': best_guess_headers[:20]},
    )


def _is_summary_row(row):
    non_empty = [_fold(c).lower() for c in row if _fold(c)]
    if not non_empty:
        return False
    head = ' '.join(non_empty[:3])
    return any(kw in head for kw in _SUMMARY_KEYWORDS)


def _parse_quantity(raw_qty):
    text = _fold(raw_qty).replace(',', '')
    if not text:
        return None, '数量为空'
    # Allow integer/float optionally followed by unit like "100个" or "100 PCS"
    m = re.match(r'^([+-]?\d+(?:\.\d+)?)\s*(?:个|片|颗|只|pcs|pc|套|条)?$', text, re.IGNORECASE)
    if not m:
        return None, '数量格式无效：%s' % raw_qty
    try:
        val = float(m.group(1))
    except ValueError:
        return None, '数量格式无效：%s' % raw_qty
    if not math.isfinite(val) or val <= 0:
        return None, '数量必须大于 0（收到 %s）' % raw_qty
    if val > 1e9:
        return None, '数量超过合理上限（收到 %s）' % raw_qty
    return val, None


def _parse_unit_price(raw_price):
    text = _fold(raw_price).replace(',', '')
    if not text:
        return None, None
    text = re.sub(r'^(?:¥|￥|\$|€|rmb|cny|usd)\s*', '', text, flags=re.IGNORECASE)
    text = re.sub(r'\s*(?:元|rmb|cny|usd)$', '', text, flags=re.IGNORECASE).strip()
    try:
        val = float(text)
    except ValueError:
        return None, '单价格式无效：%s' % raw_price
    if not math.isfinite(val) or val < 0:
        return None, '单价不能为负数或非有限值：%s' % raw_price
    return round(val, 6), None


def _extract_order_from_filename(filename):
    if not filename:
        return None
    stem = os.path.splitext(os.path.basename(filename))[0]
    m = _ORDER_FILENAME_RE.search(stem)
    if m:
        return m.group(1).upper()
    return None


def parse_order_file(raw_bytes, filename='', order_no=None):
    """Parse an LCSC order CSV or XLSX byte payload into structured rows & warnings."""
    if not isinstance(raw_bytes, (bytes, bytearray)):
        raise OrderParseError('文件内容必须是字节数据。', code='INVALID_INPUT')
    raw_bytes = bytes(raw_bytes)
    if not raw_bytes:
        raise OrderParseError('上传的订单文件为空。', code='EMPTY_FILE')
    if len(raw_bytes) > MAX_FILE_BYTES:
        raise OrderParseError(
            '订单文件大小超过上限（最大 5 MB）。',
            code='FILE_TOO_LARGE',
            details={'size': len(raw_bytes), 'max_size': MAX_FILE_BYTES},
        )

    fmt = _detect_format(raw_bytes, filename)
    raw_rows = _parse_xlsx_rows(raw_bytes) if fmt == 'xlsx' else _parse_csv_rows(raw_bytes)
    if not raw_rows:
        raise OrderParseError('订单文件没有任何数据行。', code='EMPTY_FILE')

    header_idx, col_map, header_row, banner_order_no = _locate_header_row(raw_rows)

    def _cell(row, field):
        col = col_map.get(field)
        if col is None or col >= len(row):
            return ''
        return _fold(row[col])

    rows = []
    warnings = []
    seen_codes = {}
    detected_order_no = _fold(order_no) or None
    data_count = 0

    for idx in range(header_idx + 1, len(raw_rows)):
        row = raw_rows[idx]
        row_num = idx + 1
        if not any(_fold(c) for c in row):
            warnings.append({
                'row': row_num,
                'code': 'empty_row',
                'message': '第 %d 行为空行，已跳过。' % row_num,
            })
            continue

        raw_code = _cell(row, 'lcsc_code')
        norm_code = normalize_lcsc_code(raw_code)
        if not norm_code and _is_summary_row(row):
            warnings.append({
                'row': row_num,
                'code': 'summary_row',
                'message': '第 %d 行为汇总/运费行，已跳过。' % row_num,
            })
            continue

        data_count += 1
        if data_count > MAX_DATA_ROWS:
            raise OrderParseError(
                '订单数据行超过上限（最多 %d 行），请拆分后导入。' % MAX_DATA_ROWS,
                code='TOO_MANY_ROWS',
                details={'max_rows': MAX_DATA_ROWS},
            )

        errors = []
        if not raw_code:
            errors.append('缺少立创商品编号（C 码）')
            warnings.append({
                'row': row_num,
                'code': 'missing_lcsc_code',
                'message': '第 %d 行缺少商品编号（C 码）。' % row_num,
            })
        elif not norm_code:
            errors.append('立创编号格式无效：%s' % raw_code)
            warnings.append({
                'row': row_num,
                'code': 'invalid_lcsc_code',
                'message': '第 %d 行商品编号「%s」不是有效的立创 C 码。' % (row_num, raw_code),
            })

        raw_qty = _cell(row, 'quantity')
        qty, qty_err = _parse_quantity(raw_qty)
        if qty_err:
            errors.append(qty_err)
            warnings.append({
                'row': row_num,
                'code': 'invalid_quantity',
                'message': '第 %d 行%s。' % (row_num, qty_err),
            })

        raw_price = _cell(row, 'unit_price')
        unit_price, price_err = _parse_unit_price(raw_price)
        if price_err:
            warnings.append({
                'row': row_num,
                'code': 'invalid_unit_price',
                'message': '第 %d 行%s（已忽略单价）。' % (row_num, price_err),
            })

        row_order_no = _cell(row, 'order_no') or None
        if not detected_order_no and row_order_no:
            detected_order_no = row_order_no

        if norm_code:
            if norm_code in seen_codes:
                warnings.append({
                    'row': row_num,
                    'code': 'duplicate_lcsc_code',
                    'message': '第 %d 行商品编号 %s 在订单中重复出现（首次出现在第 %d 行）。'
                               % (row_num, norm_code, seen_codes[norm_code]),
                })
            else:
                seen_codes[norm_code] = row_num

        rows.append({
            'row_number': row_num,
            'lcsc_code': norm_code or '',
            'raw_lcsc_code': raw_code,
            'quantity': qty,
            'raw_quantity': raw_qty,
            'unit_price': unit_price,
            'mpn': _cell(row, 'mpn'),
            'brand': _cell(row, 'brand'),
            'package': _cell(row, 'package'),
            'name': _cell(row, 'name'),
            'order_no': row_order_no or '',
            'valid': not errors,
            'errors': errors,
        })

    if not rows:
        raise OrderParseError('订单文件表头下方没有可导入的明细行。', code='NO_DATA_ROWS')

    if not detected_order_no:
        detected_order_no = banner_order_no or _extract_order_from_filename(filename)

    return {
        'format': fmt,
        'order_no': detected_order_no or '',
        'headers': {field: header_row[idx] for field, idx in col_map.items() if idx < len(header_row)},
        'rows': rows,
        'warnings': warnings,
    }
