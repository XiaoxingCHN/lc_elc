import 'json_read.dart';

/// One `lab.project` from `/lab/api/projects/list`.
///
/// The project ledger is the ONLY source the issue flow accepts: the operator
/// picks a real project (or the explicit "临时/个人消耗" fallback) and the client
/// sends its id together with its name. A free-text project name is no longer
/// offered, because the server aggregates occupancy against the ledger.
class LabProject {
  const LabProject({
    required this.id,
    required this.name,
    this.description = '',
    this.ownerName = '',
    this.plannedSets = 0,
    this.bomCount = 0,
    this.boardCount = 0,
    this.requisitionCount = 0,
    this.active = true,
    this.raw = const <String, dynamic>{},
  });

  /// `lab.project.id`, the value sent as `issue.project_id`.
  final int id;
  final String name;
  final String description;

  /// Display name of the project owner, when the server reports it.
  final String ownerName;

  /// Planned number of sets (计划套数).
  final int plannedSets;

  final int bomCount;

  /// Number of project sub-boards (子板数).
  final int boardCount;

  final int requisitionCount;
  final bool active;
  final Map<String, dynamic> raw;

  bool get hasId => id > 0;

  /// What the picker shows next to the name: 计划套数 / 子板数 summary.
  String get summary {
    final parts = <String>[
      if (plannedSets > 0) '计划 $plannedSets 套',
      if (boardCount > 0) '子板 $boardCount',
    ];
    if (ownerName.isNotEmpty) parts.add('负责人 $ownerName');
    return parts.join(' · ');
  }

  /// One-line dropdown label: name plus the summary, or just the name.
  String get display => summary.isEmpty ? name : '$name（$summary）';

  factory LabProject.fromJson(Map<String, dynamic> json) {
    return LabProject(
      id: firstInt(json, const ['project_id', 'id']) ?? 0,
      name: firstString(json, const ['name', 'display_name']) ?? '',
      description: firstString(json, const ['description', 'note']) ?? '',
      ownerName:
          firstString(json, const [
            'owner_name',
            'owner',
            'responsible_name',
          ]) ??
          '',
      plannedSets: firstInt(json, const ['planned_sets', 'sets']) ?? 0,
      bomCount: firstInt(json, const ['bom_count']) ?? 0,
      boardCount: firstInt(json, const ['board_count', 'boards']) ?? 0,
      requisitionCount: firstInt(json, const ['requisition_count']) ?? 0,
      active: asBool(json['active'], fallback: true),
      raw: json,
    );
  }
}

/// One page of `/lab/api/projects/list`.
///
/// The server pages by KEYSET (`next_cursor` = the last project id), newest
/// first. [nextCursor] is opaque and is never constructed client-side.
class ProjectPage {
  const ProjectPage({required this.projects, required this.nextCursor});

  final List<LabProject> projects;
  final String? nextCursor;

  bool get hasMore => nextCursor != null && nextCursor!.isNotEmpty;

  bool get isEmpty => projects.isEmpty;

  static const ProjectPage empty = ProjectPage(
    projects: <LabProject>[],
    nextCursor: null,
  );

  factory ProjectPage.fromJson(Map<String, dynamic> json) {
    return ProjectPage(
      projects: asMapList(json['projects'])
          .map(LabProject.fromJson)
          .where((project) => project.hasId && project.name.isNotEmpty)
          .toList(),
      nextCursor: asString(json['next_cursor']),
    );
  }
}

/// One PCB sub-board (`lab.project.board`) returned by `/lab/api/projects/detail`
/// or `/lab/api/projects/boards`.
class LabProjectBoard {
  const LabProjectBoard({
    required this.boardId,
    required this.projectId,
    required this.name,
    this.code = '',
    this.multiplier = 1,
    this.sequence = 10,
    this.active = true,
    this.note = '',
    this.hasThumbnail = false,
    this.hasIbom = false,
    this.bomCount = 0,
    this.ibomSha256 = '',
    this.ibomUpdatedAt = '',
  });

  final int boardId;
  final int projectId;
  final String name;
  final String code;
  final int multiplier;
  final int sequence;
  final bool active;
  final String note;
  final bool hasThumbnail;
  final bool hasIbom;
  final int bomCount;
  final String ibomSha256;
  final String ibomUpdatedAt;

