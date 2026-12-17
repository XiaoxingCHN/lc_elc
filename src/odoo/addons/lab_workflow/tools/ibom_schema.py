# -*- coding: utf-8 -*-
"""Pure-Python validator, sanitizer, and summarizer for ``ibom_json`` v1.

This module intentionally has **zero** Odoo imports so it can run directly
under ``python -m unittest`` and be shared cleanly by controllers and services.
"""

import hashlib
import json
import math
import re
import unicodedata
import xml.etree.ElementTree as ET
from xml.sax.saxutils import quoteattr

__all__ = [
    'CODE_VALIDATION',
    'SCHEMA_VERSION',
    'UNIT_MM',
    'MAX_JSON_BYTES',
    'MAX_COMPONENTS',
    'MAX_PADS',
    'COORD_DECIMALS',
    'VALID_COMPONENT_LAYERS',
    'VALID_PAD_LAYERS',
    'VALID_PAD_SHAPES',
    'VALID_SOURCE_KINDS',
    'ALLOWED_SVG_TAGS',
    'ALLOWED_SVG_ATTRS',
    'IbomValidationError',
    'normalize_lcsc_code',
    'sanitize_svg',
    'validate_and_sanitize_ibom',
    'serialize_ibom',
    'summarize_ibom',
    'extract_lcsc_codes',
]

CODE_VALIDATION = 'VALIDATION_ERROR'

SCHEMA_VERSION = 1
UNIT_MM = 'mm'
MAX_JSON_BYTES = 2 * 1024 * 1024
MAX_RAW_INPUT_BYTES = 8 * 1024 * 1024
MAX_COMPONENTS = 5000
MAX_PADS = 50000
COORD_DECIMALS = 4
MAX_SVG_DEPTH = 64

VALID_COMPONENT_LAYERS = frozenset({'top', 'bottom'})
VALID_PAD_LAYERS = frozenset({'top', 'bottom', 'multi'})
VALID_PAD_SHAPES = frozenset({'rect', 'oval', 'ellipse', 'polygon'})
VALID_SOURCE_KINDS = frozenset({'eda_ibom_html', 'eda_pcb_api', 'web_ibom_html'})

ALLOWED_SVG_TAGS = frozenset({
    'svg', 'g', 'path', 'circle', 'rect', 'polygon', 'polyline', 'line',
})

ALLOWED_SVG_ATTRS = frozenset({
    'viewBox', 'width', 'height',
    'd',
    'fill', 'fill-rule', 'fill-opacity',
    'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-opacity',
    'cx', 'cy', 'r',
    'x', 'y', 'rx', 'ry',
    'points',
    'x1', 'y1', 'x2', 'y2',
    'transform', 'opacity', 'class',
})

_ALLOWED_SVG_ATTR_MAP = {name.lower(): name for name in ALLOWED_SVG_ATTRS}

_DANGEROUS_SVG_TAGS = frozenset({
    'script', 'foreignobject', 'style', 'iframe', 'object', 'embed',
    'use', 'image', 'a', 'animate', 'set', 'animatemotion',
    'animatetransform', 'handler',
})

_DANGEROUS_ATTR_NAMES = frozenset({
    'href', 'xlink:href', 'src', 'action', 'formaction',
})

_DANGEROUS_VALUE_RE = re.compile(
    r'(javascript:|vbscript:|data:|expression\s*\(|url\s*\()',
    re.IGNORECASE,
)

_SAFE_TRANSFORM_RE = re.compile(
    r'^(?:\s*(?:matrix|translate|scale|rotate|skewX|skewY)\s*\('
    r'[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?'
    r'(?:[\s,]+[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)*\s*\)\s*)+$'
)

_LCSC_RE = re.compile(r'^C0*([0-9]+)$')
_XML_UNSAFE_PROLOG_RE = re.compile(r'<!\s*(?:doctype|entity)|<\?', re.IGNORECASE)


class IbomValidationError(ValueError):
    """Validation/sanitization failure mapped to ``VALIDATION_ERROR``."""

    def __init__(self, field, message, reason='invalid'):
        super().__init__(message)
        self.code = CODE_VALIDATION
        self.field = field or 'ibom'
        self.message = message
        self.reason = reason or 'invalid'

    def fields(self):
        return {self.field: self.reason}


def normalize_lcsc_code(value):
    """Normalize an LCSC code to uppercase ``C<digits>``; invalid returns None."""
    if value is None:
        return None
    text = unicodedata.normalize('NFKC', str(value)).strip().upper().replace(' ', '')
    if not text:
        return None
    if not text.startswith('C'):
        text = 'C' + text.lstrip('C')
    match = _LCSC_RE.fullmatch(text)
    if not match:
        return None
    return 'C' + match.group(1)


