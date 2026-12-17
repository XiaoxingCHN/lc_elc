import 'dart:async';
import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../../config/odoo_config.dart';
import '../../../models/lab_api_exception.dart';
import '../../../providers/auth_provider.dart';
import '../../../services/lab_api_client.dart';
import '../../../services/login_memory_store.dart';
import '../models/ibom.dart';
import '../models/project.dart';
import '../services/asset_cache.dart';
import 'lab_errors.dart';
import 'unified_providers.dart';

/// Fire-and-forget cache writer for project & iBOM read-only snapshots.
///
/// Mirrors [CatalogCacheWriter] so live screens never block on disk I/O and
/// widget tests can override or swap the seam cleanly.
abstract class ProjectCacheWriter {
  void saveScopedJson(String cacheKey, Map<String, dynamic> data);
}

class StoreProjectCacheWriter implements ProjectCacheWriter {
  StoreProjectCacheWriter({required this._assetCache});

  final AssetCacheStore _assetCache;

  @override
  void saveScopedJson(String cacheKey, Map<String, dynamic> data) {
    _assetCache.saveScopedJson(cacheKey, data).catchError((Object _) {});
  }
}

final projectCacheWriterProvider = Provider<ProjectCacheWriter>((ref) {
  return StoreProjectCacheWriter(assetCache: ref.watch(assetCacheProvider));
});

/// SharedPreferences factory, injectable for tests.
final sharedPreferencesFactoryProvider =
    Provider<Future<SharedPreferences> Function()>(
      (ref) => SharedPreferences.getInstance,
    );

/// Checks the 10-day re-authentication policy before returning cached
/// session-scoped project/iBOM data offline.
void assertProjectCacheFresh(Ref ref) {
  final scope = ref.read(effectiveSessionScopeProvider);
  if (!scope.isSignedIn) {
    throw const LabApiException(
      code: 'NOT_AUTHENTICATED',
      message: '当前未登录，离线状态下不能读取项目或 iBOM 缓存。',
    );
  }
  final auth = ref.read(authProvider);
  final lastLoginMs = auth.savedAccount?.lastSuccessfulLoginAt;
  if (lastLoginMs != null) {
    final freshness = evaluateCredentialFreshness(
      lastSuccessfulLoginAtMs: lastLoginMs,
      now: ref.read(clockProvider)(),
      validity: OdooConfig.rememberLoginValidity,
    );
    if (freshness == CredentialFreshness.expired ||
        freshness == CredentialFreshness.clockSkew) {
      throw const LabApiException(
        code: 'SESSION_EXPIRED',
        message: '距离上次成功登录已超过 10 天（或系统时间异常），请重新登录后再查看项目与 iBOM。',
      );
    }
  }
}

// -----------------------------------------------------------------------------
// Projects list
// -----------------------------------------------------------------------------

class ProjectsListState {
  const ProjectsListState({
    this.query = '',
    this.projects = const <LabProject>[],
    this.nextCursor,
    this.loading = false,
    this.loadingMore = false,
    this.fromCache = false,
    this.savedAt,
    this.offlineError,
    this.error,
    this.errorCode,
  });

  final String query;
  final List<LabProject> projects;
  final String? nextCursor;
  final bool loading;
  final bool loadingMore;
  final bool fromCache;
  final DateTime? savedAt;
  final String? offlineError;
  final String? error;
  final String? errorCode;

  bool get hasMore => nextCursor != null && nextCursor!.isNotEmpty;
  bool get isEmpty => !loading && projects.isEmpty && error == null;

  ProjectsListState copyWith({
    String? query,
    List<LabProject>? projects,
    Object? nextCursor = _unset,
    bool? loading,
    bool? loadingMore,
    bool? fromCache,
    Object? savedAt = _unset,
    Object? offlineError = _unset,
    Object? error = _unset,
    Object? errorCode = _unset,
  }) {
    return ProjectsListState(
      query: query ?? this.query,
      projects: projects ?? this.projects,
      nextCursor: identical(nextCursor, _unset)
          ? this.nextCursor
          : nextCursor as String?,
      loading: loading ?? this.loading,
      loadingMore: loadingMore ?? this.loadingMore,
      fromCache: fromCache ?? this.fromCache,
      savedAt: identical(savedAt, _unset) ? this.savedAt : savedAt as DateTime?,
      offlineError: identical(offlineError, _unset)
          ? this.offlineError
          : offlineError as String?,
      error: identical(error, _unset) ? this.error : error as String?,
      errorCode: identical(errorCode, _unset)
          ? this.errorCode
          : errorCode as String?,
    );
  }

