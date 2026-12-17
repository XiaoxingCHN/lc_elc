import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:lab_inventory_client/features/unified/providers/unified_providers.dart';
import 'package:lab_inventory_client/features/warehouse/screens/stock_overview_screen.dart';
import 'package:lab_inventory_client/features/warehouse/warehouse_routes.dart';
import 'package:lab_inventory_client/models/lab_api_exception.dart';
import 'package:lab_inventory_client/providers/auth_provider.dart';
import 'package:lab_inventory_client/services/lab_api_client.dart';
import 'package:lab_inventory_client/widgets/lab_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../support/login_test_support.dart';
import '../unified/support/fake_lab_api.dart';

void main() {
  setUp(() => SharedPreferences.setMockInitialValues(<String, Object>{}));

  Future<ProviderContainer> makeAuthenticatedContainer(FakeLabApi api) async {
    final container = ProviderContainer(
      overrides: <Override>[
        secretBackendProvider.overrideWithValue(InMemorySecretBackend()),
        authGatewayProvider.overrideWithValue(FakeAuthGateway()),
        clockProvider.overrideWithValue(() => DateTime.utc(2026, 12, 17, 9, 0)),
        labApiProvider.overrideWithValue(api.client),
      ],
    );
    await container
        .read(authProvider.notifier)
        .login(
          baseUrl: 'https://example.invalid',
          database: 'fixture',
          login: 'engineer',
          password: 'pw',
          rememberLogin: true,
        );
    return container;
  }

  Map<String, Map<String, dynamic>> baseOverviewResponses({
    Map<String, dynamic>? healthSummary,
  }) {
    return <String, Map<String, dynamic>>{
      LabApiRoutes.catalogSearch: <String, dynamic>{
        'items': <dynamic>[
          itemJson(
            itemKey: 'lcsc:C25804',
            catalogCode: 'C25804',
            name: '贴片电阻 10kΩ 0603',
            labQuantity: 120,
          ),
        ],
        'total': 24,
        'next_cursor': null,
      },
      LabApiRoutes.inventoryLocations: <String, dynamic>{
        'locations': <dynamic>[
          <String, dynamic>{
            'id': 7,
            'code': 'K000003',
            'name': 'R03',
            'path': 'Lab/R03',
            'usage': 'internal',
            'bag_count': 3,
            'bag_quantity': 120.0,
            'quantity': 120.0,
          },
        ],
      },
      if (healthSummary != null) LabApiRoutes.inventoryHealthSummary: healthSummary,
    };
  }

  Future<List<String>> pumpOverview(
    WidgetTester tester,
    ProviderContainer container, {
    double width = 412,
  }) async {
    tester.view.devicePixelRatio = 1.0;
    tester.view.physicalSize = Size(width, 1100);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final navigated = <String>[];
    final router = GoRouter(
      initialLocation: WarehouseRoutes.overview,
      routes: <RouteBase>[
        GoRoute(
          path: WarehouseRoutes.overview,
          builder: (context, state) => const StockOverviewScreen(),
        ),
        GoRoute(
          path: WarehouseRoutes.projects,
          builder: (context, state) => const Scaffold(body: Text('项目列表页')),
        ),
        GoRoute(
          path: '/stock/projects/:id',
          builder: (context, state) {
            final target = state.uri.toString();
            navigated.add(target);
            return Scaffold(body: Text('项目详情:$target'));
          },
        ),
        GoRoute(
          path: '/catalog/item',
          builder: (context, state) {
            final target = state.uri.toString();
            navigated.add(target);
            return Scaffold(
              appBar: AppBar(title: const Text('详情')),
              body: Text('器件详情:$target'),
            );
          },
        ),
        GoRoute(
          path: WarehouseRoutes.catalog,
          builder: (context, state) => const Scaffold(body: Text('器件库页')),
        ),
        GoRoute(
          path: WarehouseRoutes.locations,
          builder: (context, state) => const Scaffold(body: Text('仓位页')),
        ),
      ],
    );
    addTearDown(router.dispose);

    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: MaterialApp.router(
          theme: LabTheme.dark,
          routerConfig: router,
        ),
      ),
    );
    await tester.pumpAndSettle();
    return navigated;
  }

  group('LabApiClient threshold & health_summary', () {
    test('serializes health_summary and threshold_set routes cleanly', () async {
      final api = FakeLabApi()
        ..answerWith(<String, Map<String, dynamic>>{
          LabApiRoutes.inventoryHealthSummary: <String, dynamic>{
            'default_threshold': 0,
            'counts': <String, dynamic>{'ok': 5, 'low': 1, 'empty': 2, 'total': 8},
            'low_stock_items': <dynamic>[],
            'project_readiness': <dynamic>[],
          },
          LabApiRoutes.inventoryThresholdSet: <String, dynamic>{
            'scope': 'global',
            'default_threshold': 5,
            'threshold': 5,
          },
        });

      final summary = await api.client.inventoryHealthSummary();
      expect(summary['default_threshold'], 0);
      expect(api.countFor(LabApiRoutes.inventoryHealthSummary), 1);

      final setRes = await api.client.inventoryThresholdSet(
        scope: 'global',
        threshold: 5,
      );
      expect(setRes['threshold'], 5);
      expect(
        api.onlyParams(LabApiRoutes.inventoryThresholdSet),
        <String, dynamic>{'scope': 'global', 'threshold': 5},
      );
    });
  });

  group('StockOverviewScreen health & readiness UI', () {
    testWidgets(
      'renders health bar/chips, low-stock alerts, project readiness, and navigates on tap',
      (tester) async {
        final api = FakeLabApi()
          ..answerWith(
            baseOverviewResponses(
              healthSummary: <String, dynamic>{
                'default_threshold': 0,
                'counts': <String, dynamic>{
                  'ok': 18,
                  'low': 2,
                  'empty': 4,
                  'total': 24,
                },
                'low_stock_items': <dynamic>[
                  <String, dynamic>{
                    'product_template_id': 101,
                    'product_id': 201,
                    'item_key': 'lcsc:C25804',
                    'catalog_code': 'C25804',
                    'sn': 'LAB-000101',
                    'name': '贴片电阻 10kΩ 0603',
                    'available_qty': 3,
                    'on_hand_qty': 3,
                    'item_threshold': 10,
                    'effective_threshold': 10,
                    'primary_location_code': 'K000003',
                  },
                ],
                'project_readiness': <dynamic>[
                  <String, dynamic>{
                    'project_id': 42,
                    'name': 'FOC 驱动板 V2',
                    'planned_sets': 2,
                    'total_lines': 10,
                    'ready_lines': 9,
                    'shortage_lines': 1,
                    'readiness_ratio': 0.9,
                    'readiness_display': '90%',
                    'total_shortage': 4,
                  },
                  <String, dynamic>{
                    'project_id': 43,
                    'name': '空白测试板',
                    'planned_sets': 1,
                    'total_lines': 0,
                    'ready_lines': 0,
                    'shortage_lines': 0,
                    'readiness_ratio': null,
                    'readiness_display': '—',
                    'total_shortage': 0,
                  },
                ],
              },
            ),
          );
        final container = await makeAuthenticatedContainer(api);
        addTearDown(container.dispose);

        final navigated = await pumpOverview(tester, container);

        expect(find.text('库存健康'), findsOneWidget);
        expect(find.text('全局阈值 0'), findsOneWidget);
        expect(find.text('充足 18'), findsOneWidget);
        expect(find.text('偏低 2'), findsOneWidget);
        expect(find.text('缺货 4'), findsOneWidget);

        expect(find.text('低库存预警'), findsOneWidget);
        expect(find.text('1 项偏低'), findsOneWidget);
        expect(find.text('3 / 阈值 10'), findsOneWidget);

        expect(find.text('项目配套进度'), findsOneWidget);
        expect(find.text('FOC 驱动板 V2'), findsOneWidget);
        expect(find.text('90%'), findsOneWidget);
        expect(find.text('空白测试板'), findsOneWidget);
        expect(find.text('—'), findsWidgets);

        // Tap low-stock item -> opens item detail
        final itemFinder =
            find.byKey(const ValueKey('low-stock-item-lcsc:C25804'));
        await tester.ensureVisible(itemFinder);
        await tester.tap(itemFinder);
        await tester.pumpAndSettle();
        expect(navigated, contains('/catalog/item?item_key=lcsc%3AC25804'));

        // Back to overview, tap project readiness row -> opens /stock/projects/42
        await tester.pageBack();
        await tester.pumpAndSettle();
        final projFinder = find.byKey(const ValueKey('readiness-project-42'));
        await tester.ensureVisible(projFinder);
        await tester.tap(projFinder);
        await tester.pumpAndSettle();
        expect(navigated, contains('/stock/projects/42'));
      },
    );

    testWidgets(
      'shows honest empty copy when zero low-stock alerts with default threshold 0',
      (tester) async {
        final api = FakeLabApi()
          ..answerWith(
            baseOverviewResponses(
              healthSummary: <String, dynamic>{
                'default_threshold': 0,
                'counts': <String, dynamic>{
                  'ok': 20,
                  'low': 0,
                  'empty': 4,
                  'total': 24,
                },
                'low_stock_items': <dynamic>[],
                'project_readiness': <dynamic>[],
              },
            ),
          );
        final container = await makeAuthenticatedContainer(api);
        addTearDown(container.dispose);

        await pumpOverview(tester, container);

        expect(find.text('当前没有触发低库存预警的物料。'), findsOneWidget);
        expect(
          find.text('全局默认阈值为 0，仅在单件设置阈值后触发低库存预警。'),
          findsOneWidget,
        );
      },
    );

    testWidgets(
      'degrades gracefully with dash fallback when health_summary endpoint is missing',
      (tester) async {
        final responses = baseOverviewResponses();
        final api = FakeLabApi(
          onCall: (path, params) async {
            if (path == LabApiRoutes.inventoryHealthSummary) {
              throw const LabApiException(
                code: 'HTTP_404',
                message: 'Not Found',
              );
            }
            return responses[path]!;
          },
        );
        final container = await makeAuthenticatedContainer(api);
        addTearDown(container.dispose);

        await pumpOverview(tester, container);

        expect(find.text('当前库存'), findsOneWidget);
        expect(find.text('24'), findsWidgets);
        expect(find.text('充足 —'), findsOneWidget);
        expect(find.text('偏低 —'), findsOneWidget);
        expect(find.text('缺货 —'), findsOneWidget);
        expect(find.text('配套进度暂不可用（—）。'), findsOneWidget);
      },
    );
  });
}
