import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../widgets/lab_ui.dart';
import '../../unified/models/unified_item.dart';
import '../../unified/providers/inventory_providers.dart';
import '../../unified/providers/unified_providers.dart';
import '../../unified/unified_routes.dart';
import '../../unified/widgets/item_card.dart';
import '../../unified/widgets/status_views.dart';
import '../providers/stock_health_provider.dart';
import '../providers/warehouse_providers.dart';
import '../providers/workbench_provider.dart';
import '../widgets/stat_tile.dart';
import '../widgets/workbench_todos_panel.dart';
import '../warehouse_routes.dart';

/// 库存速览: what the lab holds and what needs attention right now.
///
/// Combines the quant-authoritative totals with the server's stock health
/// distribution (充足 / 偏低 / 缺货), low-stock alerts, and closest-to-complete
/// active project readiness. When connected to an older server without
/// `/lab/api/inventory/health_summary`, the health & readiness sections degrade
/// gracefully with `—` instead of fabricating zeros.
class StockOverviewScreen extends ConsumerWidget {
  const StockOverviewScreen({super.key});

  void _refreshAll(WidgetRef ref) {
    ref.invalidate(stockOverviewProvider);
    ref.invalidate(stockHealthSummaryProvider);
    ref.invalidate(workbenchSummaryProvider);
  }

  Future<void> _showGlobalThresholdDialog(
    BuildContext context,
    WidgetRef ref,
    int currentThreshold,
  ) async {
    final saved = await showDialog<int>(
      context: context,
      builder: (dialogContext) => _GlobalThresholdDialog(
        initialThreshold: currentThreshold,
        onSave: (value) => ref.read(labApiProvider).inventoryThresholdSet(
          scope: 'global',
          threshold: value,
        ),
      ),
    );

    if (saved == null) return;
    ref.invalidate(stockHealthSummaryProvider);
    if (context.mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('已更新全局默认低库存阈值：$saved')),
      );
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final overview = ref.watch(stockOverviewProvider);
    final healthAsync = ref.watch(stockHealthSummaryProvider);
    final workbenchAsync = ref.watch(workbenchSummaryProvider);
    final bootstrap = ref.watch(inventoryBootstrapProvider);
    final isManager = bootstrap.valueOrNull?.permissions.isManager ?? false;
    final theme = Theme.of(context);
    final tokens = GlassTokens.ofContext(context);
    final palette = tokens.palette;

