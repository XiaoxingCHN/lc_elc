import 'detail_models.dart';
import 'identity.dart';
import 'json_read.dart';

/// A selectable 领用人.
///
/// The user's final decision: the borrower MUST be an existing system account
/// (`res.users`), never a free-text name. The server returns the accounts the
/// current operator is allowed to choose from; the client never invents one and
/// never substitutes a typed name.
class Borrower {
  const Borrower({
    required this.id,
    required this.name,
    required this.login,
    required this.isSelf,
    required this.active,
    this.raw = const <String, dynamic>{},
  });

  final int id;
  final String name;
  final String login;

  /// The server marked this entry as the signed-in operator.
  final bool isSelf;

  final bool active;
  final Map<String, dynamic> raw;

  String get display {
    if (name.isNotEmpty && login.isNotEmpty && name != login)
      return '$name ($login)';
    if (name.isNotEmpty) return name;
    if (login.isNotEmpty) return login;
    return '#$id';
  }

  factory Borrower.fromJson(Map<String, dynamic> json) {
    return Borrower(
      id: firstInt(json, const ['id', 'user_id', 'res_id', 'borrower_id']) ?? 0,
      name:
          firstString(json, const ['name', 'display_name', 'borrower_name']) ??
          '',
      login: firstString(json, const ['login', 'email', 'user_login']) ?? '',
      isSelf:
          firstBool(json, const [
            'is_self',
            'self',
            'is_me',
            'is_current_user',
          ]) ??
          false,
      active: firstBool(json, const ['active', 'is_active']) ?? true,
      raw: json,
    );
  }
}

/// Server-side permission flags of the signed-in operator.
///
/// Missing flags default to the SAFE value: without an explicit
/// "may issue for other people" the picker stays locked to the operator's own
/// account, so a client that cannot read the flag can never impersonate anyone.
class InventoryPermissions {
  const InventoryPermissions({
    required this.canIssueForOthers,
    required this.canReceipt,
    required this.canIssue,
    required this.canReturn,
    required this.canCreateLocation,
    required this.canPrintLabels,
    required this.selfBorrowerId,
    required this.uid,
    required this.known,
    this.raw = const <String, dynamic>{},
  });

  /// May this operator issue material to somebody else?
  final bool canIssueForOthers;

  /// True when the server confirmed this operator has inventory manager rights
  /// (`is_manager` / `can_manage` / `can_issue_for_others`).
  bool get isManager => known && canIssueForOthers;

  /// Alias for [isManager] used across warehouse management controls.
  bool get canManage => isManager;

  final bool canReceipt;
  final bool canIssue;
  final bool canReturn;
  final bool canCreateLocation;
  final bool canPrintLabels;

  /// Explicit "this is my own borrower account" id, when the server sends one.
  final int? selfBorrowerId;

  /// Authenticated user id the server reports (used to find the self account).
  final int? uid;

  /// True when the server actually returned a non-empty permission payload.
  ///
  /// The UI uses this to explain a locked picker ("服务端未返回代领权限") instead of
  /// silently pretending the operator is unrestricted.
  final bool known;

  final Map<String, dynamic> raw;

  static const InventoryPermissions unknown = InventoryPermissions(
    canIssueForOthers: false,
    canReceipt: false,
    canIssue: false,
    canReturn: false,
    canCreateLocation: false,
    canPrintLabels: false,
    selfBorrowerId: null,
    uid: null,
    known: false,
  );

