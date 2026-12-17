import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:lab_inventory_client/features/unified/models/ibom.dart';
import 'package:lab_inventory_client/features/unified/models/inventory.dart';
import 'package:lab_inventory_client/features/unified/providers/project_providers.dart';
import 'package:lab_inventory_client/features/unified/providers/unified_providers.dart';
import 'package:lab_inventory_client/features/unified/services/asset_cache.dart';
import 'package:lab_inventory_client/features/unified/widgets/warehouse_operations_sheet.dart';
import 'package:lab_inventory_client/features/warehouse/screens/ibom_viewer_screen.dart';
import 'package:lab_inventory_client/features/warehouse/screens/inventory_manage_screen.dart';
import 'package:lab_inventory_client/features/warehouse/screens/project_detail_screen.dart';
import 'package:lab_inventory_client/features/warehouse/screens/projects_screen.dart';
import 'package:lab_inventory_client/features/warehouse/widgets/ibom_canvas.dart';
import 'package:lab_inventory_client/models/lab_api_exception.dart';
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

/// Pure in-memory [AssetCacheStore] for `fakeAsync` widget tests (avoids disk
/// I/O hanging inside `testWidgets`).
class _MemoryAssetCacheStore extends AssetCacheStore {
  _MemoryAssetCacheStore({
    required super.scopeKey,
    required super.persistBusinessData,
  }) : super(resolveDirectory: () async => Directory.systemTemp);

  final Map<String, ({Map<String, dynamic> data, DateTime? savedAt})> _store =
      <String, ({Map<String, dynamic> data, DateTime? savedAt})>{};

  @override
  Future<void> saveScopedJson(
    String cacheKey,
    Map<String, dynamic> data,
  ) async {
    if (memoryOnly || !canPersistScoped) return;
    _store['$scopeKey:$cacheKey'] = (
      data: Map<String, dynamic>.of(data),
      savedAt: DateTime.now(),
    );
  }

  @override
  Future<({Map<String, dynamic> data, DateTime? savedAt})?> readScopedJson(
    String cacheKey,
  ) async {
    if (memoryOnly || !canPersistScoped) return null;
    return _store['$scopeKey:$cacheKey'];
  }
}

