import 'package:uuid/uuid.dart';

import '../features/unified/models/detail_models.dart';
import '../features/unified/models/catalog_query.dart';
import '../features/unified/models/catalog_supplier.dart';
import '../features/unified/models/inventory.dart';
import '../features/unified/models/json_read.dart';
import '../features/unified/models/labels.dart';
import '../features/unified/models/part_note.dart';
import '../features/unified/models/pending_receipt.dart';
import '../features/unified/models/pick_orders.dart';
import '../features/unified/models/project.dart';
import '../features/unified/models/ibom.dart';
import '../features/unified/models/unified_item.dart';
import '../models/lab_api_exception.dart';

/// One business-endpoint call.
///
/// [OdooClient.callRoute] is the only implementation used in production: it
/// reuses the authenticated `session_id` cookie jar and turns the
/// `{ok, data, error}` envelope into either `data` or a [LabApiException]. This
/// client never opens its own cookie jar and never logs in by itself.
///
/// Tests pass a recording function instead, so every payload assertion runs
/// against the REAL serialisation code without a socket.
typedef LabRouteCall = Future<Map<String, dynamic>> Function(
  String path,
  Map<String, dynamic> params,
);

/// Generates the idempotency key of one write.
///
/// The SAME key must be reused while the operator retries the same submission:
/// that is what makes a retry after a timeout safe (the server de-duplicates
/// `request_key` + payload fingerprint). A new key is issued only for a new
/// submission.
String newRequestKey() => const Uuid().v4();

/// Route paths of `lc_elc/docs/business_api_contract.json`.
///
/// Paths are the contract's own; nothing here invents an endpoint.
class LabApiRoutes {
  const LabApiRoutes._();

  // Catalog (one unified library - there is no second "lab library" endpoint).
  static const String catalogSearch = '/lab/api/catalog/search';
  static const String catalogSupplierSearch =
      '/lab/api/catalog/supplier_search';
  static const String catalogFetch = '/lab/api/catalog/fetch';
  static const String catalogFetchStatus = '/lab/api/catalog/fetch_status';
  static const String catalogDetail = '/lab/api/catalog/detail';
  static const String catalogCategories = '/lab/api/catalog/categories';
  static const String catalogFacets = '/lab/api/catalog/facets';
  static const String catalogBind = '/lab/api/catalog/bind';
  static const String catalogCreateMaterial =
      '/lab/api/catalog/create_material';
  static const String catalogNotesList = '/lab/api/catalog/notes/list';
  static const String catalogNotesCreate = '/lab/api/catalog/notes/create';
  static const String catalogNotesArchive = '/lab/api/catalog/notes/archive';

  // Projects (项目台账与 2D iBOM)
  static const String projectsList = '/lab/api/projects/list';
  static const String projectsDetail = '/lab/api/projects/detail';
  static const String projectsBoards = '/lab/api/projects/boards';
  static const String projectsOccupancy = '/lab/api/projects/occupancy';
  static const String projectsShortage = '/lab/api/projects/shortage';
  static const String projectsAssetsList = '/lab/api/projects/assets/list';
  static const String projectsBoardIbomGet = '/lab/api/projects/board/ibom_get';

  // Inventory / workflow.
  static const String inventoryBootstrap = '/lab/api/inventory/bootstrap';
  static const String inventoryLocations = '/lab/api/inventory/locations';
  static const String inventoryBags = '/lab/api/inventory/bags';
  static const String inventoryLocationCreate =
      '/lab/api/inventory/location_create';
  static const String inventoryLocationUpdate =
      '/lab/api/inventory/location_update';
  static const String inventoryResolveCode = '/lab/api/inventory/resolve_code';
  static const String inventoryReceipt = '/lab/api/inventory/receipt';
  static const String pendingList = '/lab/api/inventory/pending/list';
  static const String pendingCreate = '/lab/api/inventory/pending/create';
  static const String pendingUpdate = '/lab/api/inventory/pending/update';
  static const String pendingResolve = '/lab/api/inventory/pending/resolve';
  static const String pendingConfirm = '/lab/api/inventory/pending/confirm';
  static const String pendingEnter = '/lab/api/inventory/pending/enter';
  static const String inventoryIssue = '/lab/api/inventory/issue';
  static const String inventoryReturn = '/lab/api/inventory/return';
  static const String inventoryIssues = '/lab/api/inventory/issues';
  static const String inventoryHistory = '/lab/api/inventory/history';
  static const String inventoryThresholdSet =
      '/lab/api/inventory/threshold_set';
  static const String inventoryHealthSummary =
      '/lab/api/inventory/health_summary';