  factory InventoryPermissions.fromJson(Object? value) {
    if (value is! Map) return unknown;
    final json = asMap(value);
    if (json.isEmpty) return unknown;

    // Permissions may arrive flat or nested under one of these keys.
    final merged = <String, dynamic>{...json};
    for (final key in const ['permissions', 'rights', 'acl', 'flags']) {
      final nested = json[key];
      if (nested is Map) {
        asMap(nested)
            .forEach((name, item) => merged.putIfAbsent(name, () => item));
      }
    }

    bool flag(List<String> keys) {
      for (final key in keys) {
        final value = merged[key];
        if (value is bool) return value;
        if (value is num) return value != 0;
        if (value is String) return asBool(value);
      }
      return false;
    }

    final manage = flag(const [
      'can_issue_for_others',
      'issue_for_others',
      'can_issue_as_other',
      'can_issue_for_other_user',
      'inventory_manager',
      'is_inventory_manager',
      'manage_inventory',
      'can_manage_inventory',
      'can_manage',
      'is_manager',
    ]);

    return InventoryPermissions(
      canIssueForOthers: manage,
      canReceipt:
          flag(const ['can_receipt', 'receipt', 'can_receive']) || manage,
      canIssue: flag(const ['can_issue', 'issue']) || manage,
      canReturn: flag(const ['can_return', 'return']) || manage,
      // The Odoo addon reports `can_manage_locations` (create + rename + move +
      // deactivate). Older hosts only sent `can_create_location`.
      canCreateLocation:
          flag(const [
            'can_manage_locations',
            'can_create_location',
            'location_create',
          ]) ||
          manage,
      canPrintLabels:
          flag(const ['can_print_labels', 'labels', 'can_print']) || manage,
      selfBorrowerId: firstInt(merged, const [
        'self_borrower_id',
        'own_borrower_id',
        'borrower_id',
        'own_user_id',
      ]),
      uid: firstInt(merged, const ['uid', 'user_id', 'current_uid']),
      known: true,
      raw: json,
    );
  }
}

/// `/lab/api/inventory/bootstrap`: everything a write flow needs up front.
class InventoryBootstrap {
  const InventoryBootstrap({
    required this.locations,
    required this.borrowers,
    required this.permissions,
    required this.inventoryRevision,
    this.raw = const <String, dynamic>{},
  });

  final List<LabStockLocation> locations;

  /// The system accounts the operator may pick as 领用人.
  final List<Borrower> borrowers;

  final InventoryPermissions permissions;
  final String inventoryRevision;
  final Map<String, dynamic> raw;

  bool get canIssueForOthers => permissions.canIssueForOthers;

  /// The borrower entry that stands for the signed-in operator, or `null`.
  ///
  /// Resolution order: the server's own `is_self` marker, then the permission's
  /// explicit self id, then a match against the authenticated uid. No guess is
  /// made from a name.
  Borrower? selfBorrower({int? currentUid}) {
    for (final borrower in borrowers) {
      if (borrower.isSelf) return borrower;
    }
    final explicit = permissions.selfBorrowerId;
    if (explicit != null) {
      for (final borrower in borrowers) {
        if (borrower.id == explicit) return borrower;
      }
    }
    final uid = currentUid ?? permissions.uid;
    if (uid != null) {
      for (final borrower in borrowers) {
        if (borrower.id == uid) return borrower;
      }
    }
    return null;
  }

  /// The accounts the operator is allowed to select right now.
  ///
  /// An ordinary operator gets exactly their own account (self-service issue is
  /// self-only, by the user's explicit rule). An inventory manager gets the full
  /// server-authorised list. The operator is always recorded separately by the
  /// server from the authenticated session, so being able to pick somebody else
  /// never lets the client claim to be that person.
  List<Borrower> selectableBorrowers({int? currentUid}) {
    final active = borrowers.where((borrower) => borrower.active).toList();
    if (canIssueForOthers) return active;
    final self = selfBorrower(currentUid: currentUid);
    if (self == null) return const <Borrower>[];
    return <Borrower>[self];
  }

  LabStockLocation? locationById(int? id) {
    if (id == null) return null;
    for (final location in locations) {
      if (location.id == id) return location;
    }
    return null;
  }

  static const InventoryBootstrap empty = InventoryBootstrap(
    locations: <LabStockLocation>[],
    borrowers: <Borrower>[],
    permissions: InventoryPermissions.unknown,
    inventoryRevision: '',
  );

  factory InventoryBootstrap.fromJson(Map<String, dynamic> json) {
    return InventoryBootstrap(
      locations: asMapList(json['locations'])
          .map(LabStockLocation.fromJson)
          .toList(),
      borrowers: asMapList(json['borrowers'])
          .map(Borrower.fromJson)
          .where((borrower) => borrower.id > 0)
          .toList(),
      permissions: InventoryPermissions.fromJson(json['permissions']),
      inventoryRevision: firstString(json, const ['inventory_revision']) ?? '',
      raw: json,
    );
  }
}

/// Server-computed object capabilities for a scanned bag/material.
class ScanCapabilities {
  const ScanCapabilities({
    required this.canView,
    required this.canIssue,
    required this.canReturn,
    required this.canIssueForOthers,
    required this.canManageBag,
    required this.known,
  });

