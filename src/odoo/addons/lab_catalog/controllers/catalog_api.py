# -*- coding: utf-8 -*-
"""统一器件库接口（root 契约 business_api_contract.json v1.0 的 catalog 段）。

全部为 ``type='jsonrpc'`` + ``auth='user'``：与 /web/session/authenticate 同一会话 cookie。
数量一律来自 Odoo 原生 quant 实时聚合（见 lab.catalog.item._live_quant），
索引表只用于筛选、排序与分页稳定性。
"""
import json
import logging
from datetime import timedelta

from odoo import fields, http
from odoo.http import request

from odoo.addons.lab_catalog.tools import lcsc_remote

from .envelope import (AMBIGUOUS_MATERIAL, CONFLICT, FORBIDDEN, NOT_FOUND,
                       RATE_LIMITED, VALIDATION_ERROR, LabApiError, api_route,
                       as_int, require)

FETCH_ACTIVE_STATES = ('queued', 'resolving', 'fetching')
# 0 = 不限制。
#
# 以前是每用户每小时 20 次，理由是「只有一套立创密钥，抓太猛会被封」。
# 现在有密钥池（lab.lcsc.key，遇 429 自动换下一把），真正的瓶颈在立创那边，
# 不该再由我们自己的规则拦人——采购入库时一个 BOM 就能撞满 20 次。
FETCH_ACTIVE_LIMIT = 0
FETCH_HOURLY_LIMIT = 0


def _default_categ_id(env):
    """生产环境**真实存在**的默认产品分类 id。

    root 在独立生产 HTTP 验收中实测：全新 ``without_demo=all`` 的库里
    ``env.ref('product.product_category_all')`` 不存在，导致"第一个没有模板的
    C 编号建档"必报 External ID not found -> INTERNAL_ERROR。

    优先级（都不依赖 demo XMLID）：
      1) ``product.template.default_get(['categ_id'])`` —— 最贴近 Odoo 自身默认；
      2) 本模块 ``noupdate`` 持久化的 ``lab_catalog.categ_lab_catalog``（任何安装都有）；
      3) 库里任意已存在的分类；
      4) 都没有则返回 False，交给 ORM 自己的默认，**不硬造 XMLID 引用**。
    """
    try:
        val = env['product.template'].default_get(['categ_id']).get('categ_id')
        if val:
            return val
    except Exception as exc:
        _logger.warning('lab_catalog: default_get(categ_id) 失败：%s', exc)
    own = env.ref('lab_catalog.categ_lab_catalog', raise_if_not_found=False)
    if own:
        return own.id
    categ = env['product.category'].search([], limit=1)
    if categ:
        return categ.id
    _logger.warning('lab_catalog: 没有任何 product.category，将使用 ORM 默认')
    return False

_logger = logging.getLogger(__name__)

CATEGORY_LIMIT = 4000


def _fetch_suggestion(params, clean_params, brands, packages, total):
    """Offer an on-demand fetch only for a bare query with no other filters.

    Filters would hide the fetched row anyway, so they return ``None``.
    An exact C code / full MPN can be fetched directly; a keyword of at least
    five characters only produces a CANDIDATE LIST (name, model, package, C
    code), and the real fetch waits for the operator to pick one.
    """
    if total:
        return None
    if (params.get('category_id') or brands or packages or clean_params
            or params.get('stock_only') or params.get('without_stock')
            or params.get('cursor')):
        return None
    raw = params.get('query') or ''
    kind, norm = lcsc_remote.normalize_query(raw)
    if not kind:
        norm = lcsc_remote.normalize_keyword(raw)
        if not norm:
            return None
        kind = 'keyword'
    return {
        'kind': kind,
        'query': norm,
        'can_fetch': True,
        'message': ('本地库尚未收录，可立即抓取。' if kind != 'keyword'
                    else '本地库尚未收录，可到立创商城查候选后选择。'),
    }


