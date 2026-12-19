# -*- coding: utf-8 -*-
"""项目管理中心 Web 视图静态契约（无需 Odoo 运行时、无需数据库）。

覆盖本轮「项目管理中心」交付的静态边界：

* 页面 /lab/projects 与 /team/lab/projects 成对注册，PAGE_SPECS / WORKFLOW_PAGES
  与模板 id、domain 文件一致，根别名开关对该页面生效；
* 端点 key 与契约路径逐条一致（projects/list|detail|boards|board_create|
  occupancy|shortage），页面脚本只走 LC.rpc / LC.submit；
* 新增子板是唯一写操作，走 LC.submit（request_key 由 core 生成）；
* 页面不写库存：源码不出现 stock.quant / stock.move，也不直连 fetch；
* 占用/缺料表格字段包含 required / issued / shortage，占用包含未归还数量与袋码；
* 无 JS 时仍渲染骨架（列表、详情、空态、noscript）。

运行（仓库根目录）：
    python -m unittest discover -s src/odoo/addons/lab_team_web/tests \
        -p "test_project_*.py"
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
PROJECT_JS = PAGES_DIR / 'projects.js'
PATHS_PY = MOD / 'tools' / 'paths.py'

EXPECTED_ENDPOINTS = {
    'projectsList': '/lab/api/projects/list',
    'projectsDetail': '/lab/api/projects/detail',
    'projectsBoards': '/lab/api/projects/boards',
    'projectsBoardCreate': '/lab/api/projects/board_create',
    'projectsOccupancy': '/lab/api/projects/occupancy',
    'projectsShortage': '/lab/api/projects/shortage',
}

PAGE_ID = 'projects'
PAGE_PATH = '/lab/projects'
PAGE_TITLE = '项目管理中心'
PAGE_TEMPLATE = 'workflow_project_projects'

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
    spec = importlib.util.spec_from_file_location(
        'ltw_paths_for_project_center', str(PATHS_PY))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class EndpointMappingTest(unittest.TestCase):
    def test_contract_endpoints_are_exactly_registered(self):
        endpoints = module_literal(MOD / 'controllers' / 'common.py',
                                   'WORKFLOW_ENDPOINTS')
        for key, path in EXPECTED_ENDPOINTS.items():
            with self.subTest(endpoint=key):
                self.assertEqual(endpoints.get(key), path,
                                 '端点 %s 必须映射到 %s' % (key, path))

    def test_page_script_endpoint_keys_are_registered(self):
        endpoints = module_literal(MOD / 'controllers' / 'common.py',
                                   'WORKFLOW_ENDPOINTS')
        script = strip_js_comments(read(PROJECT_JS))
        for key in re.findall(r"(?:LC\.rpc\(|endpoint:\s*)'([A-Za-z]+)'", script):
            with self.subTest(endpoint=key):
                self.assertIn(key, endpoints,
                              '脚本引用了未登记的端点 key：%s' % key)

    def test_all_project_center_endpoints_are_used(self):
        script = strip_js_comments(read(PROJECT_JS))
        for key in EXPECTED_ENDPOINTS:
            with self.subTest(endpoint=key):
                self.assertIn(key, script,
                              '页面脚本没有使用端点 %s' % key)


class PageRegistrationTest(unittest.TestCase):
    def setUp(self):
        self.pages = module_literal(MOD / 'controllers' / 'common.py',
                                    'WORKFLOW_PAGES')
        self.specs = module_literal(MOD / 'controllers' / 'workflow_pages.py',
                                    'PAGE_SPECS')
        self.nav = module_literal(MOD / 'controllers' / 'common.py',
                                  'WORKFLOW_DOMAINS')
        self.routes = route_paths()
        self.registered = {path for _handler, path in self.routes}

    def test_page_metadata_is_registered(self):
        self.assertEqual(self.pages.get(PAGE_ID), (PAGE_TITLE, PAGE_PATH))
        spec = self.specs.get(PAGE_ID)
        self.assertIsNotNone(spec, 'PAGE_SPECS 缺少 projects')
        self.assertEqual(spec['domain'], 'project')
        self.assertEqual(spec['template'], 'lab_team_web.' + PAGE_TEMPLATE)
        self.assertEqual(spec['need'], 'lab')

    def test_routes_support_team_and_root_prefix(self):
        self.assertIn('/team' + PAGE_PATH, self.registered)
        self.assertIn(PAGE_PATH, self.registered)

    def test_template_exists_in_project_file(self):
        manifest = manifest_dict()
        self.assertIn('views/workflow_project.xml', manifest['data'])
        self.assertIn(PAGE_TEMPLATE, template_ids(read(PROJECT_XML)))

    def test_nav_exposes_lab_users(self):
        domains = dict((domain[0], domain) for domain in self.nav)
        children = dict(domains['projects'][2])
        self.assertIn(PAGE_ID, children)
        self.assertEqual(children[PAGE_ID], 'can_lab')

    def test_root_alias_switch_covers_page_but_not_api(self):
        paths = load_paths_module()
        self.assertTrue(paths.is_root_alias_path(PAGE_PATH))
        self.assertEqual(paths.resolve_base(PAGE_PATH), '')
        self.assertEqual(
            paths.resolve_base(PAGE_PATH, root_aliases_enabled=False),
            paths.CANONICAL_BASE)
        # API 命名空间不能被 root_aliases 开关卷进来
        for api_path in EXPECTED_ENDPOINTS.values():
            with self.subTest(api=api_path):
                self.assertFalse(paths.is_root_alias_path(api_path))


class TemplateContractTest(unittest.TestCase):
    def test_xml_is_well_formed_and_csp_safe(self):
        text = read(PROJECT_XML)
        ET.fromstring(text)
        stripped = strip_xml_comments(text)
        self.assertIsNone(re.search(r'<script(?![^>]*\bsrc=)[^>]*>', stripped),
                          '项目管理模板不得有内联 <script>')
        self.assertIsNone(re.search(r'\son[a-z]+\s*=', stripped, re.I))
        self.assertNotIn('javascript:', stripped.lower())
        self.assertNotIn('http://', stripped.lower())
        self.assertNotIn('https://', stripped.lower())
        for body in re.findall(r'<!--(.*?)-->', text, flags=re.S):
            self.assertNotIn('--', body, 'XML 注释体不得含连续 --')

    def test_table_headers_are_scoped(self):
        for match in re.finditer(r'<th\b[^>]*>', read(PROJECT_XML)):
            self.assertIn('scope="col"', match.group(0))

    def test_tables_cover_projects_occupancy_and_shortage(self):
        text = read(PROJECT_XML)
        for table in ('projects', 'occupancy', 'shortage'):
            with self.subTest(table=table):
                self.assertIn('data-lc-table="%s"' % table, text)
        for header in ('项目', '负责人', '计划套数', '子板数',
                       '未归还数量', '袋码明细',
                       '需求', '已领', '缺口', 'BOM 版本'):
            with self.subTest(header=header):
                self.assertIn(header, text)

    def test_occupancy_wording_is_explicit(self):
        text = read(PROJECT_XML)
        self.assertIn(
            '占用含所有来源未归还领用；整袋按实际出库量；项目结束归还料袋填实际剩余。',
            text)

    def test_board_create_form_fields_exist(self):
        text = read(PROJECT_XML)
        form = re.search(
            r'<form[^>]*data-lc-form="proj-board-create".*?</form>', text, re.S)
        self.assertIsNotNone(form, '缺少新增子板表单')
        body = form.group(0)
        for field in ('name', 'code', 'multiplier', 'note'):
            with self.subTest(field=field):
                self.assertIn('name="%s"' % field, body)
        self.assertIn('data-lc-field="name"', body)
        self.assertIn('data-lc-field="multiplier"', body)

    def test_detail_panel_and_requisition_links_present(self):
        text = read(PROJECT_XML)
        self.assertIn('data-lc-panel="proj-detail"', text)
        self.assertIn('tabindex="-1"', text)
        self.assertIn("lc_entry_urls['requisitions_mine']", text)
        self.assertIn("lc_entry_urls['requisitions']", text)

    def test_no_js_fallback_still_renders_skeleton(self):
        text = read(PROJECT_XML)
        self.assertIn('<noscript>', text)
        self.assertIn('加载中', text)
        for anchor in ('proj-list', 'proj-boards', 'proj-occupancy', 'proj-shortage'):
            with self.subTest(anchor=anchor):
                self.assertIn('data-lc-empty="%s"' % anchor, text)

    def test_no_stock_writes_in_template(self):
        text = strip_xml_comments(read(PROJECT_XML))
        for token in FORBIDDEN_WRITES:
            with self.subTest(token=token):
                self.assertNotIn(token, text)


class PageScriptContractTest(unittest.TestCase):
    def test_script_registers_matching_page_id(self):
        self.assertTrue(PROJECT_JS.is_file(), 'pages/projects.js 不存在')
        text = strip_js_comments(read(PROJECT_JS))
        self.assertIn("LC.register('%s'" % PAGE_ID, text)

    def test_reads_go_through_rpc_and_writes_through_submit(self):
        text = strip_js_comments(read(PROJECT_JS))
        for endpoint in ('projectsList', 'projectsDetail', 'projectsBoards',
                         'projectsOccupancy', 'projectsShortage'):
            with self.subTest(endpoint=endpoint):
                self.assertIn("LC.rpc('%s'" % endpoint, text)
        self.assertIn("endpoint: 'projectsBoardCreate'", text)
        self.assertIn('LC.submit(', text)
        self.assertNotIn('request_key', text)
        for pattern in FORBIDDEN_JS:
            with self.subTest(pattern=pattern):
                self.assertIsNone(re.search(pattern, text),
                                  '页面脚本出现被禁写法：%s' % pattern)

    def test_shortage_and_occupancy_fields_are_used(self):
        text = read(PROJECT_JS)
        for field in ('required_quantity', 'issued_quantity', 'shortage_quantity',
                      'outstanding_quantity', 'trace_code', 'planned_sets'):
            with self.subTest(field=field):
                self.assertIn(field, text)

    def test_dom_is_built_with_lc_helpers_and_labels(self):
        text = strip_js_comments(read(PROJECT_JS))
        self.assertIn('LC.el', text)
        self.assertIn("'data-label'", text)
        self.assertNotIn("setAttribute('on", text)

    def test_no_stock_writes_in_script(self):
        text = strip_js_comments(read(PROJECT_JS))
        for token in FORBIDDEN_WRITES:
            with self.subTest(token=token):
                self.assertNotIn(token, text)


if __name__ == '__main__':
    unittest.main()
