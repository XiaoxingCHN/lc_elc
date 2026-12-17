# -*- coding: utf-8 -*-
"""项目用料 P0 的纯校验/数量规则（**不 import odoo**，可离线单测）。

本模块只处理「客户端传进来的行」到「可比较的需求/可配套数」之间的纯逻辑：

* 行字段校验与规范化（item_key、C 号、单套用量、来源行号）
* 需求归组：同一已确认物料的多行需求相加（重复引用同一 SN 也分别保留原行）
* 齐套计算：``can_build_sets = min(可用量 // 单套用量)``；任何未确认/无法读取的行
  返回 ``None``（"无法确认"），空 BOM 返回 0（不是无限套）
* 快照哈希：服务端未收到 ``snapshot_hash`` 时按同一份规范化内容生成

真正的库存读取（stock.quant / lab.bag）在模型层完成，这里只接收
``{group_key: {"confirmed": bool, "available_qty": number|None, "unknown": bool}}``。
这样数量口径可以离线回归，不会在控制器和模型里各写一套。
"""

import hashlib
import json
import re
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

__all__ = [
    'MaterialError',
    'CODE_VALIDATION',
    'CODE_AMBIGUOUS',
    'MAX_ROWS',
    'MAX_SETS',
    'MAX_QUANTITY',
    'QTY_DIGITS',
    'SOURCE_VALUES',
    'ALTERNATE_SOURCES',
    'BOM_BUCKETS',
    'MAX_ALTERNATES_PER_LINE',
    'MAX_ALTERNATE_NOTE_LEN',
    'normalize_catalog_code',
    'normalize_item_key',
    'normalize_source',
    'normalize_text',
    'parse_sets',
    'parse_quantity_per_set',
    'parse_alternates',
    'serialize_alternates',
    'parse_rows',
    'row_group_key',
    'aggregate_requirements',
    'evaluate_requirements',
    'evaluate_bom_buckets',
    'build_preview',
    'snapshot_hash',
    'json_number',
]

CODE_VALIDATION = 'VALIDATION_ERROR'
CODE_AMBIGUOUS = 'AMBIGUOUS_MATERIAL'

#: 一次用料单/BOM 的行数上限（EDA 单板通常远低于此值）
MAX_ROWS = 2000
#: 一次提交的套数上限，防止误传天文数字
MAX_SETS = 100000
#: 单个数量上限（与库存接口 lab_check_quantity 的 1e9 对齐）
MAX_QUANTITY = Decimal('1000000000')
#: 数量保留的小数位（不猜测物料单位换算，只稳定序列化）
QTY_DIGITS = 6

SOURCE_VALUES = ('eda', 'csv', 'manual')
ALTERNATE_SOURCES = ('equivalent', 'value_match', 'manual')
BOM_BUCKETS = ('stocked', 'alternate_satisfied', 'shortage', 'self_supplied')

MAX_NAME_LEN = 200
MAX_MPN_LEN = 120
MAX_PACKAGE_LEN = 80
MAX_DESIGNATORS_LEN = 2000
MAX_SOURCE_ROW_LEN = 80
MAX_SUBSTITUTE_LEN = 500
MAX_ALTERNATES_PER_LINE = 20
MAX_ALTERNATE_NOTE_LEN = 200

_LCSC_RE = re.compile(r'^C0*([0-9]+)$')
_ITEM_LAB_RE = re.compile(r'^lab:([0-9]+)$')


class MaterialError(ValueError):
    """纯逻辑校验失败：``code`` 用于映射到统一信封错误码。"""

    def __init__(self, field, message, reason='invalid', code=CODE_VALIDATION):
        super().__init__(message)
        self.field = field
        self.message = message
        self.reason = reason or 'invalid'
        self.code = code or CODE_VALIDATION

    def fields(self):
        return {self.field: self.reason}


# ---------------------------------------------------------------------------
# 规范化
# ---------------------------------------------------------------------------
def normalize_catalog_code(value):
    """把任意写法规范为 ``C123``（与 inventory_codec.normalize_lcsc_code 一致）。

    ``C1`` 合法，``C007`` 与 ``C7`` 归一为 ``C7``；空值/非法返回 ``None``。
    """
    if value is None:
        return None
    text = str(value).strip().upper().replace(' ', '')
    if not text:
        return None
    if not text.startswith('C'):
        text = 'C' + text.lstrip('C')
    match = _LCSC_RE.match(text)
    if not match:
        return None
    number = match.group(1)
    if not number:
        return None
    return 'C' + number


