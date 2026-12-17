import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:lab_inventory_client/features/warehouse/warehouse_section.dart';
import 'package:lab_inventory_client/features/warehouse/warehouse_shell.dart';
import 'package:lab_inventory_client/features/warehouse/widgets/warehouse_section_switcher.dart';
import 'package:lab_inventory_client/providers/auth_provider.dart';
import 'package:lab_inventory_client/widgets/lab_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../support/login_test_support.dart';

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  Future<void> openWarehouse(
    WidgetTester tester, {
    required TargetPlatform platform,
    required double width,
    double textScale = 1,
  }) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = Size(width, 720);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final container = buildAuthContainer(
      backend: InMemorySecretBackend(),
      gateway: FakeAuthGateway(),
      now: DateTime.utc(2026, 12, 16),
    );
    addTearDown(container.dispose);
    await container
        .read(authProvider.notifier)
        .login(
          baseUrl: 'https://example.invalid',
          database: 'fixture',
          login: 'operator',
          password: 'fixture',
          rememberLogin: false,
        );

    final router = GoRouter(
      initialLocation: '/overview',
      routes: [
        StatefulShellRoute.indexedStack(
          builder: (context, state, shell) =>
              WarehouseShell(navigationShell: shell),
          branches: [
            for (final section in WarehouseSection.values)
              StatefulShellBranch(
                routes: [
                  GoRoute(
                    path: '/${section.name}',
                    builder: (context, state) =>
                        Center(child: Text('${section.label}正文')),
                  ),
                ],
              ),
          ],
        ),
      ],
    );
    addTearDown(router.dispose);
    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: MaterialApp.router(
          theme: LabTheme.dark.copyWith(platform: platform),
          routerConfig: router,
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(context)
                .copyWith(textScaler: TextScaler.linear(textScale)),
            child: child!,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  Finder tab(WarehouseSection section) =>
      find.byKey(WarehouseSectionSwitcher.tabKey(section));

  for (final platform in [TargetPlatform.windows, TargetPlatform.linux]) {
    testWidgets('${platform.name} wide Dock spans four equal top slots', (
      tester,
    ) async {
      const width = 1264.0;
      await openWarehouse(tester, platform: platform, width: width);

      final tabs = WarehouseSection.values
          .map((section) => tester.getRect(tab(section)))
          .toList();
      const inset = 16 + WarehouseSectionSwitcher.innerPadding + 0.5;
      expect(tabs.first.left, inset);
      expect(tabs.last.right, width - inset);
      for (final rect in tabs) {
        expect(rect.width, closeTo((width - 2 * inset) / 4, 0.01));
      }
      expect(
        tabs.first.bottom,
        lessThan(tester.getTopLeft(find.text('库存概览正文')).dy),
      );

      await tester.tap(tab(WarehouseSection.projects));
      await tester.pumpAndSettle();
      expect(find.text('项目正文'), findsOneWidget);
      expect(
        tester.getRect(find.byKey(WarehouseSectionSwitcher.pillKey)),
        tabs.last,
      );
    });
  }

  testWidgets('wide Android keeps its compact top Dock', (tester) async {
    await openWarehouse(tester, platform: TargetPlatform.android, width: 1264);
    final first = tester.getRect(tab(WarehouseSection.overview));
    final last = tester.getRect(tab(WarehouseSection.projects));
    expect(
      last.right - first.left,
      WarehouseSectionSwitcher.maxWidth -
          2 * WarehouseSectionSwitcher.innerPadding -
          1,
    );
    expect(first.bottom, lessThan(tester.getTopLeft(find.text('库存概览正文')).dy));
  });

  for (final platform in [TargetPlatform.android, TargetPlatform.windows]) {
    testWidgets('${platform.name} narrow Dock stays at the bottom', (
      tester,
    ) async {
      const width = 390.0;
      await openWarehouse(tester, platform: platform, width: width);
      final first = tester.getRect(tab(WarehouseSection.overview));
      final last = tester.getRect(tab(WarehouseSection.projects));
      expect(width - last.right, closeTo(first.left, 0.01));
      expect(
        first.top,
        greaterThan(tester.getBottomLeft(find.text('库存概览正文')).dy),
      );
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('wide Windows with large text keeps top navigation usable', (
    tester,
  ) async {
    await openWarehouse(
      tester,
      platform: TargetPlatform.windows,
      width: 900,
      textScale: 2,
    );
    expect(find.byType(WarehouseSectionSwitcher), findsNothing);
    final dropdown = find.byType(WarehouseSectionDropdown);
    expect(dropdown, findsOneWidget);
    await tester.tap(dropdown);
    await tester.pumpAndSettle();
    await tester.tap(find.text(WarehouseSection.projects.description).last);
    await tester.pumpAndSettle();
    expect(find.text('项目正文'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
