# -*- coding: utf-8 -*-
"""Pure-Python unit tests for ``tools/ibom_schema.py`` (no Odoo runtime needed)."""

import importlib.util
import json
import os
import sys
import unittest

_HERE = os.path.dirname(os.path.abspath(__file__))
_TOOLS = os.path.abspath(os.path.join(_HERE, '..', 'tools'))

_spec = importlib.util.spec_from_file_location(
    'ibom_schema', os.path.join(_TOOLS, 'ibom_schema.py'))
ibom_schema = importlib.util.module_from_spec(_spec)
sys.modules['ibom_schema'] = ibom_schema
_spec.loader.exec_module(ibom_schema)


def _sample_pad(**overrides):
    pad = {
        'x': 12.34567,
        'y': 23.45678,
        'width': 0.9,
        'height': 0.8,
        'shape': 'rect',
        'rotation': 90.0,
        'layer': 'top',
        'hole': 0.0,
    }
    pad.update(overrides)
    return pad


def _sample_component(**overrides):
    comp = {
        'designator': 'R1',
        'layer': 'top',
        'x': 12.34,
        'y': 23.45,
        'rotation': 90.0,
        'footprint': 'R0603',
        'value': '10k',
        'lcsc_code': 'C25804',
        'pads': [_sample_pad()],
    }
    comp.update(overrides)
    return comp


def _sample_ibom(**overrides):
    payload = {
        'schema_version': 1,
        'unit': 'mm',
        'y_up': True,
        'source': {
            'kind': 'eda_pcb_api',
            'board_name': 'MainBoard',
            'pcb_uuid': 'pcb-uuid-1',
            'exported_at': '2026-12-17T08:00:00Z',
        },
        'bounds': {'min_x': 0.0, 'min_y': 0.0, 'max_x': 80.0, 'max_y': 50.0},
        'outline': [
            [[0.0, 0.0], [80.0, 0.0], [80.0, 50.0], [0.0, 50.0]],
        ],
        'components': [_sample_component()],
        'surfaces': {
            'top_svg': '<svg viewBox="0 0 80 50"><g class="copper"><path d="M0 0 L10 10" stroke="#22c55e" stroke-width="0.2" fill="none"/></g></svg>',
            'bottom_svg': '<svg viewBox="0 0 80 50"><rect x="1" y="1" width="5" height="5" fill="#38bdf8"/></svg>',
        },
    }
    payload.update(overrides)
    return payload


class TestIbomValidation(unittest.TestCase):

    def test_valid_full_payload_normalizes_and_summarizes(self):
        clean = ibom_schema.validate_and_sanitize_ibom(_sample_ibom(
            components=[
                _sample_component(designator=' R1 ', lcsc_code='c025804',
                                  pads=[_sample_pad(x=1.23456, y=-0.0)]),
                _sample_component(designator='U1', layer='bottom', lcsc_code='C1234',
                                  pads=[
                                      _sample_pad(shape='oval', layer='bottom'),
                                      _sample_pad(shape='polygon', layer='multi', hole=0.8,
                                                  points=[[0, 0], [1, 0], [1, 1], [0, 1]]),
                                  ]),
            ],
        ))
        self.assertEqual(clean['schema_version'], 1)
        self.assertEqual(clean['unit'], 'mm')
        self.assertIs(clean['y_up'], True)
        self.assertEqual(clean['components'][0]['designator'], 'R1')
        self.assertEqual(clean['components'][0]['lcsc_code'], 'C25804')
        self.assertEqual(clean['components'][0]['pads'][0]['x'], 1.2346)
        self.assertEqual(clean['components'][0]['pads'][0]['y'], 0.0)

        summary = ibom_schema.summarize_ibom(clean)
        self.assertEqual(len(summary['sha256']), 64)
        self.assertEqual(summary['component_count'], 2)
        self.assertEqual(summary['top_count'], 1)
        self.assertEqual(summary['bottom_count'], 1)
        self.assertEqual(summary['pad_count'], 3)
        self.assertTrue(summary['has_surfaces'])
        self.assertGreater(summary['byte_size'], 0)
        self.assertEqual(summary['bounds'], clean['bounds'])
        self.assertEqual(ibom_schema.extract_lcsc_codes(clean), ['C1234', 'C25804'])

    def test_accepts_json_string_and_hash_is_deterministic(self):
        one = ibom_schema.validate_and_sanitize_ibom(json.dumps(_sample_ibom()))
        two = ibom_schema.validate_and_sanitize_ibom(_sample_ibom())
        self.assertEqual(
            ibom_schema.summarize_ibom(one)['sha256'],
            ibom_schema.summarize_ibom(two)['sha256'],
        )

    def test_rejects_bad_header_fields(self):
        for bad in (
            {'schema_version': 2},
            {'schema_version': True},
            {'schema_version': '1'},
            {'unit': 'mil'},
            {'y_up': False},
            {'y_up': 1},
        ):
            with self.subTest(bad=bad):
                with self.assertRaises(ibom_schema.IbomValidationError):
                    ibom_schema.validate_and_sanitize_ibom(_sample_ibom(**bad))

    def test_rejects_invalid_bounds_and_non_finite_numbers(self):
        for bounds in (
            None,
            {},
            {'min_x': 10, 'min_y': 0, 'max_x': 5, 'max_y': 10},
            {'min_x': 0, 'min_y': 10, 'max_x': 10, 'max_y': 5},
            {'min_x': float('nan'), 'min_y': 0, 'max_x': 10, 'max_y': 10},
            {'min_x': 0, 'min_y': 0, 'max_x': float('inf'), 'max_y': 10},
            {'min_x': True, 'min_y': 0, 'max_x': 10, 'max_y': 10},
        ):
            with self.subTest(bounds=bounds):
                with self.assertRaises(ibom_schema.IbomValidationError):
                    ibom_schema.validate_and_sanitize_ibom(_sample_ibom(bounds=bounds))

        with self.assertRaises(ibom_schema.IbomValidationError):
            ibom_schema.validate_and_sanitize_ibom('{"schema_version":1,"unit":"mm","y_up":true,"bounds":{"min_x":0,"min_y":0,"max_x":NaN,"max_y":1},"outline":[],"components":[]}')

    def test_rejects_invalid_outline(self):
        for bad_outline in (
            None,
            'bad',
            [[[0, 0], [1, 0]]],
            [[[0, 0], [1, 0], [1]]],
            [[[0, 0], [1, 0], [1, float('nan')]]],
        ):
            with self.subTest(outline=bad_outline):
                with self.assertRaises(ibom_schema.IbomValidationError):
                    ibom_schema.validate_and_sanitize_ibom(_sample_ibom(outline=bad_outline))

    def test_rejects_invalid_component_and_pad_fields(self):
        for bad_comp in (
            _sample_component(designator='  '),
            _sample_component(layer='in1'),
            _sample_component(x=float('inf')),
            _sample_component(rotation='90'),
            _sample_component(pads='not_list'),
            _sample_component(pads=[_sample_pad(shape='triangle')]),
            _sample_component(pads=[_sample_pad(layer='inner')]),
            _sample_component(pads=[_sample_pad(width=-0.1)]),
            _sample_component(pads=[_sample_pad(hole=-0.5)]),
            _sample_component(pads=[_sample_pad(shape='polygon', points=[[0, 0], [1, 0]])]),
        ):
            with self.subTest(bad_comp=bad_comp):
                with self.assertRaises(ibom_schema.IbomValidationError):
                    ibom_schema.validate_and_sanitize_ibom(_sample_ibom(components=[bad_comp]))

    def test_rejects_component_and_pad_count_limits(self):
        too_many_comps = [
            _sample_component(designator='R%d' % i, pads=[])
            for i in range(ibom_schema.MAX_COMPONENTS + 1)
        ]
        with self.assertRaises(ibom_schema.IbomValidationError) as ctx:
            ibom_schema.validate_and_sanitize_ibom(_sample_ibom(components=too_many_comps))
        self.assertEqual(ctx.exception.reason, 'too_many_components')

        pad = _sample_pad()
        comps_too_many_pads = [
            _sample_component(designator='U%d' % i, pads=[pad] * 1000)
            for i in range(50)
        ] + [_sample_component(designator='U50', pads=[pad])]
        with self.assertRaises(ibom_schema.IbomValidationError) as ctx2:
            ibom_schema.validate_and_sanitize_ibom(
                _sample_ibom(components=comps_too_many_pads))
        self.assertEqual(ctx2.exception.reason, 'too_many_pads')

    def test_rejects_oversize_json_over_2mb_never_truncates(self):
        big_svg = '<svg viewBox="0 0 10 10"><path d="' + ('M0 0 L1 1 ' * 250000) + '"/></svg>'
        payload = _sample_ibom(surfaces={'top_svg': big_svg})
        with self.assertRaises(ibom_schema.IbomValidationError) as ctx:
            ibom_schema.validate_and_sanitize_ibom(payload)
        self.assertEqual(ctx.exception.reason, 'too_large')


