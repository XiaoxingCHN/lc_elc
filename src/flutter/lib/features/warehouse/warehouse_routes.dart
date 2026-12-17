import 'package:go_router/go_router.dart';

import '../../../routes/navigator_keys.dart';
import '../../../widgets/lab_ui.dart';
import '../unified/screens/unified_catalog_screen.dart';
import '../unified/unified_routes.dart';
import 'screens/ibom_viewer_screen.dart';
import 'screens/location_contents_screen.dart';
import 'screens/location_overview_screen.dart';
import 'screens/project_detail_screen.dart';
import 'screens/projects_screen.dart';
import 'screens/stock_overview_screen.dart';

/// Paths of the four warehouse sections.
///
/// The sections are branches of ONE shell route, so each keeps its own
/// navigation stack: opening a part's detail from 器件库 and coming back lands
/// on 器件库, not on whatever the operator last looked at in another section.
///
/// The operational pages (入库 / 领料 / 归还 / 标签 / 历史) are NOT here. They
/// stay at the top level (`UnifiedRoutes`) and are pushed full-screen, so a deep
/// link, a scanner intent and the back button behave exactly as before.
///
/// There is deliberately no `/stock/manage`. 库存管理 used to be the fourth
/// branch; the operator's instruction was 「不需要专门开个作业」 - an operation is
/// something you DO, not something you LOOK AT, so it no longer owns a tab. Its
/// six entries are on the 器件库 screen now, which is also the only place
/// 货架拣货 (`UnifiedRoutes.picking`) was reachable from, so dropping the route
/// without moving them would have orphaned that flow.
class WarehouseRoutes {
  const WarehouseRoutes._();

  /// 库存概览 - the signed-in landing.
  static const String overview = '/stock';

  /// 器件库 - the existing unified library, unchanged.
  static const String catalog = UnifiedRoutes.catalog;

  /// 仓位速览.
  static const String locations = '/stock/locations';

  /// One location's contents. `:id` is the `stock.location` id.
  static const String locationContentsPath = '/stock/locations/:id';

  /// 项目中心与 2D iBOM.
  static const String projects = '/stock/projects';

  static String locationContents(int id) => '/stock/locations/$id';

  static String projectDetail(int id) => '/stock/projects/$id';

  static String boardIbom(int projectId, int boardId, {String? boardName}) {
    final path = '/stock/projects/$projectId/boards/$boardId/ibom';
    if (boardName == null || boardName.trim().isEmpty) return path;
    return Uri(
      path: path,
      queryParameters: <String, String>{'name': boardName.trim()},
    ).toString();
  }

  /// Section root for a branch index (the shell's four `initialLocation`s).
  ///
  /// Derived from [warehouseBranches] rather than a hand-written switch: the
  /// shell maps `navigationShell.currentIndex` straight onto
  /// `WarehouseSection.values[index]`, so a switch that lists the same four
  /// paths a second time is one more place for the two orders to drift apart.
  /// That drift was real: when 器件库 moved ahead of 仓位 in the enum, this
  /// switch kept the old order and tapping 器件库 would have opened 仓位.
  static String rootForBranch(int index) {
    final branch = warehouseBranches[index];
    return (branch.routes.first as GoRoute).path;
  }
}

/// The four branches, in [WarehouseSection] order.
///
/// Each branch has a root and - where it needs one - its own child route, so
/// pushing a detail inside a section keeps that section's stack.
///
/// Order is load-bearing and is asserted by `warehouse_routes_test.dart`:
/// index 0 库存概览, 1 器件库, 2 仓位, 3 项目.
final List<StatefulShellBranch> warehouseBranches = <StatefulShellBranch>[
  // 0 - 库存概览
  StatefulShellBranch(
    routes: <RouteBase>[
      GoRoute(
        path: WarehouseRoutes.overview,
        name: 'warehouseOverview',
        builder: (context, state) => const StockOverviewScreen(),
      ),
    ],
  ),
  // 1 - 器件库 (the existing screen, unchanged)
  StatefulShellBranch(
    routes: <RouteBase>[
      GoRoute(
        path: WarehouseRoutes.catalog,
        name: 'warehouseCatalog',
        builder: (context, state) => UnifiedCatalogScreen(
          initialQuery: state.uri.queryParameters['query'],
          initialCategoryId:
              int.tryParse(state.uri.queryParameters['category_id'] ?? ''),
          offline: UnifiedRoutes.isOffline(state.uri.queryParameters),
        ),
      ),
    ],
  ),
  // 2 - 仓位速览 (+ one location's contents)
  StatefulShellBranch(
    routes: <RouteBase>[
      GoRoute(
        path: WarehouseRoutes.locations,
        name: 'warehouseLocations',
        builder: (context, state) => const LocationOverviewScreen(),
        routes: <RouteBase>[
          GoRoute(
            path: ':id',
            name: 'warehouseLocationContents',
            builder: (context, state) => LocationContentsScreen(
              locationId: int.tryParse(state.pathParameters['id'] ?? '') ?? 0,
            ),
          ),
        ],
      ),
    ],
  ),
  // 3 - 项目中心 (+ 项目详情 + 原生 2D iBOM)
  StatefulShellBranch(
    routes: <RouteBase>[
      GoRoute(
        path: WarehouseRoutes.projects,
        name: 'warehouseProjects',
        builder: (context, state) => const ProjectsScreen(),
        routes: <RouteBase>[
          GoRoute(
            path: ':id',
            name: 'warehouseProjectDetail',
            builder: (context, state) => ProjectDetailScreen(
              projectId: int.tryParse(state.pathParameters['id'] ?? '') ?? 0,
            ),
            routes: <RouteBase>[
              GoRoute(
                path: 'boards/:boardId/ibom',
                name: 'warehouseBoardIbom',
                parentNavigatorKey: rootNavigatorKey,
                builder: (context, state) {
                  final projectId =
                      int.tryParse(state.pathParameters['id'] ?? '') ?? 0;
                  final boardId =
                      int.tryParse(state.pathParameters['boardId'] ?? '') ?? 0;
                  return LabPageFrame(
                    fallbackLocation: WarehouseRoutes.projectDetail(projectId),
                    child: IbomViewerScreen(
                      projectId: projectId,
                      boardId: boardId,
                      boardName: state.uri.queryParameters['name'],
                    ),
                  );
                },
              ),
            ],
          ),
        ],
      ),
    ],
  ),
];