    return Scaffold(
      backgroundColor: Colors.transparent,
      appBar: LabAppBar(
        title: const Text('库存速览'),
        actions: <Widget>[
          IconButton(
            tooltip: '刷新',
            onPressed: () => _refreshAll(ref),
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
        children: <Widget>[
          const _UnifiedScanCard(),
          const SizedBox(height: 12),
          WorkbenchTodosPanel(asyncSummary: workbenchAsync),
          const SizedBox(height: 12),
          ...overview.when<List<Widget>>(
            loading: () => const <Widget>[
              Padding(
                padding: EdgeInsets.symmetric(vertical: 24),
                child: LoadingView(label: '正在汇总库存…'),
              ),
            ],
            error: (error, _) => <Widget>[
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 12),
                child: ErrorView(
                  message: '库存速览加载失败：$error',
                  onRetry: () => _refreshAll(ref),
                ),
              ),
            ],
            data: (data) {
          final health = healthAsync.valueOrNull;
          final hasAnyProjects =
              health != null && health.projectReadiness.isNotEmpty;
          if (data.isEmpty && !hasAnyProjects) {
            return <Widget>[
              EmptyView(
                title: '库里还没有器件',
                subtitle: '先去「器件库」检索或抓取资料，再制袋入库。',
                icon: Icons.inventory_2_outlined,
                action: FilledButton.tonalIcon(
                  onPressed: () => context.go(UnifiedRoutes.catalog),
                  icon: const Icon(Icons.search),
                  label: const Text('打开器件库'),
                ),
              ),
            ];
          }

          return <Widget>[
              GlassPanel(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    Text('当前库存', style: theme.textTheme.titleSmall),
                    const SizedBox(height: 12),
                    StatRow(
                      tiles: <Widget>[
                        StatTile(
                          label: '器件种类',
                          value: '${data.itemCount}',
                          icon: Icons.category_outlined,
                        ),
                        StatTile(
                          label: '有库存器件',
                          value: '${data.inStockItemCount}',
                          icon: Icons.check_circle_outline,
                          highlight: data.inStockItemCount > 0,
                        ),
                        StatTile(
                          label: '仓位',
                          value: '${data.locationCount}',
                          icon: Icons.warehouse_outlined,
                        ),
                        StatTile(
                          label: '实物袋',
                          value: '${data.bagCount}',
                          icon: Icons.inventory_outlined,
                        ),
                        StatTile(
                          label: '在库数量',
                          value: UnifiedItem.formatQuantity(data.totalQuantity),
                          icon: Icons.numbers,
                          highlight: data.totalQuantity > 0,
                          subtitle: '按 stock.quant 合计',
                        ),
                      ],
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 12),

              // ---- Stock health bar & chips ---------------------------------
              _StockHealthCard(
                healthAsync: healthAsync,
                palette: palette,
                theme: theme,
                onEditGlobalThreshold:
                    isManager && health != null && health.available
                    ? () => _showGlobalThresholdDialog(
                        context,
                        ref,
                        health.defaultThreshold,
                      )
                    : null,
              ),
              const SizedBox(height: 12),

              // ---- Low-stock alerts -----------------------------------------
              if (health != null && health.available) ...<Widget>[
                _LowStockAlertsCard(
                  health: health,
                  palette: palette,
                  theme: theme,
                  onTapItem: (item) =>
                      context.push(UnifiedRoutes.itemDetail(item.itemKey)),
                ),
                const SizedBox(height: 12),
              ],

              // ---- Active project readiness ---------------------------------
              _ProjectReadinessCard(
                healthAsync: healthAsync,
                palette: palette,
                theme: theme,
                onViewAllProjects: () => context.go(WarehouseRoutes.projects),
                onTapProject: (project) => context.push(
                  WarehouseRoutes.projectDetail(project.projectId),
                ),
              ),
              const SizedBox(height: 12),

              // ---- where things are (compact strip, full list one tap away) --
              if (data.locations.isNotEmpty) ...<Widget>[
                GlassPanel(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Row(
                        children: <Widget>[
                          Expanded(
                            child: Text('仓位分布', style: theme.textTheme.titleSmall),
                          ),
                          TextButton(
                            onPressed: () => context.go(WarehouseRoutes.locations),
                            child: const Text('全部仓位'),
                          ),
                        ],
                      ),
                      const SizedBox(height: 4),
                      for (final location in data.locations.take(5))
                        Padding(
                          padding: const EdgeInsets.symmetric(vertical: 4),
                          child: Row(
                            children: <Widget>[
                              Icon(
                                Icons.location_on_outlined,
                                size: 16,
                                color: theme.colorScheme.onSurfaceVariant,
                              ),
                              const SizedBox(width: 8),
                              Expanded(
                                child: Text(
                                  location.display,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: theme.textTheme.bodySmall,
                                ),
                              ),
                              Text(
                                '${location.bagCount ?? 0} 袋 · '
                                '${UnifiedItem.formatQuantity(location.quantity ?? 0)}',
                                style: theme.textTheme.labelSmall,
                              ),
                            ],
                          ),
                        ),
                    ],
                  ),
                ),
                const SizedBox(height: 12),
              ],

              // ---- in-stock parts --------------------------------------------
              Row(
                children: <Widget>[
                  Expanded(
                    child: Text('有库存器件', style: theme.textTheme.titleSmall),
                  ),
                  TextButton(
                    onPressed: () => context.go(UnifiedRoutes.catalog),
                    child: const Text('打开器件库'),
                  ),
                ],
              ),
              const SizedBox(height: 4),
              if (data.topItems.isEmpty)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 12),
                  child: Text(
                    data.inStockItemCount > 0
                        ? '服务器报告有库存器件 ${data.inStockItemCount} 种，但这一页没有返回卡片。'
                        : '暂无在库器件。',
                    style: theme.textTheme.bodySmall,
                  ),
                )
              else
                for (final item in data.topItems)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: ItemListTile(
                      item: item,
                      onTap: () => context.push(UnifiedRoutes.itemDetail(item.itemKey)),
                      onReceipt: () => context.push(UnifiedRoutes.receiptFor(item)),
                      onIssue: () => context.push(UnifiedRoutes.issueFor(item)),
                    ),
                  ),
              const SizedBox(height: 8),
              Text(
                '数字来自服务器：器件数按卡片计，在库数量与健康度按 Odoo stock.quant 合计。',
                style: theme.textTheme.labelSmall
                    ?.copyWith(color: palette.muted),
              ),
            ];
            },
          ),
        ],
      ),
    );
  }
}