  final bool canView;
  final bool canIssue;
  final bool canReturn;
  final bool canIssueForOthers;
  final bool canManageBag;
  final bool known;

  static const ScanCapabilities unknown = ScanCapabilities(
    canView: true,
    canIssue: false,
    canReturn: false,
    canIssueForOthers: false,
    canManageBag: false,
    known: false,
  );

  factory ScanCapabilities.fromJson(Object? value) {
    if (value is! Map) return unknown;
    final json = asMap(value);
    if (json.isEmpty) return unknown;
    return ScanCapabilities(
      canView: asBool(json['can_view'], fallback: true),
      canIssue: asBool(json['can_issue']),
      canReturn: asBool(json['can_return']),
      canIssueForOthers: asBool(json['can_issue_for_others']),
      canManageBag: asBool(json['can_manage_bag']),
      known: true,
    );
  }
}

/// Why the server disabled an action on a scanned object.
class ScanCapabilityReason {
  const ScanCapabilityReason({required this.code, required this.message});

  final String code;
  final String message;

  String get display => message.isNotEmpty ? message : code;

  static ScanCapabilityReason? parse(Object? value) {
    if (value == null || value == false) return null;
    if (value is Map) {
      final json = asMap(value);
      final code = firstString(json, const ['code', 'reason_code']) ?? '';
      final message =
          firstString(json, const ['message', 'label', 'reason', 'text']) ?? '';
      if (code.isEmpty && message.isEmpty) return null;
      return ScanCapabilityReason(code: code, message: message);
    }
    final text = asString(value);
    if (text == null) return null;
    return ScanCapabilityReason(code: '', message: text);
  }
}

/// One project that currently has outstanding material for a scan result.
class ScanProjectRef {
  const ScanProjectRef({required this.projectId, required this.name});

  final int projectId;
  final String name;

  String get display => name.isNotEmpty ? name : '#$projectId';

  factory ScanProjectRef.fromJson(Map<String, dynamic> json) {
    return ScanProjectRef(
      projectId: firstInt(json, const ['project_id', 'id']) ?? 0,
      name: firstString(json, const ['name', 'project_name']) ?? '',
    );
  }
}

/// One unreturned issue line embedded in `resolve_code`.
class ScanOutstandingIssue {
  const ScanOutstandingIssue({required this.issue, required this.line});

  final IssueRecord issue;
  final IssueLineRecord line;

  int? get issueLineId => line.id;
  int? get bagId => line.bagId;
  String get traceCode => line.bagTrace;
  String get borrowerName => issue.borrowerName;
  String get project => issue.project;
  double get outstanding => line.outstanding;
  double get quantity => line.quantity ?? 0;
  double get returnedQuantity => line.returnedQuantity ?? 0;
  DateTime? get issuedAt => issue.issuedAt;

  factory ScanOutstandingIssue.fromJson(Map<String, dynamic> json) {
    final line = IssueLineRecord.fromJson(json);
    return ScanOutstandingIssue(
      issue: IssueRecord.fromFlatLine(json, line),
      line: line,
    );
  }
}

/// Normalized `detail` block returned by V5 `resolve_code`.
///
/// Older servers omit it; every field defaults safely so legacy scans still
/// render from the top-level `bag`/`location`/`item_key` fields.
class ScanEntityDetail {
  const ScanEntityDetail({
    required this.entityType,
    required this.bagId,
    required this.traceCode,
    required this.productTemplateId,
    required this.productId,
    required this.itemKey,
    required this.sn,
    required this.name,
    required this.catalogCode,
    required this.mpn,
    required this.packageName,
    required this.onHandQuantity,
    required this.availableQuantity,
    required this.reservedQuantity,
    required this.location,
    required this.bagCount,
    required this.uniqueBag,
    required this.bagsTotal,
    required this.bagsHasMore,
    required this.bagsNextCursor,
    required this.candidates,
    required this.projects,
    required this.projectsHasMore,
    required this.outstandingIssues,
    required this.outstandingTotal,
    required this.outstandingHasMore,
    required this.outstandingNextCursor,
    this.raw = const <String, dynamic>{},
  });

