import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../widgets/lab_ui.dart';
import '../../unified/models/project.dart';
import '../../unified/models/unified_item.dart';
import '../../unified/providers/project_providers.dart';
import '../../unified/providers/unified_providers.dart';
import '../../unified/unified_routes.dart';
import '../../unified/widgets/status_banner.dart';
import '../../unified/widgets/status_views.dart';
import '../warehouse_routes.dart';
import '../widgets/stat_tile.dart';

/// Project detail screen: sub-board summary, web iBOM entry, occupancy,
/// shortages, and read-only engineering assets.
///
/// V5 deliberately keeps the unique 2D iBOM viewer in the responsive Web app.
/// Flutter only shows the project/BOM summary and opens the same Web page.
class ProjectDetailScreen extends ConsumerStatefulWidget {
  const ProjectDetailScreen({super.key, required this.projectId});

  final int projectId;

  @override
  ConsumerState<ProjectDetailScreen> createState() =>
      _ProjectDetailScreenState();
}

class _ProjectDetailScreenState extends ConsumerState<ProjectDetailScreen> {
  int? _selectedBoardId;

  void _refreshAll() {
    ref.invalidate(projectDetailProvider(widget.projectId));
    ref.invalidate(projectShortageProvider(widget.projectId));
    ref.invalidate(projectOccupancyProvider(widget.projectId));
    ref.invalidate(
      projectAssetsProvider((projectId: widget.projectId, boardId: null)),
    );
  }

  @override
  Widget build(BuildContext context) {
    final asyncDetail = ref.watch(projectDetailProvider(widget.projectId));
    final asyncShortage = ref.watch(projectShortageProvider(widget.projectId));
    final asyncOccupancy = ref.watch(
      projectOccupancyProvider(widget.projectId),
    );
    final asyncAssets = ref.watch(
      projectAssetsProvider((projectId: widget.projectId, boardId: null)),
    );
    final webBaseUri = ref.watch(odooBaseUriProvider);

    final title = asyncDetail.valueOrNull?.detail.project.name ?? '项目详情';

    return Scaffold(
      backgroundColor: Colors.transparent,
      appBar: LabAppBar(
        fallbackLocation: WarehouseRoutes.projects,
        title: Text(title),
        actions: <Widget>[
          IconButton(
            key: const ValueKey('project-detail-refresh'),
            tooltip: '刷新',
            onPressed: _refreshAll,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: asyncDetail.when(
        loading: () => const LoadingView(label: '正在读取项目详情…'),
        error: (error, _) => ErrorView(message: '$error', onRetry: _refreshAll),
        data: (result) {
          final detail = result.detail;
          final boards = detail.boards;
          final selectedBoard = boards.isEmpty
              ? null
              : boards.firstWhere(
                  (b) => b.boardId == _selectedBoardId,
                  orElse: () => boards.first,
                );

          return RefreshIndicator(
            onRefresh: () async => _refreshAll(),
            child: ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 28),
              children: <Widget>[
                if (result.fromCache)
                  const Padding(
                    padding: EdgeInsets.only(bottom: 12),
                    child: StatusBanner(
                      tone: StatusTone.warning,
                      dense: true,
                      message: '当前为离线只读缓存项目视图；iBOM 请联网后在网页端打开。',
                    ),
                  ),
                _SummaryPanel(
                  detail: detail,
                  shortage: asyncShortage.valueOrNull,
                  occupancy: asyncOccupancy.valueOrNull,
                ),
                const SizedBox(height: 12),
                _BoardsPanel(
                  projectId: widget.projectId,
                  boards: boards,
                  selectedBoard: selectedBoard,
                  webBaseUri: webBaseUri,
                  onSelectBoard: (boardId) =>
                      setState(() => _selectedBoardId = boardId),
                ),
                const SizedBox(height: 12),
                _ShortagePanel(
                  asyncShortage: asyncShortage,
                  fromCache: result.fromCache,
                  onRetry: () =>
                      ref.invalidate(projectShortageProvider(widget.projectId)),
                ),
                const SizedBox(height: 12),
                _OccupancyPanel(
                  asyncOccupancy: asyncOccupancy,
                  fromCache: result.fromCache,
                  onRetry: () => ref.invalidate(
                    projectOccupancyProvider(widget.projectId),
                  ),
                ),
                const SizedBox(height: 12),
                _AssetsPanel(
                  asyncAssets: asyncAssets,
                  selectedBoardId: selectedBoard?.boardId,
                  onRetry: () => ref.invalidate(
                    projectAssetsProvider((
                      projectId: widget.projectId,
                      boardId: null,
                    )),
                  ),
                ),
              ],
            ),
          );
        },
      ),
    );
  }
}

/// Builds the single Web iBOM destination shared by desktop and iPad.
///
/// Web opens the project via `project_id` and consumes `board_id` plus `ibom=1`
/// to open the requested sub-board's iBOM viewer directly.
String? buildWebIbomUrl(
  Uri? baseUri, {
  required int projectId,
  required int boardId,
}) {
  if (baseUri == null ||
      baseUri.host.isEmpty ||
      (baseUri.scheme != 'http' && baseUri.scheme != 'https')) {
    return null;
  }
  var basePath = baseUri.path.replaceAll(RegExp(r'/+$'), '');
  if (basePath.endsWith('/web')) {
    basePath = basePath.substring(0, basePath.length - 4);
  }
  return baseUri
      .replace(
        path: '$basePath/lab/projects',
        queryParameters: <String, String>{
          'project_id': '$projectId',
          'board_id': '$boardId',
          'ibom': '1',
        },
        fragment: null,
      )
      .toString();
}

class _SummaryPanel extends StatelessWidget {
  const _SummaryPanel({
    required this.detail,
    required this.shortage,
    required this.occupancy,
  });

