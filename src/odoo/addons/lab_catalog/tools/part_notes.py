# -*- coding: utf-8 -*-
"""纯 Python 器件团队笔记校验工具（不依赖 Odoo 运行时，可离线单测）。

约束：
* ``kind`` 仅允许 ``pitfall``（避坑）/ ``substitute``（平替）/ ``doc``（资料）；
* ``body`` 去除首尾空白后非空，且长度 ≤ 2000 字符；
* ``title`` 可选，长度 ≤ 120 字符；
* ``catalog_code`` 规范为 ``C<正整数>``；
* 严格纯文本，禁止原始 HTML 标签与危险脚本伪协议（防 XSS）。
"""

import re
import unicodedata

__all__ = [
    'NOTE_KINDS',
    'NOTE_KIND_LABELS',
    'MAX_TITLE_LEN',
    'MAX_BODY_LEN',
    'PartNoteError',
    'normalize_catalog_code',
    'validate_kind',
    'validate_plain_text',
    'validate_title',
    'validate_body',
    'parse_target',
    'validate_note_payload',
]

NOTE_KINDS = ('pitfall', 'substitute', 'doc')
NOTE_KIND_LABELS = {
    'pitfall': '避坑',
    'substitute': '平替',
    'doc': '资料',
}

MAX_TITLE_LEN = 120
MAX_BODY_LEN = 2000

_CATALOG_RE = re.compile(r'^C([0-9]+)$')
_HTML_TAG_RE = re.compile(r'</?[a-zA-Z][a-zA-Z0-9:-]*(?:(?:\s+|/)[^>]*)?>')
_HTML_DECL_RE = re.compile(r'<!(?:--|[a-zA-Z\[])|<\?')
_UNSAFE_SCHEME_RE = re.compile(r'(?:javascript|vbscript)\s*:|data\s*:\s*text/html', re.I)


class PartNoteError(ValueError):
    """器件笔记参数或安全校验失败。"""

    def __init__(self, field, message, reason='invalid'):
        super().__init__(message)
        self.field = field
        self.message = message
        self.reason = reason or 'invalid'

    def fields(self):
        return {self.field: self.reason}


def normalize_catalog_code(value):
    """把 C 编号规整为 ``C123``；非法/空值返回 ``None``。"""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, bytes):
        try:
            value = value.decode('utf-8', 'ignore')
        except Exception:
            return None
    text = unicodedata.normalize('NFKC', str(value))
    text = text.strip().strip('\ufeff').replace('\u200b', '')
    text = ''.join(text.split()).upper()
    if not text:
        return None
    match = _CATALOG_RE.match(text)
    if not match:
        return None
    digits = match.group(1)
    if int(digits) <= 0:
        return None
    return 'C' + digits


def validate_kind(value):
    """校验笔记类型（pitfall / substitute / doc）。"""
    if value in (None, '', False) or isinstance(value, bool):
        raise PartNoteError('kind', '请选择笔记类型（避坑 / 平替 / 资料）。', 'required')
    kind = str(value).strip().lower()
    if kind not in NOTE_KINDS:
        raise PartNoteError(
            'kind',
            '笔记类型必须是 pitfall / substitute / doc 之一，收到 %r。' % (value,),
            'invalid',
        )
    return kind


def validate_plain_text(value, field, max_length, required=False):
    """校验纯文本字段：去空白、限长、禁止 HTML 标签与脚本注入。"""
    if value in (None, '', False):
        if required:
            raise PartNoteError(field, '%s 不能为空。' % field, 'required')
        return None
    if not isinstance(value, str):
        raise PartNoteError(field, '%s 必须是纯文本字符串。' % field, 'not_text')
    if '\x00' in value:
        raise PartNoteError(field, '%s 包含非法空字节。' % field, 'invalid_char')

    normalized = value.replace('\r\n', '\n').replace('\r', '\n').strip()
    if not normalized:
        if required:
            raise PartNoteError(field, '%s 不能为空。' % field, 'required')
        return None
    if len(normalized) > max_length:
        raise PartNoteError(
            field,
            '%s 过长（最多 %d 个字符，当前 %d）。' % (field, max_length, len(normalized)),
            'too_long',
        )
    if (_HTML_TAG_RE.search(normalized)
            or _HTML_DECL_RE.search(normalized)
            or _UNSAFE_SCHEME_RE.search(normalized)):
        raise PartNoteError(
            field,
            '%s 仅支持纯文本，不允许包含 HTML 标签或脚本。' % field,
            'html_not_allowed',
        )
    return normalized


