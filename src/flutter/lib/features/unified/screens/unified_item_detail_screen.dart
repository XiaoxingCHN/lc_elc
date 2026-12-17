import 'dart:async';

import 'package:lab_inventory_client/widgets/lab_ui.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../models/detail_models.dart';
import '../models/identity.dart';
import '../models/json_read.dart';
import '../models/part_note.dart';
import '../models/unified_item.dart';
import '../providers/catalog_fetch_controller.dart';
import '../providers/catalog_providers.dart';
import '../providers/cache_writer_providers.dart';
import '../providers/inventory_providers.dart';
import '../providers/material_providers.dart';
import '../providers/part_note_providers.dart';
import '../providers/unified_providers.dart';
import '../../warehouse/providers/stock_health_provider.dart';
import '../services/asset_cache.dart';
import '../unified_routes.dart';
import '../widgets/catalog_fetch_panel.dart';
import '../widgets/media_view.dart';
import '../widgets/status_banner.dart';
import '../widgets/status_views.dart';
import 'offline_views.dart';

/// Detail of ONE card: parameters, manual files, local archives, per-location
/// stock, the physical bags behind it and its own operation history.
///
/// The card identity is `lcsc:C123` or `lab:42`. When several local archives are
/// bound to the same C code they are ALL listed here separately - the merge
/// happens for the CARD only, never for the business records.
class UnifiedItemDetailScreen extends ConsumerStatefulWidget {
  const UnifiedItemDetailScreen({
    super.key,
    required this.itemKey,
    this.offline = false,
  });

  final String itemKey;

  /// Public offline mode: only cached parameters, images and manuals are shown -
  /// never stock, SN, bags or history (the cache does not contain them).
  final bool offline;

  @override
  ConsumerState<UnifiedItemDetailScreen> createState() =>
      _UnifiedItemDetailScreenState();
}

