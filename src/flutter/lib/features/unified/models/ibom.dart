import 'dart:convert';
import 'dart:math' as math;
import 'dart:ui' show Offset, Size;

import 'json_read.dart';
import 'project.dart';

/// Viewing orientation of the 2D iBOM canvas.
enum IbomLayerView { top, bottom, both }

/// Pad geometry shape in `ibom_json v1`.
enum IbomPadShape {
  rect,
  oval,
  ellipse,
  polygon;

  static IbomPadShape parse(Object? raw) {
    final text = asString(raw)?.toLowerCase() ?? '';
    switch (text) {
      case 'oval':
      case 'roundrect':
      case 'round_rect':
      case 'stadium':
        return IbomPadShape.oval;
      case 'ellipse':
      case 'circle':
        return IbomPadShape.ellipse;
      case 'polygon':
      case 'poly':
      case 'custom':
        return IbomPadShape.polygon;
      case 'rect':
      default:
        return IbomPadShape.rect;
    }
  }
}

/// 2D point in PCB board coordinates (millimetres).
class IbomPoint {
  const IbomPoint(this.x, this.y);

  final double x;
  final double y;

  static IbomPoint? tryFromJson(Object? value) {
    if (value is List && value.length >= 2) {
      final px = asDouble(value[0]);
      final py = asDouble(value[1]);
      if (px != null && py != null && px.isFinite && py.isFinite) {
        return IbomPoint(px, py);
      }
      return null;
    }
    if (value is Map) {
      final map = asMap(value);
      final px = firstDouble(map, const ['x', 'X']);
      final py = firstDouble(map, const ['y', 'Y']);
      if (px != null && py != null && px.isFinite && py.isFinite) {
        return IbomPoint(px, py);
      }
    }
    return null;
  }

  static List<IbomPoint> listFromJson(Object? value) {
    if (value is! List) return const <IbomPoint>[];
    final points = <IbomPoint>[];
    for (final entry in value) {
      final pt = tryFromJson(entry);
      if (pt != null) points.add(pt);
    }
    return points;
  }

  @override
  bool operator ==(Object other) =>
      other is IbomPoint && other.x == x && other.y == y;

  @override
  int get hashCode => Object.hash(x, y);

  @override
  String toString() => 'IbomPoint($x, $y)';
}

/// Axis-aligned bounding box in millimetres.
class IbomBounds {
  const IbomBounds({
    required this.minX,
    required this.minY,
    required this.maxX,
    required this.maxY,
  });

  final double minX;
  final double minY;
  final double maxX;
  final double maxY;

  double get width => math.max(0.0, maxX - minX);
  double get height => math.max(0.0, maxY - minY);
  double get centerX => (minX + maxX) / 2.0;
  double get centerY => (minY + maxY) / 2.0;
  bool get isValid =>
      minX.isFinite &&
      minY.isFinite &&
      maxX.isFinite &&
      maxY.isFinite &&
      maxX > minX &&
      maxY > minY;

  static const IbomBounds fallback = IbomBounds(
    minX: 0,
    minY: 0,
    maxX: 100,
    maxY: 60,
  );

  static IbomBounds? tryFromJson(Object? value) {
    final map = asMap(value);
    if (map.isEmpty) return null;
    final minX = firstDouble(map, const ['min_x', 'minX']);
    final minY = firstDouble(map, const ['min_y', 'minY']);
    final maxX = firstDouble(map, const ['max_x', 'maxX']);
    final maxY = firstDouble(map, const ['max_y', 'maxY']);
    if (minX == null || minY == null || maxX == null || maxY == null) {
      return null;
    }
    final bounds = IbomBounds(minX: minX, minY: minY, maxX: maxX, maxY: maxY);
    return bounds.isValid ? bounds : null;
  }

  /// Derives bounds from outline polygons and components when explicit `bounds`
  /// are missing or degenerate.
  static IbomBounds derive({
    required List<List<IbomPoint>> outline,
    required List<IbomComponent> components,
  }) {
    var minX = double.infinity;
    var minY = double.infinity;
    var maxX = double.negativeInfinity;
    var maxY = double.negativeInfinity;

    void include(double x, double y) {
      if (!x.isFinite || !y.isFinite) return;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }

    for (final ring in outline) {
      for (final pt in ring) {
        include(pt.x, pt.y);
      }
    }
    for (final comp in components) {
      include(comp.x, comp.y);
      for (final pad in comp.pads) {
        final half = math.max(pad.width, pad.height) / 2.0;
        include(pad.x - half, pad.y - half);
        include(pad.x + half, pad.y + half);
        for (final pt in pad.points) {
          include(pt.x, pt.y);
        }
      }
    }

    if (!minX.isFinite || !minY.isFinite || !maxX.isFinite || !maxY.isFinite) {
      return fallback;
    }
    if (maxX <= minX) {
      minX -= 5;
      maxX += 5;
    }
    if (maxY <= minY) {
      minY -= 5;
      maxY += 5;
    }
    return IbomBounds(minX: minX, minY: minY, maxX: maxX, maxY: maxY);
  }
}

