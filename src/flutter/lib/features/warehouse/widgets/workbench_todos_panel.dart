import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../widgets/lab_ui.dart';
import '../../unified/providers/lab_errors.dart';
import '../../unified/unified_routes.dart';
import '../../unified/widgets/status_banner.dart';
import '../models/workbench_summary.dart';
import '../warehouse_routes.dart';

/// Maps a server-provided workbench `deep_link` onto the matching Flutter
/// route. Web-only destinations return `null` and the panel tells the operator
/// to finish them in the browser instead of guessing a local screen.
String? workbenchDeepLinkToRoute(String deepLink) {
  final text = deepLink.trim();
  if (text.isEmpty) return null;
  final uri = Uri.tryParse(text);
  if (uri == null) return null;
  final path = uri.path;

  if (path == UnifiedRoutes.scan) {
    final raw = uri.queryParameters['code'] ?? uri.queryParameters['raw'] ?? '';
    return raw.trim().isEmpty
        ? UnifiedRoutes.scan
        : UnifiedRoutes.scanWith(raw);
  }
  if (path == UnifiedRoutes.picking) {
    final code = uri.queryParameters['code'] ?? '';
    return code.trim().isEmpty
        ? UnifiedRoutes.picking
        : Uri(
            path: UnifiedRoutes.picking,
            queryParameters: <String, String>{'code': code},
          ).toString();
  }
  if (path == WarehouseRoutes.projects || path == '/lab/projects') {
    final projectId = int.tryParse(uri.queryParameters['project_id'] ?? '');
    if (projectId != null && projectId > 0) {
      return WarehouseRoutes.projectDetail(projectId);
    }
    return path == WarehouseRoutes.projects ? text : WarehouseRoutes.projects;
  }
  if (path == '/lab') {
    final itemKey = uri.queryParameters['item_key'] ?? '';
    if (itemKey.trim().isNotEmpty) return UnifiedRoutes.itemDetail(itemKey);
    return null;
  }
  if (path == '/lab/receipts') return UnifiedRoutes.pendingReceipt;
  if (path == '/lab/return') {
    final issueLineId = int.tryParse(
      uri.queryParameters['issue_line_id'] ?? '',
    );
    if (issueLineId != null && issueLineId > 0) {
      return UnifiedRoutes.returnForIssueLine(issueLineId);
    }
    final issueId = int.tryParse(uri.queryParameters['issue_id'] ?? '');
    if (issueId != null && issueId > 0) {
      return UnifiedRoutes.returnForIssue(issueId);
    }
    return UnifiedRoutes.returnGoods;
  }

  const flutterPrefixes = <String>[
    '/stock',
    '/catalog',
    '/receipt',
    '/return',
    '/issue',
    '/pick',
    '/labels',
    '/history',
    '/scan',
  ];
  for (final prefix in flutterPrefixes) {
    if (path == prefix || path.startsWith('$prefix/')) return text;
  }
  return null;
}

/// Role-aware todo panel backed by `POST /lab/api/workbench/summary`.
///
/// The client never builds a second task list from local roles or stock: it
/// renders only server todos, server capabilities and server next actions. An
/// older server (404) or a failed request shows an explicit degraded notice.
class WorkbenchTodosPanel extends StatelessWidget {
  const WorkbenchTodosPanel({super.key, required this.asyncSummary});

  final AsyncValue<WorkbenchSummary> asyncSummary;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final palette = GlassTokens.ofContext(context).palette;
    final summary = asyncSummary.valueOrNull;
    final refreshing = asyncSummary.isLoading && asyncSummary.hasValue;

    return GlassPanel(
      key: const ValueKey('workbench-todos-card'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          Row(
            children: <Widget>[
              Expanded(child: Text('我的待办', style: theme.textTheme.titleSmall)),
              if (summary != null &&
                  summary.available &&
                  (summary.asOf ?? '').isNotEmpty)
                Flexible(
                  child: Text(
                    '更新于 ${summary.asOf}',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    textAlign: TextAlign.end,
                    style: theme.textTheme.labelSmall?.copyWith(
                      color: palette.muted,
                    ),
                  ),
                ),
            ],
          ),
          if (refreshing) ...<Widget>[
            const SizedBox(height: 8),
            const LinearProgressIndicator(minHeight: 2),
          ],
          const SizedBox(height: 8),
          if (asyncSummary.isLoading && !asyncSummary.hasValue)
            Row(
              children: <Widget>[
                const SizedBox(
                  width: 16,
                  height: 16,
                  child: CircularProgressIndicator(strokeWidth: 2),
                ),
                const SizedBox(width: 8),
                Text(
                  '正在读取我的待办…',
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: palette.muted,
                  ),
                ),
              ],
            )
          else if (asyncSummary.hasError)
            StatusBanner(
              key: const ValueKey('workbench-unavailable'),
              tone: StatusTone.warning,
              dense: true,
              message:
                  '工作台待办暂不可用（${describeLabError(asyncSummary.error!)}）；'
                  '下方仍显示库存摘要。',
            )
          else if (summary == null || !summary.available)
            const StatusBanner(
              key: ValueKey('workbench-unavailable'),
              tone: StatusTone.info,
              dense: true,
              message: '工作台待办暂不可用（旧服务端或接口未部署）；下方仍显示库存摘要。',
            )
          else if (summary.todos.isEmpty)
            const StatusBanner(
              key: ValueKey('workbench-empty'),
              tone: StatusTone.info,
              dense: true,
              message: '当前没有待处理事项。',
            )
          else
            for (
              var index = 0;
              index < summary.todos.length;
              index++
            ) ...<Widget>[
              if (index > 0) const Divider(height: 20),
              _WorkbenchTodoGroup(todo: summary.todos[index]),
            ],
        ],
      ),
    );
  }
}

