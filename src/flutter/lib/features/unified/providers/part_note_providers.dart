import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../models/lab_api_exception.dart';
import '../../../services/lab_api_client.dart';
import '../models/part_note.dart';
import 'lab_errors.dart';
import 'unified_providers.dart';

/// Loads team part notes (`避坑 / 平替 / 资料`) for one canonical [itemKey]
/// (`lcsc:C123` or `lab:42`).
///
/// Degrades gracefully when connected to an older server that has not deployed
/// `/lab/api/catalog/notes/list` yet, or when offline (returns an honest
/// read-only/offline state without leaking uncached content or crashing).
final partNotesProvider = FutureProvider.autoDispose
    .family<PartNotesResult, String>((ref, itemKey) async {
      ref.watch(dataRevisionProvider);
      ref.watch(effectiveSessionScopeProvider);
      final api = ref.watch(labApiProvider);
      final key = itemKey.trim();
      if (key.isEmpty) {
        return PartNotesResult.unavailable('缺少器件标识');
      }

      try {
        return await api.catalogNotesList(
          itemKey: key,
          limit: LabApiClient.maxPageSize,
        );
      } on LabApiException catch (error) {
        if (error.code == 'UNAUTHORIZED') rethrow;
        if (error.code == 'HTTP_404') {
          return PartNotesResult.unavailable('服务器暂未开启器件笔记功能');
        }
        if (isOfflineFailure(error)) {
          return PartNotesResult.offline(error.message);
        }
        rethrow;
      } on StateError {
        return PartNotesResult.unavailable('暂未加载器件笔记');
      } catch (error) {
        if (isOfflineFailure(error)) {
          return PartNotesResult.offline(describeLabError(error));
        }
        rethrow;
      }
    });
