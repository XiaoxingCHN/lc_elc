import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../models/lab_api_exception.dart';
import '../../../services/lab_api_client.dart';
import '../models/detail_models.dart';
import '../models/catalog_query.dart';
import '../models/catalog_supplier.dart';
import '../models/unified_item.dart';
import 'cache_writer_providers.dart';
import 'catalog_fetch_controller.dart';
import 'lab_errors.dart';
import 'unified_providers.dart';

/// State of the ONE unified list.
class CatalogState {
  const CatalogState({
    this.query = const CatalogQuery(),
    this.items = const <UnifiedItem>[],
    this.nextCursor,
    this.total = 0,
    this.loading = false,
    this.loadingMore = false,
    this.error,
    this.errorCode,
    this.inventoryRevision = '',
    this.catalogRevision = '',
    this.fetchSuggestion,
    this.fetchStatus,
    this.fetchBusy = false,
    this.supplier = const SupplierSearchState(),
  });

  final CatalogQuery query;
  final List<UnifiedItem> items;

  /// Opaque keyset cursor of the next page (`null` = no more pages).
  final String? nextCursor;

  /// Total matching rows in the whole captured library.
  final int total;

  /// True while the FIRST page is being fetched (the list shows a spinner).
  final bool loading;

  /// True while an additional page is being appended.
  final bool loadingMore;

  /// Actionable Chinese failure text. An error is never shown as "no results".
  final String? error;
  final String? errorCode;

  final String inventoryRevision;
  final String catalogRevision;

  /// Server offer to fetch an exact missing C code / MPN.
  final CatalogFetchSuggestion? fetchSuggestion;

  /// Current on-demand fetch state, when one was started from this screen.
  final CatalogFetchStatus? fetchStatus;

  /// True while the fetch request itself (not the polling) is in flight.
  final bool fetchBusy;

  /// The INDEPENDENT supplier half of this search.
  ///
  /// It is deliberately not folded into [error] or [loading]: the local list is
  /// complete and usable while this still says `loading`, `unavailable` or
  /// `notFound`.
  final SupplierSearchState supplier;

  bool get hasMore => nextCursor != null && nextCursor!.isNotEmpty;

  bool get supplierLoading => supplier.isLoading;

  /// True only when the server really answered with zero rows and no error AND
  /// the supplier half is not still in flight.
  bool get isEmpty =>
      items.isEmpty && !loading && error == null && !supplierLoading;

  bool get hasError => error != null;

  int get loadedCount => items.length;

  CatalogState copyWith({
    CatalogQuery? query,
    List<UnifiedItem>? items,
    Object? nextCursor = _unset,
    int? total,
    bool? loading,
    bool? loadingMore,
    Object? error = _unset,
    Object? errorCode = _unset,
    String? inventoryRevision,
    String? catalogRevision,
    Object? fetchSuggestion = _unset,
    Object? fetchStatus = _unset,
    bool? fetchBusy,
    SupplierSearchState? supplier,
  }) {
    return CatalogState(
      query: query ?? this.query,
      items: items ?? this.items,
      nextCursor:
          identical(nextCursor, _unset) ? this.nextCursor : nextCursor as String?,
      total: total ?? this.total,
      loading: loading ?? this.loading,
      loadingMore: loadingMore ?? this.loadingMore,
      error: identical(error, _unset) ? this.error : error as String?,
      errorCode: identical(errorCode, _unset) ? this.errorCode : errorCode as String?,
      inventoryRevision: inventoryRevision ?? this.inventoryRevision,
      catalogRevision: catalogRevision ?? this.catalogRevision,
      fetchSuggestion: identical(fetchSuggestion, _unset)
          ? this.fetchSuggestion
          : fetchSuggestion as CatalogFetchSuggestion?,
      fetchStatus: identical(fetchStatus, _unset)
          ? this.fetchStatus
          : fetchStatus as CatalogFetchStatus?,
      fetchBusy: fetchBusy ?? this.fetchBusy,
      supplier: supplier ?? this.supplier,
    );
  }

  static const Object _unset = Object();
}