Map<String, dynamic> _ibomResponseFixture() {
  return <String, dynamic>{
    'board_id': 12,
    'project_id': 5,
    'board_name': 'MainBoard',
    'has_ibom': true,
    'ibom_sha256': 'sha-v1-1234',
    'ibom_updated_at': '2026-12-17 08:00:00',
    'ibom_json': <String, dynamic>{
      'schema_version': 1,
      'unit': 'mm',
      'y_up': true,
      'bounds': <String, dynamic>{
        'min_x': 0.0,
        'min_y': 0.0,
        'max_x': 80.0,
        'max_y': 50.0,
      },
      'outline': <dynamic>[
        <dynamic>[
          <double>[0.0, 0.0],
          <double>[80.0, 0.0],
          <double>[80.0, 50.0],
          <double>[0.0, 50.0],
        ],
      ],
      'components': <dynamic>[
        <String, dynamic>{
          'designator': 'R1',
          'layer': 'top',
          'x': 20.0,
          'y': 25.0,
          'rotation': 0.0,
          'footprint': 'R0603',
          'value': '10k',
          'lcsc_code': 'C25804',
          'pads': <dynamic>[
            <String, dynamic>{
              'x': 20.0,
              'y': 25.0,
              'width': 4.0,
              'height': 4.0,
              'shape': 'rect',
              'rotation': 0.0,
              'layer': 'top',
              'hole': 0.0,
            },
          ],
        },
        <String, dynamic>{
          'designator': 'C1',
          'layer': 'bottom',
          'x': 60.0,
          'y': 25.0,
          'rotation': 0.0,
          'footprint': 'C0603',
          'value': '100nF',
          'lcsc_code': 'C14663',
          'pads': <dynamic>[
            <String, dynamic>{
              'x': 60.0,
              'y': 25.0,
              'width': 4.0,
              'height': 4.0,
              'shape': 'rect',
              'rotation': 0.0,
              'layer': 'bottom',
              'hole': 0.0,
            },
          ],
        },
      ],
    },
    'stock_index': <String, dynamic>{
      'C25804': <String, dynamic>{
        'item_key': 'lcsc:C25804',
        'name': '贴片电阻 10kΩ 0603',
        'available_qty': 120,
        'on_hand_qty': 150,
        'primary_location_code': 'A-01-01',
        'primary_location_name': 'A1-1 货架',
        'occupied_qty': 8,
        'shortage_qty': 2,
        'bags': <dynamic>[
          <String, dynamic>{
            'bag_id': 77,
            'trace_code': 'LABB:000077',
            'location_code': 'A-01-01',
            'quantity': 120,
            'available_quantity': 120,
          },
        ],
      },
      'C14663': <String, dynamic>{
        'item_key': 'lcsc:C14663',
        'name': '贴片电容 100nF 0603',
        'available_qty': 300,
        'on_hand_qty': 300,
        'primary_location_code': 'B-02-01',
        'primary_location_name': 'B2-1 货架',
        'occupied_qty': 4,
        'shortage_qty': 0,
        'bags': <dynamic>[],
      },
    },
  };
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

  Future<ProviderContainer> makeAuthenticatedContainer(
    FakeLabApi api, {
    Directory? cacheDir,
    bool disableCacheWrite = true,
    DateTime? clockNow,
    DateTime? lastLoginAt,
  }) async {
    final backend = InMemorySecretBackend();
    final gateway = FakeAuthGateway();
    final now = clockNow ?? DateTime.utc(2026, 12, 17, 8, 0);
    final container = ProviderContainer(
      overrides: <Override>[
        secretBackendProvider.overrideWithValue(backend),
        authGatewayProvider.overrideWithValue(gateway),
        clockProvider.overrideWithValue(() => now),
        labApiProvider.overrideWithValue(api.client),
        if (cacheDir != null)
          assetCacheDirectoryProvider.overrideWithValue(() async => cacheDir),
        if (disableCacheWrite)
          projectCacheWriterProvider.overrideWithValue(
            _NoopProjectCacheWriter(),
          ),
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
    if (lastLoginAt != null) {
      final current = container.read(authProvider);
      final saved = current.savedAccount;
      if (saved != null) {
        // Re-create container or update state with older lastSuccessfulLoginAt
        // via LoginMemoryStore isn't exposed directly; test freshness via
        // clock advancement!
      }
    }
    return container;
  }

  group('ProjectsScreen & ProjectDetailScreen', () {
    testWidgets('lists projects, searches, and shows board iBOM honest availability', (
      tester,
    ) async {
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

      expect(find.text('打开 2D 交互式 BOM（MainBoard）'), findsOneWidget);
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

      expect(find.text('打开 2D 交互式 BOM（暂无板图）'), findsOneWidget);
      expect(find.textContaining('has_ibom=false'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  });

  group('IbomViewerScreen', () {
    testWidgets('supports layer toggle, bi-directional selection, and local progress persistence', (
      tester,
    ) async {
      tester.view.devicePixelRatio = 1.0;
      tester.view.physicalSize = const Size(1200, 800);
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final api = FakeLabApi(
        onCall: (path, params) async {
          if (path == LabApiRoutes.projectsBoardIbomGet) {
            return _ibomResponseFixture();
          }
          if (path == LabApiRoutes.inventoryBootstrap) {
            return <String, dynamic>{
              'permissions': <String, dynamic>{'can_issue': true},
            };
          }
          throw StateError('Unexpected write or unknown call: $path');
        },
      );

      final container = await makeAuthenticatedContainer(api);
      addTearDown(container.dispose);

      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: MaterialApp(
            theme: LabTheme.dark,
            home: const IbomViewerScreen(
              projectId: 5,
              boardId: 12,
              boardName: 'MainBoard',
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      // Canvas and BOM rows rendered.
      expect(find.byType(IbomCanvas), findsOneWidget);
      expect(find.text('10k · R0603'), findsOneWidget);
      expect(find.text('100nF · C0603'), findsOneWidget);
      expect(find.text('缺 2'), findsOneWidget);

      // Tap BOM group row -> selects C25804, shows stock details & action pills.
      await tester.tap(find.text('10k · R0603'));
      await tester.pumpAndSettle();

      expect(find.text('120'), findsOneWidget); // availableQty
      expect(find.text('A-01-01 (A1-1 货架)'), findsOneWidget);
      expect(find.textContaining('LABB:000077'), findsOneWidget);
      expect(find.byKey(const ValueKey('ibom-open-detail')), findsOneWidget);
      expect(find.byKey(const ValueKey('ibom-open-pick')), findsOneWidget);
      expect(find.byKey(const ValueKey('ibom-open-issue')), findsOneWidget);

      // Toggle local soldering progress -> persists to SharedPreferences without API write.
      await tester.tap(find.byKey(const ValueKey('ibom-toggle-soldered')));
      await tester.pumpAndSettle();

      expect(find.text('已焊 1/2 · 2 组'), findsOneWidget);
      final prefs = await SharedPreferences.getInstance();
      final stored = prefs.getString('ibom_progress.v1:5:12:sha-v1-1234');
      expect(stored, isNotNull);
      expect(stored, contains('R1'));

      // Layer toggle to Bottom mirrored -> tap C1 pad on canvas!
      await tester.tap(find.byKey(const ValueKey('ibom-layer-bottom')));
      await tester.pumpAndSettle();

      // Tapping C1 at mirrored board coordinates (60, 25) on canvas.
      final canvasFinder = find.byKey(const ValueKey('ibom-canvas'));
      final canvasRect = tester.getRect(canvasFinder);
      final mirroredTransform = IbomViewportTransform.fit(
        bounds: const IbomBounds(minX: 0, minY: 0, maxX: 80, maxY: 50),
        canvasSize: canvasRect.size,
        yUp: true,
        mirrorHorizontal: true,
      );
      final c1ScreenOffset = mirroredTransform.boardToScreen(60.0, 25.0);
      await tester.tapAt(canvasRect.topLeft + c1ScreenOffset);
      await tester.pumpAndSettle();

      // Detail card updated to C1 (100nF)!
      expect(find.text('B-02-01 (B2-1 货架)'), findsOneWidget);
      expect(find.text('300'), findsOneWidget);

      // Verify >=44px tap targets on toolbar & action pills.
      expect(
        tester.getSize(find.byKey(const ValueKey('ibom-layer-top'))).height,
        greaterThanOrEqualTo(44),
      );
      expect(
        tester.getSize(find.byKey(const ValueKey('ibom-open-issue'))).height,
        greaterThanOrEqualTo(44),
      );

      // Never wrote to server stock/inventory endpoints.
      expect(api.countFor(LabApiRoutes.inventoryIssue), 0);
      expect(api.countFor(LabApiRoutes.picksConfirm), 0);
    });

    test('persists iBOM snapshot on disk within 10-day window and refuses expired session', () async {
      final tempDir = await Directory.systemTemp.createTemp('lc_ibom_cache_');
      addTearDown(() async {
        if (tempDir.existsSync()) await tempDir.delete(recursive: true);
      });

      var failNetwork = false;
      final api = FakeLabApi(
        onCall: (path, params) async {
          if (path == LabApiRoutes.projectsBoardIbomGet) {
            if (failNetwork) {
              throw const LabApiException(
                code: 'NETWORK_ERROR',
                message: '无法连接服务器',
              );
            }
            return _ibomResponseFixture();
          }
          throw StateError('Unexpected call $path');
        },
      );

      // 1. Online load persists snapshot to disk.
      final container1 = await makeAuthenticatedContainer(
        api,
        cacheDir: tempDir,
        disableCacheWrite: false,
        clockNow: DateTime.utc(2026, 12, 17, 8, 0),
      );
      final live = await container1.read(
        boardIbomProvider((projectId: 5, boardId: 12)).future,
      );
      expect(live.fromCache, isFalse);
      await Future<void>.delayed(const Duration(milliseconds: 80));
      container1.dispose();

      // 2. Offline load within 10 days reads disk snapshot.
      failNetwork = true;
      final container2 = await makeAuthenticatedContainer(
        api,
        cacheDir: tempDir,
        disableCacheWrite: false,
        clockNow: DateTime.utc(2026, 12, 20, 8, 0),
      );
      addTearDown(container2.dispose);
      final offline = await container2.read(
        boardIbomProvider((projectId: 5, boardId: 12)).future,
      );
      expect(offline.fromCache, isTrue);
      expect(offline.board.boardName, 'MainBoard');

      // 3. Past 10-day re-auth window: offline cache is refused with SESSION_EXPIRED.
      var now = DateTime.utc(2026, 12, 17, 8, 0);
      final container3 = ProviderContainer(
        overrides: <Override>[
          secretBackendProvider.overrideWithValue(InMemorySecretBackend()),
          authGatewayProvider.overrideWithValue(FakeAuthGateway()),
          clockProvider.overrideWithValue(() => now),
          labApiProvider.overrideWithValue(api.client),
          assetCacheDirectoryProvider.overrideWithValue(() async => tempDir),
        ],
      );
      addTearDown(container3.dispose);
      await container3
          .read(authProvider.notifier)
          .login(
            baseUrl: 'https://example.invalid',
            database: 'fixture',
            login: 'engineer',
            password: 'pw',
            rememberLogin: true,
          );
      now = DateTime.utc(2026, 12, 27, 8, 0);
      await expectLater(
        container3.read(boardIbomProvider((projectId: 5, boardId: 12)).future),
        throwsA(
          isA<LabApiException>().having((e) => e.code, 'code', 'SESSION_EXPIRED'),
        ),
      );
    });

    testWidgets('shows offline read-only banner and disables write buttons when cached', (
      tester,
    ) async {
      var failNetwork = false;
      final api = FakeLabApi(
        onCall: (path, params) async {
          if (path == LabApiRoutes.inventoryBootstrap) {
            return <String, dynamic>{
              'permissions': <String, dynamic>{'can_issue': true},
            };
          }
          if (path == LabApiRoutes.projectsBoardIbomGet) {
            if (failNetwork) {
              throw const LabApiException(
                code: 'NETWORK_ERROR',
                message: '无法连接服务器',
              );
            }
            return _ibomResponseFixture();
          }
          throw StateError('Unexpected call $path');
        },
      );

      final memoryCache = _MemoryAssetCacheStore(
        scopeKey: 'test-scope',
        persistBusinessData: true,
      );

      final container = ProviderContainer(
        overrides: <Override>[
          secretBackendProvider.overrideWithValue(InMemorySecretBackend()),
          authGatewayProvider.overrideWithValue(FakeAuthGateway()),
          clockProvider.overrideWithValue(() => DateTime.utc(2026, 12, 17, 8)),
          labApiProvider.overrideWithValue(api.client),
          assetCacheProvider.overrideWithValue(memoryCache),
        ],
      );
      addTearDown(container.dispose);
      await container
          .read(authProvider.notifier)
          .login(
            baseUrl: 'https://example.invalid',
            database: 'fixture',
            login: 'engineer',
            password: 'pw',
            rememberLogin: true,
          );

      // Seed cache via online read, then go offline.
      await container.read(boardIbomProvider((projectId: 5, boardId: 12)).future);
      failNetwork = true;
      container.invalidate(boardIbomProvider((projectId: 5, boardId: 12)));

      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: MaterialApp(
            theme: LabTheme.dark,
            home: const IbomViewerScreen(
              projectId: 5,
              boardId: 12,
              boardName: 'MainBoard',
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.textContaining('离线只读模式'), findsOneWidget);
      await tester.tap(find.text('10k · R0603'));
      await tester.pumpAndSettle();

      final pickInk = tester.widget<InkWell>(
        find.descendant(
          of: find.byKey(const ValueKey('ibom-open-pick')),
          matching: find.byType(InkWell),
        ),
      );
      final issueInk = tester.widget<InkWell>(
        find.descendant(
          of: find.byKey(const ValueKey('ibom-open-issue')),
          matching: find.byType(InkWell),
        ),
      );
      expect(pickInk.onTap, isNull);
      expect(issueInk.onTap, isNull);
    });

    testWidgets('renders cleanly at 390px phone viewport without overflow', (
      tester,
    ) async {
      tester.view.devicePixelRatio = 1.0;
      tester.view.physicalSize = const Size(390, 760);
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final api = FakeLabApi(
        onCall: (path, params) async {
          if (path == LabApiRoutes.projectsBoardIbomGet) {
            return _ibomResponseFixture();
          }
          return <String, dynamic>{};
        },
      );
      final container = await makeAuthenticatedContainer(api);
      addTearDown(container.dispose);

      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: MaterialApp(
            theme: LabTheme.light,
            home: const IbomViewerScreen(
              projectId: 5,
              boardId: 12,
              boardName: 'MainBoard',
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('收起 2D 板图'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  });

  group('Stale picking subtitle cleanup', () {
    testWidgets('InventoryManageScreen & WarehouseOperationsSheet show updated picking subtitle', (
      tester,
    ) async {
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
    });
  });
}
