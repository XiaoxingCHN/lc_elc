import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../../ui/glass/glass_chrome.dart';
import '../../../ui/glass/glass_tokens.dart';
import '../models/inventory.dart';
import '../unified_routes.dart';

/// The six warehouse operations, as a sheet opened from the 器件库 app bar.
///
/// **Why this exists.** They used to be the whole of 库存管理 (`/stock/manage`),
/// which was the fourth tray tab. The operator removed that tab
/// (「不需要专门开个作业」) and chose to keep the operations one tap away from
/// 器件库 as a button that opens this sheet, rather than as a block pinned above
/// the grid - a block would cost rows of parts on every visit to the library.
///
/// 货架拣货 is why the operations could not simply be dropped:
/// `UnifiedRoutes.picking` had exactly ONE entry in the whole app, on the removed
/// screen, so deleting the tab alone would have orphaned that flow.
///
/// **Why it lives in `unified/` and not `warehouse/`.** The dependency runs one
/// way: `warehouse/` imports `unified/`, never the reverse, and this sheet is
/// rendered by `UnifiedCatalogScreen`. Putting it under `warehouse/` would have
/// made the catalog screen the first file to import the other direction.
///
/// **What it deliberately does not do.** It never fires a request of its own:
/// permissions are passed in, so a layout test that overrides `labApiProvider`
/// with a fake that only answers the catalog endpoints does not get an
/// unexpected `/lab/api/inventory/bootstrap` call. The caller watches
/// `inventoryBootstrapProvider` and hands the resolved value down.
class WarehouseOperationsSheet extends StatelessWidget {
  const WarehouseOperationsSheet({
    super.key,
    required this.permissions,
    required this.onOpen,
  });

  /// Server-reported permissions of the signed-in operator.
  ///
  /// Pass [InventoryPermissions.unknown] while the bootstrap request is still in
  /// flight or after it failed: every entry stays enabled, which is the rule the
  /// old screen used and the reason is documented on [allowed].
  final InventoryPermissions permissions;

  /// Called with the route to push. The caller owns the navigation so the sheet
  /// itself can be pumped without a router.
  final ValueChanged<String> onOpen;

  /// Whether an operation may be opened.
  ///
  /// Verbatim the rule from the removed `inventory_manage_screen.dart:28-31`:
  /// `unknown` means the server did not report permissions, and treating that as
  /// "denied" would lock an operator out of flows the server would accept - so
  /// an unknown permission stays enabled and the server decides on submit.
  bool allowed(bool granted) => !permissions.known || granted;