  final String entityType;
  final int? bagId;
  final String traceCode;
  final int? productTemplateId;
  final int? productId;
  final String itemKey;
  final String sn;
  final String name;
  final String catalogCode;
  final String mpn;
  final String packageName;
  final double? onHandQuantity;
  final double? availableQuantity;
  final double? reservedQuantity;
  final LabStockLocation? location;
  final int bagCount;
  final LabBag? uniqueBag;
  final int bagsTotal;
  final bool bagsHasMore;
  final String? bagsNextCursor;
  final List<LabMaterial> candidates;
  final List<ScanProjectRef> projects;
  final bool projectsHasMore;
  final List<ScanOutstandingIssue> outstandingIssues;
  final int outstandingTotal;
  final bool outstandingHasMore;
  final String? outstandingNextCursor;
  final Map<String, dynamic> raw;

  factory ScanEntityDetail.fromJson(Map<String, dynamic> json) {
    final locationJson = asMap(json['location']);
    final uniqueBagJson = asMap(json['unique_bag']);
    return ScanEntityDetail(
      entityType:
          firstString(json, const ['entity_type', 'type', 'kind']) ?? '',
      bagId: firstInt(json, const ['bag_id']),
      traceCode: firstString(json, const ['trace_code', 'code']) ?? '',
      productTemplateId: firstInt(json, const [
        'product_template_id',
        'template_id',
      ]),
      productId: firstInt(json, const ['product_id']),
      itemKey: deriveItemKey(json) ?? '',
      sn: firstString(json, const ['sn', 'sn_code', 'lab_sn']) ?? '',
      name: firstString(json, const ['name', 'item_name']) ?? '',
      catalogCode: firstString(json, const ['catalog_code', 'lcsc_code']) ?? '',
      mpn: firstString(json, const ['mpn', 'manufacturer_part']) ?? '',
      packageName: firstString(json, const ['package', 'footprint']) ?? '',
      onHandQuantity: firstDouble(json, const [
        'on_hand_quantity',
        'quantity',
        'on_hand',
      ]),
      availableQuantity: firstDouble(json, const [
        'available_quantity',
        'available',
      ]),
      reservedQuantity: firstDouble(json, const [
        'reserved_quantity',
        'reserved',
      ]),
      location: locationJson.isEmpty
          ? null
          : LabStockLocation.fromJson(locationJson),
      bagCount: firstInt(json, const ['bag_count', 'bags_total']) ?? 0,
      uniqueBag: uniqueBagJson.isEmpty ? null : LabBag.fromJson(uniqueBagJson),
      bagsTotal: firstInt(json, const ['bags_total']) ?? 0,
      bagsHasMore: asBool(json['bags_has_more']),
      bagsNextCursor: firstString(json, const ['bags_next_cursor']),
      candidates: LabMaterial.listFrom(json['candidates']),
      projects: asMapList(json['projects'])
          .map(ScanProjectRef.fromJson)
          .where((project) => project.projectId > 0)
          .toList(growable: false),
      projectsHasMore: asBool(json['projects_has_more']),
      outstandingIssues: asMapList(json['outstanding_issues'])
          .map(ScanOutstandingIssue.fromJson)
          .where((row) => row.line.hasId && row.outstanding > 0)
          .toList(growable: false),
      outstandingTotal: firstInt(json, const ['outstanding_total']) ?? 0,
      outstandingHasMore: asBool(json['outstanding_issues_has_more']),
      outstandingNextCursor: firstString(json, const [
        'outstanding_issues_next_cursor',
      ]),
      raw: json,
    );
  }
}

/// Result of `/lab/api/inventory/resolve_code`.
///
/// The same entry point accepts a本系统 trace code (`LABB:`), a location code
/// (`LABL:`), and the original LCSC bag payload that the supplier printed.
class ResolvedCode {
  const ResolvedCode({
    required this.raw,
    required this.kind,
    required this.itemKey,
    required this.bag,
    required this.location,
    required this.supplierMetadata,
    this.productTemplateId,
    this.sn,
    this.materials = const <LabMaterial>[],
    this.candidates = const <LabMaterial>[],
    this.bags = const <LabBag>[],
    this.material = const <String, dynamic>{},
    this.normalized = '',
    this.detail,
    this.capabilities,
    this.capabilityReasons = const <String, ScanCapabilityReason>{},
    this.ambiguousMaterial = false,
    this.rawJson = const <String, dynamic>{},
  });

