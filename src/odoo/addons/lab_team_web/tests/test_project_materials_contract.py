# -*- coding: utf-8 -*-
"""项目用料 P0 Web 视图静态契约（无需 Odoo 运行时、无需数据库）。

对应 docs/requirements/PROJECT_MATERIALS_P0_CONTRACT.md 的第一段 Web 交付：

* 「我的用料单」与管理员/仓管队列两个页面必须在现有 workflow 外壳内注册；
* 端点 key -> 契约路径必须逐条一致（不得自造路径或提前接供应商检索）；
* 页面脚本只走 LC.rpc / LC.submit，CSP 安全 DOM，缺少 JS 时仍渲染骨架；
* 明细展示合同字段 qty_required / qty_issued / qty_cancelled 与行状态；
* 取消是写操作，必须走 LC.submit（自带 request_key），不得手写 request_key；
* 本文件不写库存：源码里不得出现 stock.move / stock.quant / lab_move_stock。

运行（仓库根目录）：
    python -m unittest discover -s src/odoo/addons/lab_team_web/tests -v
"""

import ast
import importlib.util
import re
import unittest
from pathlib import Path
from xml.etree import ElementTree as ET

HERE = Path(__file__).resolve().parent
MOD = HERE.parent
VIEWS = MOD / 'views'
JS_DIR = MOD / 'static' / 'src' / 'js'
PAGES_DIR = JS_DIR / 'pages'
PROJECT_XML = VIEWS / 'workflow_project.xml'
PROJECT_JS = JS_DIR / 'workflow_project.js'
MINE_JS = PAGES_DIR / 'requisitions_mine.js'
QUEUE_JS = PAGES_DIR / 'requisitions.js'
PATHS_PY = MOD / 'tools' / 'paths.py'

#: 合同里的最小端点集合（路径必须精确一致）
EXPECTED_ENDPOINTS = {
    'projectsList': '/lab/api/projects/list',
    'projectsCreate': '/lab/api/projects/create',
    'projectsDetail': '/lab/api/projects/detail',
    'requisitionsPreview': '/lab/api/requisitions/preview',
    'requisitionsSubmit': '/lab/api/requisitions/submit',
    'requisitionsMine': '/lab/api/requisitions/mine',
    'requisitionsList': '/lab/api/requisitions/list',
    'requisitionsDetail': '/lab/api/requisitions/detail',
    'requisitionsCancel': '/lab/api/requisitions/cancel',
    'requisitionsIssue': '/lab/api/requisitions/issue',
}

PAGE_EXPECTATIONS = {
    'requisitions_mine': {
        'path': '/lab/my-requisitions',
        'domain': 'project',
        'template': 'workflow_project_requisitions_mine',
        'need': 'lab',
    },
    'requisitions': {
        'path': '/lab/requisitions',
        'domain': 'project',
        'template': 'workflow_project_requisitions',
        'need': 'lab',
    },
}

REQ_STATES = ('submitted', 'processing', 'partial', 'done', 'cancelled')
LINE_STATES = ('pending', 'partial', 'done', 'short', 'cancelled')

FORBIDDEN_JS = (
    r'\beval\s*\(',
    r'new\s+Function\s*\(',
    r'\.innerHTML',
    r'\.outerHTML',
    r'insertAdjacentHTML\s*\(',
    r'document\.write\s*\(',
    r'\bfetch\s*\(',
    r'new\s+XMLHttpRequest',
    r'request_key\s*:',
)

FORBIDDEN_WRITES = ('stock.move', 'stock.quant', 'lab_move_stock')


def read(path):
    return Path(path).read_text(encoding='utf-8')


def module_literal(path, name):
    tree = ast.parse(read(path))
    for node in tree.body:
        if isinstance(node, ast.Assign):
            targets = [t.id for t in node.targets if isinstance(t, ast.Name)]
            if name in targets:
                return ast.literal_eval(node.value)
    raise AssertionError('%s 中找不到模块级赋值 %s' % (path, name))