class _UnifiedScanCard extends StatelessWidget {
  const _UnifiedScanCard();

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final palette = GlassTokens.ofContext(context).palette;
    return GlassPanel(
      key: const ValueKey('workbench-scan-card'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          Row(
            children: <Widget>[
              Icon(Icons.qr_code_scanner, size: 20, color: palette.accentInk),
              const SizedBox(width: 8),
              Expanded(
                child: Text('现场扫码', style: theme.textTheme.titleSmall),
              ),
            ],
          ),
          const SizedBox(height: 4),
          Text(
            '扫袋码、库位、SN 或立创 C 编号，查看详情后直接快捷借出或归还。',
            style: theme.textTheme.bodySmall?.copyWith(color: palette.muted),
          ),
          const SizedBox(height: 10),
          GlassButton(
            key: const ValueKey('unified-scan-button'),
            prominent: true,
            icon: Icons.qr_code_scanner,
            label: '统一扫码',
            onPressed: () => context.push(UnifiedRoutes.scan),
          ),
        ],
      ),
    );
  }
}

class _StockHealthCard extends StatelessWidget {
  const _StockHealthCard({
    required this.healthAsync,
    required this.palette,
    required this.theme,
    this.onEditGlobalThreshold,
  });

  final AsyncValue<StockHealthSummary> healthAsync;
  final GlassPalette palette;
  final ThemeData theme;
  final VoidCallback? onEditGlobalThreshold;

  @override
  Widget build(BuildContext context) {
    final health = healthAsync.valueOrNull;
    final available = health != null && health.available;
    final counts = available ? health.counts : StockHealthCounts.zero;

    return GlassPanel(
      key: const ValueKey('stock-health-card'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Row(
            children: <Widget>[
              Expanded(
                child: Text('库存健康', style: theme.textTheme.titleSmall),
              ),
              Text(
                available
                    ? '全局阈值 ${health.defaultThreshold}'
                    : (healthAsync.isLoading ? '加载中…' : '—'),
                style: theme.textTheme.labelSmall?.copyWith(color: palette.muted),
              ),
              if (onEditGlobalThreshold != null) ...<Widget>[
                const SizedBox(width: 8),
                TextButton.icon(
                  key: const ValueKey('set-global-threshold-btn'),
                  style: TextButton.styleFrom(
                    minimumSize: const Size(44, 44),
                    foregroundColor: palette.accentInk,
                  ),
                  onPressed: onEditGlobalThreshold,
                  icon: const Icon(Icons.tune, size: 16),
                  label: const Text('设置默认阈值'),
                ),
              ],
            ],
          ),
          const SizedBox(height: 10),
          _HealthDistributionBar(
            available: available,
            counts: counts,
            palette: palette,
          ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: <Widget>[
              _HealthChip(
                label: '充足',
                value: available ? '${counts.ok}' : '—',
                color: palette.success,
                textColor: palette.text,
              ),
              _HealthChip(
                label: '偏低',
                value: available ? '${counts.low}' : '—',
                color: palette.warning,
                textColor: palette.text,
              ),
              _HealthChip(
                label: '缺货',
                value: available ? '${counts.empty}' : '—',
                color: palette.danger,
                textColor: palette.text,
              ),
            ],
          ),
          if (!available && !healthAsync.isLoading) ...<Widget>[
            const SizedBox(height: 8),
            Text(
              '服务器暂未返回库存健康汇总（以 — 兜底）。',
              style: theme.textTheme.labelSmall?.copyWith(color: palette.muted),
            ),
          ],
        ],
      ),
    );
  }
}

