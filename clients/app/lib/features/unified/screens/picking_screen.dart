import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lab_inventory_client/models/lab_api_exception.dart';
import 'package:lab_inventory_client/widgets/lab_ui.dart';

import '../models/pick_orders.dart';
import '../providers/lab_errors.dart';
import '../providers/unified_providers.dart';
import '../unified_routes.dart';
import '../widgets/scan_input.dart';
import '../widgets/status_banner.dart';
import '../widgets/status_views.dart';

/// 货架拣货 (shelf picking).
///
/// Flow:
///   * load the operator's OWN pick orders (`picks/list`, `mine: true`);
///   * open one order (`picks/detail`) and scan the bag code printed on the
///     physical bag;
///   * a scan that matches one line highlights it; the operator then explicitly
///     taps 确认拣货 (`picks/confirm`), which is the ONLY call that runs a real
///     stock move;
///   * an open order may be cancelled (`picks/cancel`); cancelling only releases
///     the SOFT reservation and never changes stock.
///
/// A confirm/cancel whose transport outcome is unknown is NOT retried
/// automatically. The same `request_key` is kept and the operator can retry
/// deliberately: the server then replays the original result instead of applying
/// the move twice.
class PickingScreen extends ConsumerStatefulWidget {
  const PickingScreen({super.key, this.initialCode});

  /// A bag code carried by the route, if any. It is only offered to the first
  /// opened order; it is never sent anywhere by itself.
  final String? initialCode;

  @override
  ConsumerState<PickingScreen> createState() => _PickingScreenState();
}

class _PickingScreenState extends ConsumerState<PickingScreen> {
  final TextEditingController _scan = TextEditingController();

  /// `reserved` = 待拣 only; `null` = every state.
  String? _stateFilter = PickOrder.stateReserved;

  List<PickOrder> _orders = const <PickOrder>[];
  bool _loadingOrders = true;
  String? _ordersError;

  int? _openOrderId;
  PickOrder? _detail;
  bool _detailLoading = false;
  String? _detailError;

  int? _matchedLineId;
  String? _scanError;

  bool _confirming = false;
  String? _confirmKey;
  int? _confirmKeyOrderId;
  int? _confirmKeyLineId;

  bool _cancelling = false;
  String? _cancelKey;
  int? _cancelKeyOrderId;

  String? _actionNotice;
  String? _actionError;
  bool _initialCodeApplied = false;

