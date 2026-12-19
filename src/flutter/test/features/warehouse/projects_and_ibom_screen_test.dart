import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:lab_inventory_client/features/unified/models/inventory.dart';
import 'package:lab_inventory_client/features/unified/providers/project_providers.dart';
import 'package:lab_inventory_client/features/unified/providers/unified_providers.dart';
import 'package:lab_inventory_client/features/unified/widgets/warehouse_operations_sheet.dart';
import 'package:lab_inventory_client/features/warehouse/screens/inventory_manage_screen.dart';
import 'package:lab_inventory_client/features/warehouse/screens/project_detail_screen.dart';
import 'package:lab_inventory_client/features/warehouse/screens/projects_screen.dart';
import 'package:lab_inventory_client/providers/auth_provider.dart';
import 'package:lab_inventory_client/services/lab_api_client.dart';
import 'package:lab_inventory_client/widgets/lab_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../support/login_test_support.dart';
import '../unified/support/fake_lab_api.dart';

class _NoopProjectCacheWriter implements ProjectCacheWriter {
  @override
  void saveScopedJson(String cacheKey, Map<String, dynamic> data) {}
}

Map<String, dynamic> _projectDetailFixture({bool secondBoardHasIbom = false}) {
  return <String, dynamic>{
    'project': <String, dynamic>{
      'project_id': 5,
      'name': 'Robocon 底盘电控',
      'description': '主控 + 功率驱动双板',
      'owner_name': '张工',
      'planned_sets': 3,
      'bom_count': 2,
      'board_count': 2,
      'requisition_count': 1,
    },
    'boards': <dynamic>[
      <String, dynamic>{
        'board_id': 12,
        'project_id': 5,
        'name': 'MainBoard',
        'multiplier': 1,
        'has_ibom': true,
      },
      <String, dynamic>{
        'board_id': 13,
        'project_id': 5,
        'name': 'PowerBoard',
        'multiplier': 2,
        'has_ibom': secondBoardHasIbom,
      },
    ],
    'bom_versions': <dynamic>[
      <String, dynamic>{'bom_id': 1, 'version': 1, 'state': 'confirmed'},
    ],
    'requisitions_summary': <String, dynamic>{'total': 1},
  };
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues(<String, Object>{}));

  Future<ProviderContainer> makeAuthenticatedContainer(FakeLabApi api) async {
    final backend = InMemorySecretBackend();
    final gateway = FakeAuthGateway();
    final now = DateTime.utc(2026, 12, 17, 8, 0);
    final container = ProviderContainer(
      overrides: <Override>[
        secretBackendProvider.overrideWithValue(backend),
        authGatewayProvider.overrideWithValue(gateway),
        clockProvider.overrideWithValue(() => now),
        labApiProvider.overrideWithValue(api.client),
        projectCacheWriterProvider.overrideWithValue(_NoopProjectCacheWriter()),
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

  group('buildWebIbomUrl', () {
    test('builds the shared Web iBOM destination with board context', () {
      expect(
        buildWebIbomUrl(
          Uri.parse('https://lab.example'),
          projectId: 5,
          boardId: 12,
        ),
        'https://lab.example/lab/projects?project_id=5&board_id=12&ibom=1',
      );
    });

    test('strips an Odoo /web suffix and trailing slash', () {
      expect(
        buildWebIbomUrl(
          Uri.parse('https://lab.example/odoo/web/'),
          projectId: 5,
          boardId: 12,
        ),
        'https://lab.example/odoo/lab/projects?project_id=5&board_id=12&ibom=1',
      );
    });

    test('returns null when the server base is unknown or invalid', () {
      expect(buildWebIbomUrl(null, projectId: 5, boardId: 12), isNull);
      expect(
        buildWebIbomUrl(Uri.parse('not-a-url'), projectId: 5, boardId: 12),
        isNull,
      );
    });
  });

  group('ProjectsScreen & ProjectDetailScreen', () {
    testWidgets(
      'lists projects, searches, and shows board iBOM honest availability',
      (tester) async {
        final api = FakeLabApi(
          onCall: (path, params) async {
            switch (path) {
              case LabApiRoutes.projectsList:
                final q = (params['query'] ?? '').toString();
                final all = <Map<String, dynamic>>[
                  <String, dynamic>{
                    'project_id': 5,
                    'name': 'Robocon 底盘电控',
                    'description': '主控与驱动',
                    'owner_name': '张工',
                    'planned_sets': 3,
                    'board_count': 2,
                    'bom_count': 2,
                  },
                  <String, dynamic>{
                    'project_id': 6,
                    'name': '视觉云台板',
                    'description': 'IMU 采集',
                    'owner_name': '李工',
                    'planned_sets': 1,
                    'board_count': 1,
                    'bom_count': 0,
                  },
                ];
                final filtered = q.isEmpty
                    ? all
                    : all
                          .where((p) => p['name'].toString().contains(q))
                          .toList();
                return <String, dynamic>{
                  'projects': filtered,
                  'next_cursor': null,
                };
              case LabApiRoutes.projectsDetail:
                return _projectDetailFixture();
              case LabApiRoutes.projectsShortage:
                return <String, dynamic>{
                  'project_id': 5,
                  'project_name': 'Robocon 底盘电控',
                  'planned_sets': 3,
                  'missing_bom_boards': <String>[],
                  'total_shortage': 2,
                  'items': <dynamic>[
                    <String, dynamic>{
                      'item_key': 'lcsc:C25804',
                      'name': '贴片电阻 10kΩ',
                      'required_quantity': 10,
                      'issued_quantity': 8,
                      'shortage_quantity': 2,
                    },
                  ],
                };
              case LabApiRoutes.projectsOccupancy:
                return <String, dynamic>{
                  'project_id': 5,
                  'project_name': 'Robocon 底盘电控',
                  'planned_sets': 3,
                  'total_outstanding': 8,
                  'items': <dynamic>[
                    <String, dynamic>{
                      'item_key': 'lcsc:C25804',
                      'name': '贴片电阻 10kΩ',
                      'outstanding_quantity': 8,
                      'bags': <dynamic>[
                        <String, dynamic>{
                          'trace_code': 'LABB:000077',
                          'quantity': 8,
                        },
                      ],
                    },
                  ],
                };
              case LabApiRoutes.projectsAssetsList:
                return <String, dynamic>{
                  'project_id': 5,
                  'assets': <dynamic>[
                    <String, dynamic>{
                      'asset_id': 1,
                      'project_id': 5,
                      'name': 'MainBoard_SCH.pdf',
                      'kind': 'schematic',
                      'size': 20480,
                      'uploaded_by_name': '张工',
                    },
                  ],
                };
              default:
                throw StateError('Unexpected path $path');
            }
          },
        );

        final container = await makeAuthenticatedContainer(api);
        addTearDown(container.dispose);

        final router = GoRouter(
          initialLocation: '/projects',
          routes: <RouteBase>[
            GoRoute(
              path: '/projects',
              builder: (context, state) => const ProjectsScreen(),
            ),
            GoRoute(
              path: '/stock/projects/:id',
              builder: (context, state) => ProjectDetailScreen(
                projectId: int.parse(state.pathParameters['id']!),
              ),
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

        expect(find.text('Robocon 底盘电控'), findsOneWidget);
        expect(find.text('视觉云台板'), findsOneWidget);
        expect(find.text('计划 3 套'), findsOneWidget);

        // Search filters server-side.
        await tester.enterText(
          find.byKey(const ValueKey('projects-search')),
          'Robocon',
        );
        await tester.tap(find.byKey(const ValueKey('projects-search-submit')));
        await tester.pumpAndSettle();
        expect(find.text('Robocon 底盘电控'), findsOneWidget);
        expect(find.text('视觉云台板'), findsNothing);

        // Open project detail.
        await tester.tap(find.text('Robocon 底盘电控'));
        await tester.pumpAndSettle();

        // V5: Flutter no longer renders a second native 2D iBOM viewer; the
        // project page points at the single responsive Web iBOM instead.
        expect(find.text('打开 2D 交互式 BOM'), findsNothing);
        expect(find.text('在网页打开 iBOM（MainBoard）'), findsOneWidget);
        expect(find.byKey(const ValueKey('copy-web-ibom-url')), findsOneWidget);
        final webUrl = tester.widget<SelectableText>(
          find.byKey(const ValueKey('web-ibom-url')),
        );
        expect(webUrl.data, contains('project_id=5'));
        expect(webUrl.data, contains('board_id=12'));
        expect(webUrl.data, contains('ibom=1'));

        await tester.scrollUntilVisible(
          find.text('MainBoard_SCH.pdf'),
          200,
          scrollable: find.byType(Scrollable).first,
        );
        expect(find.text('MainBoard_SCH.pdf'), findsOneWidget);
        expect(find.textContaining('LABB:000077'), findsOneWidget);

        // Scroll back up to board chips and switch to PowerBoard (has_ibom == false).
        await tester.scrollUntilVisible(
          find.byKey(const ValueKey('board-chip-13')),
          -200,
          scrollable: find.byType(Scrollable).first,
        );
        await tester.tap(find.byKey(const ValueKey('board-chip-13')));
        await tester.pumpAndSettle();

        expect(find.text('在网页打开 iBOM（暂无板图）'), findsOneWidget);
        expect(find.byKey(const ValueKey('web-ibom-url')), findsNothing);
        expect(find.textContaining('has_ibom=false'), findsOneWidget);
        expect(tester.takeException(), isNull);
      },
    );
  });

  group('Stale picking subtitle cleanup', () {
    testWidgets(
      'InventoryManageScreen & WarehouseOperationsSheet show updated picking subtitle',
      (tester) async {
        final api = FakeLabApi(
          onCall: (path, params) async => <String, dynamic>{
            'permissions': <String, dynamic>{},
          },
        );
        final container = await makeAuthenticatedContainer(api);
        addTearDown(container.dispose);

        await tester.pumpWidget(
          UncontrolledProviderScope(
            container: container,
            child: MaterialApp(
              theme: LabTheme.dark,
              home: const InventoryManageScreen(),
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.text('按拣货单 / 袋码定位与出库'), findsOneWidget);
        expect(find.textContaining('服务端接口待接入'), findsNothing);

        await tester.pumpWidget(
          MaterialApp(
            theme: LabTheme.dark,
            home: Scaffold(
              body: WarehouseOperationsSheet(
                permissions: InventoryPermissions.unknown,
                onOpen: (_) {},
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.text('按拣货单 / 袋码定位与出库'), findsOneWidget);
        expect(find.textContaining('服务端接口待接入'), findsNothing);
        // V5: 领料 moved to the unified scan + quick issue flow.
        expect(find.text('领料'), findsNothing);
      },
    );
  });
}