/// Normalizes a board/pad layer string into `top`, `bottom`, or `multi`.
String normalizeIbomLayer(Object? raw, {String fallback = 'top'}) {
  final text = asString(raw)?.toLowerCase() ?? '';
  if (text == 'bottom' || text == 'b' || text == 'bot' || text == 'b.cu') {
    return 'bottom';
  }
  if (text == 'multi' || text == 'both' || text == 'all' || text == 'tht') {
    return 'multi';
  }
  if (text == 'top' || text == 't' || text == 'f.cu') {
    return 'top';
  }
  return fallback;
}

/// One PCB pad belonging to a component.
class IbomPad {
  const IbomPad({
    required this.x,
    required this.y,
    required this.width,
    required this.height,
    required this.shape,
    this.rotation = 0.0,
    this.layer = 'top',
    this.hole = 0.0,
    this.points = const <IbomPoint>[],
  });

  final double x;
  final double y;
  final double width;
  final double height;
  final IbomPadShape shape;
  final double rotation;

  /// `'top'`, `'bottom'`, or `'multi'`.
  final String layer;

  /// Drill diameter in mm (`0.0` for SMD pads).
  final double hole;

  /// Polygon vertices in board coordinates (when [shape] is [IbomPadShape.polygon]).
  final List<IbomPoint> points;

  bool get isThroughHole => hole > 0 || layer == 'multi';

  bool isVisibleOn(IbomLayerView view) {
    switch (view) {
      case IbomLayerView.top:
        return layer == 'top' || layer == 'multi';
      case IbomLayerView.bottom:
        return layer == 'bottom' || layer == 'multi';
      case IbomLayerView.both:
        return true;
    }
  }

  /// Extent of this pad in board space.
  IbomBounds get bounds {
    if (shape == IbomPadShape.polygon && points.isNotEmpty) {
      var minX = double.infinity;
      var minY = double.infinity;
      var maxX = double.negativeInfinity;
      var maxY = double.negativeInfinity;
      for (final p in points) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
      return IbomBounds(minX: minX, minY: minY, maxX: maxX, maxY: maxY);
    }
    final rad = rotation * math.pi / 180.0;
    final cosA = math.cos(rad).abs();
    final sinA = math.sin(rad).abs();
    final halfW = (width * cosA + height * sinA) / 2.0;
    final halfH = (width * sinA + height * cosA) / 2.0;
    return IbomBounds(
      minX: x - halfW,
      minY: y - halfH,
      maxX: x + halfW,
      maxY: y + halfH,
    );
  }

  /// Returns true if `(bx, by)` in board mm falls inside this pad (expanded by
  /// [extraToleranceMm] for finger/pointer ergonomics).
  bool containsBoardPoint(double bx, double by, {double extraToleranceMm = 0}) {
    if (shape == IbomPadShape.polygon && points.length >= 3) {
      if (_pointInPolygon(bx, by, points)) return true;
      if (extraToleranceMm <= 0) return false;
      return _distanceToPolygonEdges(bx, by, points) <= extraToleranceMm;
    }

    final rad = -rotation * math.pi / 180.0;
    final dx = bx - x;
    final dy = by - y;
    final cosA = math.cos(rad);
    final sinA = math.sin(rad);
    final lx = dx * cosA - dy * sinA;
    final ly = dx * sinA + dy * cosA;

    final hw = math.max(0.05, width / 2.0);
    final hh = math.max(0.05, height / 2.0);

    switch (shape) {
      case IbomPadShape.rect:
      case IbomPadShape.polygon:
        return lx.abs() <= hw + extraToleranceMm &&
            ly.abs() <= hh + extraToleranceMm;
      case IbomPadShape.ellipse:
        final a = hw + extraToleranceMm;
        final b = hh + extraToleranceMm;
        return (lx * lx) / (a * a) + (ly * ly) / (b * b) <= 1.0;
      case IbomPadShape.oval:
        if (hw >= hh) {
          final radius = hh + extraToleranceMm;
          final segHalf = math.max(0.0, hw - hh);
          final cx = lx.clamp(-segHalf, segHalf);
          final distSq = (lx - cx) * (lx - cx) + ly * ly;
          return distSq <= radius * radius;
        } else {
          final radius = hw + extraToleranceMm;
          final segHalf = math.max(0.0, hh - hw);
          final cy = ly.clamp(-segHalf, segHalf);
          final distSq = lx * lx + (ly - cy) * (ly - cy);
          return distSq <= radius * radius;
        }
    }
  }

  static bool _pointInPolygon(double x, double y, List<IbomPoint> poly) {
    var inside = false;
    var j = poly.length - 1;
    for (var i = 0; i < poly.length; i++) {
      final xi = poly[i].x;
      final yi = poly[i].y;
      final xj = poly[j].x;
      final yj = poly[j].y;
      final intersects =
          ((yi > y) != (yj > y)) &&
          (x < (xj - xi) * (y - yi) / ((yj - yi) == 0 ? 1e-12 : (yj - yi)) + xi);
      if (intersects) inside = !inside;
      j = i;
    }
    return inside;
  }