  static const Object _unset = Object();
}

class ProjectsListNotifier extends StateNotifier<ProjectsListState> {
  ProjectsListNotifier({
    required this._ref,
    required this._api,
    required this._cache,
    required this._writer,
  }) : super(const ProjectsListState(loading: true)) {
    unawaited(refresh());
  }

  static const String _cacheKey = 'projects:list:v1';

  final Ref _ref;
  final LabApiClient _api;
  final AssetCacheStore _cache;
  final ProjectCacheWriter _writer;
  int _token = 0;

  Future<void> setQuery(String query) {
    final trimmed = query.trim();
    if (trimmed == state.query && !state.loading) {
      return Future<void>.value();
    }
    state = state.copyWith(query: trimmed);
    return refresh();
  }

  Future<void> refresh() async {
    final token = ++_token;
    state = state.copyWith(
      loading: true,
      loadingMore: false,
      error: null,
      errorCode: null,
      offlineError: null,
    );
    try {
      final page = await _api.projectsList(
        query: state.query.isEmpty ? null : state.query,
        limit: 50,
      );
      if (token != _token || !mounted) return;
      if (state.query.isEmpty) {
        _writer.saveScopedJson(_cacheKey, <String, dynamic>{
          'projects': page.projects.map((p) => p.raw).toList(),
          'next_cursor': page.nextCursor,
        });
      }
      state = state.copyWith(
        projects: page.projects,
        nextCursor: page.nextCursor,
        loading: false,
        loadingMore: false,
        fromCache: false,
        savedAt: null,
        offlineError: null,
        error: null,
        errorCode: null,
      );
    } catch (error) {
      if (token != _token || !mounted) return;
      if (isOfflineFailure(error)) {
        try {
          assertProjectCacheFresh(_ref);
          final cached = await _cache.readScopedJson(_cacheKey);
          if (token != _token || !mounted) return;
          if (cached != null) {
            final page = ProjectPage.fromJson(cached.data);
            final q = state.query.toLowerCase();
            final filtered = q.isEmpty
                ? page.projects
                : page.projects
                      .where(
                        (p) =>
                            p.name.toLowerCase().contains(q) ||
                            p.description.toLowerCase().contains(q) ||
                            p.ownerName.toLowerCase().contains(q),
                      )
                      .toList();
            state = state.copyWith(
              projects: filtered,
              nextCursor: null,
              loading: false,
              loadingMore: false,
              fromCache: true,
              savedAt: cached.savedAt,
              offlineError: describeLabError(error),
              error: null,
              errorCode: null,
            );
            return;
          }
        } on LabApiException catch (policyError) {
          state = state.copyWith(
            loading: false,
            error: policyError.message,
            errorCode: policyError.code,
          );
          return;
        }
      }
      state = state.copyWith(
        loading: false,
        loadingMore: false,
        error: error is LabApiException ? error.message : describeLabError(error),
        errorCode: error is LabApiException ? error.code : null,
      );
    }
  }

  Future<void> loadMore() async {
    if (state.loading || state.loadingMore || !state.hasMore || state.fromCache) {
      return;
    }
    final token = _token;
    state = state.copyWith(loadingMore: true, error: null);
    try {
      final page = await _api.projectsList(
        query: state.query.isEmpty ? null : state.query,
        cursor: state.nextCursor,
        limit: 50,
      );
      if (token != _token || !mounted) return;
      final existingIds = state.projects.map((p) => p.id).toSet();
      final combined = <LabProject>[
        ...state.projects,
        ...page.projects.where((p) => !existingIds.contains(p.id)),
      ];
      state = state.copyWith(
        projects: combined,
        nextCursor: page.nextCursor,
        loadingMore: false,
      );
    } on LabApiException catch (error) {
      if (token != _token || !mounted) return;
      state = state.copyWith(
        loadingMore: false,
        error: error.message,
        errorCode: error.code,
      );
    } catch (error) {
      if (token != _token || !mounted) return;
      state = state.copyWith(
        loadingMore: false,
        error: describeLabError(error),
      );
    }
  }
}

final projectsListProvider =
    StateNotifierProvider<ProjectsListNotifier, ProjectsListState>((ref) {
      ref.watch(effectiveSessionScopeProvider);
      return ProjectsListNotifier(
        ref: ref,
        api: ref.watch(labApiProvider),
        cache: ref.watch(assetCacheProvider),
        writer: ref.watch(projectCacheWriterProvider),
      );
    });

