import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lab_inventory_client/features/unified/models/unified_item.dart';
import 'package:lab_inventory_client/features/unified/widgets/item_card.dart';
import 'package:lab_inventory_client/features/warehouse/widgets/stat_tile.dart';
import 'package:lab_inventory_client/ui/glass/glass_theme.dart';
import 'package:lab_inventory_client/ui/glass/glass_tokens.dart';

/// Layout REACHABILITY, not layout errors.
///
/// `ui_layout_test.dart` asserts `takeException() == null`, which is the wrong
/// instrument for these defects: none of them throws. They silently leave a tile
/// alone on its own row, or shrink a tap target below the size
/// `GlassTokens.minTapTarget` declares. Every test here was written against a
/// measurement taken under a REAL window size (`tester.view.physicalSize`) - an
/// earlier probe wrapped the widget in a `SizedBox` and read a 768 px viewport,
/// which made a control look like it fitted when it does not.
///
/// This file used to also cover the bottom section switcher. That coverage moved
/// to `warehouse_tray_test.dart` when the switcher was rebuilt as the four-box
/// tray: the old tests here named the removed 作业 tab, and one of them asserted
/// that a tap 18 px above a label must NOT switch - the exact opposite of the
/// rebuilt tray, where the slot is 44 px tall precisely so a near miss still
/// lands on the intended tab. Keeping a test that contradicts the design would
/// have made the suite untrustworthy rather than thorough.
void main() {
  void useScreen(WidgetTester tester, double width) {
    tester.view.devicePixelRatio = 1.0;
    tester.view.physicalSize = Size(width, 900);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
  }

  /// Every gesture box under [root], so a tap target can be measured rather
  /// than inferred from the source.
  List<Size> gestureBoxes(RenderObject root) {
    final out = <Size>[];
    void walk(RenderObject n) {
      if (n is RenderSemanticsGestureHandler) out.add(n.size);
      n.visitChildren(walk);
    }

    walk(root);
    return out;
  }

  group('landing page stat row', () {
    testWidgets('the fifth tile does not sit alone on its own row at 390px',
        (tester) async {
      useScreen(tester, 390);

      final key = GlobalKey();
      await tester.pumpWidget(MaterialApp(
        theme: buildGlassTheme(Brightness.dark),
        debugShowCheckedModeBanner: false,
        home: Scaffold(
          backgroundColor: const Color(0xFF070809),
          body: ListView(
            // stock_overview_screen.dart:62
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
            children: [
              Padding(
                // GlassPanel padCard
                padding: const EdgeInsets.all(16),
                child: StatRow(key: key, tiles: const <Widget>[
                  StatTile(label: '器件种类', value: '128', icon: Icons.category_outlined),
                  StatTile(
                      label: '有库存器件',
                      value: '96',
                      icon: Icons.check_circle_outline,
                      highlight: true),
                  StatTile(label: '仓位', value: '12', icon: Icons.warehouse_outlined),
                  StatTile(label: '实物袋', value: '341', icon: Icons.inventory_outlined),
                  StatTile(
                      label: '在库数量',
                      value: '12,480',
                      icon: Icons.numbers,
                      highlight: true,
                      subtitle: '按 stock.quant 合计'),
                ]),
              ),
            ],
          ),
        ),
      ));
      await tester.pumpAndSettle();

      final wrap = tester.renderObject<RenderWrap>(
          find.descendant(of: find.byKey(key), matching: find.byType(Wrap)));
      expect(wrap.size.width, lessThanOrEqualTo(390 - 32 + 0.5),
          reason: 'the probe must actually be constrained to the screen');

      final perRow = <double, int>{};
      var total = 0;
      wrap.visitChildren((child) {
        final p = child.parentData! as WrapParentData;
        perRow[p.offset.dy] = (perRow[p.offset.dy] ?? 0) + 1;
        total += 1;
      });

      // The stated defect is a LONE tile on its own row, not "must be one row":
      // five legible tiles cannot share a 326px phone row (the 在库数量 tile
      // with its subtitle is ~184px). The row must therefore BALANCE - 3+2 -
      // and never leave a single tile orphaned as the old 4+1 Wrap did.
      expect(total, 5, reason: 'all five tiles must render');
      expect(perRow.length, 2,
          reason: 'five tiles balance into two rows at 390px, not one 326px row');
      expect(perRow.values.every((count) => count >= 2), isTrue,
          reason: 'no tile may sit alone on its own row at 390px');
    });
  });

  group('item card actions', () {
    testWidgets('入库 / 领料 keep a 44px tap target', (tester) async {
      useScreen(tester, 360);

      await tester.pumpWidget(MaterialApp(
        theme: buildGlassTheme(Brightness.dark),
        debugShowCheckedModeBanner: false,
        home: Scaffold(
          backgroundColor: const Color(0xFF070809),
          body: Center(
            child: SizedBox(
              width: 168,
              height: 268,
              child: ItemCard(
                item: const UnifiedItem(
                  itemKey: 'lcsc:C14663',
                  catalogCode: 'C14663',
                  labTemplateIds: <int>[1],
                  snCodes: <String>[],
                  name: '贴片电容 100nF 50V X7R 0603',
                  mpn: 'CL10B104KB8NNNC',
                  brand: 'Samsung',
                  packageName: '0603',
                  categoryId: null,
                  categoryName: '',
                  imageUrl: null,
                  labQuantity: 1280,
                  labAvailableQuantity: 1280,
                  hasStock: true,
                  catalogStock: 5000,
                  parameters: <UnifiedParameter>[],
                  revision: 'r1',
                ),
                imageHeight: 72,
                onTap: () {},
                onReceipt: () {},
                onIssue: () {},
              ),
            ),
          ),
        ),
      ));
      await tester.pumpAndSettle();

      const declared = 44.0;
      final buttons = tester
          .widgetList<TextButton>(find.byType(TextButton))
          .toList(growable: false);
      expect(buttons, isNotEmpty);

      for (final button in buttons) {
        final minimum = button.style?.minimumSize?.resolve(<WidgetState>{});
        expect(minimum?.height ?? 0, greaterThanOrEqualTo(declared),
            reason: 'item_card.dart overrides the theme minimum with Size(0, 28) '
                'and shrinkWrap, so the hit box is 28px tall on a phone');
      }

      final card = find.byType(ItemCard).evaluate().first.findRenderObject()!;
      for (final box in gestureBoxes(card)) {
        // The card itself is one big tap target; only the small ones matter.
        if (box.height < declared && box.height < 100) {
          fail('a card action has a ${box.height.toStringAsFixed(0)}px tap target, '
              'below GlassTokens.minTapTarget ($declared)');
        }
      }
    });

    testWidgets('a tap 18px above the 入库 label still opens the receipt flow',
        (tester) async {
      useScreen(tester, 360);

      var receipts = 0;
      await tester.pumpWidget(MaterialApp(
        theme: buildGlassTheme(Brightness.dark),
        debugShowCheckedModeBanner: false,
        home: Scaffold(
          backgroundColor: const Color(0xFF070809),
          body: Center(
            child: SizedBox(
              width: 168,
              height: 268,
              child: ItemCard(
                item: const UnifiedItem(
                  itemKey: 'lcsc:C14663',
                  catalogCode: 'C14663',
                  labTemplateIds: <int>[1],
                  snCodes: <String>[],
                  name: '贴片电容 100nF 50V X7R 0603',
                  mpn: 'CL10B104KB8NNNC',
                  brand: 'Samsung',
                  packageName: '0603',
                  categoryId: null,
                  categoryName: '',
                  imageUrl: null,
                  labQuantity: 1280,
                  labAvailableQuantity: 1280,
                  hasStock: true,
                  catalogStock: 5000,
                  parameters: <UnifiedParameter>[],
                  revision: 'r1',
                ),
                imageHeight: 72,
                onTap: () {},
                onReceipt: () => receipts++,
                onIssue: () {},
              ),
            ),
          ),
        ),
      ));
      await tester.pumpAndSettle();

      final centre = tester.getCenter(find.text('入库'));
      await tester.tapAt(Offset(centre.dx, centre.dy - 18));
      await tester.pump();

      expect(receipts, 1,
          reason: 'measured: tapping the label centre fires, tapping 18px above it '
              'does not - the target is 28px tall, not 44');
    });
  });

  group('the declared minimum is the one the app uses', () {
    test('GlassTokens.minTapTarget is 44', () {
      expect(GlassTokens.dark.minTapTarget, 44);
      expect(GlassTokens.light.minTapTarget, 44);
    });
  });
}