/// Drives the unified list: filters, server paging, merge protection, refresh.
///
/// Rules that are deliberately enforced here (and pinned by
/// `test/features/unified/catalog_paging_test.dart`):
///
///   * only the SERVER decides what matches and in which order - the client
///     never filters or re-sorts a page, and never asks for `limit: 1000`;
///   * paging is the opaque `cursor`; a page is appended in the order received;
///   * rows are de-duplicated by canonical identity, so the SAME C code can
///     never appear as two cards (a page boundary that repeats a row collapses);
///   * a row whose identity could not be derived is NEVER merged - each such
///     server row stays its own card;
///   * changing the query while a request is in flight discards the stale
///     response instead of appending it to the new result set;
///   * a failure becomes an error state with the server's Chinese message. It is
///     never converted into an empty list.
class CatalogNotifier extends StateNotifier<CatalogState> {
  CatalogNotifier({
    required LabApiClient api,
    int pageSize = LabApiClient.defaultPageSize,
    CatalogQuery initialQuery = const CatalogQuery(),
    void Function(List<UnifiedItem> items)? onPageLoaded,
    Duration fetchPollInterval = const Duration(seconds: 1),
    int maxFetchPolls = 60,
    SupplierSearchCall? supplierSearch,
    Duration supplierTimeout = const Duration(seconds: 6),
  })  : _api = api,
        _pageSize = pageSize.clamp(1, LabApiClient.maxPageSize),
        _onPageLoaded = onPageLoaded,
        _supplierSearch = supplierSearch,
        _supplierTimeout = supplierTimeout,
        super(CatalogState(query: initialQuery)) {
    _fetch = CatalogFetchController(
      api: _api,
      pollInterval: fetchPollInterval,
      maxPolls: maxFetchPolls,
      onChanged: _onFetchChanged,
      onDone: refresh,
    );
  }

  final LabApiClient _api;
  final int _pageSize;

  /// The independent supplier request, or `null` for a local-only notifier
  /// (unit tests of paging/fetch keep this seam).
  final SupplierSearchCall? _supplierSearch;
  final Duration _supplierTimeout;

  /// The ONE fetch behind the search screen; receipt and detail screens own
  /// their own controller so no screen can start a fetch for another screen's
  /// query.
  late final CatalogFetchController _fetch;

  @override
  void dispose() {
    _fetch.dispose();
    super.dispose();
  }

  void _onFetchChanged(bool busy, CatalogFetchStatus? status) {
    if (!mounted) return;
    state = state.copyWith(fetchBusy: busy, fetchStatus: status);
  }

  /// Called with every page the server returned, so the PUBLIC catalog metadata
  /// of what the operator actually looked at can be cached for offline browsing.
  final void Function(List<UnifiedItem> items)? _onPageLoaded;

  /// Guards against a stale response overwriting a newer query's results.
  int _requestToken = 0;

  /// Token whose LOCAL first page is already on screen. A supplier response
  /// that arrives earlier is held until this token matches, so supplier-only
  /// cards can never paint before the local result.
  int _localReadyToken = 0;

  /// A supplier answer that arrived before the local first page.
  ({int token, SupplierSearchResult result})? _pendingSupplier;

  /// Identity of the rows already on screen (merge protection).
  final Set<String> _seenKeys = <String>{};

  int get pageSize => _pageSize;

  /// Replaces the query and loads the first page (the list resets).
  ///
  /// Switching the query stops the local fetch subscription but does NOT
  /// discard a server task that is still queued: [CatalogFetchController.cancel]
  /// keeps its task id in a queryable `still_running` status, and that status is
  /// carried into the new state so the operator can ask about it later. A
  /// settled (terminal) status belongs to the query being left and is dropped.
  Future<void> updateQuery(CatalogQuery query) {
    final token = ++_requestToken;
    _seenKeys.clear();
    _localReadyToken = 0;
    _pendingSupplier = null;
    _fetch.cancel();
    final keptFetchStatus = _fetch.status;
    final supplierText = _supplierQueryFor(query);
    state = state.copyWith(
      query: query,
      items: const <UnifiedItem>[],
      nextCursor: null,
      total: 0,
      loading: true,
      loadingMore: false,
      error: null,
      errorCode: null,
      fetchSuggestion: null,
      fetchStatus: keptFetchStatus,
      fetchBusy: false,
      supplier: supplierText == null
          ? const SupplierSearchState()
          : SupplierSearchState(
              status: SupplierSearchStatus.loading,
              query: supplierText,
            ),
    );
    return _startBothSources(token, supplierText);
  }

