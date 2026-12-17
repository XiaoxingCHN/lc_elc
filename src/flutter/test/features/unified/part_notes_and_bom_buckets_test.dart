import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:lab_inventory_client/features/unified/models/part_note.dart';
import 'package:lab_inventory_client/features/unified/models/project.dart';
import 'package:lab_inventory_client/features/unified/models/unified_item.dart';
import 'package:lab_inventory_client/features/unified/providers/cache_writer_providers.dart';
import 'package:lab_inventory_client/features/unified/providers/project_providers.dart';
import 'package:lab_inventory_client/features/unified/providers/unified_providers.dart';
import 'package:lab_inventory_client/features/unified/screens/unified_item_detail_screen.dart';
import 'package:lab_inventory_client/features/unified/services/asset_cache.dart';
import 'package:lab_inventory_client/features/warehouse/screens/ibom_viewer_screen.dart';
import 'package:lab_inventory_client/features/warehouse/screens/project_detail_screen.dart';
import 'package:lab_inventory_client/features/warehouse/screens/stock_overview_screen.dart';
import 'package:lab_inventory_client/models/lab_api_exception.dart';
import 'package:lab_inventory_client/providers/auth_provider.dart';
import 'package:lab_inventory_client/services/lab_api_client.dart';
import 'package:lab_inventory_client/widgets/lab_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../support/login_test_support.dart';
import 'support/fake_lab_api.dart';

class _NoopCatalogCacheWriter implements CatalogCacheWriter {
  @override
  void pinItemAssets(List<({String url, MediaKind kind})> assets) {}

  @override
  void saveDetail(String itemKey, Map<String, dynamic> data) {}

  @override
  void savePublicPage(List<UnifiedItem> items) {}
}

class _NoopProjectCacheWriter implements ProjectCacheWriter {
  @override
  void saveScopedJson(String cacheKey, Map<String, dynamic> data) {}
}

class _MemoryAssetCacheStore extends AssetCacheStore {
  _MemoryAssetCacheStore({
    required super.scopeKey,
    required super.persistBusinessData,
  }) : super(resolveDirectory: () async => Directory.systemTemp);

  final Map<String, ({Map<String, dynamic> data, DateTime? savedAt})>
  _details = <String, ({Map<String, dynamic> data, DateTime? savedAt})>{};

  @override
  Future<void> saveDetail(String itemKey, Map<String, dynamic> data) async {
    _details[itemKey] = (
      data: Map<String, dynamic>.of(data),
      savedAt: DateTime.now(),
    );
  }

