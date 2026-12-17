# -*- coding: utf-8 -*-
"""网页外壳自适应布局契约（纯文本，不依赖 Odoo）。"""

import json
import re
import unittest
from pathlib import Path

MODULE = Path(__file__).resolve().parent.parent
ROOT = MODULE.parents[3]
CSS_PATH = MODULE / "static" / "src" / "css" / "team.css"
TOKENS_PATH = ROOT / "docs" / "design" / "tokens.json"


def read(path):
    return path.read_text(encoding="utf-8").replace("\r\n", "\n")


class AdaptiveLayoutContractTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.css = read(CSS_PATH)
        cls.tokens = json.loads(read(TOKENS_PATH))

    def test_layout_tokens_match_stylesheet(self):
        self.assertEqual(self.tokens["layout"]["wrap"]["value"], "2800px")
        self.assertEqual(self.tokens["layout"]["gutter"]["value"], "24px")
        self.assertIn("--lc-wrap: 2800px;", self.css)
        self.assertIn("--lc-gutter: 24px;", self.css)
        self.assertNotIn("--lc-wrap: 1180px;", self.css)

    def test_header_main_and_shell_share_fluid_gutters(self):
        self.assertEqual(
            self.css.count(
                "width: min(var(--lc-wrap), calc(100% - var(--lc-gutter) * 2));"
            ),
            4,
        )
        self.assertNotIn("calc(100% - 48px)", self.css)

    def test_desktop_sidebars_scale_with_viewport(self):
        self.assertIn(
            "grid-template-columns: clamp(200px, 13vw, 236px) minmax(0, 1fr);",
            self.css,
        )
        self.assertIn("gap: clamp(20px, 2vw, 32px);", self.css)
        self.assertIn(
            "grid-template-columns: clamp(220px, 18vw, 264px) minmax(0, 1fr);",
            self.css,
        )
        self.assertIn("gap: 18px clamp(16px, 1.8vw, 24px);", self.css)

    def test_catalog_grid_autofills_available_width(self):
        self.assertIn(
            "grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));",
            self.css,
        )

    def test_small_screen_uses_narrow_gutter_and_single_column(self):
        self.assertRegex(
            self.css,
            r"@media \(max-width: 560px\) \{\s*body\.lc-body \{\s*--lc-gutter: 16px;",
        )
        self.assertRegex(
            self.css,
            r"@media \(max-width: 560px\) \{[\s\S]*?"
            r"body\.lc-body \.lc-grid \{\s*grid-template-columns: minmax\(0, 1fr\);",
        )
        self.assertNotIn("width: calc(100% - 32px);", self.css)
        self.assertNotIn("width: calc(100% - 24px);", self.css)

    def test_narrow_shell_does_not_double_shrink_main(self):
        self.assertIn(
            "  body.lc-body .lc-content .lc-main {\n"
            "    width: 100%;\n"
            "    margin-inline: 0;\n"
            "  }",
            self.css,
        )


if __name__ == "__main__":
    unittest.main()