  /// Queues one exact C code / MPN for on-demand fetch and follows its state.
  ///
  /// [query] is explicit so a screen can fetch its OWN term instead of whatever
  /// this list currently holds. [catalogCode] is passed only after the operator
  /// chooses among the server's candidates. [refresh] re-fetches one code that
  /// is already in the library - never a list.
  Future<void> startFetch({
    String? query,
    String? catalogCode,
    bool refresh = false,
  }) {
    final fallback = catalogCode == null
        ? (state.fetchSuggestion?.query ?? state.query.text)
        : (state.fetchSuggestion?.query ??
            state.fetchStatus?.query ??
            state.query.text);
    final text = (query ?? fallback).trim();
    if (text.isEmpty) return Future<void>.value();
    return _fetch.start(query: text, catalogCode: catalogCode, refresh: refresh);
  }

  /// Re-submits a "multiple candidates" result with the operator's choice.
  Future<void> chooseFetchCandidate(CatalogFetchCandidate candidate) {
    if (candidate.catalogCode.isEmpty) return Future<void>.value();
    return startFetch(catalogCode: candidate.catalogCode);
  }

  /// Asks the server again about a task retained after a query switch.
  ///
  /// Explicit human action only: nothing is submitted, and the list is not
  /// touched until the server answers.
  Future<void> resumeFetch() => _fetch.resume();

  /// Reloads the first page of the current query (used after a write).
  Future<void> refresh() {
    final token = ++_requestToken;
    _seenKeys.clear();
    _localReadyToken = 0;
    _pendingSupplier = null;
    final supplierText = _supplierQueryFor(state.query);
    state = state.copyWith(
      items: const <UnifiedItem>[],
      nextCursor: null,
      loading: true,
      loadingMore: false,
      error: null,
      errorCode: null,
      supplier: supplierText == null
          ? const SupplierSearchState()
          : SupplierSearchState(
              status: SupplierSearchStatus.loading,
              query: supplierText,
            ),
    );
    return _startBothSources(token, supplierText);
  }

  String? _supplierQueryFor(CatalogQuery query) {
    if (_supplierSearch == null) return null;
    return supplierSearchQuery(query.text);
  }

  /// Runs the local and supplier requests CONCURRENTLY.
  ///
  /// Neither future is allowed to fail the other: `_loadFirstPage` and
  /// `_loadSupplier` catch their own errors and only write their own state.
  Future<void> _startBothSources(int token, String? supplierText) {
    final futures = <Future<void>>[_loadFirstPage(token)];
    if (supplierText != null) {
      futures.add(_loadSupplier(token, supplierText));
    }
    return Future.wait(futures);
  }

  /// Appends the next page (no-op while a request is running or at the end).
  Future<void> loadMore() async {
    if (state.loading || state.loadingMore || !state.hasMore) return;
    final token = _requestToken;
    final cursor = state.nextCursor;
    state = state.copyWith(loadingMore: true, error: null);
    try {
      final page = await _api.search(state.query, cursor: cursor, limit: _pageSize);
      if (token != _requestToken) return;
      _onPageLoaded?.call(page.items);
      state = state.copyWith(
        items: _appendLocal(state.items, page.items),
        nextCursor: page.nextCursor,
        total: page.total > 0 ? page.total : state.total,
        loading: false,
        loadingMore: false,
        inventoryRevision: page.inventoryRevision,
        catalogRevision: page.catalogRevision,
      );
    } on LabApiException catch (error) {
      if (token != _requestToken) return;
      state = state.copyWith(loadingMore: false, error: error.message, errorCode: error.code);
    } catch (error) {
      if (token != _requestToken) return;
      state = state.copyWith(loadingMore: false, error: '$error');
    }
  }

