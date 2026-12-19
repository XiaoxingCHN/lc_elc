import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:lab_inventory_client/features/unified/providers/inventory_providers.dart';
import 'package:lab_inventory_client/features/unified/providers/unified_providers.dart';
import 'package:lab_inventory_client/features/unified/screens/return_screen.dart';
import 'package:lab_inventory_client/features/unified/screens/unified_scan_screen.dart';
import 'package:lab_inventory_client/features/unified/unified_routes.dart';
import 'package:lab_inventory_client/features/warehouse/models/workbench_summary.dart';
import 'package:lab_inventory_client/features/warehouse/screens/stock_overview_screen.dart';
import 'package:lab_inventory_client/features/warehouse/warehouse_routes.dart';
import 'package:lab_inventory_client/features/warehouse/widgets/workbench_todos_panel.dart';
import 'package:lab_inventory_client/models/lab_api_exception.dart';
import 'package:lab_inventory_client/providers/auth_provider.dart';
import 'package:lab_inventory_client/services/lab_api_client.dart';
import 'package:lab_inventory_client/widgets/lab_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../support/login_test_support.dart';
import '../unified/support/fake_lab_api.dart';

Map<String, dynamic> _workbenchFixture() {
  return <String, dynamic>{
    'as_of': '2026-12-18 10:00:00',
    'stats': <String, dynamic>{'todo_total': 1},
    'todos': <dynamic>[
      <String, dynamic>{
        'domain': 'pick_orders',
        'code': 'pick_orders',
        'title': '待拣货',
        'count': 2,
        'items': <dynamic>[
          <String, dynamic>{
            'entity_type': 'pick_order',
            'entity_id': 31,
            'title': 'PICK-001 · Robocon 底盘电控',
            'status': 'reserved',
            'status_label': '已预留',
            'blocked_reason': null,
            'owner': <String, dynamic>{'id': 7, 'name': '张工'},
            'next_action': <String, dynamic>{
              'code': 'pick',
              'label': '开始拣货',
              'target': 'client',
              'deep_link': '/pick?code=LABB%3A000077',
              'enabled': true,
              'reason': null,
            },
            'capabilities': <String, dynamic>{'can_pick': true},
          },
        ],
        'has_more': false,
        'next_cursor': null,
      },
    ],
  };
}

Map<String, dynamic> _bagResolveFixture({bool allowed = true}) {
  return <String, dynamic>{
    'kind': 'bag',
    'raw': 'LABB:000077',
    'item_key': 'lcsc:C25804',
    'bag': <String, dynamic>{
      'id': 77,
      'trace_code': 'LABB:000077',
      'item_key': 'lcsc:C25804',
      'item_name': '贴片电阻 10kΩ 0603',
      'quantity': 100,
      'available_quantity': 92,
      'location_id': 9,
      'location_code': 'K000003',
      'location_name': 'R03',
    },
    'detail': <String, dynamic>{
      'entity_type': 'bag',
      'bag_id': 77,
      'trace_code': 'LABB:000077',
      'item_key': 'lcsc:C25804',
      'name': '贴片电阻 10kΩ 0603',
      'catalog_code': 'C25804',
      'mpn': 'RC0603FR-0710KL',
      'package': '0603',
      'on_hand_quantity': 100,
      'available_quantity': 92,
      'reserved_quantity': 8,
      'location': <String, dynamic>{
        'id': 9,
        'code': 'K000003',
        'path': 'Lab/R03',
      },
      'projects': <dynamic>[
        <String, dynamic>{'project_id': 5, 'name': 'Robocon 底盘电控'},
      ],
      'outstanding_issues': <dynamic>[
        <String, dynamic>{
          'issue_line_id': 21,
          'issue_id': 900,
          'bag_id': 77,
          'trace_code': 'LABB:000077',
          'item_key': 'lcsc:C25804',
          'item_name': '贴片电阻 10kΩ 0603',
          'quantity': 10,
          'returned_quantity': 0,
          'outstanding_quantity': 4,
          'borrower_name': '张工',
          'project': 'Robocon 底盘电控',
        },
      ],
      'outstanding_total': 1,
      'outstanding_issues_has_more': false,
    },
    'capabilities': <String, dynamic>{
      'can_view': true,
      'can_issue': allowed,
      'can_return': allowed,
      'can_issue_for_others': false,
      'can_manage_bag': false,
    },
    'capability_reasons': <String, dynamic>{
      'issue': allowed
          ? null
          : <String, dynamic>{
              'code': 'FORBIDDEN',
              'message': '当前账号没有领料权限，请联系库存管理员开通',
            },
      'return': allowed
          ? null
          : <String, dynamic>{
              'code': 'NO_OUTSTANDING_ISSUE',
              'message': '没有可归还的未归还领用记录',
            },
    },
  };
}

