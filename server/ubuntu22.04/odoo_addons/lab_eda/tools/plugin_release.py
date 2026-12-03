# -*- coding: utf-8 -*-
"""插件最新版本的公布信息。

插件通过公开端点 ``/lab/api/eda/plugin/latest`` 读这段数据，用来提示升级。
这里只做**纯逻辑**，不碰 Odoo：输入是 ``ir.config_parameter`` 里的几个字符串，
输出是一个可直接 JSON 序列化的字典（或 ``None`` 表示「没有公布」）。

为什么不直接回传配置值
----------------------
配置参数是管理员手填的，可能带空格、写成 ``10.0.0.1:8069``、或者塞进
``javascript:`` 之类的地址。插件端已经做了一层校验，服务端这里再做一层：
两端都拒绝，才不会被一处配置失误变成「点一下就打开任意地址」。
"""

import re

#: `ir.config_parameter` 的键名。
PARAM_VERSION = 'lab_eda.plugin_latest_version'
PARAM_URL = 'lab_eda.plugin_latest_url'
PARAM_SHA256 = 'lab_eda.plugin_latest_sha256'
PARAM_NOTES = 'lab_eda.plugin_latest_notes'
PARAMS = (PARAM_VERSION, PARAM_URL, PARAM_SHA256, PARAM_NOTES)

#: 只公布形如 `4.5.0` 的稳定版本；带后缀的预发布版不往这里写。
VERSION_SHAPE = re.compile(r'^\d+(?:\.\d+){1,3}$')
#: http(s) 绝对地址，禁止内嵌凭据（`user:pass@`）。
URL_SHAPE = re.compile(r'^https?://[^/?#@\s\\]+(?:[/?#]\S*)?$', re.IGNORECASE)
SHA256_SHAPE = re.compile(r'^[0-9a-fA-F]{64}$')

NOTES_MAX = 300


def _clean(value):
    return value.strip() if isinstance(value, str) else ''


def _valid_url(text):
    if not text or any(ord(char) < 0x21 or ord(char) == 0x7f for char in text):
        return False
    return bool(URL_SHAPE.match(text))


def build_release(params):
    """把配置参数整理成公布数据；不完整或不可信时返回 ``None``。"""
    params = params or {}
    version = _clean(params.get(PARAM_VERSION))
    url = _clean(params.get(PARAM_URL))
    if not VERSION_SHAPE.match(version):
        return None
    if not _valid_url(url):
        return None
    sha256 = _clean(params.get(PARAM_SHA256)).lower()
    return {
        'version': version,
        'url': url,
        'sha256': sha256 if SHA256_SHAPE.match(sha256) else None,
        'notes': _clean(params.get(PARAM_NOTES))[:NOTES_MAX],
    }
