import '../../unified/models/json_read.dart';

/// One blocking reason returned by the server for a workbench item/action.
class WorkbenchBlockedReason {
  const WorkbenchBlockedReason({required this.code, required this.message});

  final String code;
  final String message;

  bool get isEmpty => code.isEmpty && message.isEmpty;

  static WorkbenchBlockedReason? parse(Object? value) {
    if (value == null || value == false) return null;
    if (value is Map) {
      final json = asMap(value);
      final code = firstString(json, const ['code', 'reason_code']) ?? '';
      final message =
          firstString(json, const ['message', 'label', 'reason', 'text']) ?? '';
      if (code.isEmpty && message.isEmpty) return null;
      return WorkbenchBlockedReason(code: code, message: message);
    }
    final text = asString(value);
    if (text == null) return null;
    return WorkbenchBlockedReason(code: '', message: text);
  }
}

/// Server-provided next action for one workbench item.
class WorkbenchNextAction {
  const WorkbenchNextAction({
    required this.code,
    required this.label,
    required this.target,
    required this.deepLink,
    required this.enabled,
    this.reason,
  });

  final String code;
  final String label;

  /// `web`, `client`, `eda` or empty.
  final String target;
  final String deepLink;
  final bool enabled;
  final WorkbenchBlockedReason? reason;

  bool get hasLink => deepLink.trim().isNotEmpty;

  static WorkbenchNextAction? parse(Object? value) {
    if (value == null || value == false) return null;
    if (value is String) {
      final text = asString(value);
      if (text == null) return null;
      return WorkbenchNextAction(
        code: '',
        label: text,
        target: '',
        deepLink: '',
        enabled: true,
      );
    }
    final json = asMap(value);
    if (json.isEmpty) return null;
    final code = firstString(json, const ['code', 'action']) ?? '';
    final label =
        firstString(json, const ['label', 'title', 'name']) ??
        (code.isEmpty ? '' : code);
    final target = (firstString(json, const ['target', 'channel']) ?? '')
        .toLowerCase();
    final deepLink =
        firstString(json, const ['deep_link', 'url', 'href', 'path']) ?? '';
    final enabled = asBool(json['enabled'] ?? json['allowed'], fallback: true);
    final reason = WorkbenchBlockedReason.parse(
      json['reason'] ?? json['blocked_reason'],
    );
    if (code.isEmpty && label.isEmpty && deepLink.isEmpty) return null;
    return WorkbenchNextAction(
      code: code,
      label: label.isEmpty ? '打开' : label,
      target: target,
      deepLink: deepLink,
      enabled: enabled,
      reason: reason,
    );
  }
}

/// One actionable row inside a workbench todo domain.
class WorkbenchTodoItem {
  const WorkbenchTodoItem({
    required this.entityType,
    required this.entityId,
    required this.title,
    required this.status,
    required this.statusLabel,
    required this.blockedReason,
    required this.owner,
    required this.nextAction,
    this.capabilities = const <String, dynamic>{},
  });

  final String entityType;
  final String entityId;
  final String title;
  final String status;
  final String statusLabel;
  final WorkbenchBlockedReason? blockedReason;
  final String owner;
  final WorkbenchNextAction? nextAction;
  final Map<String, dynamic> capabilities;

  static String _readOwner(Object? value) {
    if (value == null || value == false) return '';
    if (value is Map) {
      final map = asMap(value);
      return firstString(map, const [
            'name',
            'display_name',
            'label',
            'owner',
          ]) ??
          '';
    }
    if (value is List) {
      return asReference(value).name ?? '';
    }
    return asString(value) ?? '';
  }

  factory WorkbenchTodoItem.fromJson(Map<String, dynamic> json) {
    final entityType =
        firstString(json, const ['entity_type', 'type', 'kind']) ?? '';
    final entityId = firstString(json, const ['entity_id', 'id']) ?? '';
    final rawTitle = firstString(json, const [
      'title',
      'name',
      'label',
      'display_name',
    ]);
    final status = firstString(json, const ['status', 'state']) ?? '';
    final statusLabel =
        firstString(json, const [
          'status_label',
          'state_label',
          'status_text',
        ]) ??
        status;
    final owner = _readOwner(
      json['owner'] ??
          json['owner_name'] ??
          json['responsible'] ??
          json['borrower'],
    );
    final title =
        rawTitle ??
        <String>[
          if (entityType.isNotEmpty) entityType,
          if (entityId.isNotEmpty) '#$entityId',
        ].join(' ');
    return WorkbenchTodoItem(
      entityType: entityType,
      entityId: entityId,
      title: title.isEmpty ? '待处理事项' : title,
      status: status,
      statusLabel: statusLabel,
      blockedReason: WorkbenchBlockedReason.parse(json['blocked_reason']),
      owner: owner,
      nextAction: WorkbenchNextAction.parse(
        json['next_action'] ?? json['action'],
      ),
      capabilities: asMap(json['capabilities']),
    );
  }
}

/// One grouped todo domain (`receipt`, `requisition`, `pick`, ...).
class WorkbenchTodo {
  const WorkbenchTodo({
    required this.domain,
    required this.code,
    required this.title,
    required this.count,
    required this.items,
    required this.hasMore,
    required this.nextCursor,
  });

  final String domain;
  final String code;
  final String title;
  final int count;
  final List<WorkbenchTodoItem> items;
  final bool hasMore;
  final String? nextCursor;

  factory WorkbenchTodo.fromJson(Map<String, dynamic> json) {
    final items = asMapList(json['items'])
        .map(WorkbenchTodoItem.fromJson)
        .toList(growable: false);
    final domain =
        firstString(json, const ['domain', 'code', 'key', 'kind']) ?? '';
    final title =
        firstString(json, const ['title', 'label', 'name']) ??
        (domain.isEmpty ? '待办' : domain);
    final count = firstInt(json, const ['count', 'total']) ?? items.length;
    return WorkbenchTodo(
      domain: domain,
      code: firstString(json, const ['code', 'action_code']) ?? domain,
      title: title,
      count: count < 0 ? 0 : count,
      items: items,
      hasMore: asBool(json['has_more']),
      nextCursor: firstString(json, const ['next_cursor']),
    );
  }
}

/// Complete payload of `/lab/api/workbench/summary`.
///
/// The client never synthesizes a second todo list from local roles or stock.
/// When an older server lacks this endpoint, [available] is false and the UI
/// says so explicitly.
class WorkbenchSummary {
  const WorkbenchSummary({
    required this.available,
    required this.asOf,
    required this.stats,
    required this.todos,
    this.fallbackReason,
  });

  final bool available;
  final String? asOf;
  final Map<String, dynamic> stats;
  final List<WorkbenchTodo> todos;
  final String? fallbackReason;

  bool get isEmpty => todos.isEmpty;

  factory WorkbenchSummary.unavailable([String? reason]) => WorkbenchSummary(
    available: false,
    asOf: null,
    stats: const <String, dynamic>{},
    todos: const <WorkbenchTodo>[],
    fallbackReason: reason,
  );

  factory WorkbenchSummary.fromJson(Map<String, dynamic> json) {
    return WorkbenchSummary(
      available: true,
      asOf: firstString(json, const ['as_of', 'timestamp', 'generated_at']),
      stats: asMap(json['stats']),
      todos: asMapList(json['todos'])
          .map(WorkbenchTodo.fromJson)
          .where((todo) => todo.items.isNotEmpty || todo.count > 0)
          .toList(growable: false),
    );
  }
}