  // Shelf picking (a pick order is a SOFT reservation until confirm).
  static const String picksList = '/lab/api/picks/list';
  static const String picksDetail = '/lab/api/picks/detail';
  static const String picksConfirm = '/lab/api/picks/confirm';
  static const String picksCancel = '/lab/api/picks/cancel';

  // Labels (reading this never writes stock).
  static const String labelsPreview = '/lab/api/labels/preview';
}

/// Typed access to every `/lab/api/...` route this client uses.
///
/// Design rules enforced here:
///   * a failure is never returned as data - the transport throws
///     [LabApiException] and it propagates unchanged, so no caller can turn a
///     permission error or a dead session into an empty list;
///   * `limit` is the server's page size (`<= 200`), never `1000`;
///   * pagination is the opaque `cursor`; no OFFSET, no client-side filtering of
///     an already-loaded page;
///   * every write carries a caller-supplied `request_key`.
class LabApiClient {
  LabApiClient({required LabRouteCall call}) : _call = call;

  final LabRouteCall _call;

  /// Largest page the contract allows.
  static const int maxPageSize = 200;

  /// Default page size the UI uses.
  static const int defaultPageSize = 50;

  /// Supplier candidate pages are small: the contract caps them at 20 and the
  /// first release only shows the short first page.
  static const int defaultSupplierLimit = 10;
  static const int maxSupplierLimit = 20;

  /// Drops null values, keeps empty strings/lists (the contract declares them).
  static Map<String, dynamic> _prune(Map<String, dynamic> params) {
    final result = <String, dynamic>{};
    params.forEach((key, value) {
      if (value == null) return;
      result[key] = value;
    });
    return result;
  }

  Future<Map<String, dynamic>> _invoke(
    String path,
    Map<String, dynamic> params,
  ) => _call(path, _prune(params));

  // ---------------------------------------------------------------------------
  // Unified library (one list, one detail)
  // ---------------------------------------------------------------------------

  /// `/lab/api/catalog/search` - THE unified list.
  ///
  /// Ordering (in-stock first, globally) and the cursor are the server's; this
  /// method returns the page as-is.
  Future<CatalogSearchPage> search(
    CatalogQuery query, {
    String? cursor,
    int limit = defaultPageSize,
  }) async {
    final size = limit.clamp(1, maxPageSize);
    final data = await _invoke(
      LabApiRoutes.catalogSearch,
      query.toSearchParams(cursor: cursor, limit: size),
    );
    return CatalogSearchPage.fromJson(data);
  }

  /// `/lab/api/catalog/supplier_search` - the SUPPLIER half of one search.
  ///
  /// This is a separate request on purpose: a slow, rate-limited or unavailable
  /// supplier must never delay the local library. The response carries only
  /// public component facts; supplier rows have no laboratory stock and no local
  /// templates. Nothing here merges or writes anything - that is the caller's
  /// explicit step ([mergeSupplierItems]).
  ///
  /// `limit` is clamped to the contract's 1..20, and an empty query never leaves
  /// the client.
  Future<SupplierSearchResult> supplierSearch(
    String query, {
    int limit = defaultSupplierLimit,
  }) async {
    final text = query.trim();
    if (text.isEmpty) {
      throw const LabApiException(
        code: 'BAD_REQUEST',
        message: '缺少要查询的器件编号或关键词。',
      );
    }
    final data = await _invoke(
      LabApiRoutes.catalogSupplierSearch,
      <String, dynamic>{
        'query': text,
        'limit': limit.clamp(1, maxSupplierLimit),
      },
    );
    return SupplierSearchResult.fromJson(data);
  }

  /// `/lab/api/catalog/fetch` - queue one exact C code / MPN for on-demand fetch.
  ///
  /// [catalogCode] is only used after the operator picks one of the server's
  /// candidates; the server still re-validates everything.
  ///
  /// [refresh] re-fetches one code the library already has. It must always be a
  /// single code - the server has no bulk refresh endpoint on purpose.
  Future<CatalogFetchStatus> requestCatalogFetch(
    String query, {
    String? catalogCode,
    bool refresh = false,
  }) async {
    final data = await _invoke(LabApiRoutes.catalogFetch, <String, dynamic>{
      'query': query,
      'catalog_code': catalogCode,
      'refresh': refresh ? true : null,
    });
    return CatalogFetchStatus.fromJson(data);
  }

  /// `/lab/api/catalog/fetch_status` - poll one queued fetch request.
  Future<CatalogFetchStatus> catalogFetchStatus(int requestId) async {
    final data = await _invoke(
      LabApiRoutes.catalogFetchStatus,
      <String, dynamic>{'request_id': requestId},
    );
    return CatalogFetchStatus.fromJson(data);
  }

  /// `/lab/api/catalog/detail` - parameters, files, locations, bags, history.
  Future<CatalogDetail> detail(String itemKey) async {
    return CatalogDetail.fromJson(await detailJson(itemKey));
  }

