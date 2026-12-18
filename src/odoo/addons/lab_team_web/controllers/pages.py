# -*- coding: utf-8 -*-
"""页面路由：欢迎 / 登录 / 仓库列表 / 器件详情。

设计要点
--------
* 页面地址与接口地址分离：页面由本模块渲染，数据仍然通过既有模型的同一份实现
  取得（搜索就是 lab.catalog.item.search_unified，前端后续翻页再走 /lab/api/catalog/search）。
* 不用 auth='user'，而是 auth='public' + 显式判定，这样匿名访问会被导到**本站自己的**
  /team/login?next=...，而不是 Odoo 原生 /web/login，地址栏不会跳进 /odoo。
* 未登录、无权限、找不到、参数非法都有独立页面状态，不用 303 回后台冒充完成。
"""
import json
import logging
import math

from odoo.exceptions import AccessError, MissingError, UserError
from odoo.http import request
from werkzeug.utils import redirect

from odoo import http

from ..tools.paths import (clamp_limit, error_message, format_price,
                           format_quantity, format_width_style, image_sources,
                           is_valid_item_key, item_url, lab_url,
                           normalize_next, parse_flag, resolve_base,
                           safe_doc_url)
from .common import (config_enabled, current_base, has_catalog_access,
                     has_lab_access, is_anonymous, is_lab_manager,
                     redirect_to_login, render, render_denied,
                     root_alias_denied, shell_context, PARAM_ROOT_ALIASES)

_logger = logging.getLogger(__name__)

CATEGORY_LIMIT = 4000


def in_savepoint(func):
    """在 SAVEPOINT 内执行一次读操作，异常在 savepoint 之外重新抛出。

    与 lab_catalog.controllers.envelope.api_route 的做法一致：数据库一旦抛错，
    当前事务已中止，若不在同层回滚到 savepoint，后续 QWeb 渲染/runtime 再访问
    数据库就会继续报 InFailedSqlTransaction，表现为整页白屏。这里先回滚再上抛，
    由调用方渲染错误页，页面其余部分仍然可渲染。
    """
    cr = request.env.cr
    cr.execute('SAVEPOINT lab_team_web')
    try:
        result = func()
    except Exception:
        try:
            cr.execute('ROLLBACK TO SAVEPOINT lab_team_web')
        finally:
            try:
                cr.execute('RELEASE SAVEPOINT lab_team_web')
            except Exception:
                pass
        raise
    cr.execute('RELEASE SAVEPOINT lab_team_web')
    return result


def _guard_catalog():
    """返回 None 表示放行；否则返回该直接返回的响应。"""
    if is_anonymous():
        return redirect_to_login()
    if not has_catalog_access():
        return render_denied(403, 'no_catalog_role')
    return None


def _decorate_items(items, base):
    """给检索结果补页面需要的派生字段（链接/图片/展示数量），不改原字段。"""
    out = []
    for item in (items or []):
        row = dict(item)
        row['href'] = item_url(base, row.get('item_key') or '')
        row['image_src'], row['image_proxy_src'] = image_sources(
            row.get('image_url'))
        row['lab_quantity_display'] = format_quantity(row.get('lab_quantity'))
        row['price_display'] = format_price(row.get('price'), row.get('currency'))
        out.append(row)
    return out


def _decorate_files(files):
    """资料链接先过白名单再交给模板；不合格的只显示名称，不产生 href。"""
    out = []
    for doc in (files or []):
        if not isinstance(doc, dict):
            continue
        row = dict(doc)
        row['href'] = safe_doc_url(row.get('url'))
        out.append(row)
    return out


def _overview_location_label(row):
    code = str(row.get('code') or '').strip()
    name = str(row.get('name') or '').strip()
    path = str(row.get('path') or '').strip()
    if code and name:
        return code + ' · ' + name
    return name or path or code or '—'