def _round_coord(value):
    rounded = round(float(value), COORD_DECIMALS)
    return 0.0 if rounded == 0.0 else rounded


def _parse_finite_number(value, field, minimum=None):
    if isinstance(value, bool):
        raise IbomValidationError(field, '%s 不能是布尔值' % field, 'not_a_number')
    if value is None:
        raise IbomValidationError(field, '缺少 %s' % field, 'required')
    if not isinstance(value, (int, float)):
        raise IbomValidationError(field, '%s 必须是数字' % field, 'not_a_number')
    num = float(value)
    if not math.isfinite(num):
        raise IbomValidationError(field, '%s 必须是有限数字' % field, 'not_finite')
    if minimum is not None and num < minimum:
        raise IbomValidationError(field, '%s 不能小于 %s' % (field, minimum), 'too_small')
    return _round_coord(num)


def _parse_point(raw, field):
    if not isinstance(raw, (list, tuple)) or len(raw) != 2:
        raise IbomValidationError(field, '%s 必须是 [x, y] 二维坐标' % field, 'invalid_point')
    return [
        _parse_finite_number(raw[0], field + '[0]'),
        _parse_finite_number(raw[1], field + '[1]'),
    ]


def _parse_points(raw, field, min_points=0):
    if not isinstance(raw, (list, tuple)):
        raise IbomValidationError(field, '%s 必须是坐标数组' % field, 'invalid')
    if len(raw) < min_points:
        raise IbomValidationError(
            field, '%s 至少需要 %d 个点' % (field, min_points), 'too_few_points')
    return [_parse_point(pt, '%s[%d]' % (field, idx)) for idx, pt in enumerate(raw)]


def _parse_optional_text(value, field, max_length=256):
    if value in (None, ''):
        return None
    if not isinstance(value, str):
        raise IbomValidationError(field, '%s 必须是字符串' % field, 'not_text')
    text = value.strip()
    if not text:
        return None
    if len(text) > max_length:
        raise IbomValidationError(
            field, '%s 长度不能超过 %d' % (field, max_length), 'too_long')
    return text


def _local_name(tag_or_attr):
    if tag_or_attr.startswith('{'):
        return tag_or_attr.split('}', 1)[1]
    return tag_or_attr


def _inspect_svg_attrs(elem, field):
    clean_attrs = []
    for raw_name, raw_val in elem.attrib.items():
        local = _local_name(raw_name)
        lower = local.lower()
        if lower.startswith('on'):
            raise IbomValidationError(
                field, 'SVG 包含禁止的事件属性 %s' % local, 'unsafe_svg_attr')
        if lower in _DANGEROUS_ATTR_NAMES or lower.endswith(':href'):
            raise IbomValidationError(
                field, 'SVG 包含禁止的链接属性 %s' % local, 'unsafe_svg_attr')

        val_str = str(raw_val or '')
        compact = re.sub(r'[\s\x00-\x1f]+', '', val_str)
        if _DANGEROUS_VALUE_RE.search(compact):
            raise IbomValidationError(
                field, 'SVG 属性 %s 包含不安全 URI 或表达式' % local, 'unsafe_svg_value')

        canonical = _ALLOWED_SVG_ATTR_MAP.get(lower)
        if not canonical:
            continue
        cleaned = val_str.strip()
        if canonical == 'transform' and cleaned and not _SAFE_TRANSFORM_RE.match(cleaned):
            raise IbomValidationError(
                field, 'SVG transform 属性格式非法', 'unsafe_svg_attr')
        clean_attrs.append((canonical, cleaned))
    return clean_attrs


def _render_clean_svg(elem, field, depth=0, is_root=False):
    if depth > MAX_SVG_DEPTH:
        raise IbomValidationError(field, 'SVG 嵌套深度超过上限', 'svg_too_deep')

    tag = _local_name(elem.tag).lower()
    if tag in _DANGEROUS_SVG_TAGS:
        raise IbomValidationError(
            field, 'SVG 包含禁止标签 <%s>' % tag, 'unsafe_svg_tag')
    if tag not in ALLOWED_SVG_TAGS:
        return ''

    attrs = _inspect_svg_attrs(elem, field)
    parts = []
    if is_root:
        parts.append('xmlns="http://www.w3.org/2000/svg"')
    for name, value in attrs:
        parts.append('%s=%s' % (name, quoteattr(value)))

    children_xml = ''.join(
        _render_clean_svg(child, field, depth=depth + 1, is_root=False)
        for child in elem
    )
    attr_text = (' ' + ' '.join(parts)) if parts else ''
    if children_xml:
        return '<%s%s>%s</%s>' % (tag, attr_text, children_xml, tag)
    return '<%s%s/>' % (tag, attr_text)


