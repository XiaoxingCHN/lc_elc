import 'inventory.dart';
import 'json_read.dart';

/// One `/lab/api/picks/list` row (also the header of `/lab/api/picks/detail`).
///
/// The picking order is a SOFT reservation: creating/listing/detailing it never
/// changes stock. Only `picks/confirm` runs the real stock move, and
/// `picks/cancel` releases the reservation without touching stock.
class PickOrder {
  const PickOrder({
    required this.id,
    required this.name,
    required this.projectId,
    required this.projectName,
    required this.boardId,
    required this.boardName,
    required this.state,
    required this.expiresAt,
    required this.lineCount,
    required this.channel,
    this.lines = const <PickLine>[],
    this.raw = const <String, dynamic>{},
  });

  // Server states.
  static const String stateReserved = 'reserved';
  static const String statePicking = 'picking';
  static const String statePartial = 'partial';
  static const String statePicked = 'picked';
  static const String stateExpired = 'expired';
  static const String stateCancelled = 'cancelled';

  /// `lab.pick.order.id`, sent as `pick_order_id`.
  final int id;
  final String name;
  final int? projectId;
  final String projectName;
  final int? boardId;
  final String boardName;
  final String state;
  final DateTime? expiresAt;
  final int lineCount;
  final String channel;

  /// Only present on a detail / confirm response.
  final List<PickLine> lines;

  final Map<String, dynamic> raw;

  bool get hasId => id > 0;

  /// The order can still be picked (some line has not been picked yet).
  bool get isOpen =>
      state == stateReserved || state == statePicking || state == statePartial;

  bool get isPicked => state == statePicked;
  bool get isCancelled => state == stateCancelled;
  bool get isExpired => state == stateExpired;

  /// The order is open but its reservation deadline has passed.
  ///
  /// The server state stays authoritative; this only lets the UI warn before a
  /// doomed confirm round-trip. An explicit `expired` state always wins.
  bool get isExpiredByTime =>
      isExpired ||
      (isOpen && expiresAt != null && expiresAt!.isBefore(DateTime.now()));

  /// Confirming is allowed only while the order is open (not expired/picked/
  /// cancelled).
  bool get canPick => isOpen && !isExpiredByTime;

  /// Cancelling releases the soft reservation of an order that is still open.
  bool get canCancel => isOpen;

  String get displayName => name.isNotEmpty ? name : '#$id';

  /// `项目 / 子板`, omitting an empty part.
  String get displayProject {
    final parts = <String>[
      if (projectName.isNotEmpty) projectName,
      if (boardName.isNotEmpty) boardName,
    ];
    return parts.join(' · ');
  }

  String get stateLabel {
    switch (state) {
      case stateReserved:
        return '待拣';
      case statePicking:
        return '拣货中';
      case statePartial:
        return '部分完成';
      case statePicked:
        return '已完成';
      case stateExpired:
        return '已过期';
      case stateCancelled:
        return '已取消';
      default:
        return state.isEmpty ? '未知' : state;
    }
  }

  factory PickOrder.fromJson(Map<String, dynamic> json) {
    final lines = asMapList(json['lines'])
        .map(PickLine.fromJson)
        .where((line) => line.hasId)
        .toList();
    return PickOrder(
      id: firstInt(json, const ['pick_order_id', 'order_id', 'id']) ?? 0,
      name:
          firstString(json, const [
            'name',
            'order_no',
            'pick_order_name',
            'display_name',
          ]) ??
          '',
      projectId: firstInt(json, const ['project_id']),
      projectName:
          firstString(json, const [
            'project_name',
            'project',
            'project_label',
          ]) ??
          '',
      boardId: firstInt(json, const ['board_id']),
      boardName:
          firstString(json, const [
            'board_name',
            'board',
            'board_label',
            'sub_board',
          ]) ??
          '',
      state: (firstString(json, const ['state']) ?? '').toLowerCase(),
      expiresAt: asDateTime(
        firstValue(json, const ['expires_at', 'expire_at', 'expired_at']),
      ),
      lineCount:
          firstInt(json, const ['line_count', 'lines_count']) ?? lines.length,
      channel: firstString(json, const ['channel', 'source']) ?? '',
      lines: lines,
      raw: json,
    );
  }
}

/// One physical bag line of a picking order.
class PickLine {
  const PickLine({
    required this.id,
    required this.bagId,
    required this.traceCode,
    required this.itemKey,
    required this.sn,
    required this.name,
    required this.locationCode,
    required this.locationPath,
    required this.quantity,
    required this.state,
    required this.issueLineId,
    this.raw = const <String, dynamic>{},
  });

  static const String stateReserved = 'reserved';
  static const String statePicked = 'picked';
  static const String stateCancelled = 'cancelled';
  static const String stateExpired = 'expired';