def validate_title(value):
    return validate_plain_text(value, 'title', MAX_TITLE_LEN, required=False)


def validate_body(value):
    return validate_plain_text(value, 'body', MAX_BODY_LEN, required=True)


def _parse_tmpl_id(value):
    if value in (None, '', False):
        return None
    if isinstance(value, bool):
        raise PartNoteError('product_tmpl_id', 'product_tmpl_id 必须是正整数。', 'invalid')
    try:
        tid = int(str(value).strip())
    except (TypeError, ValueError):
        raise PartNoteError('product_tmpl_id', 'product_tmpl_id 必须是正整数。', 'invalid')
    if tid <= 0:
        raise PartNoteError('product_tmpl_id', 'product_tmpl_id 必须是正整数。', 'invalid')
    return tid


def parse_target(catalog_code=None, product_tmpl_id=None, item_key=None):
    """解析并校验笔记归属目标（C 编号和/或本地物料模板 ID）。"""
    norm_code = None
    if catalog_code not in (None, '', False):
        norm_code = normalize_catalog_code(catalog_code)
        if not norm_code:
            raise PartNoteError(
                'catalog_code',
                '「%s」不是有效的 C 编号（合法格式如 C123456）。' % (catalog_code,),
                'invalid',
            )

    tid = _parse_tmpl_id(product_tmpl_id)

    if item_key not in (None, '', False):
        key_text = str(item_key).strip()
        lowered = key_text.lower()
        if lowered.startswith('lcsc:'):
            key_code = normalize_catalog_code(key_text.split(':', 1)[1])
            if not key_code:
                raise PartNoteError('item_key', 'item_key 无效：%s' % key_text, 'invalid')
            if norm_code and norm_code != key_code:
                raise PartNoteError('catalog_code', 'catalog_code 与 item_key 不一致。', 'conflict')
            norm_code = norm_code or key_code
        elif lowered.startswith('lab:'):
            key_tid = _parse_tmpl_id(key_text.split(':', 1)[1])
            if tid and tid != key_tid:
                raise PartNoteError('product_tmpl_id', 'product_tmpl_id 与 item_key 不一致。', 'conflict')
            tid = tid or key_tid
        else:
            bare = normalize_catalog_code(key_text)
            if not bare:
                raise PartNoteError('item_key', 'item_key 无效：%s' % key_text, 'invalid')
            if norm_code and norm_code != bare:
                raise PartNoteError('catalog_code', 'catalog_code 与 item_key 不一致。', 'conflict')
            norm_code = norm_code or bare

    if not norm_code and tid is None:
        raise PartNoteError(
            'catalog_code',
            '请提供 catalog_code 或 product_tmpl_id。',
            'required',
        )
    return norm_code, tid


def validate_note_payload(payload):
    """完整校验创建笔记载荷并返回规范化字段字典。"""
    if not isinstance(payload, dict):
        raise PartNoteError('params', '请求参数必须是对象。', 'invalid')

    raw_tmpl = payload.get('product_tmpl_id')
    if raw_tmpl in (None, '', False):
        raw_tmpl = payload.get('product_template_id')

    catalog_code, product_tmpl_id = parse_target(
        catalog_code=payload.get('catalog_code'),
        product_tmpl_id=raw_tmpl,
        item_key=payload.get('item_key'),
    )
    kind = validate_kind(payload.get('kind'))
    title = validate_title(payload.get('title'))
    body = validate_body(payload.get('body'))

    substitute_code = None
    raw_sub = payload.get('substitute_code')
    if kind == 'substitute':
        if raw_sub not in (None, '', False):
            substitute_code = normalize_catalog_code(raw_sub)
            if not substitute_code:
                raise PartNoteError(
                    'substitute_code',
                    '平替 C 编号「%s」格式无效（合法格式如 C123456）。' % (raw_sub,),
                    'invalid',
                )
    elif raw_sub not in (None, '', False):
        # 仅在 kind == 'substitute' 时保留平替 C 编号；若前端误带入非法值也拦截
        checked = normalize_catalog_code(raw_sub)
        if not checked:
            raise PartNoteError(
                'substitute_code',
                '平替 C 编号「%s」格式无效。' % (raw_sub,),
                'invalid',
            )

    return {
        'catalog_code': catalog_code,
        'product_tmpl_id': product_tmpl_id,
        'kind': kind,
        'title': title,
        'body': body,
        'substitute_code': substitute_code,
    }
