import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../widgets/lab_ui.dart';
import '../../unified/models/ibom.dart';
import '../../unified/models/inventory.dart';
import '../../unified/models/project.dart';
import '../../unified/models/unified_item.dart';
import '../../unified/providers/inventory_providers.dart';
import '../../unified/providers/project_providers.dart';
import '../../unified/unified_routes.dart';
import '../../unified/widgets/status_banner.dart';
import '../../unified/widgets/status_views.dart';
import '../widgets/ibom_canvas.dart';

/// Native 2D interactive BOM (iBOM) viewer for one project sub-board.
class IbomViewerScreen extends ConsumerStatefulWidget {
  const IbomViewerScreen({
    super.key,
    required this.projectId,
    required this.boardId,
    this.boardName,
  });

  final int projectId;
  final int boardId;
  final String? boardName;

  @override
  ConsumerState<IbomViewerScreen> createState() => _IbomViewerScreenState();
}

class _IbomViewerScreenState extends ConsumerState<IbomViewerScreen> {
  final IbomCanvasController _canvasController = IbomCanvasController();
  final TextEditingController _searchController = TextEditingController();
  final Map<String, GlobalKey> _groupRowKeys = <String, GlobalKey>{};

  IbomLayerView _layerView = IbomLayerView.top;
  String _searchQuery = '';
  bool _shortageOnly = false;
  String? _selectedGroupKey;
  String? _activeDesignator;
  bool _boardCollapsedMobile = false;

  @override
  void dispose() {
    _canvasController.dispose();
    _searchController.dispose();
    super.dispose();
  }

  GlobalKey _keyForGroup(String groupKey) =>
      _groupRowKeys.putIfAbsent(groupKey, GlobalKey.new);

  void _scrollToGroup(String groupKey) {
    final key = _groupRowKeys[groupKey];
    final targetContext = key?.currentContext;
    if (targetContext == null) return;
    Scrollable.ensureVisible(
      targetContext,
      duration: const Duration(milliseconds: 220),
      curve: Curves.easeOutCubic,
      alignment: 0.2,
    );
  }

  void _onTapCanvasComponent(
    IbomHitResult hit,
    List<IbomBomGroup> allGroups,
  ) {
    final groupKey = hit.component.bomGroupKey;
    setState(() {
      _selectedGroupKey = groupKey;
      _activeDesignator = hit.component.designator;
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _scrollToGroup(groupKey);
    });
  }