  String get displayLabel =>
      multiplier > 1 ? '$name (×$multiplier)' : name;

  factory LabProjectBoard.fromJson(Map<String, dynamic> json) {
    return LabProjectBoard(
      boardId: firstInt(json, const ['board_id', 'id']) ?? 0,
      projectId: firstInt(json, const ['project_id']) ?? 0,
      name: firstString(json, const ['name', 'board_name']) ?? '',
      code: firstString(json, const ['code']) ?? '',
      multiplier: firstInt(json, const ['multiplier']) ?? 1,
      sequence: firstInt(json, const ['sequence']) ?? 10,
      active: asBool(json['active'], fallback: true),
      note: firstString(json, const ['note']) ?? '',
      hasThumbnail: asBool(json['has_thumbnail']),
      hasIbom: asBool(json['has_ibom']),
      bomCount: firstInt(json, const ['bom_count']) ?? 0,
      ibomSha256: firstString(json, const ['ibom_sha256', 'sha256']) ?? '',
      ibomUpdatedAt:
          firstString(json, const ['ibom_updated_at', 'updated_at']) ?? '',
    );
  }
}

/// Summary of one `lab.project.bom` version.
class LabProjectBomSummary {
  const LabProjectBomSummary({
    required this.bomId,
    required this.projectId,
    this.boardId,
    required this.version,
    this.source = '',
    this.sourceRef = '',
    this.snapshotHash = '',
    this.state = '',
    this.createdByName = '',
    this.confirmedAt = '',
    this.lineCount = 0,
  });

  final int bomId;
  final int projectId;
  final int? boardId;
  final int version;
  final String source;
  final String sourceRef;
  final String snapshotHash;
  final String state;
  final String createdByName;
  final String confirmedAt;
  final int lineCount;

  factory LabProjectBomSummary.fromJson(Map<String, dynamic> json) {
    return LabProjectBomSummary(
      bomId: firstInt(json, const ['bom_id', 'id']) ?? 0,
      projectId: firstInt(json, const ['project_id']) ?? 0,
      boardId: firstInt(json, const ['board_id']),
      version: firstInt(json, const ['version']) ?? 1,
      source: firstString(json, const ['source']) ?? '',
      sourceRef: firstString(json, const ['source_ref']) ?? '',
      snapshotHash: firstString(json, const ['snapshot_hash']) ?? '',
      state: firstString(json, const ['state']) ?? '',
      createdByName: firstString(json, const ['created_by_name']) ?? '',
      confirmedAt: firstString(json, const ['confirmed_at']) ?? '',
      lineCount: firstInt(json, const ['line_count']) ?? 0,
    );
  }
}

/// Full detail payload from `/lab/api/projects/detail`.
class LabProjectDetail {
  const LabProjectDetail({
    required this.project,
    required this.boards,
    this.latestBom,
    this.bomVersions = const <LabProjectBomSummary>[],
    this.requisitionsTotal = 0,
  });

  final LabProject project;
  final List<LabProjectBoard> boards;
  final LabProjectBomSummary? latestBom;
  final List<LabProjectBomSummary> bomVersions;
  final int requisitionsTotal;

  factory LabProjectDetail.fromJson(Map<String, dynamic> json) {
    final projectMap = asMap(json['project']);
    final reqSummary = asMap(json['requisitions_summary']);
    final latestMap = asMap(json['latest_bom']);
    return LabProjectDetail(
      project: LabProject.fromJson(projectMap.isEmpty ? json : projectMap),
      boards: asMapList(json['boards'])
          .map(LabProjectBoard.fromJson)
          .where((b) => b.boardId > 0)
          .toList(),
      latestBom: latestMap.isEmpty
          ? null
          : LabProjectBomSummary.fromJson(latestMap),
      bomVersions: asMapList(json['bom_versions'])
          .map(LabProjectBomSummary.fromJson)
          .toList(),
      requisitionsTotal: firstInt(reqSummary, const ['total']) ?? 0,
    );
  }
}

/// One physical bag allocated to an outstanding project occupancy row.
class LabOccupancyBag {
  const LabOccupancyBag({
    this.issueLineId,
    this.bagId,
    required this.traceCode,
    required this.quantity,
  });

  final int? issueLineId;
  final int? bagId;
  final String traceCode;
  final double quantity;

