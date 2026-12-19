import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:lab_inventory_client/features/warehouse/screens/inventory_manage_screen.dart';
import 'package:lab_inventory_client/features/warehouse/screens/projects_screen.dart';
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

  group('the 项目 branch', () {
    test('ProjectsScreen replaces ProjectPlaceholderScreen on branch 3', () {
      expect(ProjectsScreen, isNotNull);
      final root = warehouseBranches[3].routes.single as GoRoute;
      expect(root.path, WarehouseRoutes.projects);
      expect(
        root.routes.whereType<GoRoute>().map((r) => r.path),
        contains(':id'),
      );
    });

    test('V5 removes the native 2D iBOM route; Web owns the only viewer', () {
      final root = warehouseBranches[3].routes.single as GoRoute;
      final nestedPaths = <String>[];
      void collect(List<RouteBase> routes) {
        for (final route in routes) {
          if (route is GoRoute) {
            nestedPaths.add(route.path);
            collect(route.routes);
          }
        }
      }

      collect(root.routes);
      expect(
        nestedPaths.where((path) => path.contains('ibom')),
        isEmpty,
        reason: 'Flutter must not register a second native iBOM viewer route',
      );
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