def manifest_dict():
    for node in ast.walk(ast.parse(read(MOD / '__manifest__.py'))):
        if isinstance(node, ast.Dict):
            try:
                return ast.literal_eval(node)
            except Exception:
                continue
    raise AssertionError('__manifest__.py 里没有可解析的字典')


def strip_xml_comments(text):
    return re.sub(r'<!--.*?-->', '', text, flags=re.S)


def strip_js_comments(text):
    text = re.sub(r'/\*.*?\*/', '', text, flags=re.S)
    kept = []
    for line in text.splitlines():
        stripped = line.strip()
        if stripped.startswith('//') or stripped.startswith('*') or stripped.startswith('/*'):
            continue
        kept.append(line)
    return '\n'.join(kept)


def template_ids(text):
    return set(re.findall(r'<template\s+id="([^"]+)"', strip_xml_comments(text)))


def route_paths():
    tree = ast.parse(read(MOD / 'controllers' / 'workflow_pages.py'))
    found = []
    for node in ast.walk(tree):
        if not isinstance(node, ast.FunctionDef):
            continue
        for decorator in node.decorator_list:
            if not isinstance(decorator, ast.Call):
                continue
            func = decorator.func
            if not (isinstance(func, ast.Attribute) and func.attr == 'route'):
                continue
            if not decorator.args:
                continue
            try:
                paths = ast.literal_eval(decorator.args[0])
            except Exception:
                continue
            if isinstance(paths, str):
                paths = [paths]
            found.extend((node.name, path) for path in paths)
    return found


def load_paths_module():
    spec = importlib.util.spec_from_file_location('ltw_paths_for_req_contract', str(PATHS_PY))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class EndpointMappingTest(unittest.TestCase):
    def test_contract_endpoints_are_exactly_registered(self):
        endpoints = module_literal(MOD / 'controllers' / 'common.py', 'WORKFLOW_ENDPOINTS')
        for key, path in EXPECTED_ENDPOINTS.items():
            with self.subTest(endpoint=key):
                self.assertEqual(endpoints.get(key), path,
                                 '端点 %s 必须映射到合同路径 %s' % (key, path))

    def test_page_script_endpoint_keys_are_registered(self):
        endpoints = module_literal(MOD / 'controllers' / 'common.py', 'WORKFLOW_ENDPOINTS')
        script = strip_js_comments(read(PROJECT_JS))
        for stub in (MINE_JS, QUEUE_JS):
            script += strip_js_comments(read(stub))
        for key in re.findall(r"(?:LC\.rpc\(|listEndpoint:\s*|endpoint:\s*)'([A-Za-z]+)'",
                              script):
            with self.subTest(endpoint=key):
                self.assertIn(key, endpoints,
                              '脚本引用了未登记的端点 key：%s' % key)

    def test_no_supplier_or_stock_endpoint_in_project_pages(self):
        endpoints = module_literal(MOD / 'controllers' / 'common.py', 'WORKFLOW_ENDPOINTS')
        self.assertNotIn('supplierSearch', endpoints.get('requisitionsMine', ''))
        for name in (PROJECT_JS, MINE_JS, QUEUE_JS):
            text = strip_js_comments(read(name))
            with self.subTest(file=name.name):
                self.assertNotIn('supplier_search', text)
                self.assertNotIn('supplierSearch', text)
                for token in FORBIDDEN_WRITES:
                    self.assertNotIn(token, text)


