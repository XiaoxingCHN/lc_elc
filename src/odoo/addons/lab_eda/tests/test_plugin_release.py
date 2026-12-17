# -*- coding: utf-8 -*-
"""插件更新端点公布数据的纯逻辑（不需要 Odoo、不需要数据库）。

和 ``test_eda_token_logic.py`` 同一分层：可离线验证的规则放在 ``tools/`` 下，
控制器只负责读配置和拼信封。
"""
import importlib.util
import os
import unittest

_HERE = os.path.dirname(os.path.abspath(__file__))
_SRC = os.path.abspath(os.path.join(_HERE, '..', 'tools', 'plugin_release.py'))
_spec = importlib.util.spec_from_file_location('lc_plugin_release_test', _SRC)
_release = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_release)

P = _release


def params(version='4.5.0', url='https://team.l-creation.club/lab/eda/lab-inventory-odoo_v4.5.0.eext',
           sha256='', notes=''):
    return {
        P.PARAM_VERSION: version,
        P.PARAM_URL: url,
        P.PARAM_SHA256: sha256,
        P.PARAM_NOTES: notes,
    }


class BuildReleaseTest(unittest.TestCase):

    def test_complete_config_becomes_the_published_payload(self):
        data = P.build_release(params(sha256='A' * 64, notes='  修复若干问题  '))
        self.assertEqual(data['version'], '4.5.0')
        self.assertEqual(data['url'], 'https://team.l-creation.club/lab/eda/lab-inventory-odoo_v4.5.0.eext')
        self.assertEqual(data['sha256'], 'a' * 64, 'sha256 统一小写')
        self.assertEqual(data['notes'], '修复若干问题', '首尾空白去掉')

    def test_nothing_published_returns_none(self):
        self.assertIsNone(P.build_release({}))
        self.assertIsNone(P.build_release(None))
        self.assertIsNone(P.build_release({P.PARAM_VERSION: '4.5.0'}), '缺少地址不算公布')

    def test_version_must_be_a_plain_dotted_number(self):
        for version in ('', 'latest', 'v4.5.0', '4', '4.5.0-beta.1', '4.5.0 ', ' 4.5.0'):
            with self.subTest(version=version):
                # 首尾空白会被 strip，所以 ' 4.5.0' 实际是合法的；这里只断言
                # 明显不合法的那些返回 None。
                if version.strip() == '4.5.0':
                    continue
                self.assertIsNone(P.build_release(params(version=version)))

    def test_url_must_be_absolute_http_without_credentials(self):
        bad = [
            '',
            'team.l-creation.club/x.eext',
            'javascript:alert(1)',
            'file:///tmp/x.eext',
            'https://user:pass@example.com/x.eext',
            'https://example.com/a b.eext',
            '//example.com/x.eext',
        ]
        for url in bad:
            with self.subTest(url=url):
                self.assertIsNone(P.build_release(params(url=url)))

    def test_http_is_allowed_for_internal_deployments(self):
        data = P.build_release(params(url='http://192.168.31.105:8069/lab/eda/x.eext'))
        self.assertIsNotNone(data)

    def test_malformed_sha256_is_dropped_not_published(self):
        data = P.build_release(params(sha256='not-a-hash'))
        self.assertIsNotNone(data)
        self.assertIsNone(data['sha256'])

    def test_notes_are_capped(self):
        data = P.build_release(params(notes='x' * 5000))
        self.assertEqual(len(data['notes']), P.NOTES_MAX)

    def test_non_string_config_values_are_ignored(self):
        data = P.build_release({
            P.PARAM_VERSION: 450,
            P.PARAM_URL: ['https://example.com/x.eext'],
        })
        self.assertIsNone(data)


if __name__ == '__main__':
    unittest.main()
