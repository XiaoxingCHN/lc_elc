import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../models/lab_api_exception.dart';
import '../../unified/models/json_read.dart';
import '../../unified/providers/unified_providers.dart';

/// Bucket counts returned by `/lab/api/inventory/health_summary`.
class StockHealthCounts {
  const StockHealthCounts({
    required this.ok,
    required this.low,
    required this.empty,
    required this.total,
  });

  final int ok;
  final int low;
  final int empty;
  final int total;

  static const StockHealthCounts zero = StockHealthCounts(
    ok: 0,
    low: 0,
    empty: 0,
    total: 0,
  );

  factory StockHealthCounts.fromJson(Map<String, dynamic> json) {
    final ok = (asInt(json['ok']) ?? 0).clamp(0, 1 << 30);
    final low = (asInt(json['low']) ?? 0).clamp(0, 1 << 30);
    final empty = (asInt(json['empty']) ?? 0).clamp(0, 1 << 30);
    final total = asInt(json['total']) ?? (ok + low + empty);
    return StockHealthCounts(
      ok: ok,
      low: low,
      empty: empty,
      total: total < 0 ? 0 : total,
    );
  }
}

/// One low-stock material alert from `/lab/api/inventory/health_summary`.
class LowStockAlertItem {
  const LowStockAlertItem({
    required this.productTemplateId,
    this.productId,
    required this.itemKey,
    this.catalogCode,
    this.sn,
    required this.name,
    this.mpn,
    this.packageName,
    required this.availableQty,
    required this.onHandQty,
    required this.itemThreshold,
    required this.effectiveThreshold,
    this.primaryLocationCode,
    this.primaryLocationName,
  });

  final int productTemplateId;
  final int? productId;
  final String itemKey;
  final String? catalogCode;
  final String? sn;
  final String name;
  final String? mpn;
  final String? packageName;
  final double availableQty;
  final double onHandQty;
  final int itemThreshold;
  final int effectiveThreshold;
  final String? primaryLocationCode;
  final String? primaryLocationName;

  factory LowStockAlertItem.fromJson(Map<String, dynamic> json) {
    final templateId = firstInt(json, const ['product_template_id', 'id']) ?? 0;
    final rawKey = firstString(json, const ['item_key']);
    final code = asString(json['catalog_code']);
    final itemKey = rawKey ??
        (code != null
            ? 'lcsc:$code'
            : (templateId > 0 ? 'lab:$templateId' : ''));
    return LowStockAlertItem(
      productTemplateId: templateId,
      productId: asInt(json['product_id']),
      itemKey: itemKey,
      catalogCode: code,
      sn: asString(json['sn']),
      name: asStringOr(json['name'], itemKey),
      mpn: asString(json['mpn']),
      packageName: asString(json['package']),
      availableQty: asDouble(json['available_qty']) ?? 0.0,
      onHandQty: asDouble(json['on_hand_qty']) ?? 0.0,
      itemThreshold: asInt(json['item_threshold']) ?? -1,
      effectiveThreshold: asInt(json['effective_threshold']) ?? 0,
      primaryLocationCode: asString(json['primary_location_code']),
      primaryLocationName: asString(json['primary_location_name']),
    );
  }
}

/// Active project readiness entry sorted closest-to-complete first.
class ProjectReadinessSummary {
  const ProjectReadinessSummary({
    required this.projectId,
    required this.name,
    required this.plannedSets,
    required this.totalLines,
    required this.readyLines,
    required this.shortageLines,
    this.readinessRatio,
    required this.readinessDisplay,
    required this.totalShortage,
  });

  final int projectId;
  final String name;
  final int plannedSets;
  final int totalLines;
  final int readyLines;
  final int shortageLines;
  final double? readinessRatio;
  final String readinessDisplay;
  final double totalShortage;

  bool get hasBom => totalLines > 0 && readinessRatio != null;
  bool get isComplete => hasBom && shortageLines == 0 && (readinessRatio ?? 0) >= 1.0;