def sanitize_svg(svg_text, field='surfaces'):
    """Strictly sanitize an SVG string to an allowlist of safe geometry tags/attrs."""
    if not isinstance(svg_text, str):
        raise IbomValidationError(field, '%s 必须是 SVG 字符串' % field, 'not_text')
    stripped = svg_text.strip()
    if not stripped:
        return ''
    if _XML_UNSAFE_PROLOG_RE.search(stripped):
        raise IbomValidationError(
            field, 'SVG 不允许包含 DOCTYPE、ENTITY 或处理指令', 'unsafe_svg_prolog')
    try:
        root = ET.fromstring(stripped)
    except ET.ParseError as exc:
        raise IbomValidationError(field, 'SVG 解析失败：%s' % exc, 'invalid_svg')

    if _local_name(root.tag).lower() != 'svg':
        raise IbomValidationError(field, 'SVG 根节点必须为 <svg>', 'invalid_svg_root')

    return _render_clean_svg(root, field, depth=0, is_root=True)


def _reject_non_finite_json(constant):
    raise IbomValidationError('ibom', 'JSON 包含非法数值常数 %s' % constant, 'not_finite')


def _parse_payload(payload):
    if isinstance(payload, bytes):
        if len(payload) > MAX_RAW_INPUT_BYTES:
            raise IbomValidationError(
                'ibom', 'iBOM 数据体积超出上限（2 MB）', 'too_large')
        try:
            payload = payload.decode('utf-8')
        except UnicodeDecodeError:
            raise IbomValidationError('ibom', 'iBOM 必须是 UTF-8 编码', 'invalid_encoding')
    if isinstance(payload, str):
        if len(payload.encode('utf-8')) > MAX_RAW_INPUT_BYTES:
            raise IbomValidationError(
                'ibom', 'iBOM 数据体积超出上限（2 MB）', 'too_large')
        try:
            payload = json.loads(payload, parse_constant=_reject_non_finite_json)
        except IbomValidationError:
            raise
        except (ValueError, TypeError) as exc:
            raise IbomValidationError('ibom', 'iBOM JSON 解析失败：%s' % exc, 'invalid_json')
    if not isinstance(payload, dict):
        raise IbomValidationError('ibom', 'iBOM 根节点必须是 JSON 对象', 'invalid_type')
    return payload


def _validate_source(raw_source):
    if raw_source is None:
        return None
    if not isinstance(raw_source, dict):
        raise IbomValidationError('source', 'source 必须是对象', 'invalid')
    clean = {}
    kind = _parse_optional_text(raw_source.get('kind'), 'source.kind', 64)
    if kind is not None:
        if kind not in VALID_SOURCE_KINDS:
            raise IbomValidationError(
                'source.kind', 'source.kind 非法：%s' % kind, 'invalid')
        clean['kind'] = kind
    for key in ('board_name', 'pcb_uuid', 'exported_at'):
        val = _parse_optional_text(raw_source.get(key), 'source.' + key, 200)
        if val is not None:
            clean[key] = val
    return clean


def _validate_bounds(raw_bounds):
    if not isinstance(raw_bounds, dict):
        raise IbomValidationError('bounds', '缺少或非法的 bounds 对象', 'invalid')
    raw_min_x = raw_bounds.get('min_x')
    raw_min_y = raw_bounds.get('min_y')
    raw_max_x = raw_bounds.get('max_x')
    raw_max_y = raw_bounds.get('max_y')
    min_x = _parse_finite_number(raw_min_x, 'bounds.min_x')
    min_y = _parse_finite_number(raw_min_y, 'bounds.min_y')
    max_x = _parse_finite_number(raw_max_x, 'bounds.max_x')
    max_y = _parse_finite_number(raw_max_y, 'bounds.max_y')
    if float(raw_max_x) < float(raw_min_x) or max_x < min_x:
        raise IbomValidationError('bounds', 'bounds.max_x 不能小于 min_x', 'invalid_bounds')
    if float(raw_max_y) < float(raw_min_y) or max_y < min_y:
        raise IbomValidationError('bounds', 'bounds.max_y 不能小于 min_y', 'invalid_bounds')
    return {
        'min_x': min_x,
        'min_y': min_y,
        'max_x': max_x,
        'max_y': max_y,
    }


