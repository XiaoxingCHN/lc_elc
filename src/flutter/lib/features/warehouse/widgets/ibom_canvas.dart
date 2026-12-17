import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../../ui/glass/glass_tokens.dart';
import '../../unified/models/ibom.dart';

/// Controller for zooming, fitting, and focusing [IbomCanvas].
class IbomCanvasController extends ChangeNotifier {
  final TransformationController transformationController =
      TransformationController();

  Size _viewportSize = Size.zero;
  IbomViewportTransform? _lastTransform;

  void _updateGeometry(Size size, IbomViewportTransform transform) {
    _viewportSize = size;
    _lastTransform = transform;
  }

  double get currentZoom =>
      transformationController.value.getMaxScaleOnAxis().clamp(0.1, 32.0);

  void fitToScreen() {
    transformationController.value = Matrix4.identity();
    notifyListeners();
  }

  /// Zooms/pans the viewport so [components] are centred comfortably.
  void focusOnComponents(List<IbomComponent> components) {
    final transform = _lastTransform;
    if (transform == null ||
        _viewportSize.isEmpty ||
        components.isEmpty) {
      return;
    }

    var minX = double.infinity;
    var minY = double.infinity;
    var maxX = double.negativeInfinity;
    var maxY = double.negativeInfinity;
    for (final c in components) {
      final box = c.boundingBox;
      if (box.minX < minX) minX = box.minX;
      if (box.minY < minY) minY = box.minY;
      if (box.maxX > maxX) maxX = box.maxX;
      if (box.maxY > maxY) maxY = box.maxY;
    }
    if (!minX.isFinite || !maxX.isFinite) return;

    final p1 = transform.boardToScreen(minX, minY);
    final p2 = transform.boardToScreen(maxX, maxY);
    final targetCenter = Offset((p1.dx + p2.dx) / 2.0, (p1.dy + p2.dy) / 2.0);
    final spanW = math.max(12.0, (p2.dx - p1.dx).abs());
    final spanH = math.max(12.0, (p2.dy - p1.dy).abs());

    final fitScale = math.min(
      (_viewportSize.width * 0.45) / spanW,
      (_viewportSize.height * 0.45) / spanH,
    );
    final targetZoom = math.max(currentZoom, fitScale.clamp(1.6, 5.0));

    final tx = _viewportSize.width / 2.0 - targetCenter.dx * targetZoom;
    final ty = _viewportSize.height / 2.0 - targetCenter.dy * targetZoom;

    transformationController.value = Matrix4.identity()
      ..translateByDouble(tx, ty, 0.0, 1.0)
      ..scaleByDouble(targetZoom, targetZoom, 1.0, 1.0);
    notifyListeners();
  }

  @override
  void dispose() {
    transformationController.dispose();
    super.dispose();
  }
}

/// Interactive 2D PCB iBOM canvas built with Flutter's native
/// [InteractiveViewer] + [CustomPaint]. Zero third-party SVG/WebView runtime.
class IbomCanvas extends StatefulWidget {
  const IbomCanvas({
    super.key,
    required this.layout,
    required this.layerView,
    required this.controller,
    required this.highlightedDesignators,
    this.activeDesignator,
    this.preparedDesignators = const <String>{},
    this.solderedDesignators = const <String>{},
    this.shortageDesignators = const <String>{},
    this.matchingDesignators,
    this.onTapComponent,
    this.onTapEmpty,
  });

  final IbomLayout layout;
  final IbomLayerView layerView;
  final IbomCanvasController controller;
  final Set<String> highlightedDesignators;
  final String? activeDesignator;
  final Set<String> preparedDesignators;
  final Set<String> solderedDesignators;
  final Set<String> shortageDesignators;

  /// When non-null, components outside this set are visually dimmed (search).
  final Set<String>? matchingDesignators;

  final ValueChanged<IbomHitResult>? onTapComponent;
  final VoidCallback? onTapEmpty;

  @override
  State<IbomCanvas> createState() => _IbomCanvasState();
}