Map<String, dynamic> _bootstrapFixture() {
  return <String, dynamic>{
    'locations': <dynamic>[
      <String, dynamic>{
        'id': 9,
        'code': 'K000003',
        'name': 'R03',
        'path': 'Lab/R03',
      },
    ],
    'borrowers': <dynamic>[
      <String, dynamic>{
        'id': 7,
        'name': '张工',
        'login': 'zhang',
        'is_self': true,
      },
      <String, dynamic>{'id': 8, 'name': '李工', 'login': 'li'},
    ],
    'permissions': <String, dynamic>{
      'can_issue': true,
      'can_return': true,
      'can_receipt': true,
      'uid': 7,
      'self_borrower_id': 7,
    },
    'inventory_revision': 'rev-1',
  };
}

Map<String, dynamic> _multiBagMaterialFixture() {
  Map<String, dynamic> bag(int id, String traceCode, double quantity) {
    return <String, dynamic>{
      'id': id,
      'trace_code': traceCode,
      'item_key': 'lcsc:C25804',
      'item_name': '贴片电阻 10kΩ 0603',
      'quantity': quantity,
      'available_quantity': quantity,
      'location_id': 9,
      'location_code': 'K000003',
      'location_name': 'R03',
    };
  }

  return <String, dynamic>{
    'kind': 'catalog',
    'raw': 'C25804',
    'item_key': 'lcsc:C25804',
    'material': <String, dynamic>{
      'name': '贴片电阻 10kΩ 0603',
      'catalog_code': 'C25804',
    },
    'detail': <String, dynamic>{
      'entity_type': 'material',
      'item_key': 'lcsc:C25804',
      'name': '贴片电阻 10kΩ 0603',
      'catalog_code': 'C25804',
      'on_hand_quantity': 130,
      'available_quantity': 130,
      'bag_count': 2,
      'bags_total': 2,
      'unique_bag': null,
      'bags': <dynamic>[
        bag(77, 'LABB:000077', 100),
        bag(78, 'LABB:000078', 30),
      ],
      'outstanding_issues': <dynamic>[],
      'outstanding_total': 0,
      'outstanding_issues_has_more': false,
    },
    'capabilities': <String, dynamic>{
      'can_view': true,
      'can_issue': false,
      'can_return': false,
      'can_issue_for_others': false,
      'can_manage_bag': false,
    },
    'capability_reasons': <String, dynamic>{
      'issue': <String, dynamic>{
        'code': 'MULTIPLE_BAGS',
        'message': '该物料有多个在库实物袋，请选择具体袋后再领用',
      },
      'return': null,
    },
  };
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues(<String, Object>{}));

  Future<ProviderContainer> makeAuthenticatedContainer(FakeLabApi api) async {
    final container = ProviderContainer(
      overrides: <Override>[
        secretBackendProvider.overrideWithValue(InMemorySecretBackend()),
        authGatewayProvider.overrideWithValue(FakeAuthGateway()),
        clockProvider.overrideWithValue(() => DateTime.utc(2026, 12, 18, 9)),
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

  group('WorkbenchSummary model', () {
    test('parses as_of, stats, grouped todos, owner and next action', () {
      final summary = WorkbenchSummary.fromJson(_workbenchFixture());

      expect(summary.available, isTrue);
      expect(summary.asOf, '2026-12-18 10:00:00');
      expect(summary.stats['todo_total'], 1);
      expect(summary.todos, hasLength(1));

      final todo = summary.todos.single;
      expect(todo.domain, 'pick_orders');
      expect(todo.code, 'pick_orders');
      expect(todo.title, '待拣货');
      expect(todo.count, 2);
      expect(todo.hasMore, isFalse);
      expect(todo.items, hasLength(1));

      final item = todo.items.single;
      expect(item.entityType, 'pick_order');
      expect(item.entityId, '31');
      expect(item.title, 'PICK-001 · Robocon 底盘电控');
      expect(item.statusLabel, '已预留');
      expect(item.owner, '张工');
      expect(item.blockedReason, isNull);
      expect(item.nextAction?.code, 'pick');
      expect(item.nextAction?.label, '开始拣货');
      expect(item.nextAction?.target, 'client');
      expect(item.nextAction?.enabled, isTrue);
      expect(item.nextAction?.deepLink, '/pick?code=LABB%3A000077');
      expect(item.capabilities['can_pick'], isTrue);
    });

    test('drops empty todo groups and parses blocked reasons', () {
      final summary = WorkbenchSummary.fromJson(<String, dynamic>{
        'as_of': '2026-12-18 10:00:00',
        'todos': <dynamic>[
          <String, dynamic>{
            'domain': 'empty',
            'code': 'empty',
            'title': '空组',
            'count': 0,
            'items': <dynamic>[],
          },
          <String, dynamic>{
            'domain': 'receipt',
            'code': 'pending_receipts',
            'title': '待入库 / 待上架',
            'count': 1,
            'items': <dynamic>[
              <String, dynamic>{
                'entity_type': 'pending_receipt',
                'entity_id': 12,
                'title': 'LABB:000012 · 贴片电阻',
                'status': 'pending',
                'status_label': '待入库',
                'blocked_reason': <String, dynamic>{
                  'code': 'NOT_OWNER',
                  'message': '只有制袋人可以处理该待入库袋',
                },
                'owner': <String, dynamic>{'id': 8, 'name': '李工'},
                'next_action': <String, dynamic>{
                  'code': 'record_pending',
                  'label': '确认录入',
                  'target': 'web',
                  'deep_link': '/lab/receipts?pending_id=12',
                  'enabled': false,
                  'reason': <String, dynamic>{
                    'code': 'NOT_OWNER',
                    'message': '只有制袋人可以处理该待入库袋',
                  },
                },
              },
            ],
          },
        ],
      });

      expect(summary.todos.map((t) => t.code), <String>['pending_receipts']);
      final item = summary.todos.single.items.single;
      expect(item.blockedReason?.code, 'NOT_OWNER');
      expect(item.blockedReason?.message, '只有制袋人可以处理该待入库袋');
      expect(item.nextAction?.enabled, isFalse);
      expect(item.nextAction?.reason?.message, '只有制袋人可以处理该待入库袋');
    });
  });

  group('workbenchDeepLinkToRoute', () {
    test('maps server deep links onto existing Flutter routes', () {
      expect(
        workbenchDeepLinkToRoute('/scan?raw=LABB%3A000077'),
        UnifiedRoutes.scanWith('LABB:000077'),
      );
      expect(workbenchDeepLinkToRoute('/scan'), UnifiedRoutes.scan);
      expect(
        workbenchDeepLinkToRoute('/pick?code=LABB%3A000077'),
        '/pick?code=LABB%3A000077',
      );
      expect(
        workbenchDeepLinkToRoute('/lab/projects?project_id=5'),
        WarehouseRoutes.projectDetail(5),
      );
      expect(
        workbenchDeepLinkToRoute('/lab/receipts?pending_id=12'),
        UnifiedRoutes.pendingReceipt,
      );
      expect(
        workbenchDeepLinkToRoute('/lab/return'),
        UnifiedRoutes.returnGoods,
      );
      expect(
        workbenchDeepLinkToRoute('/lab/return?issue_line_id=21'),
        '/return?issue_line_id=21',
      );
      expect(
        workbenchDeepLinkToRoute('/lab/return?issue_id=900'),
        '/return?issue_id=900',
      );
      expect(
        workbenchDeepLinkToRoute('/lab?item_key=lcsc%3AC25804'),
        UnifiedRoutes.itemDetail('lcsc:C25804'),
      );
    });

    test('returns null for Web-only or unknown destinations', () {
      expect(
        workbenchDeepLinkToRoute(
          '/lab/requisitions?tab=pending&requisition_id=3',
        ),
        isNull,
      );
      expect(workbenchDeepLinkToRoute('/lab/bags?abnormal=1'), isNull);
      expect(workbenchDeepLinkToRoute(''), isNull);
      expect(workbenchDeepLinkToRoute('not a link'), isNull);
    });
  });

  group('StockOverviewScreen workbench', () {
    Map<String, Map<String, dynamic>> baseResponses() {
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
              'id': 9,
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
        LabApiRoutes.inventoryHealthSummary: <String, dynamic>{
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
        LabApiRoutes.inventoryBootstrap: <String, dynamic>{
          'permissions': <String, dynamic>{'uid': 7},
        },
      };
    }

    Future<List<String>> pumpOverview(
      WidgetTester tester,
      ProviderContainer container,
    ) async {
      tester.view.devicePixelRatio = 1.0;
      tester.view.physicalSize = const Size(412, 1100);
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
            path: UnifiedRoutes.scan,
            builder: (context, state) {
              final target = state.uri.toString();
              navigated.add(target);
              return Scaffold(
                appBar: AppBar(title: const Text('统一扫码页')),
                body: Text('统一扫码页:$target'),
              );
            },
          ),
          GoRoute(
            path: UnifiedRoutes.picking,
            builder: (context, state) {
              final target = state.uri.toString();
              navigated.add(target);
              return Scaffold(
                appBar: AppBar(title: const Text('货架拣货页')),
                body: Text('货架拣货页:$target'),
              );
            },
          ),
          GoRoute(
            path: WarehouseRoutes.catalog,
            builder: (context, state) => const Scaffold(body: Text('器件库页')),
          ),
        ],
      );
      addTearDown(router.dispose);

      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: MaterialApp.router(theme: LabTheme.dark, routerConfig: router),
        ),
      );
      await tester.pumpAndSettle();
      return navigated;
    }

    testWidgets('shows role todos and opens server next actions', (
      tester,
    ) async {
      final responses = baseResponses()
        ..[LabApiRoutes.workbenchSummary] = _workbenchFixture();
      final api = FakeLabApi()..answerWith(responses);
      final container = await makeAuthenticatedContainer(api);
      addTearDown(container.dispose);

      final navigated = await pumpOverview(tester, container);

      expect(find.byKey(const ValueKey('workbench-scan-card')), findsOneWidget);
      expect(find.byKey(const ValueKey('unified-scan-button')), findsOneWidget);
      expect(
        find.byKey(const ValueKey('workbench-todos-card')),
        findsOneWidget,
      );
      expect(
        find.byKey(const ValueKey('workbench-todo-pick_orders')),
        findsOneWidget,
      );
      expect(find.text('待拣货'), findsOneWidget);
      expect(find.text('2 项'), findsOneWidget);
      expect(find.text('PICK-001 · Robocon 底盘电控'), findsOneWidget);
      expect(find.textContaining('已预留'), findsOneWidget);
      expect(find.textContaining('负责人 张工'), findsOneWidget);
      expect(find.text('开始拣货'), findsOneWidget);
      // Stock summary below is still present.
      expect(find.text('当前库存'), findsOneWidget);

      final todoItem = find.byKey(
        const ValueKey('workbench-item-pick_order-31'),
      );
      await tester.ensureVisible(todoItem);
      await tester.tap(todoItem);
      await tester.pumpAndSettle();
      expect(navigated, contains('/pick?code=LABB%3A000077'));

      await tester.pageBack();
      await tester.pumpAndSettle();

      final scanButton = find.byKey(const ValueKey('unified-scan-button'));
      await tester.scrollUntilVisible(
        scanButton,
        -200,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.tap(scanButton);
      await tester.pumpAndSettle();
      expect(navigated, contains('/scan'));
    });

    testWidgets(
      'degrades honestly when the workbench endpoint is missing or fails',
      (tester) async {
        final responses = baseResponses();
        final api = FakeLabApi(
          onCall: (path, params) async {
            if (path == LabApiRoutes.workbenchSummary) {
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

        expect(
          find.byKey(const ValueKey('workbench-unavailable')),
          findsOneWidget,
        );
        expect(find.textContaining('工作台待办暂不可用'), findsOneWidget);
        expect(find.textContaining('下方仍显示库存摘要'), findsOneWidget);
        expect(find.text('当前库存'), findsOneWidget);
        expect(find.text('器件种类'), findsOneWidget);
        // No fabricated todo rows.
        expect(find.byKey(const ValueKey('workbench-empty')), findsNothing);
        expect(find.text('开始拣货'), findsNothing);
      },
    );

    testWidgets('renders the legacy-server notice without inventing tasks', (
      tester,
    ) async {
      final responses = baseResponses()
        ..[LabApiRoutes.workbenchSummary] = <String, dynamic>{
          'as_of': '2026-12-18 10:00:00',
          'stats': <String, dynamic>{},
          'todos': <dynamic>[],
        };
      final api = FakeLabApi()..answerWith(responses);
      final container = await makeAuthenticatedContainer(api);
      addTearDown(container.dispose);

      await pumpOverview(tester, container);

      // A successful but empty payload is a genuine "nothing to do", not a
      // fabricated task list nor a fake downgrade.
      expect(find.byKey(const ValueKey('workbench-empty')), findsOneWidget);
      expect(find.text('当前没有待处理事项。'), findsOneWidget);
      expect(
        find.byKey(const ValueKey('workbench-todo-pick_orders')),
        findsNothing,
      );
    });
  });

  group('UnifiedScanScreen', () {
    Future<GoRouter> pumpScan(
      WidgetTester tester,
      ProviderContainer container,
      String initialCode,
    ) async {
      tester.view.devicePixelRatio = 1.0;
      tester.view.physicalSize = const Size(412, 1100);
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final router = GoRouter(
        initialLocation: UnifiedRoutes.scanWith(initialCode),
        routes: <RouteBase>[
          GoRoute(
            path: UnifiedRoutes.scan,
            builder: (context, state) => UnifiedScanScreen(
              initialCode:
                  state.uri.queryParameters['code'] ??
                  state.uri.queryParameters['raw'],
            ),
          ),
          GoRoute(
            path: WarehouseRoutes.catalog,
            builder: (context, state) => const Scaffold(body: Text('器件库页')),
          ),
          GoRoute(
            path: UnifiedRoutes.itemDetailPath,
            builder: (context, state) => const Scaffold(body: Text('器件详情页')),
          ),
          GoRoute(
            path: UnifiedRoutes.history,
            builder: (context, state) => const Scaffold(body: Text('历史页')),
          ),
        ],
      );
      addTearDown(router.dispose);

      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: MaterialApp.router(theme: LabTheme.dark, routerConfig: router),
        ),
      );
      await tester.pumpAndSettle();
      return router;
    }

    testWidgets(
      'shows bag detail, outstanding issues, and completes a quick return on the original line',
      (tester) async {
        final api = FakeLabApi(
          onCall: (path, params) async {
            switch (path) {
              case LabApiRoutes.inventoryResolveCode:
                return _bagResolveFixture();
              case LabApiRoutes.inventoryBootstrap:
                return _bootstrapFixture();
              case LabApiRoutes.inventoryReturn:
                return <String, dynamic>{
                  'outstanding_quantity': 0,
                  'inventory_revision': 'rev-2',
                };
              case LabApiRoutes.inventoryIssues:
                return <String, dynamic>{'issues': <dynamic>[]};
              default:
                throw StateError('Unexpected path $path');
            }
          },
        );
        final container = await makeAuthenticatedContainer(api);
        addTearDown(container.dispose);

        await pumpScan(tester, container, 'LABB:000077');

        expect(find.byKey(const ValueKey('scan-detail-card')), findsOneWidget);
        expect(find.text('贴片电阻 10kΩ 0603'), findsOneWidget);
        expect(find.text('追溯码：LABB:000077'), findsOneWidget);
        expect(find.text('C25804'), findsOneWidget);
        expect(find.text('RC0603FR-0710KL'), findsOneWidget);
        expect(find.text('0603'), findsOneWidget);
        expect(find.text('未归还领用（1）'), findsOneWidget);
        expect(find.textContaining('领用人 张工'), findsOneWidget);
        expect(find.textContaining('项目 Robocon 底盘电控'), findsOneWidget);
        expect(find.text('未还 4'), findsOneWidget);
        expect(find.textContaining('关联项目：Robocon 底盘电控'), findsOneWidget);
        expect(find.textContaining('K000003'), findsWidgets);
        expect(find.text('92'), findsWidgets);
        expect(find.text('8'), findsOneWidget);

        final issueButton = find.byKey(const ValueKey('quick-issue-button'));
        final returnButton = find.byKey(const ValueKey('quick-return-button'));
        await tester.ensureVisible(issueButton);
        expect(tester.widget<GlassButton>(issueButton).onPressed, isNotNull);
        await tester.ensureVisible(returnButton);
        expect(tester.widget<GlassButton>(returnButton).onPressed, isNotNull);

        await tester.tap(returnButton);
        await tester.pumpAndSettle();

        expect(find.text('确认归还'), findsOneWidget);
        // Single outstanding line -> pre-selected with its outstanding qty.
        expect(
          tester
              .widget<TextField>(find.byKey(const ValueKey('quick-return-qty')))
              .controller!
              .text,
          '4',
        );

        final confirm = find.byKey(const ValueKey('quick-return-confirm'));
        await tester.ensureVisible(confirm);
        await tester.tap(confirm);
        await tester.pumpAndSettle();

        expect(api.countFor(LabApiRoutes.inventoryReturn), 1);
        final params = api.onlyParams(LabApiRoutes.inventoryReturn);
        expect(params['issue_line_id'], 21);
        expect(params['quantity'], 4.0);
        expect((params['request_key'] ?? '').toString(), isNotEmpty);
        expect(api.countFor(LabApiRoutes.inventoryIssue), 0);
      },
    );

    testWidgets(
      'completes a quick issue as whole bag to the current user with 个人领用',
      (tester) async {
        final api = FakeLabApi(
          onCall: (path, params) async {
            switch (path) {
              case LabApiRoutes.inventoryResolveCode:
                return _bagResolveFixture();
              case LabApiRoutes.inventoryBootstrap:
                return _bootstrapFixture();
              case LabApiRoutes.inventoryIssue:
                return <String, dynamic>{'inventory_revision': 'rev-4'};
              default:
                throw StateError('Unexpected path $path');
            }
          },
        );
        final container = await makeAuthenticatedContainer(api);
        addTearDown(container.dispose);

        await pumpScan(tester, container, 'LABB:000077');

        final issueButton = find.byKey(const ValueKey('quick-issue-button'));
        await tester.ensureVisible(issueButton);
        await tester.tap(issueButton);
        await tester.pumpAndSettle();

        expect(find.text('快捷借出'), findsOneWidget);
        expect(find.text('用途：个人领用（不绑定项目）'), findsOneWidget);
        expect(find.text('整袋领用 · LABB:000077 · 可用 92'), findsOneWidget);

        final confirm = find.byKey(const ValueKey('quick-issue-confirm'));
        await tester.ensureVisible(confirm);
        expect(
          tester.widget<GlassButton>(confirm).onPressed,
          isNotNull,
          reason: 'the current user must be auto-selected as borrower',
        );
        await tester.tap(confirm);
        await tester.pumpAndSettle();

        expect(api.countFor(LabApiRoutes.inventoryIssue), 1);
        final params = api.onlyParams(LabApiRoutes.inventoryIssue);
        expect(params['borrower_id'], 7);
        expect(params['project'], '个人领用');
        expect(params.containsKey('project_id'), isFalse);
        expect(params['lines'], <Map<String, dynamic>>[
          <String, dynamic>{'bag_id': 77, 'whole_bag': true},
        ]);
        expect((params['request_key'] ?? '').toString(), isNotEmpty);
        expect(params.containsKey('actor'), isFalse);
        expect(params.containsKey('actor_id'), isFalse);
        expect(api.countFor(LabApiRoutes.inventoryReturn), 0);
      },
    );

    testWidgets(
      'disables quick actions with server reasons when capabilities deny them',
      (tester) async {
        final api = FakeLabApi(
          onCall: (path, params) async {
            if (path == LabApiRoutes.inventoryResolveCode) {
              return _bagResolveFixture(allowed: false);
            }
            throw StateError('Unexpected path $path');
          },
        );
        final container = await makeAuthenticatedContainer(api);
        addTearDown(container.dispose);

        await pumpScan(tester, container, 'LABB:000077');

        expect(find.text('当前账号没有领料权限，请联系库存管理员开通'), findsOneWidget);
        expect(find.text('没有可归还的未归还领用记录'), findsOneWidget);

        final issueButton = find.byKey(const ValueKey('quick-issue-button'));
        final returnButton = find.byKey(const ValueKey('quick-return-button'));
        await tester.ensureVisible(issueButton);
        expect(tester.widget<GlassButton>(issueButton).onPressed, isNull);
        await tester.ensureVisible(returnButton);
        expect(tester.widget<GlassButton>(returnButton).onPressed, isNull);
        expect(api.countFor(LabApiRoutes.inventoryIssue), 0);
        expect(api.countFor(LabApiRoutes.inventoryReturn), 0);
      },
    );

    testWidgets(
      'a multi-bag material scan requires choosing one physical bag before issue',
      (tester) async {
        final api = FakeLabApi(
          onCall: (path, params) async {
            if (path == LabApiRoutes.inventoryResolveCode) {
              final raw = (params['raw'] ?? '').toString();
              if (raw == 'LABB:000077') return _bagResolveFixture();
              return _multiBagMaterialFixture();
            }
            if (path == LabApiRoutes.inventoryBootstrap) {
              return _bootstrapFixture();
            }
            throw StateError('Unexpected path $path');
          },
        );
        final container = await makeAuthenticatedContainer(api);
        addTearDown(container.dispose);

        await pumpScan(tester, container, 'C25804');

        expect(find.byKey(const ValueKey('scan-bag-chooser')), findsOneWidget);
        expect(find.byKey(const ValueKey('scan-bag-77')), findsOneWidget);
        expect(find.byKey(const ValueKey('scan-bag-78')), findsOneWidget);
        expect(find.text('该物料有多个在库实物袋，请选择具体袋后再领用'), findsOneWidget);
        final issueButton = find.byKey(const ValueKey('quick-issue-button'));
        await tester.ensureVisible(issueButton);
        expect(tester.widget<GlassButton>(issueButton).onPressed, isNull);

        final bag77 = find.byKey(const ValueKey('scan-bag-77'));
        await tester.ensureVisible(bag77);
        await tester.tap(bag77);
        await tester.pumpAndSettle();

        final resolves = api.callsFor(LabApiRoutes.inventoryResolveCode);
        expect(resolves.last.params['raw'], 'LABB:000077');
        expect(find.text('追溯码：LABB:000077'), findsOneWidget);
        await tester.ensureVisible(issueButton);
        expect(
          tester.widget<GlassButton>(issueButton).onPressed,
          isNotNull,
          reason: 'once a unique bag is chosen the quick issue is allowed',
        );
        expect(api.countFor(LabApiRoutes.inventoryIssue), 0);
      },
    );

    testWidgets(
      'legacy server without detail/capabilities still allows lookup-based return',
      (tester) async {
        final api = FakeLabApi(
          onCall: (path, params) async {
            switch (path) {
              case LabApiRoutes.inventoryResolveCode:
                return <String, dynamic>{
                  'kind': 'bag',
                  'raw': 'LABB:000077',
                  'item_key': 'lcsc:C25804',
                  'bag': <String, dynamic>{
                    'id': 77,
                    'trace_code': 'LABB:000077',
                    'item_key': 'lcsc:C25804',
                    'item_name': '贴片电阻 10kΩ 0603',
                    'quantity': 10,
                  },
                };
              case LabApiRoutes.inventoryIssues:
                return <String, dynamic>{
                  'issues': <Map<String, dynamic>>[
                    <String, dynamic>{
                      'issue_line_id': 21,
                      'issue_id': 900,
                      'bag_id': 77,
                      'trace_code': 'LABB:000077',
                      'item_key': 'lcsc:C25804',
                      'item_name': '贴片电阻 10kΩ 0603',
                      'outstanding_quantity': 4,
                      'quantity': 10,
                      'returned_quantity': 6,
                      'project': 'Robocon 底盘电控',
                    },
                  ],
                };
              case LabApiRoutes.inventoryReturn:
                return <String, dynamic>{
                  'outstanding_quantity': 0,
                  'inventory_revision': 'rev-5',
                };
              default:
                throw StateError('Unexpected path $path');
            }
          },
        );
        final container = await makeAuthenticatedContainer(api);
        addTearDown(container.dispose);

        await pumpScan(tester, container, 'LABB:000077');

        expect(find.text('旧版服务端未返回对象权限；快捷动作提交时仍由服务端校验。'), findsOneWidget);

        final returnButton = find.byKey(const ValueKey('quick-return-button'));
        await tester.ensureVisible(returnButton);
        expect(
          tester.widget<GlassButton>(returnButton).onPressed,
          isNotNull,
          reason: 'legacy bag scans can still look up outstanding issues',
        );
        await tester.tap(returnButton);
        await tester.pumpAndSettle();

        expect(find.text('确认归还'), findsOneWidget);
        final confirm = find.byKey(const ValueKey('quick-return-confirm'));
        await tester.ensureVisible(confirm);
        await tester.tap(confirm);
        await tester.pumpAndSettle();

        expect(api.countFor(LabApiRoutes.inventoryReturn), 1);
        final params = api.onlyParams(LabApiRoutes.inventoryReturn);
        expect(params['issue_line_id'], 21);
        expect(params['quantity'], 4.0);
        expect(api.countFor(LabApiRoutes.inventoryIssue), 0);
      },
    );
  });

  group('V5 provider helpers', () {
    test(
      'selectPersonalIssueProject keeps project_id null and no legacy label',
      () {
        final api = FakeLabApi();
        final controller = IssueController(
          api: api.client,
          newRequestKey: () => 'key-1',
        );
        controller.selectPersonalIssueProject();
        expect(controller.state.projectId, isNull);
        expect(controller.state.project, IssueFormState.personalProject);
        expect(controller.state.isPersonalProject, isTrue);
        expect(controller.state.isTemporaryProject, isFalse);
        expect(controller.state.hasProject, isTrue);
      },
    );

    test('UnifiedRoutes.scanWith encodes the scanned code', () {
      expect(UnifiedRoutes.scanWith('LABB:000077'), '/scan?code=LABB%3A000077');
      expect(UnifiedRoutes.scan, '/scan');
    });

    test('UnifiedRoutes builds return deep links with the original ids', () {
      expect(UnifiedRoutes.returnForIssue(900), '/return?issue_id=900');
      expect(UnifiedRoutes.returnForIssueLine(21), '/return?issue_line_id=21');
    });
  });

  group('ReturnScreen deep link', () {
    Map<String, dynamic> issuesFixture() => <String, dynamic>{
      'issues': <Map<String, dynamic>>[
        <String, dynamic>{
          'issue_id': 900,
          'issue_line_id': 21,
          'bag_id': 77,
          'trace_code': 'LABB:000021',
          'item_key': 'lcsc:C25804',
          'item_name': '贴片电阻 10kΩ 0603',
          'quantity': 10,
          'returned_quantity': 0,
          'outstanding_quantity': 4,
          'project': 'Robocon 底盘电控',
        },
        <String, dynamic>{
          'issue_id': 900,
          'issue_line_id': 22,
          'bag_id': 78,
          'trace_code': 'LABB:000022',
          'item_key': 'lcsc:C25805',
          'item_name': '贴片电容 100nF 0603',
          'quantity': 20,
          'returned_quantity': 0,
          'outstanding_quantity': 6,
          'project': 'Robocon 底盘电控',
        },
      ],
    };

    testWidgets('selects the original issue line from initialIssueLineId', (
      tester,
    ) async {
      final api = FakeLabApi()
        ..answerWith(<String, Map<String, dynamic>>{
          LabApiRoutes.inventoryIssues: issuesFixture(),
        });
      final container = await makeAuthenticatedContainer(api);
      addTearDown(container.dispose);

      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: MaterialApp(
            theme: LabTheme.dark,
            home: const ReturnScreen(initialIssueLineId: 21),
          ),
        ),
      );
      await tester.pumpAndSettle();

      final state = container.read(returnControllerProvider);
      expect(state.selectedIssue?.id, 900);
      expect(state.selectedLine?.id, 21);
      expect(state.quantityText, '4');
      expect(find.text('LABB:000021'), findsOneWidget);
    });

    testWidgets('reports when the linked line is not in the loaded page', (
      tester,
    ) async {
      final api = FakeLabApi()
        ..answerWith(<String, Map<String, dynamic>>{
          LabApiRoutes.inventoryIssues: issuesFixture(),
        });
      final container = await makeAuthenticatedContainer(api);
      addTearDown(container.dispose);

      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: MaterialApp(
            theme: LabTheme.dark,
            home: const ReturnScreen(initialIssueLineId: 999),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.textContaining('未在当前可归还记录中找到该待办对应的领用记录'), findsOneWidget);
      expect(container.read(returnControllerProvider).selectedLine, isNull);
    });
  });
}
