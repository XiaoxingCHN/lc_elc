# -*- coding: utf-8 -*-
"""Pure rules for dual-source catalog search.

Odoo local rows and LCSC supplier facts are separate inputs. Only a canonical
C code may join them; a supplier row never supplies laboratory stock, and a
local row's identity is never replaced by a supplier name.
"""
import importlib.util
import os
import re

try:                            # Odoo package import
    from ..models.lab_catalog_identity import normalize_catalog_code
except ImportError:             # direct file loading in offline tests
    _spec = importlib.util.spec_from_file_location(
        'lc_catalog_identity',
        os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                     'models', 'lab_catalog_identity.py'))
    _identity = importlib.util.module_from_spec(_spec)
    _spec.loader.exec_module(_identity)
    normalize_catalog_code = _identity.normalize_catalog_code


def query_plan(value):
    """Return the supplier query kind, or None for a local-only identifier."""
    text = ' '.join(str(value or '').split())
    if not text or text.upper().startswith('LAB-'):
        return None
    code = normalize_catalog_code(text)
    if code:
        return {'kind': 'c_code', 'query': code}
    if re.match(r'^[A-Za-z0-9][A-Za-z0-9._/+~-]+$', text) and any(c.isalpha() for c in text):
        if len(text) >= 5 and not re.search(r'\d+[Rr]\d*', text):
            return {'kind': 'mpn', 'query': ''.join(text.split()).upper()}
    return {'kind': 'keyword', 'query': text} if len(text) >= 5 and any(c.isalpha() for c in text) else None


def _first_tier_price(row):
    tiers = []
    for tier in (row or {}).get('smtComponentPriceInfoVOList') or []:
        try:
            tiers.append((int(tier.get('startNumber') or 0),
                          float(tier.get('productPrice'))))
        except (TypeError, ValueError):
            continue
    return sorted(tiers)[0][1] if tiers else None


def _parameters(text):
    out = []
    for part in str(text or '').split(','):
        name, sep, value = part.partition(':')
        if sep and name.strip() and value.strip():
            out.append({'name': name.strip(), 'value': value.strip()})
    return out


def _supplier_item(key, source, name='', mpn='', brand='', package='', category='',
                   parameters=None, catalog_stock=None, price=None, source_url=''):
    return {
        'item_key': key, 'catalog_code': key.split(':', 1)[1],
        'name': name or '', 'mpn': mpn or '', 'brand': brand or '',
        'package': package or '', 'category_name': category or '',
        'category_id': None, 'category_path': '', 'parameters': parameters or [],
        'image_url': None, 'datasheet_url': None,
        'source_url': source_url if source_url.startswith('https://') else None,
        'source': source, 'supplier_status': 'ready',
        'catalog_stock': catalog_stock, 'price': price, 'currency': 'CNY',
        'lab_quantity': None, 'lab_available_quantity': None,
        'lab_template_ids': [], 'has_stock': False,
    }


def smt_card(row, expected=None):
    code = normalize_catalog_code((row or {}).get('componentCode'))
    wanted = normalize_catalog_code(expected) if expected else None
    if not code or (wanted and code != wanted):
        raise ValueError('供应商返回的 C 号与查询不一致。')
    stock = row.get('stockNum')
    return _supplier_item(
        'lcsc:%s' % code, 'lcsc_smt',
        name=row.get('componentName') or row.get('componentModel') or '',
        mpn=row.get('componentModel') or '', brand=row.get('componentBrand') or '',
        package=row.get('componentSpecification') or '',
        category=row.get('componentType') or '',
        parameters=_parameters(row.get('paramTextAll')),
        catalog_stock=int(stock) if isinstance(stock, (int, float)) else None,
        price=_first_tier_price(row),
        # SMT returns componentId, which is not the verified mall product id.
        source_url='')


def candidate_card(row):
    code = normalize_catalog_code((row or {}).get('catalog_code') or row.get('productCode'))
    if not code:
        raise ValueError('候选缺少合法 C 号。')
    return _supplier_item(
        'lcsc:%s' % code, 'lcsc_search',
        name=row.get('name') or row.get('title') or '',
        mpn=row.get('mpn') or row.get('productModel') or '',
        brand=row.get('brand') or row.get('brandNameEn') or '',
        package=row.get('package') or row.get('encapStandard') or '',
        source_url=row.get('source_url') or '')


def _code_key(item):
    item = item or {}
    code = normalize_catalog_code(item.get('catalog_code'))
    if code:
        return code
    key = str(item.get('item_key') or '')
    return normalize_catalog_code(key[5:]) if key.startswith('lcsc:') else None


def merge_results(local_items, supplier_items, stock_only=False):
    """Merge by canonical C code; local inventory and identity win."""
    merged = [dict(item) for item in local_items or []]
    index = {}
    for position, item in enumerate(merged):
        code = _code_key(item)
        if code:
            index[code] = position
    for supplier in supplier_items or []:
        code = _code_key(supplier)
        if stock_only and (not code or code not in index):
            continue
        if code and code in index:
            target = merged[index[code]]
            for field, value in supplier.items():
                if field in ('name', 'lab_quantity', 'lab_available_quantity',
                             'lab_template_ids', 'has_stock', 'item_key',
                             'catalog_code'):
                    continue
                if value not in (None, '', [], {}) and target.get(field) in (None, '', [], {}):
                    target[field] = value
            target['supplier_status'] = 'ready'
            source = supplier.get('source') or 'lcsc'
            target.setdefault('supplier_sources', [source])
            if source not in target['supplier_sources']:
                target['supplier_sources'].append(source)
            continue
        merged.append(dict(supplier))
        if code:
            index[code] = len(merged) - 1
    return merged