  @override
  Widget build(BuildContext context) {
    final entries = <_Operation>[
      _Operation(
        title: '入库',
        subtitle: '制袋贴标 · 扫码上架 · 直接入库',
        icon: Icons.qr_code_scanner,
        route: UnifiedRoutes.pendingReceipt,
        enabled: allowed(permissions.canReceipt),
        disabledReason: '当前账号没有入库权限，请联系库存管理员。',
      ),
      _Operation(
        title: '领料',
        subtitle: '选袋、填写领用人',
        icon: Icons.outbox_outlined,
        route: UnifiedRoutes.issue,
        enabled: allowed(permissions.canIssue),
        disabledReason: '当前账号没有领料权限，请联系库存管理员。',
      ),
      _Operation(
        title: '货架拣货',
        subtitle: '按拣货单 / 袋码定位（服务端接口待接入）',
        icon: Icons.playlist_add_check,
        route: UnifiedRoutes.picking,
        enabled: true,
      ),
      _Operation(
        title: '归还',
        subtitle: '按原领料记录归还',
        icon: Icons.assignment_return_outlined,
        route: UnifiedRoutes.returnGoods,
        enabled: allowed(permissions.canReturn),
        disabledReason: '当前账号没有归还权限，请联系库存管理员。',
      ),
      _Operation(
        title: '标签打印',
        subtitle: '器件追溯标签 · 仓位标签 · 待入库批量',
        icon: Icons.print_outlined,
        route: UnifiedRoutes.labels,
        enabled: allowed(permissions.canPrintLabels),
        disabledReason: '当前账号没有打印标签的权限，请联系库存管理员。',
      ),
      _Operation(
        title: '历史追溯',
        subtitle: '按人 / 项目 / 袋 / 仓位查流水',
        icon: Icons.history,
        route: UnifiedRoutes.history,
        enabled: true,
      ),
    ];

    return ConstrainedBox(
      constraints: BoxConstraints(
        maxHeight: MediaQuery.sizeOf(context).height * 0.9,
      ),
      child: GlassSheetSurface(
        child: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: <Widget>[
              Row(
                children: <Widget>[
                  Expanded(
                    child: Text(
                      // NOT 「作业」: that word is what the removed tab was
                      // called, and `widget_test.dart` asserts it appears
                      // nowhere on the offline page.
                      '库存操作',
                      style: Theme.of(context).textTheme.titleMedium?.copyWith(
                            fontWeight: FontWeight.w700,
                          ),
                    ),
                  ),
                  IconButton(
                    tooltip: '关闭',
                    onPressed: () => Navigator.pop(context),
                    icon: const Icon(Icons.close),
                  ),
                ],
              ),
              for (final entry in entries)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: _OperationTile(
                    operation: entry,
                    onTap: () => onOpen(entry.route),
                  ),
                ),
              const SizedBox(height: 8),
              Text(
                '入库与领料会改变真实库存；取消或失败不会产生任何库存变动。',
                style: Theme.of(context).textTheme.labelSmall?.copyWith(
                      color: Theme.of(context).colorScheme.onSurfaceVariant,
                    ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Opens the sheet from the 器件库 app bar.
///
/// A plain function rather than a widget so the app bar can call it from
/// `onPressed` without another class, and so the root navigator is used - the
/// same pattern as `showLanAcceleration`.
Future<void> showWarehouseOperations(
  BuildContext context, {
  required InventoryPermissions permissions,
  required ValueChanged<String> onOpen,
}) {
  return showModalBottomSheet<void>(
    context: context,
    useSafeArea: true,
    isScrollControlled: true,
    builder: (context) => WarehouseOperationsSheet(
      permissions: permissions,
      onOpen: (route) {
        Navigator.pop(context);
        onOpen(route);
      },
    ),
  );
}

/// One operation, copied from the removed screen's six `NavCard`s.
class _Operation {
  const _Operation({
    required this.title,
    required this.subtitle,
    required this.icon,
    required this.route,
    required this.enabled,
    this.disabledReason,
  });

  final String title;
  final String subtitle;
  final IconData icon;
  final String route;
  final bool enabled;

  /// Why the entry cannot be opened. Shown IN THE TILE, not only in a tooltip:
  /// `docs/design/components.md:60` requires a disabled control to explain
  /// itself, and a tile that silently does nothing is indistinguishable from a
  /// broken one.
  final String? disabledReason;
}

class _OperationTile extends StatelessWidget {
  const _OperationTile({required this.operation, required this.onTap});

  final _Operation operation;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final tokens = GlassTokens.ofContext(context);
    final palette = tokens.palette;
    final enabled = operation.enabled;
    // accentInk, not accent: this paints an icon and a border on the panel.
    // `accent` (the lime fill) is unreadable as a foreground in a light theme,
    // and `GlassSurface.prominent` is documented as at most one per screen.
    final fg = enabled ? palette.accentInk : palette.muted;

    return Semantics(
      button: enabled,
      enabled: enabled,
      label: enabled
          ? '${operation.title}，${operation.subtitle}'
          : '${operation.title}，不可用：${operation.disabledReason ?? ''}',
      child: InkWell(
        borderRadius: BorderRadius.circular(tokens.radiusPanel),
        onTap: enabled ? onTap : null,
        child: ConstrainedBox(
          // Structural, not incidental: the tap target is never below
          // GlassTokens.minTapTarget whatever the text does.
          constraints: BoxConstraints(minHeight: tokens.minTapTarget),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 6),
            child: Row(
              children: <Widget>[
                Container(
                  width: 40,
                  height: 40,
                  decoration: BoxDecoration(
                    color: fg.withValues(alpha: 0.14),
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: Icon(operation.icon, size: 22, color: fg),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: <Widget>[
                      Text(
                        operation.title,
                        style: theme.textTheme.titleSmall?.copyWith(
                          fontWeight: FontWeight.w700,
                          color: theme.colorScheme.onSurface,
                        ),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        enabled
                            ? operation.subtitle
                            : (operation.disabledReason ?? operation.subtitle),
                        style: theme.textTheme.labelSmall?.copyWith(
                          color: palette.textSoft,
                        ),
                      ),
                    ],
                  ),
                ),
                if (enabled)
                  Icon(Icons.chevron_right, size: 20, color: palette.textSoft),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// The app-bar button that opens the sheet.
///
/// [permissions] is read by the caller, not here: the button is in the app bar
/// of a screen whose layout tests override `labApiProvider` with a fake that
/// only answers the catalog endpoints, so watching
/// `inventoryBootstrapProvider` from this button would turn those tests into an
/// unexpected-endpoint failure.
class WarehouseOperationsButton extends StatelessWidget {
  const WarehouseOperationsButton({
    super.key,
    required this.permissions,
    required this.onOpen,
  });

  final InventoryPermissions permissions;
  final ValueChanged<String> onOpen;

  @override
  Widget build(BuildContext context) {
    return IconButton(
      tooltip: '库存操作',
      icon: const Icon(Icons.playlist_add_check),
      onPressed: () => showWarehouseOperations(
        context,
        permissions: permissions,
        onOpen: onOpen,
      ),
    );
  }
}

/// Pushes an operation route from the catalog.
///
/// Every operation is a top-level route with `parentNavigatorKey:
/// rootNavigatorKey`, so `context.push` opens it full-screen over the shell -
/// the same as the removed screen did.
void openWarehouseOperation(BuildContext context, String route) {
  context.push(route);
}
