import 'package:lab_inventory_client/widgets/lab_ui.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../models/detail_models.dart';
import '../models/identity.dart';
import '../models/inventory.dart';
import '../models/project.dart';
import '../providers/catalog_providers.dart';
import '../providers/inventory_providers.dart';
import '../providers/unified_providers.dart';
import '../unified_routes.dart';
import '../widgets/item_picker.dart';
import '../widgets/scan_input.dart';
import '../widgets/status_banner.dart';
import '../widgets/status_views.dart';

/// 领料 (issue): pick the source bags and quantities, the 领用人 and the project.
///
/// The borrower rule (user's final decision) is enforced here:
///   * the borrower MUST be an existing system account from
///     `bootstrap.borrowers` - free text is impossible;
///   * an ordinary operator may only issue to their OWN account (self-service);
///   * an inventory manager sees the server-authorised list and may issue for
///     somebody else - the ACTOR is still recorded by the server from the
///     authenticated session, so a manager can never be logged as the borrower.
class IssueScreen extends ConsumerStatefulWidget {
  const IssueScreen({
    super.key,
    this.initialItemKey,
    this.initialItemName,
    this.initialBagId,
    this.initialWholeBag = false,
  });

  final String? initialItemKey;
  final String? initialItemName;

  /// 从袋详情/扫码进入时预选的整袋。
  final int? initialBagId;
  final bool initialWholeBag;

  @override
  ConsumerState<IssueScreen> createState() => _IssueScreenState();
}