class LabCatalogController(http.Controller):

    # ------------------------------------------------------------------ search
    @http.route('/lab/api/catalog/search', type='jsonrpc', auth='user', methods=['POST'])
    @api_route
    def catalog_search(self, params):
        limit = as_int(params.get('limit'), 'limit', default=50, minimum=1, maximum=200)
        parameters = params.get('parameters') or {}
        if not isinstance(parameters, dict):
            raise LabApiError(VALIDATION_ERROR, 'parameters 必须是「参数编码 -> 取值数组」的对象。',
                              {'parameters': 'not_an_object'})
        clean_params = {}
        for k, v in parameters.items():
            if isinstance(v, str):
                v = [v]
            if isinstance(v, (list, tuple)) and v:
                clean_params[str(k)] = [str(x) for x in v]

        brands = params.get('brands') or []
        packages = params.get('packages') or []
        items, next_cursor, total = request.env['lab.catalog.item'].search_unified(
            query=params.get('query') or '',
            category_id=params.get('category_id'),
            brands=[str(b) for b in brands] if isinstance(brands, (list, tuple)) else [],
            packages=[str(p) for p in packages] if isinstance(packages, (list, tuple)) else [],
            parameters=clean_params,
            stock_only=bool(params.get('stock_only')),
            without_stock=bool(params.get('without_stock')),
            cursor=params.get('cursor'),
            limit=limit,
        )
        model = request.env['lab.catalog.item']
        return {
            'items': items,
            'next_cursor': next_cursor,
            'total': total,
            'param_index_ready': model.param_index_ready(),
            'inventory_revision': model._revision('inventory'),
            'catalog_revision': model._revision('catalog'),
            'fetch_suggestion': _fetch_suggestion(
                params, clean_params, brands, packages, total),
        }

    # ------------------------------------------------------------------ supplier
    @http.route('/lab/api/catalog/supplier_search', type='jsonrpc', auth='user',
                methods=['POST'])
    @api_route
    def catalog_supplier_search(self, params):
        """Query LCSC without touching laboratory inventory.

        This is deliberately separate from ``search``: a slow or limited
        supplier must never block local results. Items from this endpoint are
        facts from the supplier; ``lab_quantity`` stays ``None`` and
        ``has_stock`` stays false until the client merges a local row.
        """
        from odoo.addons.lab_catalog.tools import catalog_search
        from odoo.addons.lab_catalog.tools import lcsc_openapi
        from odoo.addons.lab_catalog.models.lab_catalog_fetch import INLINE_TIMEOUT

        plan = catalog_search.query_plan(params.get('query'))
        limit = as_int(params.get('limit'), 'limit', default=10, minimum=1, maximum=20)
        if not plan:
            return {'kind': None, 'query': '', 'status': 'invalid', 'items': [],
                    'coverage': 'none',
                    'message': '请输入 C 编号、厂家型号或至少 5 个字符的关键词。'}

        kind, query = plan['kind'], plan['query']
        Fetch = request.env['lab.catalog.fetch.request'].sudo()
        result = {'kind': kind, 'query': query, 'status': 'not_found',
                  'items': [], 'coverage': 'exact'
                  if kind == 'c_code' else 'first_page', 'message': ''}
        try:
            if kind == 'c_code':
                rows = Fetch._official_with_pool(query)
                if not rows:
                    result.update(status='unavailable',
                                  message='立创查询暂时不可用，本地库存不受影响。')
                    return result
                try:
                    card = catalog_search.smt_card(rows[0], expected=query)
                except ValueError:
                    result.update(status='unavailable',
                                  message='立创返回的编号不一致，已丢弃该结果。')
                    return result
                if not self._supplier_is_electronic(query, card.get('category_name')):
                    result.update(status='skipped_non_electronic',
                                  message='该商品不属于电子元器件。')
                    return result
                result['items'] = [card]
                result['status'] = 'found'
                return result

            if kind == 'mpn':
                item, candidates = lcsc_remote.resolve_mpn(
                    query, timeout=INLINE_TIMEOUT)
                rows = ([item] if item else []) + list(candidates or [])
            else:
                rows = lcsc_remote.search_candidates(
                    query, limit=limit, timeout=INLINE_TIMEOUT)
            cards = []
            allowed = Fetch._allowed_roots()
            for row in rows[:limit]:
                code = lcsc_remote.normalize_catalog_code(
                    row.get('productCode') or row.get('catalog_code'))
                if not code:
                    continue
                if 'parentCatalogId' in row and lcsc_remote.classify_root(
                        row.get('parentCatalogId'), row.get('isMro'), allowed) \
                        == 'non_electronic':
                    continue
                cards.append(catalog_search.candidate_card({
                    'catalog_code': code,
                    'name': row.get('title') or row.get('name') or '',
                    'mpn': row.get('productModel') or row.get('mpn') or '',
                    'brand': row.get('brandNameEn') or row.get('brand') or '',
                    'package': row.get('encapStandard') or row.get('package') or '',
                }))
            result['items'] = cards
            result['status'] = 'found' if cards else 'not_found'
            if not cards:
                result['message'] = '立创未找到匹配器件。'
            return result
        except Exception as exc:          # network and upstream shape
            _logger.warning('lab_catalog supplier search unavailable: %s', exc)
            result.update(status='unavailable',
                          message='立创查询暂时不可用，本地库存不受影响。')
            return result

    def _supplier_is_electronic(self, code, category_name):
        """Match the supplier's type name to the existing catalog tree."""
        Cat = request.env['lab.catalog.category'].sudo()
        record = Cat.search([('name', '=', category_name)], limit=1)
        if not record:
            return True              # unknown type is shown, not silently lost
        root = record
        while root.parent_id:
            root = root.parent_id
        allowed = request.env['lab.catalog.fetch.request'].sudo()._allowed_roots()
        return root.catalog_id in allowed

    # ------------------------------------------------------------------ fetch
    @http.route('/lab/api/catalog/fetch', type='jsonrpc', auth='user', methods=['POST'])
    @api_route
    def catalog_fetch(self, params):
        """入队并（默认）当场抓取一条。

        精确 C 编号或完整 MPN 会直接抓取；大于 5 个字符的关键词只做**候选
        检索**（名称/型号/封装/C 码，不打开详情页、不写库），选定某个 C 码后
        再提交一次才真正抓取。

        ``sync``（默认 true）：在这次请求里直接把这条抓完，最多 15 秒；
        锁被占用或预算用完时如实返回 ``queued``，由每分钟 cron 接力，
        客户端继续轮询即可。
        ``refresh``（默认 false）：为已收录的条目重抓一次。必须带
        ``catalog_code``，且**只处理这一条**，没有批量刷新入口。
        """
        raw = (params.get('query') or '').strip()
        selected = (params.get('catalog_code') or '').strip()
        sync = params.get('sync', True)
        if isinstance(sync, str):
            sync = sync.strip().lower() not in ('0', 'false', 'no', '')
        else:
            sync = bool(sync)
        refresh = params.get('refresh', False)
        if isinstance(refresh, str):
            refresh = refresh.strip().lower() in ('1', 'true', 'yes')
        else:
            refresh = bool(refresh)
        if refresh and not selected:
            raise LabApiError(VALIDATION_ERROR, '刷新必须指定 C 编号。',
                              {'catalog_code': 'required'})
        if selected:
            kind, norm = lcsc_remote.normalize_query(selected)
            if kind != 'c_code':
                raise LabApiError(VALIDATION_ERROR, 'C 编号无效。',
                                  {'catalog_code': 'invalid'})
            raw = selected
        else:
            kind, norm = lcsc_remote.normalize_query(raw)
            if not kind:
                # 片段/模糊查询只换候选，不直接抓详情；人选定 C 码后才会走到
                # 上面的 c_code 分支。
                norm = lcsc_remote.normalize_keyword(raw)
                kind = 'keyword' if norm else None
        if not kind:
            raise LabApiError(
                VALIDATION_ERROR,
                '请输入完整 C 编号（如 C32445874）、完整型号（如 TLV77333PDBVR），'
                '或至少 5 个字符的关键词/型号片段。',
                {'query': 'not_exact'})

        Item = request.env['lab.catalog.item']
        if not refresh and kind != 'keyword':
            if kind == 'c_code':
                existing = Item.search([('catalog_code', '=', norm),
                                        ('market', '=', 'cn')], limit=1)
            else:
                existing = Item.search([('mpn', '=ilike', norm),
                                        ('market', '=', 'cn')], limit=1)
            if existing:
                return {
                    'request_id': None, 'state': 'done', 'query': raw,
                    'query_kind': kind,
                    'catalog_code': existing.catalog_code,
                    'item_key': 'lcsc:%s' % existing.catalog_code,
                    'message': '资料库已有该器件。', 'candidates': [],
                    'created_at': '', 'finished_at': '',
                }

        user = request.env.user
        Fetch = request.env['lab.catalog.fetch.request'].sudo()
        active = Fetch.search([('query_norm', '=', norm),
                               ('state', 'in', FETCH_ACTIVE_STATES)], limit=1)
        if active:
            return active.status_payload()
        if (FETCH_ACTIVE_LIMIT
                and Fetch.search_count([('requested_by', '=', user.id),
                                        ('state', 'in', FETCH_ACTIVE_STATES)])
                >= FETCH_ACTIVE_LIMIT):
            raise LabApiError(RATE_LIMITED, '你有多个抓取任务正在进行，请稍后再试。',
                              {'limit': 'active'})
        since = fields.Datetime.to_string(
            fields.Datetime.now() - timedelta(hours=1))
        if (FETCH_HOURLY_LIMIT
                and Fetch.search_count([('requested_by', '=', user.id),
                                        ('create_date', '>=', since)])
                >= FETCH_HOURLY_LIMIT):
            raise LabApiError(RATE_LIMITED, '本小时抓取次数已达上限，请稍后再试。',
                              {'limit': 'hourly'})
        created = False
        try:
            with request.env.cr.savepoint():
                record = Fetch.create({
                    'query_raw': raw[:200],
                    'query_norm': norm,
                    'query_kind': kind,
                    'requested_by': user.id,
                })
                created = True
        except Exception:
            # 并发提交违反活动唯一索引：复用已经创建的那一条。
            record = Fetch.search([('query_norm', '=', norm),
                                   ('state', 'in', FETCH_ACTIVE_STATES)], limit=1)
            if not record:
                raise
        if created and sync:
            # 只处理自己刚创建的这条；复用别人的活动请求时交给 cron。
            record = Fetch._process_inline(record)
        return record.status_payload()

    @http.route('/lab/api/catalog/fetch_status', type='jsonrpc', auth='user',
                methods=['POST'])
    @api_route
    def catalog_fetch_status(self, params):
        request_id = as_int(params.get('request_id'), 'request_id', minimum=1)
        require(request_id, 'request_id 不能为空。', {'request_id': 'required'})
        record = request.env['lab.catalog.fetch.request'].sudo().browse(
            request_id).exists()
        if not record:
            raise LabApiError(NOT_FOUND, '抓取任务不存在。',
                              {'request_id': 'not_found'})
        # 同一查询在库里只有一个活动任务（唯一索引），因此别的同事先提交时
        # 这里必须能读到同一条：抓取的是公开商品资料，不含业务数据。
        return record.status_payload()

    # ------------------------------------------------------------------ detail
    @http.route('/lab/api/catalog/detail', type='jsonrpc', auth='user', methods=['POST'])
    @api_route
    def catalog_detail(self, params):
        item_key = (params.get('item_key') or '').strip()
        require(item_key, 'item_key 不能为空。', {'item_key': 'required'})
        # 原样交给模型分派：lcsc:<code>（索引内或**仅有本地档案**）与 lab:<id> 都要查得到。
        # 早期实现先剥掉 lcsc: 前缀再按 C 码查，导致 lab:42 永远 404。
        data = request.env['lab.catalog.item'].detail(item_key)
        if not data:
            raise LabApiError(NOT_FOUND, '找不到器件「%s」。' % item_key,
                              {'item_key': 'not_found'})
        return data

    # ------------------------------------------------------------------ equivalents
    @http.route('/lab/api/catalog/equivalents', type='jsonrpc', auth='user',
                methods=['POST'])
    @api_route
    def catalog_equivalents(self, params):
        """BOM 等效件（S5）：一次请求处理整张 BOM，避免逐行往返。

        主匹配永远是 C 编号；这里只给候选，绝不自动替换。
        """
        lines = params.get('lines')
        if not isinstance(lines, (list, tuple)):
            raise LabApiError(VALIDATION_ERROR, 'lines 必须是数组。',
                              {'lines': 'not_a_list'})
        clean = []
        for index, raw in enumerate(lines[:200]):
            if not isinstance(raw, dict):
                continue
            item_key = str(raw.get('item_key') or '').strip()
            if not item_key:
                continue
            clean.append({
                'item_key': item_key,
                'quantity': raw.get('quantity'),
                'name': str(raw.get('name') or '').strip(),
                'footprint': str(raw.get('footprint') or '').strip(),
            })
        limit = params.get('limit_per_line')
        try:
            limit = int(limit) if limit is not None else 5
        except (TypeError, ValueError):
            limit = 5
        return request.env['lab.catalog.item'].equivalents(
            clean, limit_per_line=limit)

    # ------------------------------------------------------------------ categories
    @http.route('/lab/api/catalog/categories', type='jsonrpc', auth='user', methods=['POST'])
    @api_route
    def catalog_categories(self, params):
        """分类树。外部 ID 语义统一为 **Odoo(PG) id**：
        id / category_id / parent_id 都是 PG id（前端点击后原样回传 search）；
        商城分类号另给 catalog_id；has_children 由 child_ids 计算（已加 depends）。
        """
        cats = request.env['lab.catalog.category'].visible_categories()[:CATEGORY_LIMIT]
        nodes = [{
            'id': c.id,
            'category_id': c.id,
            'catalog_id': c.catalog_id,
            'parent_id': c.parent_id.id or None,
            'parent_catalog_id': c.parent_id.catalog_id or None,
            'name': c.name,
            'name_en': c.name_en or '',
            'level': c.level,
            'sort': c.sort,
            'product_count': c.product_count,
            'has_children': c.has_children,
            'pg_path': c.pg_path or '',
        } for c in cats]
        return {'categories': nodes}

    # ------------------------------------------------------------------ facets
    @http.route('/lab/api/catalog/facets', type='jsonrpc', auth='user', methods=['POST'])
    @api_route
    def catalog_facets(self, params):
        """当前检索条件下**真实可选**的品牌/封装/参数值及计数。

        直接复用模型的 ``facets()``：与 ``search`` 共用同一个过滤构造器
        （分类用 PG 祖先路径、查询复用绑定 SN/名称逻辑），
        因此「筛选面板可选项」与「实际结果」不会不一致。
        参数按 param_code 分组返回 top values（不再是空列表）。
        """
        brands = params.get('brands') or []
        packages = params.get('packages') or []
        parameters = params.get('parameters') or {}
        if not isinstance(parameters, dict):
            raise LabApiError(VALIDATION_ERROR, 'parameters 必须是「参数编码 -> 取值数组」的对象。',
                              {'parameters': 'not_an_object'})
        clean_params = {}
        for k, v in parameters.items():
            if isinstance(v, str):
                v = [v]
            if isinstance(v, (list, tuple)) and v:
                clean_params[str(k)] = [str(x) for x in v]
        return request.env['lab.catalog.item'].facets(
            query=params.get('query') or '',
            category_id=params.get('category_id'),
            brands=[str(b) for b in brands] if isinstance(brands, (list, tuple)) else [],
            packages=[str(p) for p in packages] if isinstance(packages, (list, tuple)) else [],
            parameters=clean_params,
        )

    # ------------------------------------------------------------------ bind
    @http.route('/lab/api/catalog/bind', type='jsonrpc', auth='user', methods=['POST'])
    @api_route
    def catalog_bind(self, params):
        tid = as_int(params.get('product_template_id'), 'product_template_id',
                     minimum=1)
        code_raw = params.get('catalog_code')
        require(tid, 'product_template_id 不能为空。', {'product_template_id': 'required'})

        item_model = request.env['lab.catalog.item']
        code = item_model._norm(code_raw)
        if not code:
            raise LabApiError(
                VALIDATION_ERROR,
                '「%s」不是有效的 C 编号，已拒绝绑定。合法格式为 C 加十进制数字。' % (code_raw,),
                {'catalog_code': 'invalid'})
        item = item_model.search([('catalog_code', '=', code), ('market', '=', 'cn')], limit=1)
        if not item:
            raise LabApiError(NOT_FOUND, '资料库里没有「%s」，请先导入该器件。' % code,
                              {'catalog_code': 'not_in_catalog'})

        template = request.env['product.template'].browse(tid).exists()
        if not template:
            raise LabApiError(NOT_FOUND, '本地物料 %s 不存在。' % tid)

        Binding = request.env['lab.catalog.binding']
        existing = Binding.search([('catalog_code', '=', code),
                                   ('product_template_id', '=', tid)], limit=1)
        if not existing:
            Binding.create({'catalog_code': code, 'product_template_id': tid,
                            'source': 'manual'})
        # 同步写回物料上的立创编号，让 lab_inventory 的视图也能看到
        if not template.lab_lcsc_code_norm:
            template.lab_lcsc_code = code

        request.env['lab.catalog.item']._touch_inventory_revision()
        return {'item_key': 'lcsc:%s' % code, 'product_template_id': tid}

    # ------------------------------------------------------------------ create
    @http.route('/lab/api/catalog/create_material', type='jsonrpc', auth='user', methods=['POST'])
    @api_route
    def catalog_create_material(self, params):
        """按资料库器件建立/选取本地档案并绑定。

        契约要点：
        * **只建档案，不复制任何库存**；期初数量必须由 lab_workflow 的入库流程产生。
        * ``item_key`` **恒为 ``lcsc:<code>``**，绑定状态不改变身份。
        * 同一 C 编号已有多个档案时：
            - 传了 ``product_template_id`` -> 用它（校验归属该 C 编号且当前用户可见）；
            - 只有一个档案 -> 自动选它；
            - 多个且未选择 -> 返回 ``AMBIGUOUS_MATERIAL`` + ``candidates``，
              **绝不随机取 first**（否则会把袋错绑到别人的 SN 档案上）。
        """
        item_key = (params.get('item_key') or '').strip()
        require(item_key, 'item_key 不能为空。', {'item_key': 'required'})
        code = request.env['lab.catalog.item']._norm(
            item_key[5:] if item_key.startswith('lcsc:') else item_key)
        if not code:
            raise LabApiError(VALIDATION_ERROR, 'item_key 无效：%s' % item_key,
                              {'item_key': 'invalid'})

        item = request.env['lab.catalog.item'].search(
            [('catalog_code', '=', code), ('market', '=', 'cn')], limit=1)
        if not item:
            raise LabApiError(NOT_FOUND, '资料库里没有「%s」。' % code,
                              {'item_key': 'not_found'})

        Tmpl = request.env['product.template']
        # ORM 查询自动带记录规则 => 公司/权限过滤生效，取不到别人的档案
        templates = Tmpl.search([('lab_lcsc_code_norm', '=', code)])
        picked_id = params.get('product_template_id')

        def _bind_and_return(tmpl, reused):
            Binding = request.env['lab.catalog.binding']
            if not Binding.search([('catalog_code', '=', code),
                                   ('product_template_id', '=', tmpl.id)], limit=1):
                Binding.create({'catalog_code': code, 'product_template_id': tmpl.id,
                                'source': 'import'})
            else:
                # 绑定早已存在：照样把资料库事实补进仍为空的字段
                # （只建绑定关系不补字段的话，标签仍然只有占位名称）。
                tmpl._lab_apply_catalog_facts(code)
            request.env['lab.catalog.item']._touch_inventory_revision()
            return {
                'product_template_id': tmpl.id,
                'product_id': tmpl.product_variant_id.id,
                'sn': tmpl.lab_sn,
                'item_key': 'lcsc:%s' % code,      # 身份恒定不变
                'reused_existing': reused,
            }

        if templates:
            if picked_id:
                chosen = templates.filtered(lambda t: t.id == int(picked_id))
                if not chosen:
                    raise LabApiError(
                        VALIDATION_ERROR,
                        '指定的档案（id=%s）不属于 C 编号 %s，或你无权访问。' % (picked_id, code),
                        {'product_template_id': 'not_in_code',
                         'candidates': [{'product_template_id': t.id, 'sn': t.lab_sn,
                                         'name': t.name} for t in templates]})
                return _bind_and_return(chosen, True)
            if len(templates) == 1:
                return _bind_and_return(templates, True)
            raise LabApiError(
                AMBIGUOUS_MATERIAL,
                'C 编号 %s 下有 %d 个实验室档案，请选择要归属的 SN。' % (code, len(templates)),
                {'code': AMBIGUOUS_MATERIAL, 'item_key': 'lcsc:%s' % code,
                 'candidates': [{'product_template_id': t.id, 'sn': t.lab_sn,
                                 'name': t.name, 'quantity': 0.0} for t in templates]})

        specs = {}
        if item.param_ids:
            specs = {p.name: p.value for p in item.param_ids if p.name}
        vals = {
            'name': item.name or code,
            'lab_lcsc_code': code,
            'lab_mpn': item.mpn or False,
            'lab_brand': item.brand or False,
            'lab_package': item.package or False,
            'lab_datasheet_url': item.datasheet_url or False,
            'lab_source_url': item.source_url or False,
            'lab_specifications': json.dumps(specs, ensure_ascii=False) if specs else False,
            'type': 'consu',          # Odoo 19：物料类型字段是 type（不是 detailed_type）
            'is_storable': True,      # 开启库存跟踪，后续 receipt 才能建库存
        }
        # 生产环境真实存在的默认分类。
        # **不能**再 env.ref('product.product_category_all')：全新 without_demo=all
        # 的生产库里这个 XMLID 不存在，会让"第一个新 C 编号建档"直接 INTERNAL_ERROR。
        categ_id = _default_categ_id(request.env)
        if categ_id:
            vals['categ_id'] = categ_id
        # 不做 sudo：普通操作员是否可建档案取决于其角色是否合法授予了 product 权限，
        # 无权限时应当抛出真实的 AccessError（而不是被 sudo 掩盖）。
        Tmpl.check_access_rights('create')
        template = Tmpl.create(vals)
        request.env['lab.catalog.binding'].create(
            {'catalog_code': code, 'product_template_id': template.id, 'source': 'import'})
        request.env['lab.catalog.item']._touch_inventory_revision()
        return {
            'product_template_id': template.id,
            'product_id': template.product_variant_id.id,
            'sn': template.lab_sn,
            'item_key': 'lcsc:%s' % code,
            'reused_existing': False,
        }

    # ------------------------------------------------------------------ LCSC 密钥池
    #
    # 用户诉求：「现在使用一个很容易就限流了我想多搞几个号做号码池」。
    # 开放平台日额度按 appId 算，多套密钥轮询能把额度叠加。
    # 安全边界全在模型层（_require_manager + secret_key 的 groups 限制），
    # 控制器只转发，且**任何响应都不含 secret_key**。

    @http.route('/lab/api/lcsc/keys', type='jsonrpc', auth='user',
                methods=['POST'], csrf=False)
    @api_route
    def lcsc_keys(self, params):
        return {'keys': request.env['lab.lcsc.key'].lab_web_list()}

    @http.route('/lab/api/lcsc/key_create', type='jsonrpc', auth='user',
                methods=['POST'], csrf=False)
    @api_route
    def lcsc_key_create(self, params):
        return request.env['lab.lcsc.key'].lab_web_create(
            name=params.get('name'),
            app_id=params.get('app_id'),
            access_key=params.get('access_key'),
            secret_key=params.get('secret_key'),
        )

    @http.route('/lab/api/lcsc/key_toggle', type='jsonrpc', auth='user',
                methods=['POST'], csrf=False)
    @api_route
    def lcsc_key_toggle(self, params):
        return request.env['lab.lcsc.key'].lab_web_toggle(
            key_id=params.get('id'), active=params.get('active'))

    @http.route('/lab/api/lcsc/key_remove', type='jsonrpc', auth='user',
                methods=['POST'], csrf=False)
    @api_route
    def lcsc_key_remove(self, params):
        return request.env['lab.lcsc.key'].lab_web_remove(key_id=params.get('id'))

    @http.route('/lab/api/lcsc/key_reset', type='jsonrpc', auth='user',
                methods=['POST'], csrf=False)
    @api_route
    def lcsc_key_reset(self, params):
        request.env['lab.lcsc.key'].reset_limits()
        return {'ok': True}