class TestSvgSanitizer(unittest.TestCase):

    def test_allows_safe_geometry_and_strips_harmless_metadata(self):
        dirty = (
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" id="board">'
            '<title>MainBoard</title>'
            '<g class="layer-top" transform="translate(10, 20)">'
            '<circle cx="5" cy="5" r="2" fill="#22c55e" data-foo="bar"/>'
            '<polyline points="0,0 10,10 20,0" stroke="#fff" stroke-width="0.5" fill="none"/>'
            '<line x1="0" y1="0" x2="10" y2="10" stroke="#fff"/>'
            '</g></svg>'
        )
        cleaned = ibom_schema.sanitize_svg(dirty)
        self.assertIn('<circle cx="5" cy="5" r="2" fill="#22c55e"/>', cleaned)
        self.assertIn('<polyline', cleaned)
        self.assertIn('<line', cleaned)
        self.assertNotIn('<title>', cleaned)
        self.assertNotIn('data-foo', cleaned)
        self.assertNotIn('id="board"', cleaned)

    def test_rejects_xss_vectors(self):
        vectors = (
            '<svg><script>alert(1)</script></svg>',
            '<svg><foreignObject width="10" height="10"><div>x</div></foreignObject></svg>',
            '<svg><style>body{background:red}</style></svg>',
            '<svg onload="alert(1)"><rect x="0" y="0" width="1" height="1"/></svg>',
            '<svg><rect x="0" y="0" width="1" height="1" onclick="alert(1)"/></svg>',
            '<svg><path d="M0 0" fill="javascript:alert(1)"/></svg>',
            '<svg><path d="M0 0" fill="&#106;avascript:alert(1)"/></svg>',
            '<svg><path d="M0 0" stroke="data:text/html,<script>alert(1)</script>"/></svg>',
            '<svg><a href="https://evil.example"><rect x="0" y="0" width="1" height="1"/></a></svg>',
            '<svg xmlns:xlink="http://www.w3.org/1999/xlink"><path xlink:href="https://evil.example"/></svg>',
            '<!DOCTYPE svg [<!ENTITY xxe "boom">]><svg/>',
            '<?xml-stylesheet type="text/xsl" href="evil.xsl"?><svg/>',
        )
        for svg in vectors:
            with self.subTest(svg=svg):
                with self.assertRaises(ibom_schema.IbomValidationError):
                    ibom_schema.sanitize_svg(svg)


if __name__ == '__main__':
    unittest.main()