  /// The RAW detail payload.
  ///
  /// Returned unchanged so the caller can persist it for offline use (root's
  /// requirement: caching the file bytes alone is not enough - an offline detail
  /// must still list its manuals). Nothing here interprets or rewrites it.
  Future<Map<String, dynamic>> detailJson(String itemKey) async {
    final key = itemKey.trim();
    if (key.isEmpty) {
      throw const LabApiException(
        code: 'BAD_REQUEST',
        message: '缺少器件标识，无法打开详情。',
      );
    }
    return _invoke(LabApiRoutes.catalogDetail, <String, dynamic>{
      'item_key': key,
    });
  }

  /// `/lab/api/catalog/categories` - the navigation tree.
  Future<List<CatalogCategory>> categories() async {
    final data = await _invoke(LabApiRoutes.catalogCategories, const {});
    final nodes = data['categories'] ?? data['nodes'] ?? data['items'];
    final parsed = asMapList(nodes).map(CatalogCategory.fromJson).toList();
    // A nested payload already carries its children; a flat one does not.
    final hasNested = parsed.any((node) => node.children.isNotEmpty);
    return hasNested ? parsed : CatalogCategory.forest(parsed);
  }

  /// `/lab/api/catalog/facets` - available filter values for the current query.
  Future<CatalogFacets> facets(CatalogQuery query) async {
    final data = await _invoke(
      LabApiRoutes.catalogFacets,
      query.toFacetParams(),
    );
    return CatalogFacets.fromJson(data);
  }

  /// `/lab/api/catalog/bind` - attach a captured catalog row to an existing
  /// local `product.template`.
  Future<BindResult> bind({
    required int productTemplateId,
    required String catalogCode,
  }) async {
    final data = await _invoke(LabApiRoutes.catalogBind, <String, dynamic>{
      'product_template_id': productTemplateId,
      'catalog_code': catalogCode,
    });
    return BindResult.fromJson(data);
  }

  /// `/lab/api/catalog/create_material` - create the local archive + its SN.
  Future<CreateMaterialResult> createMaterial(String itemKey) async {
    final data = await _invoke(
      LabApiRoutes.catalogCreateMaterial,
      <String, dynamic>{'item_key': itemKey},
    );
    return CreateMaterialResult.fromJson(data);
  }

  // ---------------------------------------------------------------------------
  // Team part notes (避坑 / 平替 / 资料)
  // ---------------------------------------------------------------------------

  /// `/lab/api/catalog/notes/list` - team notes for one catalog code or local
  /// material template.
  Future<PartNotesResult> catalogNotesList({
    String? itemKey,
    String? catalogCode,
    int? productTemplateId,
    String? kind,
    int limit = defaultPageSize,
  }) async {
    final trimmedKey = (itemKey ?? '').trim();
    final trimmedCode = (catalogCode ?? '').trim();
    final trimmedKind = (kind ?? '').trim();
    if (trimmedKey.isEmpty &&
        trimmedCode.isEmpty &&
        (productTemplateId == null || productTemplateId <= 0)) {
      throw const LabApiException(
        code: 'BAD_REQUEST',
        message: '缺少器件标识，无法加载器件笔记。',
      );
    }
    final data = await _invoke(LabApiRoutes.catalogNotesList, <String, dynamic>{
      if (trimmedKey.isNotEmpty) 'item_key': trimmedKey,
      if (trimmedCode.isNotEmpty) 'catalog_code': trimmedCode,
      if (productTemplateId != null && productTemplateId > 0)
        'product_tmpl_id': productTemplateId,
      if (trimmedKind.isNotEmpty) 'kind': trimmedKind,
      'limit': limit.clamp(1, maxPageSize),
    });
    return PartNotesResult.fromJson(data);
  }

  /// `/lab/api/catalog/notes/create` - create one plain-text team note.
  Future<LabPartNote> catalogNotesCreate({
    String? itemKey,
    String? catalogCode,
    int? productTemplateId,
    required String kind,
    String? title,
    required String body,
    String? substituteCode,
  }) async {
    final trimmedKey = (itemKey ?? '').trim();
    final trimmedCode = (catalogCode ?? '').trim();
    final trimmedTitle = (title ?? '').trim();
    final trimmedBody = body.trim();
    final trimmedSub = (substituteCode ?? '').trim();
    if (trimmedBody.isEmpty) {
      throw const LabApiException(
        code: 'VALIDATION_ERROR',
        message: '笔记正文不能为空。',
      );
    }
    final data = await _invoke(
      LabApiRoutes.catalogNotesCreate,
      <String, dynamic>{
        if (trimmedKey.isNotEmpty) 'item_key': trimmedKey,
        if (trimmedCode.isNotEmpty) 'catalog_code': trimmedCode,
        if (productTemplateId != null && productTemplateId > 0)
          'product_tmpl_id': productTemplateId,
        'kind': kind,
        if (trimmedTitle.isNotEmpty) 'title': trimmedTitle,
        'body': trimmedBody,
        if (trimmedSub.isNotEmpty) 'substitute_code': trimmedSub,
      },
    );
    final noteMap = asMap(data['note']);
    return LabPartNote.fromJson(noteMap.isEmpty ? data : noteMap);
  }

