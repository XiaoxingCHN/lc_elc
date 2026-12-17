# -*- coding: utf-8 -*-
"""Pure-Python stock health, low-stock threshold, and project readiness logic.

Must remain importable without the Odoo runtime (stdlib only) so unit tests
can verify threshold inheritance, health classification, and project readiness
sorting directly in plain Python.
"""

PARAM_DEFAULT_THRESHOLD = 'lab_inventory.default_low_stock_threshold'
DEFAULT_LOW_STOCK_THRESHOLD = 0

HEALTH_OK = 'ok'
HEALTH_LOW = 'low'
HEALTH_EMPTY = 'empty'
VALID_HEALTH_STATES = (HEALTH_OK, HEALTH_LOW, HEALTH_EMPTY)


def _is_unset(value):
    if value is None or isinstance(value, bool):
        return True
    if isinstance(value, str) and not value.strip():
        return True
    return False


def _to_int(value):
    if isinstance(value, bool):
        raise ValueError('threshold cannot be boolean')
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        if not value.is_integer():
            raise ValueError('threshold must be an integer')
        return int(value)
    if isinstance(value, str):
        text = value.strip()
        if not text:
            raise ValueError('threshold is empty')
        return int(text)
    raise ValueError('threshold must be an integer')


def parse_threshold_value(value, min_value=-1, field_name='threshold'):
    """Strictly parse a threshold integer from API input.

    Raises ValueError with a descriptive Chinese message when invalid.
    """
    if value is None or isinstance(value, bool):
        raise ValueError('%s 必须是整数（收到 %r）' % (field_name, value))
    try:
        parsed = _to_int(value)
    except (ValueError, TypeError):
        raise ValueError('%s 必须是整数（收到 %r）' % (field_name, value))
    if parsed < min_value:
        if min_value == 0:
            raise ValueError('%s 不能小于 0（全局默认阈值必须 >= 0）' % field_name)
        raise ValueError(
            '%s 不能小于 %d（-1 表示继承全局默认，0 表示关闭预警）'
            % (field_name, min_value)
        )
    return parsed


def coerce_global_default(global_default=DEFAULT_LOW_STOCK_THRESHOLD):
    """Parse global default threshold; invalid/unset values fall back to 0."""
    if _is_unset(global_default):
        return DEFAULT_LOW_STOCK_THRESHOLD
    try:
        return max(0, _to_int(global_default))
    except (ValueError, TypeError):
        return DEFAULT_LOW_STOCK_THRESHOLD


def effective_threshold(item_threshold, global_default=DEFAULT_LOW_STOCK_THRESHOLD):
    """Resolve effective low-stock threshold for one material.

    Rules (confirmed 2026-12-17):
    - ``item_threshold`` is None / unset / < 0 (inherit): use ``max(0, int(global_default))``
    - ``item_threshold == 0``: explicitly disabled -> ``0``
    - ``item_threshold > 0``: per-item override -> ``int(item_threshold)``
    """
    default_val = coerce_global_default(global_default)
    if _is_unset(item_threshold):
        return default_val
    try:
        item_val = _to_int(item_threshold)
    except (ValueError, TypeError):
        return default_val
    if item_val < 0:
        return default_val
    if item_val == 0:
        return 0
    return item_val


def classify_stock_health(available_qty, threshold):
    """Classify lab stock health strictly from lab available quantity.

    - ``available_qty <= 0`` -> ``'empty'``
    - ``threshold > 0 and available_qty <= threshold`` -> ``'low'``
    - else -> ``'ok'``
    """
    if available_qty is None or isinstance(available_qty, bool):
        qty = 0.0
    else:
        qty = float(available_qty)
    if qty <= 0.0:
        return HEALTH_EMPTY

    thr = 0 if _is_unset(threshold) else max(0, _to_int(threshold))
    if thr > 0 and qty <= thr:
        return HEALTH_LOW
    return HEALTH_OK


def sort_projects_by_readiness(projects):
    """Sort active projects by closest-to-complete first.

    Ordering:
    1. Active projects needing parts (``total_lines > 0`` and ``readiness_ratio < 1.0``
       and ``shortage_lines > 0``):
       highest ``readiness_ratio`` first, then fewest ``shortage_lines``, then ``name``.
    2. Complete projects (``total_lines > 0`` and ready): ordered by ``name``.
    3. Projects with ``total_lines == 0``: ``readiness_ratio=None``, ``readiness_display='—'``,
       ordered by ``name``.
    """
    normalized = []
    for raw in (projects or []):
        entry = dict(raw)
        total_lines = max(0, int(entry.get('total_lines') or 0))
        name = str(entry.get('name') or '')
        project_id = int(entry.get('project_id') or entry.get('id') or 0)

        if total_lines == 0:
            entry['total_lines'] = 0
            entry['ready_lines'] = 0
            entry['shortage_lines'] = 0
            entry['readiness_ratio'] = None
            entry['readiness_display'] = '—'
            bucket = 2
            ratio_key = 0.0
            shortage_key = 0
        else:
            raw_ready = entry.get('ready_lines')
            raw_shortage = entry.get('shortage_lines')
            if raw_ready is not None:
                ready_lines = max(0, min(total_lines, int(raw_ready)))
                shortage_lines = (
                    max(0, int(raw_shortage))
                    if raw_shortage is not None
                    else max(0, total_lines - ready_lines)
                )
            elif raw_shortage is not None:
                shortage_lines = max(0, int(raw_shortage))
                ready_lines = max(0, total_lines - min(total_lines, shortage_lines))
            else:
                ready_lines = 0
                shortage_lines = total_lines

            raw_ratio = entry.get('readiness_ratio')
            if raw_ratio is not None:
                ratio = max(0.0, min(1.0, float(raw_ratio)))
            else:
                ratio = round(ready_lines / total_lines, 4)

            entry['total_lines'] = total_lines
            entry['ready_lines'] = ready_lines
            entry['shortage_lines'] = shortage_lines
            entry['readiness_ratio'] = ratio
            if not entry.get('readiness_display'):
                entry['readiness_display'] = '%d%%' % round(ratio * 100)

            if ratio < 1.0 and shortage_lines > 0:
                bucket = 0
                ratio_key = -ratio
                shortage_key = shortage_lines
            else:
                bucket = 1
                ratio_key = 0.0
                shortage_key = 0

        sort_key = (bucket, ratio_key, shortage_key, name.lower(), name, project_id)
        normalized.append((sort_key, entry))

    normalized.sort(key=lambda pair: pair[0])
    return [pair[1] for pair in normalized]