  void _onTapBomGroup(IbomBomGroup group) {
    // Auto-switch side if the group sits exclusively on the opposite side.
    var nextLayer = _layerView;
    if (_layerView == IbomLayerView.top && group.layerSummary == 'bottom') {
      nextLayer = IbomLayerView.bottom;
    } else if (_layerView == IbomLayerView.bottom &&
        group.layerSummary == 'top') {
      nextLayer = IbomLayerView.top;
    }

    setState(() {
      _layerView = nextLayer;
      _selectedGroupKey = group.groupKey;
      _activeDesignator = group.components.isNotEmpty
          ? group.components.first.designator
          : null;
    });

    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _canvasController.focusOnComponents(group.components);
    });
  }

  @override
  Widget build(BuildContext context) {
    final args = (projectId: widget.projectId, boardId: widget.boardId);
    final asyncBoard = ref.watch(boardIbomProvider(args));
    final bootstrap = ref.watch(inventoryBootstrapProvider);
    final permissions =
        bootstrap.valueOrNull?.permissions ?? InventoryPermissions.unknown;
    final canIssue = !permissions.known || permissions.canIssue;

    final titleText =
        asyncBoard.valueOrNull?.board.boardName.isNotEmpty == true
        ? asyncBoard.valueOrNull!.board.boardName
        : (widget.boardName?.isNotEmpty == true
              ? widget.boardName!
              : '2D 交互式 BOM');

    return Scaffold(
      backgroundColor: Colors.transparent,
      appBar: LabAppBar(
        fallbackLocation: '/stock/projects/${widget.projectId}',
        title: Text(titleText),
        actions: <Widget>[
          IconButton(
            key: const ValueKey('ibom-fit-btn'),
            tooltip: '适应屏幕',
            onPressed: _canvasController.fitToScreen,
            icon: const Icon(Icons.fit_screen_outlined),
          ),
          IconButton(
            key: const ValueKey('ibom-refresh-btn'),
            tooltip: '刷新',
            onPressed: () => ref.invalidate(boardIbomProvider(args)),
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: asyncBoard.when(
        loading: () => const LoadingView(label: '正在加载 2D iBOM 与实时库存…'),
        error: (error, _) => ErrorView(
          message: '$error',
          onRetry: () => ref.invalidate(boardIbomProvider(args)),
        ),
        data: (result) {
          final board = result.board;
          final layout = board.layout;
          if (!board.hasIbom || layout == null || !layout.hasGeometry) {
            return EmptyView(
              title: '暂无 2D iBOM 图纸',
              subtitle:
                  board.parseError ??
                  '该子板尚未同步 2D iBOM 数据，请在嘉立创 EDA 插件点击「从 PCB 同步」或在网页端上传。',
              icon: Icons.developer_board_outlined,
              action: FilledButton.tonalIcon(
                onPressed: () => ref.invalidate(boardIbomProvider(args)),
                icon: const Icon(Icons.refresh),
                label: const Text('重新检查'),
              ),
            );
          }

          return _IbomBody(
            board: board,
            layout: layout,
            fromCache: result.fromCache,
            savedAt: result.savedAt,
            canIssue: canIssue,
            layerView: _layerView,
            onLayerChanged: (view) {
              setState(() => _layerView = view);
              WidgetsBinding.instance.addPostFrameCallback((_) {
                if (mounted) _canvasController.fitToScreen();
              });
            },
            searchController: _searchController,
            searchQuery: _searchQuery,
            onSearchChanged: (value) => setState(() => _searchQuery = value),
            shortageOnly: _shortageOnly,
            onToggleShortage: () =>
                setState(() => _shortageOnly = !_shortageOnly),
            selectedGroupKey: _selectedGroupKey,
            activeDesignator: _activeDesignator,
            canvasController: _canvasController,
            boardCollapsedMobile: _boardCollapsedMobile,
            onToggleBoardCollapsedMobile: () => setState(
              () => _boardCollapsedMobile = !_boardCollapsedMobile,
            ),
            groupKeyBuilder: _keyForGroup,
            onTapCanvasComponent: (hit, groups) =>
                _onTapCanvasComponent(hit, groups),
            onTapEmptyCanvas: () => setState(() {
              _selectedGroupKey = null;
              _activeDesignator = null;
            }),
            onTapBomGroup: _onTapBomGroup,
          );
        },
      ),
    );
  }
}

class _IbomBody extends ConsumerWidget {
  const _IbomBody({
    required this.board,
    required this.layout,
    required this.fromCache,
    required this.savedAt,
    required this.canIssue,
    required this.layerView,
    required this.onLayerChanged,
    required this.searchController,
    required this.searchQuery,
    required this.onSearchChanged,
    required this.shortageOnly,
    required this.onToggleShortage,
    required this.selectedGroupKey,
    required this.activeDesignator,
    required this.canvasController,
    required this.boardCollapsedMobile,
    required this.onToggleBoardCollapsedMobile,
    required this.groupKeyBuilder,
    required this.onTapCanvasComponent,
    required this.onTapEmptyCanvas,
    required this.onTapBomGroup,
  });

  final IbomBoardData board;
  final IbomLayout layout;
  final bool fromCache;
  final DateTime? savedAt;
  final bool canIssue;
  final IbomLayerView layerView;
  final ValueChanged<IbomLayerView> onLayerChanged;
  final TextEditingController searchController;
  final String searchQuery;
  final ValueChanged<String> onSearchChanged;
  final bool shortageOnly;
  final VoidCallback onToggleShortage;
  final String? selectedGroupKey;
  final String? activeDesignator;
  final IbomCanvasController canvasController;
  final bool boardCollapsedMobile;
  final VoidCallback onToggleBoardCollapsedMobile;
  final GlobalKey Function(String groupKey) groupKeyBuilder;
  final void Function(IbomHitResult hit, List<IbomBomGroup> allGroups)
  onTapCanvasComponent;
  final VoidCallback onTapEmptyCanvas;
  final ValueChanged<IbomBomGroup> onTapBomGroup;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final progressKey = board.progressStorageKey;
    final progress = ref.watch(ibomProgressProvider(progressKey));
    final progressNotifier = ref.read(
      ibomProgressProvider(progressKey).notifier,
    );

    final allGroups = board.buildBomGroups();
    final shortageData = fromCache
        ? null
        : ref.watch(projectShortageProvider(board.projectId)).valueOrNull;
    final infoByGroupKey = <String, _GroupBucketInfo>{
      for (final group in allGroups)
        group.groupKey: _GroupBucketInfo.resolve(group, shortageData),
    };

    final filteredGroups = allGroups.where((group) {
      final info = infoByGroupKey[group.groupKey]!;
      if (shortageOnly && !info.hasShortage) return false;
      if (!group.matchesQuery(searchQuery)) return false;
      return true;
    }).toList();

    final highlightedDesignators = <String>{};
    IbomBomGroup? selectedGroup;
    for (final g in allGroups) {
      if (g.groupKey == selectedGroupKey) {
        selectedGroup = g;
        highlightedDesignators.addAll(g.designators);
        break;
      }
    }

    final shortageDesignators = <String>{};
    for (final g in allGroups) {
      if (infoByGroupKey[g.groupKey]!.hasShortage) {
        shortageDesignators.addAll(g.designators);
      }
    }

    final hasFilter = searchQuery.trim().isNotEmpty || shortageOnly;
    final matchingDesignators = hasFilter
        ? <String>{for (final g in filteredGroups) ...g.designators}
        : null;

    final tokens = GlassTokens.ofContext(context);
    final palette = tokens.palette;

    final toolbar = _IbomToolbar(
      layerView: layerView,
      onLayerChanged: onLayerChanged,
      searchController: searchController,
      searchQuery: searchQuery,
      onSearchChanged: onSearchChanged,
      shortageOnly: shortageOnly,
      onToggleShortage: onToggleShortage,
      shortageCount:
          allGroups.where((g) => infoByGroupKey[g.groupKey]!.hasShortage).length,
      totalGroups: allGroups.length,
      solderedCount: progress.soldered.length,
      totalComponents: layout.components.length,
    );

    final canvasWidget = IbomCanvas(
      key: const ValueKey('ibom-canvas'),
      layout: layout,
      layerView: layerView,
      controller: canvasController,
      highlightedDesignators: highlightedDesignators,
      activeDesignator: activeDesignator,
      preparedDesignators: progress.prepared,
      solderedDesignators: progress.soldered,
      shortageDesignators: shortageDesignators,
      matchingDesignators: matchingDesignators,
      onTapComponent: (hit) => onTapCanvasComponent(hit, allGroups),
      onTapEmpty: onTapEmptyCanvas,
    );

    final detailCard = selectedGroup == null
        ? null
        : _SelectedGroupCard(
            group: selectedGroup,
            bucketInfo: infoByGroupKey[selectedGroup.groupKey]!,
            activeDesignator: activeDesignator,
            fromCache: fromCache,
            canIssue: canIssue,
            progress: progress,
            progressNotifier: progressNotifier,
          );

    final bomList = filteredGroups.isEmpty
        ? const EmptyView(
            title: '没有匹配的 BOM 器件',
            subtitle: '请调整搜索关键词或关闭「仅看缺料」筛选。',
            icon: Icons.filter_alt_off_outlined,
          )
        : ListView.separated(
            padding: const EdgeInsets.fromLTRB(12, 8, 12, 24),
            itemCount: filteredGroups.length,
            separatorBuilder: (_, __) => const SizedBox(height: 8),
            itemBuilder: (context, index) {
              final group = filteredGroups[index];
              final isSelected = group.groupKey == selectedGroupKey;
              return _BomGroupTile(
                key: groupKeyBuilder(group.groupKey),
                group: group,
                bucketInfo: infoByGroupKey[group.groupKey]!,
                selected: isSelected,
                progress: progress,
                onTap: () => onTapBomGroup(group),
                onTogglePrepared: () =>
                    progressNotifier.toggleGroupPrepared(group.designators),
                onToggleSoldered: () =>
                    progressNotifier.toggleGroupSoldered(group.designators),
              );
            },
          );

    return Column(
      children: <Widget>[
        if (fromCache)
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
            child: StatusBanner(
              tone: StatusTone.warning,
              dense: true,
              message:
                  '离线只读模式（缓存于 ${_formatSavedAt(savedAt)}）：可浏览板图与记录本地焊接进度，写操作已禁用。',
            ),
          ),
        toolbar,
        Expanded(
          child: LayoutBuilder(
            builder: (context, constraints) {
              final wide = constraints.maxWidth >= 900;
              if (wide) {
                return Row(
                  children: <Widget>[
                    Expanded(
                      flex: 6,
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(12, 0, 6, 12),
                        child: ClipRRect(
                          borderRadius: BorderRadius.circular(
                            tokens.radiusCard,
                          ),
                          child: DecoratedBox(
                            decoration: BoxDecoration(
                              border: Border.all(
                                color: palette.hairlineStrong,
                                width: 0.5,
                              ),
                              borderRadius: BorderRadius.circular(
                                tokens.radiusCard,
                              ),
                            ),
                            child: canvasWidget,
                          ),
                        ),
                      ),
                    ),
                    SizedBox(
                      width: constraints.maxWidth >= 1200 ? 440 : 380,
                      child: Column(
                        children: <Widget>[
                          if (detailCard != null)
                            Padding(
                              padding: const EdgeInsets.fromLTRB(6, 0, 12, 8),
                              child: detailCard,
                            ),
                          Expanded(child: bomList),
                        ],
                      ),
                    ),
                  ],
                );
              }

              // Mobile / narrow stacked layout: collapsible board on top, detail
              // card + BOM list sharing one scroll region below so short viewports
              // never overflow or trap the detail card in a tiny nested box.
              final boardHeight = boardCollapsedMobile
                  ? 0.0
                  : (constraints.maxHeight * 0.42).clamp(
                      100.0,
                      (constraints.maxHeight - 140.0).clamp(100.0, 340.0),
                    );

              return Column(
                children: <Widget>[
                  if (!boardCollapsedMobile)
                    SizedBox(
                      height: boardHeight,
                      width: double.infinity,
                      child: Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 12),
                        child: ClipRRect(
                          borderRadius: BorderRadius.circular(
                            tokens.radiusField,
                          ),
                          child: DecoratedBox(
                            decoration: BoxDecoration(
                              border: Border.all(
                                color: palette.hairlineStrong,
                                width: 0.5,
                              ),
                              borderRadius: BorderRadius.circular(
                                tokens.radiusField,
                              ),
                            ),
                            child: canvasWidget,
                          ),
                        ),
                      ),
                    ),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(12, 6, 12, 2),
                    child: InkWell(
                      borderRadius: BorderRadius.circular(12),
                      onTap: onToggleBoardCollapsedMobile,
                      child: Container(
                        constraints: const BoxConstraints(minHeight: 44),
                        padding: const EdgeInsets.symmetric(horizontal: 12),
                        decoration: BoxDecoration(
                          color: palette.panel,
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(
                            color: palette.hairline,
                            width: 0.5,
                          ),
                        ),
                        child: Row(
                          children: <Widget>[
                            Icon(
                              boardCollapsedMobile
                                  ? Icons.keyboard_arrow_down
                                  : Icons.keyboard_arrow_up,
                              size: 20,
                              color: palette.accentInk,
                            ),
                            const SizedBox(width: 6),
                            Text(
                              boardCollapsedMobile ? '展开 2D 板图' : '收起 2D 板图',
                              style: Theme.of(context).textTheme.labelMedium
                                  ?.copyWith(
                                    color: palette.accentInk,
                                    fontWeight: FontWeight.w600,
                                  ),
                            ),
                            const Spacer(),
                            Text(
                              '共 ${filteredGroups.length} 组器件',
                              style: Theme.of(context).textTheme.labelSmall
                                  ?.copyWith(color: palette.muted),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                  Expanded(
                    child: ListView(
                      padding: const EdgeInsets.fromLTRB(12, 6, 12, 24),
                      children: <Widget>[
                        if (detailCard != null) ...<Widget>[
                          detailCard,
                          const SizedBox(height: 8),
                        ],
                        if (filteredGroups.isEmpty)
                          const EmptyView(
                            title: '没有匹配的 BOM 器件',
                            subtitle: '请调整搜索关键词或关闭「仅看缺料」筛选。',
                            icon: Icons.filter_alt_off_outlined,
                          )
                        else
                          for (var i = 0; i < filteredGroups.length; i++) ...<Widget>[
                            if (i > 0) const SizedBox(height: 8),
                            _BomGroupTile(
                              key: groupKeyBuilder(filteredGroups[i].groupKey),
                              group: filteredGroups[i],
                              bucketInfo:
                                  infoByGroupKey[filteredGroups[i].groupKey]!,
                              selected:
                                  filteredGroups[i].groupKey ==
                                  selectedGroupKey,
                              progress: progress,
                              onTap: () => onTapBomGroup(filteredGroups[i]),
                              onTogglePrepared: () => progressNotifier
                                  .toggleGroupPrepared(
                                    filteredGroups[i].designators,
                                  ),
                              onToggleSoldered: () => progressNotifier
                                  .toggleGroupSoldered(
                                    filteredGroups[i].designators,
                                  ),
                            ),
                          ],
                      ],
                    ),
                  ),
                ],
              );
            },
          ),
        ),
      ],
    );
  }

  static String _formatSavedAt(DateTime? dt) {
    if (dt == null) return '本地';
    final local = dt.toLocal();
    final m = local.month.toString().padLeft(2, '0');
    final d = local.day.toString().padLeft(2, '0');
    final hh = local.hour.toString().padLeft(2, '0');
    final mm = local.minute.toString().padLeft(2, '0');
    return '$m-$d $hh:$mm';
  }
}

class _IbomToolbar extends StatelessWidget {
  const _IbomToolbar({
    required this.layerView,
    required this.onLayerChanged,
    required this.searchController,
    required this.searchQuery,
    required this.onSearchChanged,
    required this.shortageOnly,
    required this.onToggleShortage,
    required this.shortageCount,
    required this.totalGroups,
    required this.solderedCount,
    required this.totalComponents,
  });

  final IbomLayerView layerView;
  final ValueChanged<IbomLayerView> onLayerChanged;
  final TextEditingController searchController;
  final String searchQuery;
  final ValueChanged<String> onSearchChanged;
  final bool shortageOnly;
  final VoidCallback onToggleShortage;
  final int shortageCount;
  final int totalGroups;
  final int solderedCount;
  final int totalComponents;

  @override
  Widget build(BuildContext context) {
    final palette = GlassTokens.ofContext(context).palette;

    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Wrap(
            spacing: 8,
            runSpacing: 8,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: <Widget>[
              _LayerToggleGroup(
                value: layerView,
                onChanged: onLayerChanged,
              ),
              _ToolbarFilterButton(
                key: const ValueKey('ibom-shortage-filter'),
                label: shortageCount > 0 ? '仅缺料 ($shortageCount)' : '仅缺料',
                selected: shortageOnly,
                toneColor: palette.danger,
                icon: Icons.warning_amber_rounded,
                onTap: onToggleShortage,
              ),
              Container(
                constraints: const BoxConstraints(minHeight: 44),
                padding: const EdgeInsets.symmetric(horizontal: 12),
                alignment: Alignment.centerLeft,
                decoration: BoxDecoration(
                  color: palette.panel,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: palette.hairline, width: 0.5),
                ),
                child: Text(
                  '已焊 $solderedCount/$totalComponents · $totalGroups 组',
                  style: Theme.of(context).textTheme.labelSmall?.copyWith(
                    color: palette.muted,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          TextField(
            key: const ValueKey('ibom-search-field'),
            controller: searchController,
            onChanged: onSearchChanged,
            decoration: InputDecoration(
              isDense: true,
              hintText: '搜索位号 (R1)、阻容值 (10k)、封装或 C 编号',
              prefixIcon: const Icon(Icons.search, size: 20),
              suffixIcon: searchQuery.isEmpty
                  ? null
                  : IconButton(
                      tooltip: '清除搜索',
                      onPressed: () {
                        searchController.clear();
                        onSearchChanged('');
                      },
                      icon: const Icon(Icons.close, size: 18),
                    ),
            ),
          ),
        ],
      ),
    );
  }
}

class _LayerToggleGroup extends StatelessWidget {
  const _LayerToggleGroup({required this.value, required this.onChanged});

  final IbomLayerView value;
  final ValueChanged<IbomLayerView> onChanged;

  @override
  Widget build(BuildContext context) {
    final palette = GlassTokens.ofContext(context).palette;

    Widget chip(IbomLayerView target, String label, Key key) {
      final selected = value == target;
      return Semantics(
        button: true,
        selected: selected,
        label: label,
        child: InkWell(
          key: key,
          borderRadius: BorderRadius.circular(10),
          onTap: () => onChanged(target),
          child: Container(
            constraints: const BoxConstraints(minWidth: 56, minHeight: 44),
            padding: const EdgeInsets.symmetric(horizontal: 12),
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: selected ? palette.accent : Colors.transparent,
              borderRadius: BorderRadius.circular(10),
            ),
            child: Text(
              label,
              style: Theme.of(context).textTheme.labelMedium?.copyWith(
                fontWeight: FontWeight.w600,
                color: selected ? palette.onAccent : palette.text,
              ),
            ),
          ),
        ),
      );
    }

    return Container(
      padding: const EdgeInsets.all(2),
      decoration: BoxDecoration(
        color: palette.panel,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: palette.hairline, width: 0.5),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: <Widget>[
          chip(
            IbomLayerView.top,
            '顶面',
            const ValueKey('ibom-layer-top'),
          ),
          chip(
            IbomLayerView.bottom,
            '底面镜像',
            const ValueKey('ibom-layer-bottom'),
          ),
          chip(
            IbomLayerView.both,
            '双面',
            const ValueKey('ibom-layer-both'),
          ),
        ],
      ),
    );
  }
}

class _ToolbarFilterButton extends StatelessWidget {
  const _ToolbarFilterButton({
    super.key,
    required this.label,
    required this.selected,
    required this.toneColor,
    required this.icon,
    required this.onTap,
  });

  final String label;
  final bool selected;
  final Color toneColor;
  final IconData icon;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final palette = GlassTokens.ofContext(context).palette;
    return InkWell(
      borderRadius: BorderRadius.circular(12),
      onTap: onTap,
      child: Container(
        constraints: const BoxConstraints(minHeight: 44),
        padding: const EdgeInsets.symmetric(horizontal: 12),
        decoration: BoxDecoration(
          color: selected
              ? toneColor.withValues(alpha: 0.16)
              : palette.panel,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(
            color: selected ? toneColor : palette.hairline,
            width: selected ? 1.0 : 0.5,
          ),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: <Widget>[
            Icon(icon, size: 16, color: selected ? toneColor : palette.muted),
            const SizedBox(width: 6),
            Text(
              label,
              style: Theme.of(context).textTheme.labelMedium?.copyWith(
                color: selected ? toneColor : palette.text,
                fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _GroupBucketInfo {
  const _GroupBucketInfo({
    required this.bucket,
    required this.isSelfSupplied,
    required this.alternates,
    required this.alternateUsed,
    required this.hasShortage,
    required this.shortageQty,
  });

  final BomBucket? bucket;
  final bool isSelfSupplied;
  final List<BomAlternate> alternates;
  final BomAlternateUsed? alternateUsed;
  final bool hasShortage;
  final double shortageQty;

  static _GroupBucketInfo resolve(
    IbomBomGroup group,
    LabProjectShortage? shortageData,
  ) {
    final stock = group.stock;
    LabProjectShortageItem? matched;
    if (shortageData != null) {
      final code = group.lcscCode.trim().toUpperCase();
      final itemKey = stock?.effectiveItemKey ?? group.groupKey;
      for (final item in shortageData.items) {
        if (code.isNotEmpty && item.catalogCode.toUpperCase() == code) {
          matched = item;
          break;
        }
        if (itemKey.isNotEmpty && item.itemKey == itemKey) {
          matched = item;
          break;
        }
      }
    }

    final isSelfSupplied =
        (matched?.isSelfSupplied ?? false) || (stock?.isSelfSupplied ?? false);
    final alternates = (matched != null && matched.alternates.isNotEmpty)
        ? matched.alternates
        : (stock?.alternates ?? const <BomAlternate>[]);
    final alternateUsed = matched?.alternateUsed ?? stock?.alternateUsed;

    BomBucket? bucket;
    if (matched != null) {
      bucket = matched.bucket;
    } else if (stock != null) {
      bucket = stock.effectiveBucket;
    }

    final shortageQty = isSelfSupplied
        ? 0.0
        : (matched != null
              ? matched.effectiveWarehouseShortage
              : (stock?.shortageQty ?? 0.0));
    final hasShortage =
        !isSelfSupplied &&
        (bucket == BomBucket.shortage ||
            (bucket == null && (stock?.hasShortage ?? false)));

    return _GroupBucketInfo(
      bucket: bucket,
      isSelfSupplied: isSelfSupplied,
      alternates: alternates,
      alternateUsed: alternateUsed,
      hasShortage: hasShortage,
      shortageQty: shortageQty,
    );
  }

  Color bucketColor(GlassPalette palette) {
    switch (bucket) {
      case BomBucket.stocked:
        return palette.success;
      case BomBucket.alternateSatisfied:
        return palette.accentInk;
      case BomBucket.shortage:
        return palette.danger;
      case BomBucket.selfSupplied:
        return palette.warning;
      case null:
        return palette.muted;
    }
  }
}

class _SelectedGroupCard extends StatelessWidget {
  const _SelectedGroupCard({
    required this.group,
    required this.bucketInfo,
    required this.activeDesignator,
    required this.fromCache,
    required this.canIssue,
    required this.progress,
    required this.progressNotifier,
  });

  final IbomBomGroup group;
  final _GroupBucketInfo bucketInfo;
  final String? activeDesignator;
  final bool fromCache;
  final bool canIssue;
  final IbomProgressState progress;
  final IbomProgressNotifier progressNotifier;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final palette = GlassTokens.ofContext(context).palette;
    final stock = group.stock;
    final itemKey = stock?.effectiveItemKey ??
        (group.lcscCode.isNotEmpty ? 'lcsc:${group.lcscCode}' : '');

    final availableText = stock == null || stock.availableQty == null
        ? '—'
        : UnifiedItem.formatQuantity(stock.availableQty!);
    final locationText = stock == null || stock.primaryLocationDisplay.isEmpty
        ? '暂无库位'
        : stock.primaryLocationDisplay;
    final occupiedText = stock == null
        ? '0'
        : UnifiedItem.formatQuantity(stock.occupiedQty);
    final shortageText = UnifiedItem.formatQuantity(bucketInfo.shortageQty);

    final firstBagCode = stock != null && stock.bags.isNotEmpty
        ? stock.bags.first.traceCode
        : '';

    final focusDesignator =
        activeDesignator != null &&
            group.designators.contains(activeDesignator)
        ? activeDesignator!
        : (group.designators.isNotEmpty ? group.designators.first : '');

    final canOpenDetail = itemKey.isNotEmpty && (!fromCache || itemKey.startsWith('lcsc:'));
    final canPick = !fromCache;
    final canIssueNow = !fromCache && canIssue && itemKey.isNotEmpty;

    final String? issueDisabledReason = fromCache
        ? '离线只读模式下不可领料'
        : (!canIssue
              ? '当前账号没有领料权限'
              : (itemKey.isEmpty ? '缺少器件 C 编号或物料键' : null));

    return GlassPanel(
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: <Widget>[
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    Text(
                      group.displayTitle,
                      style: theme.textTheme.titleSmall?.copyWith(
                        fontWeight: FontWeight.w700,
                        color: palette.text,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      [
                        if (group.lcscCode.isNotEmpty) group.lcscCode,
                        if (stock != null && stock.name.isNotEmpty) stock.name,
                        '本板 ${group.quantityPerBoard} 颗',
                      ].join(' · '),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: palette.muted,
                      ),
                    ),
                  ],
                ),
              ),
              if (bucketInfo.hasShortage)
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 4,
                  ),
                  decoration: BoxDecoration(
                    color: palette.danger.withValues(alpha: 0.14),
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(
                      color: palette.danger.withValues(alpha: 0.5),
                      width: 0.5,
                    ),
                  ),
                  child: Text(
                    '缺料 $shortageText',
                    style: theme.textTheme.labelSmall?.copyWith(
                      color: palette.danger,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                )
              else if (bucketInfo.bucket != null)
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 4,
                  ),
                  decoration: BoxDecoration(
                    color: bucketInfo
                        .bucketColor(palette)
                        .withValues(alpha: 0.14),
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(
                      color: bucketInfo
                          .bucketColor(palette)
                          .withValues(alpha: 0.5),
                      width: 0.5,
                    ),
                  ),
                  child: Text(
                    bucketInfo.bucket!.label,
                    style: theme.textTheme.labelSmall?.copyWith(
                      color: bucketInfo.bucketColor(palette),
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
            ],
          ),
          if (bucketInfo.isSelfSupplied ||
              bucketInfo.alternateUsed != null ||
              bucketInfo.alternates.isNotEmpty) ...<Widget>[
            const SizedBox(height: 8),
            Wrap(
              spacing: 6,
              runSpacing: 6,
              children: <Widget>[
                if (bucketInfo.isSelfSupplied)
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 8,
                      vertical: 4,
                    ),
                    decoration: BoxDecoration(
                      color: palette.warning.withValues(alpha: 0.14),
                      borderRadius: BorderRadius.circular(8),
                      border: Border.all(
                        color: palette.warning.withValues(alpha: 0.45),
                        width: 0.5,
                      ),
                    ),
                    child: Text(
                      '自备件（不计入仓库缺料）',
                      style: theme.textTheme.labelSmall?.copyWith(
                        color: palette.warning,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                if (bucketInfo.alternateUsed != null)
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 8,
                      vertical: 4,
                    ),
                    decoration: BoxDecoration(
                      color: palette.accentSoft,
                      borderRadius: BorderRadius.circular(8),
                      border: Border.all(
                        color: palette.accentInk.withValues(alpha: 0.45),
                        width: 0.5,
                      ),
                    ),
                    child: Text(
                      '已用替代 ${bucketInfo.alternateUsed!.lcscCode}（${bucketInfo.alternateUsed!.sourceLabel}）',
                      style: theme.textTheme.labelSmall?.copyWith(
                        color: palette.accentInk,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                for (final alt in bucketInfo.alternates)
                  InkWell(
                    borderRadius: BorderRadius.circular(8),
                    onTap: alt.itemKey.isNotEmpty && !fromCache
                        ? () => context.push(
                            UnifiedRoutes.itemDetail(alt.itemKey),
                          )
                        : null,
                    child: Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 8,
                        vertical: 4,
                      ),
                      decoration: BoxDecoration(
                        color: palette.backdropSoft,
                        borderRadius: BorderRadius.circular(8),
                        border: Border.all(
                          color: palette.hairlineStrong,
                          width: 0.5,
                        ),
                      ),
                      child: Text(
                        '备选 ${alt.lcscCode} · ${alt.sourceLabel}',
                        style: theme.textTheme.labelSmall?.copyWith(
                          color: palette.textSoft,
                          fontFamily: 'monospace',
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          ],
          const SizedBox(height: 8),
          Text(
            '位号：${group.designators.join(', ')}',
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: theme.textTheme.bodySmall?.copyWith(
              color: palette.textSoft,
            ),
          ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 16,
            runSpacing: 8,
            children: <Widget>[
              _MiniStat(
                label: '实验室可用',
                value: availableText,
                color: stock?.hasStock == true
                    ? palette.success
                    : palette.muted,
              ),
              _MiniStat(
                label: '主库位',
                value: locationText,
                color: palette.text,
              ),
              _MiniStat(
                label: '项目占用',
                value: occupiedText,
                color: palette.accentInk,
              ),
              _MiniStat(
                label: '项目缺料',
                value: shortageText,
                color: bucketInfo.hasShortage ? palette.danger : palette.text,
              ),
            ],
          ),
          if (stock != null && stock.bags.isNotEmpty) ...<Widget>[
            const SizedBox(height: 8),
            Wrap(
              spacing: 6,
              runSpacing: 6,
              children: <Widget>[
                for (final bag in stock.bags.take(4))
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 8,
                      vertical: 4,
                    ),
                    decoration: BoxDecoration(
                      color: palette.backdropSoft,
                      borderRadius: BorderRadius.circular(8),
                      border: Border.all(color: palette.hairline, width: 0.5),
                    ),
                    child: Text(
                      '${bag.traceCode}${bag.locationCode.isNotEmpty ? ' · ${bag.locationCode}' : ''} (${UnifiedItem.formatQuantity(bag.availableQuantity)})',
                      style: theme.textTheme.labelSmall?.copyWith(
                        fontFamily: 'monospace',
                        color: palette.textSoft,
                      ),
                    ),
                  ),
              ],
            ),
          ],
          if (focusDesignator.isNotEmpty) ...<Widget>[
            const SizedBox(height: 10),
            Wrap(
              spacing: 8,
              runSpacing: 6,
              children: <Widget>[
                _ProgressCheckButton(
                  key: const ValueKey('ibom-toggle-prepared'),
                  label: group.designators.length > 1
                      ? '本位号 $focusDesignator 已备料'
                      : '已备料 ($focusDesignator)',
                  checked: progress.isPrepared(focusDesignator),
                  activeColor: palette.warning,
                  onTap: () => progressNotifier.togglePrepared(focusDesignator),
                ),
                _ProgressCheckButton(
                  key: const ValueKey('ibom-toggle-soldered'),
                  label: group.designators.length > 1
                      ? '本位号 $focusDesignator 已焊接'
                      : '已焊接 ($focusDesignator)',
                  checked: progress.isSoldered(focusDesignator),
                  activeColor: palette.success,
                  onTap: () => progressNotifier.toggleSoldered(focusDesignator),
                ),
              ],
            ),
          ],
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: <Widget>[
              _ActionPill(
                key: const ValueKey('ibom-open-detail'),
                icon: Icons.info_outline,
                label: '查看器件详情',
                enabled: canOpenDetail,
                disabledReason: itemKey.isEmpty
                    ? '缺少 C 编号'
                    : '离线模式仅可查看已缓存的公共目录器件',
                onTap: () {
                  final route = fromCache
                      ? UnifiedRoutes.offlineItemDetail(itemKey)
                      : UnifiedRoutes.itemDetail(itemKey);
                  context.push(route);
                },
              ),
              _ActionPill(
                key: const ValueKey('ibom-open-pick'),
                icon: Icons.playlist_add_check,
                label: '去货架拣货',
                enabled: canPick,
                disabledReason: '离线只读模式下不可拣货',
                onTap: () {
                  final route = firstBagCode.isEmpty
                      ? UnifiedRoutes.picking
                      : Uri(
                          path: UnifiedRoutes.picking,
                          queryParameters: <String, String>{
                            'code': firstBagCode,
                          },
                        ).toString();
                  context.push(route);
                },
              ),
              _ActionPill(
                key: const ValueKey('ibom-open-issue'),
                icon: Icons.outbox_outlined,
                label: '去领料',
                prominent: canIssueNow,
                enabled: canIssueNow,
                disabledReason: issueDisabledReason,
                onTap: () {
                  final name = stock?.name.isNotEmpty == true
                      ? stock!.name
                      : group.displayTitle;
                  context.push(UnifiedRoutes.issueWith(itemKey, name));
                },
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _MiniStat extends StatelessWidget {
  const _MiniStat({
    required this.label,
    required this.value,
    required this.color,
  });

  final String label;
  final String value;
  final Color color;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final palette = GlassTokens.ofContext(context).palette;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: <Widget>[
        Text(
          label,
          style: theme.textTheme.labelSmall?.copyWith(color: palette.muted),
        ),
        Text(
          value,
          style: theme.textTheme.labelLarge?.copyWith(
            fontWeight: FontWeight.w700,
            color: color,
          ),
        ),
      ],
    );
  }
}

class _ProgressCheckButton extends StatelessWidget {
  const _ProgressCheckButton({
    super.key,
    required this.label,
    required this.checked,
    required this.activeColor,
    required this.onTap,
  });

  final String label;
  final bool checked;
  final Color activeColor;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final palette = GlassTokens.ofContext(context).palette;
    return InkWell(
      borderRadius: BorderRadius.circular(10),
      onTap: onTap,
      child: Container(
        constraints: const BoxConstraints(minHeight: 44),
        padding: const EdgeInsets.symmetric(horizontal: 10),
        decoration: BoxDecoration(
          color: checked
              ? activeColor.withValues(alpha: 0.16)
              : palette.backdropSoft,
          borderRadius: BorderRadius.circular(10),
          border: Border.all(
            color: checked ? activeColor : palette.hairline,
            width: checked ? 1.0 : 0.5,
          ),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: <Widget>[
            Icon(
              checked ? Icons.check_box : Icons.check_box_outline_blank,
              size: 18,
              color: checked ? activeColor : palette.muted,
            ),
            const SizedBox(width: 6),
            Text(
              label,
              style: Theme.of(context).textTheme.labelMedium?.copyWith(
                color: checked ? activeColor : palette.text,
                fontWeight: checked ? FontWeight.w600 : FontWeight.w500,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _ActionPill extends StatelessWidget {
  const _ActionPill({
    super.key,
    required this.icon,
    required this.label,
    required this.enabled,
    required this.onTap,
    this.prominent = false,
    this.disabledReason,
  });

  final IconData icon;
  final String label;
  final bool enabled;
  final VoidCallback onTap;
  final bool prominent;
  final String? disabledReason;

  @override
  Widget build(BuildContext context) {
    final palette = GlassTokens.ofContext(context).palette;
    final bg = !enabled
        ? palette.panel
        : (prominent ? palette.accent : palette.panelStrong);
    final fg = !enabled
        ? palette.muted
        : (prominent ? palette.onAccent : palette.text);

    return Tooltip(
      message: enabled ? label : (disabledReason ?? '当前不可用'),
      child: Opacity(
        opacity: enabled ? 1.0 : 0.55,
        child: InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: enabled ? onTap : null,
          child: Container(
            constraints: const BoxConstraints(minHeight: 44),
            padding: const EdgeInsets.symmetric(horizontal: 12),
            decoration: BoxDecoration(
              color: bg,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(
                color: prominent && enabled
                    ? palette.accent
                    : palette.hairlineStrong,
                width: 0.5,
              ),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: <Widget>[
                Icon(icon, size: 17, color: fg),
                const SizedBox(width: 6),
                Text(
                  label,
                  style: Theme.of(context).textTheme.labelMedium?.copyWith(
                    color: fg,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _BomGroupTile extends StatelessWidget {
  const _BomGroupTile({
    super.key,
    required this.group,
    required this.bucketInfo,
    required this.selected,
    required this.progress,
    required this.onTap,
    required this.onTogglePrepared,
    required this.onToggleSoldered,
  });

  final IbomBomGroup group;
  final _GroupBucketInfo bucketInfo;
  final bool selected;
  final IbomProgressState progress;
  final VoidCallback onTap;
  final VoidCallback onTogglePrepared;
  final VoidCallback onToggleSoldered;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final palette = GlassTokens.ofContext(context).palette;
    final stock = group.stock;
    final total = group.designators.length;
    final preparedCount = progress.countPrepared(group.designators);
    final solderedCount = progress.countSoldered(group.designators);
    final allPrepared = total > 0 && preparedCount == total;
    final allSoldered = total > 0 && solderedCount == total;

    return InkWell(
      borderRadius: BorderRadius.circular(16),
      onTap: onTap,
      child: Container(
        constraints: const BoxConstraints(minHeight: 56),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(
          color: selected ? palette.accentSoft : palette.panel,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(
            color: selected ? palette.accentInk : palette.hairline,
            width: selected ? 1.2 : 0.5,
          ),
        ),
        child: Row(
          children: <Widget>[
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Row(
                    children: <Widget>[
                      Expanded(
                        child: Text(
                          group.displayTitle,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: theme.textTheme.bodyMedium?.copyWith(
                            fontWeight: FontWeight.w600,
                            color: selected ? palette.accentInk : palette.text,
                          ),
                        ),
                      ),
                      if (group.lcscCode.isNotEmpty) ...<Widget>[
                        const SizedBox(width: 6),
                        Text(
                          group.lcscCode,
                          style: theme.textTheme.labelSmall?.copyWith(
                            fontFamily: 'monospace',
                            color: palette.muted,
                          ),
                        ),
                      ],
                    ],
                  ),
                  const SizedBox(height: 3),
                  Text(
                    group.designators.join(', '),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: palette.textSoft,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Wrap(
                    spacing: 10,
                    runSpacing: 4,
                    children: <Widget>[
                      Text(
                        '×${group.quantityPerBoard}',
                        style: theme.textTheme.labelSmall?.copyWith(
                          color: palette.muted,
                        ),
                      ),
                      Text(
                        stock == null || stock.availableQty == null
                            ? '库存 —'
                            : '在库 ${UnifiedItem.formatQuantity(stock.availableQty!)}',
                        style: theme.textTheme.labelSmall?.copyWith(
                          color: stock?.hasStock == true
                              ? palette.success
                              : palette.muted,
                        ),
                      ),
                      if (bucketInfo.hasShortage)
                        Text(
                          '缺 ${UnifiedItem.formatQuantity(bucketInfo.shortageQty)}',
                          style: theme.textTheme.labelSmall?.copyWith(
                            color: palette.danger,
                            fontWeight: FontWeight.w700,
                          ),
                        )
                      else if (bucketInfo.bucket != null &&
                          bucketInfo.bucket != BomBucket.stocked)
                        Text(
                          bucketInfo.bucket == BomBucket.alternateSatisfied &&
                                  bucketInfo.alternateUsed != null
                              ? '替代满足 · ${bucketInfo.alternateUsed!.lcscCode}'
                              : bucketInfo.bucket!.label,
                          style: theme.textTheme.labelSmall?.copyWith(
                            color: bucketInfo.bucketColor(palette),
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      if (bucketInfo.isSelfSupplied)
                        Text(
                          '自备',
                          style: theme.textTheme.labelSmall?.copyWith(
                            color: palette.warning,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      if (bucketInfo.alternates.isNotEmpty)
                        Text(
                          '备选 ${bucketInfo.alternates.map((a) => a.lcscCode).join('/')}',
                          style: theme.textTheme.labelSmall?.copyWith(
                            color: palette.muted,
                            fontFamily: 'monospace',
                          ),
                        ),
                      if (preparedCount > 0 || solderedCount > 0)
                        Text(
                          '备 $preparedCount/$total · 焊 $solderedCount/$total',
                          style: theme.textTheme.labelSmall?.copyWith(
                            color: allSoldered
                                ? palette.success
                                : palette.accentInk,
                          ),
                        ),
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(width: 6),
            IconButton(
              tooltip: allPrepared ? '取消全组已备料' : '标记全组已备料',
              constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
              onPressed: onTogglePrepared,
              icon: Icon(
                allPrepared
                    ? Icons.inventory_2
                    : Icons.inventory_2_outlined,
                size: 20,
                color: allPrepared ? palette.warning : palette.muted,
              ),
            ),
            IconButton(
              tooltip: allSoldered ? '取消全组已焊接' : '标记全组已焊接',
              constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
              onPressed: onToggleSoldered,
              icon: Icon(
                allSoldered ? Icons.check_circle : Icons.check_circle_outline,
                size: 20,
                color: allSoldered ? palette.success : palette.muted,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