  /// `lab.pick.line.id`, sent as `pick_line_id`.
  final int id;
  final int? bagId;

  /// The trace code printed on the bag; the scan matches against this.
  final String traceCode;
  final String itemKey;
  final String sn;
  final String name;
  final String locationCode;
  final String locationPath;

  /// Quantity the line asks for (the server formats the real float).
  final double? quantity;
  final String state;

  /// The issue line created by confirming this pick (null until picked).
  final int? issueLineId;

  final Map<String, dynamic> raw;

  bool get hasId => id > 0;
  bool get isPicked => state == statePicked;
  bool get isCancelled => state == stateCancelled;
  bool get isExpired => state == stateExpired;
  bool get canPick => !isPicked && !isCancelled && !isExpired;

  String get displayName {
    if (name.isNotEmpty) return name;
    if (itemKey.isNotEmpty) return itemKey;
    if (sn.isNotEmpty) return sn;
    return '袋 ${bagId ?? id}';
  }

  String get locationLabel =>
      locationCode.isNotEmpty ? locationCode : locationPath;

  String get quantityLabel => formatPickQuantity(quantity);

  String get stateLabel {
    switch (state) {
      case stateReserved:
        return '待拣';
      case statePicked:
        return '已拣';
      case stateCancelled:
        return '已取消';
      case stateExpired:
        return '已过期';
      default:
        return state.isEmpty ? '待拣' : state;
    }
  }

  factory PickLine.fromJson(Map<String, dynamic> json) {
    return PickLine(
      id: firstInt(json, const ['pick_line_id', 'line_id', 'id']) ?? 0,
      bagId: firstInt(json, const ['bag_id', 'stock_bag_id']),
      traceCode:
          firstString(json, const [
            'trace_code',
            'bag_trace_code',
            'bag_code',
            'trace',
          ]) ??
          '',
      itemKey: firstString(json, const ['item_key', 'item_code']) ?? '',
      sn: firstString(json, const ['sn', 'sn_code', 'lab_sn']) ?? '',
      name:
          firstString(json, const ['name', 'item_name', 'product_name']) ?? '',
      locationCode:
          firstString(json, const ['location_code', 'location_name']) ?? '',
      locationPath:
          firstString(json, const ['location_path', 'location_full_name']) ??
          '',
      quantity: firstDouble(json, const ['quantity', 'qty']),
      state: (firstString(json, const ['state']) ?? '').toLowerCase(),
      issueLineId: firstInt(json, const ['issue_line_id']),
      raw: json,
    );
  }
}

/// One page of `/lab/api/picks/list`.
class PickOrderPage {
  const PickOrderPage({required this.orders, required this.nextCursor});

  final List<PickOrder> orders;
  final String? nextCursor;

  bool get hasMore => nextCursor != null && nextCursor!.isNotEmpty;

  bool get isEmpty => orders.isEmpty;

  static const PickOrderPage empty = PickOrderPage(
    orders: <PickOrder>[],
    nextCursor: null,
  );

  factory PickOrderPage.fromJson(Map<String, dynamic> json) {
    return PickOrderPage(
      orders: asMapList(json['pick_orders'] ?? json['orders'] ?? json['items'])
          .map(PickOrder.fromJson)
          .where((order) => order.hasId)
          .toList(),
      nextCursor: asString(json['next_cursor']),
    );
  }
}

/// Result of `/lab/api/picks/confirm`.
///
/// [order] is the pick order AFTER the confirm (with its lines); [issue] is the
/// REAL stock transaction result. Only this response means stock left the lab.
class PickConfirmResult {
  const PickConfirmResult({
    required this.order,
    required this.issue,
    required this.replayed,
  });

  final PickOrder? order;
  final IssueResult? issue;

  /// True when the server recognised this `request_key` and replayed the
  /// original result instead of applying a second stock move.
  final bool replayed;

  factory PickConfirmResult.fromJson(Map<String, dynamic> json) {
    final orderJson = asMap(json['pick_order'] ?? json['order']);
    final order = orderJson.isNotEmpty
        ? PickOrder.fromJson(orderJson)
        : PickOrder.fromJson(json);
    final issueJson = asMap(json['issue']);
    return PickConfirmResult(
      order: order.hasId ? order : null,
      issue: issueJson.isEmpty ? null : IssueResult.fromJson(issueJson),
      replayed: asBool(firstValue(json, const ['replayed'])),
    );
  }
}

/// Locale-free quantity text shared by the picking UI and its tests.
String formatPickQuantity(double? value) {
  if (value == null) return '';
  if (value == value.roundToDouble()) return value.toInt().toString();
  return value.toStringAsFixed(2);
}