  static const String kindBag = 'bag';
  static const String kindLocation = 'location';
  static const String kindSn = 'sn';
  static const String kindLcsc = 'lcsc';
  static const String kindJlc = 'jlc';
  static const String kindSupplier = 'supplier';
  static const String kindCatalog = 'catalog';
  static const String kindUnknown = 'unknown';

  /// The exact text the operator scanned / typed / pasted.
  final String raw;

  /// One of [kindBag], [kindLocation], [kindSn], [kindLcsc], [kindJlc],
  /// [kindSupplier], [kindCatalog], [kindUnknown].
  final String kind;

  final String itemKey;
  final LabBag? bag;
  final LabStockLocation? location;
  final Map<String, dynamic> supplierMetadata;

  /// The EXACT local archive the scanned code belongs to, when the server
  /// reports it (an SN scan or an existing bag).
  ///
  /// Root's rule: a scan that identifies an SN keeps that archive, so a receipt
  /// can never be mis-bound to another archive of the same C code.
  final int? productTemplateId;

  /// SN carried by the scanned code, when there is one.
  final String? sn;

  /// Candidate archives the server offered when a choice is required.
  final List<LabMaterial> materials;

  /// Explicit C-code candidates (same archives as [materials] on this route).
  final List<LabMaterial> candidates;

  /// Positive-stock bags returned for a material / SN scan (when available).
  final List<LabBag> bags;

  /// Top-level material summary from older and new servers.
  final Map<String, dynamic> material;

  /// Server-normalized code (without LABB:/LABL: prefixes where applicable).
  final String normalized;

  /// V5 normalized detail. Null on older servers.
  final ScanEntityDetail? detail;

  /// V5 server-computed object capabilities. Null on older servers.
  final ScanCapabilities? capabilities;

  /// Reasons keyed by `issue` / `return`.
  final Map<String, ScanCapabilityReason> capabilityReasons;

  /// True when a C code matched more than one local archive.
  final bool ambiguousMaterial;

  final Map<String, dynamic> rawJson;

  bool get isBag => kind == kindBag && bag != null;
  bool get isLocation => kind == kindLocation && location != null;
  bool get isSupplier => kind == kindSupplier || kind == kindJlc;
  bool get isCatalog =>
      kind == kindCatalog || kind == kindLcsc || kind == kindSn;
  bool get isMaterialCandidates =>
      detail?.entityType == 'material_candidates' || ambiguousMaterial;
  bool get isMaterial =>
      !isBag &&
      !isLocation &&
      (detail?.entityType == 'material' ||
          material.isNotEmpty ||
          (isSupplier || isCatalog || itemKey.isNotEmpty));

  bool get isUnknown =>
      kind == kindUnknown ||
      (bag == null && location == null && itemKey.isEmpty);

  /// Display name of the scanned object, falling back through legacy fields.
  String get displayName {
    final detailName = detail?.name ?? '';
    if (detailName.isNotEmpty) return detailName;
    final materialName = firstString(material, const [
      'name',
      'item_name',
      'title',
    ]);
    if (materialName != null && materialName.isNotEmpty) return materialName;
    if (bag != null && bag!.itemName.isNotEmpty) return bag!.itemName;
    if (location != null) return location!.display;
    return itemKey;
  }

  String get catalogCode {
    if ((detail?.catalogCode ?? '').isNotEmpty) return detail!.catalogCode;
    final code = firstString(material, const [
      'catalog_code',
      'lcsc_code',
      'lcsc',
    ]);
    if (code != null) return code;
    if (itemKey.startsWith('lcsc:')) return itemKey.substring(5);
    return '';
  }

  String get mpn =>
      detail?.mpn ??
      firstString(material, const ['mpn', 'manufacturer_part']) ??
      '';

  String get packageName =>
      detail?.packageName ??
      firstString(material, const ['package', 'footprint']) ??
      '';

  String get traceCode => detail?.traceCode ?? bag?.traceCode ?? '';

  double? get onHandQuantity =>
      detail?.onHandQuantity ?? bag?.quantity ?? location?.quantity;

  double? get availableQuantity =>
      detail?.availableQuantity ??
      bag?.availableQuantity ??
      bag?.remaining ??
      location?.quantity;

  double? get reservedQuantity => detail?.reservedQuantity;

  LabStockLocation? get effectiveLocation {
    if (detail?.location != null) return detail!.location;
    return location;
  }

