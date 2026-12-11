import 'package:lab_inventory_client/widgets/lab_ui.dart';

import 'dart:async';

import '../../../screens/lan_acceleration_sheet.dart';
import '../../../updates/update_ui.dart';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../models/catalog_query.dart';
import '../models/catalog_supplier.dart';
import '../models/inventory.dart';
import '../models/unified_item.dart';
import '../providers/catalog_providers.dart';
import '../providers/inventory_providers.dart';
import '../providers/offline_providers.dart';
import '../unified_routes.dart';
import '../widgets/category_sidebar.dart';
import '../widgets/catalog_search_field.dart';
import '../widgets/filter_panel.dart';
import '../widgets/item_card.dart';
import '../widgets/status_banner.dart';
import '../widgets/catalog_fetch_panel.dart';
import '../widgets/status_views.dart';
import '../widgets/warehouse_operations_sheet.dart';
import 'offline_views.dart';

/// THE unified component library - the app's single entry point for materials.
///
/// There is deliberately no separate "internal stock library" and "LCSC library"
/// screen: one server query merges captured catalog data with local materials,
/// one card per canonical identity, in-stock first (a server-side global order).
///
/// Responsive behaviour:
///   * width >= 900 (Windows / Linux desktop, landscape tablet): category sidebar
///     on the left, grid on the right, filters in an end drawer;
///   * width < 900 (phone): grid with a toolbar; the whole filter panel is folded
///     into the navigation drawer.
///
/// Two things live here because of the 2026-12-06 tray rebuild:
///   * [CatalogSearchField] - a search box above the grid. The only search field
///     used to be inside the filter Drawer, so the page itself had none.
///   * [WarehouseOperationsButton] - the six warehouse operations, which lost
///     their tab when 作业 was removed. 货架拣货 is reachable from nowhere else.
class UnifiedCatalogScreen extends ConsumerStatefulWidget {
  const UnifiedCatalogScreen({
    super.key,
    this.initialQuery,
    this.initialCategoryId,
    this.offline = false,
  });

  /// Optional deep-link values (e.g. from the home screen search box).
  final String? initialQuery;
  final int? initialCategoryId;

  /// Public offline mode (`/catalog?offline=1`): the SAME library, read-only, with
  /// no session. The offline view is rendered by [OfflineCatalogView].
  final bool offline;

  @override
  ConsumerState<UnifiedCatalogScreen> createState() =>
      _UnifiedCatalogScreenState();
}

class _UnifiedCatalogScreenState extends ConsumerState<UnifiedCatalogScreen> {
  bool _grid = true;
  bool _bootstrapped = false;

