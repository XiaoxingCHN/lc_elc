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