  static double _distanceToPolygonEdges(
    double px,
    double py,
    List<IbomPoint> poly,
  ) {
    var best = double.infinity;
    var j = poly.length - 1;
    for (var i = 0; i < poly.length; i++) {
      final a = poly[j];
      final b = poly[i];
      final d = _distanceToSegment(px, py, a.x, a.y, b.x, b.y);
      if (d < best) best = d;
      j = i;
    }
    return best;
  }

  static double _distanceToSegment(
    double px,
    double py,
    double ax,
    double ay,
    double bx,
    double by,
  ) {
    final abx = bx - ax;
    final aby = by - ay;
    final lenSq = abx * abx + aby * aby;
    if (lenSq <= 1e-12) {
      final dx = px - ax;
      final dy = py - ay;
      return math.sqrt(dx * dx + dy * dy);
    }
    final t = (((px - ax) * abx + (py - ay) * aby) / lenSq).clamp(0.0, 1.0);
    final cx = ax + t * abx;
    final cy = ay + t * aby;
    final dx = px - cx;
    final dy = py - cy;
    return math.sqrt(dx * dx + dy * dy);
  }

  factory IbomPad.fromJson(
    Map<String, dynamic> json, {
    String defaultLayer = 'top',
  }) {
    final width = (firstDouble(json, const ['width', 'w']) ?? 0.5).abs();
    final height = (firstDouble(json, const ['height', 'h']) ?? width).abs();
    return IbomPad(
      x: firstDouble(json, const ['x']) ?? 0.0,
      y: firstDouble(json, const ['y']) ?? 0.0,
      width: width > 0 ? width : 0.4,
      height: height > 0 ? height : 0.4,
      shape: IbomPadShape.parse(json['shape']),
      rotation: firstDouble(json, const ['rotation', 'angle']) ?? 0.0,
      layer: normalizeIbomLayer(json['layer'], fallback: defaultLayer),
      hole: (firstDouble(json, const ['hole', 'drill']) ?? 0.0).abs(),
      points: IbomPoint.listFromJson(json['points']),
    );
  }
}

/// One placed component on the PCB.
class IbomComponent {
  const IbomComponent({
    required this.designator,
    required this.layer,
    required this.x,
    required this.y,
    this.rotation = 0.0,
    this.footprint = '',
    this.value = '',
    this.lcscCode = '',
    this.pads = const <IbomPad>[],
  });

  final String designator;

  /// `'top'` or `'bottom'`.
  final String layer;

  final double x;
  final double y;
  final double rotation;
  final String footprint;
  final String value;

  /// Normalized uppercase LCSC C-code (e.g. `C25804`), or `''` if absent.
  final String lcscCode;

  final List<IbomPad> pads;

  /// Canonical group key for BOM grouping (`lcsc:C...` or `vf:<value>|<footprint>`).
  String get bomGroupKey {
    if (lcscCode.isNotEmpty) return 'lcsc:$lcscCode';
    return 'vf:${value.trim().toLowerCase()}|${footprint.trim().toLowerCase()}';
  }

  /// Bounding box covering all pads, or a nominal 1.2×1.2 mm box around `(x, y)`.
  IbomBounds get boundingBox {
    if (pads.isEmpty) {
      return IbomBounds(
        minX: x - 0.6,
        minY: y - 0.6,
        maxX: x + 0.6,
        maxY: y + 0.6,
      );
    }
    var minX = double.infinity;
    var minY = double.infinity;
    var maxX = double.negativeInfinity;
    var maxY = double.negativeInfinity;
    for (final pad in pads) {
      final b = pad.bounds;
      if (b.minX < minX) minX = b.minX;
      if (b.minY < minY) minY = b.minY;
      if (b.maxX > maxX) maxX = b.maxX;
      if (b.maxY > maxY) maxY = b.maxY;
    }
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    return IbomBounds(minX: minX, minY: minY, maxX: maxX, maxY: maxY);
  }

  bool isVisibleOn(IbomLayerView view) {
    switch (view) {
      case IbomLayerView.top:
        return layer == 'top' || pads.any((pad) => pad.isVisibleOn(view));
      case IbomLayerView.bottom:
        return layer == 'bottom' || pads.any((pad) => pad.isVisibleOn(view));
      case IbomLayerView.both:
        return true;
    }
  }

  bool containsBoundingBoxPoint(
    double bx,
    double by, {
    double extraToleranceMm = 0,
  }) {
    final box = boundingBox;
    return bx >= box.minX - extraToleranceMm &&
        bx <= box.maxX + extraToleranceMm &&
        by >= box.minY - extraToleranceMm &&
        by <= box.maxY + extraToleranceMm;
  }