  @override
  void initState() {
    super.initState();
    _scan.text = (widget.initialCode ?? '').trim();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _loadOrders();
    });
  }

  @override
  void dispose() {
    _scan.dispose();
    super.dispose();
  }

  /// Transport failures mean the write MAY or MAY NOT have been applied.
  bool _isUnknownOutcome(Object error) =>
      error is LabApiException &&
      (error.code == 'NETWORK_ERROR' || error.code == 'TRANSPORT_ERROR');

  Future<void> _loadOrders() async {
    if (!mounted) return;
    setState(() {
      _loadingOrders = true;
      _ordersError = null;
    });
    try {
      final page = await ref
          .read(labApiProvider)
          .picksList(state: _stateFilter, mine: true, limit: 50);
      if (!mounted) return;
      setState(() {
        _orders = page.orders;
        _loadingOrders = false;
      });
    } on LabApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _loadingOrders = false;
        _ordersError = error.message;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _loadingOrders = false;
        _ordersError = describeLabError(error);
      });
    }
  }

  void _selectFilter(String? value) {
    if (_stateFilter == value) return;
    setState(() {
      _stateFilter = value;
      _openOrderId = null;
      _detail = null;
      _detailError = null;
      _detailLoading = false;
      _resetScanState();
      _actionNotice = null;
      _actionError = null;
    });
    _loadOrders();
  }

  Future<void> _toggleDetail(PickOrder order) async {
    if (_openOrderId == order.id) {
      setState(() {
        _openOrderId = null;
        _detail = null;
        _detailError = null;
        _detailLoading = false;
        _resetScanState();
      });
      return;
    }
    setState(() {
      _openOrderId = order.id;
      _detail = null;
      _detailError = null;
      _detailLoading = true;
      _actionNotice = null;
      _actionError = null;
      _resetScanState();
    });
    _scan.clear();
    await _loadDetail(order.id);
  }

  Future<void> _loadDetail(int orderId) async {
    if (!mounted) return;
    setState(() {
      _detailLoading = true;
      _detailError = null;
    });
    try {
      final detail = await ref.read(labApiProvider).pickDetail(orderId);
      if (!mounted || _openOrderId != orderId) return;
      setState(() {
        _detail = detail;
        _detailLoading = false;
      });
      final initial = (widget.initialCode ?? '').trim();
      if (!_initialCodeApplied && initial.isNotEmpty) {
        _initialCodeApplied = true;
        _handleScan(initial);
      }
    } on LabApiException catch (error) {
      if (!mounted || _openOrderId != orderId) return;
      setState(() {
        _detailLoading = false;
        _detailError = error.message;
      });
    } catch (error) {
      if (!mounted || _openOrderId != orderId) return;
      setState(() {
        _detailLoading = false;
        _detailError = describeLabError(error);
      });
    }
  }

  void _resetScanState() {
    _matchedLineId = null;
    _scanError = null;
    _confirmKey = null;
    _confirmKeyOrderId = null;
    _confirmKeyLineId = null;
  }

  void _handleScan(String raw) {
    final detail = _detail;
    if (detail == null) {
      setState(() => _scanError = '请先打开拣货单明细，再扫描袋码。');
      return;
    }
    final code = raw.trim();
    if (code.isEmpty) return;

    PickLine? match;
    for (final line in detail.lines) {
      if (line.traceCode.isEmpty) continue;
      if (_sameCode(line.traceCode, code)) {
        match = line;
        break;
      }
    }

    String? problem;
    if (match == null) {
      problem = '袋码「$code」不属于当前拣货单，请核对后重试。';
    } else if (!match.canPick || !detail.canPick) {
      problem = '该袋码对应的行已拣货、已取消或拣货单已过期，不能再确认。';
      match = null;
    }

    setState(() {
      if (_matchedLineId != match?.id) {
        _confirmKey = null;
        _confirmKeyOrderId = null;
        _confirmKeyLineId = null;
      }
      _matchedLineId = match?.id;
      _scanError = problem;
      _actionNotice = null;
      _actionError = null;
    });
  }

  static bool _sameCode(String a, String b) =>
      a.trim().toLowerCase() == b.trim().toLowerCase();

  String _confirmKeyFor(int orderId, int lineId) {
    final existing = _confirmKey;
    if (existing != null &&
        _confirmKeyOrderId == orderId &&
        _confirmKeyLineId == lineId) {
      return existing;
    }
    final key = ref.read(requestKeyFactoryProvider)();
    _confirmKey = key;
    _confirmKeyOrderId = orderId;
    _confirmKeyLineId = lineId;
    return key;
  }

  String _cancelKeyFor(int orderId) {
    final existing = _cancelKey;
    if (existing != null && _cancelKeyOrderId == orderId) return existing;
    final key = ref.read(requestKeyFactoryProvider)();
    _cancelKey = key;
    _cancelKeyOrderId = orderId;
    return key;
  }

  Future<void> _confirmMatchedLine() async {
    final detail = _detail;
    final lineId = _matchedLineId;
    if (detail == null || lineId == null || _confirming) return;
    if (!detail.canPick) {
      setState(() => _actionError = '该拣货单已过期或已完成，不能确认拣货。');
      return;
    }
    final line = detail.lines.where((row) => row.id == lineId).firstOrNull;
    if (line == null || !line.canPick) {
      setState(() => _actionError = '该行已拣货、已取消或已过期，不能再确认。');
      return;
    }

    final key = _confirmKeyFor(detail.id, line.id);
    setState(() {
      _confirming = true;
      _actionNotice = null;
      _actionError = null;
    });
    try {
      final result = await ref
          .read(labApiProvider)
          .confirmPick(
            pickOrderId: detail.id,
            pickLineId: line.id,
            requestKey: key,
          );
      if (!mounted) return;
      final updated = result.order;
      setState(() {
        _confirming = false;
        _confirmKey = null;
        _confirmKeyOrderId = null;
        _confirmKeyLineId = null;
        _matchedLineId = null;
        _scanError = null;
        _scan.clear();
        if (updated != null) {
          _detail = updated;
          _replaceOrder(updated);
        }
        _actionNotice = result.replayed ? '库存已扣减（服务器回放了同一请求键的结果）。' : '库存已扣减。';
      });
      // Refresh the list so the row count / state is the server's latest.
      await _loadOrders();
    } on LabApiException catch (error) {
      if (!mounted) return;
      final unknown = _isUnknownOutcome(error);
      setState(() {
        _confirming = false;
        _actionNotice = null;
        _actionError = unknown
            ? '确认结果未知：${error.message}\n'
                  '请使用同一请求键重试；系统不会自动重试。'
            : error.message;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _confirming = false;
        _actionNotice = null;
        _actionError = '操作失败：${describeLabError(error)}';
      });
    }
  }

  Future<void> _cancelOrder() async {
    final detail = _detail;
    if (detail == null || _cancelling) return;
    if (!detail.canCancel) {
      setState(() => _actionError = '该拣货单已结束，不能取消。');
      return;
    }

    final key = _cancelKeyFor(detail.id);
    setState(() {
      _cancelling = true;
      _actionNotice = null;
      _actionError = null;
    });
    try {
      await ref
          .read(labApiProvider)
          .cancelPick(pickOrderId: detail.id, requestKey: key);
      if (!mounted) return;
      setState(() {
        _cancelling = false;
        _cancelKey = null;
        _cancelKeyOrderId = null;
        _openOrderId = null;
        _detail = null;
        _detailError = null;
        _detailLoading = false;
        _resetScanState();
        _actionNotice = '已取消拣货单，软预占已释放，库存未变动。';
      });
      await _loadOrders();
    } on LabApiException catch (error) {
      if (!mounted) return;
      final unknown = _isUnknownOutcome(error);
      setState(() {
        _cancelling = false;
        _actionNotice = null;
        _actionError = unknown
            ? '取消结果未知：${error.message}\n'
                  '请使用同一请求键重试；系统不会自动重试。'
            : error.message;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _cancelling = false;
        _actionNotice = null;
        _actionError = '操作失败：${describeLabError(error)}';
      });
    }
  }

  void _replaceOrder(PickOrder updated) {
    final index = _orders.indexWhere((order) => order.id == updated.id);
    if (index < 0) return;
    final next = <PickOrder>[..._orders];
    next[index] = updated;
    _orders = next;
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return Scaffold(
      appBar: LabAppBar(
        fallbackLocation: UnifiedRoutes.catalog,
        title: const Text('货架拣货'),
      ),
      body: ListView(
        padding: const EdgeInsets.all(12),
        children: <Widget>[
          const StatusBanner(
            message:
                '确认后才扣库存。扫描袋码只会定位待拣明细；'
                '点「确认拣货」才会生成真实库存变动。'
                '取消拣货单只释放软预占，不影响库存。',
            tone: StatusTone.notice,
          ),
          const SizedBox(height: 8),
          if (_actionNotice != null) ...<Widget>[
            StatusBanner(message: _actionNotice!, tone: StatusTone.success),
            const SizedBox(height: 8),
          ],
          if (_actionError != null) ...<Widget>[
            StatusBanner(message: _actionError!, tone: StatusTone.error),
            const SizedBox(height: 8),
          ],
          _buildFilter(theme),
          const SizedBox(height: 8),
          ..._buildOrderSection(theme),
          if (_openOrderId != null) ...<Widget>[
            const SizedBox(height: 8),
            _buildDetailSection(theme),
          ],
          const SizedBox(height: 8),
        ],
      ),
    );
  }

  Widget _buildFilter(ThemeData theme) {
    return Wrap(
      spacing: 8,
      children: <Widget>[
        ChoiceChip(
          label: const Text('待拣'),
          selected: _stateFilter == PickOrder.stateReserved,
          onSelected: (_) => _selectFilter(PickOrder.stateReserved),
        ),
        ChoiceChip(
          label: const Text('全部'),
          selected: _stateFilter == null,
          onSelected: (_) => _selectFilter(null),
        ),
        Padding(
          padding: const EdgeInsets.only(left: 4),
          child: Center(
            child: Text(
              '我的拣货单',
              style: theme.textTheme.labelMedium?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
          ),
        ),
      ],
    );
  }

  List<Widget> _buildOrderSection(ThemeData theme) {
    if (_loadingOrders && _orders.isEmpty) {
      return const <Widget>[
        SizedBox(height: 180, child: LoadingView(label: '正在加载拣货单…')),
      ];
    }
    if (_ordersError != null) {
      return <Widget>[
        SizedBox(
          height: 260,
          child: ErrorView(message: _ordersError!, onRetry: _loadOrders),
        ),
      ];
    }
    if (_orders.isEmpty) {
      return <Widget>[
        SizedBox(
          height: 240,
          child: EmptyView(
            title: '暂无拣货单',
            subtitle: _stateFilter == PickOrder.stateReserved
                ? '当前没有待拣的拣货单。可切换到「全部」查看已完成、已过期或已取消的单据。'
                : '当前账号没有拣货单。',
            icon: Icons.warehouse_outlined,
          ),
        ),
      ];
    }

    return <Widget>[
      if (_loadingOrders)
        const Padding(
          padding: EdgeInsets.only(bottom: 6),
          child: LinearProgressIndicator(minHeight: 2),
        ),
      for (final order in _orders)
        Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: _OrderCard(
            order: order,
            open: _openOrderId == order.id,
            onTap: () => _toggleDetail(order),
          ),
        ),
    ];
  }

  Widget _buildDetailSection(ThemeData theme) {
    final orderId = _openOrderId!;
    if (_detailLoading) {
      return const Card(
        child: SizedBox(height: 160, child: LoadingView(label: '正在加载拣货明细…')),
      );
    }
    if (_detailError != null) {
      return Card(
        child: SizedBox(
          height: 220,
          child: ErrorView(
            message: _detailError!,
            compact: true,
            onRetry: () => _loadDetail(orderId),
          ),
        ),
      );
    }
    final detail = _detail;
    if (detail == null) return const SizedBox.shrink();

    final matched = _matchedLineId == null
        ? null
        : detail.lines.where((line) => line.id == _matchedLineId).firstOrNull;

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: <Widget>[
            Row(
              children: <Widget>[
                Expanded(
                  child: Text(
                    '拣货明细 · ${detail.displayName}',
                    style: theme.textTheme.titleSmall,
                  ),
                ),
                IconButton(
                  tooltip: '收起明细',
                  icon: const Icon(Icons.expand_less),
                  onPressed: () {
                    setState(() {
                      _openOrderId = null;
                      _detail = null;
                      _detailError = null;
                      _detailLoading = false;
                      _resetScanState();
                    });
                  },
                ),
              ],
            ),
            if (detail.displayProject.isNotEmpty)
              Text(
                detail.displayProject,
                style: theme.textTheme.bodySmall?.copyWith(
                  color: theme.colorScheme.onSurfaceVariant,
                ),
              ),
            if (detail.isExpiredByTime)
              const Padding(
                padding: EdgeInsets.only(top: 8),
                child: StatusBanner(
                  message: '该拣货单已过期，不能确认拣货；如有需要请重新生成拣货单。',
                  tone: StatusTone.warning,
                ),
              ),
            const SizedBox(height: 8),
            if (detail.lines.isEmpty)
              const EmptyView(title: '该拣货单没有明细', icon: Icons.list_alt_outlined)
            else
              for (final line in detail.lines)
                _PickLineTile(line: line, highlighted: matched?.id == line.id),
            const Divider(height: 24),
            ScanInputField(
              controller: _scan,
              label: '扫描袋码',
              helperText: '扫描或输入实物袋上的追溯袋码，匹配到本单的行会自动高亮。',
              autofocus: false,
              enabled: detail.canPick && !_confirming && !_cancelling,
              onSubmit: _handleScan,
            ),
            if (_scanError != null) ...<Widget>[
              const SizedBox(height: 8),
              StatusBanner(message: _scanError!, tone: StatusTone.error),
            ],
            if (matched != null) ...<Widget>[
              const SizedBox(height: 8),
              StatusBanner(
                message:
                    '已匹配袋码 ${matched.traceCode}'
                    '${matched.locationLabel.isEmpty ? '' : ' · 库位 ${matched.locationLabel}'}'
                    '${matched.quantityLabel.isEmpty ? '' : ' · 数量 ${matched.quantityLabel}'}。'
                    '确认后才扣库存。',
                tone: StatusTone.info,
                icon: Icons.check_circle_outline,
              ),
              const SizedBox(height: 8),
              FilledButton.icon(
                onPressed: _confirming || !detail.canPick
                    ? null
                    : _confirmMatchedLine,
                icon: _confirming
                    ? const SizedBox(
                        width: 16,
                        height: 16,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Icon(Icons.check),
                label: Text(_confirming ? '确认中…' : '确认拣货'),
              ),
            ],
            if (detail.canCancel) ...<Widget>[
              const SizedBox(height: 8),
              OutlinedButton.icon(
                onPressed: _cancelling || _confirming ? null : _cancelOrder,
                icon: const Icon(Icons.cancel_outlined),
                label: Text(_cancelling ? '取消中…' : '取消拣货单'),
              ),
              const SizedBox(height: 4),
              Text(
                '取消只释放软预占，不会产生库存变动。',
                style: theme.textTheme.labelSmall?.copyWith(
                  color: theme.colorScheme.onSurfaceVariant,
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _OrderCard extends StatelessWidget {
  const _OrderCard({
    required this.order,
    required this.open,
    required this.onTap,
  });

  final PickOrder order;
  final bool open;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final subtitle = <String>[
      if (order.displayProject.isNotEmpty) order.displayProject,
      '行数 ${order.lineCount}',
      if (order.channel.isNotEmpty) order.channel,
      if (order.expiresAt != null) '过期 ${_formatDateTime(order.expiresAt)}',
    ].join(' · ');

    return Card(
      child: ListTile(
        onTap: onTap,
        leading: Icon(
          order.isExpiredByTime
              ? Icons.schedule
              : order.isPicked
              ? Icons.check_circle_outline
              : order.isCancelled
              ? Icons.cancel_outlined
              : Icons.inventory_2_outlined,
          color: order.isExpiredByTime
              ? theme.colorScheme.error
              : theme.colorScheme.primary,
        ),
        title: Text(
          order.displayName,
          style: const TextStyle(fontFamily: 'monospace'),
        ),
        subtitle: Text(subtitle),
        trailing: Row(
          mainAxisSize: MainAxisSize.min,
          children: <Widget>[
            Chip(
              label: Text(
                order.isExpiredByTime && !order.isExpired
                    ? '已过期'
                    : order.stateLabel,
              ),
              visualDensity: VisualDensity.compact,
            ),
            const SizedBox(width: 2),
            Icon(open ? Icons.expand_less : Icons.chevron_right),
          ],
        ),
      ),
    );
  }
}

class _PickLineTile extends StatelessWidget {
  const _PickLineTile({required this.line, required this.highlighted});

  final PickLine line;
  final bool highlighted;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final parts = <String>[
      if (line.traceCode.isNotEmpty) '袋码 ${line.traceCode}',
      if (line.locationLabel.isNotEmpty) '库位 ${line.locationLabel}',
      if (line.quantityLabel.isNotEmpty) '数量 ${line.quantityLabel}',
      if (line.sn.isNotEmpty) 'SN ${line.sn}',
      if (line.itemKey.isNotEmpty) line.itemKey,
    ];

    return Container(
      margin: const EdgeInsets.only(bottom: 6),
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      decoration: BoxDecoration(
        color: highlighted
            ? theme.colorScheme.primary.withValues(alpha: 0.12)
            : null,
        borderRadius: BorderRadius.circular(12),
        border: highlighted
            ? Border.all(
                color: theme.colorScheme.primary.withValues(alpha: 0.6),
              )
            : Border.all(color: theme.colorScheme.outlineVariant),
      ),
      child: Row(
        children: <Widget>[
          Icon(
            line.isPicked
                ? Icons.check_circle
                : line.isExpired
                ? Icons.schedule
                : Icons.inventory_2_outlined,
            size: 20,
            color: line.isPicked
                ? theme.colorScheme.secondary
                : theme.colorScheme.onSurfaceVariant,
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Text(line.displayName, style: theme.textTheme.bodyMedium),
                if (parts.isNotEmpty)
                  Text(
                    parts.join(' · '),
                    style: theme.textTheme.labelSmall?.copyWith(
                      color: theme.colorScheme.onSurfaceVariant,
                    ),
                  ),
              ],
            ),
          ),
          if (highlighted) ...<Widget>[
            const SizedBox(width: 6),
            Chip(
              avatar: Icon(
                Icons.check,
                size: 14,
                color: theme.colorScheme.primary,
              ),
              label: const Text('已匹配'),
              visualDensity: VisualDensity.compact,
            ),
          ],
          const SizedBox(width: 6),
          Chip(
            label: Text(line.stateLabel),
            visualDensity: VisualDensity.compact,
          ),
        ],
      ),
    );
  }
}

String _formatDateTime(DateTime? value) {
  if (value == null) return '';
  final local = value.toLocal();
  String two(int n) => n.toString().padLeft(2, '0');
  return '${two(local.month)}-${two(local.day)} ${two(local.hour)}:${two(local.minute)}';
}