class _IbomCanvasState extends State<IbomCanvas> {
  @override
  Widget build(BuildContext context) {
    final palette = GlassTokens.ofContext(context).palette;
    final mirrorHorizontal = widget.layerView == IbomLayerView.bottom;

    return LayoutBuilder(
      builder: (context, constraints) {
        final size = Size(
          constraints.maxWidth.isFinite ? constraints.maxWidth : 600,
          constraints.maxHeight.isFinite ? constraints.maxHeight : 400,
        );
        final transform = IbomViewportTransform.fit(
          bounds: widget.layout.bounds,
          canvasSize: size,
          yUp: widget.layout.yUp,
          mirrorHorizontal: mirrorHorizontal,
        );
        widget.controller._updateGeometry(size, transform);

        return ClipRect(
          child: ColoredBox(
            color: palette.brightness == Brightness.dark
                ? const Color(0xFF070A09)
                : const Color(0xFFE7EDF1),
            child: InteractiveViewer(
              transformationController:
                  widget.controller.transformationController,
              minScale: 0.5,
              maxScale: 16.0,
              boundaryMargin: const EdgeInsets.all(240),
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTapUp: (details) {
                  final hit = hitTestIbomScreen(
                    layout: widget.layout,
                    screenPosition: details.localPosition,
                    transform: transform,
                    view: widget.layerView,
                    zoomScale: widget.controller.currentZoom,
                  );
                  if (hit != null) {
                    widget.onTapComponent?.call(hit);
                  } else {
                    widget.onTapEmpty?.call();
                  }
                },
                child: AnimatedBuilder(
                  animation: widget.controller.transformationController,
                  builder: (context, _) {
                    return CustomPaint(
                      size: size,
                      painter: IbomCanvasPainter(
                        layout: widget.layout,
                        transform: transform,
                        layerView: widget.layerView,
                        zoomScale: widget.controller.currentZoom,
                        highlightedDesignators: widget.highlightedDesignators,
                        activeDesignator: widget.activeDesignator,
                        preparedDesignators: widget.preparedDesignators,
                        solderedDesignators: widget.solderedDesignators,
                        shortageDesignators: widget.shortageDesignators,
                        matchingDesignators: widget.matchingDesignators,
                        palette: palette,
                      ),
                    );
                  },
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}

/// CustomPainter rendering PCB outlines, cutouts, SMD/THT pads, component
/// courtyards, status markers, and active/group highlights.
class IbomCanvasPainter extends CustomPainter {
  const IbomCanvasPainter({
    required this.layout,
    required this.transform,
    required this.layerView,
    required this.zoomScale,
    required this.highlightedDesignators,
    required this.activeDesignator,
    required this.preparedDesignators,
    required this.solderedDesignators,
    required this.shortageDesignators,
    required this.matchingDesignators,
    required this.palette,
  });

  final IbomLayout layout;
  final IbomViewportTransform transform;
  final IbomLayerView layerView;
  final double zoomScale;
  final Set<String> highlightedDesignators;
  final String? activeDesignator;
  final Set<String> preparedDesignators;
  final Set<String> solderedDesignators;
  final Set<String> shortageDesignators;
  final Set<String>? matchingDesignators;
  final GlassPalette palette;

  @override
  void paint(Canvas canvas, Size size) {
    _paintBoardOutline(canvas);

    // Draw back layer first with lower emphasis when viewing both sides.
    final ordered = <IbomComponent>[];
    final highlighted = <IbomComponent>[];
    for (final comp in layout.components) {
      if (!comp.isVisibleOn(layerView)) continue;
      if (highlightedDesignators.contains(comp.designator) ||
          comp.designator == activeDesignator) {
        highlighted.add(comp);
      } else {
        ordered.add(comp);
      }
    }

    if (layerView == IbomLayerView.both) {
      ordered.sort((a, b) {
        if (a.layer == b.layer) return 0;
        return a.layer == 'bottom' ? -1 : 1;
      });
    }

    for (final comp in ordered) {
      _paintComponent(canvas, comp, isHighlighted: false);
    }
    for (final comp in highlighted) {
      _paintComponent(canvas, comp, isHighlighted: true);
    }
  }

  void _paintBoardOutline(Canvas canvas) {
    if (layout.outline.isEmpty) {
      final b = layout.bounds;
      final tl = transform.boardToScreen(b.minX, b.maxY);
      final br = transform.boardToScreen(b.maxX, b.minY);
      final rect = Rect.fromPoints(tl, br);
      canvas.drawRect(
        rect,
        Paint()
          ..color = _substrateColor
          ..style = PaintingStyle.fill,
      );
      canvas.drawRect(
        rect,
        Paint()
          ..color = palette.hairlineStrong
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1.5 / math.sqrt(zoomScale),
      );
      return;
    }

    final path = Path()..fillType = PathFillType.evenOdd;
    for (final ring in layout.outline) {
      if (ring.length < 2) continue;
      final first = transform.boardToScreen(ring.first.x, ring.first.y);
      path.moveTo(first.dx, first.dy);
      for (var i = 1; i < ring.length; i++) {
        final pt = transform.boardToScreen(ring[i].x, ring[i].y);
        path.lineTo(pt.dx, pt.dy);
      }
      path.close();
    }

    canvas.drawPath(
      path,
      Paint()
        ..color = _substrateColor
        ..style = PaintingStyle.fill,
    );
    canvas.drawPath(
      path,
      Paint()
        ..color = palette.hairlineStrong
        ..style = PaintingStyle.stroke
        ..strokeWidth = math.max(0.8, 1.5 / math.sqrt(zoomScale)),
    );
  }

  Color get _substrateColor => palette.brightness == Brightness.dark
      ? const Color(0xFF0E1814)
      : const Color(0xFFDCE6E0);

  void _paintComponent(
    Canvas canvas,
    IbomComponent comp, {
    required bool isHighlighted,
  }) {
    final isActive = comp.designator == activeDesignator;
    final isMatch =
        matchingDesignators == null ||
        matchingDesignators!.contains(comp.designator);
    final isSoldered = solderedDesignators.contains(comp.designator);
    final isPrepared = preparedDesignators.contains(comp.designator);
    final isShortage = shortageDesignators.contains(comp.designator);

    var alpha = isMatch ? 1.0 : 0.22;
    if (layerView == IbomLayerView.both &&
        comp.layer == 'bottom' &&
        !isHighlighted &&
        isMatch) {
      alpha = 0.55;
    }

    // Component bounding box / courtyard.
    final box = comp.boundingBox;
    final boxP1 = transform.boardToScreen(box.minX, box.minY);
    final boxP2 = transform.boardToScreen(box.maxX, box.maxY);
    final boxRect = Rect.fromPoints(boxP1, boxP2).inflate(isHighlighted ? 3.5 : 1.0);

    if (isHighlighted) {
      canvas.drawRRect(
        RRect.fromRectAndRadius(boxRect, const Radius.circular(4)),
        Paint()
          ..color = palette.accent.withValues(alpha: isActive ? 0.28 : 0.16)
          ..style = PaintingStyle.fill,
      );
      canvas.drawRRect(
        RRect.fromRectAndRadius(boxRect, const Radius.circular(4)),
        Paint()
          ..color = palette.accentInk
          ..style = PaintingStyle.stroke
          ..strokeWidth = math.max(1.2, (isActive ? 2.4 : 1.6) / math.sqrt(zoomScale)),
      );
    } else {
      Color boxStroke = palette.muted.withValues(alpha: 0.35 * alpha);
      if (isShortage) {
        boxStroke = palette.danger.withValues(alpha: 0.72 * alpha);
      } else if (isSoldered) {
        boxStroke = palette.success.withValues(alpha: 0.72 * alpha);
      } else if (isPrepared) {
        boxStroke = palette.warning.withValues(alpha: 0.65 * alpha);
      }
      canvas.drawRect(
        boxRect,
        Paint()
          ..color = boxStroke
          ..style = PaintingStyle.stroke
          ..strokeWidth = math.max(0.5, 0.9 / math.sqrt(zoomScale)),
      );
    }

    // Pads.
    for (final pad in comp.pads) {
      if (!pad.isVisibleOn(layerView)) continue;
      _paintPad(
        canvas,
        pad,
        componentLayer: comp.layer,
        isHighlighted: isHighlighted,
        isSoldered: isSoldered,
        alpha: alpha,
      );
    }

    // If a component has no pads in JSON, draw a centre marker so it stays visible.
    if (comp.pads.isEmpty) {
      final center = transform.boardToScreen(comp.x, comp.y);
      final r = math.max(3.0, 0.45 * transform.scale);
      canvas.drawCircle(
        center,
        r,
        Paint()
          ..color = (isHighlighted ? palette.accent : _padColor(comp.layer))
              .withValues(alpha: alpha),
      );
    }

    // Designator label when zoomed in or highlighted.
    final showLabel =
        isHighlighted ||
        (isMatch && (transform.scale * zoomScale >= 8.5 ||
            (layout.components.length <= 36 && boxRect.width >= 18)));
    if (showLabel && comp.designator.isNotEmpty) {
      _paintDesignatorLabel(
        canvas,
        comp.designator,
        boxRect.center,
        isHighlighted: isHighlighted,
        alpha: alpha,
      );
    }
  }

  Color _padColor(String padLayer) {
    if (padLayer == 'bottom') {
      return palette.brightness == Brightness.dark
          ? palette.glowSecondary
          : const Color(0xFF0E7C74);
    }
    if (padLayer == 'multi') {
      return palette.brightness == Brightness.dark
          ? const Color(0xFFE6C875)
          : const Color(0xFF9E6B00);
    }
    return palette.brightness == Brightness.dark
        ? const Color(0xFFD99B52)
        : const Color(0xFFB36B12);
  }

  void _paintPad(
    Canvas canvas,
    IbomPad pad, {
    required String componentLayer,
    required bool isHighlighted,
    required bool isSoldered,
    required double alpha,
  }) {
    final effectiveLayer = pad.layer == 'multi' ? 'multi' : pad.layer;
    var fillColor = isHighlighted
        ? palette.accent
        : (isSoldered ? palette.success : _padColor(effectiveLayer));
    fillColor = fillColor.withValues(alpha: isHighlighted ? 0.92 : 0.86 * alpha);

    final fillPaint = Paint()
      ..color = fillColor
      ..style = PaintingStyle.fill;

    if (pad.shape == IbomPadShape.polygon && pad.points.length >= 3) {
      final path = Path();
      final first = transform.boardToScreen(pad.points.first.x, pad.points.first.y);
      path.moveTo(first.dx, first.dy);
      for (var i = 1; i < pad.points.length; i++) {
        final pt = transform.boardToScreen(pad.points[i].x, pad.points[i].y);
        path.lineTo(pt.dx, pt.dy);
      }
      path.close();
      canvas.drawPath(path, fillPaint);
      if (isHighlighted) {
        canvas.drawPath(
          path,
          Paint()
            ..color = palette.accentInk
            ..style = PaintingStyle.stroke
            ..strokeWidth = 1.2 / math.sqrt(zoomScale),
        );
      }
    } else {
      final center = transform.boardToScreen(pad.x, pad.y);
      final wPx = math.max(2.0, pad.width * transform.scale);
      final hPx = math.max(2.0, pad.height * transform.scale);
      final rect = Rect.fromCenter(center: Offset.zero, width: wPx, height: hPx);

      canvas.save();
      canvas.translate(center.dx, center.dy);
      canvas.rotate(transform.screenRotationRadians(pad.rotation));

      switch (pad.shape) {
        case IbomPadShape.rect:
        case IbomPadShape.polygon:
          canvas.drawRect(rect, fillPaint);
          if (isHighlighted) {
            canvas.drawRect(
              rect,
              Paint()
                ..color = palette.accentInk
                ..style = PaintingStyle.stroke
                ..strokeWidth = 1.1 / math.sqrt(zoomScale),
            );
          }
          break;
        case IbomPadShape.ellipse:
          canvas.drawOval(rect, fillPaint);
          if (isHighlighted) {
            canvas.drawOval(
              rect,
              Paint()
                ..color = palette.accentInk
                ..style = PaintingStyle.stroke
                ..strokeWidth = 1.1 / math.sqrt(zoomScale),
            );
          }
          break;
        case IbomPadShape.oval:
          final r = math.min(wPx, hPx) / 2.0;
          final rrect = RRect.fromRectAndRadius(rect, Radius.circular(r));
          canvas.drawRRect(rrect, fillPaint);
          if (isHighlighted) {
            canvas.drawRRect(
              rrect,
              Paint()
                ..color = palette.accentInk
                ..style = PaintingStyle.stroke
                ..strokeWidth = 1.1 / math.sqrt(zoomScale),
            );
          }
          break;
      }
      canvas.restore();
    }

    // Drill hole for THT / via pads.
    if (pad.hole > 0) {
      final center = transform.boardToScreen(pad.x, pad.y);
      final holeRadius = math.max(1.0, (pad.hole * transform.scale) / 2.0);
      canvas.drawCircle(
        center,
        holeRadius,
        Paint()..color = _substrateColor,
      );
    }
  }

  void _paintDesignatorLabel(
    Canvas canvas,
    String text,
    Offset center, {
    required bool isHighlighted,
    required double alpha,
  }) {
    final fontSize = (10.0 / math.sqrt(zoomScale)).clamp(6.0, 11.5);
    final painter = TextPainter(
      text: TextSpan(
        text: text,
        style: TextStyle(
          fontSize: fontSize,
          fontWeight: FontWeight.w700,
          color: (isHighlighted ? palette.onAccent : palette.text)
              .withValues(alpha: isHighlighted ? 1.0 : math.min(1.0, alpha + 0.15)),
        ),
      ),
      textDirection: TextDirection.ltr,
    )..layout();

    final bgRect = Rect.fromCenter(
      center: center,
      width: painter.width + 6,
      height: painter.height + 2,
    );
    canvas.drawRRect(
      RRect.fromRectAndRadius(bgRect, const Radius.circular(3)),
      Paint()
        ..color = isHighlighted
            ? palette.accent
            : palette.panelStrong.withValues(alpha: 0.85 * alpha),
    );
    painter.paint(
      canvas,
      Offset(center.dx - painter.width / 2, center.dy - painter.height / 2),
    );
  }

  @override
  bool shouldRepaint(covariant IbomCanvasPainter oldDelegate) {
    return oldDelegate.layout != layout ||
        oldDelegate.layerView != layerView ||
        oldDelegate.zoomScale != zoomScale ||
        oldDelegate.activeDesignator != activeDesignator ||
        oldDelegate.highlightedDesignators != highlightedDesignators ||
        oldDelegate.preparedDesignators != preparedDesignators ||
        oldDelegate.solderedDesignators != solderedDesignators ||
        oldDelegate.shortageDesignators != shortageDesignators ||
        oldDelegate.matchingDesignators != matchingDesignators ||
        oldDelegate.palette != palette;
  }
}
