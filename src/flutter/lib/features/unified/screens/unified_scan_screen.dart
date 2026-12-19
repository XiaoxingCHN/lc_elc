import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../models/lab_api_exception.dart';
import '../../../widgets/lab_ui.dart';
import '../models/detail_models.dart';
import '../models/inventory.dart';
import '../models/unified_item.dart';
import '../providers/inventory_providers.dart';
import '../providers/unified_providers.dart';
import '../unified_routes.dart';
import '../widgets/scan_input.dart';
import '../widgets/status_banner.dart';

/// V5 unified scan: one code entry point for bag / material / location details
/// plus quick return and quick issue.
///
/// The server remains the sole authority: `resolve_code` decides what the code
/// means and returns `capabilities` / `capability_reasons`. Quick actions reuse
/// the existing issue/return controllers, including their idempotency keys and
/// original-issue-line constraints.
class UnifiedScanScreen extends ConsumerStatefulWidget {
  const UnifiedScanScreen({super.key, this.initialCode});

  final String? initialCode;

  @override
  ConsumerState<UnifiedScanScreen> createState() => _UnifiedScanScreenState();
}

class _UnifiedScanScreenState extends ConsumerState<UnifiedScanScreen> {
  final TextEditingController _input = TextEditingController();
  ResolvedCode? _resolved;
  LabBag? _selectedBag;
  String _raw = '';
  bool _resolving = false;
  String? _error;
  bool _initialSubmitted = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || _initialSubmitted) return;
      final initial = widget.initialCode?.trim();
      if (initial == null || initial.isEmpty) return;
      _initialSubmitted = true;
      _input.text = initial;
      _submit(initial);
    });
  }

  @override
  void dispose() {
    _input.dispose();
    super.dispose();
  }

  Future<void> _submit(String raw) async {
    final code = raw.trim();
    if (code.isEmpty || _resolving) return;
    setState(() {
      _raw = code;
      _resolving = true;
      _error = null;
      _selectedBag = null;
    });
    try {
      final resolved = await ref.read(labApiProvider).resolveCode(code);
      if (!mounted) return;
      final bag = _initialBagFor(resolved);
      setState(() {
        _resolved = resolved;
        _selectedBag = bag;
        _resolving = false;
        _error = null;
      });
    } on LabApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _resolving = false;
        _resolved = null;
        _error = error.message;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _resolving = false;
        _resolved = null;
        _error = describeLabError(error);
      });
    }
  }

  LabBag? _initialBagFor(ResolvedCode resolved) {
    if (resolved.bag != null && resolved.bag!.hasId) return resolved.bag;
    final unique = resolved.uniqueBag;
    if (unique != null && unique.hasId) return unique;
    return null;
  }

  Future<void> _selectBag(LabBag bag) async {
    if (!bag.hasId) return;
    final payload = bag.labelPayload;
    _input.text = payload;
    await _submit(payload);
  }

  Future<void> _selectCandidate(LabMaterial candidate) async {
    final sn = candidate.sn.trim();
    if (sn.isEmpty) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('该本地档案没有 SN，无法通过扫码唯一绑定；请在器件库中选择。')),
      );
      return;
    }
    _input.text = sn;
    await _submit(sn);
  }

  String? _issueDisabledReason(ResolvedCode resolved) {
    final bag = _selectedBag;
    final capabilities = resolved.capabilities;
    if (capabilities != null && capabilities.known && !capabilities.canIssue) {
      final reason = resolved.issueReason?.display;
      if (reason != null && reason.isNotEmpty) return reason;
    }
    if (bag == null || !bag.hasId) {
      if (resolved.bags.length > 1) {
        return '该物料有多个在库实物袋，请先选择具体袋。';
      }
      if (resolved.isMaterialCandidates) {
        return '命中多个本地档案，请先选择具体档案。';
      }
      return '请先扫描具体实物袋。';
    }
    if (capabilities != null && capabilities.known && !capabilities.canIssue) {
      return resolved.issueReason?.display ?? '当前对象不可领用。';
    }
    return null;
  }

  String? _returnDisabledReason(ResolvedCode resolved) {
    final capabilities = resolved.capabilities;
    if (capabilities != null && capabilities.known && !capabilities.canReturn) {
      return resolved.returnReason?.display ?? '当前对象不可归还。';
    }
    return null;
  }

  bool get _canUseServerActions => _resolved?.capabilities?.known ?? false;

  bool _legacyReturnLookupPossible(ResolvedCode resolved) {
    if (resolved.isLocation && resolved.bag == null) return false;
    return resolved.bag != null ||
        resolved.itemKey.isNotEmpty ||
        (resolved.sn ?? '').isNotEmpty;
  }

  Future<void> _openQuickIssue() async {
    final resolved = _resolved;
    final bag = _selectedBag;
    if (resolved == null || bag == null || !bag.hasId) return;
    final itemKey = resolved.itemKey.isNotEmpty
        ? resolved.itemKey
        : bag.itemKey;
    final itemName = resolved.displayName.isNotEmpty
        ? resolved.displayName
        : bag.itemName;
    final controller = ref.read(issueControllerProvider.notifier);
    final current = ref.read(issueControllerProvider);
    final sameAttempt =
        !current.succeeded &&
        current.lines.length == 1 &&
        current.lines.first.bagId == bag.id &&
        current.lines.first.whole &&
        current.isPersonalProject &&
        current.projectId == null;
    if (!sameAttempt) {
      controller.reset();
      controller.setItem(itemKey: itemKey, itemName: itemName);
      controller.addBag(bag);
      controller.selectPersonalIssueProject();
      final bootstrap = ref.read(inventoryBootstrapProvider).valueOrNull;
      final self = bootstrap?.selfBorrower(
        currentUid: ref.read(currentUidProvider),
      );
      if (self != null) controller.setBorrower(self.id);
    }

    await showModalBottomSheet<void>(
      context: context,
      useSafeArea: true,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (sheetContext) => _QuickIssueSheet(
        bag: bag,
        itemKey: itemKey,
        itemName: itemName,
        canIssueForOthers: resolved.capabilities?.canIssueForOthers ?? false,
        onSuccess: (message) {
          Navigator.of(sheetContext).pop();
          _afterSuccess(message);
        },
      ),
    );
  }

  Future<void> _openQuickReturn() async {
    final resolved = _resolved;
    if (resolved == null) return;
    var candidates = _returnCandidates(resolved);
    if (candidates.isEmpty && resolved.capabilities == null) {
      final legacy = ref.read(returnControllerProvider.notifier);
      setState(() => _resolving = true);
      await legacy.scanCode(_raw);
      if (!mounted) return;
      final state = ref.read(returnControllerProvider);
      setState(() => _resolving = false);
      candidates = <ScanOutstandingIssue>[
        for (final match in state.scanMatches)
          ScanOutstandingIssue(issue: match.issue, line: match.line),
      ];
      if (candidates.isEmpty && state.selectedLine != null) {
        final issue = state.selectedIssue;
        if (issue != null) {
          candidates = <ScanOutstandingIssue>[
            ScanOutstandingIssue(issue: issue, line: state.selectedLine!),
          ];
        }
      }
      if (candidates.isEmpty) {
        final message = state.scanError ?? '没有找到该编码对应的未归还领用记录（可能已归还，或不属于当前账号）。';
        if (mounted) {
          ScaffoldMessenger.of(context)
              .showSnackBar(SnackBar(content: Text(message)));
        }
        return;
      }
    }
    if (candidates.isEmpty) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(const SnackBar(content: Text('没有可归还的未归还领用记录。')));
      }
      return;
    }

    await showModalBottomSheet<void>(
      context: context,
      useSafeArea: true,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (sheetContext) => _QuickReturnSheet(
        candidates: candidates,
        onSuccess: (message) {
          Navigator.of(sheetContext).pop();
          _afterSuccess(message);
        },
      ),
    );
  }

  List<ScanOutstandingIssue> _returnCandidates(ResolvedCode resolved) {
    final all =
        resolved.detail?.outstandingIssues ?? const <ScanOutstandingIssue>[];
    final bag = _selectedBag;
    if (bag == null || !bag.hasId) return all;
    // A scanned physical bag may only return issues of THAT bag. A material
    // scan may show outstanding issues across several bags; each row names its
    // original bag and the return API still binds to that exact issue line.
    final scannedPhysicalBag =
        resolved.isBag || resolved.detail?.entityType == 'bag';
    if (!scannedPhysicalBag) return all;
    final exact = all
        .where((row) {
          if (row.bagId != null && row.bagId! > 0) return row.bagId == bag.id;
          if (row.traceCode.isNotEmpty && bag.traceCode.isNotEmpty) {
            return row.traceCode.toLowerCase() == bag.traceCode.toLowerCase();
          }
          return false;
        })
        .toList(growable: false);
    return exact;
  }

  void _afterSuccess(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(message)));
    final raw = _raw;
    if (raw.isNotEmpty) _submit(raw);
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final palette = GlassTokens.ofContext(context).palette;
    final resolved = _resolved;
    final selectedBag = _selectedBag;
    final issueReason = resolved == null
        ? null
        : _issueDisabledReason(resolved);
    final returnReason = resolved == null
        ? null
        : _returnDisabledReason(resolved);
    final canTapIssue = resolved != null && issueReason == null && !_resolving;
    final candidates = resolved == null
        ? const <ScanOutstandingIssue>[]
        : _returnCandidates(resolved);
    final canTapReturn =
        resolved != null &&
        returnReason == null &&
        !_resolving &&
        ((resolved.capabilities?.known ?? false)
            ? candidates.isNotEmpty
            : (candidates.isNotEmpty || _legacyReturnLookupPossible(resolved)));

    return PopScope<Object?>(
      canPop: GoRouter.of(context).canPop(),
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) {
          LabBackButton.goBack(context, UnifiedRoutes.catalog);
        }
      },
      child: Scaffold(
        backgroundColor: Colors.transparent,
        appBar: LabAppBar(
          title: const Text('统一扫码'),
          fallbackLocation: UnifiedRoutes.catalog,
        ),
        body: ListView(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 28),
          children: <Widget>[
            GlassPanel(
              child: ScanInputField(
                key: const ValueKey('unified-scan-input'),
                controller: _input,
                label: '扫描或输入编码',
                helperText: '支持 LABB: 追溯袋码、LABL: 库位码、物料 SN、立创 C 编号；识别后再确认快捷动作。',
                autofocus: widget.initialCode == null,
                enabled: !_resolving,
                onSubmit: _submit,
              ),
            ),
            if (_resolving) ...<Widget>[
              const SizedBox(height: 12),
              const LinearProgressIndicator(),
            ],
            if (_error != null) ...<Widget>[
              const SizedBox(height: 12),
              StatusBanner(
                key: const ValueKey('unified-scan-error'),
                tone: StatusTone.error,
                message: _error!,
              ),
            ],
            if (resolved != null) ...<Widget>[
              const SizedBox(height: 12),
              _ScanDetailCard(
                resolved: resolved,
                selectedBag: selectedBag,
                raw: _raw,
              ),
              if (resolved.bags.length > 1 && selectedBag == null) ...<Widget>[
                const SizedBox(height: 12),
                _BagChooserPanel(
                  bags: resolved.bags,
                  total: resolved.detail?.bagsTotal ?? resolved.bags.length,
                  hasMore: resolved.detail?.bagsHasMore ?? false,
                  onSelect: _selectBag,
                ),
              ],
              if (resolved.isMaterialCandidates) ...<Widget>[
                const SizedBox(height: 12),
                _CandidateChooserPanel(
                  candidates: resolved.candidates,
                  onSelect: _selectCandidate,
                ),
              ],
              if ((resolved.detail?.outstandingIssues ?? const [])
                  .isNotEmpty) ...<Widget>[
                const SizedBox(height: 12),
                _OutstandingPanel(
                  issues: resolved.detail!.outstandingIssues,
                  total: resolved.detail!.outstandingTotal,
                  hasMore: resolved.detail!.outstandingHasMore,
                ),
              ],
              const SizedBox(height: 12),
              GlassPanel(
                key: const ValueKey('scan-quick-actions'),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: <Widget>[
                    Text('快捷动作', style: theme.textTheme.titleSmall),
                    const SizedBox(height: 10),
                    GlassButton(
                      key: const ValueKey('quick-issue-button'),
                      prominent: true,
                      icon: Icons.outbox_outlined,
                      label: selectedBag == null
                          ? '快捷借出（先选择具体袋）'
                          : '快捷借出（整袋 · ${selectedBag.display}）',
                      onPressed: canTapIssue ? _openQuickIssue : null,
                    ),
                    if (issueReason != null) ...<Widget>[
                      const SizedBox(height: 6),
                      Text(
                        issueReason,
                        key: const ValueKey('quick-issue-reason'),
                        style: theme.textTheme.labelSmall?.copyWith(
                          color: palette.warning,
                        ),
                      ),
                    ],
                    const SizedBox(height: 10),
                    GlassButton(
                      key: const ValueKey('quick-return-button'),
                      icon: Icons.assignment_return_outlined,
                      label: '快捷归还',
                      onPressed: canTapReturn ? _openQuickReturn : null,
                    ),
                    if (returnReason != null) ...<Widget>[
                      const SizedBox(height: 6),
                      Text(
                        returnReason,
                        key: const ValueKey('quick-return-reason'),
                        style: theme.textTheme.labelSmall?.copyWith(
                          color: palette.warning,
                        ),
                      ),
                    ],
                    if (!_canUseServerActions) ...<Widget>[
                      const SizedBox(height: 8),
                      Text(
                        '旧版服务端未返回对象权限；快捷动作提交时仍由服务端校验。',
                        style: theme.textTheme.labelSmall?.copyWith(
                          color: palette.muted,
                        ),
                      ),
                    ],
                    if (resolved.itemKey.isNotEmpty) ...<Widget>[
                      const SizedBox(height: 8),
                      Wrap(
                        spacing: 8,
                        runSpacing: 4,
                        children: <Widget>[
                          TextButton(
                            onPressed: () => context.push(
                              UnifiedRoutes.itemDetail(resolved.itemKey),
                            ),
                            child: const Text('查看器件详情'),
                          ),
                          TextButton(
                            onPressed: () => context.push(
                              UnifiedRoutes.historyFor(resolved.itemKey),
                            ),
                            child: const Text('历史追溯'),
                          ),
                        ],
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _ScanDetailCard extends StatelessWidget {
  const _ScanDetailCard({
    required this.resolved,
    required this.selectedBag,
    required this.raw,
  });

  final ResolvedCode resolved;
  final LabBag? selectedBag;
  final String raw;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final palette = GlassTokens.ofContext(context).palette;
    final location = resolved.effectiveLocation;
    final detail = resolved.detail;
    final name = resolved.displayName;
    final chips = <String>[
      if (resolved.catalogCode.isNotEmpty) resolved.catalogCode,
      if (resolved.mpn.isNotEmpty) resolved.mpn,
      if (resolved.packageName.isNotEmpty) resolved.packageName,
      if ((resolved.sn ?? detail?.sn ?? '').isNotEmpty)
        'SN ${resolved.sn ?? detail!.sn}',
    ];
    final projects = detail?.projects ?? const <ScanProjectRef>[];

    return GlassPanel(
      key: const ValueKey('scan-detail-card'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Expanded(
                child: Text(
                  name.isNotEmpty ? name : raw,
                  style: theme.textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                decoration: BoxDecoration(
                  color: palette.accent.withValues(alpha: 0.16),
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(
                    color: palette.accent.withValues(alpha: 0.45),
                    width: 0.6,
                  ),
                ),
                child: Text(
                  resolved.displayKind,
                  style: theme.textTheme.labelSmall?.copyWith(
                    color: palette.accentInk,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
            ],
          ),
          if (chips.isNotEmpty) ...<Widget>[
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 6,
              children: <Widget>[
                for (final chip in chips)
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
                      chip,
                      style: theme.textTheme.labelSmall?.copyWith(
                        color: palette.textSoft,
                      ),
                    ),
                  ),
              ],
            ),
          ],
          if ((selectedBag?.traceCode ?? resolved.traceCode)
              .isNotEmpty) ...<Widget>[
            const SizedBox(height: 10),
            Text(
              '追溯码：${selectedBag?.traceCode ?? resolved.traceCode}',
              style: theme.textTheme.bodySmall?.copyWith(
                fontFamily: 'monospace',
              ),
            ),
          ],
          const SizedBox(height: 10),
          Wrap(
            spacing: 18,
            runSpacing: 8,
            children: <Widget>[
              if (resolved.onHandQuantity != null)
                _Metric(
                  label: '在库',
                  value: UnifiedItem.formatQuantity(
                    selectedBag?.quantity ?? resolved.onHandQuantity!,
                  ),
                ),
              if (selectedBag?.availableQuantity != null ||
                  resolved.availableQuantity != null)
                _Metric(
                  label: '可用',
                  value: UnifiedItem.formatQuantity(
                    selectedBag?.availableQuantity ??
                        resolved.availableQuantity ??
                        0,
                  ),
                ),
              if (resolved.reservedQuantity != null)
                _Metric(
                  label: '预留',
                  value: UnifiedItem.formatQuantity(resolved.reservedQuantity!),
                ),
              if (detail != null && detail.entityType == 'location')
                _Metric(label: '实物袋', value: '${detail.bagCount}'),
            ],
          ),
          if (location != null) ...<Widget>[
            const SizedBox(height: 10),
            Row(
              children: <Widget>[
                Icon(
                  Icons.location_on_outlined,
                  size: 16,
                  color: palette.muted,
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    <String>[
                      if (location.display.isNotEmpty) location.display,
                      if (location.path.isNotEmpty &&
                          location.path != location.display)
                        location.path,
                    ].join(' · '),
                    style: theme.textTheme.bodySmall,
                  ),
                ),
              ],
            ),
          ],
          if (projects.isNotEmpty) ...<Widget>[
            const SizedBox(height: 10),
            Text(
              '关联项目：${projects.map((p) => p.display).join('、')}',
              style: theme.textTheme.bodySmall?.copyWith(
                color: palette.textSoft,
              ),
            ),
          ],
          if (detail?.entityType == 'location') ...<Widget>[
            const SizedBox(height: 8),
            Text(
              '库位码只提供库存概览，不直接领用或归还；请扫描具体实物袋。',
              style: theme.textTheme.labelSmall?.copyWith(color: palette.muted),
            ),
          ],
        ],
      ),
    );
  }
}

class _Metric extends StatelessWidget {
  const _Metric({required this.label, required this.value});

  final String label;
  final String value;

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
        const SizedBox(height: 2),
        Text(
          value,
          style: theme.textTheme.titleSmall?.copyWith(
            fontWeight: FontWeight.w700,
          ),
        ),
      ],
    );
  }
}

