import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lab_inventory_client/features/unified/screens/unified_catalog_screen.dart';
import 'package:lab_inventory_client/features/unified/widgets/warehouse_operations_sheet.dart';
import 'package:lab_inventory_client/services/lab_api_client.dart';
import 'package:lab_inventory_client/ui/glass/glass_tokens.dart';

import 'support/catalog_harness.dart';

/// The catalog page after the tray was rebuilt (2026-12-06 sketches).
///
/// Two things changed on this page and nothing else did:
///
///  1. a VISIBLE search field at the top. Before, the only search box lived
///     inside `FilterPanel`, which is only ever built inside a Drawer - so the
///     page itself had no search affordance at all, and the operator's sketch
///     draws one above the grid;
///  2. an app-bar button opening the five warehouse operations, which lost their
///     tab when 作业 was removed; V5 then moved 领料 to the unified scan.
///
/// The cards are deliberately unchanged: the operator asked to keep them.
void main() {
  Future<FakeLabApi> pump(
    WidgetTester tester, {
    required Size size,
    FakeLabApi? api,
    String? query,
    bool offline = false,
  }) async {
    return pumpCatalogWith(
      tester,
      api: api ?? catalogApi(),
      size: size,
      child: UnifiedCatalogScreen(initialQuery: query, offline: offline),
    );
  }

  group('a visible search field', () {
    testWidgets('the page itself has a search box, not only the drawer',
        (tester) async {
      await pump(tester, size: const Size(390, 844));

      // `find.byType(TextField)` would also match the drawer's field if the
      // drawer were built; it is not, so this counts the page's own field.
      expect(find.byType(TextField), findsOneWidget,
          reason: 'the sketch draws a search box above the grid; the only '
              'one today is inside a Drawer that is never open');
    });

    testWidgets('the search box is above the first row of cards',
        (tester) async {
      await pump(tester, size: const Size(390, 844));

      final field = tester.getRect(find.byType(TextField));
      final card = tester.getRect(find.text('C225521').first);

      expect(field.bottom, lessThanOrEqualTo(card.top),
          reason: 'the sketch puts the search box above the cards');
    });

    testWidgets('the search box keeps the hint the drawer field used',
        (tester) async {
      await pump(tester, size: const Size(390, 844));

      // Same hint as filter_panel.dart:106, so the operator does not have to
      // learn a second vocabulary for the same box.
      expect(find.text('C 编号 / 型号 / 名称 / 品牌 / 参数'), findsOneWidget);
    });

    testWidgets('typing searches, after the debounce - not per keystroke',
        (tester) async {
      final api = catalogApi();
      await pump(tester, size: const Size(390, 844), api: api);

      final before = api.countFor(LabApiRoutes.catalogSearch);
      await tester.enterText(find.byType(TextField), 'C225521');

      // Nothing yet: 450 ms debounce, the same as the drawer's field.
      await tester.pump(const Duration(milliseconds: 100));
      expect(api.countFor(LabApiRoutes.catalogSearch), before,
          reason: 'one request per keystroke would hammer the server');

      await tester.pump(const Duration(milliseconds: 500));
      expect(api.countFor(LabApiRoutes.catalogSearch), greaterThan(before));
      expect(
        api.callsFor(LabApiRoutes.catalogSearch).last.params['query'],
        'C225521',
      );
    });

    testWidgets('a deep-linked query is visible in the field', (tester) async {
      // `/catalog?query=C225521` seeds the query; the visible field must show
      // it, or the operator sees results for a term they cannot see.
      await pump(tester, size: const Size(390, 844), query: 'C225521');

      final field = tester.widget<TextField>(find.byType(TextField));
      expect(field.controller?.text, 'C225521',
          reason: 'the visible field must reflect the query it is searching');
    });

    testWidgets('the search box survives a 320px phone', (tester) async {
      await pump(tester, size: const Size(320, 640));

      expect(find.byType(TextField), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  });

  group('the operations button', () {
    testWidgets('the app bar offers the operations sheet', (tester) async {
      await pump(tester, size: const Size(390, 844));

      expect(find.byType(WarehouseOperationsButton), findsOneWidget);
      expect(find.byTooltip('库存操作'), findsOneWidget);
    });

    testWidgets('the button opens the sheet with all five entries',
        (tester) async {
      await pump(tester, size: const Size(390, 844));

      await tester.tap(find.byTooltip('库存操作'));
      await tester.pumpAndSettle();

      // Scoped to the sheet: the operator asked to KEEP the cards, and a card
      // carries its own 入库 button, so a bare `find.text('入库')` counts
      // the sheet's entry and the card's button together.
      final sheet = find.byType(WarehouseOperationsSheet);
      expect(sheet, findsOneWidget);

      for (final title in <String>[
        '入库',
        '货架拣货',
        '归还',
        '标签打印',
        '历史追溯',
      ]) {
        expect(
          find.descendant(of: sheet, matching: find.text(title)),
          findsOneWidget,
          reason: title,
        );
      }
      expect(
        find.descendant(of: sheet, matching: find.text('领料')),
        findsNothing,
        reason: 'V5 moved 领料 to the unified scan + quick issue flow',
      );
    });

    testWidgets('the offline page offers no operations at all', (tester) async {
      await pump(tester, size: const Size(390, 844), offline: true);

      // No session: 入库 would lead into a route the router refuses, and
      // `offline_catalog_test.dart` asserts `find.text('入库')` findsNothing.
      expect(find.byType(WarehouseOperationsButton), findsNothing);
      expect(find.byTooltip('库存操作'), findsNothing);
      expect(find.text('入库'), findsNothing);
      expect(find.text('领料'), findsNothing);
    });

    testWidgets('the app bar still fits a 320px phone with the new button',
        (tester) async {
      await pump(tester, size: const Size(320, 640));

      expect(find.byType(WarehouseOperationsButton), findsOneWidget);
      expect(tester.takeException(), isNull,
          reason: 'the app bar already had five actions; a sixth must not '
              'overflow the bar');
      // And the grid toggle the list-mode test taps is still there.
      expect(find.byIcon(Icons.view_list), findsOneWidget);
    });

    for (final width in <double>[320, 360, 390]) {
      testWidgets('every app-bar action is ON SCREEN at ${width.toInt()}px',
          (tester) async {
        await pump(tester, size: Size(width, 640));

        // `findsOneWidget` only proves the widget is in the TREE. An AppBar does
        // not throw when its actions are too wide - it clips them - so a test
        // that only counts widgets would pass while the operator cannot reach
        // the button at all. This measures where the button actually is.
        final button = tester.getRect(find.byTooltip('库存操作'));
        expect(button.left, greaterThanOrEqualTo(0),
            reason: 'the operations button starts off-screen');
        expect(button.right, lessThanOrEqualTo(width),
            reason: 'the operations button is clipped off the right edge at '
                '${width.toInt()}px: the app bar had five actions and now has '
                'six, and AppBar clips rather than overflowing');

        // The same must hold for every other action, or adding this button
        // pushed a different one off the edge.
        for (final tooltip in <String>['更多', '筛选条件', '刷新', '切换为列表']) {
          final rect = tester.getRect(find.byTooltip(tooltip));
          expect(rect.right, lessThanOrEqualTo(width),
              reason: '$tooltip was pushed off the right edge at '
                  '${width.toInt()}px by the new operations button');
        }
      });
    }

    testWidgets('the app bar title is still exactly one 仓库', (tester) async {
      await pump(tester, size: const Size(390, 844));

      // `widget_test.dart` asserts findsOneWidget on this exact string.
      expect(find.text('仓库'), findsOneWidget);
    });

    testWidgets('a denied permission shows the reason on the sheet',
        (tester) async {
      // `known: true` with can_receipt false - the server DID answer, so the
      // entry is locked rather than left open.
      await pump(
        tester,
        size: const Size(390, 844),
        api: catalogApi(
          permissions: <String, dynamic>{
            'can_receipt': false,
            'can_issue': true,
            'can_return': true,
            'can_print_labels': true,
          },
        ),
      );

      await tester.tap(find.byTooltip('库存操作'));
      await tester.pumpAndSettle();

      expect(find.textContaining('没有入库权限'), findsOneWidget);
    });
  });

  group('the app bar stays readable', () {
    testWidgets('the 仓库 title is NOT clipped at 390px', (tester) async {
      // `findsOneWidget` passes even when the title has been squeezed to 10px,
      // because the widget is still in the tree and AppBar clips rather than
      // overflowing. Measured: every action is a 48px IconButton, so the
      // title's budget is `width - 92 - 48 * actions` - five actions leave 58px
      // at 390px, six leave 10px.
      //
      // The natural width is measured on a wide surface first, so the assertion
      // does not hard-code a font size the harness theme may not share.
      await pump(tester, size: const Size(700, 844));
      final natural = tester.getRect(find.text('仓库')).width;
      expect(natural, greaterThan(0), reason: 'the title must exist at all');

      await pump(tester, size: const Size(390, 844));
      final at390 = tester.getRect(find.text('仓库')).width;

      expect(
        at390,
        greaterThanOrEqualTo(natural - 0.5),
        reason: 'the title has ${at390.toStringAsFixed(1)}px of its '
            '${natural.toStringAsFixed(1)}px at 390px: the app bar carries one '
            'action too many',
      );
    });

    testWidgets('the two app-level settings share one 更多 menu', (tester) async {
      await pump(tester, size: const Size(390, 844));

      // They no longer take a slot each ...
      expect(find.byTooltip('服务器与内网加速'), findsNothing);
      expect(find.byTooltip('关于与更新'), findsNothing);

      // ... and both are still one tap away, with the same names.
      expect(find.byTooltip('更多'), findsOneWidget);
      await tester.tap(find.byTooltip('更多'));
      await tester.pumpAndSettle();

      for (final label in <String>['服务器与内网加速', '关于与更新']) {
        expect(find.text(label), findsOneWidget, reason: label);
        final item = find.ancestor(
          of: find.text(label),
          matching: find.byType(PopupMenuItem<String>),
        );
        expect(
          tester.getSize(item).height,
          greaterThanOrEqualTo(GlassTokens.dark.minTapTarget),
          reason: '$label is a ${tester.getSize(item).height.toStringAsFixed(0)}px '
              'target, below GlassTokens.minTapTarget',
        );
      }
    });

    testWidgets('choosing an entry closes the menu and opens that sheet',
        (tester) async {
      // Both entries open a real sheet over the root navigator, so the proof is
      // two-sided: the menu route is gone, and the sheet is on top. A bare
      // `find.text('关于与更新')` cannot tell those apart - the update sheet's
      // own heading is the same string - so the menu is located by its items.
      await pump(tester, size: const Size(390, 844));

      await tester.tap(find.byTooltip('更多'));
      await tester.pumpAndSettle();
      expect(find.byType(PopupMenuItem<String>), findsNWidgets(2));

      await tester.tap(find.text('服务器与内网加速'));
      await tester.pumpAndSettle();

      expect(
        find.byType(PopupMenuItem<String>),
        findsNothing,
        reason: 'the menu must pop before the sheet opens, or it stays stacked '
            'under it',
      );
      // The LAN sheet's own heading, plus a control only it has.
      expect(find.text('服务器与内网加速'), findsOneWidget);
      expect(find.text('测试连接'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('there is no floating 采购入库 button', (tester) async {
      await pump(tester, size: const Size(390, 844));

      // The operator removed it: it opened the same `/receipt/prepare` route as
      // the sheet's 入库 entry, and unlike that entry it ignored permissions
      // entirely, so an operator without 入库 rights was shown a button that
      // led to a page the server would refuse.
      expect(find.text('采购入库'), findsNothing);
      expect(find.byType(FloatingActionButton), findsNothing);
    });
  });
}