  factory IbomComponent.fromJson(Map<String, dynamic> json) {
    final layer = normalizeIbomLayer(json['layer'], fallback: 'top');
    final normalizedLayer = layer == 'bottom' ? 'bottom' : 'top';
    final rawCode = firstString(json, const ['lcsc_code', 'catalog_code']) ?? '';
    return IbomComponent(
      designator:
          firstString(json, const ['designator', 'ref', 'reference']) ?? '',
      layer: normalizedLayer,
      x: firstDouble(json, const ['x']) ?? 0.0,
      y: firstDouble(json, const ['y']) ?? 0.0,
      rotation: firstDouble(json, const ['rotation', 'angle']) ?? 0.0,
      footprint: firstString(json, const ['footprint', 'package']) ?? '',
      value: firstString(json, const ['value', 'val', 'comment']) ?? '',
      lcscCode: rawCode.trim().toUpperCase(),
      pads: asMapList(json['pads'])
          .map((pad) => IbomPad.fromJson(pad, defaultLayer: normalizedLayer))
          .toList(),
    );
  }
}

/// Structured `ibom_json` v1 geometry payload.
class IbomLayout {
  const IbomLayout({
    required this.schemaVersion,
    required this.unit,
    required this.yUp,
    required this.bounds,
    required this.outline,
    required this.components,
    this.sourceKind = '',
    this.sourceBoardName = '',
    this.exportedAt = '',
    this.topSvg,
    this.bottomSvg,
  });

  final int schemaVersion;
  final String unit;
  final bool yUp;
  final IbomBounds bounds;

  /// Multi-ring board outline polygons (outer contour + inner cutouts).
  final List<List<IbomPoint>> outline;

  final List<IbomComponent> components;
  final String sourceKind;
  final String sourceBoardName;
  final String exportedAt;
  final String? topSvg;
  final String? bottomSvg;

  bool get hasGeometry => outline.isNotEmpty || components.isNotEmpty;

  static const IbomLayout empty = IbomLayout(
    schemaVersion: 1,
    unit: 'mm',
    yUp: true,
    bounds: IbomBounds.fallback,
    outline: <List<IbomPoint>>[],
    components: <IbomComponent>[],
  );

  factory IbomLayout.fromJson(Map<String, dynamic> json) {
    final source = asMap(json['source']);
    final outline = <List<IbomPoint>>[];
    final rawOutline = json['outline'];
    if (rawOutline is List) {
      // Support both `[[[x, y], ...]]` (multi-ring) and `[[x, y], ...]` (single ring).
      if (rawOutline.isNotEmpty &&
          rawOutline.first is List &&
          (rawOutline.first as List).isNotEmpty &&
          (rawOutline.first as List).first is num) {
        final ring = IbomPoint.listFromJson(rawOutline);
        if (ring.isNotEmpty) outline.add(ring);
      } else {
        for (final entry in rawOutline) {
          final ring = IbomPoint.listFromJson(entry);
          if (ring.isNotEmpty) outline.add(ring);
        }
      }
    }

    final components = asMapList(json['components'])
        .map(IbomComponent.fromJson)
        .where((c) => c.designator.isNotEmpty || c.pads.isNotEmpty)
        .toList();

    final explicitBounds = IbomBounds.tryFromJson(json['bounds']);
    final bounds =
        explicitBounds ??
        IbomBounds.derive(outline: outline, components: components);

    final surfaces = asMap(json['surfaces']);

    return IbomLayout(
      schemaVersion: firstInt(json, const ['schema_version']) ?? 1,
      unit: firstString(json, const ['unit']) ?? 'mm',
      yUp: asBool(json['y_up'], fallback: true),
      bounds: bounds,
      outline: outline,
      components: components,
      sourceKind: firstString(source, const ['kind']) ?? '',
      sourceBoardName: firstString(source, const ['board_name']) ?? '',
      exportedAt: firstString(source, const ['exported_at']) ?? '',
      topSvg: firstString(surfaces, const ['top_svg']),
      bottomSvg: firstString(surfaces, const ['bottom_svg']),
    );
  }
}

/// One in-stock physical bag listed under `stock_index[lcscCode].bags`.
class IbomStockBag {
  const IbomStockBag({
    required this.bagId,
    required this.traceCode,
    required this.locationId,
    required this.locationCode,
    required this.locationName,
    required this.quantity,
    required this.availableQuantity,
  });

  final int? bagId;
  final String traceCode;
  final int? locationId;
  final String locationCode;
  final String locationName;
  final double quantity;
  final double availableQuantity;

  String get locationDisplay => locationCode.isNotEmpty
      ? (locationName.isNotEmpty && locationName != locationCode
            ? '$locationCode · $locationName'
            : locationCode)
      : locationName;