  factory LabOccupancyBag.fromJson(Map<String, dynamic> json) {
    return LabOccupancyBag(
      issueLineId: firstInt(json, const ['issue_line_id']),
      bagId: firstInt(json, const ['bag_id']),
      traceCode: firstString(json, const ['trace_code', 'code']) ?? '',
      quantity: firstDouble(json, const ['quantity', 'qty']) ?? 0.0,
    );
  }
}

/// One material row in `/lab/api/projects/occupancy`.
class LabProjectOccupancyItem {
  const LabProjectOccupancyItem({
    this.productTemplateId,
    required this.itemKey,
    required this.name,
    this.sn = '',
    this.catalogCode = '',
    required this.outstandingQuantity,
    this.bags = const <LabOccupancyBag>[],
  });

  final int? productTemplateId;
  final String itemKey;
  final String name;
  final String sn;
  final String catalogCode;
  final double outstandingQuantity;
  final List<LabOccupancyBag> bags;

  factory LabProjectOccupancyItem.fromJson(Map<String, dynamic> json) {
    return LabProjectOccupancyItem(
      productTemplateId: firstInt(json, const ['product_template_id']),
      itemKey: firstString(json, const ['item_key']) ?? '',
      name: firstString(json, const ['name']) ?? '',
      sn: firstString(json, const ['sn']) ?? '',
      catalogCode: firstString(json, const ['catalog_code']) ?? '',
      outstandingQuantity:
          firstDouble(json, const ['outstanding_quantity']) ?? 0.0,
      bags: asMapList(json['bags']).map(LabOccupancyBag.fromJson).toList(),
    );
  }
}

class LabProjectOccupancy {
  const LabProjectOccupancy({
    required this.projectId,
    required this.projectName,
    required this.plannedSets,
    required this.items,
    required this.totalOutstanding,
  });

  final int projectId;
  final String projectName;
  final int plannedSets;
  final List<LabProjectOccupancyItem> items;
  final double totalOutstanding;

  static const LabProjectOccupancy empty = LabProjectOccupancy(
    projectId: 0,
    projectName: '',
    plannedSets: 0,
    items: <LabProjectOccupancyItem>[],
    totalOutstanding: 0,
  );

  factory LabProjectOccupancy.fromJson(Map<String, dynamic> json) {
    return LabProjectOccupancy(
      projectId: firstInt(json, const ['project_id']) ?? 0,
      projectName: firstString(json, const ['project_name']) ?? '',
      plannedSets: firstInt(json, const ['planned_sets']) ?? 0,
      items: asMapList(json['items'])
          .map(LabProjectOccupancyItem.fromJson)
          .toList(),
      totalOutstanding:
          firstDouble(json, const ['total_outstanding']) ?? 0.0,
    );
  }
}

/// Four BOM readiness buckets returned by `/lab/api/projects/shortage`.
enum BomBucket {
  stocked('stocked', '库存充足'),
  alternateSatisfied('alternate_satisfied', '替代满足'),
  shortage('shortage', '缺料'),
  selfSupplied('self_supplied', '需另购');

  const BomBucket(this.wireValue, this.label);

  final String wireValue;
  final String label;

  static BomBucket parse(
    Object? raw, {
    bool isSelfSupplied = false,
    double shortageQuantity = 0.0,
  }) {
    final text = (asString(raw) ?? '').toLowerCase().trim();
    switch (text) {
      case 'stocked':
        return BomBucket.stocked;
      case 'alternate_satisfied':
        return BomBucket.alternateSatisfied;
      case 'shortage':
        return BomBucket.shortage;
      case 'self_supplied':
        return BomBucket.selfSupplied;
      default:
        if (isSelfSupplied) return BomBucket.selfSupplied;
        if (shortageQuantity > 0) return BomBucket.shortage;
        return BomBucket.stocked;
    }
  }
}

String _alternateSourceLabel(String source) {
  switch (source.toLowerCase().trim()) {
    case 'equivalent':
      return '等效件';
    case 'value_match':
      return '阻容值匹配';
    case 'manual':
      return '手动绑定';
    default:
      return source.isEmpty ? '替代料' : source;
  }
}

/// One bound alternate part on a BOM line.
class BomAlternate {
  const BomAlternate({
    required this.lcscCode,
    this.source = 'manual',
    this.note = '',
  });

  final String lcscCode;
  final String source;
  final String note;