class _BagChooserPanel extends StatelessWidget {
  const _BagChooserPanel({
    required this.bags,
    required this.total,
    required this.hasMore,
    required this.onSelect,
  });

  final List<LabBag> bags;
  final int total;
  final bool hasMore;
  final ValueChanged<LabBag> onSelect;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final palette = GlassTokens.ofContext(context).palette;
    return GlassPanel(
      key: const ValueKey('scan-bag-chooser'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text('选择具体实物袋', style: theme.textTheme.titleSmall),
          const SizedBox(height: 4),
          Text(
            '该器件有 ${total > 0 ? total : bags.length} 个在库实物袋；快捷借出与归还必须绑定到唯一袋。',
            style: theme.textTheme.labelSmall?.copyWith(color: palette.muted),
          ),
          const SizedBox(height: 6),
          for (final bag in bags)
            ListTile(
              key: ValueKey('scan-bag-${bag.id}'),
              contentPadding: EdgeInsets.zero,
              minTileHeight: 44,
              leading: const Icon(Icons.inventory_2_outlined),
              title: Text(
                bag.display,
                style: const TextStyle(fontFamily: 'monospace'),
              ),
              subtitle: Text(
                <String>[
                  if (bag.itemName.isNotEmpty) bag.itemName,
                  if (bag.locationCode.isNotEmpty) '库位 ${bag.locationCode}',
                  '在库 ${UnifiedItem.formatQuantity(bag.quantity ?? 0)}',
                ].join(' · '),
              ),
              trailing: const Icon(Icons.chevron_right),
              onTap: () => onSelect(bag),
            ),
          if (hasMore)
            Text(
              '仅显示第一页实物袋；也可以直接扫描袋标签定位。',
              style: theme.textTheme.labelSmall?.copyWith(color: palette.muted),
            ),
        ],
      ),
    );
  }
}