  ScanCapabilityReason? get issueReason => capabilityReasons['issue'];
  ScanCapabilityReason? get returnReason => capabilityReasons['return'];

  /// Unique bag for quick issue, if the server identifies exactly one.
  LabBag? get uniqueBag {
    final detailUnique = detail?.uniqueBag;
    if (detailUnique != null && detailUnique.hasId) return detailUnique;
    if (bag != null && bag!.hasId) return bag;
    if (bags.length == 1 && bags.first.hasId) return bags.first;
    return null;
  }

  /// True when a receipt can be built from this scan.
  bool get canReceipt =>
      !isBag && (isSupplier || isCatalog || itemKey.isNotEmpty);

  /// Location implied by the scan (a bag knows where it sits).
  int? get impliedLocationId => bag?.locationId ?? location?.id;

  /// The trace code to store on the receipt, when the scan carried one.
  String? get supplierQr {
    if (bag != null && bag!.traceCode.isNotEmpty) return bag!.labelPayload;
    if (raw.isNotEmpty && !isLocation) return raw;
    return null;
  }

  String get displayKind {
    switch (kind) {
      case kindBag:
        return '追溯袋码';
      case kindLocation:
        return '库位码';
      case kindSn:
        return '物料 SN';
      case kindLcsc:
      case kindCatalog:
        return '器件编码';
      case kindJlc:
      case kindSupplier:
        return '立创来料码';
      default:
        return '未识别';
    }
  }

  factory ResolvedCode.fromJson(String raw, Map<String, dynamic> json) {
    final bagJson = asMap(json['bag']);
    final locationJson = asMap(json['location']);
    final supplier = asMap(json['supplier_metadata']);
    final material = asMap(json['material']);
    final detailJson = asMap(json['detail']);
    final detail = detailJson.isEmpty
        ? null
        : ScanEntityDetail.fromJson(detailJson);

    final bag = bagJson.isEmpty ? null : LabBag.fromJson(bagJson);
    final topLocation = locationJson.isEmpty
        ? null
        : LabStockLocation.fromJson(locationJson);
    final location = topLocation ?? detail?.location;
    final bags = asMapList(json['bags'] ?? detailJson['bags'])
        .map(LabBag.fromJson)
        .toList(growable: false);
    final candidates = LabMaterial.listFrom(
      json['candidates'] ?? detailJson['candidates'],
    );
    final capabilityReasons = <String, ScanCapabilityReason>{};
    final reasonsJson = asMap(json['capability_reasons']);
    for (final entry in reasonsJson.entries) {
      final reason = ScanCapabilityReason.parse(entry.value);
      if (reason != null) capabilityReasons[entry.key] = reason;
    }
    final parsedCapabilities = ScanCapabilities.fromJson(json['capabilities']);
    final capabilities = parsedCapabilities.known ? parsedCapabilities : null;

    var kind = (firstString(json, const ['kind', 'type', 'code_kind']) ?? '')
        .toLowerCase()
        .trim();
    if (kind.isEmpty) {
      if (bag != null) {
        kind = kindBag;
      } else if (location != null) {
        kind = kindLocation;
      } else if (supplier.isNotEmpty) {
        kind = kindSupplier;
      }
    }
    // The server may answer `unknown` while still returning a usable item key.
    final itemKey =
        deriveItemKey(json) ?? detail?.itemKey ?? bag?.itemKey ?? '';
    if (kind == kindUnknown && itemKey.isNotEmpty) {
      kind = kindCatalog;
    }

    return ResolvedCode(
      raw: raw,
      kind: kind.isEmpty ? kindUnknown : kind,
      itemKey: itemKey,
      bag: bag,
      location: location,
      supplierMetadata: supplier,
      // The exact archive is taken from the scan - never derived by "first".
      productTemplateId:
          firstInt(json, const [
            'product_template_id',
            'template_id',
            'lab_template_id',
          ]) ??
          detail?.productTemplateId ??
          bag?.productTemplateId,
      sn:
          firstString(json, const ['sn', 'sn_code', 'lab_sn']) ??
          (detail?.sn.isNotEmpty == true ? detail!.sn : null) ??
          ((bag?.sn ?? '').isNotEmpty ? bag!.sn : null),
      materials: LabMaterial.listFrom(
        json['materials'] ?? json['candidates'] ?? json['archives'],
      ),
      candidates: candidates,
      bags: bags,
      material: material,
      normalized: firstString(json, const ['normalized']) ?? raw,
      detail: detail,
      capabilities: capabilities,
      capabilityReasons: capabilityReasons,
      ambiguousMaterial: asBool(json['ambiguous_material']),
      rawJson: json,
    );
  }

