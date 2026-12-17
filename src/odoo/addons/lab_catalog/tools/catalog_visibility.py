# -*- coding: utf-8 -*-
"""Pure category-navigation policy shared by the Web and JSON search clients.

The crawler's allow-list contains LCSC catalog ids (the supplier id space).
Only those roots and their descendants may be browsing categories; repository
category records and historical deep links keep their Odoo ids and filtering.
"""
import importlib.util
import os


def visible_catalog_ids(rows, allowed_roots):
    """Return supplier ids under allowed roots, preserving the input order."""
    allowed = {int(value) for value in (allowed_roots or ())}
    if not allowed:
        return []
    by_id, parent = {}, {}
    for row in rows or ():
        try:
            catalog_id = int(row.get('catalog_id'))
            parent_id = int(row.get('parent_id')) if row.get('parent_id') else None
        except (TypeError, ValueError):
            continue
        by_id[catalog_id] = row
        parent[catalog_id] = parent_id
    out = []
    for catalog_id in by_id:
        node, seen = catalog_id, set()
        while node is not None and node not in seen:
            seen.add(node)
            if node in allowed:
                out.append(catalog_id)
                break
            node = parent.get(node)
    order = {id(row): index for index, row in enumerate(rows or ())}
    return sorted(out, key=lambda item: order[id(by_id[item])])