# -*- coding: utf-8 -*-
"""V5 Web 信息架构与统一扫码入口的静态契约（无需 Odoo 运行时）。

覆盖：
  * 五域顶级导航顺序与账号菜单 / 原生 POST 退出；
  * workbench / return 规范路由与旧地址 303 重定向；
  * 用料单页签权限、实物袋/标签与管理页签归并；
  * 工作台只消费后端聚合、不可用时不造假数据；
  * 统一扫码快捷归还 / 借出只依赖服务端能力位；
  * 管理员实物袋作废入口与二次确认；
  * 响应式断点、触控热区与 iBOM 触控能力；
  * 网关精确白名单条目（不放大到通配）。
"""
import re
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
MOD = HERE.parent
ROOT = MOD.parents[3]
CONTROLLERS = MOD / "controllers"
VIEWS = MOD / "views"
JS = MOD / "static" / "src" / "js"
PAGES = JS / "pages"
CSS = MOD / "static" / "src" / "css"
BORE = ROOT / "deploy" / "ubuntu22.04" / "bore"
ALLOWLIST = BORE / "nginx" / "bore-public-allowlist.conf.template"


def read(path):
    return path.read_text(encoding="utf-8").replace("\r\n", "\n")


class V5NavigationContractTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.common = read(CONTROLLERS / "common.py")
        cls.workflow_pages = read(CONTROLLERS / "workflow_pages.py")
        cls.pages_py = read(CONTROLLERS / "pages.py")
        cls.pages_xml = read(VIEWS / "pages.xml")

    def test_five_domain_navigation_order_fixed(self):
        block = self.common.split("WORKFLOW_DOMAINS = (", 1)[1].split("\n)\n", 1)[0]
        domains = re.findall(r"^    \('([a-z]+)', '([^']+)', ", block, re.M)
        self.assertEqual(domains, [
            ("workbench", "工作台"),
            ("projects", "项目与备料"),
            ("operations", "作业"),
            ("inventory", "库存与追溯"),
            ("admin", "管理"),
        ])

    def test_account_menu_and_native_post_logout(self):
        self.assertIn('data-lc-action="account-toggle"', self.pages_xml)
        self.assertIn('data-lc-account-menu', self.pages_xml)
        self.assertIn('t-att-action="lc_logout_url" method="post"', self.pages_xml)
        self.assertIn('name="csrf_token" t-att-value="lc_csrf_token"', self.pages_xml)
        self.assertIn("lc_logout_url", self.common)

    def test_unified_scan_entry_in_shell_and_drawer_breakpoint(self):
        self.assertIn('data-lc-scan-fab', self.pages_xml)
        self.assertIn("lc_entry_urls['scan']", self.pages_xml)
        team_css = read(CSS / "team.css")
        self.assertIn("@media (max-width: 1100px)", team_css)
        self.assertGreaterEqual(team_css.count("@media (max-width: 1100px)"), 2)
        self.assertIn("min-height: 100dvh;", team_css)
        self.assertIn("env(safe-area-inset-bottom)", team_css)
        self.assertIn("min-height: 44px;", team_css)
        team_js = read(JS / "team.js")
        self.assertIn("(max-width: 1100px)", team_js)
        self.assertIn('data-lc-action="account-toggle"', team_js)

    def test_no_ipad_specific_route_template_or_script(self):
        for directory in (CONTROLLERS, VIEWS, PAGES):
            for path in directory.rglob("*"):
                if path.is_file():
                    self.assertNotIn("ipad", path.name.lower(), str(path))
        self.assertNotRegex(self.workflow_pages, r"/lab/(?:ipad|tablet)")
        self.assertNotIn("ipad", self.common.lower())