class _CandidateChooserPanel extends StatelessWidget {
  const _CandidateChooserPanel({
    required this.candidates,
    required this.onSelect,
  });

  final List<LabMaterial> candidates;
  final ValueChanged<LabMaterial> onSelect;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final palette = GlassTokens.ofContext(context).palette;
    return GlassPanel(
      key: const ValueKey('scan-candidate-chooser'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text('选择本地器件档案', style: theme.textTheme.titleSmall),
          const SizedBox(height: 4),
          Text(
            '该编号命中 ${candidates.length} 个本地档案，未选择前不会执行快捷借出或归还。',
            style: theme.textTheme.labelSmall?.copyWith(color: palette.muted),
          ),
          const SizedBox(height: 6),
          if (candidates.isEmpty)
            Text('服务器没有返回可选择的档案。', style: theme.textTheme.bodySmall),
          for (var index = 0; index < candidates.length; index++)
            ListTile(
              key: ValueKey('scan-candidate-$index'),
              contentPadding: EdgeInsets.zero,
              minTileHeight: 44,
              leading: const Icon(Icons.memory_outlined),
              title: Text(candidates[index].display),
              subtitle: Text(
                <String>[
                  if ((candidates[index].raw['mpn'] ?? '')
                      .toString()
                      .isNotEmpty)
                    '${candidates[index].raw['mpn']}',
                  if ((candidates[index].raw['package'] ?? '')
                      .toString()
                      .isNotEmpty)
                    '${candidates[index].raw['package']}',
                  if (candidates[index].sn.isEmpty) '缺少 SN，无法扫码唯一绑定',
                ].join(' · '),
              ),
              trailing: const Icon(Icons.chevron_right),
              onTap: () => onSelect(candidates[index]),
            ),
        ],
      ),
    );
  }
}

