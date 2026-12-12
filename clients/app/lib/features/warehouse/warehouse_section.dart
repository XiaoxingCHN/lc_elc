import 'package:flutter/material.dart';

/// The four top-level sections of the signed-in app.
///
/// Before this existed every signed-in entry landed on the component library and
/// the other flows were only reachable from a floating button or a detail page.
/// The operator asked for the work to be split by *what they are looking at*
/// (stock totals / where things physically are / the library itself / the
/// projects), so the shell owns exactly these four.
///
/// Order is the on-screen order and is deliberately stable: overview first
/// (what do I have), then the library (what is it), then locations (where is
/// it), then the projects (what am I building). This is the order the operator
/// sketched on 2026-12-06, which differs from the previous order by moving
/// 器件库 ahead of 仓位.
///
/// The fourth section used to be `manage` (库存管理, the six-operation
/// launcher). The operator's instruction was 「不需要专门开个作业」: an
/// operation is something you DO, not something you LOOK AT, so it no longer
/// owns a tab. Its routes are still reachable - the launcher lives on the
/// 器件库 screen now - and the tab that replaced it says what the operator
/// actually asked to see.
enum WarehouseSection {
  overview,
  catalog,
  locations,
  projects;

  /// Label drawn in the bottom tray.
  ///
  /// These four strings are the ones the operator wrote on the sketch. They are NOT all
  /// the same length, and that is the point: the tray boxes size to their label
  /// (the dock tab label), so a longer label simply fills its slot. The old comment
  /// here said "two characters each so four fit a 320 px phone" - that was both
  /// untrue (器件库 was three) and, since the tray was rebuilt, no longer the
  /// binding constraint.
  String get label {
    switch (this) {
      case WarehouseSection.overview:
        return '库存概览';
      case WarehouseSection.catalog:
        return '器件库';
      case WarehouseSection.locations:
        return '仓位';
      case WarehouseSection.projects:
        return '项目';
    }
  }

  /// Longer label used by the dropdown fallback and the accessibility
  /// description, so a screen-reader user never hears only 「仓位」.
  String get description {
    switch (this) {
      case WarehouseSection.overview:
        return '库存概览';
      case WarehouseSection.catalog:
        return '器件库';
      case WarehouseSection.locations:
        return '仓位速览';
      case WarehouseSection.projects:
        return '项目';
    }
  }

  /// Branch index this section occupies in the shell route.
  ///
  /// It is the enum index, and [warehouseBranches] is declared in enum order,
  /// so the two can never drift apart silently.
  int get branchIndex => index;
}
