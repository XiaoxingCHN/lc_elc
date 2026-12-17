# -*- coding: utf-8 -*-
"""纯 Python 只读 CSV 导出工具（无 Odoo 依赖）。

安全与格式不变量：
  * UTF-8 with BOM（\\ufeff / b'\\xef\\xbb\\xbf'），兼容 Windows/macOS Excel 直接打开；
  * RFC4180 引用与换行（csv.QUOTE_MINIMAL + \\r\\n）；
  * CSV 公式注入防护：对以 =, +, -, @, \\t, \\r 开头（含前导空格后命中 =/+/-/@）的单元格
    统一加单引号前缀 '；
  * 行数上限（默认 10,000 行）防 OOM / 超大导出。
"""

import csv
import io
import re

UTF8_BOM = '\ufeff'
UTF8_BOM_BYTES = b'\xef\xbb\xbf'
MAX_ROWS = 10000
FORMULA_PREFIXES = ('=', '+', '-', '@', '\t', '\r')
_SPACE_FORMULA_PREFIXES = ('=', '+', '-', '@')
_FILENAME_UNSAFE_RE = re.compile(r'[^A-Za-z0-9._-]+')


def sanitize_cell(value):
    """把任意值转成安全的 CSV 单元格字符串并防公式注入。"""
    if value is None:
        return ''
    if isinstance(value, bool):
        return '是' if value else ''
    if isinstance(value, int):
        text = str(value)
    elif isinstance(value, float):
        if value != value or value in (float('inf'), float('-inf')):
            return ''
        text = str(int(value)) if value == int(value) else ('%.6f' % value).rstrip('0').rstrip('.')
    else:
        text = str(value)

    text = text.replace('\x00', '')
    if not text:
        return ''
    if text[0] in FORMULA_PREFIXES:
        return "'" + text
    stripped = text.lstrip(' ')
    if stripped and stripped[0] in _SPACE_FORMULA_PREFIXES:
        return "'" + text
    return text


def safe_filename(name, default='export.csv'):
    """生成用于 Content-Disposition 的安全文件名（无路径/换行/引号注入）。"""
    cleaned = _FILENAME_UNSAFE_RE.sub('-', str(name or '').strip()).strip('.-')
    if not cleaned:
        return default
    if not cleaned.lower().endswith('.csv'):
        cleaned += '.csv'
    return cleaned[:120]


def export_csv(headers, rows, max_rows=MAX_ROWS):
    """构造带 UTF-8 BOM、RFC4180 转义与行数上限的 CSV 字节载荷。

    :return: {'bytes': bytes, 'text': str, 'row_count': int, 'truncated': bool}
    """
    try:
        cap = max(1, min(int(max_rows or MAX_ROWS), MAX_ROWS))
    except (TypeError, ValueError):
        cap = MAX_ROWS

    buf = io.StringIO()
    writer = csv.writer(buf, dialect='excel', lineterminator='\r\n',
                        quoting=csv.QUOTE_MINIMAL)
    writer.writerow([sanitize_cell(col) for col in (headers or ())])

    count = 0
    truncated = False
    for row in (rows or ()):
        if count >= cap:
            truncated = True
            break
        writer.writerow([sanitize_cell(cell) for cell in row])
        count += 1

    text = UTF8_BOM + buf.getvalue()
    return {
        'bytes': text.encode('utf-8'),
        'text': text,
        'row_count': count,
        'truncated': truncated,
    }


def render_csv(headers, rows, max_rows=MAX_ROWS):
    """返回带 UTF-8 BOM 的 CSV 字符串。"""
    return export_csv(headers, rows, max_rows=max_rows)['text']


def render_csv_bytes(headers, rows, max_rows=MAX_ROWS):
    """返回带 UTF-8 BOM 的 CSV UTF-8 字节串。"""
    return export_csv(headers, rows, max_rows=max_rows)['bytes']