  /// `/lab/api/catalog/notes/archive` - archive one note (author or manager).
  Future<void> catalogNotesArchive(int noteId) async {
    if (noteId <= 0) {
      throw const LabApiException(
        code: 'BAD_REQUEST',
        message: '缺少有效的笔记 ID。',
      );
    }
    await _invoke(LabApiRoutes.catalogNotesArchive, <String, dynamic>{
      'note_id': noteId,
    });
  }

  // ---------------------------------------------------------------------------
  // Inventory write flows
  // ---------------------------------------------------------------------------

  /// `/lab/api/inventory/bootstrap` - locations, selectable borrowers, rights.
  Future<InventoryBootstrap> bootstrap() async {
    final data = await _invoke(LabApiRoutes.inventoryBootstrap, const {});
    return InventoryBootstrap.fromJson(data);
  }

  /// `/lab/api/inventory/locations`.
  ///
  /// [withStats] asks the server for the per-location aggregates (`bag_count`,
  /// `bag_quantity`, `quantity`). It costs one extra query server-side, so the
  /// pickers keep the default `false` and only the 仓位速览 asks for it.
  Future<List<LabStockLocation>> locations({bool withStats = false}) async {
    final data = await _invoke(
      LabApiRoutes.inventoryLocations,
      withStats ? const <String, dynamic>{'with_stats': true} : const {},
    );
    final nodes = data['locations'] ?? data['items'];
    return asMapList(nodes).map(LabStockLocation.fromJson).toList();
  }

  /// `/lab/api/inventory/bags` - one page of physical bags.
  ///
  /// [locationId] includes descendant locations (`child_of` server-side), so a
  /// shelf with sub-locations shows everything on it. [hasStock] defaults to
  /// true, matching the server: an empty historical bag is not "in the location".
  ///
  /// The server caps `limit` at 100 (`p3_rules.clamp_limit`), which is lower
  /// than [maxPageSize]; the value is clamped here so a caller asking for 200
  /// gets the real page size instead of a silent server-side truncation.
  Future<BagPage> bags({
    String? query,
    String? itemKey,
    int? locationId,
    bool hasStock = true,
    bool outstandingOnly = false,
    String? cursor,
    int limit = 50,
  }) async {
    final data = await _invoke(LabApiRoutes.inventoryBags, <String, dynamic>{
      if (query != null && query.trim().isNotEmpty) 'query': query.trim(),
      if (itemKey != null && itemKey.trim().isNotEmpty)
        'item_key': itemKey.trim(),
      if (locationId != null) 'location_id': locationId,
      'has_stock': hasStock,
      'outstanding_only': outstandingOnly,
      if (cursor != null && cursor.isNotEmpty) 'cursor': cursor,
      'limit': limit.clamp(1, 100),
    });
    return BagPage(
      bags: asMapList(data['bags']).map(LabBag.fromJson).toList(),
      nextCursor: firstString(data, const ['next_cursor']),
    );
  }

  /// `/lab/api/inventory/locations` with `with_tree: true`.
  ///
  /// Returns the internal locations AND the `view` folders above them, so the
  /// client can draw the same hierarchy the Web 仓位管理 shows. A host that
  /// predates `with_tree` answers with locations only; [LabLocationTree.hierarchy]
  /// is then false and the screen keeps its flat fallback.
  Future<LabLocationTree> locationsTree({bool withStats = false}) async {
    final data = await _invoke(
      LabApiRoutes.inventoryLocations,
      <String, dynamic>{if (withStats) 'with_stats': true, 'with_tree': true},
    );
    final nodes = asMapList(data['locations'] ?? data['items']);
    final locations = nodes.map(LabStockLocation.fromJson).toList();
    final ancestors = asMapList(data['ancestors'])
        .map(LabStockLocation.fromJson)
        .toList();
    return LabLocationTree(
      locations: locations,
      ancestors: ancestors,
      hierarchy: locations.every((row) => row.hierarchyKnown),
    );
  }