  final LabProjectDetail detail;
  final LabProjectShortage? shortage;
  final LabProjectOccupancy? occupancy;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final palette = GlassTokens.ofContext(context).palette;
    final project = detail.project;

    return GlassPanel(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text(project.name, style: theme.textTheme.titleMedium),
          if (project.description.isNotEmpty) ...<Widget>[
            const SizedBox(height: 4),
            Text(
              project.description,
              style: theme.textTheme.bodySmall?.copyWith(color: palette.muted),
            ),
          ],
          const SizedBox(height: 12),
          StatRow(
            tiles: <Widget>[
              StatTile(
                label: '计划套数',
                value: '${project.plannedSets}',
                icon: Icons.layers_outlined,
              ),
              StatTile(
                label: '子板',
                value: '${detail.boards.length}',
                icon: Icons.developer_board_outlined,
              ),
              StatTile(
                label: 'BOM 版本',
                value: '${detail.bomVersions.length}',
                icon: Icons.list_alt_outlined,
              ),
              if (shortage != null && shortage!.hasBucketMetadata)
                StatTile(
                  label: '配套率',
                  value: shortage!.readinessDisplay,
                  muted: shortage!.readinessRatio == null,
                  highlight: (shortage!.readinessRatio ?? 0) >= 1.0,
                  icon: Icons.pie_chart_outline,
                ),
              StatTile(
                label: '总缺料',
                value: shortage == null
                    ? '—'
                    : UnifiedItem.formatQuantity(
                        shortage!.effectiveWarehouseShortage,
                      ),
                muted: shortage == null,
                highlight: (shortage?.effectiveWarehouseShortage ?? 0) > 0,
                icon: Icons.warning_amber_rounded,
              ),
              StatTile(
                label: '未归还占用',
                value: occupancy == null
                    ? '—'
                    : UnifiedItem.formatQuantity(occupancy!.totalOutstanding),
                muted: occupancy == null,
                icon: Icons.inventory_2_outlined,
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _BoardsPanel extends StatelessWidget {
  const _BoardsPanel({
    required this.projectId,
    required this.boards,
    required this.selectedBoard,
    required this.webBaseUri,
    required this.onSelectBoard,
  });

  final int projectId;
  final List<LabProjectBoard> boards;
  final LabProjectBoard? selectedBoard;
  final Uri? webBaseUri;
  final ValueChanged<int> onSelectBoard;

  Future<void> _openIbom(BuildContext context, String url) async {
    final uri = Uri.tryParse(url);
    if (uri == null) return;
    try {
      final opened = await launchUrl(uri, mode: LaunchMode.externalApplication);
      if (!opened && context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('无法自动打开浏览器，请复制下方地址后在网页打开。')),
        );
      }
    } catch (error) {
      if (!context.mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text('打开网页 iBOM 失败：$error')));
    }
  }

  Future<void> _copyIbomUrl(BuildContext context, String url) async {
    await Clipboard.setData(ClipboardData(text: url));
    if (!context.mounted) return;
    ScaffoldMessenger.of(context)
        .showSnackBar(const SnackBar(content: Text('已复制网页 iBOM 地址。')));
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final palette = GlassTokens.ofContext(context).palette;
    final webUrl = selectedBoard == null
        ? null
        : buildWebIbomUrl(
            webBaseUri,
            projectId: projectId,
            boardId: selectedBoard!.boardId,
          );

    return GlassPanel(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text('项目子板与 iBOM 入口', style: theme.textTheme.titleSmall),
          const SizedBox(height: 10),
          if (boards.isEmpty)
            const StatusBanner(
              tone: StatusTone.info,
              dense: true,
              message: '该项目暂未创建子板；请在网页端或嘉立创 EDA 插件同步子板后再打开 iBOM。',
            )
          else ...<Widget>[
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: <Widget>[
                for (final board in boards)
                  _BoardChip(
                    key: ValueKey('board-chip-${board.boardId}'),
                    board: board,
                    selected: selectedBoard?.boardId == board.boardId,
                    onTap: () => onSelectBoard(board.boardId),
                  ),
              ],
            ),
            if (selectedBoard != null) ...<Widget>[
              const SizedBox(height: 12),
              if (selectedBoard!.note.isNotEmpty) ...<Widget>[
                Text(
                  selectedBoard!.note,
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: palette.muted,
                  ),
                ),
                const SizedBox(height: 8),
              ],
              if (selectedBoard!.hasIbom && webUrl != null) ...<Widget>[
                GlassButton(
                  key: const ValueKey('open-ibom-button'),
                  prominent: true,
                  icon: Icons.open_in_browser,
                  label: '在网页打开 iBOM（${selectedBoard!.name}）',
                  onPressed: () => _openIbom(context, webUrl),
                ),
                const SizedBox(height: 8),
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    Expanded(
                      child: SelectableText(
                        webUrl,
                        key: const ValueKey('web-ibom-url'),
                        style: theme.textTheme.labelSmall?.copyWith(
                          color: palette.muted,
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    TextButton.icon(
                      key: const ValueKey('copy-web-ibom-url'),
                      style: TextButton.styleFrom(
                        minimumSize: const Size(44, 44),
                      ),
                      onPressed: () => _copyIbomUrl(context, webUrl),
                      icon: const Icon(Icons.copy, size: 16),
                      label: const Text('复制地址'),
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                Text(
                  'iBOM 统一由网页端查看；桌面和 iPad 打开同一地址。',
                  style: theme.textTheme.labelSmall?.copyWith(
                    color: palette.muted,
                  ),
                ),
              ] else if (selectedBoard!.hasIbom) ...<Widget>[
                const GlassButton(
                  key: ValueKey('open-ibom-button'),
                  icon: Icons.open_in_browser,
                  label: '在网页打开 iBOM（未连接服务器）',
                  onPressed: null,
                ),
                const SizedBox(height: 8),
                const StatusBanner(
                  tone: StatusTone.info,
                  dense: true,
                  message: '当前未连接服务器，无法生成网页 iBOM 地址；联网后请重新打开项目。',
                ),
              ] else ...<Widget>[
                const GlassButton(
                  key: ValueKey('open-ibom-button-disabled'),
                  icon: Icons.developer_board_outlined,
                  label: '在网页打开 iBOM（暂无板图）',
                  onPressed: null,
                ),
                const SizedBox(height: 8),
                StatusBanner(
                  tone: StatusTone.info,
                  dense: true,
                  message:
                      '子板「${selectedBoard!.name}」尚未上传 iBOM（has_ibom=false），'
                      '请在嘉立创 EDA 插件执行「从 PCB 同步」或在网页端上传 iBOM 后再打开。',
                ),
              ],
            ],
          ],
        ],
      ),
    );
  }
}

class _BoardChip extends StatelessWidget {
  const _BoardChip({
    super.key,
    required this.board,
    required this.selected,
    required this.onTap,
  });

  final LabProjectBoard board;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final palette = GlassTokens.ofContext(context).palette;
    return Semantics(
      button: true,
      selected: selected,
      label: board.displayLabel,
      child: InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: onTap,
        child: Container(
          constraints: const BoxConstraints(minHeight: 44),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
          decoration: BoxDecoration(
            color: selected ? palette.accent : palette.backdropSoft,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(
              color: selected ? palette.accent : palette.hairlineStrong,
              width: 0.5,
            ),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: <Widget>[
              Icon(
                board.hasIbom
                    ? Icons.developer_board
                    : Icons.developer_board_outlined,
                size: 16,
                color: selected
                    ? palette.onAccent
                    : (board.hasIbom ? palette.accentInk : palette.muted),
              ),
              const SizedBox(width: 6),
              Text(
                board.displayLabel,
                style: Theme.of(context).textTheme.labelMedium?.copyWith(
                  fontWeight: FontWeight.w600,
                  color: selected ? palette.onAccent : palette.text,
                ),
              ),
              if (board.hasIbom) ...<Widget>[
                const SizedBox(width: 6),
                Text(
                  'iBOM',
                  style: Theme.of(context).textTheme.labelSmall?.copyWith(
                    fontWeight: FontWeight.w700,
                    color: selected ? palette.onAccent : palette.accentInk,
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class _ShortagePanel extends StatefulWidget {
  const _ShortagePanel({
    required this.asyncShortage,
    required this.fromCache,
    required this.onRetry,
  });

  final AsyncValue<LabProjectShortage> asyncShortage;
  final bool fromCache;
  final VoidCallback onRetry;

  @override
  State<_ShortagePanel> createState() => _ShortagePanelState();
}

class _ShortagePanelState extends State<_ShortagePanel> {
  BomBucket? _selectedBucket;

  Color _bucketColor(GlassPalette palette, BomBucket bucket) {
    switch (bucket) {
      case BomBucket.stocked:
        return palette.success;
      case BomBucket.alternateSatisfied:
        return palette.accentInk;
      case BomBucket.shortage:
        return palette.danger;
      case BomBucket.selfSupplied:
        return palette.warning;
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final palette = GlassTokens.ofContext(context).palette;

    return GlassPanel(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text('缺料汇总', style: theme.textTheme.titleSmall),
          const SizedBox(height: 8),
          widget.asyncShortage.when(
            loading: () => const LinearProgressIndicator(),
            error: (error, _) => StatusBanner(
              tone: StatusTone.warning,
              dense: true,
              message: widget.fromCache
                  ? '离线状态下无法拉取实时缺料计算。'
                  : '缺料数据读取失败：$error',
              action: widget.fromCache
                  ? null
                  : TextButton(
                      onPressed: widget.onRetry,
                      child: const Text('重试'),
                    ),
            ),
            data: (data) {
              final counts = data.bucketCounts;
              final visibleRows = data.hasBucketMetadata
                  ? (_selectedBucket == null
                        ? data.items
                        : data.items
                              .where((item) => item.bucket == _selectedBucket)
                              .toList(growable: false))
                  : data.items
                        .where((item) => item.shortageQuantity > 0)
                        .toList(growable: false);

              return Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  if (data.missingBomBoards.isNotEmpty) ...<Widget>[
                    StatusBanner(
                      tone: StatusTone.warning,
                      dense: true,
                      message:
                          '以下子板尚未绑定 BOM，未计入缺料：${data.missingBomBoards.join('、')}',
                    ),
                    const SizedBox(height: 8),
                  ],
                  if (data.hasBucketMetadata &&
                      data.items.isNotEmpty) ...<Widget>[
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: <Widget>[
                        _BucketFilterChip(
                          key: const ValueKey('shortage-bucket-all'),
                          label: '全部 (${data.items.length})',
                          selected: _selectedBucket == null,
                          useAccentFill: true,
                          toneColor: palette.accentInk,
                          onTap: () => setState(() => _selectedBucket = null),
                        ),
                        for (final bucket in BomBucket.values)
                          _BucketFilterChip(
                            key: ValueKey(
                              'shortage-bucket-${bucket.wireValue}',
                            ),
                            label:
                                '${bucket.label} (${counts.countFor(bucket)})',
                            selected: _selectedBucket == bucket,
                            useAccentFill: false,
                            toneColor: _bucketColor(palette, bucket),
                            onTap: () =>
                                setState(() => _selectedBucket = bucket),
                          ),
                      ],
                    ),
                    const SizedBox(height: 10),
                  ],
                  if (data.items.isEmpty)
                    Text(
                      '暂无 BOM 需求明细。',
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: palette.muted,
                      ),
                    )
                  else if (visibleRows.isEmpty)
                    Text(
                      !data.hasBucketMetadata
                          ? '全部 BOM 需求已由领料占用覆盖，无缺料。'
                          : (_selectedBucket == BomBucket.shortage
                                ? '全部 BOM 需求已由领料占用或替代料覆盖，无缺料。'
                                : '「${_selectedBucket!.label}」分桶下暂无器件。'),
                      style: theme.textTheme.bodySmall?.copyWith(
                        color:
                            !data.hasBucketMetadata ||
                                _selectedBucket == BomBucket.shortage
                            ? palette.success
                            : palette.muted,
                      ),
                    )
                  else if (!data.hasBucketMetadata)
                    for (final item in visibleRows)
                      _DetailRowTile(
                        title: item.name.isNotEmpty ? item.name : item.itemKey,
                        subtitle:
                            '需求 ${UnifiedItem.formatQuantity(item.requiredQuantity)} · '
                            '已发 ${UnifiedItem.formatQuantity(item.issuedQuantity)}',
                        trailing:
                            '缺 ${UnifiedItem.formatQuantity(item.shortageQuantity)}',
                        trailingColor: palette.danger,
                        onTap: item.itemKey.isNotEmpty && !widget.fromCache
                            ? () => context.push(
                                UnifiedRoutes.itemDetail(item.itemKey),
                              )
                            : null,
                      )
                  else
                    for (final item in visibleRows)
                      _ShortageBucketRow(
                        item: item,
                        bucketColor: _bucketColor(palette, item.bucket),
                        fromCache: widget.fromCache,
                      ),
                ],
              );
            },
          ),
        ],
      ),
    );
  }
}

class _BucketFilterChip extends StatelessWidget {
  const _BucketFilterChip({
    super.key,
    required this.label,
    required this.selected,
    required this.useAccentFill,
    required this.toneColor,
    required this.onTap,
  });

  final String label;
  final bool selected;
  final bool useAccentFill;
  final Color toneColor;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final palette = GlassTokens.ofContext(context).palette;
    final bg = !selected
        ? palette.backdropSoft
        : (useAccentFill ? palette.accent : toneColor.withValues(alpha: 0.16));
    final fg = !selected
        ? palette.text
        : (useAccentFill ? palette.onAccent : toneColor);
    final border = !selected
        ? palette.hairline
        : (useAccentFill ? palette.accent : toneColor);

    return Semantics(
      button: true,
      selected: selected,
      label: label,
      child: InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: onTap,
        child: Container(
          constraints: const BoxConstraints(minHeight: 44),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
          decoration: BoxDecoration(
            color: bg,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: border, width: selected ? 1.0 : 0.6),
          ),
          alignment: Alignment.center,
          child: Text(
            label,
            style: Theme.of(context).textTheme.labelMedium?.copyWith(
              color: fg,
              fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
            ),
          ),
        ),
      ),
    );
  }
}

class _ShortageBucketRow extends StatelessWidget {
  const _ShortageBucketRow({
    required this.item,
    required this.bucketColor,
    required this.fromCache,
  });

  final LabProjectShortageItem item;
  final Color bucketColor;
  final bool fromCache;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final palette = GlassTokens.ofContext(context).palette;

    final trailingText = switch (item.bucket) {
      BomBucket.shortage =>
        '缺 ${UnifiedItem.formatQuantity(item.effectiveWarehouseShortage)}',
      BomBucket.alternateSatisfied => '替代满足',
      BomBucket.selfSupplied => '需另购',
      BomBucket.stocked => '库存充足',
    };

    final metaParts = <String>[
      if (item.catalogCode.isNotEmpty) item.catalogCode,
      '需求 ${UnifiedItem.formatQuantity(item.requiredQuantity)}',
      '已发 ${UnifiedItem.formatQuantity(item.issuedQuantity)}',
      if (item.availableQuantity != null)
        '在库 ${UnifiedItem.formatQuantity(item.availableQuantity!)}',
    ];

    return InkWell(
      borderRadius: BorderRadius.circular(10),
      onTap: item.itemKey.isNotEmpty && !fromCache
          ? () => context.push(UnifiedRoutes.itemDetail(item.itemKey))
          : null,
      child: Container(
        constraints: const BoxConstraints(minHeight: 48),
        padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 4),
        decoration: BoxDecoration(
          border: Border(
            bottom: BorderSide(color: palette.hairline, width: 0.5),
          ),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Row(
              children: <Widget>[
                Expanded(
                  child: Text(
                    item.name.isNotEmpty ? item.name : item.itemKey,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: theme.textTheme.bodyMedium?.copyWith(
                      color: palette.text,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 3,
                  ),
                  decoration: BoxDecoration(
                    color: bucketColor.withValues(alpha: 0.14),
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(
                      color: bucketColor.withValues(alpha: 0.5),
                      width: 0.6,
                    ),
                  ),
                  child: Text(
                    trailingText,
                    style: theme.textTheme.labelSmall?.copyWith(
                      color: bucketColor,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
                if (item.itemKey.isNotEmpty && !fromCache) ...<Widget>[
                  const SizedBox(width: 4),
                  Icon(Icons.chevron_right, size: 18, color: palette.muted),
                ],
              ],
            ),
            const SizedBox(height: 3),
            Text(
              metaParts.join(' · '),
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: theme.textTheme.labelSmall?.copyWith(color: palette.muted),
            ),
            if (item.isSelfSupplied ||
                item.alternateUsed != null ||
                item.alternates.isNotEmpty) ...<Widget>[
              const SizedBox(height: 6),
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: <Widget>[
                  if (item.isSelfSupplied)
                    _SmallTag(label: '自备件（不计入仓库缺料）', color: palette.warning),
                  if (item.alternateUsed != null)
                    _SmallTag(
                      label:
                          '已用替代 ${item.alternateUsed!.lcscCode}（${item.alternateUsed!.sourceLabel}）',
                      color: palette.accentInk,
                    ),
                  for (final alt in item.alternates)
                    InkWell(
                      borderRadius: BorderRadius.circular(8),
                      onTap: alt.itemKey.isNotEmpty && !fromCache
                          ? () => context.push(
                              UnifiedRoutes.itemDetail(alt.itemKey),
                            )
                          : null,
                      child: Container(
                        constraints: const BoxConstraints(minHeight: 32),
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
          ],
        ),
      ),
    );
  }
}

class _SmallTag extends StatelessWidget {
  const _SmallTag({required this.label, required this.color});

  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: color.withValues(alpha: 0.4), width: 0.5),
      ),
      child: Text(
        label,
        style: Theme.of(context).textTheme.labelSmall
            ?.copyWith(color: color, fontWeight: FontWeight.w600),
      ),
    );
  }
}

class _OccupancyPanel extends StatelessWidget {
  const _OccupancyPanel({
    required this.asyncOccupancy,
    required this.fromCache,
    required this.onRetry,
  });

  final AsyncValue<LabProjectOccupancy> asyncOccupancy;
  final bool fromCache;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final palette = GlassTokens.ofContext(context).palette;

    return GlassPanel(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text('项目占用（未归还领料）', style: theme.textTheme.titleSmall),
          const SizedBox(height: 8),
          asyncOccupancy.when(
            loading: () => const LinearProgressIndicator(),
            error: (error, _) => StatusBanner(
              tone: StatusTone.warning,
              dense: true,
              message: fromCache ? '离线状态下无法拉取实时领料占用。' : '占用数据读取失败：$error',
              action: fromCache
                  ? null
                  : TextButton(onPressed: onRetry, child: const Text('重试')),
            ),
            data: (data) {
              if (data.items.isEmpty) {
                return Text(
                  '当前没有未归还的项目领料占用。',
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: palette.muted,
                  ),
                );
              }
              return Column(
                children: <Widget>[
                  for (final item in data.items)
                    _DetailRowTile(
                      title: item.name.isNotEmpty ? item.name : item.itemKey,
                      subtitle: item.bags.isEmpty
                          ? (item.catalogCode.isNotEmpty
                                ? item.catalogCode
                                : item.itemKey)
                          : '袋码：${item.bags.map((b) => b.traceCode).where((c) => c.isNotEmpty).join('、')}',
                      trailing: UnifiedItem.formatQuantity(
                        item.outstandingQuantity,
                      ),
                      trailingColor: palette.accentInk,
                      onTap: item.itemKey.isNotEmpty && !fromCache
                          ? () => context.push(
                              UnifiedRoutes.itemDetail(item.itemKey),
                            )
                          : null,
                    ),
                ],
              );
            },
          ),
        ],
      ),
    );
  }
}