  String get sourceLabel => _alternateSourceLabel(source);
  String get itemKey => lcscCode.isNotEmpty ? 'lcsc:$lcscCode' : '';

  factory BomAlternate.fromJson(Map<String, dynamic> json) {
    final code =
        (firstString(json, const ['lcsc_code', 'catalog_code']) ?? '')
            .trim()
            .toUpperCase();
    return BomAlternate(
      lcscCode: code,
      source: firstString(json, const ['source']) ?? 'manual',
      note: firstString(json, const ['note']) ?? '',
    );
  }
}

/// Alternate part actually consumed to satisfy a BOM line's gap.
class BomAlternateUsed {
  const BomAlternateUsed({
    required this.lcscCode,
    this.source = 'manual',
    this.usedQuantity = 0.0,
    this.availableQuantity = 0.0,
    this.note = '',
  });

  final String lcscCode;
  final String source;
  final double usedQuantity;
  final double availableQuantity;
  final String note;

  String get sourceLabel => _alternateSourceLabel(source);
  String get itemKey => lcscCode.isNotEmpty ? 'lcsc:$lcscCode' : '';

  factory BomAlternateUsed.fromJson(Map<String, dynamic> json) {
    final code =
        (firstString(json, const ['lcsc_code', 'catalog_code']) ?? '')
            .trim()
            .toUpperCase();
    return BomAlternateUsed(
      lcscCode: code,
      source: firstString(json, const ['source']) ?? 'manual',
      usedQuantity:
          firstDouble(json, const ['used_quantity', 'used_qty']) ?? 0.0,
      availableQuantity:
          firstDouble(json, const ['available_quantity', 'available_qty']) ??
          0.0,
      note: firstString(json, const ['note']) ?? '',
    );
  }
}

/// Aggregate line counts across the 4 BOM buckets.
class BomBucketCounts {
  const BomBucketCounts({
    this.stocked = 0,
    this.alternateSatisfied = 0,
    this.shortage = 0,
    this.selfSupplied = 0,
  });

  final int stocked;
  final int alternateSatisfied;
  final int shortage;
  final int selfSupplied;

  int get total => stocked + alternateSatisfied + shortage + selfSupplied;

  int countFor(BomBucket bucket) {
    switch (bucket) {
      case BomBucket.stocked:
        return stocked;
      case BomBucket.alternateSatisfied:
        return alternateSatisfied;
      case BomBucket.shortage:
        return shortage;
      case BomBucket.selfSupplied:
        return selfSupplied;
    }
  }

  static const BomBucketCounts zero = BomBucketCounts();

  factory BomBucketCounts.fromItems(List<LabProjectShortageItem> items) {
    var stocked = 0;
    var alt = 0;
    var shortage = 0;
    var selfSup = 0;
    for (final item in items) {
      switch (item.bucket) {
        case BomBucket.stocked:
          stocked++;
          break;
        case BomBucket.alternateSatisfied:
          alt++;
          break;
        case BomBucket.shortage:
          shortage++;
          break;
        case BomBucket.selfSupplied:
          selfSup++;
          break;
      }
    }
    return BomBucketCounts(
      stocked: stocked,
      alternateSatisfied: alt,
      shortage: shortage,
      selfSupplied: selfSup,
    );
  }

  factory BomBucketCounts.fromJson(
    Map<String, dynamic> json,
    List<LabProjectShortageItem> fallbackItems,
  ) {
    if (json.isEmpty) return BomBucketCounts.fromItems(fallbackItems);
    return BomBucketCounts(
      stocked: (asInt(json['stocked']) ?? 0).clamp(0, 1 << 30),
      alternateSatisfied:
          (asInt(json['alternate_satisfied']) ?? 0).clamp(0, 1 << 30),
      shortage: (asInt(json['shortage']) ?? 0).clamp(0, 1 << 30),
      selfSupplied: (asInt(json['self_supplied']) ?? 0).clamp(0, 1 << 30),
    );
  }
}

/// One material row in `/lab/api/projects/shortage`.
class LabProjectShortageItem {
  const LabProjectShortageItem({
    this.bomLineId,
    this.productTemplateId,
    required this.itemKey,
    this.catalogCode = '',
    required this.name,
    this.sn = '',
    required this.requiredQuantity,
    required this.issuedQuantity,
    required this.shortageQuantity,
    this.availableQuantity,
    this.warehouseShortageQuantity,
    this.isSelfSupplied = false,
    this.alternates = const <BomAlternate>[],
    this.bucket = BomBucket.stocked,
    this.alternateUsed,
  });