def normalize_item_key(value):
    """规整 item_key 为 ``lcsc:C123`` 或 ``lab:<id>``；非法返回 ``None``。"""
    if value is None:
        return None
    key = str(value).strip()
    if not key:
        return None
    lowered = key.lower()
    if lowered.startswith('lcsc:'):
        code = normalize_catalog_code(key.split(':', 1)[1])
        return 'lcsc:%s' % code if code else None
    if lowered.startswith('lab:'):
        suffix = key.split(':', 1)[1].strip()
        if suffix.isdigit() and int(suffix) > 0:
            return 'lab:%d' % int(suffix)
        return None
    code = normalize_catalog_code(key)
    return 'lcsc:%s' % code if code else None


def normalize_source(value):
    """来源类型：edic / csv / manual；空值按 manual 处理。"""
    if value in (None, '', False):
        return 'manual'
    text = str(value).strip().lower()
    if text not in SOURCE_VALUES:
        raise MaterialError('source', '来源类型必须是 %s 之一，收到 %r'
                            % ('/'.join(SOURCE_VALUES), value), 'invalid')
    return text


def normalize_text(value, field, max_length, required=False):
    if value in (None, '', False):
        if required:
            raise MaterialError(field, '缺少 %s' % field, 'required')
        return None
    if not isinstance(value, (str, int, float)) or isinstance(value, bool):
        raise MaterialError(field, '%s 必须是文本' % field, 'not_text')
    text = str(value).strip()
    if not text:
        if required:
            raise MaterialError(field, '缺少 %s' % field, 'required')
        return None
    if len(text) > max_length:
        raise MaterialError(field, '%s 过长（最多 %d 个字符）'
                            % (field, max_length), 'too_long')
    return text


# ---------------------------------------------------------------------------
# 数值
# ---------------------------------------------------------------------------
def _to_decimal(value, field):
    if isinstance(value, bool):
        raise MaterialError(field, '%s 必须是数字，不能是布尔值' % field, 'not_a_number')
    if value in (None, ''):
        raise MaterialError(field, '缺少 %s' % field, 'required')
    try:
        number = Decimal(str(value).strip())
    except (InvalidOperation, ValueError, TypeError):
        raise MaterialError(field, '%s 必须是数字，收到 %r' % (field, value),
                            'not_a_number')
    if not number.is_finite():
        raise MaterialError(field, '%s 必须是有限数字（不接受 NaN/Infinity）' % field,
                            'not_finite')
    return number


def _quantize(number):
    quant = Decimal(1).scaleb(-QTY_DIGITS)
    return number.quantize(quant, rounding=ROUND_HALF_UP)


def parse_sets(value):
    """套数：正整数，1..MAX_SETS。"""
    number = _to_decimal(value, 'sets')
    if number != number.to_integral_value():
        raise MaterialError('sets', '套数必须是整数，收到 %s' % value, 'not_integer')
    sets = int(number)
    if sets <= 0:
        raise MaterialError('sets', '套数必须大于 0，收到 %s' % sets, 'not_positive')
    if sets > MAX_SETS:
        raise MaterialError('sets', '套数不能超过 %s' % MAX_SETS, 'too_large')
    return sets


def parse_quantity_per_set(value, field='quantity_per_set'):
    """单套用量：有限正数，量化到 6 位小数。"""
    raw = _to_decimal(value, field)
    if raw <= 0:
        raise MaterialError(field, '单套用量必须大于 0，收到 %s' % value,
                            'not_positive')
    if raw > MAX_QUANTITY:
        raise MaterialError(field, '单套用量明显不合理（上限 %s）' % MAX_QUANTITY,
                            'too_large')
    number = _quantize(raw)
    if number <= 0:
        raise MaterialError(field, '单套用量四舍五入到 6 位小数后为 0，收到 %s'
                            % value, 'rounds_to_zero')
    return number


def json_number(value):
    """Decimal -> JSON 数字：整数输出 int，其余输出 float（最多 6 位）。"""
    if value is None:
        return None
    if not isinstance(value, Decimal):
        try:
            value = _quantize(Decimal(str(value)))
        except (InvalidOperation, ValueError):
            return None
    if value == value.to_integral_value():
        return int(value)
    return float(value)


def _decimal_text(value):
    number = _quantize(value)
    text = format(number, 'f')
    if '.' in text:
        text = text.rstrip('0').rstrip('.')
    return text or '0'


