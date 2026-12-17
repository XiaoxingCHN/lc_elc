import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lab_inventory_client/features/warehouse/warehouse_section.dart';
import 'package:lab_inventory_client/features/warehouse/widgets/warehouse_section_switcher.dart';
import 'package:lab_inventory_client/ui/glass/glass_theme.dart';

/// The bottom navigation is the unified DOCK (see the operator's instruction
/// 「把四个收归到统一的dock栏」 and 「不需要这个小三角」): one glass pill, four
/// icon+label tabs, and a transparent capsule that slides to the selection.
/// These tests pin that - and that the old separate-box tray with its ring and
/// caret is gone.

Widget _host(Widget child) => MaterialApp(
      theme: buildGlassTheme(Brightness.dark),
      debugShowCheckedModeBanner: false,
      home: Scaffold(backgroundColor: const Color(0xFF070809), body: child),
    );

void main() {
  testWidgets('dock shows the four labels in enum order', (tester) async {
    await tester.pumpWidget(_host(const SizedBox(
      width: 390,
      child: WarehouseSectionSwitcher(
        value: WarehouseSection.catalog,
        onChanged: _noop,
      ),
    )));
    for (final label in <String>['库存概览', '器件库', '仓位', '项目']) {
      expect(find.text(label), findsOneWidget, reason: label);
    }
    expect(find.text('作业'), findsNothing);
    expect(find.text('库存'), findsNothing);
    expect(WarehouseSection.values, hasLength(4));
  });

  testWidgets('each tab carries an icon (a dock, not the old text-only tray)',
      (tester) async {
    await tester.pumpWidget(_host(const SizedBox(
      width: 390,
      child: WarehouseSectionSwitcher(
        value: WarehouseSection.overview,
        onChanged: _noop,
      ),
    )));
    expect(find.byIcon(Icons.dashboard), findsOneWidget);
    expect(find.byIcon(Icons.grid_view), findsOneWidget);
    expect(find.byIcon(Icons.location_on), findsOneWidget);
    expect(find.byIcon(Icons.folder), findsOneWidget);
  });

  testWidgets('tapping a tab reports that section', (tester) async {
    WarehouseSection? picked;
    await tester.pumpWidget(_host(SizedBox(
      width: 390,
      child: WarehouseSectionSwitcher(
        value: WarehouseSection.overview,
        onChanged: (section) => picked = section,
      ),
    )));
    await tester.tap(
        find.byKey(WarehouseSectionSwitcher.tabKey(WarehouseSection.locations)));
    await tester.pumpAndSettle();
    expect(picked, WarehouseSection.locations);
  });

  testWidgets('the highlight capsule slides from the first to the last tab',
      (tester) async {
    Future<Rect> pillFor(WarehouseSection value) async {
      await tester.pumpWidget(_host(SizedBox(
        width: 390,
        child: WarehouseSectionSwitcher(value: value, onChanged: _noop),
      )));
      await tester.pumpAndSettle();
      return tester.getRect(find.byKey(WarehouseSectionSwitcher.pillKey));
    }

    final first = await pillFor(WarehouseSection.overview);
    final last = await pillFor(WarehouseSection.projects);
    expect(last.left, greaterThan(first.left + 1),
        reason: 'the capsule must move right when the selection moves right');
    // One slot = (dock inner width)/4; the capsule spans exactly one slot.
    final inner = tester
        .getRect(find.byType(WarehouseSectionSwitcher))
        .width -
        2 * 12 /* outer padding */ -
        2 * WarehouseSectionSwitcher.innerPadding;
    expect(first.width, closeTo(inner / 4, 1.0));
  });

  testWidgets('each tab announces its LONG description for screen readers',
      (tester) async {
    await tester.pumpWidget(_host(const SizedBox(
      width: 390,
      child: WarehouseSectionSwitcher(
        value: WarehouseSection.overview,
        onChanged: _noop,
      ),
    )));
    final semantics = tester.ensureSemantics();
    // 仓位速览 is the location tab's description (its visible label is 仓位).
    expect(find.bySemanticsLabel('仓位速览'), findsOneWidget);
    expect(find.bySemanticsLabel('器件库'), findsOneWidget);
    semantics.dispose();
  });

  testWidgets('a tab keeps at least a 44px tap target', (tester) async {
    await tester.pumpWidget(_host(const SizedBox(
      width: 390,
      child: WarehouseSectionSwitcher(
        value: WarehouseSection.overview,
        onChanged: _noop,
      ),
    )));
    for (final section in WarehouseSection.values) {
      final rect = tester
          .getRect(find.byKey(WarehouseSectionSwitcher.tabKey(section)));
      expect(rect.height, greaterThanOrEqualTo(44),
          reason: '${section.name} tap target ${rect.height}px < 44');
    }
  });

  testWidgets('no caret is drawn any more', (tester) async {
    await tester.pumpWidget(_host(const SizedBox(
      width: 390,
      child: WarehouseSectionSwitcher(
        value: WarehouseSection.projects,
        onChanged: _noop,
      ),
    )));
    // The old tray drew the selected marker with a CustomPaint caret; the dock
    // uses the sliding capsule instead, so no caret painter exists here.
    expect(
      find.byWidgetPredicate((w) =>
          w is CustomPaint && w.painter != null && w.painter.runtimeType.toString().contains('Caret')),
      findsNothing,
    );
  });
}

void _noop(WarehouseSection _) {}
