import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lab_inventory_client/features/unified/models/session_scope.dart';
import 'package:lab_inventory_client/features/unified/models/unified_item.dart';
import 'package:lab_inventory_client/features/unified/providers/cache_writer_providers.dart';
import 'package:lab_inventory_client/features/unified/providers/unified_providers.dart';
import 'package:lab_inventory_client/features/unified/services/asset_cache.dart';
import 'package:lab_inventory_client/services/lab_api_client.dart';

import 'fake_lab_api.dart';

export 'fake_lab_api.dart';

/// Shared harness for tests that pump the real `UnifiedCatalogScreen`.
///
/// `ui_layout_test.dart`, `glass_screens_evidence_test.dart` and
/// `offline_catalog_test.dart` each grew their own copy of this setup. This one
/// exists so a test that needs the catalog page AND a recorded API can say what
/// it means instead of re-deriving the overrides.
///
/// Everything is in-memory. The asset-cache directory resolver THROWS, so a test
/// that accidentally performs file I/O inside the widget test's fakeAsync fails
/// loudly instead of hanging; the cache writer is a no-op for the same reason
/// (real writes never complete under fakeAsync).
class NoopCacheWriter implements CatalogCacheWriter {
  const NoopCacheWriter();

  @override
  void pinItemAssets(List<({String url, MediaKind kind})> assets) {}

  @override
  void saveDetail(String itemKey, Map<String, dynamic> data) {}

  @override
  void savePublicPage(List<UnifiedItem> items) {}
}

/// One hostile catalog row: long CJK brand, long model name, seven-digit
/// quantities. This is the shape that finds overflow, so it is the default.
Map<String, dynamic> hostileItemJson({
  String itemKey = 'lcsc:C225521',
  String catalogCode = 'C225521',
  String name = '贴片电容 100nF 50V X7R 0603',
}) {
  return itemJson(
    itemKey: itemKey,
    catalogCode: catalogCode,
    name: name,
    mpn: 'CL10B104KB8NNNC-非常长的型号后缀',
    brand: '三星电机三星电机三星电机',
    package: '0603',
    labQuantity: 1234567,
    catalogStock: 7654321,
    labTemplateIds: <int>[42, 43],
    snCodes: <String>['LAB-000001', 'LAB-000002'],
    parameters: <Map<String, dynamic>>[
      <String, dynamic>{'code': 'param_1', 'name': '容值', 'value': '10uF'},
    ],
  );
}

/// A `FakeLabApi` that answers the catalog endpoints and the inventory bootstrap.
///
/// The bootstrap case matters: `ui_layout_test.dart`'s fake THROWS on any
/// unhandled path, so a screen that watches `inventoryBootstrapProvider`
/// without this case turns every layout test into an unexpected-endpoint
/// failure rather than a layout failure.
///
/// [permissions] is the server's raw payload. The default is an EMPTY map, which
/// `InventoryPermissions.fromJson` maps to `unknown` - so by default every
/// operation stays enabled, which is the rule the removed 作业 screen used.
FakeLabApi catalogApi({
  List<Map<String, dynamic>>? items,
  Map<String, dynamic>? permissions,
}) {
  final api = FakeLabApi();
  api.onCall = (path, params) async {
    switch (path) {
      case LabApiRoutes.catalogSearch:
        final rows = items ?? <Map<String, dynamic>>[hostileItemJson()];
        return <String, dynamic>{
          'items': rows,
          'next_cursor': null,
          'total': rows.length,
          'inventory_revision': 'rev-1',
        };
      case LabApiRoutes.catalogCategories:
        return <String, dynamic>{'categories': <dynamic>[]};
      case LabApiRoutes.catalogFacets:
        return <String, dynamic>{
          'brands': <dynamic>[],
          'packages': <dynamic>[],
          'parameters': <dynamic>[],
        };
      case LabApiRoutes.inventoryBootstrap:
        return <String, dynamic>{
          'locations': <dynamic>[],
          'borrowers': <dynamic>[],
          'permissions': permissions ?? <String, dynamic>{},
          'inventory_revision': 'rev-1',
        };
      default:
        throw StateError('catalogApi: unexpected call to $path');
    }
  };
  return api;
}

/// Pins the window to a REAL size.
///
/// This is the only reliable way to constrain a widget test: wrapping a widget
/// in a `SizedBox` does not constrain an inner `LayoutBuilder`, and an outer
/// `MediaQuery` is overwritten by `MaterialApp`.
void useSurface(WidgetTester tester, Size size) {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
}

/// Wraps [child] in the provider overrides the catalog screen needs.
///
/// No router is installed: `UnifiedCatalogScreen` only calls `context.push` from
/// callbacks, so a test that never taps an operation does not need one.
Widget wrapCatalog(Widget child, {FakeLabApi? api}) {
  return ProviderScope(
    overrides: <Override>[
      labApiProvider.overrideWithValue((api ?? catalogApi()).client),
      // PROOF that these tests do no file I/O: the resolver throws if anything
      // ever tries to touch the cache directory.
      assetCacheDirectoryProvider.overrideWithValue(
        () async => throw StateError(
          'catalog tests must not touch the cache directory',
        ),
      ),
      effectiveSessionScopeProvider.overrideWithValue(
        const LabSessionScope(baseUrl: 'http://a:8069', database: 'db', uid: 1),
      ),
      catalogCacheWriterProvider.overrideWithValue(const NoopCacheWriter()),
    ],
    child: MaterialApp(
      theme: ThemeData(splashFactory: InkRipple.splashFactory),
      home: child,
    ),
  );
}

/// Pumps [child] (the catalog screen by default) under [size] and settles the
/// first frames. Returns the API so a test can assert on what was requested.
Future<FakeLabApi> pumpCatalogWith(
  WidgetTester tester, {
  required FakeLabApi api,
  required Size size,
  required Widget child,
}) async {
  useSurface(tester, size);
  await tester.pumpWidget(wrapCatalog(child, api: api));
  await tester.pump(const Duration(milliseconds: 50));
  await tester.pump(const Duration(milliseconds: 50));
  return api;
}