  /// `/lab/api/inventory/location_create` - a new internal location + 库码.
  Future<LabStockLocation> createLocation({
    required String name,
    int? parentId,
  }) async {
    final data = await _invoke(
      LabApiRoutes.inventoryLocationCreate,
      <String, dynamic>{'name': name, 'parent_id': parentId},
    );
    final location = asMap(data['location']);
    if (location.isEmpty) {
      // Some controllers answer with the location fields at top level.
      return LabStockLocation.fromJson(data);
    }
    return LabStockLocation.fromJson(location);
  }

  /// `/lab/api/inventory/location_update` with `update_parent: true`.
  ///
  /// [parentId] is `null` for "move to the top level"; the server expects the
  /// explicit `false` Odoo uses for an empty Many2one, not a missing key.
  /// [requestKey] is the idempotency key of ONE move: a retry after a timeout
  /// must reuse it, a different move must not.
  Future<LabStockLocation> updateLocationParent({
    required int locationId,
    required int? parentId,
    required String requestKey,
  }) async {
    final data = await _invoke(
      LabApiRoutes.inventoryLocationUpdate,
      <String, dynamic>{
        'location_id': locationId,
        'parent_id': parentId ?? false,
        'update_parent': true,
        'request_key': requestKey,
      },
    );
    final location = asMap(data['location']);
    if (location.isEmpty) return LabStockLocation.fromJson(data);
    return LabStockLocation.fromJson(location);
  }

  /// `/lab/api/inventory/resolve_code` - interpret one scanned/typed code.
  ///
  /// Accepts this system's trace code, a location code, an item code, and the
  /// original LCSC bag payload. The interpretation is the server's; a code it
  /// cannot place comes back as [ResolvedCode.kindUnknown] (or as a
  /// [LabApiException] with a Chinese message, which the caller shows as-is).
  Future<ResolvedCode> resolveCode(String raw) async {
    final text = raw.trim();
    if (text.isEmpty) {
      throw const LabApiException(code: 'EMPTY_CODE', message: '请输入或扫描要解析的编码。');
    }
    final data = await _invoke(
      LabApiRoutes.inventoryResolveCode,
      <String, dynamic>{'raw': text},
    );
    return ResolvedCode.fromJson(text, data);
  }

  /// Restores this account's prepared bags and print selections from the server.
  ///
  /// [query] and [state] are server-side filters (the same ones the Web queue
  /// uses): matching is done on the server, so the client never filters an
  /// already-loaded page.  [state] is one of `pending`, `entered`, `done`,
  /// `cancelled` or `all`; omit it and the server keeps the historical
  /// "every state" behavior.
  Future<List<PendingReceipt>> pendingReceipts({
    String? query,
    String? state,
  }) async {
    final text = (query ?? '').trim();
    final filter = (state ?? '').trim();
    final records = <PendingReceipt>[];
    int? cursor;
    do {
      final data = await _invoke(LabApiRoutes.pendingList, {
        if (cursor != null) 'cursor': cursor,
        if (text.isNotEmpty) 'query': text,
        if (filter.isNotEmpty) 'state': filter,
      });
      records.addAll(asMapList(data['records']).map(PendingReceipt.fromJson));
      final next = firstInt(data, const ['cursor']);
      if (next != null && cursor != null && next >= cursor) {
        throw StateError('待入库列表分页异常，请重试。');
      }
      cursor = next;
    } while (cursor != null);
    return records;
  }

  Future<Map<String, dynamic>> createPending(Map<String, dynamic> submission) =>
      _invoke(LabApiRoutes.pendingCreate, submission);

  Future<void> updatePending(
    int id, {
    bool? selected,
    bool cancel = false,
  }) async {
    await _invoke(LabApiRoutes.pendingUpdate, {
      'pending_id': id,
      'action': cancel ? 'cancel' : 'select',
      if (!cancel) 'selected': selected,
    });
  }

  Future<Map<String, dynamic>> resolvePending(String raw) =>
      _invoke(LabApiRoutes.pendingResolve, {'raw': raw});

  Future<Map<String, dynamic>> confirmPending(
    Map<String, dynamic> submission,
  ) => _invoke(LabApiRoutes.pendingConfirm, submission);

  /// `/lab/api/inventory/pending/enter` - confirm a prepared bag into the
  /// system WITHOUT writing any stock: it becomes personal holding (`entered`)
  /// and only shelving it later creates real stock.
  ///
  /// [submission] carries the caller-built `request_key` + `pending_id`, so a
  /// retry of an unknown-result submission reuses the same key.
  Future<Map<String, dynamic>> enterPending(
    Map<String, dynamic> submission,
  ) => _invoke(LabApiRoutes.pendingEnter, submission);