  @override
  Future<({Map<String, dynamic> data, DateTime? savedAt})?> readDetail(
    String itemKey,
  ) async {
    return _details[itemKey];
  }
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues(<String, Object>{}));

  Future<ProviderContainer> makeContainer(
    FakeLabApi api, {
    AssetCacheStore? cacheStore,
  }) async {
    final container = ProviderContainer(
      overrides: <Override>[
        secretBackendProvider.overrideWithValue(InMemorySecretBackend()),
        authGatewayProvider.overrideWithValue(FakeAuthGateway()),
        clockProvider.overrideWithValue(() => DateTime.utc(2026, 12, 17, 9, 0)),
        labApiProvider.overrideWithValue(api.client),
        catalogCacheWriterProvider.overrideWithValue(_NoopCatalogCacheWriter()),
        projectCacheWriterProvider.overrideWithValue(_NoopProjectCacheWriter()),
        if (cacheStore != null) assetCacheProvider.overrideWithValue(cacheStore),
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

  group('Part notes & BOM 4-bucket unit tests', () {
    test('LabApiClient serializes catalog notes list/create/archive cleanly', () async {
      final api = FakeLabApi(
        onCall: (path, params) async {
          switch (path) {
            case LabApiRoutes.catalogNotesList:
              return <String, dynamic>{
                'notes': <Map<String, dynamic>>[
                  <String, dynamic>{
                    'id': 11,
                    'note_id': 11,
                    'catalog_code': 'C25804',
                    'kind': 'pitfall',
                    'kind_label': '避坑',
                    'title': '丝印极性反了',
                    'body': '实测封装 1 脚标识与常见库相反，贴片前核对。',
                    'author_id': 7,
                    'author_name': '张工',
                    'can_archive': true,
                    'create_date': '2026-12-17 08:30:00',
                  },
                ],
                'counts': <String, dynamic>{
                  'pitfall': 1,
                  'substitute': 0,
                  'doc': 0,
                  'total': 1,
                },
              };
            case LabApiRoutes.catalogNotesCreate:
              return <String, dynamic>{
                'note_id': 12,
                'note': <String, dynamic>{
                  'id': 12,
                  'note_id': 12,
                  'catalog_code': 'C25804',
                  'kind': 'substitute',
                  'kind_label': '平替',
                  'title': '可平替国巨电阻',
                  'body': '耐压与精度一致，焊盘完全兼容。',
                  'substitute_code': 'C14663',
                  'author_id': 7,
                  'author_name': '张工',
                  'can_archive': true,
                  'create_date': '2026-12-17 09:00:00',
                },
              };
            case LabApiRoutes.catalogNotesArchive:
              return <String, dynamic>{'note_id': 12, 'archived': true};
            default:
              throw StateError('Unexpected $path');
          }
        },
      );

      final listRes = await api.client.catalogNotesList(
        itemKey: 'lcsc:C25804',
      );
      expect(listRes.notes.length, 1);
      expect(listRes.notes.first.kind, PartNoteKind.pitfall);
      expect(listRes.counts.pitfall, 1);
      expect(
        api.onlyParams(LabApiRoutes.catalogNotesList)['item_key'],
        'lcsc:C25804',
      );

      final created = await api.client.catalogNotesCreate(
        itemKey: 'lcsc:C25804',
        catalogCode: 'C25804',
        kind: 'substitute',
        title: '可平替国巨电阻',
        body: '耐压与精度一致，焊盘完全兼容。',
        substituteCode: 'C14663',
      );
      expect(created.id, 12);
      expect(created.kind, PartNoteKind.substitute);
      expect(created.substituteCode, 'C14663');
      expect(created.substituteItemKey, 'lcsc:C14663');
      expect(
        api.onlyParams(LabApiRoutes.catalogNotesCreate),
        <String, dynamic>{
          'item_key': 'lcsc:C25804',
          'catalog_code': 'C25804',
          'kind': 'substitute',
          'title': '可平替国巨电阻',
          'body': '耐压与精度一致，焊盘完全兼容。',
          'substitute_code': 'C14663',
        },
      );

      await api.client.catalogNotesArchive(12);
      expect(
        api.onlyParams(LabApiRoutes.catalogNotesArchive),
        <String, dynamic>{'note_id': 12},
      );
    });

    test('LabProjectShortage parses 4 buckets, self-supplied, alternates and remains backward-compatible', () {
      final modern = LabProjectShortage.fromJson(<String, dynamic>{
        'project_id': 5,
        'project_name': '测试板',
        'planned_sets': 2,
        'missing_bom_boards': <String>[],
        'total_shortage': 4,
        'warehouse_shortage_total': 4,
        'bucket_counts': <String, dynamic>{
          'stocked': 1,
          'alternate_satisfied': 1,
          'shortage': 1,
          'self_supplied': 1,
        },
        'readiness_denominator': 3,
        'readiness_satisfied': 2,
        'readiness_ratio': 0.6667,
        'items': <Map<String, dynamic>>[
          <String, dynamic>{
            'bom_line_id': 1,
            'item_key': 'lcsc:C100',
            'catalog_code': 'C100',
            'name': '充足电阻',
            'required_quantity': 10,
            'issued_quantity': 10,
            'shortage_quantity': 0,
            'available_quantity': 50,
            'warehouse_shortage_quantity': 0,
            'is_self_supplied': false,
            'alternates': <dynamic>[],
            'bucket': 'stocked',
            'alternate_used': null,
          },
          <String, dynamic>{
            'bom_line_id': 2,
            'item_key': 'lcsc:C200',
            'catalog_code': 'C200',
            'name': '替代满足电容',
            'required_quantity': 10,
            'issued_quantity': 0,
            'shortage_quantity': 10,
            'available_quantity': 2,
            'warehouse_shortage_quantity': 0,
            'is_self_supplied': false,
            'alternates': <Map<String, dynamic>>[
              <String, dynamic>{
                'lcsc_code': 'C999',
                'source': 'equivalent',
                'note': '封装一致',
              },
            ],
            'bucket': 'alternate_satisfied',
            'alternate_used': <String, dynamic>{
              'lcsc_code': 'C999',
              'source': 'equivalent',
              'used_quantity': 8,
              'available_quantity': 20,
            },
          },
          <String, dynamic>{
            'bom_line_id': 3,
            'item_key': 'lcsc:C300',
            'catalog_code': 'C300',
            'name': '缺料芯片',
            'required_quantity': 5,
            'issued_quantity': 1,
            'shortage_quantity': 4,
            'available_quantity': 0,
            'warehouse_shortage_quantity': 4,
            'is_self_supplied': false,
            'alternates': <Map<String, dynamic>>[
              <String, dynamic>{
                'lcsc_code': 'C888',
                'source': 'value_match',
              },
            ],
            'bucket': 'shortage',
            'alternate_used': null,
          },
          <String, dynamic>{
            'bom_line_id': 4,
            'item_key': 'lcsc:C400',
            'catalog_code': 'C400',
            'name': '铝型材外壳',
            'required_quantity': 2,
            'issued_quantity': 0,
            'shortage_quantity': 0,
            'available_quantity': 0,
            'warehouse_shortage_quantity': 0,
            'is_self_supplied': true,
            'alternates': <dynamic>[],
            'bucket': 'self_supplied',
            'alternate_used': null,
          },
        ],
      });

      expect(modern.hasBucketMetadata, isTrue);
      expect(modern.bucketCounts.stocked, 1);
      expect(modern.bucketCounts.alternateSatisfied, 1);
      expect(modern.bucketCounts.shortage, 1);
      expect(modern.bucketCounts.selfSupplied, 1);
      expect(modern.readinessDisplay, '67%');
      expect(modern.items[1].bucket, BomBucket.alternateSatisfied);
      expect(modern.items[1].alternateUsed?.lcscCode, 'C999');
      expect(modern.items[1].alternateUsed?.sourceLabel, '等效件');
      expect(modern.items[2].alternates.single.sourceLabel, '阻容值匹配');
      expect(modern.items[3].isSelfSupplied, isTrue);
      expect(modern.items[3].bucket, BomBucket.selfSupplied);

      // Backward compatibility when older server omits all Wave 4 fields.
      final legacy = LabProjectShortage.fromJson(<String, dynamic>{
        'project_id': 5,
        'project_name': '旧版接口',
        'planned_sets': 1,
        'missing_bom_boards': <String>[],
        'total_shortage': 3,
        'items': <Map<String, dynamic>>[
          <String, dynamic>{
            'item_key': 'lcsc:C10',
            'name': '老电阻',
            'required_quantity': 5,
            'issued_quantity': 2,
            'shortage_quantity': 3,
          },
          <String, dynamic>{
            'item_key': 'lcsc:C11',
            'name': '老电容',
            'required_quantity': 5,
            'issued_quantity': 5,
            'shortage_quantity': 0,
          },
        ],
      });

      expect(legacy.hasBucketMetadata, isFalse);
      expect(legacy.bucketCounts.shortage, 1);
      expect(legacy.bucketCounts.stocked, 1);
      expect(legacy.items[0].bucket, BomBucket.shortage);
      expect(legacy.items[1].bucket, BomBucket.stocked);
      expect(legacy.effectiveWarehouseShortage, 3);
    });
  });

  group('Part notes & product threshold widget tests', () {
    testWidgets(
      'displays part notes, filters by kind, navigates on substitute chip, creates, archives, and edits product threshold',
      (tester) async {
        tester.view.devicePixelRatio = 1.0;
        tester.view.physicalSize = const Size(480, 1200);
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);

        final notes = <Map<String, dynamic>>[
          <String, dynamic>{
            'note_id': 1,
            'catalog_code': 'C25804',
            'kind': 'pitfall',
            'kind_label': '避坑',
            'title': '虚标批次提醒',
            'body': '2026-10 批次阻值偏差偏大，上板前抽测。',
            'author_id': 1,
            'author_name': '陈工',
            'can_archive': true,
            'create_date': '2026-12-16 14:20:00',
          },
          <String, dynamic>{
            'note_id': 2,
            'catalog_code': 'C25804',
            'kind': 'substitute',
            'kind_label': '平替',
            'title': '国巨同规格平替',
            'body': '可直接替换 0603 10k 1%。',
            'substitute_code': 'C14663',
            'author_id': 2,
            'author_name': '李工',
            'can_archive': false,
            'create_date': '2026-12-16 15:00:00',
          },
          <String, dynamic>{
            'note_id': 3,
            'catalog_code': 'C25804',
            'kind': 'doc',
            'kind_label': '资料',
            'title': '降额曲线说明',
            'body': '70 度以上需要按 50% 功率降额。',
            'author_id': 1,
            'author_name': '陈工',
            'can_archive': true,
            'create_date': '2026-12-16 16:00:00',
          },
        ];

        final api = FakeLabApi(
          onCall: (path, params) async {
            switch (path) {
              case LabApiRoutes.inventoryBootstrap:
                return <String, dynamic>{
                  'locations': <dynamic>[],
                  'borrowers': <dynamic>[],
                  'permissions': <String, dynamic>{
                    'is_manager': true,
                    'can_issue_for_others': true,
                    'uid': 1,
                  },
                };
              case LabApiRoutes.catalogDetail:
                return <String, dynamic>{
                  'item': itemJson(
                    itemKey: 'lcsc:C25804',
                    catalogCode: 'C25804',
                    name: '贴片电阻 10kΩ 0603',
                    labQuantity: 50,
                    labTemplateIds: <int>[42],
                    snCodes: <String>['LAB-000042'],
                  ),
                  'materials': <Map<String, dynamic>>[
                    <String, dynamic>{
                      'product_template_id': 42,
                      'sn': 'LAB-000042',
                      'name': '贴片电阻 10kΩ 0603',
                      'lab_quantity': 50,
                    },
                  ],
                  'locations': <dynamic>[],
                  'bags': <dynamic>[],
                  'files': <dynamic>[],
                  'history': <dynamic>[],
                };
              case LabApiRoutes.catalogNotesList:
                final counts = <String, int>{
                  'pitfall': notes.where((n) => n['kind'] == 'pitfall').length,
                  'substitute': notes
                      .where((n) => n['kind'] == 'substitute')
                      .length,
                  'doc': notes.where((n) => n['kind'] == 'doc').length,
                  'total': notes.length,
                };
                return <String, dynamic>{'notes': List<dynamic>.of(notes), 'counts': counts};
              case LabApiRoutes.catalogNotesCreate:
                final created = <String, dynamic>{
                  'note_id': 99,
                  'catalog_code': 'C25804',
                  'kind': params['kind'],
                  'kind_label': params['kind'] == 'substitute' ? '平替' : '避坑',
                  'title': params['title'] ?? '',
                  'body': params['body'],
                  'substitute_code': params['substitute_code'],
                  'author_id': 1,
                  'author_name': '陈工',
                  'can_archive': true,
                  'create_date': '2026-12-17 09:05:00',
                };
                notes.insert(0, created);
                return <String, dynamic>{'note_id': 99, 'note': created};
              case LabApiRoutes.catalogNotesArchive:
                final id = params['note_id'] as int;
                notes.removeWhere((n) => n['note_id'] == id);
                return <String, dynamic>{'note_id': id, 'archived': true};
              case LabApiRoutes.inventoryThresholdSet:
                return <String, dynamic>{
                  'scope': 'product',
                  'product_template_id': 42,
                  'threshold': params['threshold'],
                  'effective_threshold': params['threshold'] == -1
                      ? 0
                      : params['threshold'],
                  'default_threshold': 0,
                };
              default:
                throw StateError('Unexpected path $path');
            }
          },
        );

        final container = await makeContainer(api);
        addTearDown(container.dispose);

        final navigated = <String>[];
        final router = GoRouter(
          initialLocation: '/catalog/item?item_key=lcsc%3AC25804',
          routes: <RouteBase>[
            GoRoute(
              path: '/catalog/item',
              builder: (context, state) {
                final key = state.uri.queryParameters['item_key'] ?? '';
                if (key != 'lcsc:C25804') {
                  navigated.add(state.uri.toString());
                  return Scaffold(body: Text('目标器件:$key'));
                }
                return UnifiedItemDetailScreen(itemKey: key);
              },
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

        // Part notes section visible
        expect(find.text('器件笔记（避坑 / 平替 / 资料）'), findsOneWidget);
        expect(find.text('虚标批次提醒'), findsOneWidget);
        expect(find.text('国巨同规格平替'), findsOneWidget);
        expect(find.text('降额曲线说明'), findsOneWidget);

        // Author/manager sees archive on note 1, not on note 2 (can_archive: false, author_id: 2 != 1? wait isManager=true so manager sees archive on all; test non-manager below too!)
        expect(find.byKey(const ValueKey('part-note-archive-1')), findsOneWidget);

        // Filter by 平替
        final subFilter = find.byKey(const ValueKey('part-note-filter-substitute'));
        await tester.ensureVisible(subFilter);
        await tester.tap(subFilter);
        await tester.pumpAndSettle();
        expect(find.text('国巨同规格平替'), findsOneWidget);
        expect(find.text('虚标批次提醒'), findsNothing);
        expect(find.text('降额曲线说明'), findsNothing);

        // Switch back to 全部
        final allFilter = find.byKey(const ValueKey('part-note-filter-all'));
        await tester.ensureVisible(allFilter);
        await tester.tap(allFilter);
        await tester.pumpAndSettle();
        expect(find.text('虚标批次提醒'), findsOneWidget);

        // Create new note via dialog
        final addBtn = find.byKey(const ValueKey('part-note-add-btn'));
        await tester.ensureVisible(addBtn);
        await tester.tap(addBtn);
        await tester.pumpAndSettle();

        await tester.tap(find.byKey(const ValueKey('part-note-kind-substitute')));
        await tester.pumpAndSettle();
        await tester.enterText(
          find.byKey(const ValueKey('part-note-title-input')),
          '风华高科平替',
        );
        await tester.enterText(
          find.byKey(const ValueKey('part-note-body-input')),
          '风华 0603 10k 实测可替代。',
        );
        await tester.enterText(
          find.byKey(const ValueKey('part-note-substitute-input')),
          'C99999',
        );
        await tester.tap(find.byKey(const ValueKey('part-note-submit-btn')));
        await tester.pumpAndSettle();

        expect(api.countFor(LabApiRoutes.catalogNotesCreate), 1);
        expect(find.text('风华高科平替'), findsOneWidget);

        // Archive note 1
        final archiveBtn = find.byKey(const ValueKey('part-note-archive-1'));
        await tester.ensureVisible(archiveBtn);
        await tester.tap(archiveBtn);
        await tester.pumpAndSettle();
        await tester.tap(
          find.byKey(const ValueKey('part-note-archive-confirm-btn')),
        );
        await tester.pumpAndSettle();

        expect(api.countFor(LabApiRoutes.catalogNotesArchive), 1);
        expect(find.text('虚标批次提醒'), findsNothing);

        // Manager edits product low-stock threshold (-1 / 0 / >0)
        await tester.drag(
          find.byType(Scrollable).first,
          const Offset(0, 600),
        );
        await tester.pumpAndSettle();
        final thrBtn = find.byKey(const ValueKey('item-threshold-edit-btn'));
        await tester.ensureVisible(thrBtn);
        await tester.tap(thrBtn);
        await tester.pumpAndSettle();

        await tester.enterText(
          find.byKey(const ValueKey('product-threshold-input')),
          '15',
        );
        await tester.tap(
          find.byKey(const ValueKey('product-threshold-save-btn')),
        );
        await tester.pumpAndSettle();

        final thrParams = api.onlyParams(LabApiRoutes.inventoryThresholdSet);
        expect(thrParams['scope'], 'product');
        expect(thrParams['threshold'], 15);
        expect(thrParams['product_template_id'], 42);

        // Tap substitute C-code chip -> navigates to target item detail
        final subChip = find.byKey(const ValueKey('part-note-sub-2'));
        await tester.scrollUntilVisible(
          subChip,
          200,
          scrollable: find.byType(Scrollable).first,
        );
        await tester.ensureVisible(subChip);
        await tester.tap(subChip);
        await tester.pumpAndSettle();
        expect(navigated, contains('/catalog/item?item_key=lcsc%3AC14663'));
      },
    );

    testWidgets(
      'disables part note creation/archive and threshold edit offline with honest hint',
      (tester) async {
        tester.view.devicePixelRatio = 1.0;
        tester.view.physicalSize = const Size(480, 1000);
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);

        final cacheStore = _MemoryAssetCacheStore(
          scopeKey: 'test',
          persistBusinessData: true,
        );
        await cacheStore.saveDetail('lcsc:C25804', <String, dynamic>{
          'item': itemJson(
            itemKey: 'lcsc:C25804',
            catalogCode: 'C25804',
            name: '贴片电阻 10kΩ 0603',
            labQuantity: 50,
            labTemplateIds: <int>[42],
            snCodes: <String>['LAB-000042'],
          ),
          'locations': <dynamic>[],
          'bags': <dynamic>[],
          'files': <dynamic>[],
          'history': <dynamic>[],
        });

        final api = FakeLabApi(
          onCall: (path, params) async {
            if (path == LabApiRoutes.inventoryBootstrap) {
              return <String, dynamic>{
                'permissions': <String, dynamic>{'is_manager': true},
              };
            }
            throw const LabApiException(
              code: 'NETWORK_ERROR',
              message: '无法连接服务器',
            );
          },
        );

        final container = await makeContainer(api, cacheStore: cacheStore);
        addTearDown(container.dispose);

        await tester.pumpWidget(
          UncontrolledProviderScope(
            container: container,
            child: const MaterialApp(
              home: UnifiedItemDetailScreen(itemKey: 'lcsc:C25804'),
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(
          find.textContaining('离线只读模式下不可新增或归档团队笔记'),
          findsOneWidget,
        );
        final addBtn = tester.widget<OutlinedButton>(
          find.byKey(const ValueKey('part-note-add-btn')),
        );
        expect(addBtn.onPressed, isNull);

        final thrBtn = tester.widget<TextButton>(
          find.byKey(const ValueKey('item-threshold-edit-btn')),
        );
        expect(thrBtn.onPressed, isNull);
        expect(find.text('离线只读模式下不可修改低库存阈值。'), findsOneWidget);
      },
    );

    testWidgets(
      'hides product threshold for non-manager and restricts archive to author/manager',
      (tester) async {
        tester.view.devicePixelRatio = 1.0;
        tester.view.physicalSize = const Size(480, 1200);
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);

        final api = FakeLabApi(
          onCall: (path, params) async {
            switch (path) {
              case LabApiRoutes.inventoryBootstrap:
                return <String, dynamic>{
                  'permissions': <String, dynamic>{
                    'is_manager': false,
                    'uid': 1,
                  },
                };
              case LabApiRoutes.catalogDetail:
                return <String, dynamic>{
                  'item': itemJson(
                    itemKey: 'lcsc:C25804',
                    catalogCode: 'C25804',
                    name: '贴片电阻 10kΩ 0603',
                    labQuantity: 20,
                    labTemplateIds: <int>[42],
                    snCodes: <String>['LAB-000042'],
                  ),
                  'materials': <Map<String, dynamic>>[
                    <String, dynamic>{
                      'product_template_id': 42,
                      'sn': 'LAB-000042',
                      'name': '贴片电阻 10kΩ 0603',
                    },
                  ],
                  'locations': <dynamic>[],
                  'bags': <dynamic>[],
                  'files': <dynamic>[],
                  'history': <dynamic>[],
                };
              case LabApiRoutes.catalogNotesList:
                return <String, dynamic>{
                  'notes': <Map<String, dynamic>>[
                    <String, dynamic>{
                      'note_id': 1,
                      'catalog_code': 'C25804',
                      'kind': 'pitfall',
                      'kind_label': '避坑',
                      'body': '自己的笔记',
                      'author_id': 1,
                      'author_name': '我',
                      'can_archive': true,
                    },
                    <String, dynamic>{
                      'note_id': 2,
                      'catalog_code': 'C25804',
                      'kind': 'doc',
                      'kind_label': '资料',
                      'body': '别人的笔记',
                      'author_id': 99,
                      'author_name': '他人',
                      'can_archive': false,
                    },
                  ],
                  'counts': <String, int>{
                    'pitfall': 1,
                    'substitute': 0,
                    'doc': 1,
                    'total': 2,
                  },
                };
              default:
                throw StateError('Unexpected $path');
            }
          },
        );

        final container = await makeContainer(api);
        addTearDown(container.dispose);
        await tester.pumpWidget(
          UncontrolledProviderScope(
            container: container,
            child: const MaterialApp(
              home: UnifiedItemDetailScreen(itemKey: 'lcsc:C25804'),
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(
          find.byKey(const ValueKey('item-threshold-edit-btn')),
          findsNothing,
        );
        expect(find.byKey(const ValueKey('part-note-archive-1')), findsOneWidget);
        expect(find.byKey(const ValueKey('part-note-archive-2')), findsNothing);
      },
    );

    testWidgets(
      'hides product threshold for manager on catalog-only item without local archive',
      (tester) async {
        tester.view.devicePixelRatio = 1.0;
        tester.view.physicalSize = const Size(480, 1200);
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);

        final api = FakeLabApi(
          onCall: (path, params) async {
            switch (path) {
              case LabApiRoutes.inventoryBootstrap:
                return <String, dynamic>{
                  'permissions': <String, dynamic>{
                    'is_manager': true,
                    'uid': 1,
                  },
                };
              case LabApiRoutes.catalogDetail:
                return <String, dynamic>{
                  'item': itemJson(
                    itemKey: 'lcsc:C25804',
                    catalogCode: 'C25804',
                    name: '贴片电阻 10kΩ 0603',
                    labQuantity: 0,
                  ),
                  'materials': <dynamic>[],
                  'locations': <dynamic>[],
                  'bags': <dynamic>[],
                  'files': <dynamic>[],
                  'history': <dynamic>[],
                };
              case LabApiRoutes.catalogNotesList:
                return <String, dynamic>{
                  'notes': <dynamic>[],
                  'counts': <String, int>{
                    'pitfall': 0,
                    'substitute': 0,
                    'doc': 0,
                    'total': 0,
                  },
                };
              default:
                throw StateError('Unexpected $path');
            }
          },
        );

        final container = await makeContainer(api);
        addTearDown(container.dispose);
        await tester.pumpWidget(
          UncontrolledProviderScope(
            container: container,
            child: const MaterialApp(
              home: UnifiedItemDetailScreen(itemKey: 'lcsc:C25804'),
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(
          find.byKey(const ValueKey('item-threshold-edit-btn')),
          findsNothing,
        );
      },
    );
  });

  group('BOM 4-bucket & StockOverview manager threshold widget tests', () {
    testWidgets(
      'ProjectDetailScreen renders 4 buckets, self-supplied badge, alternates list, and filters',
      (tester) async {
        tester.view.devicePixelRatio = 1.0;
        tester.view.physicalSize = const Size(480, 1200);
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);

        final api = FakeLabApi(
          onCall: (path, params) async {
            switch (path) {
              case LabApiRoutes.projectsDetail:
                return <String, dynamic>{
                  'project': <String, dynamic>{
                    'project_id': 9,
                    'name': '电源测试板',
                    'planned_sets': 2,
                  },
                  'boards': <dynamic>[],
                  'bom_versions': <dynamic>[
                    <String, dynamic>{'bom_id': 1, 'version': 1, 'state': 'confirmed'},
                  ],
                  'requisitions_summary': <String, dynamic>{'total': 0},
                };
              case LabApiRoutes.projectsShortage:
                return <String, dynamic>{
                  'project_id': 9,
                  'project_name': '电源测试板',
                  'planned_sets': 2,
                  'missing_bom_boards': <String>[],
                  'total_shortage': 3,
                  'warehouse_shortage_total': 3,
                  'bucket_counts': <String, dynamic>{
                    'stocked': 1,
                    'alternate_satisfied': 1,
                    'shortage': 1,
                    'self_supplied': 1,
                  },
                  'readiness_ratio': 0.6667,
                  'items': <Map<String, dynamic>>[
                    <String, dynamic>{
                      'bom_line_id': 1,
                      'item_key': 'lcsc:C101',
                      'catalog_code': 'C101',
                      'name': '主控 MCU',
                      'required_quantity': 2,
                      'issued_quantity': 2,
                      'shortage_quantity': 0,
                      'bucket': 'stocked',
                    },
                    <String, dynamic>{
                      'bom_line_id': 2,
                      'item_key': 'lcsc:C102',
                      'catalog_code': 'C102',
                      'name': '10uF 电容',
                      'required_quantity': 10,
                      'issued_quantity': 0,
                      'shortage_quantity': 10,
                      'warehouse_shortage_quantity': 0,
                      'bucket': 'alternate_satisfied',
                      'alternates': <Map<String, dynamic>>[
                        <String, dynamic>{
                          'lcsc_code': 'C777',
                          'source': 'value_match',
                        },
                      ],
                      'alternate_used': <String, dynamic>{
                        'lcsc_code': 'C777',
                        'source': 'value_match',
                        'used_quantity': 10,
                        'available_quantity': 20,
                      },
                    },
                    <String, dynamic>{
                      'bom_line_id': 3,
                      'item_key': 'lcsc:C103',
                      'catalog_code': 'C103',
                      'name': 'MOS 管',
                      'required_quantity': 4,
                      'issued_quantity': 1,
                      'shortage_quantity': 3,
                      'warehouse_shortage_quantity': 3,
                      'bucket': 'shortage',
                      'alternates': <Map<String, dynamic>>[
                        <String, dynamic>{
                          'lcsc_code': 'C888',
                          'source': 'equivalent',
                        },
                      ],
                    },
                    <String, dynamic>{
                      'bom_line_id': 4,
                      'item_key': 'lcsc:C104',
                      'catalog_code': 'C104',
                      'name': '定制散热片',
                      'required_quantity': 2,
                      'issued_quantity': 0,
                      'shortage_quantity': 0,
                      'is_self_supplied': true,
                      'bucket': 'self_supplied',
                    },
                  ],
                };
              case LabApiRoutes.projectsOccupancy:
                return <String, dynamic>{
                  'project_id': 9,
                  'project_name': '电源测试板',
                  'planned_sets': 2,
                  'total_outstanding': 0,
                  'items': <dynamic>[],
                };
              case LabApiRoutes.projectsAssetsList:
                return <String, dynamic>{'project_id': 9, 'assets': <dynamic>[]};
              default:
                throw StateError('Unexpected $path');
            }
          },
        );

        final container = await makeContainer(api);
        addTearDown(container.dispose);

        await tester.pumpWidget(
          UncontrolledProviderScope(
            container: container,
            child: MaterialApp(
              theme: LabTheme.dark,
              home: const ProjectDetailScreen(projectId: 9),
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.text('67%'), findsOneWidget);
        expect(find.text('库存充足 (1)'), findsOneWidget);
        expect(find.text('替代满足 (1)'), findsOneWidget);
        expect(find.text('缺料 (1)'), findsOneWidget);
        expect(find.text('需另购 (1)'), findsOneWidget);
        expect(find.text('自备件（不计入仓库缺料）'), findsOneWidget);
        expect(find.text('已用替代 C777（阻容值匹配）'), findsOneWidget);
        expect(find.text('备选 C888 · 等效件'), findsOneWidget);

        // Filter to 替代满足 bucket
        final altChip = find.byKey(
          const ValueKey('shortage-bucket-alternate_satisfied'),
        );
        await tester.ensureVisible(altChip);
        await tester.tap(altChip);
        await tester.pumpAndSettle();
        expect(find.text('10uF 电容'), findsOneWidget);
        expect(find.text('MOS 管'), findsNothing);
      },
    );

    testWidgets(
      'IbomViewerScreen displays 4 buckets, self-supplied badge, and alternates',
      (tester) async {
        tester.view.devicePixelRatio = 1.0;
        tester.view.physicalSize = const Size(1100, 800);
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);

        final api = FakeLabApi(
          onCall: (path, params) async {
            switch (path) {
              case LabApiRoutes.inventoryBootstrap:
                return <String, dynamic>{
                  'permissions': <String, dynamic>{'can_issue': true},
                };
              case LabApiRoutes.projectsBoardIbomGet:
                return <String, dynamic>{
                  'board_id': 12,
                  'project_id': 9,
                  'board_name': 'PowerV1',
                  'has_ibom': true,
                  'ibom_sha256': 'sha-4bucket',
                  'ibom_json': <String, dynamic>{
                    'schema_version': 1,
                    'unit': 'mm',
                    'y_up': true,
                    'bounds': <String, dynamic>{
                      'min_x': 0.0,
                      'min_y': 0.0,
                      'max_x': 50.0,
                      'max_y': 40.0,
                    },
                    'outline': <dynamic>[
                      <dynamic>[
                        <double>[0, 0],
                        <double>[50, 0],
                        <double>[50, 40],
                        <double>[0, 40],
                      ],
                    ],
                    'components': <dynamic>[
                      <String, dynamic>{
                        'designator': 'C1',
                        'layer': 'top',
                        'x': 15.0,
                        'y': 20.0,
                        'footprint': 'C0603',
                        'value': '100nF',
                        'lcsc_code': 'C102',
                        'pads': <dynamic>[],
                      },
                      <String, dynamic>{
                        'designator': 'H1',
                        'layer': 'top',
                        'x': 35.0,
                        'y': 20.0,
                        'footprint': 'M3',
                        'value': '铜柱',
                        'lcsc_code': 'C104',
                        'pads': <dynamic>[],
                      },
                    ],
                  },
                  'stock_index': <String, dynamic>{
                    'C102': <String, dynamic>{
                      'item_key': 'lcsc:C102',
                      'name': '100nF 电容',
                      'available_qty': 0,
                      'shortage_qty': 0,
                    },
                    'C104': <String, dynamic>{
                      'item_key': 'lcsc:C104',
                      'name': '铜柱',
                      'available_qty': 0,
                      'shortage_qty': 0,
                    },
                  },
                };
              case LabApiRoutes.projectsShortage:
                return <String, dynamic>{
                  'project_id': 9,
                  'project_name': 'PowerProj',
                  'planned_sets': 1,
                  'missing_bom_boards': <String>[],
                  'total_shortage': 0,
                  'bucket_counts': <String, dynamic>{
                    'stocked': 0,
                    'alternate_satisfied': 1,
                    'shortage': 0,
                    'self_supplied': 1,
                  },
                  'readiness_ratio': 1.0,
                  'items': <Map<String, dynamic>>[
                    <String, dynamic>{
                      'item_key': 'lcsc:C102',
                      'catalog_code': 'C102',
                      'name': '100nF 电容',
                      'required_quantity': 1,
                      'issued_quantity': 0,
                      'shortage_quantity': 1,
                      'warehouse_shortage_quantity': 0,
                      'bucket': 'alternate_satisfied',
                      'alternates': <Map<String, dynamic>>[
                        <String, dynamic>{
                          'lcsc_code': 'C777',
                          'source': 'equivalent',
                        },
                      ],
                      'alternate_used': <String, dynamic>{
                        'lcsc_code': 'C777',
                        'source': 'equivalent',
                        'used_quantity': 1,
                        'available_quantity': 10,
                      },
                    },
                    <String, dynamic>{
                      'item_key': 'lcsc:C104',
                      'catalog_code': 'C104',
                      'name': '铜柱',
                      'required_quantity': 1,
                      'issued_quantity': 0,
                      'shortage_quantity': 0,
                      'is_self_supplied': true,
                      'bucket': 'self_supplied',
                    },
                  ],
                };
              default:
                throw StateError('Unexpected $path');
            }
          },
        );

        final container = await makeContainer(api);
        addTearDown(container.dispose);

        await tester.pumpWidget(
          UncontrolledProviderScope(
            container: container,
            child: MaterialApp(
              theme: LabTheme.dark,
              home: const IbomViewerScreen(projectId: 9, boardId: 12),
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.text('替代满足 · C777'), findsOneWidget);
        expect(find.text('需另购'), findsOneWidget);
        expect(find.text('自备'), findsOneWidget);
        expect(find.text('备选 C777'), findsOneWidget);

        // Tap C1 group -> SelectedGroupCard shows full alternate_used & alternates
        await tester.tap(find.text('100nF · C0603'));
        await tester.pumpAndSettle();
        expect(find.text('替代满足'), findsOneWidget);
        expect(find.text('已用替代 C777（等效件）'), findsOneWidget);
        expect(find.text('备选 C777 · 等效件'), findsOneWidget);
      },
    );

    testWidgets(
      'StockOverviewScreen shows global threshold dialog for manager and hides it for non-manager',
      (tester) async {
        tester.view.devicePixelRatio = 1.0;
        tester.view.physicalSize = const Size(480, 1000);
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);

        var isManager = false;
        var globalThreshold = 0;

        final api = FakeLabApi(
          onCall: (path, params) async {
            switch (path) {
              case LabApiRoutes.inventoryBootstrap:
                return <String, dynamic>{
                  'permissions': <String, dynamic>{'is_manager': isManager},
                };
              case LabApiRoutes.catalogSearch:
                return <String, dynamic>{
                  'items': <dynamic>[
                    itemJson(
                      itemKey: 'lcsc:C25804',
                      catalogCode: 'C25804',
                      name: '贴片电阻 10kΩ',
                      labQuantity: 5,
                    ),
                  ],
                  'total': 1,
                  'next_cursor': null,
                };
              case LabApiRoutes.inventoryLocations:
                return <String, dynamic>{'locations': <dynamic>[]};
              case LabApiRoutes.inventoryHealthSummary:
                return <String, dynamic>{
                  'default_threshold': globalThreshold,
                  'counts': <String, dynamic>{
                    'ok': 1,
                    'low': 0,
                    'empty': 0,
                    'total': 1,
                  },
                  'low_stock_items': <dynamic>[],
                  'project_readiness': <dynamic>[],
                };
              case LabApiRoutes.inventoryThresholdSet:
                globalThreshold = params['threshold'] as int;
                return <String, dynamic>{
                  'scope': 'global',
                  'default_threshold': globalThreshold,
                  'threshold': globalThreshold,
                };
              default:
                throw StateError('Unexpected $path');
            }
          },
        );

        // 1. Non-manager: button hidden
        final nonMgrContainer = await makeContainer(api);
        addTearDown(nonMgrContainer.dispose);
        await tester.pumpWidget(
          UncontrolledProviderScope(
            container: nonMgrContainer,
            child: const MaterialApp(
              home: StockOverviewScreen(),
            ),
          ),
        );
        await tester.pumpAndSettle();
        expect(
          find.byKey(const ValueKey('set-global-threshold-btn')),
          findsNothing,
        );

        // 2. Manager: button visible -> open dialog -> save -> refreshes health summary
        isManager = true;
        final mgrContainer = await makeContainer(api);
        addTearDown(mgrContainer.dispose);
        await tester.pumpWidget(
          UncontrolledProviderScope(
            container: mgrContainer,
            child: MaterialApp(
              theme: LabTheme.dark,
              home: const StockOverviewScreen(),
            ),
          ),
        );
        await tester.pumpAndSettle();

        final btn = find.byKey(const ValueKey('set-global-threshold-btn'));
        expect(btn, findsOneWidget);
        expect(tester.getSize(btn).height, greaterThanOrEqualTo(44));

        await tester.tap(btn);
        await tester.pumpAndSettle();

        await tester.enterText(
          find.byKey(const ValueKey('global-threshold-input')),
          '12',
        );
        await tester.tap(
          find.byKey(const ValueKey('global-threshold-save-btn')),
        );
        await tester.pumpAndSettle();

        expect(
          api.onlyParams(LabApiRoutes.inventoryThresholdSet),
          <String, dynamic>{'scope': 'global', 'threshold': 12},
        );
        expect(find.text('全局阈值 12'), findsOneWidget);
      },
    );
  });
}