class _WorkbenchTodoGroup extends StatelessWidget {
  const _WorkbenchTodoGroup({required this.todo});

  final WorkbenchTodo todo;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final palette = GlassTokens.ofContext(context).palette;
    final visible = todo.items.take(3).toList(growable: false);
    final hidden = todo.count > visible.length
        ? todo.count - visible.length
        : 0;
    final groupKey = todo.code.isNotEmpty ? todo.code : todo.domain;

    return Column(
      key: ValueKey('workbench-todo-$groupKey'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: <Widget>[
        Row(
          children: <Widget>[
            Expanded(
              child: Text(
                todo.title,
                style: theme.textTheme.titleSmall?.copyWith(
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
            const SizedBox(width: 8),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
              decoration: BoxDecoration(
                color: palette.backdropSoft,
                borderRadius: BorderRadius.circular(10),
                border: Border.all(color: palette.hairline, width: 0.5),
              ),
              child: Text(
                '${todo.count} 项',
                style: theme.textTheme.labelSmall?.copyWith(
                  color: palette.textSoft,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: 4),
        if (visible.isEmpty)
          Text(
            '共 ${todo.count} 项，当前页未返回明细。',
            style: theme.textTheme.bodySmall?.copyWith(color: palette.muted),
          )
        else
          for (final item in visible) _WorkbenchTodoTile(item: item),
        if (hidden > 0)
          Padding(
            padding: const EdgeInsets.only(top: 4),
            child: Text(
              '另有 $hidden 项待处理。',
              style: theme.textTheme.labelSmall?.copyWith(color: palette.muted),
            ),
          ),
      ],
    );
  }
}

class _WorkbenchTodoTile extends StatelessWidget {
  const _WorkbenchTodoTile({required this.item});

  final WorkbenchTodoItem item;

  void _openAction(BuildContext context, WorkbenchNextAction action) {
    final route = workbenchDeepLinkToRoute(action.deepLink);
    if (route != null) {
      final router = GoRouter.maybeOf(context);
      if (router != null) {
        try {
          router.push(route);
          return;
        } catch (_) {
          // Fall through to the honest in-app notice below.
        }
      }
    }
    if (!context.mounted) return;
    final message = action.target == 'web'
        ? '「${action.label}」需要在网页端处理。'
        : '当前客户端无法打开「${action.label}」。';
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(message)));
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final palette = GlassTokens.ofContext(context).palette;
    final action = item.nextAction;
    final actionReason = action?.reason?.message ?? '';
    final blockedReason = item.blockedReason?.message ?? '';
    final status = item.statusLabel.isNotEmpty ? item.statusLabel : item.status;
    final meta = <String>[
      if (status.isNotEmpty) status,
      if (item.owner.isNotEmpty) '负责人 ${item.owner}',
    ].join(' · ');
    final canTap = action != null && action.enabled;
    final disabledDetail = actionReason.isNotEmpty
        ? actionReason
        : blockedReason;
    final actionLabel = action == null
        ? ''
        : action.enabled
        ? action.label
        : disabledDetail.isEmpty
        ? '${action.label}（不可用）'
        : '${action.label}（不可用：$disabledDetail）';

    return InkWell(
      key: ValueKey('workbench-item-${item.entityType}-${item.entityId}'),
      borderRadius: BorderRadius.circular(12),
      onTap: canTap ? () => _openAction(context, action) : null,
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 52),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 7, horizontal: 2),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Text(
                item.title,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: theme.textTheme.bodyMedium?.copyWith(
                  fontWeight: FontWeight.w600,
                ),
              ),
              if (meta.isNotEmpty) ...<Widget>[
                const SizedBox(height: 2),
                Text(
                  meta,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: theme.textTheme.labelSmall?.copyWith(
                    color: palette.muted,
                  ),
                ),
              ],
              if (blockedReason.isNotEmpty &&
                  blockedReason != actionReason) ...<Widget>[
                const SizedBox(height: 2),
                Text(
                  '阻塞：$blockedReason',
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: theme.textTheme.labelSmall?.copyWith(
                    color: palette.warning,
                  ),
                ),
              ],
              if (action != null) ...<Widget>[
                const SizedBox(height: 4),
                Row(
                  children: <Widget>[
                    Expanded(
                      child: Text(
                        actionLabel,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: theme.textTheme.labelMedium?.copyWith(
                          color: action.enabled
                              ? palette.accentInk
                              : palette.muted,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                    Icon(
                      action.enabled
                          ? (workbenchDeepLinkToRoute(action.deepLink) == null
                                ? Icons.open_in_new
                                : Icons.chevron_right)
                          : Icons.block,
                      size: 16,
                      color: action.enabled ? palette.accentInk : palette.muted,
                    ),
                  ],
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