class V5RouteMergeContractTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.workflow_pages = read(CONTROLLERS / "workflow_pages.py")
        cls.pages_py = read(CONTROLLERS / "pages.py")
        cls.inventory_xml = read(VIEWS / "workflow_inventory.xml")
        cls.receipt_xml = read(VIEWS / "workflow_receipt.xml")
        cls.project_xml = read(VIEWS / "workflow_project.xml")

    def test_workbench_and_return_routes_registered_in_pairs(self):
        for pair in (
            "['/team/lab/workbench', '/lab/workbench']",
            "['/team/lab/return', '/lab/return']",
        ):
            self.assertIn(pair, self.workflow_pages)
        self.assertIn("def workbench(self, **kwargs):", self.workflow_pages)
        self.assertIn("def return_page(self, **kwargs):", self.workflow_pages)
        self.assertIn("'template': 'lab_team_web.workflow_issue_return'", self.workflow_pages)

    def test_legacy_pages_redirect_303_with_query_preserved(self):
        for line in (
            "'materials': ('/lab', {'view': 'materials'}),",
            "'requisitions_mine': ('/lab/requisitions', {'tab': 'mine'}),",
            "'labels': ('/lab/bags', {'view': 'labels'}),",
            "'mappings': ('/lab/settings', {'tab': 'mappings'}),",
            "'issues': ('/lab/return', {}),",
        ):
            self.assertIn(line, self.workflow_pages)
        self.assertIn("urlencode(params)", self.workflow_pages)
        self.assertIn("code=303", self.workflow_pages)
        self.assertIn("if page_id in LEGACY_PAGE_REDIRECTS:", self.workflow_pages)

    def test_overview_redirects_to_workbench_and_keeps_query_string(self):
        self.assertIn("request.httprequest.query_string", self.pages_py)
        self.assertIn("target = base + '/lab/workbench' + (('?' + qs) if qs else '')",
                      self.pages_py)
        self.assertIn("return redirect(target, code=303)", self.pages_py)

    def test_requisition_tabs_require_manager_for_pending_and_all(self):
        self.assertIn("if tab in ('pending', 'all') and not is_lab_manager():", self.workflow_pages)
        self.assertIn("'pending' if is_lab_manager() else 'mine'", self.workflow_pages)
        self.assertIn("if tab == 'mine':", self.workflow_pages)
        self.assertIn("'requisitions_mine'", self.workflow_pages)
        self.assertIn("?tab=pending", self.project_xml)
        self.assertIn("?tab=all", self.project_xml)

    def test_bags_labels_and_settings_merge_views(self):
        self.assertIn("if page_id == 'bags' and query.get('view') == 'labels':",
                      self.workflow_pages)
        self.assertIn("can_manage_labels", self.workflow_pages)
        self.assertIn("if page_id == 'settings' and query.get('tab') == 'mappings':",
                      self.workflow_pages)
        self.assertIn("?view=labels", self.receipt_xml)
        self.assertIn("?tab=mappings", self.inventory_xml)
        self.assertIn("?view=materials", read(VIEWS / "pages.xml"))

    def test_manifest_and_shell_version_are_v5(self):
        manifest = read(MOD / "__manifest__.py")
        self.assertIn('"version": "19.0.1.5.0"', manifest)
        self.assertIn("'lc_version': '19.0.1.5.0'", read(CONTROLLERS / "common.py"))


