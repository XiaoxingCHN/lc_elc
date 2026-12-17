# -*- coding: utf-8 -*-
"""只读 CSV 导出控制器（/lab/api/export/*.csv）。

安全不变量：
  * 全部 route 使用 type='http', auth='user', methods=['GET', 'HEAD']；
  * 导出前校验登录态与现有 lab/catalog 角色权限；
  * 只读查询权威 stock.quant / stock.move / lab.project.shortage，绝不写库存；
  * 输出经过 tools/csv_export.py（UTF-8 BOM、RFC4180、防公式注入、10,000 行上限）；
  * 响应头强制 Content-Disposition: attachment、Cache-Control: no-store、
    X-Content-Type-Options: nosniff。
"""

import logging

from odoo import http
from odoo.exceptions import AccessError, UserError
from odoo.http import request

from ..tools import csv_export
from ..tools.paths import normalize_catalog_code, parse_flag
from .common import has_catalog_access, has_lab_access, is_anonymous

_logger = logging.getLogger(__name__)

_BUCKET_LABELS = {
    'stocked': '库存充足',
    'alternate_satisfied': '替代满足',
    'shortage': '缺料',
    'self_supplied': '需另购/自备',
}

_HISTORY_TYPE_LABELS = {
    'receipt': '入库',
    'issue': '领用',
    'return': '归还',
    'adopt': '历史适配',
}


def _csv_response(filename, headers, rows):
    payload = csv_export.export_csv(headers, rows, max_rows=csv_export.MAX_ROWS)
    safe_name = csv_export.safe_filename(filename)
    body = b'' if request.httprequest.method == 'HEAD' else payload['bytes']
    resp_headers = [
        ('Content-Type', 'text/csv; charset=utf-8'),
        ('Content-Disposition', 'attachment; filename="%s"' % safe_name),
        ('Cache-Control', 'no-store'),
        ('X-Content-Type-Options', 'nosniff'),
        ('X-Export-Rows', str(payload['row_count'])),
    ]
    if payload['truncated']:
        resp_headers.append(('X-Export-Truncated', '1'))
    return request.make_response(body, headers=resp_headers)


def _error_response(status, message):
    return request.make_response(
        message,
        status=status,
        headers=[
            ('Content-Type', 'text/plain; charset=utf-8'),
            ('Cache-Control', 'no-store'),
            ('X-Content-Type-Options', 'nosniff'),
        ],
    )


def _effective_threshold(item_thr, default_thr):
    if item_thr is not None and item_thr is not False and int(item_thr) >= 0:
        return int(item_thr)
    return max(0, int(default_thr or 0))