  /// Kept as a raw controller: `ref` may no longer be used in [dispose], but the
  /// offline flag must still be cleared when the browser is left.
  StateController<bool>? _offlineMode;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      if (widget.offline) {
        // Publish the mode so every media widget reads the public cache and no
        // credential is ever used while browsing offline.
        final controller = ref.read(offlineCatalogModeProvider.notifier);
        _offlineMode = controller;
        controller.state = true;
        return;
      }
      _bootstrap();
    });
  }

  @override
  void dispose() {
    // Leaving the offline browser must not leave the app in offline mode.
    _offlineMode?.state = false;
    super.dispose();
  }

  void _bootstrap() {
    if (!mounted || _bootstrapped) return;
    _bootstrapped = true;

    final notifier = ref.read(catalogProvider.notifier);
    final query = ref.read(catalogQueryProvider);
    final wantsQuery =
        (widget.initialQuery?.trim().isNotEmpty ?? false) ||
        widget.initialCategoryId != null;

    if (wantsQuery) {
      unawaited(
        notifier.updateQuery(
          query.copyWith(
            text: widget.initialQuery?.trim() ?? query.text,
            categoryId: widget.initialCategoryId ?? query.categoryId,
          ),
        ),
      );
      return;
    }

    final state = ref.read(catalogProvider);
    if (state.items.isEmpty && !state.loading && state.error == null) {
      unawaited(notifier.refresh());
    }
  }

  void _selectCategory(int? categoryId) {
    final query = ref.read(catalogQueryProvider);
    if (query.categoryId == categoryId) return;
    unawaited(
      ref
          .read(catalogProvider.notifier)
          .updateQuery(query.copyWith(categoryId: categoryId)),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (widget.offline) {
      // The offline browser is the same library with a read-only body: one route,
      // one card widget, no second library screen.
      return Scaffold(
        appBar: LabAppBar(
          leading: const LabBackButton(fallbackLocation: '/login'),
          title: const Text('仓库（离线缓存）'),
          actions: <Widget>[
            IconButton(
              tooltip: '重新读取本机缓存',
              onPressed: () => ref.invalidate(offlineCatalogEntriesProvider),
              icon: const Icon(Icons.refresh),
            ),
          ],
        ),
        body: const OfflineCatalogView(),
      );
    }

    return LayoutBuilder(
      builder: (context, constraints) {
        final wide = constraints.maxWidth >= 900;
        final selectedCategory = ref.watch(
          catalogProvider.select((state) => state.query.categoryId),
        );

        final body = _CatalogBody(
          grid: _grid,
          wide: wide,
          onToggleView: () => setState(() => _grid = !_grid),
        );

        // Permissions for the operations sheet. `valueOrNull` is null while the
        // request is in flight or after it failed, and `unknown` keeps every
        // entry enabled - the rule the removed 作业 screen used.
        final permissions = ref.watch(inventoryBootstrapProvider).valueOrNull
                ?.permissions ??
            InventoryPermissions.unknown;

        return Scaffold(
          appBar: LabAppBar(
            title: const Text('仓库'),
            actions: <Widget>[
              const _MoreMenu(),
              WarehouseOperationsButton(
                permissions: permissions,
                onOpen: (route) => context.push(route),
              ),
              IconButton(
                tooltip: _grid ? '切换为列表' : '切换为网格',
                onPressed: () => setState(() => _grid = !_grid),
                icon: Icon(_grid ? Icons.view_list : Icons.grid_view),
              ),
              IconButton(
                tooltip: '刷新',
                onPressed: () {
                  unawaited(ref.read(catalogProvider.notifier).refresh());
                  // Permissions may be why an entry looked locked.
                  ref.invalidate(inventoryBootstrapProvider);
                },
                icon: const Icon(Icons.refresh),
              ),
              _FilterButton(wide: wide),
              const SizedBox(width: 4),
            ],
          ),
          // Phones: everything folds into the drawer ("折叠筛选drawer").
          drawer: wide
              ? null
              : const FilterDrawer(child: FilterPanel(showCategories: true)),
          // Desktop: filters stay reachable without stealing grid width.
          endDrawer: wide ? const FilterDrawer(child: FilterPanel()) : null,
          // No floating 采购入库 button: the operations sheet's 入库 entry
          // opens the same `/receipt/prepare` route, and a sixth app-bar
          // action is what squeezed the 仓库 title out at 390px.
          body: wide
              ? Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: <Widget>[
                    CategorySidebar(
                      selectedId: selectedCategory,
                      onSelected: _selectCategory,
                    ),
                    const VerticalDivider(width: 1),
                    Expanded(child: body),
                  ],
                )
              : body,
        );
      },
    );
  }
}

/// The two app-level settings, behind ONE app-bar button.
///
/// They used to be two icons, one slot each. Measured on the shipped theme:
/// every app-bar action is a 48px `IconButton`, so the title's budget is
/// `width - 92 - 48 * actions`. At 390px five actions leave 仓库 its full 40px
/// and a sixth leaves it 10px, and `AppBar` clips the title silently instead of
/// overflowing - which is why `findsOneWidget` kept passing.
///
/// The operator asked for the 库存操作 button WITHOUT losing the title, so the
/// two settings share a slot rather than the title losing one. Both keep their
/// original names and icons inside the menu.
class _MoreMenu extends StatelessWidget {
  const _MoreMenu();

  @override
  Widget build(BuildContext context) {
    return PopupMenuButton<String>(
      tooltip: '更多',
      icon: const Icon(Icons.more_vert),
      onSelected: (value) {
        // Safe to open a sheet here: `PopupMenuButton` pops the menu route
        // first and only then calls `onSelected` (`showMenu(...).then(...)` in
        // popup_menu.dart), so the sheet lands on the page, not on the menu.
        switch (value) {
          case 'lan':
            showLanAcceleration(context);
          case 'update':
            showClientUpdates(context);
        }
      },
      itemBuilder: (context) => const <PopupMenuEntry<String>>[
        PopupMenuItem<String>(
          value: 'lan',
          child: Row(
            children: <Widget>[
              Icon(Icons.speed, size: 20),
              SizedBox(width: 12),
              Text('服务器与内网加速'),
            ],
          ),
        ),
        PopupMenuItem<String>(
          value: 'update',
          child: Row(
            children: <Widget>[
              Icon(Icons.system_update_alt, size: 20),
              SizedBox(width: 12),
              Text('关于与更新'),
            ],
          ),
        ),
      ],
    );
  }
}