  factory IbomStockBag.fromJson(Map<String, dynamic> json) {
    final qty =
        firstDouble(json, const ['quantity', 'qty', 'available_quantity']) ??
        0.0;
    final avail =
        firstDouble(json, const ['available_quantity', 'available_qty']) ?? qty;
    return IbomStockBag(
      bagId: firstInt(json, const ['bag_id', 'id']),
      traceCode:
          firstString(json, const ['trace_code', 'code', 'bag_code']) ?? '',
      locationId: firstInt(json, const ['location_id']),
      locationCode: firstString(json, const ['location_code']) ?? '',
      locationName: firstString(json, const ['location_name', 'location']) ?? '',
      quantity: qty,
      availableQuantity: avail,
    );
  }
}

/// Real Odoo `stock.quant` & project occupancy entry for one LCSC C-code.
class IbomStockEntry {
  const IbomStockEntry({
    required this.lcscCode,
    required this.itemKey,
    required this.name,
    required this.availableQty,
    required this.onHandQty,
    required this.primaryLocationCode,
    required this.primaryLocationName,
    required this.bags,
    required this.occupiedQty,
    required this.shortageQty,
    this.requiredQty,
    this.bound = false,
    this.isSelfSupplied = false,
    this.alternates = const <BomAlternate>[],
    this.bucket,
    this.alternateUsed,
  });

  final String lcscCode;
  final String itemKey;
  final String name;
  final double? availableQty;
  final double? onHandQty;
  final String primaryLocationCode;
  final String primaryLocationName;
  final List<IbomStockBag> bags;
  final double occupiedQty;
  final double shortageQty;
  final double? requiredQty;
  final bool bound;
  final bool isSelfSupplied;
  final List<BomAlternate> alternates;
  final BomBucket? bucket;
  final BomAlternateUsed? alternateUsed;

  bool get hasStock => (availableQty ?? 0) > 0;
  bool get hasShortage => !isSelfSupplied && shortageQty > 0;

  BomBucket get effectiveBucket =>
      bucket ??
      BomBucket.parse(
        null,
        isSelfSupplied: isSelfSupplied,
        shortageQuantity: shortageQty,
      );

  String get effectiveItemKey {
    if (itemKey.isNotEmpty) return itemKey;
    if (lcscCode.isNotEmpty) return 'lcsc:$lcscCode';
    return '';
  }

  String get primaryLocationDisplay {
    if (primaryLocationCode.isNotEmpty &&
        primaryLocationName.isNotEmpty &&
        primaryLocationName != primaryLocationCode) {
      return '$primaryLocationCode ($primaryLocationName)';
    }
    return primaryLocationCode.isNotEmpty
        ? primaryLocationCode
        : primaryLocationName;
  }

  factory IbomStockEntry.fromJson(
    Map<String, dynamic> json, {
    String? keyCode,
  }) {
    final code =
        (firstString(json, const ['lcsc_code', 'catalog_code']) ?? keyCode ?? '')
            .trim()
            .toUpperCase();
    final available = firstDouble(json, const [
      'available_qty',
      'available_quantity',
      'lab_available_quantity',
    ]);
    final onHand = firstDouble(json, const [
      'on_hand_qty',
      'on_hand_quantity',
      'lab_quantity',
    ]);
    final itemKey = firstString(json, const ['item_key']) ?? '';
    final isSelfSupplied = asBool(json['is_self_supplied']);
    final shortage =
        firstDouble(json, const ['shortage_qty', 'shortage_quantity']) ?? 0.0;
    final altUsedMap = asMap(json['alternate_used']);
    final rawBucket = asString(json['bucket']);
    return IbomStockEntry(
      lcscCode: code,
      itemKey: itemKey,
      name: firstString(json, const ['name', 'product_name']) ?? '',
      availableQty: available,
      onHandQty: onHand,
      primaryLocationCode:
          firstString(json, const ['primary_location_code', 'location_code']) ??
          '',
      primaryLocationName:
          firstString(json, const ['primary_location_name', 'location_name']) ??
          '',
      bags: asMapList(json['bags']).map(IbomStockBag.fromJson).toList(),
      occupiedQty:
          firstDouble(json, const [
            'occupied_qty',
            'occupied_quantity',
            'issued_quantity',
          ]) ??
          0.0,
      shortageQty: shortage,
      requiredQty: firstDouble(json, const [
        'required_qty',
        'required_quantity',
      ]),
      bound: asBool(
        json['bound'],
        fallback: itemKey.isNotEmpty || available != null || onHand != null,
      ),
      isSelfSupplied: isSelfSupplied,
      alternates: asMapList(json['alternates'])
          .map(BomAlternate.fromJson)
          .where((a) => a.lcscCode.isNotEmpty)
          .toList(growable: false),
      bucket: rawBucket == null
          ? null
          : BomBucket.parse(
              rawBucket,
              isSelfSupplied: isSelfSupplied,
              shortageQuantity: shortage,
            ),
      alternateUsed: altUsedMap.isEmpty
          ? null
          : BomAlternateUsed.fromJson(altUsedMap),
    );
  }
}