def _decorate_overview_locations(rows, base):
    out = []
    href = base + '/lab/locations'
    for row in (rows or []):
        quantity = row.get('quantity')
        try:
            quantity_value = float(quantity or 0)
        except (TypeError, ValueError):
            quantity_value = 0.0
        try:
            bag_count = int(row.get('bag_count') or 0)
        except (TypeError, ValueError):
            bag_count = 0
        out.append({
            'id': row.get('id'),
            'code': row.get('code') or '',
            'label': _overview_location_label(row),
            'bag_count': bag_count,
            'quantity': quantity_value,
            'quantity_display': format_quantity(quantity_value),
            'href': href,
        })
    out.sort(key=lambda row: (
        0 if (row['bag_count'] or row['quantity']) else 1,
        -row['quantity'],
        -row['bag_count'],
        row['label'],
    ))
    return out


def _decorate_low_stock_items(rows, base):
    out = []
    for row in (rows or []):
        key = row.get('item_key') or ''
        avail = row.get('available_qty')
        eff = row.get('effective_threshold')
        out.append({
            'item_key': key,
            'href': item_url(base, key) if key else '#',
            'catalog_code': row.get('catalog_code') or '',
            'sn': row.get('sn') or '',
            'name': row.get('name') or '—',
            'mpn': row.get('mpn') or '',
            'package': row.get('package') or '',
            'available_qty': avail,
            'available_display': format_quantity(avail),
            'effective_threshold': eff if eff is not None else 0,
            'primary_location_code': row.get('primary_location_code') or '',
            'primary_location_name': row.get('primary_location_name') or '',
        })
    return out


def _decorate_project_readiness(rows, base):
    out = []
    for row in (rows or []):
        pid = row.get('project_id')
        sets = int(row.get('planned_sets') or 0)
        total_lines = int(row.get('total_lines') or 0)
        ready_lines = int(row.get('ready_lines') or 0)
        shortage_lines = int(row.get('shortage_lines') or 0)
        total_shortage = row.get('total_shortage')
        pct = round((ready_lines / total_lines) * 100.0, 1) if total_lines > 0 else None
        out.append({
            'project_id': pid,
            'name': row.get('name') or '—',
            'href': (base + '/lab/projects?project_id=' + str(pid)) if pid else (base + '/lab/projects'),
            'planned_sets': sets,
            'planned_sets_display': str(sets) if sets > 0 else '—',
            'total_lines': total_lines,
            'ready_lines': ready_lines,
            'shortage_lines': shortage_lines,
            'progress_display': ('%d / %d' % (ready_lines, total_lines)) if total_lines > 0 else '—',
            'progress_pct': pct,
            'progress_style': format_width_style(pct, 1) if pct is not None else '',
            'progress_pct_display': ('%d%%' % round(pct)) if pct is not None else '—',
            'shortage_lines_display': str(shortage_lines) if total_lines > 0 else '—',
            'shortage_qty_display': format_quantity(total_shortage) if total_lines > 0 else '—',
            'is_ready': total_lines > 0 and shortage_lines == 0,
        })
    return out


def _categories(base, query='', stock_only=False, package=''):
    """分类树（字段与 /lab/api/catalog/categories 对齐，id 一律 PG id）。"""
    try:
        cats = in_savepoint(lambda: request.env[
            'lab.catalog.category'].visible_categories()[:CATEGORY_LIMIT])
    except Exception:                       # 分类表不可用不应让整页崩
        _logger.warning('lab_team_web: 读取分类失败', exc_info=True)
        return []
    out = []
    for c in cats:
        out.append({
            'id': c.id,
            'name': c.name,
            'level': c.level or 0,
            'parent_id': c.parent_id.id or None,
            'product_count': c.product_count or 0,
            'has_children': bool(c.has_children),
            'href': lab_url(base, query=query, category_id=c.id,
                            stock_only=stock_only, package=package),
        })
    return out