  /// `/lab/api/inventory/receipt` - create REAL bag stock in a location.
  ///
  /// [productTemplateId] is the EXACT local archive the new bag belongs to. It is
  /// optional in the contract: omit it and the server decides (auto-select the
  /// single archive, create one on demand, or answer `AMBIGUOUS_MATERIAL` with
  /// candidates). Sending it is what keeps a scan of one SN from being bound to
  /// another archive of the same C code.
  Future<ReceiptResult> receipt({
    required String requestKey,
    required String itemKey,
    required int locationId,
    required double quantity,
    int? productTemplateId,
    String? supplierQr,
    String note = '',
  }) async {
    final data = await _invoke(LabApiRoutes.inventoryReceipt, <String, dynamic>{
      'request_key': requestKey,
      'item_key': itemKey,
      'location_id': locationId,
      'quantity': quantity,
      'product_template_id': productTemplateId,
      'supplier_qr': supplierQr,
      'note': note,
    });
    return ReceiptResult.fromJson(data);
  }

  /// `/lab/api/inventory/issue` - take material out of specific bags.
  ///
  /// [borrowerId] MUST be an existing system account taken from
  /// [InventoryBootstrap.selectableBorrowers]; the server records the ACTOR
  /// from the authenticated session, so this field can never impersonate the
  /// operator.
  /// [projectId] is the `lab.project` ledger row the material is charged to. It
  /// is optional in the contract on purpose: the explicit "临时/个人消耗"
  /// fallback sends only [project] text. When it is set the server also
  /// re-reads the project name, so both fields stay consistent.
  Future<IssueResult> issue({
    required String requestKey,
    required int borrowerId,
    required String project,
    int? projectId,
    required List<({int bagId, double? quantity, bool wholeBag})> lines,
    String note = '',
  }) async {
    final data = await _invoke(LabApiRoutes.inventoryIssue, <String, dynamic>{
      'request_key': requestKey,
      'borrower_id': borrowerId,
      'project': project,
      'project_id': projectId,
      'lines': lines
          .map(
            (line) => <String, dynamic>{
              'bag_id': line.bagId,
              if (line.wholeBag)
                'whole_bag': true
              else
                'quantity': line.quantity,
            },
          )
          .toList(),
      'note': note,
    });
    return IssueResult.fromJson(data);
  }

  /// `/lab/api/inventory/return` - return against the ORIGINAL issue line.
  Future<ReturnResult> returnQuantity({
    required String requestKey,
    required int issueLineId,
    required double quantity,
    String note = '',
  }) async {
    final data = await _invoke(LabApiRoutes.inventoryReturn, <String, dynamic>{
      'request_key': requestKey,
      'issue_line_id': issueLineId,
      'quantity': quantity,
      'note': note,
    });
    return ReturnResult.fromJson(data);
  }

  /// `/lab/api/inventory/issues` - issue records, optionally outstanding only.
  Future<IssuePage> issues({
    String query = '',
    bool outstandingOnly = true,
    String? cursor,
    int limit = defaultPageSize,
  }) async {
    final data = await _invoke(LabApiRoutes.inventoryIssues, <String, dynamic>{
      'query': query,
      'outstanding_only': outstandingOnly,
      'cursor': cursor,
      'limit': limit.clamp(1, maxPageSize),
    });
    return IssuePage.fromJson(data);
  }

  /// `/lab/api/inventory/history` - the immutable trace feed.
  Future<OperationPage> history({
    String? itemKey,
    int? bagId,
    String? cursor,
    int limit = defaultPageSize,
  }) async {
    final data = await _invoke(LabApiRoutes.inventoryHistory, <String, dynamic>{
      'item_key': itemKey,
      'bag_id': bagId,
      'cursor': cursor,
      'limit': limit.clamp(1, maxPageSize),
    });
    return OperationPage.fromJson(data);
  }

  /// `/lab/api/inventory/health_summary` - lab stock health distribution,
  /// low-stock alerts, and closest-to-complete project readiness.
  Future<Map<String, dynamic>> inventoryHealthSummary() {
    return _invoke(
      LabApiRoutes.inventoryHealthSummary,
      const <String, dynamic>{},
    );
  }

  /// `/lab/api/inventory/threshold_set` - manager-only threshold update
  /// (`scope: 'global'` or `'product'`).
  Future<Map<String, dynamic>> inventoryThresholdSet({
    required String scope,
    required int threshold,
    int? productId,
    int? productTemplateId,
    String? itemKey,
  }) {
    final trimmedKey = (itemKey ?? '').trim();
    return _invoke(LabApiRoutes.inventoryThresholdSet, <String, dynamic>{
      'scope': scope,
      'threshold': threshold,
      if (productId != null && productId > 0) 'product_id': productId,
      if (productTemplateId != null && productTemplateId > 0)
        'product_template_id': productTemplateId,
      if (trimmedKey.isNotEmpty) 'item_key': trimmedKey,
    });
  }