class PageRegistrationTest(unittest.TestCase):
    def setUp(self):
        self.pages = module_literal(MOD / 'controllers' / 'common.py', 'WORKFLOW_PAGES')
        self.specs = module_literal(MOD / 'controllers' / 'workflow_pages.py', 'PAGE_SPECS')
        self.routes = route_paths()
        self.registered = {path for _handler, path in self.routes}

    def test_pages_and_specs_are_registered(self):
        for page_id, expected in PAGE_EXPECTATIONS.items():
            with self.subTest(page=page_id):
                self.assertEqual(self.pages.get(page_id), (
                    '我的用料单' if page_id == 'requisitions_mine' else '用料单',
                    expected['path']))
                spec = self.specs.get(page_id)
                self.assertIsNotNone(spec, 'PAGE_SPECS 缺少 %s' % page_id)
                self.assertEqual(spec['domain'], expected['domain'])
                self.assertEqual(spec['template'], 'lab_team_web.' + expected['template'])
                self.assertEqual(spec['need'], expected['need'])

    def test_templates_exist_in_project_file(self):
        ids = template_ids(read(PROJECT_XML))
        for expected in PAGE_EXPECTATIONS.values():
            with self.subTest(template=expected['template']):
                self.assertIn(expected['template'], ids)

    def test_manifest_registers_project_view(self):
        manifest = manifest_dict()
        self.assertIn('views/workflow_project.xml', manifest['data'])
        self.assertTrue(PROJECT_XML.is_file())

    def test_routes_are_registered_in_team_and_root_form(self):
        for expected in PAGE_EXPECTATIONS.values():
            path = expected['path']
            with self.subTest(path=path):
                self.assertIn('/team' + path, self.registered)
                self.assertIn(path, self.registered)

    def test_nav_exposes_both_entries_with_expected_permission(self):
        domains = module_literal(
            MOD / 'controllers' / 'common.py', 'WORKFLOW_DOMAINS')
        project_domain = dict((domain[0], domain) for domain in domains)['projects']
        children = dict(project_domain[2])
        self.assertIn('requisitions', children)
        self.assertEqual(children['requisitions'], 'can_lab')
        self.assertIn('projects', children)
        self.assertEqual(children['projects'], 'can_lab')

    def test_root_alias_switch_covers_pages_but_not_api_namespace(self):
        paths = load_paths_module()
        for expected in PAGE_EXPECTATIONS.values():
            with self.subTest(path=expected['path']):
                self.assertTrue(paths.is_root_alias_path(expected['path']))
                self.assertEqual(paths.resolve_base(expected['path']), '')
        for api_path in ('/lab/api/projects/list', '/lab/api/requisitions/mine',
                         '/lab/api/requisitions/list'):
            with self.subTest(api=api_path):
                self.assertFalse(paths.is_root_alias_path(api_path),
                                 'API 命名空间不能被 root_aliases 开关卷进来')


class TemplateContractTest(unittest.TestCase):
    def test_xml_is_well_formed_and_csp_safe(self):
        text = read(PROJECT_XML)
        ET.fromstring(text)
        stripped = strip_xml_comments(text)
        self.assertIsNone(re.search(r'<script(?![^>]*\bsrc=)[^>]*>', stripped),
                          '项目用料模板不得有内联 <script>')
        self.assertIsNone(re.search(r'\son[a-z]+\s*=', stripped, re.I))
        self.assertNotIn('javascript:', stripped.lower())
        self.assertNotIn('http://', stripped.lower())
        self.assertNotIn('https://', stripped.lower())
        for body in re.findall(r'<!--(.*?)-->', text, flags=re.S):
            self.assertNotIn('--', body, 'XML 注释体不得含连续 --')

    def test_table_headers_are_scoped(self):
        text = read(PROJECT_XML)
        for match in re.finditer(r'<th\b[^>]*>', text):
            self.assertIn('scope="col"', match.group(0))

    def test_state_breakdown_and_line_quantities_are_present(self):
        text = read(PROJECT_XML)
        for state in REQ_STATES:
            with self.subTest(state=state):
                self.assertIn('data-req-state="%s"' % state, text)
        for column in ('需求', '已发', '未发（缺料）', '已取消'):
            with self.subTest(column=column):
                self.assertIn(column, text)

    def test_no_js_fallback_still_renders_skeleton(self):
        text = read(PROJECT_XML)
        self.assertIn('<noscript>', text)
        self.assertIn('加载中', text)
        self.assertIn('data-lc-empty', text)

    def test_accessibility_hooks_for_detail_toggle(self):
        text = read(PROJECT_XML)
        script = strip_js_comments(read(PROJECT_JS))
        # 行内「明细」按钮由 JS 创建；模板负责稳定的详情面板与聚焦目标。
        self.assertIn("'data-lc-action': 'req-detail'", script)
        self.assertIn('aria-expanded', script)
        self.assertIn('aria-controls', script)
        self.assertIn('tabindex="-1"', text)
        self.assertIn('data-lc-panel="req-detail"', text)


