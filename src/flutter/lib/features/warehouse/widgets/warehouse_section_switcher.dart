import 'dart:ui' show ImageFilter;

import 'package:flutter/material.dart';

import '../../../ui/glass/glass_tokens.dart';
import '../warehouse_section.dart';

/// The four-section DOCK: one translucent glass pill holding four icon+label
/// tabs, with a fully transparent glass capsule that SLIDES to the selected
/// tab. This replaces the earlier "four separate outlined boxes with a ring and
/// a caret" tray (「把四个收归到统一的dock栏」「不需要这个小三角」): there is no
/// caret and no per-box ring anywhere here.
///
/// Geometry mirrors the approved preview (local/ui-preview): pill max width 420,
/// 6 px inner padding, 999 corner radius, top icon 26 px over an 11 px label, a
/// 320 ms slide.

IconData _iconFor(WarehouseSection section) {
  switch (section) {
    case WarehouseSection.overview:
      return Icons.dashboard;
    case WarehouseSection.catalog:
      return Icons.grid_view;
    case WarehouseSection.locations:
      return Icons.location_on;
    case WarehouseSection.projects:
      return Icons.folder;
  }
}

class WarehouseSectionSwitcher extends StatelessWidget {
  const WarehouseSectionSwitcher({
    super.key,
    required this.value,
    required this.onChanged,
    this.expanded = true,
    this.fillWidth = false,
  });

  final WarehouseSection value;
  final ValueChanged<WarehouseSection> onChanged;

  /// True centres the dock (phone bottom bar); false pins it to the start.
  final bool expanded;
  final bool fillWidth;

  static const double maxWidth = 420;
  static const double innerPadding = 6;
  static const int slideMs = 320;
  static const double tabMinHeight = 60;
  static const double iconSize = 26;

  static Key tabKey(WarehouseSection section) =>
      ValueKey<String>('dock-tab-${section.name}');
  static const Key pillKey = ValueKey<String>('dock-pill');

  @override
  Widget build(BuildContext context) {
    final tokens = GlassTokens.ofContext(context);
    final palette = tokens.palette;

    return Padding(
      padding: EdgeInsets.fromLTRB(
        fillWidth ? 0 : 12,
        8,
        fillWidth ? 0 : 12,
        12,
      ),
      // Row, NOT Align: Align expands to the biggest allowed size, so inside
      // Scaffold.bottomNavigationBar (bounded max height = the screen) it grew
      // to full height and floated the dock mid-screen while squashing the body
      // to zero. A Row shrink-wraps to the dock's own height.
      child: Row(
        mainAxisAlignment: expanded
            ? MainAxisAlignment.center
            : MainAxisAlignment.start,
        children: <Widget>[
          Flexible(
            child: ConstrainedBox(
              constraints: BoxConstraints(
                maxWidth: fillWidth ? double.infinity : maxWidth,
              ),
              child: ClipRRect(
                borderRadius: BorderRadius.circular(999),
                child: BackdropFilter(
                  filter: ImageFilter.blur(
                    sigmaX: tokens.blurOverlay,
                    sigmaY: tokens.blurOverlay,
                  ),
                  child: Container(
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(999),
                      gradient: const LinearGradient(
                        begin: Alignment.topLeft,
                        end: Alignment.bottomRight,
                        colors: <Color>[Color(0x29FFFFFF), Color(0x0FFFFFFF)],
                      ),
                      border: Border.all(color: palette.glassEdge, width: 0.5),
                      boxShadow: <BoxShadow>[
                        BoxShadow(
                          color: palette.glassShadow,
                          blurRadius: 28,
                          offset: const Offset(0, 10),
                        ),
                      ],
                    ),
                    child: Padding(
                      padding: const EdgeInsets.all(innerPadding),
                      child: LayoutBuilder(
                        builder: (context, constraints) {
                          final slot =
                              constraints.maxWidth /
                              WarehouseSection.values.length;
                          final index = WarehouseSection.values.indexOf(value);
                          return Stack(
                            children: <Widget>[
                              AnimatedPositioned(
                                key: pillKey,
                                duration: const Duration(milliseconds: slideMs),
                                curve: Curves.easeOutCubic,
                                left: slot * index,
                                top: 0,
                                bottom: 0,
                                width: slot,
                                child: const _DockPill(),
                              ),
                              Row(
                                children: <Widget>[
                                  for (final section in WarehouseSection.values)
                                    Expanded(
                                      child: _DockTab(
                                        section: section,
                                        selected: section == value,
                                        tokens: tokens,
                                        onTap: () => onChanged(section),
                                      ),
                                    ),
                                ],
                              ),
                            ],
                          );
                        },
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// The transparent glass capsule that marks the selected tab.
class _DockPill extends StatelessWidget {
  const _DockPill();

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(999),
        gradient: LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: <Color>[
            Colors.white.withValues(alpha: 0.055),
            Colors.white.withValues(alpha: 0),
          ],
          stops: const <double>[0.0, 0.55],
        ),
        border: Border.all(
          color: Colors.white.withValues(alpha: 0.16),
          width: 0.5,
        ),
      ),
    );
  }
}

class _DockTab extends StatelessWidget {
  const _DockTab({
    required this.section,
    required this.selected,
    required this.tokens,
    required this.onTap,
  });

  final WarehouseSection section;
  final bool selected;
  final GlassTokens tokens;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final palette = tokens.palette;
    return Semantics(
      button: true,
      selected: selected,
      enabled: onTap != null,
      inMutuallyExclusiveGroup: true,
      label: section.description,
      child: GestureDetector(
        key: WarehouseSectionSwitcher.tabKey(section),
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(
            minHeight: WarehouseSectionSwitcher.tabMinHeight,
          ),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 4),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              mainAxisAlignment: MainAxisAlignment.center,
              children: <Widget>[
                Icon(
                  _iconFor(section),
                  size: WarehouseSectionSwitcher.iconSize,
                  color: selected ? palette.accentInk : palette.textSoft,
                ),
                const SizedBox(height: 4),
                // Exclude the short visible label from semantics: the tab
                // already announces section.description above.
                ExcludeSemantics(
                  child: Text(
                    section.label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w500,
                      letterSpacing: 0.3,
                      height: 1.2,
                      color: selected ? palette.text : palette.textSoft,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Large-text fallback: a dropdown (icons + labels can crowd at 200 % text).
class WarehouseSectionDropdown extends StatelessWidget {
  const WarehouseSectionDropdown({
    super.key,
    required this.value,
    required this.onChanged,
  });

  final WarehouseSection value;
  final ValueChanged<WarehouseSection> onChanged;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 0, 12, 8),
      child: DropdownButtonFormField<WarehouseSection>(
        initialValue: value,
        isExpanded: true,
        decoration: const InputDecoration(isDense: true, labelText: '分区'),
        items: <DropdownMenuItem<WarehouseSection>>[
          for (final section in WarehouseSection.values)
            DropdownMenuItem(value: section, child: Text(section.description)),
        ],
        onChanged: (next) {
          if (next != null && next != value) onChanged(next);
        },
      ),
    );
  }
}

/// True when the dock falls back to [WarehouseSectionDropdown] (200 % text).
bool warehouseSwitcherNeedsDropdown(BuildContext context) =>
    MediaQuery.textScalerOf(context).scale(16) > 22;