  // ---------------------------------------------------------------------------
  // Shelf picking (货架拣货)
  // ---------------------------------------------------------------------------

  /// `/lab/api/picks/list` - the operator's pick orders.
  ///
  /// [state] is a server-side filter (`reserved` / `picking` / `partial` /
  /// `picked` / `expired` / `cancelled`), never a client-side filter of an
  /// already-loaded page. [mine] limits the list to the signed-in operator's
  /// own orders. The cursor is opaque.
  Future<PickOrderPage> picksList({
    String? state,
    String? channel,
    bool? mine,
    String? cursor,
    int limit = defaultPageSize,
  }) async {
    final filter = (state ?? '').trim();
    final source = (channel ?? '').trim();
    final data = await _invoke(LabApiRoutes.picksList, <String, dynamic>{
      if (filter.isNotEmpty) 'state': filter,
      if (source.isNotEmpty) 'channel': source,
      if (mine != null) 'mine': mine,
      if (cursor != null && cursor.isNotEmpty) 'cursor': cursor,
      'limit': limit.clamp(1, maxPageSize),
    });
    return PickOrderPage.fromJson(data);
  }

  /// `/lab/api/picks/detail` - one order plus its physical bag lines.
  Future<PickOrder> pickDetail(int pickOrderId) async {
    if (pickOrderId <= 0) {
      throw const LabApiException(code: 'BAD_REQUEST', message: '缺少有效的拣货单 ID。');
    }
    final data = await _invoke(LabApiRoutes.picksDetail, <String, dynamic>{
      'pick_order_id': pickOrderId,
    });
    final orderJson = asMap(data['pick_order'] ?? data['order']);
    return orderJson.isNotEmpty
        ? PickOrder.fromJson(orderJson)
        : PickOrder.fromJson(data);
  }

  /// `/lab/api/picks/confirm` - pick ONE bag line.
  ///
  /// This is the ONLY picking call that runs a stock move. [requestKey] makes a
  /// retry after a timeout safe: the server de-duplicates the same key + payload
  /// and answers `replayed: true` instead of moving stock twice. The caller must
  /// therefore reuse the key while the outcome is unknown, and never auto-retry.
  Future<PickConfirmResult> confirmPick({
    required int pickOrderId,
    required int pickLineId,
    required String requestKey,
  }) async {
    if (pickOrderId <= 0 || pickLineId <= 0) {
      throw const LabApiException(
        code: 'BAD_REQUEST',
        message: '缺少有效的拣货单或明细 ID。',
      );
    }
    if (requestKey.trim().isEmpty) {
      throw const LabApiException(
        code: 'BAD_REQUEST',
        message: '缺少请求键，无法安全确认拣货。',
      );
    }
    final data = await _invoke(LabApiRoutes.picksConfirm, <String, dynamic>{
      'pick_order_id': pickOrderId,
      'pick_line_id': pickLineId,
      'request_key': requestKey,
    });
    return PickConfirmResult.fromJson(data);
  }

  /// `/lab/api/picks/cancel` - release the whole order's soft reservation.
  ///
  /// Cancel does NOT move stock: no bag was consumed yet. [requestKey] makes the
  /// cancel idempotent.
  Future<Map<String, dynamic>> cancelPick({
    required int pickOrderId,
    required String requestKey,
  }) async {
    if (pickOrderId <= 0) {
      throw const LabApiException(code: 'BAD_REQUEST', message: '缺少有效的拣货单 ID。');
    }
    if (requestKey.trim().isEmpty) {
      throw const LabApiException(
        code: 'BAD_REQUEST',
        message: '缺少请求键，无法安全取消拣货单。',
      );
    }
    return _invoke(LabApiRoutes.picksCancel, <String, dynamic>{
      'pick_order_id': pickOrderId,
      'request_key': requestKey,
    });
  }

  // ---------------------------------------------------------------------------
  // Projects (项目台账)
  // ---------------------------------------------------------------------------

  /// `/lab/api/projects/list` - the projects the operator may choose from.
  ///
  /// The issue flow must select a real ledger project instead of typing a free
  /// name, so this list is the authority. [query] and [cursor] are server-side
  /// filters; the client never filters an already-loaded page.
  Future<ProjectPage> projectsList({
    String? query,
    String? cursor,
    int limit = defaultPageSize,
  }) async {
    final text = (query ?? '').trim();
    final data = await _invoke(LabApiRoutes.projectsList, <String, dynamic>{
      if (text.isNotEmpty) 'query': text,
      if (cursor != null && cursor.isNotEmpty) 'cursor': cursor,
      'limit': limit.clamp(1, maxPageSize),
    });
    return ProjectPage.fromJson(data);
  }