/// Complete response from `POST /lab/api/projects/board/ibom_get`.
class IbomBoardData {
  const IbomBoardData({
    required this.boardId,
    required this.projectId,
    required this.boardName,
    required this.hasIbom,
    required this.ibomSha256,
    required this.ibomUpdatedAt,
    required this.layout,
    required this.stockIndex,
    this.parseError,
    this.raw = const <String, dynamic>{},
  });

  final int boardId;
  final int projectId;
  final String boardName;
  final bool hasIbom;
  final String ibomSha256;
  final String ibomUpdatedAt;
  final IbomLayout? layout;
  final Map<String, IbomStockEntry> stockIndex;
  final String? parseError;
  final Map<String, dynamic> raw;

  /// Key used to isolate local soldering/prep progress in `SharedPreferences`.
  String get progressStorageKey {
    final hashPart = ibomSha256.isNotEmpty ? ibomSha256 : 'nohash';
    return 'ibom_progress.v1:$projectId:$boardId:$hashPart';
  }

  /// Looks up stock metadata for a component (by uppercase LCSC C-code).
  IbomStockEntry? stockForComponent(IbomComponent component) {
    if (component.lcscCode.isEmpty) return null;
    return stockIndex[component.lcscCode.toUpperCase()];
  }

  /// Groups components by `lcscCode` (or `value + footprint` when uncoded).
  List<IbomBomGroup> buildBomGroups() {
    final layoutValue = layout;
    if (layoutValue == null || layoutValue.components.isEmpty) {
      return const <IbomBomGroup>[];
    }

    final grouped = <String, List<IbomComponent>>{};
    for (final component in layoutValue.components) {
      grouped.putIfAbsent(component.bomGroupKey, () => <IbomComponent>[]).add(component);
    }

    final result = <IbomBomGroup>[];
    for (final entry in grouped.entries) {
      final comps = List<IbomComponent>.of(entry.value)
        ..sort((a, b) => compareDesignators(a.designator, b.designator));
      final first = comps.first;
      final lcscCode = first.lcscCode;
      final stock = lcscCode.isNotEmpty ? stockIndex[lcscCode] : null;
      final layers = comps.map((c) => c.layer).toSet();
      final layerSummary = layers.length > 1
          ? 'both'
          : (layers.isEmpty ? 'top' : layers.first);
      result.add(
        IbomBomGroup(
          groupKey: entry.key,
          lcscCode: lcscCode,
          value: first.value,
          footprint: first.footprint,
          layerSummary: layerSummary,
          components: comps,
          stock: stock,
        ),
      );
    }

    result.sort((a, b) {
      final shortageCmp = (b.hasShortage ? 1 : 0) - (a.hasShortage ? 1 : 0);
      if (shortageCmp != 0) return shortageCmp;
      return compareDesignators(
        a.designators.isNotEmpty ? a.designators.first : a.value,
        b.designators.isNotEmpty ? b.designators.first : b.value,
      );
    });
    return result;
  }

  factory IbomBoardData.fromJson(Map<String, dynamic> json) {
    final boardMap = asMap(json['board']);
    final boardId =
        firstInt(json, const ['board_id', 'id']) ??
        firstInt(boardMap, const ['board_id', 'id']) ??
        0;
    final projectId =
        firstInt(json, const ['project_id']) ??
        firstInt(boardMap, const ['project_id']) ??
        0;
    final boardName =
        firstString(json, const ['board_name', 'name']) ??
        firstString(boardMap, const ['board_name', 'name']) ??
        '';
    final sha256 =
        firstString(json, const ['ibom_sha256', 'sha256']) ??
        firstString(boardMap, const ['ibom_sha256', 'sha256']) ??
        '';
    final updatedAt =
        firstString(json, const ['ibom_updated_at', 'updated_at']) ??
        firstString(boardMap, const ['ibom_updated_at', 'updated_at']) ??
        '';

    final rawIbom = json['ibom_json'] ?? json['ibom'];
    IbomLayout? layout;
    String? parseError;
    if (rawIbom is Map) {
      layout = IbomLayout.fromJson(asMap(rawIbom));
    } else if (rawIbom is String && rawIbom.trim().isNotEmpty) {
      try {
        final decoded = jsonDecode(rawIbom);
        if (decoded is Map) {
          layout = IbomLayout.fromJson(asMap(decoded));
        } else {
          parseError = 'iBOM 数据格式异常（根节点不是 JSON 对象）。';
        }
      } on FormatException {
        parseError = 'iBOM JSON 解析失败。';
      }
    } else if (json.containsKey('components') || json.containsKey('outline')) {
      layout = IbomLayout.fromJson(json);
    }

    final hasIbom = asBool(
      json['has_ibom'] ?? boardMap['has_ibom'],
      fallback: layout != null,
    );

    final stockIndex = <String, IbomStockEntry>{};
    final rawStock = json['stock_index'];
    if (rawStock is Map) {
      for (final entry in rawStock.entries) {
        final map = asMap(entry.value);
        if (map.isEmpty) continue;
        final parsed = IbomStockEntry.fromJson(
          map,
          keyCode: entry.key.toString(),
        );
        if (parsed.lcscCode.isNotEmpty) {
          stockIndex[parsed.lcscCode] = parsed;
        }
      }
    } else if (rawStock is List) {
      for (final item in asMapList(rawStock)) {
        final parsed = IbomStockEntry.fromJson(item);
        if (parsed.lcscCode.isNotEmpty) {
          stockIndex[parsed.lcscCode] = parsed;
        }
      }
    }

    return IbomBoardData(
      boardId: boardId,
      projectId: projectId,
      boardName: boardName,
      hasIbom: hasIbom,
      ibomSha256: sha256,
      ibomUpdatedAt: updatedAt,
      layout: layout,
      stockIndex: stockIndex,
      parseError: parseError,
      raw: json,
    );
  }
}