  static ResolvedCode unresolved(String raw) => ResolvedCode(
    raw: raw,
    kind: kindUnknown,
    itemKey: '',
    bag: null,
    location: null,
    supplierMetadata: const <String, dynamic>{},
  );
}

/// `/lab/api/inventory/receipt` result.
class ReceiptResult {
  const ReceiptResult({
    required this.operation,
    required this.bag,
    required this.itemKey,
    required this.labQuantity,
    required this.inventoryRevision,
  });

  final LabOperation? operation;
  final LabBag? bag;
  final String itemKey;

  /// The lab quantity the server reports AFTER this receipt (authoritative).
  final double? labQuantity;

  final String inventoryRevision;

  factory ReceiptResult.fromJson(Map<String, dynamic> json) {
    final operationJson = asMap(json['operation']);
    final bagJson = asMap(json['bag']);
    return ReceiptResult(
      operation: operationJson.isEmpty
          ? null
          : LabOperation.fromJson(operationJson),
      bag: bagJson.isEmpty ? null : LabBag.fromJson(bagJson),
      itemKey: deriveItemKey(json) ?? '',
      labQuantity: firstDouble(json, const [
        'lab_quantity',
        'quantity',
        'on_hand',
      ]),
      inventoryRevision: firstString(json, const ['inventory_revision']) ?? '',
    );
  }
}

/// `/lab/api/inventory/issue` result.
class IssueResult {
  const IssueResult({required this.operation, required this.inventoryRevision});

  final LabOperation? operation;
  final String inventoryRevision;

  factory IssueResult.fromJson(Map<String, dynamic> json) {
    final operationJson = asMap(json['operation']);
    return IssueResult(
      operation: operationJson.isEmpty
          ? null
          : LabOperation.fromJson(operationJson),
      inventoryRevision: firstString(json, const ['inventory_revision']) ?? '',
    );
  }
}

/// `/lab/api/inventory/return` result.
///
/// [outstandingQuantity] is the server's remaining unreturned amount after this
/// return; the UI shows it instead of computing its own balance.
class ReturnResult {
  const ReturnResult({
    required this.operation,
    required this.outstandingQuantity,
    required this.inventoryRevision,
  });

  final LabOperation? operation;
  final double? outstandingQuantity;
  final String inventoryRevision;

  factory ReturnResult.fromJson(Map<String, dynamic> json) {
    final operationJson = asMap(json['operation']);
    return ReturnResult(
      operation: operationJson.isEmpty
          ? null
          : LabOperation.fromJson(operationJson),
      outstandingQuantity: firstDouble(json, const [
        'outstanding_quantity',
        'outstanding',
        'unreturned_quantity',
      ]),
      inventoryRevision: firstString(json, const ['inventory_revision']) ?? '',
    );
  }
}

/// `/lab/api/catalog/create_material` result (a new local archive + its SN).
class CreateMaterialResult {
  const CreateMaterialResult({
    required this.itemKey,
    required this.productTemplateId,
    required this.productId,
    required this.sn,
  });

  final String itemKey;
  final int? productTemplateId;
  final int? productId;

  /// The SN the server generated. The client never invents one.
  final String sn;

  factory CreateMaterialResult.fromJson(Map<String, dynamic> json) {
    return CreateMaterialResult(
      itemKey: deriveItemKey(json) ?? '',
      productTemplateId: firstInt(json, const [
        'product_template_id',
        'template_id',
      ]),
      productId: firstInt(json, const ['product_id']),
      sn: firstString(json, const ['sn', 'sn_code', 'lab_sn']) ?? '',
    );
  }
}

/// `/lab/api/catalog/bind` result.
class BindResult {
  const BindResult({required this.itemKey, required this.productTemplateId});

  final String itemKey;
  final int? productTemplateId;

  factory BindResult.fromJson(Map<String, dynamic> json) {
    return BindResult(
      itemKey: deriveItemKey(json) ?? '',
      productTemplateId: firstInt(json, const [
        'product_template_id',
        'template_id',
      ]),
    );
  }
}