class V5WorkbenchScanContractTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.workbench_js = read(PAGES / "workbench.js")
        cls.workbench_xml = read(VIEWS / "workflow_inventory.xml")
        cls.scan_js = read(PAGES / "scan.js")
        cls.bag_js = read(PAGES / "bag.js")
        cls.receipt_xml = read(VIEWS / "workflow_receipt.xml")
        cls.common = read(CONTROLLERS / "common.py")
        cls.core_js = read(JS / "workflow_core.js")

    def test_workbench_consumes_server_summary_only(self):
        self.assertIn("LC.rpc('workbenchSummary'", self.workbench_js)
        for key in ("data.stats", "data.todos", "blocked_reason",
                    "next_action", "status_label"):
            self.assertIn(key, self.workbench_js)
        self.assertIn("data-lc-wb=\"unavailable\"", self.workbench_xml)
        self.assertIn("本页不会用估算数字代替", self.workbench_xml)
        self.assertIn("LC.show(els.unavailable, true)", self.workbench_js)
        self.assertIn("'workbenchSummary': '/lab/api/workbench/summary'", self.common)

    def test_workbench_admin_card_guarded_by_manager_permission(self):
        self.assertIn("data-lc-wb-admin=\"1\"", self.workbench_xml)
        self.assertIn("t-if=\"lc_permissions.get('is_manager')\"", self.workbench_xml)

    def test_scan_quick_return_uses_resolved_issue_line_and_capabilities(self):
        self.assertIn("data.capabilities", self.scan_js)
        self.assertIn("data.capability_reasons", self.scan_js)
        self.assertIn("caps.can_return === true", self.scan_js)
        self.assertIn("issue_line_id: line.issue_line_id, quantity: quantity", self.scan_js)
        self.assertIn("scope: 'scan/return', endpoint: 'return'", self.scan_js)
        self.assertIn("endpoint: 'return'", self.scan_js)

    def test_scan_quick_issue_is_whole_bag_with_personal_default(self):
        self.assertIn("whole_bag: true", self.scan_js)
        self.assertIn("project || '个人领用'", self.scan_js)
        self.assertIn("scope: 'scan/issue', endpoint: 'issue'", self.scan_js)
        self.assertIn("'issue': '/lab/api/inventory/issue'", self.common)
        self.assertIn("'return': '/lab/api/inventory/return'", self.common)

    def test_bag_void_is_manager_only_with_reason_and_confirmation(self):
        self.assertIn("data-lc-bag-void=\"1\"", self.receipt_xml)
        self.assertIn("t-if=\"lc_permissions.get('is_manager')\"", self.receipt_xml)
        self.assertIn('name="reason"', self.receipt_xml)
        self.assertIn("endpoint: 'bagVoid'", self.bag_js)
        self.assertIn("params: { bag_id: bagId, reason: reason }", self.bag_js)
        self.assertIn("LC.confirmAction(", self.bag_js)
        self.assertIn("'bagVoid': '/lab/api/inventory/bag_void'", self.common)
        self.assertIn("bagVoid: '/lab/api/inventory/bag_void'", self.core_js)

    def test_ibom_viewer_has_touch_pinch_and_scroll_restore(self):
        ibom_js = read(JS / "ibom_viewer.js")
        self.assertIn("pointercancel", ibom_js)
        self.assertIn("state.pinch", ibom_js)
        self.assertIn("bomScrollTop", ibom_js)
        self.assertIn("aria-expanded", ibom_js)
        ibom_css = read(CSS / "workflow_ibom.css")
        self.assertIn("touch-action", ibom_css)

    def test_projects_deep_link_opens_board_ibom_once_and_silently(self):
        projects_js = read(PAGES / "projects.js")
        self.assertIn("function positiveId(value)", projects_js)
        self.assertIn("/^[0-9]+$/", projects_js)
        self.assertIn("query.get('project_id')", projects_js)
        self.assertIn("query.get('board_id')", projects_js)
        self.assertIn("String(query.get('ibom') || '') === '1'", projects_js)
        self.assertIn("state.deepLink = {", projects_js)
        self.assertIn("if (!deep || deep.consumed) return;", projects_js)
        self.assertIn("deep.consumed = true;", projects_js)
        self.assertIn("if (!board || board.has_ibom !== true) return;", projects_js)
        self.assertIn("openBoardIbom(deep.boardId, { silent: true });", projects_js)
        self.assertIn("if (silent) return;", projects_js)
        # 必须在项目与子板数据加载完成后再尝试打开
        detail = projects_js.split("function loadDetail(id)", 1)[1].split(
            "function openDeepLinkedIbom", 1)[0]
        self.assertIn("renderBoards(results[1]);", detail)
        self.assertIn("openDeepLinkedIbom(id);", detail)


class V5GatewayAllowlistContractTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.conf = read(ALLOWLIST)

    def test_v5_pages_and_apis_are_exact_locations(self):
        for path in (
            "/team/lab/workbench", "/lab/workbench",
            "/team/lab/return", "/lab/return",
        ):
            self.assertRegex(
                self.conf,
                r"location = %s\s+\{ limit_except GET HEAD \{ deny all; \}" % re.escape(path),
            )
        for path in (
            "/lab/api/workbench/summary",
            "/lab/api/inventory/bag_void",
            "/lab/api/inventory/return",
            "/lab/api/inventory/issue",
        ):
            self.assertRegex(
                self.conf,
                r"location = %s\s+\{ limit_except POST \{ deny all; \}" % re.escape(path),
            )
        self.assertIn("location = /lab/api/inventory/pending/enter", self.conf)

    def test_no_lab_api_wildcard_or_ipad_route(self):
        self.assertNotRegex(self.conf, r"location\s+(?:~\s+)?[\"']?\^?/lab/api(?:/|\b)")
        self.assertNotIn("ipad", self.conf.lower())


if __name__ == "__main__":
    unittest.main()