  factory ProjectReadinessSummary.fromJson(Map<String, dynamic> json) {
    final totalLines = (asInt(json['total_lines']) ?? 0).clamp(0, 1 << 30);
    final readyLines = (asInt(json['ready_lines']) ?? 0).clamp(0, 1 << 30);
    final shortageLines =
        (asInt(json['shortage_lines']) ?? (totalLines - readyLines).clamp(0, totalLines));
    final rawRatio = json['readiness_ratio'] == null
        ? null
        : asDouble(json['readiness_ratio']);
    final double? ratio = totalLines == 0
        ? null
        : (rawRatio ?? (readyLines / totalLines)).clamp(0.0, 1.0);
    final rawDisplay = asString(json['readiness_display']);
    final display = ratio == null
        ? '—'
        : (rawDisplay ?? '${(ratio * 100).round()}%');
    return ProjectReadinessSummary(
      projectId: firstInt(json, const ['project_id', 'id']) ?? 0,
      name: asStringOr(json['name'], '未命名项目'),
      plannedSets: (asInt(json['planned_sets']) ?? 0).clamp(0, 1 << 30),
      totalLines: totalLines,
      readyLines: readyLines,
      shortageLines: shortageLines < 0 ? 0 : shortageLines,
      readinessRatio: ratio,
      readinessDisplay: display,
      totalShortage: asDouble(json['total_shortage']) ?? 0.0,
    );
  }
}

/// Complete payload of `/lab/api/inventory/health_summary`, with graceful
/// fallback when the backend endpoint has not been deployed yet.
class StockHealthSummary {
  const StockHealthSummary({
    required this.available,
    required this.defaultThreshold,
    required this.counts,
    required this.lowStockItems,
    required this.projectReadiness,
    this.fallbackReason,
  });

  final bool available;
  final int defaultThreshold;
  final StockHealthCounts counts;
  final List<LowStockAlertItem> lowStockItems;
  final List<ProjectReadinessSummary> projectReadiness;
  final String? fallbackReason;

  factory StockHealthSummary.unavailable([String? reason]) =>
      StockHealthSummary(
        available: false,
        defaultThreshold: 0,
        counts: StockHealthCounts.zero,
        lowStockItems: const <LowStockAlertItem>[],
        projectReadiness: const <ProjectReadinessSummary>[],
        fallbackReason: reason,
      );

  factory StockHealthSummary.fromJson(Map<String, dynamic> json) {
    final defaultThreshold = (asInt(json['default_threshold']) ?? 0).clamp(0, 1 << 30);
    final counts = StockHealthCounts.fromJson(asMap(json['counts']));
    final lowItems = asMapList(json['low_stock_items'])
        .map(LowStockAlertItem.fromJson)
        .where((item) => item.itemKey.isNotEmpty)
        .toList(growable: false);
    final projects = asMapList(json['project_readiness'])
        .map(ProjectReadinessSummary.fromJson)
        .where((p) => p.projectId > 0)
        .toList(growable: false);
    return StockHealthSummary(
      available: true,
      defaultThreshold: defaultThreshold,
      counts: counts,
      lowStockItems: lowItems,
      projectReadiness: projects,
    );
  }
}

/// Loads `/lab/api/inventory/health_summary` with graceful degradation when
/// connected to an older server that has not deployed this route yet.
final stockHealthSummaryProvider = FutureProvider<StockHealthSummary>((ref) async {
  ref.watch(dataRevisionProvider);
  ref.watch(effectiveSessionScopeProvider);
  final api = ref.watch(labApiProvider);

  try {
    final payload = await api.inventoryHealthSummary();
    return StockHealthSummary.fromJson(payload);
  } on LabApiException catch (error) {
    if (error.code == 'UNAUTHORIZED') rethrow;
    return StockHealthSummary.unavailable(error.message);
  } on StateError catch (error) {
    return StockHealthSummary.unavailable(error.message);
  }
});