def _validate_outline(raw_outline):
    if not isinstance(raw_outline, (list, tuple)):
        raise IbomValidationError('outline', 'outline 必须是轮廓环数组', 'invalid')
    rings = []
    for idx, ring in enumerate(raw_outline):
        rings.append(_parse_points(ring, 'outline[%d]' % idx, min_points=3))
    return rings


def _validate_pad(raw_pad, field):
    if not isinstance(raw_pad, dict):
        raise IbomValidationError(field, '%s 必须是焊盘对象' % field, 'invalid')

    shape = raw_pad.get('shape')
    if not isinstance(shape, str) or shape not in VALID_PAD_SHAPES:
        raise IbomValidationError(
            field + '.shape',
            '%s 焊盘 shape 必须是 %s 之一' % (field, ', '.join(sorted(VALID_PAD_SHAPES))),
            'invalid_shape',
        )

    layer = raw_pad.get('layer')
    if not isinstance(layer, str) or layer not in VALID_PAD_LAYERS:
        raise IbomValidationError(
            field + '.layer',
            '%s 焊盘 layer 必须是 top/bottom/multi 之一' % field,
            'invalid_layer',
        )

    x = _parse_finite_number(raw_pad.get('x'), field + '.x')
    y = _parse_finite_number(raw_pad.get('y'), field + '.y')
    rotation = (
        0.0 if raw_pad.get('rotation') is None
        else _parse_finite_number(raw_pad.get('rotation'), field + '.rotation')
    )
    hole = (
        0.0 if raw_pad.get('hole') is None
        else _parse_finite_number(raw_pad.get('hole'), field + '.hole', minimum=0.0)
    )

    if shape == 'polygon':
        width = (
            0.0 if raw_pad.get('width') is None
            else _parse_finite_number(raw_pad.get('width'), field + '.width', minimum=0.0)
        )
        height = (
            0.0 if raw_pad.get('height') is None
            else _parse_finite_number(raw_pad.get('height'), field + '.height', minimum=0.0)
        )
        points = _parse_points(raw_pad.get('points'), field + '.points', min_points=3)
    else:
        width = _parse_finite_number(raw_pad.get('width'), field + '.width', minimum=0.0)
        height = _parse_finite_number(raw_pad.get('height'), field + '.height', minimum=0.0)
        raw_points = raw_pad.get('points')
        points = (
            _parse_points(raw_points, field + '.points', min_points=0)
            if raw_points is not None else None
        )

    pad = {
        'x': x,
        'y': y,
        'width': width,
        'height': height,
        'shape': shape,
        'rotation': rotation,
        'layer': layer,
        'hole': hole,
    }
    if points is not None:
        pad['points'] = points
    return pad


def _validate_components(raw_components):
    if not isinstance(raw_components, (list, tuple)):
        raise IbomValidationError('components', 'components 必须是数组', 'invalid')
    if len(raw_components) > MAX_COMPONENTS:
        raise IbomValidationError(
            'components',
            '单板器件数量（%d）超过上限 %d' % (len(raw_components), MAX_COMPONENTS),
            'too_many_components',
        )

    clean_components = []
    total_pads = 0
    for idx, comp in enumerate(raw_components):
        field = 'components[%d]' % idx
        if not isinstance(comp, dict):
            raise IbomValidationError(field, '%s 必须是器件对象' % field, 'invalid')

        designator = _parse_optional_text(comp.get('designator'), field + '.designator', 128)
        if not designator:
            raise IbomValidationError(
                field + '.designator', '%s 缺少非空位号 designator' % field, 'required')

        layer = comp.get('layer')
        if not isinstance(layer, str) or layer not in VALID_COMPONENT_LAYERS:
            raise IbomValidationError(
                field + '.layer',
                '%s 图层 layer 必须是 top 或 bottom' % field,
                'invalid_layer',
            )

        x = _parse_finite_number(comp.get('x'), field + '.x')
        y = _parse_finite_number(comp.get('y'), field + '.y')
        rotation = _parse_finite_number(comp.get('rotation'), field + '.rotation')

        footprint = _parse_optional_text(comp.get('footprint'), field + '.footprint', 200)
        value = _parse_optional_text(comp.get('value'), field + '.value', 200)
        raw_lcsc = _parse_optional_text(comp.get('lcsc_code'), field + '.lcsc_code', 64)
        lcsc_code = None
        if raw_lcsc is not None:
            lcsc_code = normalize_lcsc_code(raw_lcsc) or raw_lcsc

        raw_pads = comp.get('pads')
        if not isinstance(raw_pads, (list, tuple)):
            raise IbomValidationError(field + '.pads', '%s.pads 必须是数组' % field, 'invalid')
        total_pads += len(raw_pads)
        if total_pads > MAX_PADS:
            raise IbomValidationError(
                'components',
                '单板焊盘总数超过上限 %d' % MAX_PADS,
                'too_many_pads',
            )

        pads = [
            _validate_pad(pad, '%s.pads[%d]' % (field, pad_idx))
            for pad_idx, pad in enumerate(raw_pads)
        ]

        clean_components.append({
            'designator': designator,
            'layer': layer,
            'x': x,
            'y': y,
            'rotation': rotation,
            'footprint': footprint,
            'value': value,
            'lcsc_code': lcsc_code,
            'pads': pads,
        })
    return clean_components