// -----------------------------------------------------------------------------
// Project detail + occupancy + shortage + assets
// -----------------------------------------------------------------------------

class CachedProjectDetailResult {
  const CachedProjectDetailResult({
    required this.detail,
    required this.fromCache,
    this.savedAt,
    this.offlineError,
  });

  final LabProjectDetail detail;
  final bool fromCache;
  final DateTime? savedAt;
  final String? offlineError;
}

final projectDetailProvider = FutureProvider.autoDispose
    .family<CachedProjectDetailResult, int>((ref, projectId) async {
      ref.watch(effectiveSessionScopeProvider);
      final api = ref.watch(labApiProvider);
      final cache = ref.watch(assetCacheProvider);
      final writer = ref.watch(projectCacheWriterProvider);
      final cacheKey = 'project:detail:$projectId';

      try {
        final raw = await api.projectDetail(projectId);
        writer.saveScopedJson(cacheKey, raw);
        return CachedProjectDetailResult(
          detail: LabProjectDetail.fromJson(raw),
          fromCache: false,
        );
      } catch (error) {
        if (!isOfflineFailure(error)) rethrow;
        assertProjectCacheFresh(ref);
        final cached = await cache.readScopedJson(cacheKey);
        if (cached == null) rethrow;
        return CachedProjectDetailResult(
          detail: LabProjectDetail.fromJson(cached.data),
          fromCache: true,
          savedAt: cached.savedAt,
          offlineError: describeLabError(error),
        );
      }
    });

final projectOccupancyProvider = FutureProvider.autoDispose
    .family<LabProjectOccupancy, int>((ref, projectId) async {
      ref.watch(dataRevisionProvider);
      ref.watch(effectiveSessionScopeProvider);
      final api = ref.watch(labApiProvider);
      return api.projectOccupancy(projectId);
    });

final projectShortageProvider = FutureProvider.autoDispose
    .family<LabProjectShortage, int>((ref, projectId) async {
      ref.watch(dataRevisionProvider);
      ref.watch(effectiveSessionScopeProvider);
      final api = ref.watch(labApiProvider);
      return api.projectShortage(projectId);
    });

typedef ProjectAssetsArgs = ({int projectId, int? boardId});

final projectAssetsProvider = FutureProvider.autoDispose
    .family<List<LabProjectAsset>, ProjectAssetsArgs>((ref, args) async {
      ref.watch(effectiveSessionScopeProvider);
      final api = ref.watch(labApiProvider);
      return api.projectAssets(args.projectId, boardId: args.boardId);
    });

// -----------------------------------------------------------------------------
// Board 2D iBOM + read-only offline snapshot
// -----------------------------------------------------------------------------

typedef BoardIbomArgs = ({int projectId, int boardId});

class CachedIbomResult {
  const CachedIbomResult({
    required this.board,
    required this.fromCache,
    this.savedAt,
    this.offlineError,
  });

  final IbomBoardData board;
  final bool fromCache;
  final DateTime? savedAt;
  final String? offlineError;
}

final boardIbomProvider = FutureProvider.autoDispose
    .family<CachedIbomResult, BoardIbomArgs>((ref, args) async {
      ref.watch(dataRevisionProvider);
      ref.watch(effectiveSessionScopeProvider);
      final api = ref.watch(labApiProvider);
      final cache = ref.watch(assetCacheProvider);
      final writer = ref.watch(projectCacheWriterProvider);
      final cacheKey = 'ibom:${args.projectId}:${args.boardId}';

      try {
        final raw = await api.boardIbomGetJson(
          args.boardId,
          projectId: args.projectId,
        );
        final parsed = IbomBoardData.fromJson(raw);
        if (parsed.hasIbom && parsed.layout != null) {
          writer.saveScopedJson(cacheKey, raw);
        }
        return CachedIbomResult(board: parsed, fromCache: false);
      } catch (error) {
        if (!isOfflineFailure(error)) rethrow;
        assertProjectCacheFresh(ref);
        final cached = await cache.readScopedJson(cacheKey);
        if (cached == null) rethrow;
        return CachedIbomResult(
          board: IbomBoardData.fromJson(cached.data),
          fromCache: true,
          savedAt: cached.savedAt,
          offlineError: describeLabError(error),
        );
      }
    });

