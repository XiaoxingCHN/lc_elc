import 'identity.dart';
import 'json_read.dart';
import 'unified_item.dart';

/// Independent state of the supplier (LCSC) half of one catalog search.
///
/// The local list never waits for this value: the supplier request runs in
/// parallel, and a slow or failed supplier only changes this state.
enum SupplierSearchStatus {
  /// No supplier request applies (empty query, or local-only input).
  idle,

  /// The supplier request is in flight.
  loading,

  /// The supplier answered with at least one card.
  found,

  /// The supplier answered, but has no matching component.
  notFound,

  /// The supplier could not be reached, timed out, or refused the request.
  unavailable,

  /// The supplier found the商品 but it is not an electronic component.
  skippedNonElectronic,

  /// The query is not something the supplier endpoint accepts.
  invalid;

  /// Maps one wire status to this enum. Unknown values stay distinguishable.
  static SupplierSearchStatus fromWire(String? status) {
    switch ((status ?? '').trim().toLowerCase()) {
      case 'found':
        return SupplierSearchStatus.found;
      case 'not_found':
        return SupplierSearchStatus.notFound;
      case 'unavailable':
        return SupplierSearchStatus.unavailable;
      case 'skipped_non_electronic':
        return SupplierSearchStatus.skippedNonElectronic;
      case '':
        return SupplierSearchStatus.idle;
      default:
        return SupplierSearchStatus.invalid;
    }
  }
}

/// One response of `/lab/api/catalog/supplier_search`.
///
/// The endpoint is deliberately separate from `/lab/api/catalog/search`:
/// supplier rows carry `lab_quantity = null`, `has_stock = false` and no local
/// templates. Only the client-side merge may attach them to a local card.
class SupplierSearchResult {
  const SupplierSearchResult({
    required this.kind,
    required this.query,
    required this.rawStatus,
    required this.status,
    required this.coverage,
    required this.items,
    required this.message,
    this.raw = const <String, dynamic>{},
  });

  final String kind;
  final String query;

  /// Wire status (`found`, `not_found`, `unavailable`, ...).
  final String rawStatus;
  final String coverage;
  final SupplierSearchStatus status;
  final List<UnifiedItem> items;
  final String message;
  final Map<String, dynamic> raw;

  bool get hasItems => items.isNotEmpty;

  factory SupplierSearchResult.fromJson(Map<String, dynamic> json) {
    final items = asMapList(json['items'])
        .map((row) => UnifiedItem.fromJson(row, supplierOnly: true))
        .toList();
    var status = SupplierSearchStatus.fromWire(asString(json['status']));
    if (status == SupplierSearchStatus.found && items.isEmpty) {
      // A "found" answer without a usable row is not a result to show.
      status = SupplierSearchStatus.notFound;
    }
    return SupplierSearchResult(
      kind: asStringOr(json['kind']),
      query: asStringOr(json['query']),
      rawStatus: asStringOr(json['status']),
      coverage: asStringOr(json['coverage']),
      status: status,
      items: status == SupplierSearchStatus.found
          ? items
          : const <UnifiedItem>[],
      message: asStringOr(json['message']),
      raw: json,
    );
  }

  static const SupplierSearchResult empty = SupplierSearchResult(
    kind: '',
    query: '',
    rawStatus: '',
    coverage: '',
    status: SupplierSearchStatus.idle,
    items: <UnifiedItem>[],
    message: '',
  );
}

/// UI-facing snapshot of the supplier half of the current search.
class SupplierSearchState {
  const SupplierSearchState({
    this.status = SupplierSearchStatus.idle,
    this.kind = '',
    this.query = '',
    this.coverage = '',
    this.message = '',
  });

  final SupplierSearchStatus status;
  final String kind;
  final String query;
  final String coverage;
  final String message;

  bool get isLoading => status == SupplierSearchStatus.loading;
  bool get isUnavailable => status == SupplierSearchStatus.unavailable;
  bool get isNotFound => status == SupplierSearchStatus.notFound;

  SupplierSearchState copyWith({
    SupplierSearchStatus? status,
    String? kind,
    String? query,
    String? coverage,
    String? message,
  }) {
    return SupplierSearchState(
      status: status ?? this.status,
      kind: kind ?? this.kind,
      query: query ?? this.query,
      coverage: coverage ?? this.coverage,
      message: message ?? this.message,
    );
  }

  factory SupplierSearchState.fromResult(SupplierSearchResult result) {
    return SupplierSearchState(
      status: result.status,
      kind: result.kind,
      query: result.query,
      coverage: result.coverage,
      message: result.message,
    );
  }
}

/// The public query text that may leave the laboratory, or `null`.
///
/// Trace codes and bag/location payloads identify physical laboratory items and
/// must never reach the supplier. Everything else is sent as typed and the
/// server classifies it as C code / MPN / keyword.
String? supplierSearchQuery(Object? raw) {
  final text = asString(raw)?.trim() ?? '';
  if (text.isEmpty) return null;
  final upper = text.toUpperCase();
  if (upper.startsWith('LABB:') || upper.startsWith('LABL:')) return null;
  if (upper.startsWith('LAB-')) return null;
  return text;
}

/// Canonical C code used to join one local row and one supplier row.
String? catalogMergeCode(UnifiedItem item) {
  final code = normalizeCatalogCode(item.catalogCode);
  if (isUsableCatalogCode(code)) return displayCatalogCode(code);
  if (item.itemKey.startsWith(kCatalogKeyPrefix)) {
    final fromKey = normalizeCatalogCode(
      item.itemKey.substring(kCatalogKeyPrefix.length),
    );
    if (isUsableCatalogCode(fromKey)) return displayCatalogCode(fromKey);
  }
  return null;
}