class PageScriptContractTest(unittest.TestCase):
    def test_page_scripts_register_matching_ids(self):
        for path, page_id in ((MINE_JS, 'requisitions_mine'), (QUEUE_JS, 'requisitions')):
            with self.subTest(file=path.name):
                self.assertTrue(path.is_file(), '%s 不存在' % path)
                text = strip_js_comments(read(path))
                self.assertIn("LC.register('%s'" % page_id, text)
                self.assertIn("listEndpoint: 'requisitions%s'" % (
                    'Mine' if page_id == 'requisitions_mine' else 'List'), text)

    def test_shared_script_uses_contract_reads_and_writes(self):
        text = strip_js_comments(read(PROJECT_JS))
        self.assertIn("LC.rpc('requisitionsDetail'", text)
        self.assertIn("LC.rpc(listEndpoint", text)
        self.assertIn("endpoint: 'requisitionsCancel'", text)
        self.assertIn('LC.submit(', text)
        self.assertNotIn('request_key', text.replace("'request_key'", ''))
        for pattern in FORBIDDEN_JS:
            with self.subTest(pattern=pattern):
                self.assertIsNone(re.search(pattern, text),
                                  '项目用料脚本出现被禁写法：%s' % pattern)

    def test_contract_quantity_fields_are_used(self):
        text = read(PROJECT_JS)
        for field in ('qty_required', 'qty_issued', 'qty_cancelled'):
            self.assertIn(field, text)
        for state in REQ_STATES + LINE_STATES:
            self.assertIn("'%s'" % state, text)
        self.assertIn('line.state', text)

    def test_issue_uses_real_bags_and_idempotent_submit(self):
        source = (JS_DIR / 'workflow_project.js').read_text(encoding='utf-8')
        self.assertIn("'req-issue-line'", source)
        self.assertIn("LC.rpc('bags'", source)
        self.assertIn("endpoint: 'requisitionsIssue'", source)
        self.assertIn('detail.can_issue', source)
        self.assertIn('LC.submit', source)

    def test_no_inline_handlers_built_from_strings(self):
        text = strip_js_comments(read(PROJECT_JS))
        self.assertIn('LC.el', text)
        self.assertNotIn('setAttribute(\'on', text)

    def test_cancel_visibility_uses_server_permission(self):
        source = (JS_DIR / 'workflow_project.js').read_text(encoding='utf-8')
        self.assertIn('detail.can_cancel', source)
        self.assertIn('canCancelRequest(req)', source)

    def test_detail_shows_bom_source_and_selected_archive(self):
        source = (JS_DIR / 'workflow_project.js').read_text(encoding='utf-8')
        for token in ('source_ref', 'line.sn', 'product_template_name',
                      'substitute_note', 'source_row'):
            self.assertIn(token, source)

    def test_domain_script_is_loaded_only_when_present(self):
        stripped = strip_xml_comments(read(VIEWS / 'pages.xml'))
        self.assertIn('workflow_#{lc_domain}.js', stripped)
        common_text = read(MOD / 'controllers' / 'common.py')
        self.assertIn("asset_version('static/src/js/workflow_%s.js' % domain)", common_text)
        self.assertIn("'lc_domain_js_v': '0'", common_text)


class HttpTestIsMarkedUnexecutedTest(unittest.TestCase):
    def test_http_test_file_exists_and_skips_without_odoo(self):
        path = HERE / 'test_project_materials_http.py'
        self.assertTrue(path.is_file(), '缺少 HTTP 验收文件（本机无 Odoo 时必须标未执行）')
        text = read(path)
        self.assertIn('unittest.SkipTest', text)
        self.assertIn('/team/lab/my-requisitions', text)
        self.assertIn('/team/lab/requisitions', text)


if __name__ == '__main__':
    unittest.main()