class _OutstandingPanel extends StatelessWidget {
  const _OutstandingPanel({
    required this.issues,
    required this.total,
    required this.hasMore,
  });

  final List<ScanOutstandingIssue> issues;
  final int total;
  final bool hasMore;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final palette = GlassTokens.ofContext(context).palette;
    return GlassPanel(
      key: const ValueKey('scan-outstanding-panel'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text(
            '未归还领用${total > 0 ? '（$total）' : ''}',
            style: theme.textTheme.titleSmall,
          ),
          const SizedBox(height: 6),
          for (final issue in issues)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 5),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        Text(
                          issue.traceCode.isNotEmpty
                              ? issue.traceCode
                              : '袋#${issue.bagId ?? '-'}',
                          style: theme.textTheme.bodySmall?.copyWith(
                            fontFamily: 'monospace',
                          ),
                        ),
                        Text(
                          <String>[
                            if (issue.borrowerName.isNotEmpty)
                              '领用人 ${issue.borrowerName}',
                            if (issue.project.isNotEmpty) '项目 ${issue.project}',
                            if (issue.issuedAt != null)
                              _dateLabel(issue.issuedAt!),
                          ].join(' · '),
                          style: theme.textTheme.labelSmall?.copyWith(
                            color: palette.muted,
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 8),
                  Text(
                    '未还 ${UnifiedItem.formatQuantity(issue.outstanding)}',
                    style: theme.textTheme.labelMedium?.copyWith(
                      color: palette.warning,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ],
              ),
            ),
          if (hasMore)
            Text(
              '仅显示第一页未归还记录；可先归还当前记录。',
              style: theme.textTheme.labelSmall?.copyWith(color: palette.muted),
            ),
        ],
      ),
    );
  }

  static String _dateLabel(DateTime date) {
    String two(int value) => value.toString().padLeft(2, '0');
    return '${date.year}-${two(date.month)}-${two(date.day)} '
        '${two(date.hour)}:${two(date.minute)}';
  }
}

