import 'package:flutter/material.dart';

import '../../../ui/glass/glass_tokens.dart';
import '../warehouse_section.dart';

/// Geometry of the bottom tray.
///
/// The operator's 2026-12-06 images are **sketches** (示意图): they show which
/// layout is wanted, not measurements. Nothing here was measured off them. Every
/// number below is this implementation's own choice, and the only hard
/// constraint on them is that the four boxes fit a 320 px phone.
///
/// Sizes are in **em** (multiples of the label font size) so they scale with it.
///
/// | element                | value            | at a 14 px label      |
/// |------------------------|------------------|-----------------------|
/// | box width              | text + 0.97 em   | see [boxPadH]         |
/// | box height             | 2.44 em          | 34 px                 |
/// | box stroke             | 0.12 em          | 1.7 px                |
/// | box radius             | 8 px             | `radiusField` / 2     |
/// | box-to-box gap         | 1.50 em          | 21 px                 |
/// | ring stroke            | 0.22 em          | 3.1 px                |
/// | ring-to-box gap        | 0.10 em          | 1.4 px                |
/// | caret offset from box  | 0.48 em          | 6.7 px                |
/// | caret size             | 0.36 x 0.61 em   | 5 x 8.5 px            |
///
/// The arithmetic below was checked against a measurement of the RENDERED
/// widget, not a model: a first draft fitted on paper and still overflowed a
/// 320 px phone by 8.4 px, because it assumed a glyph advance of exactly
/// [fontSize] (the theme's `bodyMedium` adds 0.25 px of tracking) and treated
/// the stroke as extra width (a [Container] already folds the border into its
/// padding).
///
/// The drawn box is only 2.44 em tall (34 px at a 14 px label), which is
/// **below** [GlassTokens.minTapTarget]. That height was chosen to resemble the
/// sketch, and a sketch is not a spec - so it is the first number to revisit if
/// the box itself should meet the minimum. Until then the slot is
/// [GlassTokens.minTapTarget] tall and the ring room around the box is
/// tappable, so a near miss stays on the same tab instead of landing on its
/// neighbour.
class WarehouseTrayMetrics {
  const WarehouseTrayMetrics._();

  /// Label size. 14 is the size at which the four boxes plus the gaps fit a
  /// 320 px phone without the row having to scroll (measured on the rendered
  /// row: `maxScrollExtent` is 0 at 320 px). It is not claimed to be the largest
  /// size that would fit.
  static const double fontSize = 14;

  static const double boxHeight = 2.44;
  static const double boxStroke = 0.12;

  /// Horizontal padding inside a box.
  ///
  /// The box is 0.97 em wider than its text (a chosen value). `Container` already adds
  /// [boxStroke] to its padding when it lays the border out, so only the
  /// remainder is padded here: 0.97 em - 2 x 0.12 em, split across the two
  /// sides. Padding the full 0.484 em made the box 1.21 em wider than its text
  /// and was one of the reasons the row overflowed a 320 px phone.
  static const double boxPadH = (0.97 - 2 * boxStroke) / 2;

  /// Tracking the glass theme's `bodyMedium` applies, in px. A CJK glyph is
  /// therefore [fontSize] + this wide, not [fontSize], and every width computed
  /// from the label length has to use [glyphAdvance].
  static const double glyphTracking = 0.25;

  /// Width of one CJK glyph in the tray: [fontSize] + [glyphTracking] = 14.25 px.
  static double get glyphAdvance => fontSize + glyphTracking;

  /// Corner radius: half of `GlassTokens.radiusField`. Token-derived, and it
  /// still reads as a rounded rectangle rather than a pill at this height.
  static const double boxRadius = 8;

  /// Visible distance between one box's right edge and the next box's left edge.
  static const double boxGap = 1.50;

  /// The ring is drawn OUTSIDE the box: the grey box stays and a ring is added
  /// around it, rather than recolouring the box border - the layout the
  /// operator sketched and confirmed.
  static const double ringStroke = 0.22;
  static const double ringGap = 0.10;

  /// Distance from the box edge to the ring's outer edge.
  static double get ringExtent => ringStroke + ringGap;

  /// The caret sits in the gap AFTER the selected box, pointing right.
  static const double caretOffset = 0.48;
  static const double caretWidth = 0.36;
  static const double caretHeight = 0.61;

  /// Space after the LAST box. Every box reserves [ringExtent] on both sides;
  /// the last box's caret needs [caretOffset] + [caretWidth], so this is only the
  /// remainder. It is a constant, so the last box never moves either.
  static const double trailingGap = 4;

  static const double trayPadH = 8;
  static const double trayPadBottom = 8;

  /// Space between two slots: the visible gap minus the ring room each side
  /// already contributes.
  static double slotGapFor(double fontSize) =>
      (boxGap - 2 * ringExtent) * fontSize;
}

