# -*- coding: utf-8 -*-
"""统一器件库图片直连/代理回退契约（纯文本，不依赖 Odoo）。"""
import pathlib
import unittest


_MOD = pathlib.Path(__file__).resolve().parents[1]
_JS = (_MOD / 'static' / 'src' / 'unified' / 'unified_catalog.js').read_text(
    encoding='utf-8')
_XML = (_MOD / 'static' / 'src' / 'unified' / 'unified_catalog.xml').read_text(
    encoding='utf-8')


class UnifiedCatalogImageContractTest(unittest.TestCase):
    def test_direct_hosts_are_exact_image_cdns_only(self):
        self.assertIn(
            'const DIRECT_IMAGE_HOSTS = new Set(["alimg.szlcsc.com", "atta.szlcsc.com"]);',
            _JS)
        self.assertIn('function directImageUrl(url)', _JS)
        self.assertIn('parsed.protocol !== "https:"', _JS)
        self.assertIn('parsed.username || parsed.password', _JS)

    def test_cards_and_detail_use_direct_image_src_with_proxy_metadata(self):
        self.assertIn('imageSrc(item) { return imageUrl(item.image_url); }', _JS)
        self.assertIn('imageProxySrc(item) { return assetUrl(item.image_url); }', _JS)
        for marker in (
            't-att-src="imageSrc(item)"',
            't-att-data-proxy-src="imageProxySrc(item)"',
            't-att-src="imageSrc(state.detail.item)"',
            't-att-data-proxy-src="imageProxySrc(state.detail.item)"',
        ):
            self.assertIn(marker, _XML)
        self.assertGreaterEqual(_XML.count('referrerpolicy="no-referrer"'), 2)

    def test_manual_links_stay_on_proxy(self):
        self.assertIn('assetSrc(f.fileUrl)', _XML)
        self.assertIn('assetSrc(url) { return assetUrl(url); }', _JS)

    def test_error_handler_tries_proxy_once_before_placeholder(self):
        start = _JS.index('onImageError(ev) {')
        block = _JS[start:start + 700]
        self.assertIn('data-proxy-src', block)
        self.assertIn('data-fallback-tried', block)
        self.assertIn('img.src = fallback', block)
        self.assertIn('img.style.display = "none"', block)
        self.assertIn('nextElementSibling.style.display = "flex"', block)


if __name__ == '__main__':
    unittest.main()