/// One grouped row in the iBOM BOM list.
class IbomBomGroup {
  const IbomBomGroup({
    required this.groupKey,
    required this.lcscCode,
    required this.value,
    required this.footprint,
    required this.layerSummary,
    required this.components,
    this.stock,
  });

  final String groupKey;
  final String lcscCode;
  final String value;
  final String footprint;
  final String layerSummary;
  final List<IbomComponent> components;
  final IbomStockEntry? stock;

  List<String> get designators =>
      components.map((c) => c.designator).where((d) => d.isNotEmpty).toList();

  int get quantityPerBoard => components.length;

  bool get hasShortage => stock?.hasShortage ?? false;

  String get displayTitle {
    final parts = <String>[
      if (value.isNotEmpty) value,
      if (footprint.isNotEmpty && footprint != value) footprint,
    ];
    if (parts.isNotEmpty) return parts.join(' · ');
    if (stock != null && stock!.name.isNotEmpty) return stock!.name;
    return lcscCode.isNotEmpty ? lcscCode : groupKey;
  }

  bool matchesQuery(String query) {
    final q = query.trim().toLowerCase();
    if (q.isEmpty) return true;
    if (lcscCode.toLowerCase().contains(q)) return true;
    if (value.toLowerCase().contains(q)) return true;
    if (footprint.toLowerCase().contains(q)) return true;
    if (stock != null && stock!.name.toLowerCase().contains(q)) return true;
    for (final c in components) {
      if (c.designator.toLowerCase().contains(q)) return true;
    }
    return false;
  }
}

/// Natural sort for PCB designators (`R1`, `R2`, `R10`, `U1`).
int compareDesignators(String a, String b) {
  final reg = RegExp(r'^([A-Za-z_]+)(\d+)(.*)$');
  final ma = reg.firstMatch(a.trim());
  final mb = reg.firstMatch(b.trim());
  if (ma != null && mb != null) {
    final prefixCmp = ma.group(1)!.compareTo(mb.group(1)!);
    if (prefixCmp != 0) return prefixCmp;
    final numA = int.tryParse(ma.group(2)!) ?? 0;
    final numB = int.tryParse(mb.group(2)!) ?? 0;
    if (numA != numB) return numA.compareTo(numB);
    return ma.group(3)!.compareTo(mb.group(3)!);
  }
  return a.compareTo(b);
}

/// Coordinate transform between PCB mm space and Flutter canvas screen space.
class IbomViewportTransform {
  IbomViewportTransform._({
    required this.bounds,
    required this.canvasSize,
    required this.yUp,
    required this.mirrorHorizontal,
    required this.scale,
    required this.offsetX,
    required this.offsetY,
  });

  factory IbomViewportTransform.fit({
    required IbomBounds bounds,
    required Size canvasSize,
    bool yUp = true,
    bool mirrorHorizontal = false,
    double padding = 20.0,
  }) {
    final effectiveBounds = bounds.isValid ? bounds : IbomBounds.fallback;
    final availW = math.max(1.0, canvasSize.width - padding * 2);
    final availH = math.max(1.0, canvasSize.height - padding * 2);
    final boardW = math.max(0.001, effectiveBounds.width);
    final boardH = math.max(0.001, effectiveBounds.height);
    final scale = math.min(availW / boardW, availH / boardH);
    final offsetX = (canvasSize.width - boardW * scale) / 2.0;
    final offsetY = (canvasSize.height - boardH * scale) / 2.0;
    return IbomViewportTransform._(
      bounds: effectiveBounds,
      canvasSize: canvasSize,
      yUp: yUp,
      mirrorHorizontal: mirrorHorizontal,
      scale: scale,
      offsetX: offsetX,
      offsetY: offsetY,
    );
  }

  final IbomBounds bounds;
  final Size canvasSize;
  final bool yUp;
  final bool mirrorHorizontal;
  final double scale;
  final double offsetX;
  final double offsetY;

  /// Converts a PCB mm coordinate to a canvas pixel position.
  Offset boardToScreen(double bx, double by) {
    final sx = mirrorHorizontal
        ? offsetX + (bounds.maxX - bx) * scale
        : offsetX + (bx - bounds.minX) * scale;
    final sy = yUp
        ? offsetY + (bounds.maxY - by) * scale
        : offsetY + (by - bounds.minY) * scale;
    return Offset(sx, sy);
  }

