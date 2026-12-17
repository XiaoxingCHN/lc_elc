import 'dart:convert';
import 'dart:ui' show Offset, Size;

import 'package:flutter_test/flutter_test.dart';
import 'package:lab_inventory_client/features/unified/models/ibom.dart';

Map<String, dynamic> _sampleIbomPayload({bool asString = false}) {
  final ibom = <String, dynamic>{
    'schema_version': 1,
    'unit': 'mm',
    'y_up': true,
    'source': <String, dynamic>{
      'kind': 'eda_pcb_api',
      'board_name': 'Controller_V2',
      'exported_at': '2026-12-17T08:00:00Z',
    },
    'bounds': <String, dynamic>{
      'min_x': 0.0,
      'min_y': 0.0,
      'max_x': 100.0,
      'max_y': 60.0,
    },
    'outline': <dynamic>[
      <dynamic>[
        <double>[0.0, 0.0],
        <double>[100.0, 0.0],
        <double>[100.0, 60.0],
        <double>[0.0, 60.0],
      ],
      // Inner rectangular cutout
      <dynamic>[
        <double>[40.0, 20.0],
        <double>[60.0, 20.0],
        <double>[60.0, 30.0],
        <double>[40.0, 30.0],
      ],
    ],
    'components': <dynamic>[
      <String, dynamic>{
        'designator': 'R10',
        'layer': 'top',
        'x': 20.0,
        'y': 40.0,
        'rotation': 0.0,
        'footprint': 'R0603',
        'value': '10k',
        'lcsc_code': 'c25804',
        'pads': <dynamic>[
          <String, dynamic>{
            'x': 19.2,
            'y': 40.0,
            'width': 1.0,
            'height': 0.9,
            'shape': 'rect',
            'rotation': 0.0,
            'layer': 'top',
            'hole': 0.0,
          },
          <String, dynamic>{
            'x': 20.8,
            'y': 40.0,
            'width': 1.0,
            'height': 0.9,
            'shape': 'rect',
            'rotation': 0.0,
            'layer': 'top',
            'hole': 0.0,
          },
        ],
      },
      <String, dynamic>{
        'designator': 'R2',
        'layer': 'top',
        'x': 30.0,
        'y': 40.0,
        'rotation': 90.0,
        'footprint': 'R0603',
        'value': '10k',
        'lcsc_code': 'C25804',
        'pads': <dynamic>[
          <String, dynamic>{
            'x': 30.0,
            'y': 39.2,
            'width': 1.2,
            'height': 0.8,
            'shape': 'oval',
            'rotation': 90.0,
            'layer': 'top',
            'hole': 0.0,
          },
        ],
      },
      <String, dynamic>{
        'designator': 'J1',
        'layer': 'bottom',
        'x': 80.0,
        'y': 15.0,
        'rotation': 0.0,
        'footprint': 'HDR-1x2',
        'value': '2P',
        'lcsc_code': '',
        'pads': <dynamic>[
          <String, dynamic>{
            'x': 80.0,
            'y': 15.0,
            'width': 2.0,
            'height': 2.0,
            'shape': 'ellipse',
            'rotation': 0.0,
            'layer': 'multi',
            'hole': 1.0,
          },
        ],
      },
      <String, dynamic>{
        'designator': 'U1',
        'layer': 'bottom',
        'x': 70.0,
        'y': 50.0,
        'rotation': 0.0,
        'footprint': 'QFN-16',
        'value': 'STM32',
        'lcsc_code': '',
        'pads': <dynamic>[
          <String, dynamic>{
            'x': 70.0,
            'y': 50.0,
            'width': 2.0,
            'height': 2.0,
            'shape': 'polygon',
            'rotation': 0.0,
            'layer': 'bottom',
            'hole': 0.0,
            'points': <dynamic>[
              <double>[69.0, 49.0],
              <double>[71.0, 49.0],
              <double>[71.0, 51.0],
              <double>[69.0, 51.0],
            ],
          },
        ],
      },
    ],
  };

  return <String, dynamic>{
    'board_id': 12,
    'project_id': 5,
    'board_name': 'Controller_V2',
    'has_ibom': true,
    'ibom_sha256': 'abc123def456',
    'ibom_updated_at': '2026-12-17 08:05:00',
    'ibom_json': asString ? jsonEncode(ibom) : ibom,
    'stock_index': <String, dynamic>{
      'c25804': <String, dynamic>{
        'item_key': 'lcsc:C25804',
        'name': '贴片电阻 10kΩ 0603',
        'available_qty': 450,
        'on_hand_qty': 500,
        'primary_location_code': 'A-01-02',
        'primary_location_name': '一号柜 A1-2',
        'occupied_qty': 10,
        'shortage_qty': 4,
        'bags': <dynamic>[
          <String, dynamic>{
            'bag_id': 91,
            'trace_code': 'LABB:000091',
            'location_code': 'A-01-02',
            'location_name': '一号柜 A1-2',
            'quantity': 450,
            'available_quantity': 450,
          },
        ],
      },
    },
  };
}

