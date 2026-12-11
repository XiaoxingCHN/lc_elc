import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lab_inventory_client/features/warehouse/warehouse_section.dart';
import 'package:lab_inventory_client/features/warehouse/widgets/warehouse_section_switcher.dart';
import 'package:lab_inventory_client/ui/glass/glass_theme.dart';
import 'package:lab_inventory_client/ui/glass/glass_tokens.dart';

/// The bottom tray as the operator sketched it (2026-12-06 示意图).
///
/// The sketches show the LAYOUT wanted, not measurements, so nothing here is
/// asserted as "matching the image". What they asked for: four SEPARATE
/// outlined rounded boxes with gaps between them, no icons, no fill, no capsule;
/// width follows the label length; the selected box keeps its grey outline and
/// gains a coloured ring OUTSIDE it plus a small right-pointing caret in the gap
/// that follows it.
///
/// Every measurement is taken under a REAL window size: an earlier probe wrapped
/// the widget in a `SizedBox` and read a 768 px viewport, which made the tray
/// look like it fitted when it does not.
void main() {
  void useScreen(WidgetTester tester, double width, {double height = 900}) {
    tester.view.devicePixelRatio = 1.0;
    tester.view.physicalSize = Size(width, height);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
  }

  Future<GlobalKey> pumpTray(
    WidgetTester tester, {
    required WarehouseSection value,
    ValueChanged<WarehouseSection>? onChanged,
    double width = 390,
    double textScale = 1.0,
  }) async {
    useScreen(tester, width);
    final key = GlobalKey();
    await tester.pumpWidget(
      MaterialApp(
        theme: buildGlassTheme(Brightness.dark),
        debugShowCheckedModeBanner: false,
        home: Builder(
          builder: (context) => MediaQuery(
            data: MediaQuery.of(context)
                .copyWith(textScaler: TextScaler.linear(textScale)),
            child: Scaffold(
              backgroundColor: const Color(0xFF070809),
              bottomNavigationBar: WarehouseSectionSwitcher(
                key: key,
                value: value,
                onChanged: onChanged ?? (_) {},
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    return key;
  }

  /// Every gesture box under [root], so a tap target is measured rather than
  /// inferred from the source.
  List<Size> gestureBoxes(RenderObject root) {
    final out = <Size>[];
    void walk(RenderObject n) {
      if (n is RenderSemanticsGestureHandler) out.add(n.size);
      n.visitChildren(walk);
    }

    walk(root);
    return out;
  }

  Rect boxRect(WidgetTester tester, WarehouseSection section) =>
      tester.getRect(find.byKey(WarehouseTrayTab.boxKey(section)));

  group('the four labels the operator wrote', () {
    testWidgets('the tray shows exactly 库存概览 / 器件库 / 仓位 / 项目',
        (tester) async {
      await pumpTray(tester, value: WarehouseSection.overview);

      for (final label in <String>['库存概览', '器件库', '仓位', '项目']) {
        expect(find.text(label), findsOneWidget, reason: label);
      }
      // The old two-character 库存 and the 作业 tab are gone.
      expect(find.text('库存'), findsNothing);
      expect(find.text('作业'), findsNothing);
      expect(WarehouseSection.values, hasLength(4));
    });

    test('the labels are the enum labels, in enum order', () {
      expect(
        WarehouseSection.values.map((s) => s.label).toList(),
        <String>['库存概览', '器件库', '仓位', '项目'],
      );
    });

    testWidgets('each tab announces its LONG description, not the short label',
        (tester) async {
      // The handle must be released INSIDE the test body: the framework
      // verifies handles before tearDowns run.
      final semantics = tester.ensureSemantics();
      try {
        await pumpTray(tester, value: WarehouseSection.locations);

        for (final section in WarehouseSection.values) {
          expect(
            find.bySemanticsLabel(section.description),
            findsWidgets,
            reason: '${section.description}: a screen-reader user must not hear '
                'only 「仓位」',
          );
        }
        // The drawn label is excluded from the tree, so 「仓位」 is not announced
        // twice - once as the short label and once as the description.
        expect(find.bySemanticsLabel('仓位'), findsNothing);
      } finally {
        semantics.dispose();
      }
    });
  });

  group('shape', () {
    testWidgets('no tab carries an icon', (tester) async {
      await pumpTray(tester, value: WarehouseSection.catalog);
      expect(
        find.descendant(
          of: find.byType(WarehouseSectionSwitcher),
          matching: find.byType(Icon),
        ),
        findsNothing,
        reason: 'the sketched tray is text-only; the old switcher put a 16px '
            'icon in front of every label',
      );
    });

    testWidgets('the four boxes are separate, with a gap between each pair',
        (tester) async {
      await pumpTray(tester, value: WarehouseSection.overview);

      final rects = <Rect>[
        for (final s in WarehouseSection.values) boxRect(tester, s),
      ];
      expect(rects, hasLength(4));

      for (var i = 1; i < rects.length; i++) {
        final gap = rects[i].left - rects[i - 1].right;
        expect(gap, greaterThanOrEqualTo(8),
            reason: 'box ${i - 1} and box $i touch (gap ${gap.toStringAsFixed(1)}px): '
                'the sketch shows four separate boxes, not one capsule');
      }
      // Every box is the same height, and all four sit on one line.
      final heights = rects.map((r) => r.height).toSet();
      expect(heights, hasLength(1), reason: 'heights $heights');
      final tops = rects.map((r) => r.top).toSet();
      expect(tops, hasLength(1), reason: 'tops $tops');
    });

    testWidgets('box width follows the label length', (tester) async {
      await pumpTray(tester, value: WarehouseSection.overview);

      final four = boxRect(tester, WarehouseSection.overview).width;
      final three = boxRect(tester, WarehouseSection.catalog).width;
      final two = boxRect(tester, WarehouseSection.locations).width;

      expect(four, greaterThan(three), reason: '库存概览 is 4 chars, 器件库 is 3');
      expect(three, greaterThan(two), reason: '器件库 is 3 chars, 仓位 is 2');
      // Width follows label length, so one extra character adds one glyph
      // advance (14.25 px at the tray font size) - not a sketch measurement,
      // just what "width follows the label" has to mean.
      expect(four - three, closeTo(three - two, 1.5),
          reason: 'each extra character must add the same width');
    });

    testWidgets('a box is an outline with no fill', (tester) async {
      await pumpTray(tester, value: WarehouseSection.overview);

      for (final s in WarehouseSection.values) {
        final container = tester.widget<Container>(
          find.byKey(WarehouseTrayTab.boxKey(s)),
        );
        final decoration = container.decoration! as BoxDecoration;
        expect(decoration.border, isNotNull, reason: '${s.name} must be outlined');
        expect(decoration.color, isNull,
            reason: '${s.name} must not be filled: the sketched box is an outline '
                'with nothing behind it');
        expect(decoration.gradient, isNull, reason: '${s.name} must not be filled');
      }
    });
  });

  group('selected state', () {
    testWidgets('only the selected tab draws the ring and the caret',
        (tester) async {
      await pumpTray(tester, value: WarehouseSection.catalog);

      expect(find.byKey(WarehouseTrayTab.ringKey(WarehouseSection.catalog)),
          findsOneWidget);
      expect(find.byKey(WarehouseTrayTab.caretKey(WarehouseSection.catalog)),
          findsOneWidget);

      for (final s in WarehouseSection.values
          .where((s) => s != WarehouseSection.catalog)) {
        expect(find.byKey(WarehouseTrayTab.ringKey(s)), findsNothing,
            reason: '${s.name} must not be ringed');
        expect(find.byKey(WarehouseTrayTab.caretKey(s)), findsNothing,
            reason: '${s.name} must not have a caret');
      }
    });

    testWidgets('the selected tab keeps its grey outline under the ring',
        (tester) async {
      await pumpTray(tester, value: WarehouseSection.projects);

      final container = tester.widget<Container>(
        find.byKey(WarehouseTrayTab.boxKey(WarehouseSection.projects)),
      );
      final decoration = container.decoration! as BoxDecoration;
      final border = decoration.border! as Border;
      expect(border.top.color, isNot(GlassPalette.dark.accentInk),
          reason: 'the sketch keeps the grey box and adds a ring OUTSIDE it; '
              'it does not recolour the box border');
    });

    testWidgets('the ring sits outside the box, not on it', (tester) async {
      await pumpTray(tester, value: WarehouseSection.locations);

      final box = boxRect(tester, WarehouseSection.locations);
      final ring = tester.getRect(
        find.byKey(WarehouseTrayTab.ringKey(WarehouseSection.locations)),
      );

      expect(ring.left, lessThan(box.left));
      expect(ring.right, greaterThan(box.right));
      expect(ring.top, lessThan(box.top));
      expect(ring.bottom, greaterThan(box.bottom));
      // A ring thin enough to read as an outline: 3-6 px of clearance at this
      // label size. This bounds the implementation's own value, it is not a
      // comparison against the sketch.
      expect(box.left - ring.left, greaterThanOrEqualTo(3));
      expect(box.left - ring.left, lessThanOrEqualTo(6));
    });

    testWidgets('the caret sits in the gap AFTER the selected tab, pointing right',
        (tester) async {
      await pumpTray(tester, value: WarehouseSection.catalog);

      final selected = boxRect(tester, WarehouseSection.catalog);
      final next = boxRect(tester, WarehouseSection.locations);
      final caret = tester.getRect(
        find.byKey(WarehouseTrayTab.caretKey(WarehouseSection.catalog)),
      );

      expect(caret.left, greaterThan(selected.right),
          reason: 'the caret is outside the selected box');
      expect(caret.right, lessThan(next.left),
          reason: 'the caret must not touch the next box');
      expect(caret.center.dy, closeTo(selected.center.dy, 2),
          reason: 'the caret is vertically centred on the selected box');
      // Taller than wide, because it is a triangle whose tip points right.
      expect(caret.height, greaterThan(caret.width));
    });

    testWidgets('selecting another tab does not move any box', (tester) async {
      await pumpTray(tester, value: WarehouseSection.overview);
      final before = <Rect>[
        for (final s in WarehouseSection.values) boxRect(tester, s),
      ];

      await pumpTray(tester, value: WarehouseSection.projects);
      final after = <Rect>[
        for (final s in WarehouseSection.values) boxRect(tester, s),
      ];

      for (var i = 0; i < before.length; i++) {
        expect(after[i], before[i],
            reason: '${WarehouseSection.values[i].name} moved when the selection '
                'changed: the ring must live in space every box already reserves');
      }
    });
  });

  group('reachability', () {
    for (final width in <double>[320, 360, 390, 412]) {
      testWidgets('all four tabs fit a ${width.toInt()}px phone without scrolling',
          (tester) async {
        final key = await pumpTray(
          tester,
          value: WarehouseSection.overview,
          width: width,
        );

        ScrollableState? horizontal;
        void walk(Element e) {
          if (horizontal != null) return;
          if (e is StatefulElement && e.state is ScrollableState) {
            final s = e.state as ScrollableState;
            if (s.position.axis == Axis.horizontal) {
              horizontal = s;
              return;
            }
          }
          e.visitChildren(walk);
        }

        walk(key.currentContext! as Element);

        // Guard: if the constraint never took effect the measurement is void,
        // and a void measurement must not be reported as a pass.
        expect(horizontal, isNotNull,
            reason: 'the tray must still be built on a horizontal scroll view, so '
                'a wider font can scroll rather than clip silently');
        expect(horizontal!.position.viewportDimension,
            lessThanOrEqualTo(width + 0.5),
            reason: 'the probe must actually be constrained to $width px');

        expect(horizontal!.position.maxScrollExtent, lessThanOrEqualTo(0.5),
            reason: 'at ${width.toInt()}px the fourth tab is pushed off-screen and '
                'the operator has to swipe the nav bar to reach it, with no '
                'affordance saying it scrolls');
      });

      testWidgets('every tab keeps a 44px tap target at ${width.toInt()}px',
          (tester) async {
        final key = await pumpTray(
          tester,
          value: WarehouseSection.overview,
          width: width,
        );

        final boxes = gestureBoxes(
          key.currentContext!.findRenderObject()!,
        ).where((s) => s.height < 120).toList();
        expect(boxes, isNotEmpty, reason: 'no gesture box was found to measure');

        for (final box in boxes) {
          expect(box.height, greaterThanOrEqualTo(GlassTokens.dark.minTapTarget),
              reason: 'a tray tab is ${box.height.toStringAsFixed(0)}px tall, below '
                  'GlassTokens.minTapTarget (${GlassTokens.dark.minTapTarget})');
        }
      });
    }

    testWidgets('a tap 18px above a label still switches to that tab',
        (tester) async {
      var switched = 0;
      await pumpTray(
        tester,
        value: WarehouseSection.overview,
        onChanged: (_) => switched++,
        width: 360,
      );

      final centre = tester.getCenter(find.text('库存概览'));
      await tester.tapAt(Offset(centre.dx, centre.dy - 18));
      await tester.pump();

      expect(switched, 1,
          reason: 'the drawn box is 34px tall; the ring space around it must still '
              'be tappable, or a near miss lands on the neighbouring tab');
    });

    testWidgets('tapping a tab reports that section', (tester) async {
      WarehouseSection? tapped;
      await pumpTray(
        tester,
        value: WarehouseSection.overview,
        onChanged: (s) => tapped = s,
      );

      await tester.tap(find.text('项目'));
      await tester.pumpAndSettle();

      expect(tapped, WarehouseSection.projects);
    });

    testWidgets('in a bottom bar it stays a thin strip, not a full-screen pill',
        (tester) async {
      await pumpTray(tester, value: WarehouseSection.catalog, width: 412);

      final size = tester.getSize(find.byType(WarehouseSectionSwitcher));
      expect(size.height, lessThan(120),
          reason: 'the tray must not expand to fill the bottom-bar slot');
    });
  });

  group('large text', () {
    testWidgets('at 200% text on a 320px phone the tray scrolls, it does not clip',
        (tester) async {
      final key = await pumpTray(
        tester,
        value: WarehouseSection.overview,
        width: 320,
        textScale: 2.0,
      );

      // No overflow error, and - the part that matters - the row is still
      // SCROLLABLE. A row that overflowed without a scroll view would push the
      // fourth tab off-screen with no affordance; a row that silently clipped
      // would look identical to one that fitted.
      expect(tester.takeException(), isNull);

      ScrollableState? horizontal;
      void walk(Element e) {
        if (horizontal != null) return;
        if (e is StatefulElement && e.state is ScrollableState) {
          final s = e.state as ScrollableState;
          if (s.position.axis == Axis.horizontal) {
            horizontal = s;
            return;
          }
        }
        e.visitChildren(walk);
      }

      walk(key.currentContext! as Element);
      expect(horizontal, isNotNull);

      // Every tab is still in the tree and still tappable; the last one just
      // needs a swipe to reach.
      for (final section in WarehouseSection.values) {
        expect(find.byKey(WarehouseTrayTab.boxKey(section)), findsOneWidget,
            reason: '${section.name} must still be built');
      }
      expect(horizontal!.position.maxScrollExtent, greaterThan(0),
          reason: 'at 200% text the row is wider than the phone, so the operator '
              'must be able to swipe to the last tab');
    });

    testWidgets('200% text swaps the tray for a dropdown', (tester) async {
      useScreen(tester, 390);
      await tester.pumpWidget(
        MaterialApp(
          theme: buildGlassTheme(Brightness.dark),
          home: Builder(
            builder: (context) => MediaQuery(
              data: MediaQuery.of(context)
                  .copyWith(textScaler: const TextScaler.linear(2.0)),
              child: Scaffold(
                body: WarehouseSectionDropdown(
                  value: WarehouseSection.overview,
                  onChanged: (_) {},
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.byType(DropdownButtonFormField<WarehouseSection>),
          findsOneWidget);
      expect(find.text('库存概览'), findsOneWidget,
          reason: 'the dropdown uses the long description');
    });

    testWidgets('warehouseSwitcherNeedsDropdown is false at normal text', (
      tester,
    ) async {
      late bool normal;
      late bool large;

      await tester.pumpWidget(
        MaterialApp(
          home: Builder(
            builder: (context) => Column(
              children: <Widget>[
                Builder(builder: (context) {
                  normal = warehouseSwitcherNeedsDropdown(context);
                  return const SizedBox.shrink();
                }),
                MediaQuery(
                  data: MediaQuery.of(context)
                      .copyWith(textScaler: const TextScaler.linear(2.0)),
                  child: Builder(builder: (context) {
                    large = warehouseSwitcherNeedsDropdown(context);
                    return const SizedBox.shrink();
                  }),
                ),
              ],
            ),
          ),
        ),
      );

      expect(normal, isFalse);
      expect(large, isTrue);
    });
  });

  group('WarehouseSection', () {
    test('every section has a distinct label and description', () {
      for (final section in WarehouseSection.values) {
        expect(section.label.trim(), isNotEmpty);
        expect(section.description.trim(), isNotEmpty);
        expect(section.branchIndex, section.index);
      }
      final labels = WarehouseSection.values.map((s) => s.label).toSet();
      expect(labels, hasLength(WarehouseSection.values.length),
          reason: 'two identical tabs would be indistinguishable on screen and in '
              'the accessibility tree');
    });
  });
}