  final int? bomLineId;
  final int? productTemplateId;
  final String itemKey;
  final String catalogCode;
  final String name;
  final String sn;
  final double requiredQuantity;
  final double issuedQuantity;
  final double shortageQuantity;
  final double? availableQuantity;
  final double? warehouseShortageQuantity;
  final bool isSelfSupplied;
  final List<BomAlternate> alternates;
  final BomBucket bucket;
  final BomAlternateUsed? alternateUsed;

  double get effectiveWarehouseShortage =>
      warehouseShortageQuantity ?? shortageQuantity;

  factory LabProjectShortageItem.fromJson(Map<String, dynamic> json) {
    final itemKey = firstString(json, const ['item_key']) ?? '';
    var catalogCode =
        (firstString(json, const ['catalog_code', 'lcsc_code']) ?? '')
            .trim()
            .toUpperCase();
    if (catalogCode.isEmpty && itemKey.toLowerCase().startsWith('lcsc:')) {
      catalogCode = itemKey.substring(5).trim().toUpperCase();
    }
    final shortageQty =
        firstDouble(json, const ['shortage_quantity', 'shortage_qty']) ?? 0.0;
    final isSelfSupplied = asBool(json['is_self_supplied']);
    final altUsedMap = asMap(json['alternate_used']);
    return LabProjectShortageItem(
      bomLineId: firstInt(json, const ['bom_line_id']),
      productTemplateId: firstInt(json, const ['product_template_id']),
      itemKey: itemKey,
      catalogCode: catalogCode,
      name: firstString(json, const ['name']) ?? '',
      sn: firstString(json, const ['sn']) ?? '',
      requiredQuantity:
          firstDouble(json, const ['required_quantity', 'required_qty']) ?? 0.0,
      issuedQuantity:
          firstDouble(json, const ['issued_quantity', 'occupied_quantity']) ??
          0.0,
      shortageQuantity: shortageQty,
      availableQuantity: firstDouble(json, const [
        'available_quantity',
        'available_qty',
      ]),
      warehouseShortageQuantity: firstDouble(json, const [
        'warehouse_shortage_quantity',
      ]),
      isSelfSupplied: isSelfSupplied,
      alternates: asMapList(json['alternates'])
          .map(BomAlternate.fromJson)
          .where((a) => a.lcscCode.isNotEmpty)
          .toList(growable: false),
      bucket: BomBucket.parse(
        json['bucket'],
        isSelfSupplied: isSelfSupplied,
        shortageQuantity: shortageQty,
      ),
      alternateUsed: altUsedMap.isEmpty
          ? null
          : BomAlternateUsed.fromJson(altUsedMap),
    );
  }
}

class LabProjectShortage {
  const LabProjectShortage({
    required this.projectId,
    required this.projectName,
    required this.plannedSets,
    required this.missingBomBoards,
    required this.items,
    required this.totalShortage,
    this.warehouseShortageTotal,
    this.bucketCounts = BomBucketCounts.zero,
    this.readinessDenominator,
    this.readinessSatisfied,
    this.readinessRatio,
    this.hasBucketMetadata = false,
  });

  final int projectId;
  final String projectName;
  final int plannedSets;
  final List<String> missingBomBoards;
  final List<LabProjectShortageItem> items;
  final double totalShortage;
  final double? warehouseShortageTotal;
  final BomBucketCounts bucketCounts;
  final int? readinessDenominator;
  final int? readinessSatisfied;
  final double? readinessRatio;
  final bool hasBucketMetadata;

  double get effectiveWarehouseShortage =>
      warehouseShortageTotal ?? totalShortage;

  String get readinessDisplay {
    final ratio = readinessRatio;
    if (ratio == null) return '—';
    return '${(ratio.clamp(0.0, 1.0) * 100).round()}%';
  }

  static const LabProjectShortage empty = LabProjectShortage(
    projectId: 0,
    projectName: '',
    plannedSets: 0,
    missingBomBoards: <String>[],
    items: <LabProjectShortageItem>[],
    totalShortage: 0,
    bucketCounts: BomBucketCounts.zero,
  );