class _UnifiedItemDetailScreenState
    extends ConsumerState<UnifiedItemDetailScreen> {
  /// Assets are pinned once per screen instance (a "viewed" item stays offline
  /// available), after the first successful detail load.
  bool _assetsPinned = false;

  void _pinAssets(CatalogDetail detail, UnifiedItem? row) {
    if (_assetsPinned) return;
    _assetsPinned = true;

    final assets = <({String url, MediaKind kind})>[
      if (row?.imageUrl != null) (url: row!.imageUrl!, kind: MediaKind.image),
      if (row?.imageAlternateUrl != null)
        (url: row!.imageAlternateUrl!, kind: MediaKind.image),
      for (final file in detail.files) (url: file.url, kind: MediaKind.manual),
    ];
    if (assets.isEmpty) return;
    // Fire and forget through the writer seam: caching must never block the UI, and
    // a widget test can disable it entirely.
    ref.read(catalogCacheWriterProvider).pinItemAssets(assets);
  }

  @override
  Widget build(BuildContext context) {
    final itemKey = widget.itemKey.trim();
    if (itemKey.isEmpty) {
      return Scaffold(
        appBar: LabAppBar(
          title: const Text('器件详情'),
          fallbackLocation: UnifiedRoutes.catalog,
        ),
        body: const ErrorView(message: '缺少器件标识，无法打开详情。'),
      );
    }

    if (widget.offline) {
      // Same screen, read-only body: the offline mode shows public catalog facts
      // and cached files only.
      return Scaffold(
        appBar: LabAppBar(
          fallbackLocation: widget.offline
              ? UnifiedRoutes.offlineCatalog
              : UnifiedRoutes.catalog,
          title: const Text('器件详情（离线缓存）'),
        ),
        body: OfflineItemDetailView(itemKey: itemKey),
      );
    }

    final async = ref.watch(catalogDetailProvider(itemKey));
    final row = ref.watch(catalogRowProvider(itemKey));

    return Scaffold(
      appBar: LabAppBar(
        fallbackLocation: widget.offline
            ? UnifiedRoutes.offlineCatalog
            : UnifiedRoutes.catalog,
        title: Text(row?.title.isNotEmpty == true ? row!.title : '器件详情'),
        actions: <Widget>[
          IconButton(
            tooltip: '刷新',
            onPressed: () => ref.invalidate(catalogDetailProvider(itemKey)),
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: async.when(
        loading: () => const LoadingView(label: '正在读取器件详情…'),
        error: (error, _) => ErrorView(
          message: '$error',
          onRetry: () => ref.invalidate(catalogDetailProvider(itemKey)),
        ),
        data: (result) {
          if (!result.fromCache) _pinAssets(result.detail, row);
          return _DetailBody(
            itemKey: itemKey,
            result: result,
            row: row,
            onRefresh: () => ref.invalidate(catalogDetailProvider(itemKey)),
          );
        },
      ),
    );
  }
}

class _DetailBody extends ConsumerWidget {
  const _DetailBody({
    required this.itemKey,
    required this.result,
    required this.row,
    required this.onRefresh,
  });

  final String itemKey;
  final CachedDetailResult result;
  final UnifiedItem? row;
  final VoidCallback onRefresh;

  CatalogDetail get detail => result.detail;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final palette = GlassTokens.ofContext(context).palette;
    final item = detail.item ?? row;
    final kind = identityKindOf(itemKey);
    final internalQuantity = item?.labQuantity ?? detail.locationTotal ?? 0;
    final bootstrap = ref.watch(inventoryBootstrapProvider);
    final isManager = bootstrap.valueOrNull?.permissions.isManager ?? false;
    final currentUid = ref.watch(currentUidProvider);
    final isBoundLabItem =
        kind == IdentityKind.lab ||
        (item != null && item.hasLocalArchives) ||
        detail.templateIds.isNotEmpty;

    return ListView(
      padding: const EdgeInsets.all(12),
      children: <Widget>[
        if (result.fromCache)
          _OfflineBanner(result: result, onRetry: onRefresh),

        // ----------------------------------------------------------------- header
        Card(
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                CachedMediaImage(
                  url: item?.imageUrl,
                  alternateUrl: item?.imageAlternateUrl,
                  width: 110,
                  height: 110,
                  decodeWidth: 320,
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Text(
                        item?.title ?? itemKey,
                        style: theme.textTheme.titleMedium,
                      ),
                      if (item?.subtitle.isNotEmpty ?? false)
                        Text(item!.subtitle, style: theme.textTheme.bodySmall),
                      const SizedBox(height: 6),
                      Wrap(
                        spacing: 6,
                        runSpacing: 4,
                        children: <Widget>[
                          if (item?.catalogCode.isNotEmpty ?? false)
                            Chip(
                              label: Text(
                                displayCatalogCode(item!.catalogCode),
                              ),
                              visualDensity: VisualDensity.compact,
                            ),
                          if (kind == IdentityKind.lab)
                            const Chip(
                              label: Text('本地物料'),
                              visualDensity: VisualDensity.compact,
                            ),
                          for (final sn
                              in (item?.snCodes ?? const <String>[]).take(3))
                            Chip(
                              label: Text(sn),
                              visualDensity: VisualDensity.compact,
                            ),
                        ],
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 8),

        // ------------------------------------------------------------------ stock
        Card(
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Row(
                  children: <Widget>[
                    Expanded(
                      child: Text('库存', style: theme.textTheme.titleSmall),
                    ),
                    if (isManager && isBoundLabItem)
                      TextButton.icon(
                        key: const ValueKey('item-threshold-edit-btn'),
                        style: TextButton.styleFrom(
                          minimumSize: const Size(44, 44),
                          foregroundColor: palette.accentInk,
                        ),
                        onPressed: result.fromCache
                            ? null
                            : () => _showProductThresholdDialog(
                                  context,
                                  ref,
                                  itemKey: itemKey,
                                  detail: detail,
                                  item: item,
                                ),
                        icon: const Icon(Icons.tune, size: 16),
                        label: const Text('低库存阈值'),
                      ),
                  ],
                ),
                if (isManager && isBoundLabItem && result.fromCache)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 4),
                    child: Text(
                      '离线只读模式下不可修改低库存阈值。',
                      style: theme.textTheme.labelSmall?.copyWith(
                        color: palette.muted,
                      ),
                    ),
                  ),
                const SizedBox(height: 6),
                // Wrap, not Row: three metrics with six-digit quantities and a
                // long Chinese brand must not overflow a 320px phone.
                Wrap(
                  spacing: 20,
                  runSpacing: 8,
                  children: <Widget>[
                    _Metric(
                      label: '实验室内部库存',
                      value: UnifiedItem.formatQuantity(internalQuantity),
                      highlight: internalQuantity > 0,
                    ),
                    if (item != null)
                      _Metric(
                        label: '可用（可领用）',
                        value: UnifiedItem.formatQuantity(
                          item.labAvailableQuantity,
                        ),
                      ),
                    _Metric(
                      label: '立创商城现货',
                      value: item?.catalogStock == null
                          ? '未采集'
                          : UnifiedItem.formatQuantity(item!.catalogStock!),
                      muted: true,
                      subtitle: '仅供参考',
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 8),

        // ---------------------------------------------------------------- actions
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: <Widget>[
            OutlinedButton.icon(
              onPressed: () => context.push(
                Uri(
                  path: UnifiedRoutes.pendingReceipt,
                  queryParameters: {'item_key': itemKey},
                ).toString(),
              ),
              icon: const Icon(Icons.sell_outlined),
              label: const Text('制袋贴标'),
            ),
            FilledButton.icon(
              onPressed: () => context.push(
                UnifiedRoutes.receiptWith(itemKey, item?.title ?? ''),
              ),
              icon: const Icon(Icons.add_box_outlined),
              label: const Text('入库'),
            ),
            FilledButton.tonalIcon(
              onPressed: () => context.push(
                UnifiedRoutes.issueWith(itemKey, item?.title ?? ''),
              ),
              icon: const Icon(Icons.outbox_outlined),
              label: const Text('领料'),
            ),
            OutlinedButton.icon(
              onPressed: () => context.push(UnifiedRoutes.returnGoods),
              icon: const Icon(Icons.assignment_return_outlined),
              label: const Text('归还'),
            ),
            OutlinedButton.icon(
              onPressed: detail.bags.isEmpty
                  ? null
                  : () => context.push(
                      UnifiedRoutes.labelsForBag(detail.bags.first.id!),
                    ),
              icon: const Icon(Icons.qr_code_2),
              label: const Text('打印标签'),
            ),
            OutlinedButton.icon(
              onPressed: () => context.push(UnifiedRoutes.historyFor(itemKey)),
              icon: const Icon(Icons.history),
              label: const Text('历史追溯'),
            ),
          ],
        ),
        _CatalogRefreshSection(item: item),
        const SizedBox(height: 8),

        // ------------------------------------------------- local archives / SN
        if (item != null && item.hasLocalArchives)
          _Section(
            title: '本地档案与 SN',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                if (item.labTemplateIds.length > 1)
                  Text(
                    '同一编号下有 ${item.labTemplateIds.length} 个本地档案：'
                    '卡片只有一张，历史档案不合并也不删除。',
                    style: theme.textTheme.labelSmall,
                  ),
                for (final material in detail.materials)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 2),
                    child: Text(
                      <String>[
                        material.display,
                        if (material.quantity != null)
                          '库存 ${UnifiedItem.formatQuantity(material.quantity!)}',
                      ].join(' · '),
                    ),
                  ),
                if (detail.materials.isEmpty)
                  for (final sn in item.snCodes)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 2),
                      child: Text('SN：$sn'),
                    ),
                if (detail.materials.isEmpty && item.snCodes.isEmpty)
                  Text(
                    '共 ${item.labTemplateIds.length} 个本地档案；'
                    '扫码入库或在入库确认界面选择后即可看到对应 SN。',
                    style: theme.textTheme.labelSmall,
                  ),
              ],
            ),
          ),

        // ------------------------------------------------------ catalog-only action
        if (item != null && item.isCatalogCard && !item.hasLocalArchives)
          _CatalogOnlyActions(itemKey: itemKey, catalogCode: item.catalogCode),

        // ----------------------------------------------------------- part notes
        _PartNotesSection(
          itemKey: itemKey,
          catalogCode: item?.catalogCode ?? '',
          productTemplateId: detail.templateIds.isNotEmpty
              ? detail.templateIds.first
              : (item?.labTemplateIds.isNotEmpty == true
                    ? item!.labTemplateIds.first
                    : null),
          fromCache: result.fromCache,
          isManager: isManager,
          currentUid: currentUid,
        ),

        // ------------------------------------------------------------- locations
        _Section(
          title: '库位分布',
          child: detail.locations.isEmpty
              ? const Text('服务器没有返回库位分布。')
              : Column(
                  children: <Widget>[
                    for (final location in detail.locations)
                      ListTile(
                        dense: true,
                        contentPadding: EdgeInsets.zero,
                        leading: const Icon(Icons.location_on_outlined),
                        title: Text(location.display),
                        subtitle: location.path.isEmpty
                            ? null
                            : Text(location.path),
                        trailing: Text(
                          location.quantity == null
                              ? '—'
                              : UnifiedItem.formatQuantity(location.quantity!),
                          style: theme.textTheme.titleSmall,
                        ),
                        onTap: location.hasId
                            ? () {
                                ScaffoldMessenger.of(context).showSnackBar(
                                  SnackBar(
                                    content: Text('库位码：${location.code}'),
                                  ),
                                );
                              }
                            : null,
                      ),
                  ],
                ),
        ),

        // ------------------------------------------------------------------ bags
        _Section(
          title: '追溯袋 / 批次',
          trailing: detail.bags.isEmpty
              ? null
              : TextButton.icon(
                  onPressed: () => context.push(
                    UnifiedRoutes.labelsForBag(detail.bags.first.id!),
                  ),
                  icon: const Icon(Icons.qr_code_2, size: 16),
                  label: const Text('打标签'),
                ),
          child: detail.bags.isEmpty
              ? const Text('该器件还没有已入库的实物袋。')
              : Column(
                  children: <Widget>[
                    for (final bag in detail.bags)
                      Card(
                        margin: const EdgeInsets.only(bottom: 6),
                        child: ListTile(
                          dense: true,
                          leading: const Icon(Icons.inventory_2_outlined),
                          title: Text(
                            bag.display,
                            style: const TextStyle(fontFamily: 'monospace'),
                          ),
                          subtitle: Text(
                            <String>[
                              if (bag.sn.isNotEmpty) 'SN ${bag.sn}',
                              if (bag.locationCode.isNotEmpty ||
                                  bag.locationName.isNotEmpty)
                                '库位 ${bag.locationCode.isNotEmpty ? bag.locationCode : bag.locationName}',
                              if (bag.supplier.isNotEmpty) '来料 ${bag.supplier}',
                            ].join(' · '),
                          ),
                          trailing: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: <Widget>[
                              Text(
                                bag.quantity == null
                                    ? '—'
                                    : UnifiedItem.formatQuantity(bag.quantity!),
                                style: theme.textTheme.titleSmall,
                              ),
                              if (bag.hasId)
                                TextButton(
                                  onPressed: () => context.push(
                                    UnifiedRoutes.issueWholeBag(
                                        itemKey, bag.id!),
                                  ),
                                  child: const Text('整袋领用'),
                                ),
                            ],
                          ),
                          onTap: bag.hasId
                              ? () => context.push(
                                  UnifiedRoutes.labelsForBag(bag.id!),
                                )
                              : null,
                        ),
                      ),
                  ],
                ),
        ),

        // ------------------------------------------------------------ parameters
        _Section(
          title: '参数',
          child: (item?.parameters.isEmpty ?? true)
              ? const Text('已采集资料中没有参数记录。')
              : Column(
                  children: <Widget>[
                    for (final parameter in item!.parameters)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 2),
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: <Widget>[
                            SizedBox(
                              width: 120,
                              child: Text(
                                parameter.label,
                                style: theme.textTheme.bodySmall?.copyWith(
                                  color: theme.colorScheme.onSurfaceVariant,
                                ),
                              ),
                            ),
                            Expanded(child: Text(parameter.value)),
                          ],
                        ),
                      ),
                  ],
                ),
        ),

        // --------------------------------------------------------------- manuals
        _Section(
          title: '手册 / 数据表',
          child: ManualList(files: detail.files),
        ),

        // --------------------------------------------------------------- history
        _Section(
          title: '最近操作',
          trailing: TextButton(
            onPressed: () => context.push(UnifiedRoutes.historyFor(itemKey)),
            child: const Text('查看全部'),
          ),
          child: detail.history.isEmpty
              ? const Text('没有操作记录。')
              : Column(
                  children: <Widget>[
                    for (final operation in detail.history.take(5))
                      OperationTile(operation: operation),
                  ],
                ),
        ),
      ],
    );
  }
}