class _AssetsPanel extends StatelessWidget {
  const _AssetsPanel({
    required this.asyncAssets,
    required this.selectedBoardId,
    required this.onRetry,
  });

  final AsyncValue<List<LabProjectAsset>> asyncAssets;
  final int? selectedBoardId;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final palette = GlassTokens.ofContext(context).palette;

    return GlassPanel(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text('工程资料（只读清单）', style: theme.textTheme.titleSmall),
          const SizedBox(height: 8),
          asyncAssets.when(
            loading: () => const LinearProgressIndicator(),
            error: (error, _) => StatusBanner(
              tone: StatusTone.warning,
              dense: true,
              message: '工程资料列表加载失败：$error',
              action: TextButton(onPressed: onRetry, child: const Text('重试')),
            ),
            data: (assets) {
              final filtered = selectedBoardId == null
                  ? assets
                  : assets
                        .where(
                          (a) =>
                              a.boardId == null || a.boardId == selectedBoardId,
                        )
                        .toList();
              if (filtered.isEmpty) {
                return Text(
                  '暂无已上传的工程资料（可在网页端或 EDA 插件上传）。',
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: palette.muted,
                  ),
                );
              }
              return Column(
                children: <Widget>[
                  for (final asset in filtered)
                    _DetailRowTile(
                      title: asset.name,
                      subtitle: [
                        asset.kindLabel,
                        if (asset.sizeLabel.isNotEmpty) asset.sizeLabel,
                        if (asset.uploadedByName.isNotEmpty)
                          asset.uploadedByName,
                        if (asset.createDate.isNotEmpty) asset.createDate,
                      ].join(' · '),
                      trailing: asset.kindLabel,
                      trailingColor: palette.muted,
                    ),
                ],
              );
            },
          ),
        ],
      ),
    );
  }
}