String _pick(String preferred, String fallback) =>
    preferred.isNotEmpty ? preferred : fallback;

int? _pickInt(int? preferred, int? fallback) => preferred ?? fallback;
double? _pickDouble(double? preferred, double? fallback) => preferred ?? fallback;

/// Joins two cards of the SAME canonical identity.
///
/// A local card always wins over a supplier-only card, whichever side of the
/// merge it appears on: its identity, name, laboratory quantities, archives and
/// SNs are authoritative. Supplier facts only fill fields the local card lacks.
UnifiedItem mergeCatalogCards(UnifiedItem first, UnifiedItem second) {
  final firstWins = !first.supplierOnly || second.supplierOnly;
  final winner = firstWins ? first : second;
  final other = identical(winner, first) ? second : first;

  final sources = <String>[
    ...winner.supplierSources,
    ...other.supplierSources,
    if (winner.source.isNotEmpty) winner.source,
    if (other.source.isNotEmpty) other.source,
  ];
  final uniqueSources = <String>[];
  for (final source in sources) {
    if (!uniqueSources.contains(source)) uniqueSources.add(source);
  }

  return UnifiedItem(
    itemKey: winner.itemKey,
    catalogCode: _pick(winner.catalogCode, other.catalogCode),
    labTemplateIds: winner.labTemplateIds,
    snCodes: winner.snCodes,
    name: _pick(winner.name, other.name),
    mpn: _pick(winner.mpn, other.mpn),
    brand: _pick(winner.brand, other.brand),
    packageName: _pick(winner.packageName, other.packageName),
    categoryId: _pickInt(winner.categoryId, other.categoryId),
    categoryName: _pick(winner.categoryName, other.categoryName),
    imageUrl: winner.imageUrl ?? other.imageUrl,
    imageAlternateUrl: winner.imageAlternateUrl ?? other.imageAlternateUrl,
    labQuantity: winner.labQuantity,
    labAvailableQuantity: winner.labAvailableQuantity,
    hasStock: winner.hasStock,
    catalogStock: _pickDouble(winner.catalogStock, other.catalogStock),
    parameters: winner.parameters.isNotEmpty
        ? winner.parameters
        : other.parameters,
    revision: _pick(winner.revision, other.revision),
    source: _pick(winner.source, other.source),
    supplierStatus:
        _pick(winner.supplierStatus, other.supplierStatus),
    supplierSources: uniqueSources,
    supplierOnly: winner.supplierOnly && other.supplierOnly,
    raw: <String, dynamic>{...other.raw, ...winner.raw},
  );
}

/// Merges the supplier page into the local list.
///
/// Rules (the server helper applies the same ones):
///   * a row whose C code already exists enriches that card, wherever it came
///     from - the local row stays the identity and keeps its stock;
///   * [stockOnly] never appends a supplier-only card, but still enriches a
///     same-code local card;
///   * supplier-only cards are appended in the order the supplier returned
///     them, and a repeated C code is shown once.
List<UnifiedItem> mergeSupplierItems(
  List<UnifiedItem> localItems,
  List<UnifiedItem> supplierItems, {
  bool stockOnly = false,
}) {
  final result = List<UnifiedItem>.of(localItems);
  final indexByCode = <String, int>{};
  for (var index = 0; index < result.length; index++) {
    final code = catalogMergeCode(result[index]);
    if (code != null) indexByCode.putIfAbsent(code, () => index);
  }

  for (final supplier in supplierItems) {
    final code = catalogMergeCode(supplier);
    final existing = code == null ? null : indexByCode[code];
    if (existing != null) {
      result[existing] = mergeCatalogCards(result[existing], supplier);
      continue;
    }
    if (stockOnly) continue;
    if (code != null) {
      if (indexByCode.containsKey(code)) continue;
      indexByCode[code] = result.length;
    }
    result.add(supplier);
  }
  return result;
}

/// Appends one LOCAL page, upgrading a supplier-only card in place.
///
/// A paged local row may arrive for a card the supplier page already showed.
/// Dropping it as a duplicate would silently lose the laboratory stock, so the
/// existing position is replaced by the local-first merge instead.
List<UnifiedItem> mergeLocalItems(
  List<UnifiedItem> existing,
  List<UnifiedItem> incoming,
) {
  final result = List<UnifiedItem>.of(existing);
  final indexByCode = <String, int>{};
  for (var index = 0; index < result.length; index++) {
    final code = catalogMergeCode(result[index]);
    if (code != null) indexByCode.putIfAbsent(code, () => index);
  }
  final seenKeys = result.map((item) => item.itemKey).toSet();

  for (final item in incoming) {
    final code = catalogMergeCode(item);
    final existingIndex = code == null ? null : indexByCode[code];
    if (existingIndex != null) {
      result[existingIndex] = mergeCatalogCards(result[existingIndex], item);
      seenKeys.add(item.itemKey);
      continue;
    }
    if (identityKindOf(item.itemKey) == IdentityKind.unknown) {
      result.add(item);
      continue;
    }
    if (seenKeys.add(item.itemKey)) {
      result.add(item);
      if (code != null) indexByCode[code] = result.length - 1;
    }
  }
  return result;
}