/// One operation row, shared by the detail page and the history screen.
///
/// Only business facts are shown (who / what / how much / which bag / where /
/// when). Raw API payloads are deliberately NOT displayed: the product screens
/// stay free of interface-level technical output.
class OperationTile extends StatelessWidget {
  const OperationTile({super.key, required this.operation, this.dense = true});

  final LabOperation operation;
  final bool dense;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final details = <String>[
      if (operation.actor.isNotEmpty) '操作人 ${operation.actor}',
      if (operation.borrower.isNotEmpty) '领用人 ${operation.borrower}',
      if (operation.project.isNotEmpty) '项目 ${operation.project}',
      if (operation.bagTrace.isNotEmpty) '袋 ${operation.bagTrace}',
      if (operation.locationCode.isNotEmpty) '库位 ${operation.locationCode}',
      if (operation.note.isNotEmpty) operation.note,
    ];

    return Card(
      margin: const EdgeInsets.only(bottom: 6),
      child: ListTile(
        dense: dense,
        leading: Icon(
          operation.isReceipt
              ? Icons.login
              : operation.isReturn
              ? Icons.assignment_return_outlined
              : Icons.logout,
          color: operation.isReceipt
              ? theme.colorScheme.primary
              : theme.colorScheme.tertiary,
        ),
        title: Text('${operation.title}  ${operation.signedQuantity}'.trim()),
        subtitle: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            if (details.isNotEmpty)
              Text(
                details.join(' · '),
                maxLines: 3,
                overflow: TextOverflow.ellipsis,
              ),
            if (operation.at != null)
              Text(
                _formatTime(operation.at!),
                style: theme.textTheme.labelSmall,
              ),
            if (operation.outstandingQuantity != null)
              Text(
                '尚未归还 ${UnifiedItem.formatQuantity(operation.outstandingQuantity!)}',
                style: theme.textTheme.labelSmall,
              ),
          ],
        ),
      ),
    );
  }

  static String _formatTime(DateTime time) {
    final local = time.toLocal();
    String two(int value) => value.toString().padLeft(2, '0');
    return '${local.year}-${two(local.month)}-${two(local.day)} '
        '${two(local.hour)}:${two(local.minute)}';
  }
}

