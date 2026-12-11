import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:lab_inventory_client/features/warehouse/screens/inventory_manage_screen.dart';
import 'package:lab_inventory_client/features/warehouse/screens/project_placeholder_screen.dart';
import 'package:lab_inventory_client/features/warehouse/screens/stock_overview_screen.dart';
import 'package:lab_inventory_client/features/warehouse/warehouse_routes.dart';
import 'package:lab_inventory_client/features/warehouse/warehouse_section.dart';

/// The tray's four tabs and the router's four branches must agree.
///
/// `WarehouseShell` maps `navigationShell.currentIndex` straight onto
/// `WarehouseSection.values[index]`, so branch order IS the tab order. When the
/// enum was reordered (器件库 moved ahead of 仓位) the branches kept the old
/// order, which meant tapping 器件库 would have opened 仓位. These tests pin the
/// two orders to each other so that can never happen silently again.
void main() {
  /// The route a branch index actually lands on, read off the branch list rather
  /// than from `rootForBranch` - the point is to catch the two disagreeing.
  String branchRootPath(int index) {
    final route = warehouseBranches[index].routes.single as GoRoute;
    return route.path;
  }

  group('branch order matches the tray order', () {
    test('every section owns the branch at its own index', () {
      expect(WarehouseSection.values, hasLength(warehouseBranches.length));

      for (final section in WarehouseSection.values) {
        final root = branchRootPath(section.branchIndex);
        expect(
          WarehouseRoutes.rootForBranch(section.branchIndex),
          root,
          reason: '${section.name} is tab ${section.index} but '
              'rootForBranch(${section.index}) does not point at its own route',
        );
      }
    });

    test('the four branch roots are the four known paths, in tray order', () {
      expect(
        <String>[
          for (var i = 0; i < warehouseBranches.length; i++) branchRootPath(i),
        ],
        <String>[
          WarehouseRoutes.overview,
          WarehouseRoutes.catalog,
          WarehouseRoutes.locations,
          WarehouseRoutes.projects,
        ],
      );
      expect(WarehouseRoutes.overview, '/stock');
      expect(WarehouseRoutes.catalog, '/catalog');
      expect(WarehouseRoutes.locations, '/stock/locations');
      expect(WarehouseRoutes.projects, '/stock/projects');
    });

    test('the sections are in the order the operator sketched', () {
      expect(
        WarehouseSection.values.map((s) => s.label).toList(),
        <String>['库存概览', '器件库', '仓位', '项目'],
      );
    });
  });

  group('the 项目 placeholder', () {
    testWidgets('says the feature is not built yet, and nothing more',
        (tester) async {
      await tester.pumpWidget(
        const MaterialApp(home: ProjectPlaceholderScreen()),
      );
      await tester.pumpAndSettle();

      expect(find.text('项目功能开发中'), findsOneWidget);
      expect(
        find.textContaining('交互式 BOM'),
        findsWidgets,
        reason: 'the operator said the 项目 screen will bring in the 嘉立创 '
            'interactive BOM, so the placeholder must say what is coming, not '
            'just that it is empty',
      );
      // A placeholder must not look like a working screen: no buttons that
      // silently do nothing.
      expect(find.byType(ElevatedButton), findsNothing);
      expect(find.byType(FilledButton), findsNothing);
    });

    testWidgets('carries no operation entries', (tester) async {
      await tester.pumpWidget(
        const MaterialApp(home: ProjectPlaceholderScreen()),
      );
      await tester.pumpAndSettle();

      // The six operations moved to the top of 器件库; a second copy here would
      // be the 作业 tab coming back through the side door.
      for (final title in <String>['入库', '领料', '货架拣货', '归还', '标签打印', '历史追溯']) {
        expect(find.text(title), findsNothing, reason: title);
      }
    });
  });

  group('the removed 作业 tab', () {
    test('no section, route or branch is left for it', () {
      expect(WarehouseSection.values.map((s) => s.name),
          isNot(contains('manage')));
      expect(
        warehouseBranches
            .expand((b) => b.routes)
            .map((r) => (r as GoRoute).path)
            .toList(),
        isNot(contains('/stock/manage')),
      );
    });

    test('the six operations are no longer owned by a screen of their own', () {
      // InventoryManageScreen still exists as the source the 器件库 block is
      // built from; what must be gone is the ROUTE that made it a tab.
      expect(InventoryManageScreen, isNotNull);
      expect(
        warehouseBranches
            .expand((b) => b.routes)
            .whereType<GoRoute>()
            .map((r) => r.name)
            .toList(),
        isNot(contains('warehouseManage')),
      );
    });

    test('the overview is still branch 0', () {
      expect(
        branchRootPath(0),
        WarehouseRoutes.overview,
        reason: 'the signed-in home is the overview; if branch 0 moved, the '
            'landing page moved with it',
      );
      expect(StockOverviewScreen, isNotNull);
    });
  });
}
