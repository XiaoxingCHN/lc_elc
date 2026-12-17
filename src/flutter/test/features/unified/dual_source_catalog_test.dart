import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lab_inventory_client/features/unified/models/catalog_query.dart';
import 'package:lab_inventory_client/features/unified/models/catalog_supplier.dart';
import 'package:lab_inventory_client/features/unified/models/unified_item.dart';
import 'package:lab_inventory_client/features/unified/providers/catalog_providers.dart';
import 'package:lab_inventory_client/features/unified/providers/unified_providers.dart';
import 'package:lab_inventory_client/features/unified/widgets/catalog_suggest_search.dart';
import 'package:lab_inventory_client/models/lab_api_exception.dart';
import 'package:lab_inventory_client/services/lab_api_client.dart';

import 'support/fake_lab_api.dart';

/// Dual-source catalog search (local Odoo rows + LCSC supplier facts).
///
/// These tests pin the contract without any network or deployed server:
///
///   * the supplier endpoint is a SEPARATE request, so a slow/failed supplier
///     never blocks or empties the local list;
///   * local results paint first, supplier rows arrive later into the same list;
///   * one C code is one card, local identity and laboratory stock always win;
///   * stock-only never adds a pure supplier card, but may enrich a local card;
///   * a stale supplier response can never overwrite a newer query;
///   * selecting a suggestion is still an explicit operator action.
Map<String, dynamic> supplierItemJson({
  required String code,
  String name = '立创器件',
  String mpn = 'SUPPLIER-MPN',
  String brand = '立创品牌',
  String package = '0805',
  double? catalogStock = 500,
  String source = 'lcsc_smt',
  List<Map<String, dynamic>> parameters = const <Map<String, dynamic>>[],
}) {
  return <String, dynamic>{
    'item_key': 'lcsc:$code',
    'catalog_code': code,
    'name': name,
    'mpn': mpn,
    'brand': brand,
    'package': package,
    'category_id': null,
    'category_name': '贴片电阻',
    'image_url': null,
    'parameters': parameters,
    'source': source,
    'supplier_status': 'ready',
    'catalog_stock': catalogStock,
    'lab_quantity': null,
    'lab_available_quantity': null,
    'has_stock': false,
    'lab_template_ids': <int>[],
    'sn_codes': <String>[],
  };
}

Map<String, dynamic> supplierResponse({
  String kind = 'c_code',
  String query = 'C17414',
  String status = 'found',
  String coverage = 'exact',
  List<Map<String, dynamic>> items = const <Map<String, dynamic>>[],
  String message = '',
}) {
  return <String, dynamic>{
    'kind': kind,
    'query': query,
    'status': status,
    'coverage': coverage,
    'items': items,
    'message': message,
  };
}

Map<String, dynamic> localPage(
  List<Map<String, dynamic>> items, {
  String? next,
  int? total,
}) {
  return <String, dynamic>{
    'items': items,
    'next_cursor': next,
    'total': total ?? items.length,
    'inventory_revision': 'rev-local',
    'catalog_revision': 'rev-catalog',
  };
}

UnifiedItem supplierItem(Map<String, dynamic> json) =>
    UnifiedItem.fromJson(json, supplierOnly: true);

Future<void> settle([int rounds = 6]) async {
  for (var i = 0; i < rounds; i++) {
    await Future<void>.delayed(Duration.zero);
  }
}