/// Actions for a captured catalog row that has no local archive yet.
///
/// Root's requirement: a first receipt must never fail with "material does not
/// exist". The receipt flow creates the archive on demand, and these two buttons
/// let the operator do it explicitly up front - BEFORE any stock exists. Both
/// call real contract endpoints; the SN always comes from the server.
class _CatalogOnlyActions extends ConsumerWidget {
  const _CatalogOnlyActions({required this.itemKey, required this.catalogCode});

  final String itemKey;
  final String catalogCode;

  Future<void> _bind(BuildContext context, WidgetRef ref) async {
    final controller = TextEditingController();
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('绑定已有本地档案'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            const Text('把该立创编号绑定到一个已经存在的本地物料档案（product.template）。'),
            const SizedBox(height: 8),
            TextField(
              controller: controller,
              keyboardType: TextInputType.number,
              decoration: const InputDecoration(
                labelText: '本地档案 ID',
                border: OutlineInputBorder(),
              ),
            ),
          ],
        ),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('绑定'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;
    final id = int.tryParse(controller.text.trim());
    if (id == null) {
      if (context.mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(const SnackBar(content: Text('请输入有效的本地档案 ID（数字）。')));
      }
      return;
    }
    await ref
        .read(materialActionProvider.notifier)
        .bind(productTemplateId: id, catalogCode: catalogCode);
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final state = ref.watch(materialActionProvider);
    final theme = Theme.of(context);

    ref.listen<MaterialActionState>(materialActionProvider, (previous, next) {
      final message = next.error ?? next.notice;
      if (message == null ||
          message == previous?.error ||
          message == previous?.notice) {
        return;
      }
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(message)));
    });

    return _Section(
      title: '本地建档',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text(
            '该器件来自已采集的立创资料，实验室还没有对应档案。'
            '首次入库时会自动建档；也可以先手动建档再入库。',
            style: theme.textTheme.labelSmall,
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: <Widget>[
              FilledButton.tonalIcon(
                onPressed: state.running
                    ? null
                    : () => ref
                          .read(materialActionProvider.notifier)
                          .createMaterial(itemKey),
                icon: const Icon(Icons.add),
                label: const Text('创建本地物料（生成 SN）'),
              ),
              OutlinedButton.icon(
                onPressed: state.running ? null : () => _bind(context, ref),
                icon: const Icon(Icons.link),
                label: const Text('绑定已有档案'),
              ),
            ],
          ),
          if (state.created?.sn.isNotEmpty ?? false)
            Text(
              '已创建 SN：${state.created!.sn}',
              style: theme.textTheme.labelSmall,
            ),
          if (state.error != null)
            Text(
              state.error!,
              style: theme.textTheme.labelSmall?.copyWith(
                color: theme.colorScheme.error,
              ),
            ),
        ],
      ),
    );
  }
}

class _OfflineBanner extends StatelessWidget {
  const _OfflineBanner({required this.result, required this.onRetry});

  final CachedDetailResult result;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final savedAt = result.savedAt;
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: StatusBanner(
        icon: Icons.cloud_off,
        message:
            '当前显示本机离线缓存${savedAt == null ? '' : '（${savedAt.toLocal().toString().substring(0, 16)}）'}。'
            '这里的库存数量是缓存值，可能已经过期，不能当作实时数量；'
            '恢复连接后请点“重连”刷新。已缓存的图片和手册可以直接打开。',
        tone: StatusTone.notice,
        action: TextButton(onPressed: onRetry, child: const Text('重连')),
      ),
    );
  }
}