# ---------------------------------------------------------------------------
# 行解析
# ---------------------------------------------------------------------------
def _parse_template_id(value, field):
    if value in (None, '', False):
        return None
    if isinstance(value, bool):
        raise MaterialError(field, '%s 必须是正整数，不能是布尔值' % field,
                            'not_a_number')
    try:
        number = int(str(value).strip())
    except (TypeError, ValueError):
        raise MaterialError(field, '%s 必须是整数，收到 %r' % (field, value),
                            'not_a_number')
    if number <= 0:
        raise MaterialError(field, '%s 必须是正整数' % field, 'not_positive')
    return number


def _parse_bool(value, field, default=False):
    if value is None:
        return default
    if isinstance(value, bool):
        return value
    if value in (0, 1):
        return bool(value)
    raise MaterialError(field, '%s 必须是布尔值' % field, 'invalid')


def parse_alternates(value, field='alternates'):
    """解析并规范化 BOM 行替代料清单：[{lcsc_code, source, note?}]。"""
    if value in (None, '', False):
        return []
    if isinstance(value, str):
        text = value.strip()
        if not text:
            return []
        try:
            value = json.loads(text)
        except (ValueError, TypeError):
            raise MaterialError(field, '%s JSON 格式无效' % field, 'invalid_json')
    if not isinstance(value, (list, tuple)):
        raise MaterialError(field, '%s 必须是数组' % field, 'invalid')
    if len(value) > MAX_ALTERNATES_PER_LINE:
        raise MaterialError(
            field, '每行最多绑定 %d 个替代料' % MAX_ALTERNATES_PER_LINE, 'too_many')

    cleaned = []
    seen_codes = set()
    for idx, entry in enumerate(value, start=1):
        if not isinstance(entry, dict):
            raise MaterialError(
                field, '第 %d 个替代料格式错误（应为对象）' % idx, 'invalid')
        raw_code = entry.get('lcsc_code')
        if raw_code in (None, '', False):
            raw_code = entry.get('catalog_code')
        code = normalize_catalog_code(raw_code)
        if not code:
            raise MaterialError(
                field, '第 %d 个替代料的 C 编号无效：%r' % (idx, raw_code), 'invalid_code')
        raw_source = entry.get('source')
        if raw_source in (None, '', False):
            source = 'manual'
        else:
            source = str(raw_source).strip().lower()
            if source not in ALTERNATE_SOURCES:
                raise MaterialError(
                    field,
                    '第 %d 个替代料来源必须是 %s 之一，收到 %r'
                    % (idx, '/'.join(ALTERNATE_SOURCES), raw_source),
                    'invalid_source',
                )
        note = normalize_text(entry.get('note'), 'note', MAX_ALTERNATE_NOTE_LEN)
        if code in seen_codes:
            continue
        seen_codes.add(code)
        item = {'lcsc_code': code, 'source': source}
        if note is not None:
            item['note'] = note
        cleaned.append(item)
    return cleaned


def serialize_alternates(value, field='alternates'):
    clean = parse_alternates(value, field=field)
    return json.dumps(clean, ensure_ascii=False, separators=(',', ':')) if clean else False