/// Toolbar button that opens the filter drawer and shows how many filters are on.
class _FilterButton extends ConsumerWidget {
  const _FilterButton({required this.wide});

  final bool wide;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final count = ref.watch(
      catalogProvider.select((state) => state.query.activeFilterCount),
    );
    return IconButton(
      tooltip: '筛选条件',
      onPressed: () {
        final scaffold = Scaffold.maybeOf(context);
        if (scaffold == null) return;
        if (wide) {
          scaffold.openEndDrawer();
        } else {
          scaffold.openDrawer();
        }
      },
      icon: Badge(
        isLabelVisible: count > 0,
        label: Text('$count'),
        child: const Icon(Icons.tune),
      ),
    );
  }
}

class _CatalogBody extends ConsumerWidget {
  const _CatalogBody({
    required this.grid,
    required this.wide,
    required this.onToggleView,
  });

  final bool grid;
  final bool wide;
  final VoidCallback onToggleView;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final state = ref.watch(catalogProvider);
    final theme = Theme.of(context);

    // The search box is OUTSIDE every state branch below, on purpose: it is the
    // one control that must stay reachable when the list is loading, empty or
    // failed, because "type a different term" is the fix for all three. Putting
    // it inside the `Column` would have hidden it exactly then.
    final search = const CatalogSearchField();

    if (state.loading && state.items.isEmpty) {
      return Column(
        children: <Widget>[
          search,
          const Expanded(child: LoadingView(label: '正在检索已采集资料…')),
        ],
      );
    }
    if (state.error != null && state.items.isEmpty) {
      return Column(
        children: <Widget>[
          search,
          Expanded(
            child: ErrorView(
              message: state.error!,
              code: state.errorCode,
              onRetry: () =>
                  unawaited(ref.read(catalogProvider.notifier).refresh()),
            ),
          ),
        ],
      );
    }
    if (state.items.isEmpty && state.supplierLoading) {
      // The LOCAL half finished with no rows; the supplier is still working.
      // "No result" would be premature until both sources answered.
      return Column(
        children: <Widget>[
          search,
          const Expanded(child: LoadingView(label: '本地暂无结果，正在查询立创商城…')),
        ],
      );
    }
    if (state.isEmpty) {
      return Column(
        children: <Widget>[
          search,
          Expanded(child: _buildEmpty(context, ref, state)),
        ],
      );
    }

