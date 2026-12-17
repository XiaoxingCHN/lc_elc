import 'identity.dart';
import 'json_read.dart';

/// Kind of a team part note (`lab.part.note`).
enum PartNoteKind {
  pitfall('pitfall', '避坑'),
  substitute('substitute', '平替'),
  doc('doc', '资料');

  const PartNoteKind(this.wireValue, this.label);

  final String wireValue;
  final String label;

  static PartNoteKind parse(Object? raw) {
    final text = (asString(raw) ?? '').toLowerCase().trim();
    switch (text) {
      case 'substitute':
        return PartNoteKind.substitute;
      case 'doc':
        return PartNoteKind.doc;
      case 'pitfall':
      default:
        return PartNoteKind.pitfall;
    }
  }
}

/// One team part note from `/lab/api/catalog/notes/{list,create}`.
class LabPartNote {
  const LabPartNote({
    required this.id,
    this.catalogCode,
    this.productTemplateId,
    required this.kind,
    required this.kindLabel,
    this.title = '',
    required this.body,
    this.substituteCode,
    this.active = true,
    this.authorId,
    this.authorName = '',
    this.canArchive = false,
    this.createDate = '',
    this.writeDate = '',
    this.raw = const <String, dynamic>{},
  });

  final int id;
  final String? catalogCode;
  final int? productTemplateId;
  final PartNoteKind kind;
  final String kindLabel;
  final String title;
  final String body;
  final String? substituteCode;
  final bool active;
  final int? authorId;
  final String authorName;
  final bool canArchive;
  final String createDate;
  final String writeDate;
  final Map<String, dynamic> raw;

  bool get hasSubstituteCode =>
      substituteCode != null && substituteCode!.isNotEmpty;

  /// Canonical item key to navigate to the substitute part's detail screen.
  String? get substituteItemKey =>
      hasSubstituteCode ? 'lcsc:${substituteCode!}' : null;

  /// Compact date/time string suitable for display under a note card.
  String get displayDate {
    final source = createDate.isNotEmpty ? createDate : writeDate;
    if (source.isEmpty) return '';
    final parsed = asDateTime(source);
    if (parsed == null) {
      return source.length >= 16 ? source.substring(0, 16) : source;
    }
    final local = parsed.toLocal();
    String two(int v) => v.toString().padLeft(2, '0');
    return '${local.year}-${two(local.month)}-${two(local.day)} '
        '${two(local.hour)}:${two(local.minute)}';
  }

  factory LabPartNote.fromJson(Map<String, dynamic> json) {
    final kind = PartNoteKind.parse(json['kind']);
    final rawSub = firstString(json, const ['substitute_code']);
    final normSub = rawSub == null ? null : normalizeCatalogCode(rawSub);
    final rawCode = firstString(json, const ['catalog_code']);
    final normCode = rawCode == null ? null : normalizeCatalogCode(rawCode);
    final rawBody = json['body'];
    final bodyText = rawBody is String
        ? rawBody.trim()
        : (asString(rawBody) ?? '');
    return LabPartNote(
      id: firstInt(json, const ['note_id', 'id']) ?? 0,
      catalogCode: normCode != null && normCode.isNotEmpty ? normCode : rawCode,
      productTemplateId: firstInt(json, const [
        'product_tmpl_id',
        'product_template_id',
      ]),
      kind: kind,
      kindLabel: firstString(json, const ['kind_label']) ?? kind.label,
      title: firstString(json, const ['title']) ?? '',
      body: bodyText,
      substituteCode: normSub != null && isUsableCatalogCode(normSub)
          ? normSub
          : (rawSub != null && rawSub.isNotEmpty ? rawSub.toUpperCase() : null),
      active: asBool(json['active'], fallback: true),
      authorId: firstInt(json, const ['author_id']),
      authorName: firstString(json, const ['author_name']) ?? '',
      canArchive: asBool(json['can_archive']),
      createDate: firstString(json, const ['create_date', 'created_at']) ?? '',
      writeDate: firstString(json, const ['write_date', 'updated_at']) ?? '',
      raw: json,
    );
  }
}

/// Counts per note kind returned by `/lab/api/catalog/notes/list`.
class PartNoteCounts {
  const PartNoteCounts({
    required this.pitfall,
    required this.substitute,
    required this.doc,
    required this.total,
  });

  final int pitfall;
  final int substitute;
  final int doc;
  final int total;

  static const PartNoteCounts zero = PartNoteCounts(
    pitfall: 0,
    substitute: 0,
    doc: 0,
    total: 0,
  );

  int countFor(PartNoteKind? kind) {
    if (kind == null) return total;
    switch (kind) {
      case PartNoteKind.pitfall:
        return pitfall;
      case PartNoteKind.substitute:
        return substitute;
      case PartNoteKind.doc:
        return doc;
    }
  }

  factory PartNoteCounts.fromNotes(List<LabPartNote> notes) {
    var p = 0;
    var s = 0;
    var d = 0;
    for (final note in notes) {
      switch (note.kind) {
        case PartNoteKind.pitfall:
          p++;
          break;
        case PartNoteKind.substitute:
          s++;
          break;
        case PartNoteKind.doc:
          d++;
          break;
      }
    }
    return PartNoteCounts(pitfall: p, substitute: s, doc: d, total: p + s + d);
  }

  factory PartNoteCounts.fromJson(
    Map<String, dynamic> json,
    List<LabPartNote> fallbackNotes,
  ) {
    if (json.isEmpty) return PartNoteCounts.fromNotes(fallbackNotes);
    final p = (asInt(json['pitfall']) ?? 0).clamp(0, 1 << 30);
    final s = (asInt(json['substitute']) ?? 0).clamp(0, 1 << 30);
    final d = (asInt(json['doc']) ?? 0).clamp(0, 1 << 30);
    final total = asInt(json['total']) ?? (p + s + d);
    return PartNoteCounts(
      pitfall: p,
      substitute: s,
      doc: d,
      total: total < 0 ? 0 : total,
    );
  }
}

/// Loaded state of team part notes for one item.
class PartNotesResult {
  const PartNotesResult({
    required this.notes,
    required this.counts,
    this.available = true,
    this.isOffline = false,
    this.unavailableReason,
  });

  final List<LabPartNote> notes;
  final PartNoteCounts counts;
  final bool available;
  final bool isOffline;
  final String? unavailableReason;

  factory PartNotesResult.unavailable(String reason) => PartNotesResult(
    notes: const <LabPartNote>[],
    counts: PartNoteCounts.zero,
    available: false,
    isOffline: false,
    unavailableReason: reason,
  );

  factory PartNotesResult.offline([String? reason]) => PartNotesResult(
    notes: const <LabPartNote>[],
    counts: PartNoteCounts.zero,
    available: false,
    isOffline: true,
    unavailableReason: reason ?? '离线状态下无法加载或修改团队笔记。',
  );

  factory PartNotesResult.fromJson(Map<String, dynamic> json) {
    final notes = asMapList(json['notes'])
        .map(LabPartNote.fromJson)
        .where((n) => n.id > 0 && n.body.isNotEmpty)
        .toList(growable: false);
    final counts = PartNoteCounts.fromJson(asMap(json['counts']), notes);
    return PartNotesResult(
      notes: notes,
      counts: counts,
      available: true,
      isOffline: false,
    );
  }
}