  Future<void> _loadFirstPage(int token) async {
    try {
      final page = await _api.search(state.query, limit: _pageSize);
      if (token != _requestToken) return;
      _onPageLoaded?.call(page.items);
      _localReadyToken = token;
      var items = _appendLocal(const <UnifiedItem>[], page.items);
      final pending = _pendingSupplier;
      if (pending != null && pending.token == token) {
        items = mergeSupplierItems(
          items,
          pending.result.items,
          stockOnly: state.query.stockOnly,
        );
        _seenKeys
          ..clear()
          ..addAll(items.map((item) => item.itemKey));
        _pendingSupplier = null;
      }
      state = state.copyWith(
        items: items,
        nextCursor: page.nextCursor,
        total: page.total,
        loading: false,
        loadingMore: false,
        error: null,
        errorCode: null,
        inventoryRevision: page.inventoryRevision,
        catalogRevision: page.catalogRevision,
        fetchSuggestion: page.fetchSuggestion,
      );
    } on LabApiException catch (error) {
      if (token != _requestToken) return;
      state = state.copyWith(
        loading: false,
        loadingMore: false,
        error: error.message,
        errorCode: error.code,
      );
    } catch (error) {
      if (token != _requestToken) return;
      state = state.copyWith(
        loading: false,
        loadingMore: false,
        error: '$error',
      );
    }
  }

  /// Fetches the supplier half. It never touches the local list's error state.
  Future<void> _loadSupplier(int token, String text) async {
    final call = _supplierSearch;
    if (call == null) return;
    try {
      final result = await call(
        text,
        limit: LabApiClient.defaultSupplierLimit,
      ).timeout(_supplierTimeout);
      if (!mounted || token != _requestToken) return;
      _applySupplierResult(token, result);
    } on TimeoutException {
      _failSupplier(token, '立创查询超时，本地结果不受影响。');
    } on LabApiException catch (error) {
      final message = error.message.trim();
      _failSupplier(
        token,
        message.isEmpty ? '立创查询暂时不可用，本地结果不受影响。' : '立创查询暂时不可用：$message',
      );
    } catch (_) {
      _failSupplier(token, '立创查询暂时不可用，本地结果不受影响。');
    }
  }

  void _applySupplierResult(int token, SupplierSearchResult result) {
    state = state.copyWith(supplier: SupplierSearchState.fromResult(result));
    if (_localReadyToken != token) {
      // The local first page is still in flight. Hold the supplier rows so the
      // screen paints local results first; the local completion merges them.
      _pendingSupplier = (token: token, result: result);
      return;
    }
    _mergeSupplierRows(result);
  }

  void _mergeSupplierRows(SupplierSearchResult result) {
    final items = mergeSupplierItems(
      state.items,
      result.items,
      stockOnly: state.query.stockOnly,
    );
    _seenKeys
      ..clear()
      ..addAll(items.map((item) => item.itemKey));
    state = state.copyWith(items: items);
  }

  void _failSupplier(int token, String message) {
    if (!mounted || token != _requestToken) return;
    _pendingSupplier = null;
    state = state.copyWith(
      supplier: SupplierSearchState(
        status: SupplierSearchStatus.unavailable,
        kind: state.supplier.kind,
        query: state.supplier.query,
        coverage: state.supplier.coverage,
        message: message,
      ),
    );
  }

  /// Appends LOCAL rows, upgrading a supplier-only card in place.
  ///
  /// De-duplication is by canonical C code first (a local page may arrive after
  /// the supplier already showed that code), then by identity for rows without a
  /// usable code. Rows with no identity at all are never merged.
  List<UnifiedItem> _appendLocal(
    List<UnifiedItem> existing,
    List<UnifiedItem> incoming,
  ) {
    final result = mergeLocalItems(existing, incoming);
    _seenKeys
      ..clear()
      ..addAll(result.map((item) => item.itemKey));
    return result;
  }
}

/// The supplier half of a catalog search.
///
/// A function seam (not a widget seam): the same search runs from the catalog
/// screen and from every shared picker field. Tests override this provider to
/// emulate the supplier without any network.
typedef SupplierSearchCall = Future<SupplierSearchResult> Function(
  String query, {
  int limit,
});

final catalogSupplierSearchProvider = Provider<SupplierSearchCall>((ref) {
  // Account / server / database / company switches rebuild the API client and
  // therefore this function; old in-flight supplier responses are discarded by
  // the notifier / field sequence guards.
  ref.watch(effectiveSessionScopeProvider);
  final api = ref.watch(labApiProvider);
  return (query, {int limit = LabApiClient.defaultSupplierLimit}) =>
      api.supplierSearch(query, limit: limit);
});

