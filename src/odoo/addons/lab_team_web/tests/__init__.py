# -*- coding: utf-8 -*-
"""lab_team_web 测试包。

两种发现方式都要照顾：

* Odoo 的 loader.get_test_modules() 只扫描 tests 包里**已导入**的
  test_* 模块对象，不会遍历目录；少了下面的 import，--test-enable
  会显示 0 tests。
* 本机纯 Python 的 unittest discover 没有 Odoo；test_team_web_http
  在导入阶段会抛 unittest.SkipTest。这里用 find_spec('odoo') 预判，
  避免包被整体导入时把 SkipTest 抛到 discover 外层。
"""
import importlib.util

from . import test_paths  # noqa: F401
# 入口/退出接线契约（纯文本断言，无需 Odoo 运行时；Odoo 的 loader 也只认已导入模块）
from . import test_entry_contract  # noqa: F401
from . import test_p3_web_contract  # noqa: F401
from . import test_legacy_entries  # noqa: F401
# 项目用料 P0 Web 视图（纯文本断言，无需 Odoo 运行时）
from . import test_project_materials_contract  # noqa: F401
# 项目管理中心 Web 视图（纯文本断言，无需 Odoo 运行时）
from . import test_project_center_contract  # noqa: F401

if importlib.util.find_spec('odoo') is not None:  # pragma: no cover - 取决于运行环境
    from . import test_team_web_http  # noqa: F401
    from . import test_p3_workflows_http  # noqa: F401
    from . import test_project_materials_http  # noqa: F401