/// One tab of the bottom tray.
///
/// A tab is a [SizedBox] of fixed height holding a [Stack]: the outlined box in
/// the middle, and - only when selected - a ring drawn around it and a caret in
/// the gap that follows. The ring and the caret live in space the slot always
/// reserves, so **selecting a tab never moves any box**: the layout is identical
/// for every selection, which is what makes the tray stable under the finger.
class WarehouseTrayTab extends StatelessWidget {
  const WarehouseTrayTab({
    super.key,
    required this.section,
    required this.selected,
    required this.onTap,
  });

  final WarehouseSection section;
  final bool selected;
  final VoidCallback? onTap;

  /// The outlined box itself.
  static Key boxKey(WarehouseSection section) =>
      ValueKey<String>('tray-box-${section.name}');

  /// The ring drawn around the selected box. Absent for every other tab.
  static Key ringKey(WarehouseSection section) =>
      ValueKey<String>('tray-ring-${section.name}');

  /// The caret in the gap after the selected box. Absent for every other tab.
  static Key caretKey(WarehouseSection section) =>
      ValueKey<String>('tray-caret-${section.name}');

  static double get _fs => WarehouseTrayMetrics.fontSize;
  static double get _boxH => WarehouseTrayMetrics.boxHeight * _fs;
  static double get _ringExtent => WarehouseTrayMetrics.ringExtent * _fs;

  /// Height of the slot: the drawn box plus its ring, but never below the
  /// declared minimum tap target.
  static double slotHeightFor(double minTapTarget) {
    final needed = _boxH + 2 * _ringExtent;
    return needed > minTapTarget ? needed : minTapTarget;
  }

  @override
  Widget build(BuildContext context) {
    final tokens = GlassTokens.ofContext(context);
    final palette = tokens.palette;
    final slotH = slotHeightFor(tokens.minTapTarget);
    final caretW = WarehouseTrayMetrics.caretWidth * _fs;
    final caretH = WarehouseTrayMetrics.caretHeight * _fs;
    final caretOffset = WarehouseTrayMetrics.caretOffset * _fs;
    final verticalInset = (slotH - _boxH) / 2;

    // The box: an outline and nothing else, as sketched. No fill and no
    // gradient - a filled box would also read as "selected" for every tab.
    final box = Container(
      key: boxKey(section),
      height: _boxH,
      padding: EdgeInsets.symmetric(
        horizontal: WarehouseTrayMetrics.boxPadH * _fs,
      ),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(WarehouseTrayMetrics.boxRadius),
        border: Border.all(
          color: palette.muted,
          width: WarehouseTrayMetrics.boxStroke * _fs,
        ),
      ),
      // `widthFactor`/`heightFactor` are load-bearing: a plain `Center` EXPANDS
      // to the biggest allowed size, so inside a slot with a bounded height
      // (Scaffold.bottomNavigationBar) the box filled the whole screen.
      child: Center(
        widthFactor: 1,
        heightFactor: 1,
        // The drawn label is a visual shorthand; a screen reader must hear the
        // long description, which the Semantics below already provides.
        child: ExcludeSemantics(
          child: Text(
            section.label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            // The theme's `bodyMedium` carries 0.25 px of tracking and a 1.43
            // line height, which made the boxes 0.25 px wider per glyph and 6 px
            // taller than the 2.44 em box height chosen here. The tray pins
            // both, so the fit arithmetic in [WarehouseTrayMetrics] is the whole
            // story. Inheritance stays on: the font family still comes from the
            // theme.
            style: TextStyle(
              color: palette.text,
              fontSize: _fs,
              letterSpacing: WarehouseTrayMetrics.glyphTracking,
              height: 1.0,
              fontWeight: FontWeight.w500,
            ),
          ),
        ),
      ),
    );