  /// `/lab/api/projects/detail` - one ledger project (BOM / boards / counts).
  ///
  /// Returned raw on purpose: the list row already carries what the issue picker
  /// needs, and a detail consumer can read the fields it cares about without a
  /// second lossy model.
  Future<Map<String, dynamic>> projectDetail(int projectId) async {
    if (projectId <= 0) {
      throw const LabApiException(code: 'BAD_REQUEST', message: '缺少有效的项目 ID。');
    }
    return _invoke(LabApiRoutes.projectsDetail, <String, dynamic>{
      'project_id': projectId,
    });
  }

  /// Typed `/lab/api/projects/detail` wrapper.
  Future<LabProjectDetail> projectDetailTyped(int projectId) async {
    return LabProjectDetail.fromJson(await projectDetail(projectId));
  }

  /// `/lab/api/projects/boards` - sub-boards for one project.
  Future<List<LabProjectBoard>> projectBoards(int projectId) async {
    if (projectId <= 0) {
      throw const LabApiException(code: 'BAD_REQUEST', message: '缺少有效的项目 ID。');
    }
    final data = await _invoke(LabApiRoutes.projectsBoards, <String, dynamic>{
      'project_id': projectId,
    });
    return asMapList(data['boards'])
        .map(LabProjectBoard.fromJson)
        .where((b) => b.boardId > 0)
        .toList();
  }

  /// `/lab/api/projects/occupancy` - unreturned issued material for a project.
  Future<LabProjectOccupancy> projectOccupancy(int projectId) async {
    if (projectId <= 0) {
      throw const LabApiException(code: 'BAD_REQUEST', message: '缺少有效的项目 ID。');
    }
    final data = await _invoke(LabApiRoutes.projectsOccupancy, <String, dynamic>{
      'project_id': projectId,
    });
    return LabProjectOccupancy.fromJson(data);
  }

  /// `/lab/api/projects/shortage` - BOM shortage calculation for a project.
  Future<LabProjectShortage> projectShortage(int projectId) async {
    if (projectId <= 0) {
      throw const LabApiException(code: 'BAD_REQUEST', message: '缺少有效的项目 ID。');
    }
    final data = await _invoke(LabApiRoutes.projectsShortage, <String, dynamic>{
      'project_id': projectId,
    });
    return LabProjectShortage.fromJson(data);
  }

  /// `/lab/api/projects/assets/list` - read-only engineering assets.
  Future<List<LabProjectAsset>> projectAssets(
    int projectId, {
    int? boardId,
  }) async {
    if (projectId <= 0) {
      throw const LabApiException(code: 'BAD_REQUEST', message: '缺少有效的项目 ID。');
    }
    final data = await _invoke(LabApiRoutes.projectsAssetsList, <String, dynamic>{
      'project_id': projectId,
      if (boardId != null && boardId > 0) 'board_id': boardId,
    });
    return asMapList(data['assets'])
        .map(LabProjectAsset.fromJson)
        .where((a) => a.assetId > 0)
        .toList();
  }

  /// Raw `/lab/api/projects/board/ibom_get` payload (persisted by offline cache).
  Future<Map<String, dynamic>> boardIbomGetJson(
    int boardId, {
    int? projectId,
  }) async {
    if (boardId <= 0) {
      throw const LabApiException(code: 'BAD_REQUEST', message: '缺少有效的子板 ID。');
    }
    return _invoke(LabApiRoutes.projectsBoardIbomGet, <String, dynamic>{
      'board_id': boardId,
      if (projectId != null && projectId > 0) 'project_id': projectId,
    });
  }

  /// `/lab/api/projects/board/ibom_get` - structured `ibom_json` v1 + live `stock_index`.
  Future<IbomBoardData> boardIbomGet(
    int boardId, {
    int? projectId,
  }) async {
    return IbomBoardData.fromJson(
      await boardIbomGetJson(boardId, projectId: projectId),
    );
  }

  // ---------------------------------------------------------------------------
  // Labels
  // ---------------------------------------------------------------------------

  /// `/lab/api/labels/preview` - render a real A4 PDF.
  ///
  /// This is read-only: generating or reprinting a label never changes stock.
  ///
  /// [includeContent] additionally asks the server for the structured per-label
  /// content (`labels` array) used by the thermal-printer path. It defaults to
  /// false so every existing caller keeps the exact old wire payload; the
  /// server-side default is false too.
  Future<LabelPdfResult> previewLabels(
    LabelSpec spec, {
    bool includeContent = false,
  }) async {
    final params = spec.toParams();
    if (includeContent) params['include_content'] = true;
    final data = await _invoke(LabApiRoutes.labelsPreview, params);
    return LabelPdfResult.fromJson(data);
  }
}