class _Section extends StatelessWidget {
  const _Section({required this.title, required this.child, this.trailing});

  final String title;
  final Widget child;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Row(
              children: <Widget>[
                Expanded(child: Text(title, style: theme.textTheme.titleSmall)),
                if (trailing != null) trailing!,
              ],
            ),
            const SizedBox(height: 6),
            child,
          ],
        ),
      ),
    );
  }
}

class _Metric extends StatelessWidget {
  const _Metric({
    required this.label,
    required this.value,
    this.highlight = false,
    this.muted = false,
    this.subtitle,
  });

  final String label;
  final String value;
  final bool highlight;
  final bool muted;
  final String? subtitle;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final color = highlight
        ? theme.colorScheme.primary
        : muted
        ? theme.colorScheme.outline
        : theme.colorScheme.onSurface;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Text(label, style: theme.textTheme.labelSmall),
        Text(
          value,
          style: theme.textTheme.titleMedium?.copyWith(
            color: color,
            fontWeight: FontWeight.w700,
          ),
        ),
        if (subtitle != null)
          Text(
            subtitle!,
            style: theme.textTheme.labelSmall?.copyWith(
              color: theme.colorScheme.outline,
              fontSize: 9,
            ),
          ),
      ],
    );
  }
}

/// "刷新资料": re-fetches the LCSC data of THIS ONE card.
///
/// There is deliberately no list-level or whole-library refresh anywhere in the
/// app: the endpoint takes one exact C code, and this section passes exactly the
/// code of the card being viewed. The top-bar "刷新" only reloads the local
/// detail record - it never calls LCSC.
class _CatalogRefreshSection extends ConsumerStatefulWidget {
  const _CatalogRefreshSection({required this.item});

  final UnifiedItem? item;

  @override
  ConsumerState<_CatalogRefreshSection> createState() =>
      _CatalogRefreshSectionState();
}

class _CatalogRefreshSectionState
    extends ConsumerState<_CatalogRefreshSection> {
  late final CatalogFetchController _fetch;

  @override
  void initState() {
    super.initState();
    _fetch = CatalogFetchController(
      api: ref.read(labApiProvider),
      onDone: () async {
        final key = widget.item?.itemKey;
        if (key == null || key.isEmpty) return;
        ref.invalidate(catalogDetailProvider(key));
        ref.invalidate(catalogRowProvider(key));
      },
    )..addListener(_onChanged);
  }

  void _onChanged() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    _fetch.dispose();
    super.dispose();
  }

  void _refresh(String code) {
    unawaited(
      _fetch.start(query: code, catalogCode: code, refresh: true),
    );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final code = displayCatalogCode(widget.item?.catalogCode ?? '');
    if (code.isEmpty) return const SizedBox.shrink();
    final status = _fetch.status;
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Align(
            alignment: Alignment.centerLeft,
            child: OutlinedButton.icon(
              onPressed: _fetch.busy || _fetch.running
                  ? null
                  : () => _refresh(code),
              icon: const Icon(Icons.sync),
              label: const Text('刷新资料'),
            ),
          ),
          Text(
            '只刷新这一个器件（$code）的立创资料，不影响其它条目。',
            style: theme.textTheme.labelSmall?.copyWith(
              color: theme.colorScheme.onSurfaceVariant,
            ),
          ),
          if (_fetch.busy || status != null)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: status == null
                  ? const CatalogFetchRunning()
                  : CatalogFetchPanel(
                      status: status,
                      onChoose: (candidate) =>
                          unawaited(_fetch.chooseCandidate(candidate)),
                      onQueryAgain:
                          status.isQueryable ? () => unawaited(_fetch.resume()) : null,
                    ),
            ),
        ],
      ),
    );
  }
}

Future<void> _showProductThresholdDialog(
  BuildContext context,
  WidgetRef ref, {
  required String itemKey,
  required CatalogDetail detail,
  required UnifiedItem? item,
}) async {
  final materials = detail.materials
      .where((m) => m.hasTemplateId)
      .toList(growable: false);
  final fallbackTemplateId = materials.isNotEmpty
      ? materials.first.templateId
      : (detail.templateIds.isNotEmpty
            ? detail.templateIds.first
            : (item?.labTemplateIds.isNotEmpty == true
                  ? item!.labTemplateIds.first
                  : null));

  int initialThreshold =
      firstInt(detail.raw, const [
        'low_stock_threshold',
        'lab_low_stock_threshold',
        'item_threshold',
      ]) ??
      firstInt(item?.raw ?? const <String, dynamic>{}, const [
        'low_stock_threshold',
        'lab_low_stock_threshold',
        'item_threshold',
      ]) ??
      -1;

  if (materials.isNotEmpty) {
    final firstMatThr = firstInt(materials.first.raw, const [
      'low_stock_threshold',
      'lab_low_stock_threshold',
      'item_threshold',
    ]);
    if (firstMatThr != null) initialThreshold = firstMatThr;
  }

  final result = await showDialog<Map<String, dynamic>>(
    context: context,
    builder: (dialogContext) => _ProductThresholdDialog(
      materials: materials,
      initialTemplateId: fallbackTemplateId,
      initialThreshold: initialThreshold,
      onSave: (templateId, threshold) => ref
          .read(labApiProvider)
          .inventoryThresholdSet(
            scope: 'product',
            threshold: threshold,
            productTemplateId: templateId,
            itemKey: templateId == null ? itemKey : null,
          ),
    ),
  );

  if (result == null) return;
  ref.invalidate(stockHealthSummaryProvider);
  ref.invalidate(catalogDetailProvider(itemKey));

  final thr = asInt(result['threshold']);
  final eff = asInt(result['effective_threshold']);
  final summary = thr == -1
      ? '已恢复继承全局默认${eff == null ? '' : '（生效阈值 $eff）'}'
      : (thr == 0
            ? '已关闭该器件低库存预警'
            : '已更新低库存阈值：${thr ?? ''}${eff == null ? '' : '（生效阈值 $eff）'}');
  if (context.mounted) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(summary)));
  }
}