class _HealthDistributionBar extends StatelessWidget {
  const _HealthDistributionBar({
    required this.available,
    required this.counts,
    required this.palette,
  });

  final bool available;
  final StockHealthCounts counts;
  final GlassPalette palette;

  @override
  Widget build(BuildContext context) {
    final total = counts.total;
    if (!available || total <= 0) {
      return ClipRRect(
        borderRadius: BorderRadius.circular(6),
        child: Container(
          height: 10,
          color: palette.hairline,
        ),
      );
    }
    return ClipRRect(
      borderRadius: BorderRadius.circular(6),
      child: SizedBox(
        height: 10,
        child: Row(
          children: <Widget>[
            if (counts.ok > 0)
              Expanded(
                flex: counts.ok,
                child: ColoredBox(color: palette.success),
              ),
            if (counts.low > 0)
              Expanded(
                flex: counts.low,
                child: ColoredBox(color: palette.warning),
              ),
            if (counts.empty > 0)
              Expanded(
                flex: counts.empty,
                child: ColoredBox(color: palette.danger),
              ),
          ],
        ),
      ),
    );
  }
}

class _HealthChip extends StatelessWidget {
  const _HealthChip({
    required this.label,
    required this.value,
    required this.color,
    required this.textColor,
  });

  final String label;
  final String value;
  final Color color;
  final Color textColor;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.14),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: color.withValues(alpha: 0.45), width: 0.8),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: <Widget>[
          Container(
            width: 8,
            height: 8,
            decoration: BoxDecoration(
              color: color,
              shape: BoxShape.circle,
            ),
          ),
          const SizedBox(width: 6),
          Text(
            '$label $value',
            style: theme.textTheme.labelMedium?.copyWith(
              color: textColor,
              fontWeight: FontWeight.w600,
            ),
          ),
        ],
      ),
    );
  }
}

class _LowStockAlertsCard extends StatelessWidget {
  const _LowStockAlertsCard({
    required this.health,
    required this.palette,
    required this.theme,
    required this.onTapItem,
  });

  final StockHealthSummary health;
  final GlassPalette palette;
  final ThemeData theme;
  final ValueChanged<LowStockAlertItem> onTapItem;

