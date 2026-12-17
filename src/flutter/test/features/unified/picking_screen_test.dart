import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lab_inventory_client/features/unified/providers/unified_providers.dart';
import 'package:lab_inventory_client/features/unified/screens/picking_screen.dart';
import 'package:lab_inventory_client/features/unified/services/scan_sources.dart';
import 'package:lab_inventory_client/models/lab_api_exception.dart';
import 'package:lab_inventory_client/services/lab_api_client.dart';

import 'support/fake_lab_api.dart';

/// 货架拣货 connected to `/lab/api/picks/*`.
///
/// Every test plugs a [FakeLabApi] into the production [LabApiClient], so the
/// REAL request serialisation/parsing runs; only the transport is faked. The
/// tests assert:
///   * `picks/list` carries `mine:true`, the state filter and the page size;
///   * opening a row calls `picks/detail` with `pick_order_id`;
///   * a scanned bag code matches the order's `trace_code`;
///   * `picks/confirm` carries the client `request_key` and refreshes the list;
///   * an unknown (transport) outcome is NEVER auto-retried and keeps the key;
///   * `picks/cancel` carries the client key and closes the open order.
void main() {
  const desktop = ScannerCapabilities(
    camera: false,
    keyboardWedge: true,
    clipboard: true,
  );

  Map<String, dynamic> orderJson({
    int id = 7,
    String name = 'PICK-7',
    String state = 'reserved',
    int lineCount = 1,
  }) {
    return <String, dynamic>{
      'pick_order_id': id,
      'name': name,
      'project_id': 3,
      'project_name': '项目A',
      'board_id': 5,
      'board_name': '子板B',
      'state': state,
      'expires_at': '2099-01-01 08:00:00',
      'line_count': lineCount,
      'channel': 'web',
    };
  }

  Map<String, dynamic> lineJson({
    int id = 71,
    String trace = 'LABB:T1',
    String state = 'reserved',
  }) {
    return <String, dynamic>{
      'pick_line_id': id,
      'bag_id': 11,
      'trace_code': trace,
      'item_key': 'lcsc:C1',
      'name': '10kΩ 0603 电阻',
      'location_code': 'K000001',
      'location_path': 'R01/K000001',
      'quantity': 4,
      'state': state,
    };
  }

  Map<String, dynamic> detailJson({
    String state = 'reserved',
    List<Map<String, dynamic>>? lines,
  }) {
    return <String, dynamic>{
      'pick_order': <String, dynamic>{
        ...orderJson(
          state: state,
          lineCount: (lines ?? <Map<String, dynamic>>[lineJson()]).length,
        ),
        'lines': lines ?? <Map<String, dynamic>>[lineJson()],
      },
    };
  }

  Widget host(
    FakeLabApi api, {
    String? initialCode,
    String Function()? keyFactory,
  }) {
    return ProviderScope(
      overrides: <Override>[
        scannerCapabilitiesProvider.overrideWithValue(desktop),
        labApiProvider.overrideWithValue(api.client),
        requestKeyFactoryProvider.overrideWithValue(
          keyFactory ?? () => 'KEY-1',
        ),
      ],
      // `--no-test-assets` cannot compile the default Android ink sparkle shader
      // under a CJK checkout path; the ripple needs no shader.
      child: MaterialApp(
        theme: ThemeData(
          useMaterial3: true,
          splashFactory: InkRipple.splashFactory,
        ),
        home: PickingScreen(initialCode: initialCode),
      ),
    );
  }

  Future<void> openDetail(WidgetTester tester) async {
    await tester.tap(find.text('PICK-7'));
    await tester.pumpAndSettle();
  }

  Future<void> scan(WidgetTester tester, String code) async {
    await tester.enterText(find.byType(TextField), code);
    await tester.tap(find.text('识别编码'));
    await tester.pumpAndSettle();
  }

  testWidgets('loads my reserved orders and opens the real detail', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(900, 2600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final api = FakeLabApi();
    api.onCall = (path, params) async {
      switch (path) {
        case LabApiRoutes.picksList:
          return <String, dynamic>{
            'pick_orders': <Map<String, dynamic>>[orderJson()],
            'next_cursor': null,
          };
        case LabApiRoutes.picksDetail:
          return detailJson();
      }
      throw StateError('unexpected $path');
    };

    await tester.pumpWidget(host(api));
    await tester.pumpAndSettle();

    final listParams = api.onlyParams(LabApiRoutes.picksList);
    expect(listParams['mine'], isTrue);
    expect(listParams['state'], 'reserved');
    expect(listParams['limit'], 50);

    expect(find.text('货架拣货'), findsOneWidget);
    expect(find.text('PICK-7'), findsOneWidget);
    expect(find.textContaining('项目A · 子板B'), findsWidgets);
    expect(find.textContaining('行数 1'), findsOneWidget);
    expect(find.textContaining('确认后才扣库存'), findsWidgets);
    expect(find.text('待拣'), findsWidgets);

    await openDetail(tester);
    expect(api.onlyParams(LabApiRoutes.picksDetail), <String, dynamic>{
      'pick_order_id': 7,
    });
    expect(find.text('拣货明细 · PICK-7'), findsOneWidget);
    expect(find.textContaining('LABB:T1'), findsOneWidget);
    expect(find.textContaining('库位 K000001'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('the all-states filter omits the state parameter', (
    tester,
  ) async {
    final api = FakeLabApi();
    api.onCall = (path, params) async {
      if (path == LabApiRoutes.picksList) {
        return <String, dynamic>{'pick_orders': <dynamic>[]};
      }
      throw StateError('unexpected $path');
    };

    await tester.pumpWidget(host(api));
    await tester.pumpAndSettle();
    expect(find.text('暂无拣货单'), findsOneWidget);

    await tester.tap(find.text('全部'));
    await tester.pumpAndSettle();

    final calls = api.callsFor(LabApiRoutes.picksList);
    expect(calls.length, 2);
    expect(calls.first.params['state'], 'reserved');
    expect(calls.last.params.containsKey('state'), isFalse);
    expect(calls.last.params['mine'], isTrue);
  });

  testWidgets('a scanned bag matches, confirm uses the key and refreshes', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(900, 2600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final api = FakeLabApi();
    api.onCall = (path, params) async {
      switch (path) {
        case LabApiRoutes.picksList:
          return <String, dynamic>{
            'pick_orders': <Map<String, dynamic>>[orderJson()],
          };
        case LabApiRoutes.picksDetail:
          return detailJson();
        case LabApiRoutes.picksConfirm:
          return <String, dynamic>{
            'pick_order': <String, dynamic>{
              ...orderJson(state: 'picked'),
              'lines': <Map<String, dynamic>>[lineJson(state: 'picked')],
            },
            'issue': <String, dynamic>{
              'operation': <String, dynamic>{'id': 900, 'kind': 'issue'},
              'inventory_revision': 'rev-pick',
            },
            'replayed': false,
          };
      }
      throw StateError('unexpected $path');
    };

    await tester.pumpWidget(host(api));
    await tester.pumpAndSettle();
    await openDetail(tester);
    await scan(tester, 'LABB:T1');

    expect(find.text('已匹配'), findsOneWidget);
    expect(find.textContaining('确认后才扣库存'), findsWidgets);

    final listCallsBefore = api.countFor(LabApiRoutes.picksList);
    await tester.tap(find.text('确认拣货'));
    await tester.pumpAndSettle();

    expect(api.onlyParams(LabApiRoutes.picksConfirm), <String, dynamic>{
      'pick_order_id': 7,
      'pick_line_id': 71,
      'request_key': 'KEY-1',
    });
    expect(find.textContaining('库存已扣减'), findsOneWidget);
    // The list is refreshed from the server after a successful confirm.
    expect(api.countFor(LabApiRoutes.picksList), greaterThan(listCallsBefore));
    // The matched row is cleared: no second accidental confirm is armed.
    expect(find.text('已匹配'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets(
    'an unknown outcome is never retried automatically and keeps the key',
    (tester) async {
      tester.view.physicalSize = const Size(900, 2600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final api = FakeLabApi();
      var issuedKeys = 0;
      api.onCall = (path, params) async {
        switch (path) {
          case LabApiRoutes.picksList:
            return <String, dynamic>{
              'pick_orders': <Map<String, dynamic>>[orderJson()],
            };
          case LabApiRoutes.picksDetail:
            return detailJson();
          case LabApiRoutes.picksConfirm:
            throw const LabApiException(
              code: 'NETWORK_ERROR',
              message: '无法连接服务器。',
            );
        }
        throw StateError('unexpected $path');
      };

      await tester.pumpWidget(
        host(api, keyFactory: () => 'KEY-${++issuedKeys}'),
      );
      await tester.pumpAndSettle();
      await openDetail(tester);
      await scan(tester, 'LABB:T1');

      await tester.tap(find.text('确认拣货'));
      await tester.pumpAndSettle();

      expect(api.countFor(LabApiRoutes.picksConfirm), 1);
      expect(find.textContaining('确认结果未知'), findsOneWidget);
      expect(find.textContaining('不会自动重试'), findsOneWidget);
      // The detail (and the failure reason) stays on screen.
      expect(find.text('拣货明细 · PICK-7'), findsOneWidget);
      expect(find.textContaining('LABB:T1'), findsWidgets);

      // A deliberate retry reuses the SAME request key and does not mint a new one.
      await tester.tap(find.text('确认拣货'));
      await tester.pumpAndSettle();

      final calls = api.callsFor(LabApiRoutes.picksConfirm);
      expect(calls.length, 2);
      expect(calls[0].params['request_key'], 'KEY-1');
      expect(calls[1].params['request_key'], 'KEY-1');
      expect(issuedKeys, 1);
    },
  );

  testWidgets('cancel sends the client key, closes the order and refreshes', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(900, 2600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final api = FakeLabApi();
    api.onCall = (path, params) async {
      switch (path) {
        case LabApiRoutes.picksList:
          return <String, dynamic>{
            'pick_orders': <Map<String, dynamic>>[orderJson()],
          };
        case LabApiRoutes.picksDetail:
          return detailJson();
        case LabApiRoutes.picksCancel:
          return <String, dynamic>{'state': 'cancelled'};
      }
      throw StateError('unexpected $path');
    };

    await tester.pumpWidget(host(api));
    await tester.pumpAndSettle();
    await openDetail(tester);

    final listCallsBefore = api.countFor(LabApiRoutes.picksList);
    await tester.tap(find.text('取消拣货单'));
    await tester.pumpAndSettle();

    expect(api.onlyParams(LabApiRoutes.picksCancel), <String, dynamic>{
      'pick_order_id': 7,
      'request_key': 'KEY-1',
    });
    expect(find.textContaining('已取消拣货单'), findsOneWidget);
    expect(find.textContaining('库存未变动'), findsOneWidget);
    // The open order is closed and the list is refreshed.
    expect(find.text('拣货明细 · PICK-7'), findsNothing);
    expect(api.countFor(LabApiRoutes.picksList), greaterThan(listCallsBefore));
  });

  testWidgets('an expired order is shown clearly and cannot be picked', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(900, 2600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final api = FakeLabApi();
    api.onCall = (path, params) async {
      switch (path) {
        case LabApiRoutes.picksList:
          return <String, dynamic>{
            'pick_orders': <Map<String, dynamic>>[orderJson(state: 'expired')],
          };
        case LabApiRoutes.picksDetail:
          return detailJson(state: 'expired');
      }
      throw StateError('unexpected $path');
    };

    await tester.pumpWidget(host(api));
    await tester.pumpAndSettle();
    expect(find.text('已过期'), findsWidgets);

    await openDetail(tester);
    expect(find.textContaining('该拣货单已过期'), findsOneWidget);
    expect(find.text('确认拣货'), findsNothing);
    expect(find.text('取消拣货单'), findsNothing);
  });
}