class _IssueScreenState extends ConsumerState<IssueScreen> {
  final TextEditingController _note = TextEditingController();
  final Map<int, TextEditingController> _quantities =
      <int, TextEditingController>{};
  bool _prefilled = false;
  bool _autoBagDone = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || _prefilled) return;
      _prefilled = true;
      final itemKey = widget.initialItemKey?.trim();
      if (itemKey != null && itemKey.isNotEmpty) {
        ref
            .read(issueControllerProvider.notifier)
            .setItem(itemKey: itemKey, itemName: widget.initialItemName ?? '');
      }
    });
  }

  @override
  void dispose() {
    _note.dispose();
    for (final controller in _quantities.values) {
      controller.dispose();
    }
    super.dispose();
  }

  TextEditingController _controllerFor(int bagId) {
    return _quantities.putIfAbsent(bagId, () => TextEditingController());
  }

  /// 等器件详情加载后，把路由带来的袋自动加入为整袋行。
  void _applyInitialBag(CatalogDetail detail) {
    if (_autoBagDone || widget.initialBagId == null) return;
    _autoBagDone = true;
    LabBag? match;
    for (final bag in detail.bags) {
      if (bag.id == widget.initialBagId) {
        match = bag;
        break;
      }
    }
    if (match == null) return;
    final bag = match;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      ref.read(issueControllerProvider.notifier).addBag(bag);
    });
  }

  /// 扫袋码：识别为实物袋后直接进入整袋领用，不再找器件/填数量。
  Future<void> _scanBag(String raw) async {
    try {
      final resolved = await ref.read(labApiProvider).resolveCode(raw);
      if (!mounted) return;
      final bagId = resolved.bag?.id;
      if (resolved.isBag && bagId != null && resolved.itemKey.isNotEmpty) {
        context.pushReplacement(
          UnifiedRoutes.issueWholeBag(resolved.itemKey, bagId),
        );
        return;
      }
      if (resolved.itemKey.isNotEmpty) {
        ref
            .read(issueControllerProvider.notifier)
            .setItem(itemKey: resolved.itemKey);
        return;
      }
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('没有识别出袋码或器件：${resolved.displayKind}')),
      );
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text('扫码解析失败：$error')));
    }
  }

  Future<void> _pickItem() async {
    final item = await ItemPickerDialog.show(context, title: '选择要领用的器件');
    if (item == null || !mounted) return;
    ref
        .read(issueControllerProvider.notifier)
        .setItem(itemKey: item.itemKey, itemName: item.title);
  }

  Future<void> _confirmAndSubmit() async {
    final state = ref.read(issueControllerProvider);
    final problems = state.problems;
    if (problems.isNotEmpty) {
      await ref.read(issueControllerProvider.notifier).submit();
      return;
    }

    final borrower = ref.read(inventoryBootstrapProvider).valueOrNull;
    final borrowerLabel = _borrowerLabel(borrower, state.borrowerId);
    final lines = state.lines
        .where((line) => line.hasQuantity)
        .map((line) => '  · ${line.label} × ${line.quantityText}')
        .join('\n');

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('确认领料'),
        content: Text(
          '器件：${state.itemName.isNotEmpty ? state.itemName : state.itemKey}\n'
          '领用人：$borrowerLabel\n'
          '项目：${state.project}\n'
          '来源袋：\n$lines\n\n'
          '确认后库存将减少，操作人按当前登录账号记录。',
        ),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('确认领料'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    await ref.read(issueControllerProvider.notifier).submit();
  }

  String _borrowerLabel(InventoryBootstrap? bootstrap, int? borrowerId) {
    if (borrowerId == null) return '未选择';
    for (final borrower in bootstrap?.borrowers ?? const <Borrower>[]) {
      if (borrower.id == borrowerId) return borrower.display;
    }
    return '#$borrowerId';
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(issueControllerProvider);
    final theme = Theme.of(context);
    final itemKey = state.itemKey;
    final detailAsync = itemKey.isEmpty
        ? null
        : ref.watch(catalogDetailProvider(itemKey));

    return Scaffold(
      appBar: LabAppBar(
        fallbackLocation: '/catalog',
        title: const Text('领料'),
        actions: <Widget>[
          IconButton(
            tooltip: '重新开始',
            onPressed: () {
              _note.clear();
              for (final controller in _quantities.values) {
                controller.clear();
              }
              ref.read(issueControllerProvider.notifier).reset();
            },
            icon: const Icon(Icons.restart_alt),
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.all(12),
        children: <Widget>[
          if (state.succeeded) _IssueResultCard(state: state),

          Card(
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: ScanInputField(
                label: '扫描袋码，整袋领用',
                helperText: '扫到追溯袋码后自动选中该袋，按服务端实时可用量整袋领用。',
                autofocus: false,
                enabled: !state.isBusy,
                onSubmit: _scanBag,
              ),
            ),
          ),
          const SizedBox(height: 8),

          Card(
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Row(
                    children: <Widget>[
                      Expanded(
                        child: Text(
                          itemKey.isEmpty
                              ? '请选择要领用的器件'
                              : '器件：${state.itemName.isNotEmpty ? state.itemName : humanItemLabel(itemKey)}',
                          style: theme.textTheme.bodyMedium,
                        ),
                      ),
                      TextButton.icon(
                        onPressed: state.isBusy ? null : _pickItem,
                        icon: const Icon(Icons.search, size: 18),
                        label: const Text('选择器件'),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 8),

          // ----------------------------------------------------------- source bags
          if (detailAsync != null)
            Card(
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    Text('来源袋（追溯码）', style: theme.textTheme.titleSmall),
                    const SizedBox(height: 6),
                    detailAsync.when(
                      loading: () => const Padding(
                        padding: EdgeInsets.symmetric(vertical: 8),
                        child: LinearProgressIndicator(),
                      ),
                      error: (error, _) => ErrorView(
                        message: '读取袋明细失败：$error',
                        onRetry: () =>
                            ref.invalidate(catalogDetailProvider(itemKey)),
                        compact: true,
                      ),
                      data: (result) {
                        _applyInitialBag(result.detail);
                        return _BagSelector(
                          detail: result.detail,
                          lines: state.lines,
                          controllerFor: _controllerFor,
                          onAdd: (bag) => ref
                              .read(issueControllerProvider.notifier)
                              .addBag(bag),
                          onRemove: (bagId) => ref
                              .read(issueControllerProvider.notifier)
                              .removeBag(bagId),
                          onQuantity: (bagId, value) => ref
                              .read(issueControllerProvider.notifier)
                              .updateQuantity(bagId, value),
                        );
                      },
                    ),
                  ],
                ),
              ),
            ),

          // ------------------------------------------------------------- borrower
          Card(
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: ref
                  .watch(inventoryBootstrapProvider)
                  .when(
                    loading: () => const Padding(
                      padding: EdgeInsets.symmetric(vertical: 8),
                      child: LinearProgressIndicator(),
                    ),
                    error: (error, _) => ErrorView(
                      message: '领用人列表加载失败：$error',
                      onRetry: () => ref.invalidate(inventoryBootstrapProvider),
                      compact: true,
                    ),
                    data: (bootstrap) => _BorrowerSelector(
                      bootstrap: bootstrap,
                      currentUid: ref.watch(currentUidProvider),
                      selected: state.borrowerId,
                      onSelected: (id) => ref
                          .read(issueControllerProvider.notifier)
                          .setBorrower(id),
                    ),
                  ),
            ),
          ),
          const SizedBox(height: 8),

          _ProjectSelector(state: state),

          Card(
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: TextField(
                controller: _note,
                enabled: !state.isBusy,
                onChanged: (value) =>
                    ref.read(issueControllerProvider.notifier).setNote(value),
                decoration: const InputDecoration(
                  labelText: '备注（可选）',
                  border: OutlineInputBorder(),
                ),
              ),
            ),
          ),
          const SizedBox(height: 8),

          if (state.error != null) _Banner(message: state.error!, error: true),
          if (state.notice != null && !state.succeeded)
            _Banner(message: state.notice!),

          FilledButton.icon(
            onPressed: state.isBusy ? null : _confirmAndSubmit,
            icon: state.submitting
                ? const SizedBox(
                    width: 16,
                    height: 16,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.outbox_outlined),
            label: Text('确认领料（共 ${_format(state.totalQuantity)} 件）'),
          ),
          const SizedBox(height: 24),
        ],
      ),
    );
  }

  static String _format(double value) => value == value.roundToDouble()
      ? value.toInt().toString()
      : value.toStringAsFixed(2);
}