  /// Converts a canvas pixel position back to PCB mm coordinates.
  IbomPoint screenToBoard(Offset screen) {
    final bx = mirrorHorizontal
        ? bounds.maxX - (screen.dx - offsetX) / scale
        : bounds.minX + (screen.dx - offsetX) / scale;
    final by = yUp
        ? bounds.maxY - (screen.dy - offsetY) / scale
        : bounds.minY + (screen.dy - offsetY) / scale;
    return IbomPoint(bx, by);
  }

  /// Screen-space clockwise rotation in radians for a symmetric pad/courtyard
  /// rotated [degrees] CCW in y-up board space.
  double screenRotationRadians(double degrees) {
    final rad = degrees * math.pi / 180.0;
    final effectiveYUp = yUp;
    if (mirrorHorizontal) {
      return effectiveYUp ? rad : -rad;
    }
    return effectiveYUp ? -rad : rad;
  }
}

/// Hit-test match on the 2D board.
class IbomHitResult {
  const IbomHitResult({
    required this.component,
    this.pad,
    this.exactPadHit = false,
  });

  final IbomComponent component;
  final IbomPad? pad;
  final bool exactPadHit;
}

/// Accurate tap hit-testing in PCB board mm coordinates.
///
/// Priority:
///   1. Exact pad interior hit on the currently focused layer (`top` / `bottom`)
///   2. Exact pad interior hit on `multi` / opposite visible layer
///   3. Padded pad hit within [toleranceMm], closest pad center
///   4. Component bounding box (expanded by [toleranceMm]), closest component
IbomHitResult? hitTestIbomBoard({
  required IbomLayout layout,
  required double boardX,
  required double boardY,
  required IbomLayerView view,
  double toleranceMm = 0.5,
}) {
  // 1 & 2: Exact pad interior hits.
  IbomHitResult? secondaryExact;
  for (final comp in layout.components) {
    if (!comp.isVisibleOn(view)) continue;
    for (final pad in comp.pads) {
      if (!pad.isVisibleOn(view)) continue;
      if (pad.containsBoardPoint(boardX, boardY)) {
        final onPrimaryLayer =
            (view == IbomLayerView.top && pad.layer == 'top') ||
            (view == IbomLayerView.bottom && pad.layer == 'bottom') ||
            (view == IbomLayerView.both && comp.layer == 'top');
        if (onPrimaryLayer) {
          return IbomHitResult(component: comp, pad: pad, exactPadHit: true);
        }
        secondaryExact ??= IbomHitResult(
          component: comp,
          pad: pad,
          exactPadHit: true,
        );
      }
    }
  }
  if (secondaryExact != null) return secondaryExact;

  // 3: Padded pad hit (closest pad center).
  IbomHitResult? bestPadHit;
  var bestPadDistSq = double.infinity;
  for (final comp in layout.components) {
    if (!comp.isVisibleOn(view)) continue;
    for (final pad in comp.pads) {
      if (!pad.isVisibleOn(view)) continue;
      if (pad.containsBoardPoint(boardX, boardY, extraToleranceMm: toleranceMm)) {
        final dx = boardX - pad.x;
        final dy = boardY - pad.y;
        final distSq = dx * dx + dy * dy;
        if (distSq < bestPadDistSq) {
          bestPadDistSq = distSq;
          bestPadHit = IbomHitResult(
            component: comp,
            pad: pad,
            exactPadHit: false,
          );
        }
      }
    }
  }
  if (bestPadHit != null) return bestPadHit;

  // 4: Component bounding box fallback (closest center).
  IbomHitResult? bestBoxHit;
  var bestCompDistSq = double.infinity;
  for (final comp in layout.components) {
    if (!comp.isVisibleOn(view)) continue;
    if (comp.containsBoundingBoxPoint(
      boardX,
      boardY,
      extraToleranceMm: toleranceMm,
    )) {
      final dx = boardX - comp.x;
      final dy = boardY - comp.y;
      final distSq = dx * dx + dy * dy;
      if (distSq < bestCompDistSq) {
        bestCompDistSq = distSq;
        bestBoxHit = IbomHitResult(component: comp, exactPadHit: false);
      }
    }
  }
  return bestBoxHit;
}

/// Convenience helper translating a screen tap to board mm and hit-testing.
IbomHitResult? hitTestIbomScreen({
  required IbomLayout layout,
  required Offset screenPosition,
  required IbomViewportTransform transform,
  required IbomLayerView view,
  double zoomScale = 1.0,
}) {
  final boardPt = transform.screenToBoard(screenPosition);
  final effectiveScale = math.max(0.01, transform.scale * zoomScale);
  final toleranceMm = math.max(0.35, 14.0 / effectiveScale);
  return hitTestIbomBoard(
    layout: layout,
    boardX: boardPt.x,
    boardY: boardPt.y,
    view: view,
    toleranceMm: toleranceMm,
  );
}