void main() {
  group('supplier search API contract', () {
    test('posts only the public query and clamps the limit to 20', () async {
      final api = FakeLabApi(
        onSupplierCall: (path, params) async => supplierResponse(
          items: <Map<String, dynamic>>[supplierItemJson(code: 'C17414')],
        ),
      );

      final result = await api.client.supplierSearch(' C17414 ', limit: 99);

      expect(api.countFor(LabApiRoutes.catalogSupplierSearch), 1);
      final params = api.onlyParams(LabApiRoutes.catalogSupplierSearch);
      expect(params, <String, dynamic>{'query': 'C17414', 'limit': 20});
      expect(api.countFor(LabApiRoutes.catalogSearch), 0);

      expect(result.status, SupplierSearchStatus.found);
      expect(result.kind, 'C_code'.toLowerCase());
      expect(result.coverage, 'exact');
      expect(result.items, hasLength(1));
      final item = result.items.single;
      expect(item.itemKey, 'lcsc:C17414');
      expect(item.catalogCode, 'C17414');
      expect(item.supplierOnly, isTrue);
      expect(item.source, 'lcsc_smt');
      expect(item.catalogStock, 500);
      expect(item.labQuantity, 0);
      expect(item.hasStock, isFalse);
      expect(item.labTemplateIds, isEmpty);
    });

    test('an empty query never leaves the client', () async {
      final api = FakeLabApi();
      await expectLater(
        api.client.supplierSearch('   '),
        throwsA(isA<LabApiException>()),
      );
      expect(api.countFor(LabApiRoutes.catalogSupplierSearch), 0);
    });

    test('unavailable and skipped statuses stay distinguishable', () async {
      for (final entry in <String, SupplierSearchStatus>{
        'not_found': SupplierSearchStatus.notFound,
        'unavailable': SupplierSearchStatus.unavailable,
        'skipped_non_electronic': SupplierSearchStatus.skippedNonElectronic,
      }.entries) {
        final api = FakeLabApi(
          onSupplierCall: (path, params) async =>
              supplierResponse(status: entry.key, message: '状态 ${entry.key}'),
        );
        final result = await api.client.supplierSearch('C1');
        expect(result.status, entry.value);
        expect(result.message, contains(entry.key));
      }
    });
  });

  group('merge rules', () {
    test('one C code yields one card; local identity, fields and stock win',
        () {
      final local = UnifiedItem.fromJson(
        itemJson(
          itemKey: 'lab:25',
          catalogCode: 'C17414',
          name: 'LAB-000025',
          mpn: '',
          brand: '',
          package: '',
          labQuantity: 48,
          labAvailable: 40,
          labTemplateIds: <int>[25],
          snCodes: <String>['LAB-000025'],
        ),
      );
      final supplier = supplierItem(
        supplierItemJson(
          code: 'C17414',
          name: '10kΩ 电阻',
          catalogStock: 100,
          parameters: <Map<String, dynamic>>[
            <String, dynamic>{'name': '阻值', 'value': '10kΩ'},
          ],
        ),
      );

      final merged = mergeSupplierItems(
        <UnifiedItem>[local],
        <UnifiedItem>[supplier],
      );

      expect(merged, hasLength(1));
      final card = merged.single;
      expect(card.itemKey, 'lab:25', reason: 'local identity is never replaced');
      expect(card.catalogCode, 'C17414');
      expect(card.name, 'LAB-000025', reason: 'local name wins');
      expect(card.labQuantity, 48);
      expect(card.labAvailableQuantity, 40);
      expect(card.hasStock, isTrue);
      expect(card.labTemplateIds, <int>[25]);
      expect(card.snCodes, <String>['LAB-000025']);
      expect(card.mpn, 'SUPPLIER-MPN', reason: 'supplier fills a missing field');
      expect(card.brand, '立创品牌');
      expect(card.packageName, '0805');
      expect(card.catalogStock, 100);
      expect(card.parameters.single.value, '10kΩ');
      expect(card.source, 'lcsc_smt');
      expect(card.supplierStatus, 'ready');
      expect(card.supplierOnly, isFalse);
    });

    test('different codes keep local order then supplier server order', () {
      final local = UnifiedItem.fromJson(
        itemJson(itemKey: 'lcsc:C1', catalogCode: 'C1', name: '本地一'),
      );
      final supplierA = supplierItem(supplierItemJson(code: 'C2', name: '立创二'));
      final supplierB = supplierItem(supplierItemJson(code: 'C3', name: '立创三'));
      final duplicateA = supplierItem(
        supplierItemJson(code: 'C2', name: '立创二重复'),
      );

      final merged = mergeSupplierItems(
        <UnifiedItem>[local],
        <UnifiedItem>[supplierA, supplierB, duplicateA],
      );

      expect(merged.map((item) => item.itemKey), <String>[
        'lcsc:C1',
        'lcsc:C2',
        'lcsc:C3',
      ]);
      expect(merged[1].name, '立创二');
      expect(merged.where((item) => item.catalogCode == 'C2'), hasLength(1));
    });

    test('stock-only skips pure supplier cards but enriches the same C', () {
      final local = UnifiedItem.fromJson(
        itemJson(
          itemKey: 'lcsc:C1',
          catalogCode: 'C1',
          name: '本地库存',
          labQuantity: 2,
          catalogStock: null,
        ),
      );
      final sameCode = supplierItem(supplierItemJson(code: 'C1'));
      final otherCode = supplierItem(supplierItemJson(code: 'C2'));

      final merged = mergeSupplierItems(
        <UnifiedItem>[local],
        <UnifiedItem>[sameCode, otherCode],
        stockOnly: true,
      );

      expect(merged, hasLength(1));
      expect(merged.single.itemKey, 'lcsc:C1');
      expect(merged.single.catalogStock, 500);
      expect(merged.single.hasStock, isTrue);
      expect(merged.single.supplierOnly, isFalse);
    });

    test('a later local row upgrades a supplier-only card in place', () {
      final supplier = supplierItem(supplierItemJson(code: 'C1'));
      final local = UnifiedItem.fromJson(
        itemJson(
          itemKey: 'lcsc:C1',
          catalogCode: 'C1',
          name: '本地档案',
          labQuantity: 7,
          labTemplateIds: <int>[7],
        ),
      );

      final merged = mergeLocalItems(<UnifiedItem>[supplier], <UnifiedItem>[local]);

      expect(merged, hasLength(1));
      expect(merged.single.itemKey, 'lcsc:C1');
      expect(merged.single.name, '本地档案');
      expect(merged.single.labQuantity, 7);
      expect(merged.single.hasStock, isTrue);
      expect(merged.single.catalogStock, 500);
      expect(merged.single.supplierOnly, isFalse);
    });

    test('a local identifier is never sent as a supplier query', () {
      expect(supplierSearchQuery('C17414'), 'C17414');
      expect(supplierSearchQuery(' 10uF 16V '), '10uF 16V');
      expect(supplierSearchQuery('LAB-000025'), isNull);
      expect(supplierSearchQuery('LABB:TRACE-1'), isNull);
      expect(supplierSearchQuery('   '), isNull);
    });
  });

  group('CatalogNotifier dual-source', () {
    late FakeLabApi api;
    late Completer<Map<String, dynamic>> local;
    late Completer<Map<String, dynamic>> supplier;
    late CatalogNotifier notifier;

    setUp(() {
      api = FakeLabApi();
      local = Completer<Map<String, dynamic>>();
      supplier = Completer<Map<String, dynamic>>();
      api.onCall = (path, params) => local.future;
      api.onSupplierCall = (path, params) => supplier.future;
      notifier = CatalogNotifier(
        api: api.client,
        supplierSearch: api.client.supplierSearch,
        supplierTimeout: const Duration(milliseconds: 30),
      );
    });

    tearDown(() => notifier.dispose());

    test('both requests start together, local paints first, supplier merges',
        () async {
      final pending = notifier.updateQuery(const CatalogQuery(text: 'C17414'));
      await settle();

      expect(api.countFor(LabApiRoutes.catalogSearch), 1);
      expect(api.countFor(LabApiRoutes.catalogSupplierSearch), 1);
      expect(api.onlyParams(LabApiRoutes.catalogSupplierSearch)['query'],
          'C17414');
      expect(notifier.state.supplier.status, SupplierSearchStatus.loading);

      local.complete(localPage(<Map<String, dynamic>>[
        itemJson(
          itemKey: 'lab:25',
          catalogCode: 'C17414',
          name: 'LAB-000025',
          labQuantity: 48,
          labAvailable: 40,
          labTemplateIds: <int>[25],
        ),
      ]));
      await settle();

      expect(notifier.state.items, hasLength(1));
      expect(notifier.state.items.single.itemKey, 'lab:25');
      expect(notifier.state.items.single.catalogStock, isNull);
      expect(notifier.state.supplier.status, SupplierSearchStatus.loading,
          reason: 'the supplier has not answered yet; local is already usable');

      supplier.complete(supplierResponse(
        items: <Map<String, dynamic>>[
          supplierItemJson(code: 'C17414', catalogStock: 100),
          supplierItemJson(code: 'C9', name: '立创另一个器件'),
        ],
      ));
      await pending;

      expect(notifier.state.items.map((item) => item.itemKey), <String>[
        'lab:25',
        'lcsc:C9',
      ]);
      final mergedLocal = notifier.state.items.first;
      expect(mergedLocal.name, 'LAB-000025');
      expect(mergedLocal.labQuantity, 48);
      expect(mergedLocal.catalogStock, 100);
      expect(mergedLocal.supplierStatus, 'ready');
      expect(mergedLocal.supplierOnly, isFalse);
      expect(notifier.state.items.last.supplierOnly, isTrue);
      expect(notifier.state.supplier.status, SupplierSearchStatus.found);
    });

    test('stock-only keeps local rows and never appends a pure supplier card',
        () async {
      local.complete(localPage(<Map<String, dynamic>>[
        itemJson(
          itemKey: 'lcsc:C1',
          catalogCode: 'C1',
          name: '本地库存',
          labQuantity: 3,
        ),
      ]));
      supplier.complete(supplierResponse(items: <Map<String, dynamic>>[
        supplierItemJson(code: 'C1', catalogStock: 500),
        supplierItemJson(code: 'C2', catalogStock: 900),
      ]));

      await notifier.updateQuery(
        const CatalogQuery(text: 'C1', stockOnly: true),
      );

      expect(notifier.state.items, hasLength(1));
      expect(notifier.state.items.single.itemKey, 'lcsc:C1');
      expect(notifier.state.items.single.catalogStock, 500);
      expect(notifier.state.items.single.hasStock, isTrue);
    });

    test('a supplier failure is an independent status and keeps local rows',
        () async {
      local.complete(localPage(<Map<String, dynamic>>[
        itemJson(itemKey: 'lcsc:C1', catalogCode: 'C1', name: '本地结果'),
      ]));
      supplier.completeError(
        businessFailure('RATE_LIMITED', '立创请求过于频繁。'),
      );

      await notifier.updateQuery(const CatalogQuery(text: 'C1'));

      expect(notifier.state.items.single.name, '本地结果');
      expect(notifier.state.error, isNull);
      expect(notifier.state.supplier.status, SupplierSearchStatus.unavailable);
      expect(notifier.state.supplier.message, isNotEmpty);
    });

    test('a supplier timeout does not block the local result', () async {
      local.complete(localPage(<Map<String, dynamic>>[
        itemJson(itemKey: 'lcsc:C1', catalogCode: 'C1', name: '本地结果'),
      ]));

      await notifier.updateQuery(const CatalogQuery(text: 'C1'));

      expect(notifier.state.items.single.name, '本地结果');
      expect(notifier.state.error, isNull);
      expect(notifier.state.supplier.status, SupplierSearchStatus.unavailable);
      expect(notifier.state.supplier.message, contains('超时'));
    });

    test('a stale supplier response never lands in a newer query', () async {
      final staleSupplier = Completer<Map<String, dynamic>>();
      var supplierCalls = 0;
      api.onSupplierCall = (path, params) {
        supplierCalls++;
        if (supplierCalls == 1) return staleSupplier.future;
        return Future<Map<String, dynamic>>.value(
          supplierResponse(items: <Map<String, dynamic>>[
            supplierItemJson(code: 'C2', name: '新查询的立创结果'),
          ]),
        );
      };
      api.onCall = (path, params) async {
        final text = params['query'];
        return localPage(<Map<String, dynamic>>[
          itemJson(
            itemKey: 'lcsc:$text',
            catalogCode: text as String,
            name: '本地 $text',
          ),
        ]);
      };

      final old = notifier.updateQuery(const CatalogQuery(text: 'C1'));
      await settle();
      await notifier.updateQuery(const CatalogQuery(text: 'C2'));
      await settle();

      staleSupplier.complete(supplierResponse(items: <Map<String, dynamic>>[
        supplierItemJson(code: 'C1', name: '旧查询立创结果'),
      ]));
      await old;
      await settle();

      expect(notifier.state.items.map((item) => item.catalogCode),
          <String>['C2']);
      expect(
        notifier.state.items.any((item) => item.name == '旧查询立创结果'),
        isFalse,
      );
    });

    test('both sources empty confirms "not found"; local error stays an error',
        () async {
      local.complete(localPage(const <Map<String, dynamic>>[]));
      supplier.complete(supplierResponse(
        status: 'not_found',
        items: const <Map<String, dynamic>>[],
        message: '立创未找到匹配器件。',
      ));
      await notifier.updateQuery(const CatalogQuery(text: 'C999999'));
      expect(notifier.state.isEmpty, isTrue);
      expect(notifier.state.supplier.status, SupplierSearchStatus.notFound);

      final failing = FakeLabApi();
      failing.onCall = (path, params) async =>
          throw businessFailure('NETWORK_ERROR', '无法连接服务器。');
      failing.onSupplierCall = (path, params) async =>
          supplierResponse(items: <Map<String, dynamic>>[]);
      final failedNotifier = CatalogNotifier(
        api: failing.client,
        supplierSearch: failing.client.supplierSearch,
      );
      addTearDown(failedNotifier.dispose);
      await failedNotifier.updateQuery(const CatalogQuery(text: 'C1'));

      expect(failedNotifier.state.error, '无法连接服务器。');
      expect(failedNotifier.state.isEmpty, isFalse,
          reason: 'a local failure is not "no results"');
    });
  });

  group('CatalogSuggestField dual-source', () {
    late FakeLabApi api;
    late Completer<Map<String, dynamic>> local;
    late Completer<Map<String, dynamic>> supplier;
    late List<UnifiedItem> picks;

    Widget harness() => ProviderScope(
          overrides: <Override>[
            labApiProvider.overrideWithValue(api.client),
            catalogSupplierSearchProvider.overrideWithValue(
              (query, {int limit = LabApiClient.defaultSupplierLimit}) =>
                  api.client.supplierSearch(query, limit: limit),
            ),
          ],
          child: MaterialApp(
            home: Scaffold(
              body: Padding(
                padding: const EdgeInsets.all(16),
                child: CatalogSuggestField(
                  debounce: const Duration(milliseconds: 10),
                  onSelected: picks.add,
                ),
              ),
            ),
          ),
        );

    setUp(() {
      api = FakeLabApi();
      picks = <UnifiedItem>[];
    });

    /// Completers must be created inside the fake-async widget zone.
    void useCompleters() {
      local = Completer<Map<String, dynamic>>();
      supplier = Completer<Map<String, dynamic>>();
      api.onCall = (path, params) => local.future;
      api.onSupplierCall = (path, params) => supplier.future;
    }

    Future<void> search(WidgetTester tester, String text) async {
      await tester.enterText(find.byType(TextField), text);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 30));
      await tester.pump();
    }

    testWidgets('local rows show first and supplier facts join the same card',
        (tester) async {
      useCompleters();
      await tester.pumpWidget(harness());
      await search(tester, 'C17414');

      expect(api.countFor(LabApiRoutes.catalogSearch), 1);
      expect(api.countFor(LabApiRoutes.catalogSupplierSearch), 1);
      expect(find.text('正在检索器件资料…'), findsOneWidget);

      local.complete(localPage(<Map<String, dynamic>>[
        itemJson(
          itemKey: 'lab:25',
          catalogCode: 'C17414',
          name: 'LAB-000025',
          labQuantity: 48,
          labTemplateIds: <int>[25],
        ),
      ]));
      await tester.pump();
      await tester.pump();
      await tester.pump();

      expect(find.text('LAB-000025'), findsOneWidget);
      expect(find.text('正在补入立创商城资料…'), findsOneWidget);
      expect(picks, isEmpty, reason: 'showing a result must not select it');

      supplier.complete(supplierResponse(items: <Map<String, dynamic>>[
        supplierItemJson(code: 'C17414', catalogStock: 100),
      ]));
      await tester.pump();
      await tester.pump();

      expect(find.text('LAB-000025'), findsOneWidget);
      expect(find.text('C17414'), findsWidgets);
      expect(find.textContaining('供货 100'), findsOneWidget);
      expect(find.text('正在补入立创商城资料…'), findsNothing);
      expect(picks, isEmpty);

      await tester.tap(find.text('LAB-000025'));
      await tester.pump();
      expect(picks.single.itemKey, 'lab:25');
      expect(api.countFor(LabApiRoutes.inventoryReceipt), 0);
    });

    testWidgets('a supplier failure leaves the local suggestion selectable',
        (tester) async {
      useCompleters();
      await tester.pumpWidget(harness());
      await search(tester, 'C17414');

      local.complete(localPage(<Map<String, dynamic>>[
        itemJson(
          itemKey: 'lcsc:C17414',
          catalogCode: 'C17414',
          name: '本地资料卡',
        ),
      ]));
      await tester.pump();
      await tester.pump();
      expect(find.text('本地资料卡'), findsOneWidget);

      supplier.completeError(businessFailure('RATE_LIMITED', '立创限流'));
      await tester.pump();
      await tester.pump();

      expect(find.text('本地资料卡'), findsOneWidget);
      expect(find.textContaining('立创查询暂时不可用'), findsOneWidget);
      expect(picks, isEmpty);

      await tester.tap(find.text('本地资料卡'));
      await tester.pump();
      expect(picks.single.itemKey, 'lcsc:C17414');
    });

    testWidgets('a supplier-only candidate is selectable, never auto-committed',
        (tester) async {
      useCompleters();
      await tester.pumpWidget(harness());
      await search(tester, '10uF');

      local.complete(localPage(const <Map<String, dynamic>>[]));
      await tester.pump();
      await tester.pump();
      expect(find.text('本地无匹配，正在查询立创商城…'), findsOneWidget);

      supplier.complete(supplierResponse(
        kind: 'keyword',
        query: '10uF',
        coverage: 'first_page',
        items: <Map<String, dynamic>>[
          supplierItemJson(
            code: 'C2',
            name: '10uF 立创候选',
            source: 'lcsc_search',
            catalogStock: null,
          ),
        ],
      ));
      await tester.pump();
      await tester.pump();

      expect(find.text('10uF 立创候选'), findsOneWidget);
      expect(find.text('立创资料'), findsOneWidget);
      expect(picks, isEmpty);

      await tester.tap(find.text('10uF 立创候选'));
      await tester.pump();
      expect(picks.single.itemKey, 'lcsc:C2');
      expect(api.countFor(LabApiRoutes.inventoryReceipt), 0);
    });
  });
}