class _BagSelector extends StatelessWidget {
  const _BagSelector({
    required this.detail,
    required this.lines,
    required this.controllerFor,
    required this.onAdd,
    required this.onRemove,
    required this.onQuantity,
  });

  final CatalogDetail detail;
  final List<IssueBagLine> lines;
  final TextEditingController Function(int bagId) controllerFor;
  final ValueChanged<LabBag> onAdd;
  final ValueChanged<int> onRemove;
  final void Function(int bagId, String value) onQuantity;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    if (detail.bags.isEmpty) {
      return Text(
        '该器件当前没有可领用的实物袋（内部库存为 0 或尚未入库）。',
        style: theme.textTheme.bodySmall,
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        for (final bag in detail.bags)
          Builder(
            builder: (context) {
              final selected = lines.any((line) => line.bagId == bag.id);
              final matches = lines
                  .where((candidate) => candidate.bagId == bag.id)
                  .toList();
              final line = matches.isEmpty ? null : matches.first;
              final issueable = bag.availableQuantity ?? bag.remaining;
              return Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  CheckboxListTile(
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    value: selected,
                    onChanged: !bag.hasId
                        ? null
                        : (value) {
                            if (value == true) {
                              onAdd(bag);
                            } else {
                              onRemove(bag.id!);
                            }
                          },
                    title: Text(
                      bag.display,
                      style: const TextStyle(fontFamily: 'monospace'),
                    ),
                    subtitle: Text(
                      <String>[
                        if (bag.sn.isNotEmpty) 'SN ${bag.sn}',
                        if (bag.locationCode.isNotEmpty)
                          '库位 ${bag.locationCode}',
                        '可用 ${_format(issueable)}',
                      ].join(' · '),
                    ),
                  ),
                  if (selected && line != null)
                    Padding(
                      padding: const EdgeInsets.only(left: 32, bottom: 8),
                      child: Row(
                        children: <Widget>[
                          SizedBox(
                            width: 140,
                            child: TextField(
                              controller: controllerFor(bag.id!),
                              keyboardType:
                                  const TextInputType.numberWithOptions(
                                    decimal: true,
                                  ),
                              inputFormatters: <TextInputFormatter>[
                                FilteringTextInputFormatter.allow(
                                  RegExp(r'[0-9.]'),
                                ),
                              ],
                              onChanged: (value) => onQuantity(bag.id!, value),
                              decoration: InputDecoration(
                                isDense: true,
                                labelText: '领用数量',
                                helperText: '上限 ${_format(issueable)}',
                                border: const OutlineInputBorder(),
                              ),
                            ),
                          ),
                          const SizedBox(width: 4),
                          TextButton(
                            onPressed: () {
                              final text = _format(issueable);
                              controllerFor(bag.id!).text = text;
                              onQuantity(bag.id!, text);
                            },
                            child: const Text('整袋'),
                          ),
                          const SizedBox(width: 4),
                          if (line.exceedsAvailable)
                            Expanded(
                              child: Text(
                                '超过袋内可用数量',
                                style: theme.textTheme.labelSmall?.copyWith(
                                  color: theme.colorScheme.error,
                                ),
                              ),
                            ),
                        ],
                      ),
                    ),
                ],
              );
            },
          ),
      ],
    );
  }

  static String _format(double value) => value == value.roundToDouble()
      ? value.toInt().toString()
      : value.toStringAsFixed(2);
}