class LabExportApiController(http.Controller):

    @http.route('/lab/api/export/inventory.csv', type='http', auth='user',
                methods=['GET', 'HEAD'], csrf=False, website=False, sitemap=False)
    def export_inventory_csv(self, **kwargs):
        if is_anonymous():
            return _error_response(401, '请先登录后再导出。')
        can_catalog = has_catalog_access()
        can_lab = has_lab_access()
        if not can_catalog and not can_lab:
            return _error_response(403, '当前账号没有仓库或器件库读取权限。')

        query = (kwargs.get('q') or kwargs.get('query') or '').strip()
        stock_only = parse_flag(kwargs.get('stock_only'))
        category_id = None
        raw_cat = kwargs.get('category_id')
        if raw_cat not in (None, '', False):
            try:
                category_id = int(raw_cat)
            except (TypeError, ValueError):
                return _error_response(400, 'category_id 非法。')

        raw_pkg = (kwargs.get('package') or kwargs.get('packages') or '').strip()
        packages = [raw_pkg] if raw_pkg else []

        CatalogItem = request.env['lab.catalog.item']
        collected = []
        cursor = None
        try:
            while len(collected) < csv_export.MAX_ROWS:
                batch_limit = min(200, csv_export.MAX_ROWS - len(collected))
                items, next_cursor, _total = CatalogItem.search_unified(
                    query=query,
                    category_id=category_id,
                    packages=packages,
                    stock_only=stock_only,
                    cursor=cursor,
                    limit=batch_limit,
                )
                collected.extend(items or [])
                if not next_cursor or not items:
                    break
                cursor = next_cursor
        except (AccessError, UserError) as exc:
            return _error_response(403, str(exc))
        except Exception:
            _logger.exception('lab_team_web: 导出库存 CSV 失败')
            return _error_response(500, '导出库存失败，请稍后重试。')

        all_tids = sorted({
            tid
            for item in collected
            for tid in (item.get('lab_template_ids') or [])
            if tid
        })

        default_thr = 0
        try:
            default_thr = request.env['lab.workflow.common'].lab_default_low_stock_threshold()
        except Exception:
            default_thr = 0

        thr_by_tid = {}
        pid2tid = {}
        if all_tids:
            try:
                for tmpl in request.env['product.template'].browse(all_tids).read(
                    ['id', 'lab_low_stock_threshold', 'product_variant_id']
                ):
                    tid = tmpl['id']
                    thr_by_tid[tid] = tmpl.get('lab_low_stock_threshold')
                    variant = tmpl.get('product_variant_id')
                    if variant:
                        pid2tid[variant[0]] = tid
            except Exception:
                pass

        primary_loc_by_tid = {}
        bag_count_by_tid = {}
        if pid2tid:
            try:
                quants = request.env['stock.quant'].search_read(
                    [
                        ('product_id', 'in', list(pid2tid)),
                        ('location_id.usage', '=', 'internal'),
                        ('location_id.active', '=', True),
                    ],
                    ['product_id', 'location_id', 'quantity', 'reserved_quantity'],
                )
                scores_by_tid = {}
                for q in quants:
                    prod = q.get('product_id')
                    loc = q.get('location_id')
                    if not prod or not loc:
                        continue
                    tid = pid2tid.get(prod[0])
                    if not tid:
                        continue
                    qty = float(q.get('quantity') or 0.0)
                    avail = qty - float(q.get('reserved_quantity') or 0.0)
                    score = avail if avail > 0 else qty
                    if score <= 0:
                        continue
                    loc_map = scores_by_tid.setdefault(tid, {})
                    loc_map[loc[0]] = loc_map.get(loc[0], 0.0) + score
                best_loc_ids = set()
                best_loc_for_tid = {}
                for tid, loc_map in scores_by_tid.items():
                    if loc_map:
                        best_id = max(loc_map.items(), key=lambda p: (p[1], -p[0]))[0]
                        best_loc_for_tid[tid] = best_id
                        best_loc_ids.add(best_id)
                if best_loc_ids:
                    loc_labels = {}
                    for loc in request.env['stock.location'].browse(sorted(best_loc_ids)).read(
                        ['id', 'lab_code', 'name', 'complete_name']
                    ):
                        loc_labels[loc['id']] = (
                            loc.get('lab_code') or loc.get('name')
                            or loc.get('complete_name') or ''
                        )
                    for tid, loc_id in best_loc_for_tid.items():
                        primary_loc_by_tid[tid] = loc_labels.get(loc_id, '')
            except Exception:
                pass

        if all_tids and can_lab:
            try:
                bags = request.env['lab.bag'].search_read(
                    [('product_tmpl_id', 'in', all_tids), ('quantity', '>', 0)],
                    ['product_tmpl_id'],
                )
                for bag in bags:
                    tmpl = bag.get('product_tmpl_id')
                    if tmpl:
                        tid = tmpl[0]
                        bag_count_by_tid[tid] = bag_count_by_tid.get(tid, 0) + 1
            except Exception:
                pass

        headers = [
            '立创编号', '名称', '制造商型号(MPN)', '封装',
            '实验室可用数量', '主库位码', '实物袋数', '低库存阈值',
            '参考单价', '币种',
        ]
        rows = []
        for item in collected:
            tids = item.get('lab_template_ids') or []
            primary_loc = ''
            for tid in tids:
                if primary_loc_by_tid.get(tid):
                    primary_loc = primary_loc_by_tid[tid]
                    break
            bag_count = sum(bag_count_by_tid.get(tid, 0) for tid in tids)
            eff_thresholds = [
                _effective_threshold(thr_by_tid.get(tid), default_thr)
                for tid in tids
            ] if tids else [max(0, int(default_thr or 0))]
            eff_thr = max(eff_thresholds) if eff_thresholds else 0
            rows.append([
                item.get('catalog_code') or item.get('item_key') or '',
                item.get('name') or '',
                item.get('mpn') or '',
                item.get('package') or '',
                item.get('lab_available_quantity')
                if item.get('lab_available_quantity') is not None else 0,
                primary_loc,
                bag_count,
                eff_thr,
                item.get('price') if item.get('price') is not None else '',
                item.get('currency') or '',
            ])

        return _csv_response('lab-inventory.csv', headers, rows)

    @http.route('/lab/api/export/project_shortage.csv', type='http', auth='user',
                methods=['GET', 'HEAD'], csrf=False, website=False, sitemap=False)
    def export_project_shortage_csv(self, **kwargs):
        if is_anonymous():
            return _error_response(401, '请先登录后再导出。')
        if not has_lab_access():
            return _error_response(403, '当前账号没有实验室库存权限。')

        raw_pid = kwargs.get('project_id')
        try:
            project_id = int(raw_pid)
            if project_id <= 0:
                raise ValueError
        except (TypeError, ValueError):
            return _error_response(400, '缺少或无效的 project_id。')

        try:
            data = request.env['lab.workflow.common'].lab_project_shortage(project_id)
        except Exception as exc:
            code = getattr(exc, 'code', '')
            if code == 'FORBIDDEN' or isinstance(exc, AccessError):
                return _error_response(403, getattr(exc, 'message', '') or '无权访问该项目。')
            if code == 'NOT_FOUND':
                return _error_response(404, getattr(exc, 'message', '') or '项目不存在。')
            if code == 'VALIDATION_ERROR' or isinstance(exc, UserError):
                return _error_response(400, getattr(exc, 'message', '') or str(exc))
            _logger.exception('lab_team_web: 导出项目缺料 CSV 失败')
            return _error_response(500, '导出项目缺料失败，请稍后重试。')

        items = (data or {}).get('items') or []
        all_line_ids = sorted({
            lid
            for item in items
            for lid in (item.get('bom_line_ids') or ([item.get('bom_line_id')] if item.get('bom_line_id') else []))
            if lid
        })
        line_meta = {}
        if all_line_ids:
            try:
                lines = request.env['lab.project.bom.line'].sudo().browse(all_line_ids)
                for line in lines:
                    board_name = line.bom_id.board_id.name if line.bom_id and line.bom_id.board_id else ''
                    line_meta[line.id] = {
                        'board': board_name or '',
                        'designators': line.designators or '',
                        'mpn': line.mpn or '',
                        'package': line.package or '',
                    }
            except Exception:
                pass

        codes = sorted({
            norm for norm in (
                normalize_catalog_code(item.get('catalog_code'))
                for item in items
            ) if norm
        })
        catalog_meta = {}
        if codes:
            try:
                for rec in request.env['lab.catalog.item'].search_read(
                    [('catalog_code', 'in', codes), ('market', '=', 'cn')],
                    ['catalog_code', 'price', 'currency', 'mpn', 'package'],
                ):
                    catalog_meta[rec['catalog_code']] = rec
            except Exception:
                pass

        headers = [
            '板卡', '位号', '立创编号', '名称/型号', '封装',
            '需求数量', '已占用数量', '实验室可用', '净缺料数量',
            '分桶', '立创参考单价', '缺料参考小计', '币种',
        ]
        rows = []
        for item in items:
            line_ids = item.get('bom_line_ids') or (
                [item.get('bom_line_id')] if item.get('bom_line_id') else []
            )
            boards = []
            designators = []
            mpn = ''
            pkg = ''
            for lid in line_ids:
                meta = line_meta.get(lid) or {}
                if meta.get('board') and meta['board'] not in boards:
                    boards.append(meta['board'])
                if meta.get('designators') and meta['designators'] not in designators:
                    designators.append(meta['designators'])
                if not mpn and meta.get('mpn'):
                    mpn = meta['mpn']
                if not pkg and meta.get('package'):
                    pkg = meta['package']

            code = normalize_catalog_code(item.get('catalog_code')) or ''
            cat = catalog_meta.get(code) or {}
            if not mpn:
                mpn = cat.get('mpn') or ''
            if not pkg:
                pkg = cat.get('package') or ''

            name_parts = [p for p in (item.get('name'), mpn) if p]
            name_label = ' / '.join(dict.fromkeys(name_parts))

            net_shortage = float(item.get('warehouse_shortage_quantity') or 0.0)
            unit_price = cat.get('price')
            subtotal = ''
            if unit_price is not None and unit_price != '':
                try:
                    price_val = float(unit_price)
                    subtotal = round(net_shortage * price_val, 4) if net_shortage > 0 else 0.0
                except (TypeError, ValueError):
                    unit_price = ''
                    subtotal = ''

            bucket = item.get('bucket') or 'shortage'
            rows.append([
                '、'.join(boards),
                ', '.join(designators),
                code or item.get('item_key') or '',
                name_label,
                pkg,
                item.get('required_quantity') or 0,
                item.get('issued_quantity') or 0,
                item.get('available_quantity') or 0,
                net_shortage,
                _BUCKET_LABELS.get(bucket, bucket),
                unit_price if unit_price is not None else '',
                subtotal,
                cat.get('currency') or '',
            ])

        filename = 'project-%d-shortage.csv' % project_id
        return _csv_response(filename, headers, rows)

    @http.route('/lab/api/export/history.csv', type='http', auth='user',
                methods=['GET', 'HEAD'], csrf=False, website=False, sitemap=False)
    def export_history_csv(self, **kwargs):
        if is_anonymous():
            return _error_response(401, '请先登录后再导出。')
        if not has_lab_access():
            return _error_response(403, '当前账号没有实验室库存权限。')

        common = request.env['lab.workflow.common']
        operation_type = (kwargs.get('operation_type') or '').strip() or None
        date_from = (kwargs.get('date_from') or '').strip() or None
        date_to = (kwargs.get('date_to') or '').strip() or None
        actor_id = (kwargs.get('actor_id') or '').strip() or None
        borrower_id = (kwargs.get('borrower_id') or '').strip() or None

        item_key = (kwargs.get('item_key') or '').strip() or None
        if item_key:
            norm_code = normalize_catalog_code(item_key)
            if norm_code:
                item_key = 'lcsc:' + norm_code
            elif item_key.isdigit():
                item_key = 'lab:' + item_key
            elif not item_key.startswith(('lcsc:', 'lab:')):
                try:
                    resolved = common.lab_resolve_code(item_key)
                    item_key = (resolved or {}).get('item_key') or item_key
                except Exception:
                    pass

        bag_id = (kwargs.get('bag_id') or '').strip() or None
        bag_code = (kwargs.get('bag_code') or '').strip() or None
        if not bag_id and bag_code:
            if bag_code.isdigit():
                bag_id = int(bag_code)
            else:
                try:
                    resolved = common.lab_resolve_code(bag_code)
                    bag = (resolved or {}).get('bag') or {}
                    if bag.get('id'):
                        bag_id = bag['id']
                    else:
                        return _error_response(404, '未找到对应袋码：%s' % bag_code)
                except Exception as exc:
                    return _error_response(400, getattr(exc, 'message', '') or '袋码无效。')

        collected = []
        cursor = None
        try:
            while len(collected) < csv_export.MAX_ROWS:
                batch_limit = min(200, csv_export.MAX_ROWS - len(collected))
                res = common.lab_history(
                    item_key=item_key,
                    bag_id=bag_id,
                    cursor=cursor,
                    limit=batch_limit,
                    operation_type=operation_type,
                    date_from=date_from,
                    date_to=date_to,
                    actor_id=actor_id,
                    borrower_id=borrower_id,
                )
                ops = (res or {}).get('operations') or []
                collected.extend(ops)
                next_cursor = (res or {}).get('next_cursor')
                if not next_cursor or not ops:
                    break
                cursor = next_cursor
        except Exception as exc:
            code = getattr(exc, 'code', '')
            if code == 'FORBIDDEN' or isinstance(exc, AccessError):
                return _error_response(403, getattr(exc, 'message', '') or '无权查看流水。')
            if code in ('VALIDATION_ERROR', 'NOT_FOUND') or isinstance(exc, UserError):
                return _error_response(400, getattr(exc, 'message', '') or str(exc))
            _logger.exception('lab_team_web: 导出作业流水 CSV 失败')
            return _error_response(500, '导出作业流水失败，请稍后重试。')

        headers = [
            '时间', '作业类型', '单号', '袋码', '器件', '批次',
            '数量', '来源库位', '目标库位', '操作人', '领用人', '项目',
        ]
        rows = []
        for op in collected:
            op_type = op.get('operation_type') or ''
            rows.append([
                op.get('date') or '',
                _HISTORY_TYPE_LABELS.get(op_type, op_type),
                op.get('operation_name') or '',
                op.get('trace_code') or '',
                op.get('item_key') or '',
                op.get('lot_name') or '',
                op.get('quantity') if op.get('quantity') is not None else '',
                op.get('src_location') or '',
                op.get('dest_location') or '',
                op.get('actor_name') or '',
                op.get('borrower_name') or '',
                op.get('project') or '',
            ])

        return _csv_response('lab-history.csv', headers, rows)