  factory LabProjectShortage.fromJson(Map<String, dynamic> json) {
    final rawItems = asMapList(json['items']);
    final items = rawItems
        .map(LabProjectShortageItem.fromJson)
        .toList(growable: false);
    final rawCounts = asMap(json['bucket_counts']);
    final hasBucketMetadata =
        rawCounts.isNotEmpty ||
        json.containsKey('readiness_ratio') ||
        rawItems.any(
          (row) =>
              row.containsKey('bucket') ||
              row.containsKey('is_self_supplied') ||
              row.containsKey('alternates') ||
              row.containsKey('alternate_used'),
        );
    final bucketCounts = BomBucketCounts.fromJson(rawCounts, items);
    final denom =
        asInt(json['readiness_denominator']) ??
        (bucketCounts.stocked +
            bucketCounts.alternateSatisfied +
            bucketCounts.shortage);
    final satisfied =
        asInt(json['readiness_satisfied']) ??
        (bucketCounts.stocked + bucketCounts.alternateSatisfied);
    double? ratio = json['readiness_ratio'] == null
        ? null
        : asDouble(json['readiness_ratio']);
    if (ratio == null && items.isNotEmpty) {
      if (denom > 0) {
        ratio = satisfied / denom;
      } else if (bucketCounts.selfSupplied > 0) {
        ratio = 1.0;
      }
    }
    return LabProjectShortage(
      projectId: firstInt(json, const ['project_id']) ?? 0,
      projectName: firstString(json, const ['project_name']) ?? '',
      plannedSets: firstInt(json, const ['planned_sets']) ?? 0,
      missingBomBoards: asStringList(json['missing_bom_boards']),
      items: items,
      totalShortage: firstDouble(json, const ['total_shortage']) ?? 0.0,
      warehouseShortageTotal: firstDouble(json, const [
        'warehouse_shortage_total',
      ]),
      bucketCounts: bucketCounts,
      readinessDenominator: denom,
      readinessSatisfied: satisfied,
      readinessRatio: ratio?.clamp(0.0, 1.0),
      hasBucketMetadata: hasBucketMetadata,
    );
  }
}

/// Read-only engineering asset entry from `/lab/api/projects/assets/list`.
class LabProjectAsset {
  const LabProjectAsset({
    required this.assetId,
    required this.projectId,
    this.boardId,
    required this.name,
    required this.kind,
    this.mimetype = '',
    this.size = 0,
    this.source = '',
    this.uploadedByName = '',
    this.createDate = '',
    this.note = '',
  });

  final int assetId;
  final int projectId;
  final int? boardId;
  final String name;
  final String kind;
  final String mimetype;
  final int size;
  final String source;
  final String uploadedByName;
  final String createDate;
  final String note;

  String get kindLabel {
    switch (kind) {
      case 'schematic':
        return '原理图';
      case 'pcb':
        return 'PCB';
      case 'gerber':
        return 'Gerber';
      case 'bom':
        return 'BOM';
      case 'datasheet':
        return '数据手册';
      case 'photo':
        return '图片';
      default:
        return kind.isEmpty ? '资料' : kind;
    }
  }

  String get sizeLabel {
    if (size <= 0) return '';
    if (size < 1024) return '$size B';
    if (size < 1024 * 1024) return '${(size / 1024).toStringAsFixed(1)} KB';
    return '${(size / (1024 * 1024)).toStringAsFixed(2)} MB';
  }

  factory LabProjectAsset.fromJson(Map<String, dynamic> json) {
    return LabProjectAsset(
      assetId: firstInt(json, const ['asset_id', 'id']) ?? 0,
      projectId: firstInt(json, const ['project_id']) ?? 0,
      boardId: firstInt(json, const ['board_id']),
      name: firstString(json, const ['name', 'filename', 'title']) ?? '',
      kind: firstString(json, const ['kind']) ?? '',
      mimetype: firstString(json, const ['mimetype']) ?? '',
      size: firstInt(json, const ['size']) ?? 0,
      source: firstString(json, const ['source']) ?? '',
      uploadedByName: firstString(json, const ['uploaded_by_name']) ?? '',
      createDate: firstString(json, const ['create_date', 'created_at']) ?? '',
      note: firstString(json, const ['note']) ?? '',
    );
  }
}