class _QuickIssueSheet extends ConsumerStatefulWidget {
  const _QuickIssueSheet({
    required this.bag,
    required this.itemKey,
    required this.itemName,
    required this.canIssueForOthers,
    required this.onSuccess,
  });

  final LabBag bag;
  final String itemKey;
  final String itemName;
  final bool canIssueForOthers;
  final ValueChanged<String> onSuccess;

  @override
  ConsumerState<_QuickIssueSheet> createState() => _QuickIssueSheetState();
}

class _QuickIssueSheetState extends ConsumerState<_QuickIssueSheet> {
  bool _autoBorrowerTried = false;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final palette = GlassTokens.ofContext(context).palette;
    final state = ref.watch(issueControllerProvider);
    final bootstrapAsync = ref.watch(inventoryBootstrapProvider);

    return ConstrainedBox(
      constraints: BoxConstraints(
        maxHeight: MediaQuery.sizeOf(context).height * 0.9,
      ),
      child: GlassSheetSurface(
        child: SingleChildScrollView(
          child: bootstrapAsync.when(
            loading: () => const Padding(
              padding: EdgeInsets.all(24),
              child: LinearProgressIndicator(),
            ),
            error: (error, _) => Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: <Widget>[
                Text('快捷借出', style: theme.textTheme.titleMedium),
                const SizedBox(height: 10),
                StatusBanner(
                  tone: StatusTone.error,
                  message: '领用人列表加载失败：$error',
                ),
                const SizedBox(height: 8),
                TextButton(
                  onPressed: () => ref.invalidate(inventoryBootstrapProvider),
                  child: const Text('重试'),
                ),
              ],
            ),
            data: (bootstrap) {
              final currentUid = ref.watch(currentUidProvider);
              final self = bootstrap.selfBorrower(currentUid: currentUid);
              final selectable = bootstrap.selectableBorrowers(
                currentUid: currentUid,
              );
              final canChooseOthers =
                  widget.canIssueForOthers || bootstrap.canIssueForOthers;
              if (!_autoBorrowerTried && state.borrowerId == null) {
                _autoBorrowerTried = true;
                final initial =
                    self ?? (selectable.length == 1 ? selectable.first : null);
                if (initial != null) {
                  WidgetsBinding.instance.addPostFrameCallback((_) {
                    if (!mounted) return;
                    if (ref.read(issueControllerProvider).borrowerId == null) {
                      ref
                          .read(issueControllerProvider.notifier)
                          .setBorrower(initial.id);
                    }
                  });
                }
              }

              return Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                mainAxisSize: MainAxisSize.min,
                children: <Widget>[
                  Row(
                    children: <Widget>[
                      Expanded(
                        child: Text(
                          '快捷借出',
                          style: theme.textTheme.titleMedium?.copyWith(
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ),
                      IconButton(
                        tooltip: '关闭',
                        onPressed: state.isBusy
                            ? null
                            : () => Navigator.of(context).pop(),
                        icon: const Icon(Icons.close),
                      ),
                    ],
                  ),
                  const SizedBox(height: 4),
                  Text(
                    widget.itemName.isNotEmpty
                        ? widget.itemName
                        : (widget.itemKey.isNotEmpty
                              ? widget.itemKey
                              : widget.bag.itemName),
                    style: theme.textTheme.bodyMedium?.copyWith(
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    '整袋领用 · ${widget.bag.display} · '
                    '可用 ${UnifiedItem.formatQuantity(widget.bag.availableQuantity ?? widget.bag.remaining)}',
                    style: theme.textTheme.labelSmall?.copyWith(
                      color: palette.muted,
                    ),
                  ),
                  const SizedBox(height: 10),
                  Text('用途：个人领用（不绑定项目）', style: theme.textTheme.bodySmall),
                  const SizedBox(height: 10),
                  Text('领用人', style: theme.textTheme.labelLarge),
                  const SizedBox(height: 6),
                  if (selectable.isEmpty)
                    StatusBanner(
                      tone: StatusTone.warning,
                      dense: true,
                      message: bootstrap.borrowers.isEmpty
                          ? '服务器没有返回可用的领用人账号，无法借出。'
                          : '当前账号不是可代领人，且服务器未返回本人领用账号；请联系管理员。',
                    )
                  else if (canChooseOthers && selectable.length > 1)
                    DropdownButtonFormField<int>(
                      key: const ValueKey('quick-issue-borrower'),
                      value: selectable.any((b) => b.id == state.borrowerId)
                          ? state.borrowerId
                          : null,
                      decoration: const InputDecoration(
                        isDense: true,
                        border: OutlineInputBorder(),
                      ),
                      items: <DropdownMenuItem<int>>[
                        for (final borrower in selectable)
                          DropdownMenuItem<int>(
                            value: borrower.id,
                            child: Text(
                              borrower.isSelf || borrower.id == self?.id
                                  ? '${borrower.display}（本人）'
                                  : borrower.display,
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                      ],
                      onChanged: state.isBusy
                          ? null
                          : (value) => ref
                                .read(issueControllerProvider.notifier)
                                .setBorrower(value),
                    )
                  else
                    Text(
                      selectable
                          .map(
                            (borrower) =>
                                '${borrower.display}${borrower.id == self?.id ? '（本人）' : ''}',
                          )
                          .join('、'),
                      style: theme.textTheme.bodyMedium,
                    ),
                  const SizedBox(height: 8),
                  Text(
                    '确认后按服务端实时可用量整袋领用；操作人由服务器按当前登录账号记录。',
                    style: theme.textTheme.labelSmall?.copyWith(
                      color: palette.muted,
                    ),
                  ),
                  if (state.error != null) ...<Widget>[
                    const SizedBox(height: 10),
                    StatusBanner(
                      key: const ValueKey('quick-issue-error'),
                      tone: StatusTone.error,
                      message: state.error!,
                    ),
                  ],
                  const SizedBox(height: 12),
                  GlassButton(
                    key: const ValueKey('quick-issue-confirm'),
                    prominent: true,
                    icon: state.submitting
                        ? Icons.hourglass_top
                        : Icons.outbox_outlined,
                    label: state.error != null ? '原样重试借出' : '确认整袋借出',
                    onPressed:
                        state.isBusy ||
                            state.borrowerId == null ||
                            selectable.isEmpty
                        ? null
                        : _submit,
                  ),
                ],
              );
            },
          ),
        ),
      ),
    );
  }

  Future<void> _submit() async {
    final ok = await ref.read(issueControllerProvider.notifier).submit();
    if (!ok || !mounted) return;
    final notice = ref.read(issueControllerProvider).notice ?? '快捷借出已完成。';
    if (mounted) widget.onSuccess(notice);
  }
}

class _QuickReturnSheet extends ConsumerStatefulWidget {
  const _QuickReturnSheet({required this.candidates, required this.onSuccess});

  final List<ScanOutstandingIssue> candidates;
  final ValueChanged<String> onSuccess;

  @override
  ConsumerState<_QuickReturnSheet> createState() => _QuickReturnSheetState();
}

class _QuickReturnSheetState extends ConsumerState<_QuickReturnSheet> {
  final TextEditingController _quantity = TextEditingController();
  bool _initialized = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || _initialized) return;
      _initialized = true;
      final state = ref.read(returnControllerProvider);
      final existing = state.selectedLine == null
          ? null
          : widget.candidates.where((c) => c.line.id == state.selectedLine!.id);
      if (existing != null && existing.isNotEmpty && !state.succeeded) {
        _quantity.text = state.quantityText;
        return;
      }
      if (state.selectedLine != null || state.succeeded) {
        ref.read(returnControllerProvider.notifier).reset();
        _quantity.clear();
        setState(() {});
      }
      if (widget.candidates.length == 1) {
        _select(widget.candidates.single);
      }
    });
  }

  @override
  void dispose() {
    _quantity.dispose();
    super.dispose();
  }

  void _select(ScanOutstandingIssue candidate) {
    final controller = ref.read(returnControllerProvider.notifier);
    final current = ref.read(returnControllerProvider);
    final same =
        !current.succeeded && current.selectedLine?.id == candidate.line.id;
    if (!same) {
      controller.reset();
      controller.selectIssue(candidate.issue);
      controller.selectLine(candidate.line);
    }
    _quantity.text = ref.read(returnControllerProvider).quantityText;
    setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final palette = GlassTokens.ofContext(context).palette;
    final state = ref.watch(returnControllerProvider);
    final selected = state.selectedLine;

    return ConstrainedBox(
      constraints: BoxConstraints(
        maxHeight: MediaQuery.sizeOf(context).height * 0.9,
      ),
      child: GlassSheetSurface(
        child: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: <Widget>[
              Row(
                children: <Widget>[
                  Expanded(
                    child: Text(
                      '快捷归还',
                      style: theme.textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                  IconButton(
                    tooltip: '关闭',
                    onPressed: state.isBusy
                        ? null
                        : () => Navigator.of(context).pop(),
                    icon: const Icon(Icons.close),
                  ),
                ],
              ),
              if (widget.candidates.length > 1) ...<Widget>[
                const SizedBox(height: 4),
                Text(
                  '该编码存在多笔未归还领用，请选择原领用行（不会跨袋归还）：',
                  style: theme.textTheme.labelSmall?.copyWith(
                    color: palette.muted,
                  ),
                ),
                const SizedBox(height: 6),
                for (final candidate in widget.candidates)
                  ListTile(
                    key: ValueKey('quick-return-line-${candidate.issueLineId}'),
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    minTileHeight: 44,
                    selected: selected?.id == candidate.issueLineId,
                    leading: Icon(
                      selected?.id == candidate.issueLineId
                          ? Icons.radio_button_checked
                          : Icons.radio_button_unchecked,
                    ),
                    title: Text(
                      candidate.traceCode.isNotEmpty
                          ? candidate.traceCode
                          : '袋#${candidate.bagId ?? '-'}',
                      style: const TextStyle(fontFamily: 'monospace'),
                    ),
                    subtitle: Text(
                      <String>[
                        if (candidate.borrowerName.isNotEmpty)
                          '领用人 ${candidate.borrowerName}',
                        if (candidate.project.isNotEmpty)
                          '项目 ${candidate.project}',
                      ].join(' · '),
                    ),
                    trailing: Text(
                      '未还 ${UnifiedItem.formatQuantity(candidate.outstanding)}',
                    ),
                    onTap: state.isBusy ? null : () => _select(candidate),
                  ),
                const SizedBox(height: 6),
              ],
              if (selected == null)
                Text(
                  '请先选择一条未归还领用记录。',
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: palette.muted,
                  ),
                )
              else ...<Widget>[
                Text(
                  '器件：${selected.itemName.isNotEmpty ? selected.itemName : selected.itemKey}',
                  style: theme.textTheme.bodyMedium?.copyWith(
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  '原来源袋：${selected.bagTrace.isNotEmpty ? selected.bagTrace : '袋#${selected.bagId ?? '-'}'}'
                  ' · 已领 ${UnifiedItem.formatQuantity(selected.quantity ?? 0)}'
                  ' · 已还 ${UnifiedItem.formatQuantity(selected.returnedQuantity ?? 0)}'
                  ' · 未还 ${UnifiedItem.formatQuantity(selected.outstanding)}',
                  style: theme.textTheme.labelSmall?.copyWith(
                    color: palette.muted,
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  key: const ValueKey('quick-return-qty'),
                  controller: _quantity,
                  enabled: !state.isBusy,
                  keyboardType: const TextInputType.numberWithOptions(
                    decimal: true,
                  ),
                  inputFormatters: <TextInputFormatter>[
                    FilteringTextInputFormatter.allow(RegExp(r'[0-9.]')),
                  ],
                  onChanged: ref
                      .read(returnControllerProvider.notifier)
                      .setQuantity,
                  decoration: InputDecoration(
                    labelText: '归还数量',
                    helperText:
                        '最多 ${UnifiedItem.formatQuantity(selected.outstanding)}，默认回到原库位/原袋',
                    border: const OutlineInputBorder(),
                  ),
                ),
              ],
              if (state.error != null) ...<Widget>[
                const SizedBox(height: 10),
                StatusBanner(
                  key: const ValueKey('quick-return-error'),
                  tone: StatusTone.error,
                  message: state.error!,
                ),
              ],
              const SizedBox(height: 12),
              GlassButton(
                key: const ValueKey('quick-return-confirm'),
                prominent: true,
                icon: state.submitting
                    ? Icons.hourglass_top
                    : Icons.assignment_return_outlined,
                label: state.error != null ? '原样重试归还' : '确认归还',
                onPressed: state.isBusy || selected == null ? null : _submit,
              ),
            ],
          ),
        ),
      ),
    );
  }

  Future<void> _submit() async {
    final ok = await ref.read(returnControllerProvider.notifier).submit();
    if (!ok || !mounted) return;
    final notice = ref.read(returnControllerProvider).notice ?? '快捷归还已完成。';
    widget.onSuccess(notice);
  }
}