// -----------------------------------------------------------------------------
// Local soldering / prep progress (SharedPreferences only, never writes server)
// -----------------------------------------------------------------------------

class IbomProgressState {
  const IbomProgressState({
    this.prepared = const <String>{},
    this.soldered = const <String>{},
    this.loaded = false,
  });

  final Set<String> prepared;
  final Set<String> soldered;
  final bool loaded;

  bool isPrepared(String designator) => prepared.contains(designator);
  bool isSoldered(String designator) => soldered.contains(designator);

  bool allPrepared(Iterable<String> designators) {
    var any = false;
    for (final d in designators) {
      any = true;
      if (!prepared.contains(d)) return false;
    }
    return any;
  }

  bool allSoldered(Iterable<String> designators) {
    var any = false;
    for (final d in designators) {
      any = true;
      if (!soldered.contains(d)) return false;
    }
    return any;
  }

  int countPrepared(Iterable<String> designators) =>
      designators.where(prepared.contains).length;

  int countSoldered(Iterable<String> designators) =>
      designators.where(soldered.contains).length;
}

class IbomProgressNotifier extends StateNotifier<IbomProgressState> {
  IbomProgressNotifier({
    required this.storageKey,
    required this._prefsFactory,
  }) : super(const IbomProgressState()) {
    unawaited(_load());
  }

  final String storageKey;
  final Future<SharedPreferences> Function() _prefsFactory;

  Future<void> _load() async {
    try {
      final prefs = await _prefsFactory();
      final raw = prefs.getString(storageKey);
      if (!mounted) return;
      if (raw == null || raw.isEmpty) {
        state = const IbomProgressState(loaded: true);
        return;
      }
      final decoded = jsonDecode(raw);
      if (decoded is! Map) {
        state = const IbomProgressState(loaded: true);
        return;
      }
      final prepared = <String>{
        for (final entry in (decoded['prepared'] as List? ?? const []))
          if (entry != null) entry.toString(),
      };
      final soldered = <String>{
        for (final entry in (decoded['soldered'] as List? ?? const []))
          if (entry != null) entry.toString(),
      };
      state = IbomProgressState(
        prepared: prepared,
        soldered: soldered,
        loaded: true,
      );
    } catch (_) {
      if (mounted) state = const IbomProgressState(loaded: true);
    }
  }

  Future<void> _save() async {
    try {
      final prefs = await _prefsFactory();
      await prefs.setString(
        storageKey,
        jsonEncode(<String, dynamic>{
          'prepared': state.prepared.toList()..sort(),
          'soldered': state.soldered.toList()..sort(),
        }),
      );
    } catch (_) {
      // Best-effort local persistence.
    }
  }

  Future<void> togglePrepared(String designator) =>
      toggleGroupPrepared(<String>[designator]);

  Future<void> toggleSoldered(String designator) =>
      toggleGroupSoldered(<String>[designator]);

  Future<void> toggleGroupPrepared(List<String> designators) async {
    final clean = designators.where((d) => d.isNotEmpty).toList();
    if (clean.isEmpty) return;
    final next = Set<String>.of(state.prepared);
    final allDone = clean.every(next.contains);
    if (allDone) {
      next.removeAll(clean);
    } else {
      next.addAll(clean);
    }
    state = IbomProgressState(
      prepared: next,
      soldered: state.soldered,
      loaded: true,
    );
    await _save();
  }

  Future<void> toggleGroupSoldered(List<String> designators) async {
    final clean = designators.where((d) => d.isNotEmpty).toList();
    if (clean.isEmpty) return;
    final nextSoldered = Set<String>.of(state.soldered);
    final nextPrepared = Set<String>.of(state.prepared);
    final allDone = clean.every(nextSoldered.contains);
    if (allDone) {
      nextSoldered.removeAll(clean);
    } else {
      nextSoldered.addAll(clean);
      // Marking soldered implies prepared for convenience.
      nextPrepared.addAll(clean);
    }
    state = IbomProgressState(
      prepared: nextPrepared,
      soldered: nextSoldered,
      loaded: true,
    );
    await _save();
  }

  Future<void> clearAll() async {
    state = const IbomProgressState(loaded: true);
    await _save();
  }
}

final ibomProgressProvider = StateNotifierProvider.autoDispose
    .family<IbomProgressNotifier, IbomProgressState, String>((ref, storageKey) {
      return IbomProgressNotifier(
        storageKey: storageKey,
        prefsFactory: ref.watch(sharedPreferencesFactoryProvider),
      );
    });