class _ProductThresholdDialog extends StatefulWidget {
  const _ProductThresholdDialog({
    required this.materials,
    required this.initialTemplateId,
    required this.initialThreshold,
    required this.onSave,
  });

  final List<LabMaterial> materials;
  final int? initialTemplateId;
  final int initialThreshold;
  final Future<Map<String, dynamic>> Function(int? templateId, int threshold)
  onSave;

  @override
  State<_ProductThresholdDialog> createState() =>
      _ProductThresholdDialogState();
}

class _ProductThresholdDialogState extends State<_ProductThresholdDialog> {
  late final TextEditingController _controller;
  int? _selectedTemplateId;
  String? _errorText;
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    _selectedTemplateId = widget.initialTemplateId;
    _controller = TextEditingController(text: '${widget.initialThreshold}');
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final parsed = int.tryParse(_controller.text.trim());
    if (parsed == null || parsed < -1) {
      setState(() {
        _errorText = '请输入大于或等于 -1 的整数（-1 继承全局默认，0 关闭预警，>0 单件阈值）。';
      });
      return;
    }
    setState(() {
      _submitting = true;
      _errorText = null;
    });
    try {
      final res = await widget.onSave(_selectedTemplateId, parsed);
      if (mounted) Navigator.of(context).pop(res);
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
      title: const Text('设置单件低库存阈值'),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Text(
              '说明：-1 表示继承全局默认；0 表示关闭该器件预警；大于 0 表示单件专用预警阈值。',
              style: Theme.of(
                context,
              ).textTheme.bodySmall?.copyWith(color: palette.muted),
            ),
            if (widget.materials.length > 1) ...<Widget>[
              const SizedBox(height: 10),
              Text(
                '选择本地档案（SN）',
                style: Theme.of(context).textTheme.labelMedium,
              ),
              const SizedBox(height: 6),
              Wrap(
                spacing: 8,
                runSpacing: 6,
                children: <Widget>[
                  for (final m in widget.materials)
                    ChoiceChip(
                      label: Text(m.display),
                      selected: _selectedTemplateId == m.templateId,
                      onSelected: _submitting
                          ? null
                          : (_) {
                              setState(() {
                                _selectedTemplateId = m.templateId;
                                final thr = firstInt(m.raw, const [
                                  'low_stock_threshold',
                                  'lab_low_stock_threshold',
                                  'item_threshold',
                                ]);
                                if (thr != null) {
                                  _controller.text = '$thr';
                                }
                              });
                            },
                    ),
                ],
              ),
            ],
            const SizedBox(height: 12),
            TextField(
              key: const ValueKey('product-threshold-input'),
              controller: _controller,
              enabled: !_submitting,
              keyboardType: const TextInputType.numberWithOptions(signed: true),
              decoration: const InputDecoration(
                labelText: '阈值（-1 继承 / 0 关闭 / >0 单件）',
                border: OutlineInputBorder(),
              ),
            ),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 6,
              children: <Widget>[
                ActionChip(
                  key: const ValueKey('product-threshold-preset-inherit'),
                  label: const Text('-1 继承全局默认'),
                  onPressed: _submitting
                      ? null
                      : () {
                          _controller.text = '-1';
                          setState(() => _errorText = null);
                        },
                ),
                ActionChip(
                  key: const ValueKey('product-threshold-preset-off'),
                  label: const Text('0 关闭预警'),
                  onPressed: _submitting
                      ? null
                      : () {
                          _controller.text = '0';
                          setState(() => _errorText = null);
                        },
                ),
                ActionChip(
                  key: const ValueKey('product-threshold-preset-10'),
                  label: const Text('10 单件阈值'),
                  onPressed: _submitting
                      ? null
                      : () {
                          _controller.text = '10';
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
          key: const ValueKey('product-threshold-save-btn'),
          onPressed: _submitting ? null : _submit,
          child: Text(_submitting ? '保存中…' : '保存'),
        ),
      ],
    );
  }
}

class _PartNotesSection extends ConsumerStatefulWidget {
  const _PartNotesSection({
    required this.itemKey,
    required this.catalogCode,
    required this.productTemplateId,
    required this.fromCache,
    required this.isManager,
    required this.currentUid,
  });

  final String itemKey;
  final String catalogCode;
  final int? productTemplateId;
  final bool fromCache;
  final bool isManager;
  final int? currentUid;

  @override
  ConsumerState<_PartNotesSection> createState() => _PartNotesSectionState();
}

class _PartNotesSectionState extends ConsumerState<_PartNotesSection> {
  PartNoteKind? _selectedKind;

  Color _toneForKind(GlassPalette palette, PartNoteKind kind) {
    switch (kind) {
      case PartNoteKind.pitfall:
        return palette.danger;
      case PartNoteKind.substitute:
        return palette.success;
      case PartNoteKind.doc:
        return palette.accentInk;
    }
  }

  Future<void> _openCreateDialog() async {
    final created = await showDialog<LabPartNote>(
      context: context,
      builder: (dialogContext) => _AddPartNoteDialog(
        itemKey: widget.itemKey,
        catalogCode: widget.catalogCode,
        productTemplateId: widget.productTemplateId,
        initialKind: _selectedKind ?? PartNoteKind.pitfall,
      ),
    );
    if (created == null || !mounted) return;
    ref.invalidate(partNotesProvider(widget.itemKey));
    ScaffoldMessenger.of(
      context,
    ).showSnackBar(const SnackBar(content: Text('已新增器件笔记')));
  }