class _DetailRowTile extends StatelessWidget {
  const _DetailRowTile({
    required this.title,
    required this.subtitle,
    required this.trailing,
    required this.trailingColor,
    this.onTap,
  });

  final String title;
  final String subtitle;
  final String trailing;
  final Color trailingColor;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final palette = GlassTokens.ofContext(context).palette;

    return InkWell(
      borderRadius: BorderRadius.circular(10),
      onTap: onTap,
      child: Container(
        constraints: const BoxConstraints(minHeight: 44),
        padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 4),
        decoration: BoxDecoration(
          border: Border(
            bottom: BorderSide(color: palette.hairline, width: 0.5),
          ),
        ),
        child: Row(
          children: <Widget>[
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Text(
                    title,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: theme.textTheme.bodyMedium?.copyWith(
                      color: palette.text,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                  if (subtitle.isNotEmpty)
                    Text(
                      subtitle,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: theme.textTheme.labelSmall?.copyWith(
                        color: palette.muted,
                      ),
                    ),
                ],
              ),
            ),
            const SizedBox(width: 8),
            Text(
              trailing,
              style: theme.textTheme.labelMedium?.copyWith(
                color: trailingColor,
                fontWeight: FontWeight.w700,
              ),
            ),
            if (onTap != null) ...<Widget>[
              const SizedBox(width: 4),
              Icon(Icons.chevron_right, size: 18, color: palette.muted),
            ],
          ],
        ),
      ),
    );
  }
}