    return Padding(
      // Reserves the ring room on both sides, so the slot is the same width
      // whether or not this tab is the selected one.
      padding: EdgeInsets.symmetric(horizontal: _ringExtent),
      child: SizedBox(
        height: slotH,
        child: Semantics(
          button: true,
          selected: selected,
          enabled: onTap != null,
          inMutuallyExclusiveGroup: true,
          label: section.description,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: onTap,
            child: Stack(
              alignment: Alignment.center,
              // The ring and the caret are deliberately outside the slot.
              clipBehavior: Clip.none,
              children: <Widget>[
                if (selected)
                  Positioned(
                    left: -_ringExtent,
                    right: -_ringExtent,
                    top: verticalInset - _ringExtent,
                    height: _boxH + 2 * _ringExtent,
                    child: Container(
                      key: ringKey(section),
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(
                          WarehouseTrayMetrics.boxRadius + _ringExtent,
                        ),
                        border: Border.all(
                          color: palette.accentInk,
                          width: WarehouseTrayMetrics.ringStroke * _fs,
                        ),
                      ),
                    ),
                  ),
                box,
                if (selected)
                  Positioned(
                    right: -(caretOffset + caretW),
                    top: (slotH - caretH) / 2,
                    width: caretW,
                    height: caretH,
                    child: SizedBox(
                      key: caretKey(section),
                      child: CustomPaint(
                        painter: _CaretPainter(
                          // Dimmer than the ring, so the caret reads as
                          // secondary to it.
                          color: palette.accentInk.withValues(alpha: 0.62),
                        ),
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

/// A right-pointing triangle: the caret in the operator's sketch.
class _CaretPainter extends CustomPainter {
  const _CaretPainter({required this.color});

  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final path = Path()
      ..moveTo(0, 0)
      ..lineTo(size.width, size.height / 2)
      ..lineTo(0, size.height)
      ..close();
    canvas.drawPath(path, Paint()..color = color);
  }

  @override
  bool shouldRepaint(_CaretPainter oldDelegate) => oldDelegate.color != color;
}

/// The four-section tray: four separate outlined boxes with gaps between them.
///
/// Placement is the shell's job: on a desktop the shell puts this under the app
/// bar, on a phone in the bottom bar slot. The control itself is identical in
/// both places so the operator sees the same affordance everywhere - only its
/// position changes.
///
/// The row scrolls horizontally instead of overflowing, which is what keeps it
/// usable at 320 px with 200 % text; labels ellipsize rather than clip. Above
/// the threshold in [warehouseSwitcherNeedsDropdown] the shell swaps this for
/// [WarehouseSectionDropdown].
class WarehouseSectionSwitcher extends StatelessWidget {
  const WarehouseSectionSwitcher({
    super.key,
    required this.value,
    required this.onChanged,
    this.expanded = true,
  });

  final WarehouseSection value;
  final ValueChanged<WarehouseSection> onChanged;

  /// True centres the row in the available width (the phone bottom bar); false
  /// sizes to the boxes (the desktop strip, where a full-width row reads as a
  /// second toolbar).
  final bool expanded;

  @override
  Widget build(BuildContext context) {
    final slotGap = WarehouseTrayMetrics.slotGapFor(
      WarehouseTrayMetrics.fontSize,
    );
    const trailing = WarehouseTrayMetrics.trailingGap;

    return Padding(
      padding: const EdgeInsets.fromLTRB(
        WarehouseTrayMetrics.trayPadH,
        0,
        WarehouseTrayMetrics.trayPadH,
        WarehouseTrayMetrics.trayPadBottom,
      ),
      child: LayoutBuilder(
        builder: (context, constraints) {
          return SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: ConstrainedBox(
              constraints: BoxConstraints(
                minWidth: expanded ? constraints.maxWidth : 0,
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                mainAxisAlignment: MainAxisAlignment.center,
                children: <Widget>[
                  for (var i = 0; i < WarehouseSection.values.length; i++) ...<Widget>[
                    WarehouseTrayTab(
                      section: WarehouseSection.values[i],
                      selected: WarehouseSection.values[i] == value,
                      onTap: onChanged == null
                          ? null
                          : () => onChanged!(WarehouseSection.values[i]),
                    ),
                    // A gap AFTER EVERY box but the last one. The old loop added
                    // one after all four, which put a full 12 px gap where the
                    // 4 px caret allowance belongs.
                    if (i < WarehouseSection.values.length - 1)
                      SizedBox(width: slotGap),
                  ],
                  // After the last box: only the caret of the last tab reaches
                  // past its own ring room, so this is much narrower than a gap.
                  const SizedBox(width: trailing),
                ],
              ),
            ),
          );
        },
      ),
    );
  }
}

/// Large-text fallback for [WarehouseSectionSwitcher].
///
/// Text only, like the tray: the sketched tray has no icons, and a dropdown is
/// already a different affordance from the row.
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
        decoration: const InputDecoration(
          isDense: true,
          labelText: '分区',
        ),
        items: <DropdownMenuItem<WarehouseSection>>[
          for (final section in WarehouseSection.values)
            DropdownMenuItem(
              value: section,
              child: Text(section.description),
            ),
        ],
        onChanged: (next) {
          if (next != null && next != value) onChanged(next);
        },
      ),
    );
  }
}

/// True when the tray must fall back to [WarehouseSectionDropdown].
///
/// Same rule (and same threshold) as the receipt workspace's step switcher: at
/// 200 % text the labels alone are fine, but the boxes grow past the space a
/// phone bottom bar can spare.
bool warehouseSwitcherNeedsDropdown(BuildContext context) =>
    MediaQuery.textScalerOf(context).scale(16) > 22;