  Future<void> _archiveNote(LabPartNote note) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('归档笔记'),
        content: Text(
          '确定归档「${note.title.isNotEmpty ? note.title : note.kindLabel}」吗？归档后不再在列表中显示。',
        ),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: const Text('取消'),
          ),
          FilledButton(
            key: const ValueKey('part-note-archive-confirm-btn'),
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: const Text('确认归档'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;

    try {
      await ref.read(labApiProvider).catalogNotesArchive(note.id);
      if (!mounted) return;
      ref.invalidate(partNotesProvider(widget.itemKey));
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('笔记已归档')));
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text('归档失败：${describeLabError(error)}')));
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final palette = GlassTokens.ofContext(context).palette;
    final asyncNotes = ref.watch(partNotesProvider(widget.itemKey));
    final loaded = asyncNotes.valueOrNull;
    final isOffline = widget.fromCache || (loaded?.isOffline ?? false);
    final canWrite = !isOffline && (loaded?.available ?? true);

    return _Section(
      title: '器件笔记（避坑 / 平替 / 资料）',
      trailing: OutlinedButton.icon(
        key: const ValueKey('part-note-add-btn'),
        style: OutlinedButton.styleFrom(minimumSize: const Size(44, 44)),
        onPressed: canWrite ? _openCreateDialog : null,
        icon: const Icon(Icons.note_add_outlined, size: 18),
        label: const Text('新增笔记'),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          if (isOffline) ...<Widget>[
            const StatusBanner(
              tone: StatusTone.notice,
              dense: true,
              message: '离线只读模式下不可新增或归档团队笔记；恢复网络连接后可操作。',
            ),
            const SizedBox(height: 8),
          ],
          asyncNotes.when(
            loading: () => const Padding(
              padding: EdgeInsets.symmetric(vertical: 8),
              child: LinearProgressIndicator(),
            ),
            error: (error, _) => StatusBanner(
              tone: StatusTone.warning,
              dense: true,
              message: '笔记加载失败：${describeLabError(error)}',
              action: TextButton(
                onPressed: () =>
                    ref.invalidate(partNotesProvider(widget.itemKey)),
                child: const Text('重试'),
              ),
            ),
            data: (data) {
              if (!data.available) {
                return Text(
                  data.unavailableReason ?? '暂无法获取器件笔记。',
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: palette.muted,
                  ),
                );
              }

              final counts = data.counts;
              final visibleNotes = _selectedKind == null
                  ? data.notes
                  : data.notes
                        .where((n) => n.kind == _selectedKind)
                        .toList(growable: false);

              return Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: <Widget>[
                      _PartNoteFilterChip(
                        key: const ValueKey('part-note-filter-all'),
                        label: '全部 (${counts.total})',
                        selected: _selectedKind == null,
                        useAccentFill: true,
                        toneColor: palette.accentInk,
                        onTap: () => setState(() => _selectedKind = null),
                      ),
                      for (final kind in PartNoteKind.values)
                        _PartNoteFilterChip(
                          key: ValueKey('part-note-filter-${kind.wireValue}'),
                          label: '${kind.label} (${counts.countFor(kind)})',
                          selected: _selectedKind == kind,
                          useAccentFill: false,
                          toneColor: _toneForKind(palette, kind),
                          onTap: () => setState(() => _selectedKind = kind),
                        ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  if (visibleNotes.isEmpty)
                    Text(
                      _selectedKind == null
                          ? '暂无团队笔记，可点击「新增笔记」记录引脚避坑、实测平替或参考资料。'
                          : '「${_selectedKind!.label}」分类下暂无笔记。',
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: palette.muted,
                      ),
                    )
                  else
                    for (final note in visibleNotes)
                      _PartNoteCard(
                        note: note,
                        toneColor: _toneForKind(palette, note.kind),
                        canArchive:
                            note.canArchive ||
                            widget.isManager ||
                            (widget.currentUid != null &&
                                note.authorId == widget.currentUid),
                        isOffline: isOffline,
                        onTapSubstitute: note.substituteItemKey == null
                            ? null
                            : () => context.push(
                                UnifiedRoutes.itemDetail(
                                  note.substituteItemKey!,
                                ),
                              ),
                        onArchive: () => _archiveNote(note),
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

class _PartNoteFilterChip extends StatelessWidget {
  const _PartNoteFilterChip({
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
            border: Border.all(
              color: border,
              width: selected ? 1.0 : 0.6,
            ),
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

class _PartNoteCard extends StatelessWidget {
  const _PartNoteCard({
    required this.note,
    required this.toneColor,
    required this.canArchive,
    required this.isOffline,
    required this.onTapSubstitute,
    required this.onArchive,
  });

  final LabPartNote note;
  final Color toneColor;
  final bool canArchive;
  final bool isOffline;
  final VoidCallback? onTapSubstitute;
  final VoidCallback onArchive;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final palette = GlassTokens.ofContext(context).palette;
    final meta = <String>[
      if (note.authorName.isNotEmpty) note.authorName,
      if (note.displayDate.isNotEmpty) note.displayDate,
    ].join(' · ');

    return Container(
      key: ValueKey('part-note-card-${note.id}'),
      width: double.infinity,
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: palette.backdropSoft,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: palette.hairline, width: 0.6),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Row(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: <Widget>[
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                decoration: BoxDecoration(
                  color: toneColor.withValues(alpha: 0.14),
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(
                    color: toneColor.withValues(alpha: 0.5),
                    width: 0.6,
                  ),
                ),
                child: Text(
                  note.kindLabel,
                  style: theme.textTheme.labelSmall?.copyWith(
                    color: toneColor,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              if (note.title.isNotEmpty) ...<Widget>[
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    note.title,
                    style: theme.textTheme.titleSmall?.copyWith(
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
              ] else
                const Spacer(),
              if (canArchive)
                TextButton.icon(
                  key: ValueKey('part-note-archive-${note.id}'),
                  style: TextButton.styleFrom(
                    minimumSize: const Size(44, 44),
                    foregroundColor: palette.muted,
                  ),
                  onPressed: isOffline ? null : onArchive,
                  icon: const Icon(Icons.archive_outlined, size: 16),
                  label: const Text('归档'),
                ),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            note.body,
            style: theme.textTheme.bodyMedium?.copyWith(color: palette.text),
          ),
          if (note.hasSubstituteCode) ...<Widget>[
            const SizedBox(height: 8),
            InkWell(
              key: ValueKey('part-note-sub-${note.id}'),
              borderRadius: BorderRadius.circular(10),
              onTap: onTapSubstitute,
              child: Container(
                constraints: const BoxConstraints(minHeight: 44),
                padding: const EdgeInsets.symmetric(
                  horizontal: 10,
                  vertical: 6,
                ),
                decoration: BoxDecoration(
                  color: palette.accentSoft,
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(
                    color: palette.accentInk.withValues(alpha: 0.45),
                    width: 0.6,
                  ),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: <Widget>[
                    Icon(Icons.swap_horiz, size: 16, color: palette.accentInk),
                    const SizedBox(width: 6),
                    Text(
                      '平替 ${note.substituteCode!}',
                      style: theme.textTheme.labelMedium?.copyWith(
                        fontFamily: 'monospace',
                        color: palette.accentInk,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(width: 4),
                    Icon(
                      Icons.chevron_right,
                      size: 16,
                      color: palette.accentInk,
                    ),
                  ],
                ),
              ),
            ),
          ],
          if (meta.isNotEmpty) ...<Widget>[
            const SizedBox(height: 6),
            Text(
              meta,
              style: theme.textTheme.labelSmall?.copyWith(color: palette.muted),
            ),
          ],
        ],
      ),
    );
  }
}

class _AddPartNoteDialog extends ConsumerStatefulWidget {
  const _AddPartNoteDialog({
    required this.itemKey,
    required this.catalogCode,
    required this.productTemplateId,
    required this.initialKind,
  });

  final String itemKey;
  final String catalogCode;
  final int? productTemplateId;
  final PartNoteKind initialKind;

  @override
  ConsumerState<_AddPartNoteDialog> createState() => _AddPartNoteDialogState();
}

class _AddPartNoteDialogState extends ConsumerState<_AddPartNoteDialog> {
  late PartNoteKind _kind;
  final TextEditingController _titleController = TextEditingController();
  final TextEditingController _bodyController = TextEditingController();
  final TextEditingController _subController = TextEditingController();
  String? _errorText;
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    _kind = widget.initialKind;
  }

  @override
  void dispose() {
    _titleController.dispose();
    _bodyController.dispose();
    _subController.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final body = _bodyController.text.trim();
    if (body.isEmpty) {
      setState(() => _errorText = '请填写笔记正文。');
      return;
    }
    final title = _titleController.text.trim();
    final sub = _kind == PartNoteKind.substitute
        ? _subController.text.trim()
        : '';

    setState(() {
      _submitting = true;
      _errorText = null;
    });

    try {
      final created = await ref
          .read(labApiProvider)
          .catalogNotesCreate(
            itemKey: widget.itemKey,
            catalogCode: widget.catalogCode.isNotEmpty
                ? widget.catalogCode
                : null,
            productTemplateId: widget.productTemplateId,
            kind: _kind.wireValue,
            title: title.isEmpty ? null : title,
            body: body,
            substituteCode: sub.isEmpty ? null : sub,
          );
      if (mounted) Navigator.of(context).pop(created);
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
      title: const Text('新增器件笔记'),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Wrap(
              spacing: 8,
              runSpacing: 6,
              children: <Widget>[
                for (final kind in PartNoteKind.values)
                  ChoiceChip(
                    key: ValueKey('part-note-kind-${kind.wireValue}'),
                    label: Text(kind.label),
                    selected: _kind == kind,
                    onSelected: _submitting
                        ? null
                        : (_) => setState(() => _kind = kind),
                  ),
              ],
            ),
            const SizedBox(height: 12),
            TextField(
              key: const ValueKey('part-note-title-input'),
              controller: _titleController,
              enabled: !_submitting,
              maxLength: 120,
              decoration: const InputDecoration(
                labelText: '标题（可选）',
                border: OutlineInputBorder(),
              ),
            ),
            const SizedBox(height: 8),
            TextField(
              key: const ValueKey('part-note-body-input'),
              controller: _bodyController,
              enabled: !_submitting,
              maxLines: 4,
              maxLength: 2000,
              decoration: const InputDecoration(
                labelText: '正文（纯文本）',
                hintText: '例如：引脚 1 与丝印方向相反 / 实测可直接平替…',
                border: OutlineInputBorder(),
              ),
            ),
            if (_kind == PartNoteKind.substitute) ...<Widget>[
              const SizedBox(height: 8),
              TextField(
                key: const ValueKey('part-note-substitute-input'),
                controller: _subController,
                enabled: !_submitting,
                decoration: const InputDecoration(
                  labelText: '平替 C 编号（可选，如 C14663）',
                  border: OutlineInputBorder(),
                ),
              ),
            ],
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
          key: const ValueKey('part-note-submit-btn'),
          onPressed: _submitting ? null : _submit,
          child: Text(_submitting ? '发布中…' : '发布笔记'),
        ),
      ],
    );
  }
}
