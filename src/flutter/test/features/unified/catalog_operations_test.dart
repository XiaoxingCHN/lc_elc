import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lab_inventory_client/features/unified/models/inventory.dart';
import 'package:lab_inventory_client/features/unified/widgets/warehouse_operations_sheet.dart';
import 'package:lab_inventory_client/ui/glass/glass_chrome.dart';
import 'package:lab_inventory_client/ui/glass/glass_surface.dart';
import 'package:lab_inventory_client/ui/glass/glass_theme.dart';
import 'package:lab_inventory_client/ui/glass/glass_tokens.dart';

/// The five operations after 作业 stopped being a tab and V5 moved 领料 to the
/// unified scan + quick-issue flow.
///
/// They used to live on 库存管理 (`/stock/manage`), which was the fourth tray
/// tab. The operator removed that tab (「不需要专门开个作业」) and chose to keep
/// the operations one tap away from 器件库 as a button in the app bar that opens
/// a sheet - not as a block pinned above the grid, which would cost the operator
/// rows of parts on every visit.
///
/// 货架拣货 is why this cannot simply be dropped: `UnifiedRoutes.picking` had
/// exactly ONE entry in the whole app, on the removed screen. Without this sheet
/// that flow is unreachable.
void main() {
  Future<void> pumpSheet(
    WidgetTester tester, {
    double width = 390,
    ValueChanged<String>? onOpen,
    InventoryPermissions permissions = InventoryPermissions.unknown,
  }) async {
    tester.view.devicePixelRatio = 1.0;
    tester.view.physicalSize = Size(width, 900);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      MaterialApp(
        theme: buildGlassTheme(Brightness.dark),
        debugShowCheckedModeBanner: false,
        home: Scaffold(
          backgroundColor: const Color(0xFF070809),
          body: WarehouseOperationsSheet(
            permissions: permissions,
            onOpen: onOpen ?? (_) {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  InventoryPermissions granted({
    bool canReceipt = true,
    bool canIssue = true,
    bool canReturn = true,
    bool canPrintLabels = true,
  }) =>
      InventoryPermissions(
        canIssueForOthers: false,
        canReceipt: canReceipt,
        canIssue: canIssue,
        canReturn: canReturn,
        canCreateLocation: false,
        canPrintLabels: canPrintLabels,
        selfBorrowerId: null,
        uid: 1,
        known: true,
      );

  group('the five entries', () {
    testWidgets('all five are present, with the same titles as before',
        (tester) async {
      await pumpSheet(tester);

      for (final title in <String>[
        '入库',
        '货架拣货',
        '归还',
        '标签打印',
        '历史追溯',
      ]) {
        expect(find.text(title), findsOneWidget, reason: title);
      }
      expect(
        find.text('领料'),
        findsNothing,
        reason: 'V5 moved 领料 to the unified scan + quick issue flow',
      );
    });

    testWidgets('tapping 货架拣货 reports the picking route', (tester) async {
      String? opened;
      await pumpSheet(tester, onOpen: (route) => opened = route);

      await tester.tap(find.text('货架拣货'));
      await tester.pumpAndSettle();

      expect(opened, '/pick',
          reason: '货架拣货 had a single entry in the whole app, on the removed '
              '作业 screen; this sheet is now the only way to reach it');
    });

    testWidgets('every entry reports the route it used to open', (tester) async {
      final expected = <String, String>{
        '入库': '/receipt/prepare',
        '货架拣货': '/pick',
        '归还': '/return',
        '标签打印': '/labels',
        '历史追溯': '/history',
      };

      for (final entry in expected.entries) {
        String? opened;
        await pumpSheet(tester, onOpen: (route) => opened = route);
        await tester.tap(find.text(entry.key));
        await tester.pumpAndSettle();
        expect(opened, entry.value, reason: entry.key);
      }
    });

    testWidgets('the sheet never uses a label that would collide with a tab',
        (tester) async {
      await pumpSheet(tester);

      // `widget_test.dart` asserts `find.text('作业')` and `find.text('仓位')`
      // find NOTHING on the offline page, and `warehouse_routes_test.dart`
      // asserts the operations are absent from the 项目 tab. A sheet titled 「作业」
      // would read as the removed tab coming back.
      expect(find.text('作业'), findsNothing);
      expect(find.text('仓位'), findsNothing);
      // `widget_test.dart` asserts `find.text('仓库')` findsOneWidget - the app
      // bar title. A second 仓库 anywhere on this page would break it.
      expect(find.text('仓库'), findsNothing);
    });
  });

  group('permissions', () {
    testWidgets('an unknown permission keeps the entry enabled', (tester) async {
      // The old screen's rule (inventory_manage_screen.dart:28-31): when the
      // server did not report permissions, locking the operator out of flows the
      // server would accept is worse than letting them try.
      String? opened;
      await pumpSheet(
        tester,
        permissions: InventoryPermissions.unknown,
        onOpen: (route) => opened = route,
      );

      await tester.tap(find.text('入库'));
      await tester.pumpAndSettle();
      expect(opened, '/receipt/prepare');
    });

    testWidgets('a denied permission keeps the entry visible but inert',
        (tester) async {
      String? opened;
      await pumpSheet(
        tester,
        permissions: granted(canReceipt: false),
        onOpen: (route) => opened = route,
      );

      // Discoverable, so the operator knows the flow exists ...
      expect(find.text('入库'), findsOneWidget);

      // ... but it must not open.
      await tester.tap(find.text('入库'));
      await tester.pumpAndSettle();
      expect(opened, isNull, reason: 'the operator lacks the permission');
    });

    testWidgets('a denied entry says why it cannot be used', (tester) async {
      await pumpSheet(tester, permissions: granted(canReceipt: false));

      // components.md:60 requires a disabled control to explain itself. A tap
      // that does nothing with no explanation is indistinguishable from a bug.
      expect(
        find.textContaining('没有入库权限'),
        findsOneWidget,
        reason: 'the reason must be on screen, not only in a tooltip',
      );
    });

    testWidgets('货架拣货 and 历史追溯 are never permission-gated',
        (tester) async {
      String? opened;
      await pumpSheet(
        tester,
        permissions: granted(
          canReceipt: false,
          canIssue: false,
          canReturn: false,
          canPrintLabels: false,
        ),
        onOpen: (route) => opened = route,
      );

      await tester.tap(find.text('货架拣货'));
      await tester.pumpAndSettle();
      expect(opened, '/pick');

      opened = null;
      await tester.tap(find.text('历史追溯'));
      await tester.pumpAndSettle();
      expect(opened, '/history');
    });
  });

  group('size on a phone', () {
    for (final width in <double>[320, 360, 390]) {
      testWidgets('every entry keeps a 44px tap target at ${width.toInt()}px',
          (tester) async {
        await pumpSheet(tester, width: width);

        final boxes = <Size>[];
        void walk(RenderObject n) {
          if (n is RenderSemanticsGestureHandler) boxes.add(n.size);
          n.visitChildren(walk);
        }

        walk(
          find
              .byType(WarehouseOperationsSheet)
              .evaluate()
              .first
              .findRenderObject()!,
        );
        expect(boxes, isNotEmpty, reason: 'no tap target was found to measure');

        for (final box in boxes) {
          expect(box.height, greaterThanOrEqualTo(GlassTokens.dark.minTapTarget),
              reason: 'a ${box.height.toStringAsFixed(0)}px target is below '
                  'GlassTokens.minTapTarget '
                  '(${GlassTokens.dark.minTapTarget})');
        }
      });

      testWidgets('the sheet fits ${width.toInt()}px without overflowing',
          (tester) async {
        await pumpSheet(tester, width: width);
        expect(tester.takeException(), isNull);
      });
    }

    testWidgets('the sheet uses the overlay surface, not a card surface',
        (tester) async {
      await pumpSheet(tester);

      // PRINCIPLES.md rule 4: an overlay must be opaque enough that the text
      // underneath does not show through, so it uses the OVERLAY blur (20), not
      // the card's 0. Asserting only that a GlassSheetSurface exists would pass
      // even if it were configured like a card, so this checks the blur itself.
      expect(find.byType(GlassSheetSurface), findsOneWidget);

      final surface = tester.widget<GlassSurface>(
        find.descendant(
          of: find.byType(GlassSheetSurface),
          matching: find.byType(GlassSurface),
        ),
      );
      expect(surface.blur, GlassTokens.dark.blurOverlay,
          reason: 'a sheet that blurs like a card lets the page show through');
      expect(surface.blur, greaterThan(0));
    });
  });
}