    return Column(
      children: <Widget>[
        search,
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 8, 12, 4),
          child: Row(
            children: <Widget>[
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    Text(
                      '已加载 ${state.loadedCount} 条'
                      '${state.total > 0 ? ' / 共 ${state.total} 条' : ''}',
                      style: theme.textTheme.labelSmall,
                    ),
                    Text(
                      state.query.description,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: theme.textTheme.labelSmall?.copyWith(
                        color: theme.colorScheme.onSurfaceVariant,
                      ),
                    ),
                  ],
                ),
              ),
              if (state.loading)
                const SizedBox(
                  width: 16,
                  height: 16,
                  child: CircularProgressIndicator(strokeWidth: 2),
                ),
            ],
          ),
        ),
        if (_supplierBanner(state) != null) _supplierBanner(state)!,
        // A fetch task this client stopped waiting for is still queryable even
        // when the new query has rows, so keep it visible with its own action.
        if (state.fetchStatus?.isStillRunning == true)
          StatusBanner(
            message: '抓取任务仍在后台处理，可重新查询结果。',
            tone: StatusTone.info,
            dense: true,
            action: TextButton(
              onPressed: () => unawaited(
                ref.read(catalogProvider.notifier).resumeFetch(),
              ),
              child: const Text('重新查询'),
            ),
          ),
        if (state.error != null)
          StatusBanner(
            message: '加载下一页失败：${state.error}',
            tone: StatusTone.error,
            dense: true,
            action: TextButton(
              onPressed: () =>
                  unawaited(ref.read(catalogProvider.notifier).loadMore()),
              child: const Text('重试'),
            ),
          ),
        Expanded(
          child: NotificationListener<ScrollNotification>(
            onNotification: (notification) {
              if (notification.metrics.extentAfter < 600) {
                unawaited(ref.read(catalogProvider.notifier).loadMore());
              }
              return false;
            },
            child: grid
                ? _buildGrid(context, ref, state)
                : _buildList(context, ref, state),
          ),
        ),
      ],
    );
  }

  /// Independent supplier state for the list header.
  ///
  /// This is never rendered as the list's error: the local rows below stay
  /// browsable and actionable while the supplier is loading or unavailable.
  Widget? _supplierBanner(CatalogState state) {
    switch (state.supplier.status) {
      case SupplierSearchStatus.loading:
        return const StatusBanner(
          message: '正在补入立创商城资料…',
          tone: StatusTone.info,
          dense: true,
        );
      case SupplierSearchStatus.unavailable:
        return StatusBanner(
          message: state.supplier.message.isNotEmpty
              ? state.supplier.message
              : '立创查询暂时不可用，本地结果不受影响。',
          tone: StatusTone.warning,
          dense: true,
        );
      case SupplierSearchStatus.notFound:
        return const StatusBanner(
          message: '立创未找到匹配器件，仅显示本地结果。',
          tone: StatusTone.info,
          dense: true,
        );
      case SupplierSearchStatus.skippedNonElectronic:
        return const StatusBanner(
          message: '立创资料：该商品不属于电子元器件。',
          tone: StatusTone.notice,
          dense: true,
        );
      case SupplierSearchStatus.invalid:
        return const StatusBanner(
          message: '立创未检索此类输入，仅显示本地结果。',
          tone: StatusTone.info,
          dense: true,
        );
      case SupplierSearchStatus.idle:
      case SupplierSearchStatus.found:
        return null;
    }
  }

  void _openDetail(BuildContext context, UnifiedItem item) {
    context.push(UnifiedRoutes.itemDetail(item.itemKey));
  }

  Widget _buildGrid(BuildContext context, WidgetRef ref, CatalogState state) {
    return GridView.builder(
      padding: const EdgeInsets.all(8),
      gridDelegate: SliverGridDelegateWithMaxCrossAxisExtent(
        maxCrossAxisExtent: wide ? 240 : 200,
        mainAxisSpacing: 8,
        crossAxisSpacing: 8,
        // A fixed cell height is far more predictable than an aspect ratio when
        // the text length and the quantities vary (phones are the tight case).
        mainAxisExtent: wide ? 292 : 268,
      ),
      itemCount: state.items.length + 1,
      itemBuilder: (context, index) {
        if (index >= state.items.length) return _footer(context, ref, state);
        final item = state.items[index];
        return ItemCard(
          item: item,
          imageHeight: wide ? 84 : 72,
          onTap: () => _openDetail(context, item),
          onReceipt: () => context.push(UnifiedRoutes.receiptFor(item)),
          onIssue: () => context.push(UnifiedRoutes.issueFor(item)),
        );
      },
    );
  }

  Widget _buildList(BuildContext context, WidgetRef ref, CatalogState state) {
    return ListView.builder(
      padding: const EdgeInsets.all(8),
      itemCount: state.items.length + 1,
      itemBuilder: (context, index) {
        if (index >= state.items.length) return _footer(context, ref, state);
        final item = state.items[index];
        return Padding(
          padding: const EdgeInsets.only(bottom: 6),
          child: ItemListTile(
            item: item,
            onTap: () => _openDetail(context, item),
            onReceipt: () => context.push(UnifiedRoutes.receiptFor(item)),
            onIssue: () => context.push(UnifiedRoutes.issueFor(item)),
          ),
        );
      },
    );
  }

  Widget _footer(BuildContext context, WidgetRef ref, CatalogState state) {
    if (!state.hasMore) {
      return Padding(
        padding: const EdgeInsets.all(16),
        child: Center(
          child: Text(
            '已到最后一条（共 ${state.loadedCount} 条）',
            style: Theme.of(context).textTheme.labelSmall,
          ),
        ),
      );
    }
    return Padding(
      padding: const EdgeInsets.all(16),
      child: Center(
        child: state.loadingMore
            ? const SizedBox(
                width: 22,
                height: 22,
                child: CircularProgressIndicator(strokeWidth: 2),
              )
            : OutlinedButton.icon(
                onPressed: () =>
                    unawaited(ref.read(catalogProvider.notifier).loadMore()),
                icon: const Icon(Icons.expand_more),
                label: const Text('加载更多'),
              ),
      ),
    );
  }

  /// Zero rows: keep the real empty message, and offer the server's on-demand
  /// fetch only when it explicitly said the query is one exact C code / MPN.
  Widget _buildEmpty(BuildContext context, WidgetRef ref, CatalogState state) {
    final theme = Theme.of(context);
    final notifier = ref.read(catalogProvider.notifier);
    final suggestion = state.fetchSuggestion;
    final status = state.fetchStatus;
    // A task this client stopped waiting for is NOT running here: the operator
    // may ask about it again or start a new search.
    final running = status != null && status.isActive;
    final canFetch = suggestion != null && suggestion.isValid && !running;
    final bothSourcesEmpty =
        state.supplier.status == SupplierSearchStatus.notFound;
    final supplierNote = switch (state.supplier.status) {
      SupplierSearchStatus.notFound => '本地与立创均未找到匹配器件。',
      SupplierSearchStatus.unavailable => state.supplier.message.isNotEmpty
          ? state.supplier.message
          : '立创查询暂时不可用，本地也没有匹配结果。',
      SupplierSearchStatus.skippedNonElectronic => '立创资料：该商品不属于电子元器件。',
      SupplierSearchStatus.invalid => '立创未检索此类输入。',
      SupplierSearchStatus.loading => '正在查询立创商城…',
      SupplierSearchStatus.idle ||
      SupplierSearchStatus.found =>
        '',
    };

    final actions = <Widget>[
      if (canFetch)
        FilledButton.icon(
          onPressed: state.fetchBusy
              ? null
              : () => unawaited(notifier.startFetch()),
          icon: state.fetchBusy
              ? const SizedBox(
                  width: 16,
                  height: 16,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : const Icon(Icons.travel_explore),
          label: Text(status == null ? '立即从立创商城抓取' : '重新抓取'),
        ),
      if (state.query.isFiltered)
        TextButton(
          onPressed: () =>
              unawaited(notifier.updateQuery(const CatalogQuery())),
          child: const Text('清空筛选'),
        ),
    ];

    return SingleChildScrollView(
      padding: const EdgeInsets.symmetric(vertical: 24),
      child: Column(
        children: <Widget>[
          EmptyView(
            title: bothSourcesEmpty ? '未找到器件' : '没有匹配的器件',
            subtitle: state.query.isFiltered
                ? (state.query.text.trim().isEmpty
                      ? '当前条件：${state.query.description}。可清空筛选后重试。'
                      : '当前条件：${state.query.description}。参数可换写法：10R = 10Ω、'
                            '4R7 = 4.7Ω、100nF = 0.1uF。')
                : '服务端没有返回任何已采集资料。',
            action: actions.isEmpty
                ? null
                : Wrap(
                    alignment: WrapAlignment.center,
                    spacing: 8,
                    runSpacing: 8,
                    children: actions,
                  ),
          ),
          if (suggestion != null && suggestion.message.isNotEmpty)
            Padding(
              padding: const EdgeInsets.fromLTRB(24, 4, 24, 0),
              child: Text(
                suggestion.message,
                textAlign: TextAlign.center,
                style: theme.textTheme.bodySmall?.copyWith(
                  color: theme.colorScheme.onSurfaceVariant,
                ),
              ),
            ),
          if (supplierNote.isNotEmpty)
            Padding(
              padding: const EdgeInsets.fromLTRB(24, 4, 24, 0),
              child: Text(
                supplierNote,
                textAlign: TextAlign.center,
                style: theme.textTheme.bodySmall?.copyWith(
                  color: theme.colorScheme.onSurfaceVariant,
                ),
              ),
            ),
          if (status != null)
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 16, 16, 0),
              child: CatalogFetchPanel(
                status: status,
                onChoose: (candidate) =>
                    unawaited(notifier.chooseFetchCandidate(candidate)),
                onQueryAgain: status.isQueryable
                    ? () => unawaited(notifier.resumeFetch())
                    : null,
              ),
            ),
        ],
      ),
    );
  }
}