def _validate_surfaces(raw_surfaces):
    if raw_surfaces is None:
        return None
    if not isinstance(raw_surfaces, dict):
        raise IbomValidationError('surfaces', 'surfaces 必须是对象', 'invalid')
    clean = {}
    for key in ('top_svg', 'bottom_svg'):
        val = raw_surfaces.get(key)
        if val is None or val == '':
            continue
        sanitized = sanitize_svg(val, field='surfaces.' + key)
        if sanitized:
            clean[key] = sanitized
    return clean


def validate_and_sanitize_ibom(payload):
    """Validate an ``ibom_json`` v1 payload and return a clean normalized dict."""
    data = _parse_payload(payload)

    version = data.get('schema_version')
    if isinstance(version, bool) or version != SCHEMA_VERSION:
        raise IbomValidationError(
            'schema_version', 'schema_version 必须为 %d' % SCHEMA_VERSION, 'invalid')

    if data.get('unit') != UNIT_MM:
        raise IbomValidationError('unit', 'unit 必须为 "mm"', 'invalid')

    if data.get('y_up') is not True:
        raise IbomValidationError('y_up', 'y_up 必须为 true', 'invalid')

    clean = {
        'schema_version': SCHEMA_VERSION,
        'unit': UNIT_MM,
        'y_up': True,
        'bounds': _validate_bounds(data.get('bounds')),
        'outline': _validate_outline(data.get('outline')),
        'components': _validate_components(data.get('components')),
    }

    source = _validate_source(data.get('source'))
    if source:
        clean['source'] = source

    surfaces = _validate_surfaces(data.get('surfaces'))
    if surfaces:
        clean['surfaces'] = surfaces

    encoded = serialize_ibom(clean).encode('utf-8')
    if len(encoded) > MAX_JSON_BYTES:
        raise IbomValidationError(
            'ibom',
            'iBOM 序列化体积（%d 字节）超过上限 %d 字节（2 MB），请精简铜皮底图后重试'
            % (len(encoded), MAX_JSON_BYTES),
            'too_large',
        )

    return clean


def serialize_ibom(clean_ibom):
    """Canonical compact UTF-8 JSON representation for storage and hashing."""
    return json.dumps(clean_ibom, ensure_ascii=False, separators=(',', ':'), sort_keys=True)


def summarize_ibom(clean_ibom):
    """Return canonical summary metrics for a validated ``ibom_json`` dict."""
    encoded = serialize_ibom(clean_ibom).encode('utf-8')
    components = clean_ibom.get('components') or []
    surfaces = clean_ibom.get('surfaces') or {}
    top_count = sum(1 for comp in components if comp.get('layer') == 'top')
    bottom_count = sum(1 for comp in components if comp.get('layer') == 'bottom')
    pad_count = sum(len(comp.get('pads') or []) for comp in components)
    has_surfaces = bool(
        (surfaces.get('top_svg') or '').strip()
        or (surfaces.get('bottom_svg') or '').strip()
    )
    return {
        'sha256': hashlib.sha256(encoded).hexdigest(),
        'component_count': len(components),
        'top_count': top_count,
        'bottom_count': bottom_count,
        'pad_count': pad_count,
        'has_surfaces': has_surfaces,
        'byte_size': len(encoded),
        'bounds': dict(clean_ibom.get('bounds') or {}),
    }


def extract_lcsc_codes(clean_ibom):
    """Return sorted unique normalized LCSC codes present in ``components``."""
    codes = set()
    for comp in (clean_ibom or {}).get('components') or []:
        code = normalize_lcsc_code(comp.get('lcsc_code'))
        if code:
            codes.add(code)
    return sorted(codes)
