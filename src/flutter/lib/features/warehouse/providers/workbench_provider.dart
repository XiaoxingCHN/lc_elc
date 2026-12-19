import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../models/lab_api_exception.dart';
import '../../unified/providers/lab_errors.dart';
import '../../unified/providers/unified_providers.dart';
import '../models/workbench_summary.dart';

/// Loads `/lab/api/workbench/summary`.
///
/// Only authentication/session failures propagate. Missing endpoints, older
/// servers, transport failures and malformed payloads become an honest
/// [WorkbenchSummary.unavailable] state so the summary cards below stay usable
/// and the client never fabricates tasks or permissions.
final workbenchSummaryProvider = FutureProvider<WorkbenchSummary>((ref) async {
  ref.watch(dataRevisionProvider);
  ref.watch(effectiveSessionScopeProvider);
  final api = ref.watch(labApiProvider);

  try {
    return WorkbenchSummary.fromJson(await api.workbenchSummary());
  } on LabSessionExpiredException {
    rethrow;
  } on LabApiException catch (error) {
    if (error.code == 'UNAUTHORIZED' ||
        error.code == 'SESSION_INVALID' ||
        error.code == 'NOT_AUTHENTICATED') {
      rethrow;
    }
    return WorkbenchSummary.unavailable(error.message);
  } on StateError catch (error) {
    return WorkbenchSummary.unavailable(error.message);
  } catch (error) {
    return WorkbenchSummary.unavailable(describeLabError(error));
  }
});