def parse_row(raw, index):
    """把一行客户端输入规范化；index 从 1 开始用于定位错误。"""
    if not isinstance(raw, dict):
        raise MaterialError('rows', '第 %d 行格式错误（应为对象）' % index, 'invalid')
    item_key = normalize_item_key(raw.get('item_key'))
    if not item_key:
        raise MaterialError('rows', '第 %d 行的 item_key 非法：%r（应为 lcsc:C123 或 lab:<id>）'
                            % (index, raw.get('item_key')), 'item_key_invalid')

    raw_qty = raw.get('qty_per_set')
    if raw_qty in (None, ''):
        raw_qty = raw.get('quantity_per_set')
    try:
        qty_per_set = parse_quantity_per_set(raw_qty)
    except MaterialError as error:
        raise MaterialError('rows', '第 %d 行：%s' % (index, error.message),
                            error.reason)

    catalog_raw = raw.get('catalog_code')
    catalog_code = None
    if catalog_raw not in (None, '', False):
        catalog_code = normalize_catalog_code(catalog_raw)
        if not catalog_code:
            raise MaterialError('rows', '第 %d 行的 catalog_code 非法：%r'
                                % (index, catalog_raw), 'catalog_code_invalid')
    if item_key.startswith('lcsc:'):
        implicit_code = item_key.split(':', 1)[1]
        if catalog_code and catalog_code != implicit_code:
            raise MaterialError('catalog_code',
                                '第 %d 行的 C 编号 %s 与 item_key %s 冲突'
                                % (index, catalog_code, item_key),
                                'conflict')
        catalog_code = implicit_code

    product_template_id = _parse_template_id(
        raw.get('product_template_id'), 'product_template_id')
    if item_key.startswith('lab:'):
        implied_id = int(item_key.split(':', 1)[1])
        if product_template_id and product_template_id != implied_id:
            raise MaterialError('product_template_id',
                                '第 %d 行的 product_template_id=%s 与 item_key %s 不是同一档案'
                                % (index, product_template_id, item_key),
                                'conflict')
        product_template_id = implied_id

    return {
        'index': index,
        'item_key': item_key,
        'catalog_code': catalog_code,
        'product_template_id': product_template_id,
        'name': normalize_text(raw.get('name'), 'name', MAX_NAME_LEN),
        'mpn': normalize_text(raw.get('mpn'), 'mpn', MAX_MPN_LEN),
        'package': normalize_text(raw.get('package'), 'package', MAX_PACKAGE_LEN),
        'designators': _normalize_designators(raw.get('designators')),
        'source_row': normalize_text(raw.get('source_row'), 'source_row',
                                     MAX_SOURCE_ROW_LEN),
        'substitute_note': normalize_text(raw.get('substitute_note'),
                                          'substitute_note', MAX_SUBSTITUTE_LEN),
        'is_self_supplied': _parse_bool(
            raw.get('is_self_supplied'), 'is_self_supplied', default=False),
        'alternates': parse_alternates(
            raw.get('alternates') if 'alternates' in raw
            else raw.get('alternate_codes_json')),
        'qty_per_set': qty_per_set,
    }


def _normalize_designators(value):
    if value in (None, '', False):
        return None
    if isinstance(value, (list, tuple)):
        value = ','.join(str(item).strip() for item in value if str(item).strip())
    return normalize_text(value, 'designators', MAX_DESIGNATORS_LEN)


def parse_rows(rows, required=False):
    """解析行列表；``required`` 时至少一行。空列表返回 []。"""
    if rows in (None, ''):
        rows = []
    if not isinstance(rows, (list, tuple)):
        raise MaterialError('rows', 'rows 必须是数组', 'invalid')
    if len(rows) > MAX_ROWS:
        raise MaterialError('rows', '一次最多 %d 行，收到 %d 行'
                            % (MAX_ROWS, len(rows)), 'too_many')
    if required and not rows:
        raise MaterialError('rows', '用料明细不能为空', 'required')
    return [parse_row(raw, index) for index, raw in enumerate(rows, start=1)]


# ---------------------------------------------------------------------------
# 需求归组
# ---------------------------------------------------------------------------
def row_group_key(row):
    """同一库存实体的归组键：已确认档案优先 lab:<id>，否则 lcsc:Cxxx。"""
    if row.get('product_template_id'):
        return 'lab:%d' % int(row['product_template_id'])
    if row.get('catalog_code'):
        return 'lcsc:%s' % row['catalog_code']
    return row['item_key']


def _merge_text(target, value):
    if not value:
        return target
    if not target:
        return value
    parts = [part for part in str(target).split(',') if part]
    if str(value) not in parts:
        parts.append(str(value))
    return ','.join(parts)


def aggregate_requirements(rows, sets):
    """按归组键汇总单套用量与总需求；同一物料多行分别保留原行信息。"""
    groups = {}
    order = []
    for row in rows:
        key = row_group_key(row)
        group = groups.get(key)
        if group is None:
            group = {
                'key': key,
                'item_key': row['item_key'],
                'catalog_code': row.get('catalog_code'),
                'product_template_id': row.get('product_template_id'),
                'name': row.get('name'),
                'mpn': row.get('mpn'),
                'package': row.get('package'),
                'designators': None,
                'source_rows': [],
                'row_count': 0,
                'qty_per_set': Decimal('0'),
                'is_self_supplied': bool(row.get('is_self_supplied')),
                'alternates': list(row.get('alternates') or []),
            }
            groups[key] = group
            order.append(key)
        group['qty_per_set'] += row['qty_per_set']
        group['row_count'] += 1
        if not row.get('is_self_supplied'):
            group['is_self_supplied'] = False
        group['designators'] = _merge_text(group['designators'],
                                           row.get('designators'))
        if row.get('source_row'):
            group['source_rows'].append(row['source_row'])
        if not group['name'] and row.get('name'):
            group['name'] = row['name']
        if not group['mpn'] and row.get('mpn'):
            group['mpn'] = row['mpn']
        if not group['package'] and row.get('package'):
            group['package'] = row['package']

    result = []
    for key in order:
        group = groups[key]
        group['qty_required'] = group['qty_per_set'] * Decimal(sets)
        result.append(group)
    return result


