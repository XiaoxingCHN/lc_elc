/**
 * PCB manufacture-data helpers for the panel.
 *
 * The EDA host owns PCB discovery and CSV export; this module only turns the
 * exported rows into the component shape `groupBom` already understands and
 * decides which board the dropdown should select. No stock is read or written
 * here, and no BOM is auto-submitted.
 */

function clean(value) {
  return value === null || value === undefined ? '' : String(value).trim();
}

function splitDesignators(raw) {
  if (Array.isArray(raw)) {
    return raw.map(clean).filter(Boolean);
  }
  return clean(raw)
    .split(/[,，;；\s]+/)
    .map((value) => value.trim())
    .filter(Boolean);
}

/**
 * Demand for one PCB BOM row.
 *
 * The exported quantity is authoritative. When the export left it empty/zero,
 * fall back to the number of designators (same rule as the schematic BOM CSV
 * parser) so a real part never silently becomes zero demand.
 */
export function pcbRowQuantity(rawQuantity, designatorCount) {
  const quantity = Number(rawQuantity);
  if (Number.isFinite(quantity) && quantity > 0) return quantity;
  return Math.max(1, Number(designatorCount) || 0);
}

/**
 * Convert `pcb.bom` rows into `groupBom` components.
 *
 * `quantity` is carried per row; `groupBom` sums it per C code instead of
 * counting rows. Rows with no identity at all (no designator, C code, name,
 * footprint or MPN) are dropped so an empty export line cannot create a
 * phantom part.
 */
export function pcbBomComponents(rows) {
  const components = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || typeof row !== 'object') continue;
    const designators = splitDesignators(row.designators);
    const code = clean(row.catalog_code);
    const name = clean(row.name);
    const footprint = clean(row.footprint);
    const mpn = clean(row.mpn);
    if (!designators.length && !code && !name && !footprint && !mpn) continue;
    components.push({
      designator: designators.join(','),
      code,
      name,
      // PCB exports put the schematic value/comment in `name`; groupBom keeps
      // it as both the label and the value+footprint search term.
      value: name,
      footprint,
      mpn,
      addIntoBom: true,
      quantity: pcbRowQuantity(row.quantity, designators.length),
    });
  }
  return components;
}

/** Current board first, then the host's original order (stable). */
export function sortPcbs(pcbs) {
  const list = (Array.isArray(pcbs) ? pcbs : []).filter((pcb) => pcb && typeof pcb === 'object');
  return list.filter((pcb) => pcb.isCurrent).concat(list.filter((pcb) => !pcb.isCurrent));
}

/** Default selection: the current board, otherwise the first listed board. */
export function defaultPcbUuid(pcbs) {
  const ordered = sortPcbs(pcbs);
  return ordered.length ? clean(ordered[0].uuid) : '';
}

/** Dropdown label: name, parent board (if any) and the current-board marker. */
export function pcbOptionLabel(pcb) {
  const name = clean(pcb && pcb.name) || clean(pcb && pcb.uuid) || '未命名 PCB';
  const parent = clean(pcb && pcb.parentBoardName);
  const current = pcb && pcb.isCurrent ? '（当前）' : '';
  const parentPart = parent && parent !== name ? ' — ' + parent : '';
  return name + parentPart + current;
}

/**
 * Validate and convert a `pcb.bom` response before the panel commits it.
 *
 * On failure nothing is returned to replace the current comparison, so the
 * selected board, loaded rows and manually chosen substitutes stay intact.
 */
export function preparePcbBom(response) {
  if (!response || typeof response !== 'object' || !Array.isArray(response.rows)) {
    return {
      ok: false,
      error: 'PCB BOM 读取失败：扩展主模块没有返回 BOM 数据。请稍后重试，或改用「读取并对比」从原理图读取。',
    };
  }
  const components = pcbBomComponents(response.rows);
  if (!components.length) {
    return {
      ok: false,
      error:
        '该 PCB 没有可用的 BOM 行（可能没有“加入 BOM”的元件）。请核对 PCB，或改用「读取并对比」从原理图读取。',
    };
  }
  return {
    ok: true,
    components,
    pcb: response.pcb && typeof response.pcb === 'object'
      ? { uuid: clean(response.pcb.uuid), name: clean(response.pcb.name) }
      : null,
    warnings: Array.isArray(response.warnings) ? response.warnings : [],
  };
}

/**
 * Pure failure transition for a PCB BOM read.
 *
 * Rows, scan, unmapped-value selections and the chosen board are copied by
 * reference, never cleared: a failed or `undefined` response must not destroy
 * work the operator already did on another BOM.
 */
export function applyPcbReadFailure(previous, error) {
  return Object.assign({}, previous, {
    pcbReadError: error || new Error('读取 PCB BOM 失败。'),
    pcbReading: false,
  });
}