/// System-account borrower picker.
class _BorrowerSelector extends StatelessWidget {
  const _BorrowerSelector({
    required this.bootstrap,
    required this.currentUid,
    required this.selected,
    required this.onSelected,
  });

  final InventoryBootstrap bootstrap;
  final int? currentUid;
  final int? selected;
  final ValueChanged<int?> onSelected;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final selectable = bootstrap.selectableBorrowers(currentUid: currentUid);
    final self = bootstrap.selfBorrower(currentUid: currentUid);

    if (selectable.isEmpty) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text('领用人 *', style: theme.textTheme.titleSmall),
          const SizedBox(height: 6),
          Text(
            bootstrap.borrowers.isEmpty
                ? '服务器没有返回可用的领用人账号。领用人必须是已建立的系统账号，'
                      '请联系管理员为操作员建立账号后再领料。'
                : '当前账号不在可代领名单中，且服务器未返回本人的领用账号，无法自助领料。'
                      '请联系库存管理员。',
            style: theme.textTheme.bodySmall?.copyWith(
              color: theme.colorScheme.error,
            ),
          ),
        ],
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Text('领用人（系统账号）*', style: theme.textTheme.titleSmall),
        const SizedBox(height: 4),
        Text(
          bootstrap.canIssueForOthers
              ? '当前账号可代他人领料；实际操作人仍按登录账号记录。'
              : '当前账号只能为本人领料（自助领料仅限本人）。',
          style: theme.textTheme.labelSmall,
        ),
        const SizedBox(height: 6),
        DropdownButtonFormField<int?>(
          isExpanded: true,
          value: selectable.any((borrower) => borrower.id == selected)
              ? selected
              : null,
          decoration: const InputDecoration(
            labelText: '选择领用人',
            border: OutlineInputBorder(),
          ),
          items: <DropdownMenuItem<int?>>[
            const DropdownMenuItem<int?>(value: null, child: Text('请选择领用人')),
            for (final borrower in selectable)
              DropdownMenuItem<int?>(
                value: borrower.id,
                child: Text(
                  borrower.display +
                      (self != null && borrower.id == self.id ? '（本人）' : ''),
                  overflow: TextOverflow.ellipsis,
                ),
              ),
          ],
          onChanged: onSelected,
        ),
      ],
    );
  }
}

/// Project picker backed by the `lab.project` ledger.
///
/// V2 decision: a free-text project name is gone. The operator either picks a
/// real ledger row (sent as `project_id` plus that row's own name) or the single
/// explicit 「临时/个人消耗」 fallback (name only, no `project_id`).
class _ProjectSelector extends ConsumerWidget {
  const _ProjectSelector({required this.state});

  final IssueFormState state;

  /// Sentinel value of the explicit fallback in the dropdown. Real project ids
  /// are positive, so this can never collide with one.
  static const int _temporaryValue = -1;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final projectsAsync = ref.watch(issueProjectsProvider);
    final projects =
        projectsAsync.valueOrNull?.projects ?? const <LabProject>[];
    final loading = projectsAsync.isLoading;
    final failure = projectsAsync.error;