# ---------------------------------------------------------------------------
# 齐套评估
# ---------------------------------------------------------------------------
def _availability_for(availability, key):
    if not availability:
        return {}
    return availability.get(key) or {}


def evaluate_requirements(requirements, availability):
    """把需求与库存事实合并成预览结果。

    ``availability`` 结构::

        {group_key: {"confirmed": bool, "available_qty": number|None,
                     "unknown": bool, "reason": str|None}}

    返回 ``requirement[]``、``available_qty``、``shortage[]``、``can_build_sets``。
    任何必需行 unknown → ``can_build_sets=None``（不能显示为 0 或无限）；
    空需求 → 0。
    """
    if not requirements:
        return {
            'requirement': [],
            'available_qty': [],
            'shortage': [],
            'can_build_sets': 0,
            'unknown': False,
            'unknown_items': [],
        }

    requirement_rows = []
    available_rows = []
    shortage_rows = []
    unknown_items = []
    builds = []

    for requirement in requirements:
        if requirement.get('is_self_supplied'):
            requirement_rows.append({
                'key': requirement['key'],
                'item_key': requirement['item_key'],
                'catalog_code': requirement.get('catalog_code'),
                'product_template_id': requirement.get('product_template_id'),
                'name': requirement.get('name'),
                'mpn': requirement.get('mpn'),
                'package': requirement.get('package'),
                'designators': requirement.get('designators'),
                'source_rows': requirement.get('source_rows') or [],
                'row_count': requirement['row_count'],
                'qty_per_set': json_number(requirement['qty_per_set']),
                'qty_required': json_number(requirement['qty_required']),
                'available_qty': None,
                'shortage': 0,
                'can_build_sets': None,
                'confirmed': True,
                'is_self_supplied': True,
                'bucket': 'self_supplied',
            })
            available_rows.append({
                'key': requirement['key'],
                'item_key': requirement['item_key'],
                'catalog_code': requirement.get('catalog_code'),
                'product_template_id': requirement.get('product_template_id'),
                'available_qty': None,
                'confirmed': True,
                'is_self_supplied': True,
            })
            continue
        info = _availability_for(availability, requirement['key'])
        confirmed = bool(info.get('confirmed')) and bool(
            requirement.get('product_template_id'))
        unknown = bool(info.get('unknown')) or not confirmed
        available = None
        shortage = None
        can_build = None
        if unknown:
            reason = info.get('reason') or (
                'unconfirmed' if not requirement.get('product_template_id')
                else 'inventory_unknown')
            unknown_items.append({
                'key': requirement['key'],
                'item_key': requirement['item_key'],
                'catalog_code': requirement.get('catalog_code'),
                'product_template_id': requirement.get('product_template_id'),
                'reason': reason,
            })
        else:
            raw_available = info.get('available_qty')
            try:
                available = Decimal(str(raw_available))
            except (InvalidOperation, ValueError, TypeError):
                available = None
            if available is None or not available.is_finite():
                unknown = True
                unknown_items.append({
                    'key': requirement['key'],
                    'item_key': requirement['item_key'],
                    'catalog_code': requirement.get('catalog_code'),
                    'product_template_id': requirement.get('product_template_id'),
                    'reason': 'inventory_unknown',
                })
            else:
                if available < 0:
                    available = Decimal('0')
                qty = requirement['qty_per_set']
                can_build = int(available // qty) if qty > 0 else None
                builds.append(can_build or 0)
                short = requirement['qty_required'] - available
                shortage = short if short > 0 else Decimal('0')

        requirement_rows.append({
            'key': requirement['key'],
            'item_key': requirement['item_key'],
            'catalog_code': requirement.get('catalog_code'),
            'product_template_id': requirement.get('product_template_id'),
            'name': requirement.get('name'),
            'mpn': requirement.get('mpn'),
            'package': requirement.get('package'),
            'designators': requirement.get('designators'),
            'source_rows': requirement.get('source_rows') or [],
            'row_count': requirement['row_count'],
            'qty_per_set': json_number(requirement['qty_per_set']),
            'qty_required': json_number(requirement['qty_required']),
            'available_qty': json_number(available),
            'shortage': json_number(shortage),
            'can_build_sets': can_build,
            'confirmed': confirmed,
        })
        available_rows.append({
            'key': requirement['key'],
            'item_key': requirement['item_key'],
            'catalog_code': requirement.get('catalog_code'),
            'product_template_id': requirement.get('product_template_id'),
            'available_qty': json_number(available),
            'confirmed': confirmed,
        })
        if shortage is not None and shortage > 0:
            shortage_rows.append({
                'key': requirement['key'],
                'item_key': requirement['item_key'],
                'catalog_code': requirement.get('catalog_code'),
                'product_template_id': requirement.get('product_template_id'),
                'qty_required': json_number(requirement['qty_required']),
                'available_qty': json_number(available),
                'shortage': json_number(shortage),
            })

    if unknown_items:
        can_build_sets = None
    else:
        can_build_sets = min(builds) if builds else 0

    return {
        'requirement': requirement_rows,
        'available_qty': available_rows,
        'shortage': shortage_rows,
        'can_build_sets': can_build_sets,
        'unknown': bool(unknown_items),
        'unknown_items': unknown_items,
    }


def _nonneg_decimal(value):
    if value in (None, '', False) or isinstance(value, bool):
        return Decimal('0')
    try:
        num = Decimal(str(value))
    except (InvalidOperation, ValueError, TypeError):
        return Decimal('0')
    if not num.is_finite() or num <= 0:
        return Decimal('0')
    return _quantize(num)


def _line_entity_key(line):
    tmpl_id = line.get('product_template_id')
    if tmpl_id not in (None, '', False):
        try:
            return 'lab:%d' % int(tmpl_id)
        except (TypeError, ValueError):
            pass
    code = normalize_catalog_code(line.get('catalog_code'))
    if code:
        return 'lcsc:%s' % code
    item_key = normalize_item_key(line.get('item_key'))
    return item_key or ''


def evaluate_bom_buckets(lines, stock_by_code=None, stock_by_key=None,
                         occupancy_by_key=None):
    """四桶 BOM 齐套评估与替代料防重复归因（纯 Python，不依赖 Odoo）。

    四桶定义：
    * ``self_supplied``：自备件/需另购，``shortage_qty = 0``，不计入仓库缺料，
      且从配套率分母排除；
    * ``stocked``：扣除项目已占用后，主料可用库存足以覆盖净需求；
    * ``alternate_satisfied``：主料不足，但已绑定替代料在全局去重池中的可用库存
      足以覆盖剩余缺口（同一替代料跨多行不重复扣减）；
    * ``shortage``：主料与已绑定替代料均不足以覆盖净需求。
    """
    raw_lines = list(lines or [])
    code_pool = {}
    for raw_code, raw_qty in (stock_by_code or {}).items():
        code = normalize_catalog_code(raw_code)
        if code:
            code_pool[code] = _nonneg_decimal(raw_qty)

    key_pool = {}
    for raw_key, raw_qty in (stock_by_key or {}).items():
        if raw_key:
            key_pool[str(raw_key)] = _nonneg_decimal(raw_qty)

    occ_pool = None
    if occupancy_by_key is not None:
        occ_pool = {
            str(k): _nonneg_decimal(v)
            for k, v in occupancy_by_key.items()
            if k
        }

    # 如果调用方仅在行上给了 available_qty（未传 stock_by_key/stock_by_code），
    # 为同一实体建一次池，保证多行引用同一物料时也不重复计算主库存。
    for idx, line in enumerate(raw_lines):
        if line.get('is_self_supplied'):
            continue
        ekey = _line_entity_key(line)
        code = normalize_catalog_code(line.get('catalog_code'))
        if not code and str(line.get('item_key') or '').lower().startswith('lcsc:'):
            code = normalize_catalog_code(str(line.get('item_key')).split(':', 1)[1])
        explicit_avail = line.get('available_qty')
        if explicit_avail is None:
            explicit_avail = line.get('available_quantity')
        if explicit_avail is not None:
            avail_dec = _nonneg_decimal(explicit_avail)
            pool_key = ekey or ('__row_%d' % idx)
            if pool_key not in key_pool:
                key_pool[pool_key] = avail_dec
            if code and stock_by_code is None and code not in code_pool:
                code_pool[code] = avail_dec

    staged = []
    # Pass 1：自备件隔离 + 主料占用与主库存分配
    for idx, line in enumerate(raw_lines):
        is_self_supplied = bool(line.get('is_self_supplied'))
        alternates = parse_alternates(
            line.get('alternates') if 'alternates' in line
            else line.get('alternate_codes_json'))
        req = _nonneg_decimal(
            line.get('required_qty')
            if line.get('required_qty') is not None
            else (line.get('required_quantity')
                  if line.get('required_quantity') is not None
                  else line.get('qty_required'))
        )
        ekey = _line_entity_key(line)
        code = normalize_catalog_code(line.get('catalog_code'))
        if not code and str(line.get('item_key') or '').lower().startswith('lcsc:'):
            code = normalize_catalog_code(str(line.get('item_key')).split(':', 1)[1])

        if is_self_supplied:
            staged.append({
                'line': line,
                'ekey': ekey,
                'code': code,
                'is_self_supplied': True,
                'alternates': alternates,
                'required': req,
                'occupied': Decimal('0'),
                'net_demand': Decimal('0'),
                'primary_avail_snapshot': Decimal('0'),
                'primary_used': Decimal('0'),
                'remaining': Decimal('0'),
                'bucket': 'self_supplied',
                'shortage': Decimal('0'),
                'alternate_used': None,
                'alternates_used': [],
            })
            continue

        if occ_pool is not None and ekey and ekey in occ_pool:
            pool_occ = occ_pool[ekey]
            occupied = min(req, pool_occ)
            occ_pool[ekey] = pool_occ - occupied
        else:
            raw_occ = line.get('occupied_qty')
            if raw_occ is None:
                raw_occ = line.get('occupied_quantity')
            if raw_occ is None:
                raw_occ = line.get('issued_quantity')
            occupied = _nonneg_decimal(raw_occ)

        net_demand = max(Decimal('0'), req - occupied)
        pool_key = ekey or ('__row_%d' % idx)
        if pool_key in key_pool:
            primary_avail = key_pool[pool_key]
            primary_used = min(net_demand, primary_avail)
            key_pool[pool_key] = primary_avail - primary_used
            if code and code in code_pool:
                code_pool[code] = max(Decimal('0'), code_pool[code] - primary_used)
        elif code and code in code_pool:
            primary_avail = code_pool[code]
            primary_used = min(net_demand, primary_avail)
            code_pool[code] = primary_avail - primary_used
        else:
            primary_avail = Decimal('0')
            primary_used = Decimal('0')

        remaining = net_demand - primary_used
        staged.append({
            'line': line,
            'ekey': ekey,
            'code': code,
            'is_self_supplied': False,
            'alternates': alternates,
            'required': req,
            'occupied': occupied,
            'net_demand': net_demand,
            'primary_avail_snapshot': primary_avail,
            'primary_used': primary_used,
            'remaining': remaining,
            'bucket': 'stocked' if remaining <= Decimal('0') else None,
            'shortage': Decimal('0') if remaining <= Decimal('0') else remaining,
            'alternate_used': None,
            'alternates_used': [],
        })

    # Pass 2：主料不足的非自备件行，按顺序从去重替代料池归因
    for entry in staged:
        if entry['bucket'] is not None:
            continue
        remaining = entry['remaining']
        candidates = [
            alt for alt in entry['alternates']
            if alt['lcsc_code'] != entry['code']
        ]
        # 优先单一替代料完整覆盖
        single_hit = None
        for alt in candidates:
            if code_pool.get(alt['lcsc_code'], Decimal('0')) >= remaining:
                single_hit = alt
                break
        if single_hit is not None:
            alt_code = single_hit['lcsc_code']
            avail_before = code_pool[alt_code]
            code_pool[alt_code] = avail_before - remaining
            used_info = {
                'lcsc_code': alt_code,
                'source': single_hit['source'],
                'used_quantity': json_number(remaining),
                'available_quantity': json_number(avail_before),
            }
            if single_hit.get('note'):
                used_info['note'] = single_hit['note']
            entry['bucket'] = 'alternate_satisfied'
            entry['shortage'] = Decimal('0')
            entry['alternate_used'] = used_info
            entry['alternates_used'] = [used_info]
            continue

        # 否则检查多个已绑定替代料合并可用量是否足够
        total_alt_avail = sum(
            (code_pool.get(alt['lcsc_code'], Decimal('0')) for alt in candidates),
            Decimal('0'),
        )
        if total_alt_avail >= remaining and remaining > Decimal('0'):
            need = remaining
            used_list = []
            for alt in candidates:
                if need <= Decimal('0'):
                    break
                alt_code = alt['lcsc_code']
                avail_before = code_pool.get(alt_code, Decimal('0'))
                if avail_before <= Decimal('0'):
                    continue
                take = min(need, avail_before)
                code_pool[alt_code] = avail_before - take
                need -= take
                info = {
                    'lcsc_code': alt_code,
                    'source': alt['source'],
                    'used_quantity': json_number(take),
                    'available_quantity': json_number(avail_before),
                }
                if alt.get('note'):
                    info['note'] = alt['note']
                used_list.append(info)
            entry['bucket'] = 'alternate_satisfied'
            entry['shortage'] = Decimal('0')
            entry['alternate_used'] = used_list[0] if used_list else None
            entry['alternates_used'] = used_list
        else:
            entry['bucket'] = 'shortage'
            entry['shortage'] = remaining

    bucket_counts = {bucket: 0 for bucket in BOM_BUCKETS}
    evaluated_items = []
    warehouse_shortage_sum = Decimal('0')
    for entry in staged:
        bucket = entry['bucket']
        bucket_counts[bucket] += 1
        warehouse_shortage_sum += entry['shortage']
        out = dict(entry['line'])
        out.update({
            'catalog_code': entry['code'] or entry['line'].get('catalog_code'),
            'is_self_supplied': entry['is_self_supplied'],
            'alternates': entry['alternates'],
            'required_quantity': json_number(entry['required']),
            'occupied_quantity': json_number(entry['occupied']),
            'net_demand': json_number(entry['net_demand']),
            'available_quantity': json_number(entry['primary_avail_snapshot']),
            'shortage_qty': json_number(entry['shortage']),
            'warehouse_shortage_quantity': json_number(entry['shortage']),
            'bucket': bucket,
            'alternate_used': entry['alternate_used'],
            'alternates_used': entry['alternates_used'],
        })
        evaluated_items.append(out)

    denominator = (
        bucket_counts['stocked']
        + bucket_counts['alternate_satisfied']
        + bucket_counts['shortage']
    )
    satisfied = bucket_counts['stocked'] + bucket_counts['alternate_satisfied']
    if denominator > 0:
        readiness_ratio = round(satisfied / denominator, 4)
    elif bucket_counts['self_supplied'] > 0:
        readiness_ratio = 1.0
    else:
        readiness_ratio = 0.0

    return {
        'items': evaluated_items,
        'bucket_counts': bucket_counts,
        'warehouse_shortage_total': json_number(warehouse_shortage_sum),
        'readiness_denominator': denominator,
        'readiness_satisfied': satisfied,
        'readiness_ratio': readiness_ratio,
    }


def build_preview(rows, sets, availability):
    """预览入口：解析行 → 归组 → 结合库存事实。"""
    parsed = parse_rows(rows)
    requirements = aggregate_requirements(parsed, sets)
    result = evaluate_requirements(requirements, availability)
    result['sets'] = sets
    return result


# ---------------------------------------------------------------------------
# 快照哈希
# ---------------------------------------------------------------------------
def snapshot_hash(rows, source=None, source_ref=None):
    """稳定快照哈希：source + source_ref + 规范化后的行内容。

    不依赖客户端哈希算法；服务端未收到 ``snapshot_hash`` 时使用。
    """
    parsed = parse_rows(rows)
    def _hash_row(row):
        item = {
            'item_key': row['item_key'],
            'catalog_code': row['catalog_code'],
            'product_template_id': row['product_template_id'],
            'qty_per_set': _decimal_text(row['qty_per_set']),
            'name': row['name'],
            'mpn': row['mpn'],
            'package': row['package'],
            'designators': row['designators'],
            'source_row': row['source_row'],
            'substitute_note': row['substitute_note'],
        }
        if row.get('is_self_supplied'):
            item['is_self_supplied'] = True
        if row.get('alternates'):
            item['alternates'] = row['alternates']
        return item

    payload = {
        'source': normalize_source(source),
        'source_ref': (str(source_ref).strip() if source_ref not in (None, '') else None),
        'rows': [_hash_row(row) for row in parsed],
    }
    encoded = json.dumps(payload, ensure_ascii=False, sort_keys=True,
                         separators=(',', ':')).encode('utf-8')
    return hashlib.sha256(encoded).hexdigest()