void main() {
  group('IbomBoardData parsing & BOM grouping', () {
    test('parses ibom_json v1 map and string identically', () {
      final fromMap = IbomBoardData.fromJson(_sampleIbomPayload(asString: false));
      final fromStr = IbomBoardData.fromJson(_sampleIbomPayload(asString: true));

      for (final data in <IbomBoardData>[fromMap, fromStr]) {
        expect(data.boardId, 12);
        expect(data.projectId, 5);
        expect(data.boardName, 'Controller_V2');
        expect(data.hasIbom, isTrue);
        expect(data.ibomSha256, 'abc123def456');
        expect(data.ibomUpdatedAt, '2026-12-17 08:05:00');
        expect(data.progressStorageKey, 'ibom_progress.v1:5:12:abc123def456');

        final layout = data.layout!;
        expect(layout.schemaVersion, 1);
        expect(layout.unit, 'mm');
        expect(layout.yUp, isTrue);
        expect(layout.outline, hasLength(2));
        expect(layout.outline[0], hasLength(4));
        expect(layout.outline[1], hasLength(4));
        expect(layout.components, hasLength(4));

        // Stock index keys are normalized uppercase.
        final stock = data.stockIndex['C25804']!;
        expect(stock.itemKey, 'lcsc:C25804');
        expect(stock.availableQty, 450);
        expect(stock.onHandQty, 500);
        expect(stock.primaryLocationCode, 'A-01-02');
        expect(stock.occupiedQty, 10);
        expect(stock.shortageQty, 4);
        expect(stock.bags.single.traceCode, 'LABB:000091');
      }
    });

    test('groups BOM rows by lcscCode or value+footprint with natural designator order', () {
      final data = IbomBoardData.fromJson(_sampleIbomPayload());
      final groups = data.buildBomGroups();

      // 3 groups: C25804 (R2, R10), 2P|HDR-1x2 (J1), STM32|QFN-16 (U1).
      expect(groups, hasLength(3));
      // Shortage group sorts first.
      final resGroup = groups.first;
      expect(resGroup.lcscCode, 'C25804');
      expect(resGroup.designators, <String>['R2', 'R10']);
      expect(resGroup.quantityPerBoard, 2);
      expect(resGroup.hasShortage, isTrue);
      expect(resGroup.matchesQuery('r10'), isTrue);
      expect(resGroup.matchesQuery('0603'), isTrue);
      expect(resGroup.matchesQuery('c25804'), isTrue);
      expect(resGroup.matchesQuery('nonexistent'), isFalse);

      final hdrGroup = groups.firstWhere((g) => g.value == '2P');
      expect(hdrGroup.groupKey, 'vf:2p|hdr-1x2');
      expect(hdrGroup.stock, isNull);
    });

    test('handles malformed and empty payloads gracefully without throwing', () {
      final malformed = IbomBoardData.fromJson(<String, dynamic>{
        'board_id': 9,
        'project_id': 3,
        'has_ibom': false,
        'ibom_json': '{not valid json',
      });
      expect(malformed.hasIbom, isFalse);
      expect(malformed.layout, isNull);
      expect(malformed.parseError, isNotNull);
      expect(malformed.buildBomGroups(), isEmpty);

      // Missing bounds derives from geometry.
      final noBounds = IbomLayout.fromJson(<String, dynamic>{
        'components': <dynamic>[
          <String, dynamic>{
            'designator': 'C1',
            'x': 10,
            'y': 20,
            'pads': <dynamic>[
              <String, dynamic>{'x': 10, 'y': 20, 'width': 2, 'height': 2},
            ],
          },
        ],
      });
      expect(noBounds.bounds.isValid, isTrue);
      expect(noBounds.bounds.minX, 9.0);
      expect(noBounds.bounds.maxX, 11.0);
    });
  });

  group('IbomViewportTransform coordinate & mirror math', () {
    test('maps mm y-up to screen canvas and round-trips screenToBoard', () {
      const bounds = IbomBounds(minX: 0, minY: 0, maxX: 100, maxY: 50);
      final transform = IbomViewportTransform.fit(
        bounds: bounds,
        canvasSize: const Size(440, 240),
        yUp: true,
        mirrorHorizontal: false,
        padding: 20,
      );

      // Scale should be min(400/100, 200/50) = 4.0 px/mm.
      expect(transform.scale, closeTo(4.0, 1e-6));
      // Top-left board (0, 50) -> (20, 20)
      expect(transform.boardToScreen(0, 50), const Offset(20, 20));
      // Bottom-right board (100, 0) -> (420, 220)
      expect(transform.boardToScreen(100, 0), const Offset(420, 220));

      final back = transform.screenToBoard(const Offset(100, 120));
      expect(back.x, closeTo(20.0, 1e-6));
      expect(back.y, closeTo(25.0, 1e-6));
    });

    test('bottom-layer horizontal mirror flips X and screen rotation sign', () {
      const bounds = IbomBounds(minX: 0, minY: 0, maxX: 100, maxY: 50);
      final mirrored = IbomViewportTransform.fit(
        bounds: bounds,
        canvasSize: const Size(440, 240),
        yUp: true,
        mirrorHorizontal: true,
        padding: 20,
      );

      // x=10 mirrors to x=90 -> 20 + 90*4 = 380; y=50 stays top -> 20.
      final pt = mirrored.boardToScreen(10, 50);
      expect(pt.dx, closeTo(380.0, 1e-6));
      expect(pt.dy, closeTo(20.0, 1e-6));

      final roundTrip = mirrored.screenToBoard(pt);
      expect(roundTrip.x, closeTo(10.0, 1e-6));
      expect(roundTrip.y, closeTo(50.0, 1e-6));

      expect(mirrored.screenRotationRadians(90), greaterThan(0));
    });
  });

  group('Tap hit-testing on pads & bounding boxes', () {
    test('hits rect, rotated oval, through-hole ellipse, polygon, and respects layers', () {
      final data = IbomBoardData.fromJson(_sampleIbomPayload());
      final layout = data.layout!;

      // Rect pad on R10 (top) at (19.2, 40.0).
      final hitR10 = hitTestIbomBoard(
        layout: layout,
        boardX: 19.2,
        boardY: 40.0,
        view: IbomLayerView.top,
      );
      expect(hitR10?.component.designator, 'R10');
      expect(hitR10?.exactPadHit, isTrue);

      // Rotated oval pad on R2 (top) at (30.0, 39.2), size 1.2x0.8 rotated 90deg.
      final hitR2 = hitTestIbomBoard(
        layout: layout,
        boardX: 30.0,
        boardY: 39.65,
        view: IbomLayerView.top,
      );
      expect(hitR2?.component.designator, 'R2');
      expect(hitR2?.exactPadHit, isTrue);

      // Bottom-only polygon pad U1 at (70, 50) is NOT hit on Top view, IS hit on Bottom view.
      final missU1OnTop = hitTestIbomBoard(
        layout: layout,
        boardX: 70.0,
        boardY: 50.0,
        view: IbomLayerView.top,
      );
      expect(missU1OnTop, isNull);

      final hitU1OnBottom = hitTestIbomBoard(
        layout: layout,
        boardX: 70.0,
        boardY: 50.0,
        view: IbomLayerView.bottom,
      );
      expect(hitU1OnBottom?.component.designator, 'U1');
      expect(hitU1OnBottom?.exactPadHit, isTrue);

      // Through-hole J1 (layer: multi) is visible on BOTH top and bottom views.
      final hitJ1Top = hitTestIbomBoard(
        layout: layout,
        boardX: 80.5,
        boardY: 15.0,
        view: IbomLayerView.top,
      );
      expect(hitJ1Top?.component.designator, 'J1');

      // Screen-space hit-test through mirrored bottom transform!
      final mirrored = IbomViewportTransform.fit(
        bounds: layout.bounds,
        canvasSize: const Size(540, 340),
        yUp: true,
        mirrorHorizontal: true,
      );
      final u1ScreenPos = mirrored.boardToScreen(70.0, 50.0);
      final screenHit = hitTestIbomScreen(
        layout: layout,
        screenPosition: u1ScreenPos,
        transform: mirrored,
        view: IbomLayerView.bottom,
      );
      expect(screenHit?.component.designator, 'U1');
    });
  });
}