    // A dangling selection (the project disappeared from the refreshed list) is
    // shown as "not selected" instead of keeping an id the dropdown cannot draw.
    final selected =
        state.projectId != null &&
            projects.any((project) => project.id == state.projectId)
        ? state.projectId
        : (state.isTemporaryProject ? _temporaryValue : null);

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Row(
              children: <Widget>[
                Expanded(
                  child: Text('项目（项目台账）*', style: theme.textTheme.titleSmall),
                ),
                IconButton(
                  tooltip: '刷新项目列表',
                  onPressed: state.isBusy
                      ? null
                      : () => ref.invalidate(issueProjectsProvider),
                  icon: const Icon(Icons.refresh),
                ),
              ],
            ),
            const SizedBox(height: 4),
            DropdownButtonFormField<int?>(
              isExpanded: true,
              value: selected,
              decoration: const InputDecoration(
                labelText: '选择项目',
                border: OutlineInputBorder(),
              ),
              items: <DropdownMenuItem<int?>>[
                const DropdownMenuItem<int?>(value: null, child: Text('请选择项目')),
                const DropdownMenuItem<int?>(
                  value: _temporaryValue,
                  child: Text('临时/个人消耗（不归集到项目台账）'),
                ),
                for (final project in projects)
                  DropdownMenuItem<int?>(
                    value: project.id,
                    child: Text(
                      project.display,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
              ],
              onChanged: state.isBusy
                  ? null
                  : (value) {
                      final notifier = ref.read(
                        issueControllerProvider.notifier,
                      );
                      if (value == null) {
                        notifier.setProjectId(null);
                        return;
                      }
                      if (value == _temporaryValue) {
                        notifier.selectTemporaryProject();
                        return;
                      }
                      LabProject? match;
                      for (final project in projects) {
                        if (project.id == value) {
                          match = project;
                          break;
                        }
                      }
                      if (match != null) {
                        notifier.setProjectId(match.id, name: match.name);
                      }
                    },
            ),
            if (loading) ...<Widget>[
              const SizedBox(height: 6),
              const LinearProgressIndicator(),
            ],
            if (failure != null) ...<Widget>[
              const SizedBox(height: 6),
              Text(
                '项目列表加载失败：${describeLabError(failure)}',
                style: theme.textTheme.labelSmall?.copyWith(
                  color: theme.colorScheme.error,
                ),
              ),
            ],
            if (!loading && failure == null && projects.isEmpty) ...<Widget>[
              const SizedBox(height: 6),
              Text(
                '服务器还没有返回可选择的项目台账。请联系管理员建立项目，'
                '或选择「临时/个人消耗」。',
                style: theme.textTheme.bodySmall,
              ),
            ],
            const SizedBox(height: 6),
            Text(
              '只能从项目台账中选择；临时或无法归集的消耗请选「临时/个人消耗」。',
              style: theme.textTheme.labelSmall?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _IssueResultCard extends ConsumerWidget {
  const _IssueResultCard({required this.state});

  final IssueFormState state;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    return Card(
      color: theme.colorScheme.primaryContainer,
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Text('领料已完成', style: theme.textTheme.titleSmall),
            const SizedBox(height: 4),
            Text(state.notice ?? ''),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              children: <Widget>[
                FilledButton.tonalIcon(
                  onPressed: () =>
                      ref.read(issueControllerProvider.notifier).reset(),
                  icon: const Icon(Icons.add),
                  label: const Text('继续领料'),
                ),
                OutlinedButton.icon(
                  onPressed: () => context.push(UnifiedRoutes.returnGoods),
                  icon: const Icon(Icons.assignment_return_outlined),
                  label: const Text('归还'),
                ),
                OutlinedButton.icon(
                  onPressed: () => context.push(UnifiedRoutes.history),
                  icon: const Icon(Icons.history),
                  label: const Text('历史追溯'),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _Banner extends StatelessWidget {
  const _Banner({required this.message, this.error = false});

  final String message;
  final bool error;

  @override
  Widget build(BuildContext context) => StatusBanner(
    message: message,
    tone: error ? StatusTone.error : StatusTone.notice,
  );
}