class LabTeamPages(http.Controller):

    # ------------------------------------------------------------------ 欢迎页
    @http.route(['/team', '/team/'], type='http', auth='public',
                website=False, sitemap=False)
    def welcome(self, **kwargs):
        ctx = shell_context('欢迎')
        return render('lab_team_web.page_welcome', ctx)

    # ------------------------------------------------------------------ 登录
    @http.route(['/team/login', '/login'], type='http', auth='public',
                website=False, sitemap=False, methods=['GET', 'POST'])
    def login(self, next=None, **kwargs):
        if root_alias_denied():
            return request.not_found()
        base = current_base()
        target = normalize_next(next, base + '/lab' if base else '/lab')
        if not is_anonymous():
            return redirect(target, code=303)
        # 无 JS 时表单以 POST 提交回本页：不读取、不回显任何账号密码字段，
        # 只重新渲染登录页，避免密码进入 URL 或访问日志。
        ctx = shell_context('登录', {
            'lc_next': target,
            'lc_db': getattr(request.session, 'db', None) or getattr(request, 'db', None) or '',
            'lc_error': '',
            # 表单 action 必须是站内相对路径且尊重当前基址（/team/login 或 /login），
            # 不能是绝对 URL：绝对 URL 由代理层推导 origin 时会丢非标准端口。
            'lc_login_action': (base + '/login') if base else '/login',
            'lc_auth_endpoint': '/web/session/authenticate',
        })
        return render('lab_team_web.page_login', ctx)

    # ------------------------------------------------------------------ 退出
    @http.route(['/team/logout', '/logout'], type='http', auth='public',
                website=False, methods=['POST'], csrf=True)
    def logout(self, **kwargs):
        if root_alias_denied():
            return request.not_found()
        try:
            request.session.logout(keep_db=True)
        except TypeError:                    # 兼容不同小版本的签名
            request.session.logout()
        # 相对跳转 + 尊重当前基址：/team/** 回 /team/login，管理 Host 根级回 /login。
        # 只用站内相对路径（不含 scheme/host）：一旦写成绝对 URL，origin 由代理层推导，
        # 非标准端口（如 9500）会被丢掉，303 落到另一个 origin，浏览器按
        # CSP form-action 'self' 拒绝，表现为"退出后页面不动/被拦"。
        base = current_base()
        return redirect((base + '/login') if base else '/login', code=303)

    # ------------------------------------------------------------------ 仓库首页
    @http.route(['/team/lab', '/lab'], type='http', auth='public',
                website=False, sitemap=False)
    def lab(self, q=None, category_id=None, cursor=None, stock_only=None, **kwargs):
        if root_alias_denied():
            return request.not_found()
        blocked = _guard_catalog()
        if blocked is not None:
            return blocked

        base = current_base()
        query = (q or '').strip()
        package = (kwargs.get('package') or '').strip()
        limit = clamp_limit(kwargs.get('limit'))
        category = None
        if category_id:
            try:
                category = int(category_id)
            except (TypeError, ValueError):
                category = None
        only_stock = parse_flag(stock_only)

        items, next_cursor, total = [], None, 0
        stock_total = 0
        has_unstocked = False
        stage = 'stock-only' if only_stock else 'stock'
        error = None
        packages_list = [package] if package else []
        package_facets = []
        try:
            items, next_cursor, stock_total = in_savepoint(
                lambda: request.env['lab.catalog.item'].search_unified(
                    query=query, category_id=category, packages=packages_list,
                    stock_only=True, cursor=cursor or None, limit=limit))
            if only_stock:
                total = stock_total
            else:
                _rows, _all_cursor, total = in_savepoint(
                    lambda: request.env['lab.catalog.item'].search_unified(
                        query=query, category_id=category, packages=packages_list,
                        stock_only=False, cursor=None, limit=1))
                has_unstocked = total > stock_total
            try:
                facets = in_savepoint(
                    lambda: request.env['lab.catalog.item'].facets(
                        query=query, category_id=category))
                if isinstance(facets, dict):
                    package_facets = facets.get('packages') or []
            except Exception:
                package_facets = []
        except (AccessError, UserError) as exc:
            _logger.info('lab_team_web: 检索被拒绝/失败: %s', exc)
            error = error_message('FORBIDDEN')
        except Exception:
            _logger.exception('lab_team_web: 检索异常')
            error = error_message('INTERNAL_ERROR')

        items = _decorate_items(items, base)
        categories = _categories(base, query, only_stock, package=package)
        next_url = None
        if next_cursor:
            next_url = lab_url(base, query=query, category_id=category,
                               cursor=next_cursor, stock_only=True, package=package)
        all_url = lab_url(base, query=query, stock_only=only_stock, package=package)
        has_more = bool(next_cursor) or (not only_stock and has_unstocked)
        if only_stock:
            more_label = '加载更多'
        elif next_cursor:
            more_label = '加载更多有库存'
        else:
            more_label = '加载更多无库存'

        ctx = shell_context('仓库', {
            'lc_items': items,
            'lc_total': total,
            'lc_stock_total': stock_total,
            'lc_next_url': next_url,
            'lc_next_cursor': next_cursor or '',
            'lc_has_more': has_more,
            'lc_has_unstocked': has_unstocked,
            'lc_stage': stage,
            'lc_more_label': more_label,
            'lc_shown_count': len(items),
            'lc_query': query,
            'lc_package': package,
            'lc_packages': package_facets,
            'lc_packages_json': json.dumps(
                package_facets, ensure_ascii=True, separators=(',', ':')),
            'lc_stock_only': only_stock,
            'lc_category_id': category,
            'lc_categories': categories,
            'lc_all_url': all_url,
            'lc_error': error or '',
            'lc_limit': limit,
            'lc_is_empty': (not items) and not has_more and not error,
        })
        return render('lab_team_web.page_lab', ctx)

    # ------------------------------------------------------------------ 库存概览
    @http.route(['/team/lab/overview', '/lab/overview'], type='http',
                auth='public', website=False, sitemap=False)
    def overview(self, **kwargs):
        if root_alias_denied():
            return request.not_found()
        if is_anonymous():
            return redirect_to_login()

        can_catalog = has_catalog_access()
        can_lab = has_lab_access()
        if not can_catalog and not can_lab:
            return render_denied(403, 'no_warehouse_role')

        base = current_base()
        item_count = None
        in_stock_count = None
        top_items = []
        location_count = None
        bag_count = None
        total_quantity = None
        top_locations = []
        catalog_error = ''
        inventory_error = ''
        health_error = ''
        health_default_threshold = 0
        health_counts = {'ok': 0, 'low': 0, 'empty': 0, 'total': 0}
        health_pct = {'ok': 0.0, 'low': 0.0, 'empty': 0.0}
        health_styles = {}
        low_stock_items = []
        project_readiness = []
        has_health_summary = False

        if can_catalog:
            try:
                _rows, _cursor, item_count = in_savepoint(
                    lambda: request.env['lab.catalog.item'].search_unified(
                        stock_only=False, limit=1))
                stock_items, _stock_cursor, in_stock_count = in_savepoint(
                    lambda: request.env['lab.catalog.item'].search_unified(
                        stock_only=True, limit=10))
                top_items = _decorate_items(stock_items, base)
            except (AccessError, UserError) as exc:
                _logger.info('lab_team_web: 概览器件统计被拒绝/失败: %s', exc)
                catalog_error = '器件汇总暂时不可用，请稍后刷新页面。'
            except Exception:
                _logger.exception('lab_team_web: 概览器件统计异常')
                catalog_error = '器件汇总暂时不可用，请稍后刷新页面。'

        if can_lab:
            try:
                payload = in_savepoint(
                    lambda: request.env['lab.workflow.common'].lab_locations(
                        with_stats=True))
                rows = payload.get('locations') if isinstance(payload, dict) else []
                location_rows = _decorate_overview_locations(rows, base)
                location_count = len(location_rows)
                bag_count = sum(row['bag_count'] for row in location_rows)
                total_quantity = math.fsum(row['quantity'] for row in location_rows)
                top_locations = location_rows[:5]
            except (AccessError, UserError) as exc:
                _logger.info('lab_team_web: 概览仓位统计被拒绝/失败: %s', exc)
                inventory_error = '仓位汇总暂时不可用，请稍后刷新页面。'
            except Exception:
                _logger.exception('lab_team_web: 概览仓位统计异常')
                inventory_error = '仓位汇总暂时不可用，请稍后刷新页面。'

            try:
                summary = in_savepoint(
                    lambda: request.env['lab.workflow.common'].lab_inventory_health_summary())
                if isinstance(summary, dict):
                    has_health_summary = True
                    health_default_threshold = int(summary.get('default_threshold') or 0)
                    raw_counts = summary.get('counts') or {}
                    ok_c = int(raw_counts.get('ok') or 0)
                    low_c = int(raw_counts.get('low') or 0)
                    empty_c = int(raw_counts.get('empty') or 0)
                    tot_c = int(raw_counts.get('total') or (ok_c + low_c + empty_c))
                    health_counts = {
                        'ok': ok_c,
                        'low': low_c,
                        'empty': empty_c,
                        'total': tot_c,
                    }
                    if tot_c > 0:
                        health_pct = {
                            'ok': round((ok_c / tot_c) * 100.0, 2),
                            'low': round((low_c / tot_c) * 100.0, 2),
                            'empty': round((empty_c / tot_c) * 100.0, 2),
                        }
                    health_styles = {
                        key: format_width_style(value, 2)
                        for key, value in health_pct.items()
                    }
                    low_stock_items = _decorate_low_stock_items(
                        summary.get('low_stock_items') or [], base)
                    project_readiness = _decorate_project_readiness(
                        summary.get('project_readiness') or [], base)
            except (AccessError, UserError) as exc:
                _logger.info('lab_team_web: 库存健康汇总被拒绝/失败: %s', exc)
                health_error = '库存健康汇总暂时不可用，请稍后刷新页面。'
            except Exception:
                _logger.exception('lab_team_web: 库存健康汇总异常')
                health_error = '库存健康汇总暂时不可用，请稍后刷新页面。'

        def count_display(value):
            return '—' if value is None else str(int(value))

        def quantity_display(value):
            return '—' if value is None else format_quantity(value)

        ctx = shell_context('库存概览', {
            'lc_can_catalog': can_catalog,
            'lc_can_lab': can_lab,
            'lc_is_manager': is_lab_manager(),
            'lc_item_count': item_count,
            'lc_item_count_display': count_display(item_count),
            'lc_has_in_stock_count': in_stock_count is not None,
            'lc_in_stock_count': in_stock_count,
            'lc_in_stock_count_display': count_display(in_stock_count),
            'lc_location_count': location_count,
            'lc_location_count_display': count_display(location_count),
            'lc_has_bag_count': bag_count is not None,
            'lc_bag_count': bag_count,
            'lc_bag_count_display': count_display(bag_count),
            'lc_has_total_quantity': total_quantity is not None,
            'lc_total_quantity': total_quantity,
            'lc_quantity_display': quantity_display(total_quantity),
            'lc_top_items': top_items,
            'lc_top_locations': top_locations,
            'lc_locations_more': (
                max(0, location_count - len(top_locations))
                if location_count is not None else 0
            ),
            'lc_has_health_summary': has_health_summary,
            'lc_health_default_threshold': health_default_threshold,
            'lc_health_counts': health_counts,
            'lc_health_pct': health_pct,
            'lc_health_styles': health_styles,
            'lc_low_stock_items': low_stock_items,
            'lc_project_readiness': project_readiness,
            'lc_health_error': health_error,
            'lc_catalog_error': catalog_error,
            'lc_inventory_error': inventory_error,
            'lc_library_url': base + '/lab',
            'lc_locations_url': base + '/lab/locations',
            'lc_projects_url': base + '/lab/projects',
            'lc_settings_url': base + '/lab/settings',
        }, base=base, active_page='overview')
        return render('lab_team_web.page_overview', ctx)

    # ------------------------------------------------------------------ 器件详情
    @http.route(['/team/lab/items/<string:item_key>', '/lab/items/<string:item_key>'],
                type='http', auth='public', website=False, sitemap=False)
    def item(self, item_key, **kwargs):
        if root_alias_denied():
            return request.not_found()
        blocked = _guard_catalog()
        if blocked is not None:
            return blocked

        if not is_valid_item_key(item_key):
            return render_denied(400, 'invalid_item_key')

        data = None
        error = None
        try:
            data = in_savepoint(
                lambda: request.env['lab.catalog.item'].detail(item_key))
        except (AccessError, UserError) as exc:
            _logger.info('lab_team_web: 详情被拒绝: %s', exc)
            error = error_message('FORBIDDEN')
        except Exception:
            _logger.exception('lab_team_web: 详情异常')
            error = error_message('INTERNAL_ERROR')

        if data is None and not error:
            return render_denied(404, 'item_not_found')
        if error:
            ctx = shell_context('器件详情', {
                'lc_error': error, 'lc_item_key': item_key,
            })
            return render('lab_team_web.page_detail_error', ctx, status=200)

        item = data.get('item') or {}
        lab_templates = data.get('lab_templates') or []
        primary_tmpl_id = lab_templates[0].get('id') if lab_templates else None
        default_threshold = 0
        item_threshold = -1
        if has_lab_access() or primary_tmpl_id:
            try:
                default_threshold = int(in_savepoint(
                    lambda: request.env['lab.workflow.common'].lab_default_low_stock_threshold()
                ) or 0)
            except Exception:
                default_threshold = 0
            if primary_tmpl_id:
                try:
                    rec = in_savepoint(
                        lambda: request.env['product.template'].browse(primary_tmpl_id).read(
                            ['lab_low_stock_threshold']))
                    if rec:
                        raw_thr = rec[0].get('lab_low_stock_threshold')
                        item_threshold = -1 if raw_thr in (None, False) else int(raw_thr)
                except Exception:
                    item_threshold = -1

        effective_threshold = item_threshold if item_threshold >= 0 else default_threshold
        avail_val = float(item.get('lab_available_quantity') or 0.0)
        if avail_val <= 0:
            stock_health = 'empty'
            stock_health_label = '缺货'
        elif effective_threshold > 0 and avail_val <= effective_threshold:
            stock_health = 'low'
            stock_health_label = '偏低'
        else:
            stock_health = 'ok'
            stock_health_label = '充足'

        image_src, image_proxy_src = image_sources(item.get('image_url'))
        ctx = shell_context('器件详情', {
            'lc_item': item,
            'lc_image_src': image_src,
            'lc_image_proxy_src': image_proxy_src,
            'lc_quantity_display': format_quantity(item.get('lab_quantity')),
            'lc_available_display': format_quantity(item.get('lab_available_quantity')),
            'lc_parameters': data.get('parameters') or [],
            'lc_files': _decorate_files(data.get('files') or []),
            'lc_lab_templates': lab_templates,
            'lc_locations': data.get('locations') or [],
            'lc_bags': data.get('bags') or [],
            'lc_issues': data.get('issues') or [],
            'lc_history': data.get('history') or [],
            'lc_item_key': item_key,
            'lc_can_lab': has_lab_access(),
            'lc_is_manager': is_lab_manager(),
            'lc_can_note': has_catalog_access() or has_lab_access(),
            'lc_primary_template_id': primary_tmpl_id,
            'lc_default_threshold': default_threshold,
            'lc_item_threshold': item_threshold,
            'lc_effective_threshold': effective_threshold,
            'lc_stock_health': stock_health,
            'lc_stock_health_label': stock_health_label,
            'lc_error': '',
        })
        return render('lab_team_web.page_detail', ctx)