  @override
  Widget build(BuildContext context) {
    final items = health.lowStockItems;
    return GlassPanel(
      key: const ValueKey('low-stock-alerts-card'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Row(
            children: <Widget>[
              Expanded(
                child: Text('低库存预警', style: theme.textTheme.titleSmall),
              ),
              if (items.isNotEmpty)
                Text(
                  '${items.length} 项偏低',
                  style: theme.textTheme.labelSmall?.copyWith(
                    color: palette.warning,
                    fontWeight: FontWeight.w600,
                  ),
                ),
            ],
          ),
          const SizedBox(height: 8),
          if (items.isEmpty) ...<Widget>[
            Text(
              '当前没有触发低库存预警的物料。',
              style: theme.textTheme.bodySmall?.copyWith(color: palette.textSoft),
            ),
            const SizedBox(height: 4),
            Text(
              health.defaultThreshold == 0
                  ? '全局默认阈值为 0，仅在单件设置阈值后触发低库存预警。'
                  : '所有受控物料可用库存均高于对应预警阈值（全局默认 ${health.defaultThreshold}）。',
              style: theme.textTheme.labelSmall?.copyWith(color: palette.muted),
            ),
          ] else
            for (final item in items)
              InkWell(
                key: ValueKey('low-stock-item-${item.itemKey}'),
                borderRadius: BorderRadius.circular(14),
                onTap: () => onTapItem(item),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(minHeight: 48),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      vertical: 8,
                      horizontal: 4,
                    ),
                    child: Row(
                      children: <Widget>[
                        Icon(
                          Icons.warning_amber_rounded,
                          size: 18,
                          color: palette.warning,
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            mainAxisSize: MainAxisSize.min,
                            children: <Widget>[
                              Text(
                                item.name,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: theme.textTheme.bodyMedium?.copyWith(
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                              Text(
                                _alertSubtitle(item),
                                maxLines: 1,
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
                          '${UnifiedItem.formatQuantity(item.availableQty)} / '
                          '阈值 ${item.effectiveThreshold}',
                          style: theme.textTheme.labelMedium?.copyWith(
                            color: palette.warning,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                        const SizedBox(width: 4),
                        Icon(
                          Icons.chevron_right,
                          size: 18,
                          color: palette.muted,
                        ),
                      ],
                    ),
                  ),
                ),
              ),
        ],
      ),
    );
  }

  String _alertSubtitle(LowStockAlertItem item) {
    final parts = <String>[
      if (item.catalogCode != null) item.catalogCode!,
      if (item.sn != null) item.sn!,
      if (item.primaryLocationCode != null) '库位 ${item.primaryLocationCode!}',
    ];
    return parts.isEmpty ? item.itemKey : parts.join(' · ');
  }
}

class _ProjectReadinessCard extends StatelessWidget {
  const _ProjectReadinessCard({
    required this.healthAsync,
    required this.palette,
    required this.theme,
    required this.onViewAllProjects,
    required this.onTapProject,
  });

  final AsyncValue<StockHealthSummary> healthAsync;
  final GlassPalette palette;
  final ThemeData theme;
  final VoidCallback onViewAllProjects;
  final ValueChanged<ProjectReadinessSummary> onTapProject;

  @override
  Widget build(BuildContext context) {
    final health = healthAsync.valueOrNull;
    final available = health != null && health.available;
    final projects = health?.projectReadiness ?? const <ProjectReadinessSummary>[];

    return GlassPanel(
      key: const ValueKey('project-readiness-card'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Row(
            children: <Widget>[
              Expanded(
                child: Text('项目配套进度', style: theme.textTheme.titleSmall),
              ),
              TextButton(
                onPressed: onViewAllProjects,
                child: const Text('全部项目'),
              ),
            ],
          ),
          const SizedBox(height: 4),
          if (!available)
            Text(
              healthAsync.isLoading ? '正在计算项目配套进度…' : '配套进度暂不可用（—）。',
              style: theme.textTheme.bodySmall?.copyWith(color: palette.muted),
            )
          else if (projects.isEmpty)
            Text(
              '暂无活跃项目，可在「项目」页新建项目并导入 BOM。',
              style: theme.textTheme.bodySmall?.copyWith(color: palette.muted),
            )
          else
            for (final project in projects.take(6))
              InkWell(
                key: ValueKey('readiness-project-${project.projectId}'),
                borderRadius: BorderRadius.circular(14),
                onTap: () => onTapProject(project),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(minHeight: 52),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      vertical: 8,
                      horizontal: 4,
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        Row(
                          children: <Widget>[
                            Expanded(
                              child: Text(
                                project.name,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: theme.textTheme.bodyMedium?.copyWith(
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            ),
                            const SizedBox(width: 8),
                            Text(
                              project.readinessDisplay,
                              style: theme.textTheme.labelMedium?.copyWith(
                                color: _ratioColor(project),
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                            const SizedBox(width: 4),
                            Icon(
                              Icons.chevron_right,
                              size: 18,
                              color: palette.muted,
                            ),
                          ],
                        ),
                        const SizedBox(height: 4),
                        Row(
                          children: <Widget>[
                            Expanded(
                              child: Text(
                                _projectSubtitle(project),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: theme.textTheme.labelSmall?.copyWith(
                                  color: palette.muted,
                                ),
                              ),
                            ),
                          ],
                        ),
                        if (project.readinessRatio != null) ...<Widget>[
                          const SizedBox(height: 6),
                          ClipRRect(
                            borderRadius: BorderRadius.circular(4),
                            child: LinearProgressIndicator(
                              value: project.readinessRatio,
                              minHeight: 5,
                              backgroundColor: palette.hairline,
                              valueColor: AlwaysStoppedAnimation<Color>(
                                _ratioColor(project),
                              ),
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                ),
              ),
        ],
      ),
    );
  }

  Color _ratioColor(ProjectReadinessSummary project) {
    if (!project.hasBom) return palette.muted;
    if (project.isComplete) return palette.success;
    return palette.warning;
  }

  String _projectSubtitle(ProjectReadinessSummary project) {
    final setsText =
        project.plannedSets > 0 ? '计划 ${project.plannedSets} 套' : '未设套数';
    if (!project.hasBom) {
      return '$setsText · 未配置 BOM（—）';
    }
    if (project.shortageLines == 0) {
      return '$setsText · 已齐料（${project.readyLines}/${project.totalLines}）';
    }
    return '$setsText · 缺 ${project.shortageLines} 项（${project.readyLines}/${project.totalLines}）';
  }
}

class _GlobalThresholdDialog extends StatefulWidget {
  const _GlobalThresholdDialog({
    required this.initialThreshold,
    required this.onSave,
  });

  final int initialThreshold;
  final Future<Map<String, dynamic>> Function(int threshold) onSave;

  @override
  State<_GlobalThresholdDialog> createState() => _GlobalThresholdDialogState();
}

class _GlobalThresholdDialogState extends State<_GlobalThresholdDialog> {
  late final TextEditingController _controller;
  String? _errorText;
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    _controller = TextEditingController(text: '${widget.initialThreshold}');
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final parsed = int.tryParse(_controller.text.trim());
    if (parsed == null || parsed < 0) {
      setState(() => _errorText = '请输入大于或等于 0 的整数。');
      return;
    }
    setState(() {
      _submitting = true;
      _errorText = null;
    });
    try {
      await widget.onSave(parsed);
      if (mounted) Navigator.of(context).pop(parsed);
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _submitting = false;
        _errorText = describeLabError(error);
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final palette = GlassTokens.ofContext(context).palette;
    return AlertDialog(
      title: const Text('设置全局默认低库存阈值'),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Text(
              '设为 0 表示默认不触发预警（仅单件设置了阈值时才预警）；设为正整数则未单独配置阈值的物料均按此阈值预警。',
              style: Theme.of(
                context,
              ).textTheme.bodySmall?.copyWith(color: palette.muted),
            ),
            const SizedBox(height: 12),
            TextField(
              key: const ValueKey('global-threshold-input'),
              controller: _controller,
              enabled: !_submitting,
              keyboardType: TextInputType.number,
              decoration: const InputDecoration(
                labelText: '全局默认阈值（>= 0）',
                border: OutlineInputBorder(),
              ),
            ),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 6,
              children: <Widget>[
                for (final preset in <int>[0, 10, 50])
                  ActionChip(
                    label: Text(preset == 0 ? '0（默认不预警）' : '$preset'),
                    onPressed: _submitting
                        ? null
                        : () {
                            _controller.text = '$preset';
                            setState(() => _errorText = null);
                          },
                  ),
              ],
            ),
            if (_errorText != null) ...<Widget>[
              const SizedBox(height: 8),
              Text(
                _errorText!,
                style: Theme.of(
                  context,
                ).textTheme.bodySmall?.copyWith(color: palette.danger),
              ),
            ],
          ],
        ),
      ),
      actions: <Widget>[
        TextButton(
          onPressed: _submitting ? null : () => Navigator.of(context).pop(),
          child: const Text('取消'),
        ),
        FilledButton(
          key: const ValueKey('global-threshold-save-btn'),
          onPressed: _submitting ? null : _submit,
          child: Text(_submitting ? '保存中…' : '保存'),
        ),
      ],
    );
  }
}
