import 'json_read.dart';

class PendingReceipt {
  const PendingReceipt({
    required this.id,
    required this.traceCode,
    required this.name,
    required this.state,
    required this.quantity,
    required this.selected,
    required this.raw,
    this.initialQuantity,
    this.ownerName = '',
    this.enteredAt,
    this.consumedQuantity = 0,
  });

  final int id;
  final String traceCode;
  final String name;
  final String state;
  final double quantity;
  final bool selected;
  final Map<String, dynamic> raw;

  /// The quantity printed on the bag label. Kept separately from [quantity]
  /// because receipt may record a different amount while this stays the label.
  final double? initialQuantity;

  /// 领用人: the account that prepared (and therefore holds) the bag.
  final String ownerName;

  /// When the bag was confirmed into the system without any stock movement.
  final DateTime? enteredAt;

  /// Quantity written off as personal consumption when an entered bag is
  /// shelved: `max(0, initial − received)`.
  final double consumedQuantity;

  bool get isPending => state == 'pending';
  bool get isEntered => state == 'entered';
  bool get isCancelled => state == 'cancelled';
  String get payload => 'LABB:$traceCode';
  String get status => switch (state) {
    'pending' => '待入库',
    'entered' => '已录入',
    'done' => '已入库',
    'cancelled' => '已取消',
    // An unknown (future) state must not be mislabelled as 待入库; show it raw.
    _ => state.isEmpty ? '未知状态' : state,
  };

  factory PendingReceipt.fromJson(Map<String, dynamic> json) => PendingReceipt(
    id: firstInt(json, const ['id']) ?? 0,
    traceCode: firstString(json, const ['trace_code']) ?? '',
    name: firstString(json, const ['mpn', 'name']) ?? '',
    state: firstString(json, const ['state']) ?? 'pending',
    quantity: firstDouble(json, const ['quantity']) ?? 0,
    selected: json['selected'] == true,
    raw: json,
    initialQuantity: firstDouble(json, const ['initial_quantity']),
    ownerName: firstString(json, const ['owner_name']) ?? '',
    enteredAt: asDateTime(json['entered_at']),
    consumedQuantity: firstDouble(json, const ['consumed_quantity']) ?? 0,
  );
}