/// The unified list, wired to the authenticated API and auto-refreshed after a
/// successful stock write.
final catalogProvider = StateNotifierProvider<CatalogNotifier, CatalogState>((ref) {
  // Session isolation: switching server / database / account / company rebuilds
  // this notifier, dropping the previous session's rows, cursor and filters.
  ref.watch(effectiveSessionScopeProvider);
  final api = ref.watch(labApiProvider);
  final cacheWriter = ref.watch(catalogCacheWriterProvider);
  final notifier = CatalogNotifier(
    api: api,
    // Cache the PUBLIC part of what was actually looked at, so a later cold start
    // can offer the offline library (business fields are stripped by the store).
    // Fire-and-forget through the writer seam: no disk I/O on the UI path.
    onPageLoaded: cacheWriter.savePublicPage,
    supplierSearch: ref.watch(catalogSupplierSearchProvider),
  );

  ref.listen<DataRevision>(dataRevisionProvider, (previous, next) {
    if (previous?.sequence == next.sequence) return;
    unawaited(notifier.refresh());
  });

  return notifier;
});
/// Query currently applied to the unified list (for the filter UI).
final catalogQueryProvider = Provider<CatalogQuery>((ref) {
  return ref.watch(catalogProvider.select((state) => state.query));
});

/// Category navigation tree. Fetched once, refreshed on demand.
final catalogCategoriesProvider =
    FutureProvider<List<CatalogCategory>>((ref) async {
  ref.watch(effectiveSessionScopeProvider);
  final api = ref.watch(labApiProvider);
  return api.categories();
});

/// Available filter values for the CURRENT query.
///
/// Watches only the query object, so appending a page does not re-request the
/// facets.
final catalogFacetsProvider = FutureProvider<CatalogFacets>((ref) async {
  ref.watch(effectiveSessionScopeProvider);
  final query = ref.watch(catalogProvider.select((state) => state.query));
  final api = ref.watch(labApiProvider);
  return api.facets(query);
});

/// Full detail of one card, with an offline fallback.
///
/// Online path: the live `/lab/api/catalog/detail` payload is fetched AND saved
/// to the local metadata cache, so a later offline open still shows the
/// parameters and the manual list (caching the file bytes alone would leave a
/// cached manual unreachable).
///
/// Offline path: when the server cannot be reached at all, the cached payload is
/// returned with [fromCache] set, and the screen says so explicitly. A
/// permission or session failure is NOT replaced by cached content.
class CachedDetailResult {
  const CachedDetailResult({
    required this.detail,
    required this.fromCache,
    this.savedAt,
    this.offlineError,
  });

  final CatalogDetail detail;

  /// True when this is the locally cached snapshot, not live server data.
  final bool fromCache;

  final DateTime? savedAt;

  /// Why the live request failed (shown next to the offline banner).
  final String? offlineError;
}

final catalogDetailProvider =
    FutureProvider.autoDispose.family<CachedDetailResult, String>((ref, itemKey) async {
  ref.watch(dataRevisionProvider);
  // Offline snapshots are stored per session scope, and a scope change must
  // re-request rather than serve the previous operator's cached detail.
  ref.watch(effectiveSessionScopeProvider);
  final api = ref.watch(labApiProvider);
  final cache = ref.watch(assetCacheProvider);

  try {
    final data = await api.detailJson(itemKey);
    // Persistence goes through the writer seam and is never awaited: showing the
    // detail must not wait on disk I/O, and a cache failure must not fail the
    // screen (a widget test overrides the writer, so no file I/O happens there).
    ref.read(catalogCacheWriterProvider).saveDetail(itemKey, data);
    return CachedDetailResult(
      detail: CatalogDetail.fromJson(data),
      fromCache: false,
    );
  } catch (error) {
    if (!isOfflineFailure(error)) rethrow;
    final cached = await cache.readDetail(itemKey);
    if (cached == null) rethrow;
    return CachedDetailResult(
      detail: CatalogDetail.fromJson(cached.data),
      fromCache: true,
      savedAt: cached.savedAt,
      offlineError: describeLabError(error),
    );
  }
});

/// The list row matching [itemKey], when the operator arrived from the list.
///
/// Lets the detail screen paint the card instantly while the detail request is
/// still in flight; it is never used as a substitute for server data.
final catalogRowProvider = Provider.family<UnifiedItem?, String>((ref, itemKey) {
  final items = ref.watch(catalogProvider.select((state) => state.items));
  for (final item in items) {
    if (item.itemKey == itemKey) return item;
  }
  return null;
});
