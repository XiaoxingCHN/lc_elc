import test from 'node:test';
import assert from 'node:assert/strict';

import {
  listAvailablePcbs,
  normalizePadHoleMm,
  normalizePadSizeMm,
  readPcbIbom,
} from '../../main/eda_ibom.js';

function makeFakePcbApi({
  pcbs = [],
  currentUuid = '',
  interactiveBomHtml = null,
  interactiveBomThrows = false,
  polylines = [],
  components = [],
  pinsByComp = {},
} = {}) {
  let activeUuid = currentUuid;
  const opened = [];

  const eda = {
    dmt_Board: {
      async getAllBoardsInfo() {
        return pcbs.map((p) => ({ uuid: p.uuid, name: p.name }));
      },
    },
    dmt_Pcb: {
      async getAllPcbsInfo() {
        return pcbs;
      },
      async getCurrentPcbInfo() {
        return activeUuid ? { uuid: activeUuid, name: (pcbs.find((p) => p.uuid === activeUuid) || {}).name || activeUuid } : null;
      },
    },
    dmt_EditorControl: {
      async openDocument(uuid) {
        opened.push(uuid);
        // Simulate async switch on next microtask/tick
        setTimeout(() => { activeUuid = uuid; }, 5);
      },
    },
    pcb_ManufactureData: {
      async getInteractiveBomFile(kind) {
        assert.equal(kind, 'board');
        if (interactiveBomThrows) throw new Error('Not supported in this build');
        return interactiveBomHtml;
      },
    },
    pcb_PrimitivePolyline: {
      async getAll() {
        return polylines;
      },
    },
    pcb_PrimitiveComponent: {
      async getAll() {
        return components;
      },
      async getAllPinsByPrimitiveId(id) {
        return pinsByComp[id] || [];
      },
    },
  };

  return { eda, opened, getActiveUuid: () => activeUuid };
}

test('listAvailablePcbs merges dmt_Board + dmt_Pcb and marks current PCB', async () => {
  const { eda } = makeFakePcbApi({
    pcbs: [
      { uuid: 'pcb-1', name: 'MainBoard' },
      { uuid: 'pcb-2', name: 'PowerBoard' },
    ],
    currentUuid: 'pcb-2',
  });
  const res = await listAvailablePcbs({ eda });
  assert.equal(res.currentUuid, 'pcb-2');
  assert.equal(res.pcbs.length, 2);
  assert.equal(res.pcbs[0].uuid, 'pcb-2');
  assert.equal(res.pcbs[0].isCurrent, true);
});

test('normalizePadSizeMm and normalizePadHoleMm handle mixed mm/mil and 10-mil drill', () => {
  // Small values -> already mm
  assert.deepEqual(normalizePadSizeMm(0.8, 0.9), { width: 0.8, height: 0.9, unit: 'mm' });
  // Long narrow mm pad (1.2 x 7.5 mm) -> mm
  assert.deepEqual(normalizePadSizeMm(1.2, 7.5), { width: 1.2, height: 7.5, unit: 'mm' });
  // Standard mil values -> convert to mm
  assert.deepEqual(normalizePadSizeMm(60, 40), { width: 1.524, height: 1.016, unit: 'mil' });
  // 0201 mil pad (8 x 10 mil) -> stays mil!
  assert.deepEqual(normalizePadSizeMm(8, 10), { width: 0.2032, height: 0.254, unit: 'mil' });

  // 10-mil drill: 3.15 -> 0.8001 mm inside 1.5 mm pad
  assert.equal(normalizePadHoleMm(['ROUND', 3.15], 1.5, 1.5), 0.8001);
  // Sanity guard: if drill 30 would be 7.62mm > 1.5mm pad, interpret as 30 mil = 0.762mm
  assert.equal(normalizePadHoleMm(['ROUND', 30], 1.5, 1.5), 0.762);
});

test('readPcbIbom primary path switches PCB and parses interactive BOM HTML', async () => {
  const html = `<script>
window.files = window.files || {};
window.files.bom_merge = ${JSON.stringify({
    outline: [[[0, 0], [50, 0], [50, 30], [0, 30]]],
    components: [{ designator: 'C1', layer: 'top', x: 10, y: 15, rotation: 0, value: '100nF', lcsc_code: 'C14663', pads: [] }],
  })};
</script>`;
  const { eda, opened, getActiveUuid } = makeFakePcbApi({
    pcbs: [
      { uuid: 'pcb-1', name: 'MainBoard' },
      { uuid: 'pcb-2', name: 'SubBoard' },
    ],
    currentUuid: 'pcb-1',
    interactiveBomHtml: html,
  });

  const progressEvents = [];
  const res = await readPcbIbom({
    eda,
    pcbUuid: 'pcb-2',
    settleMs: 10,
    pollMs: 2,
    onProgress: (ev) => progressEvents.push(ev),
  });

  assert.deepEqual(opened, ['pcb-2']);
  assert.equal(getActiveUuid(), 'pcb-2');
  assert.equal(res.source, 'eda_ibom_html');
  assert.equal(res.pcb.name, 'SubBoard');
  assert.equal(res.ibom.components[0].lcsc_code, 'C14663');
  assert.ok(progressEvents.some((e) => e.stage === 'ibom_html' && e.done === 1));
});

test('readPcbIbom falls back to PCB primitive API when getInteractiveBomFile fails', async () => {
  const polyOutline = {
    getState_Layer: () => 11,
    getState_Polygon: () => ({
      // 1000 x 500 mil = 25.4 x 12.7 mm
      getSource: () => ['R', 0, 0, 1000, 500, 0, 0],
    }),
  };
  const polySilk = {
    getState_Layer: () => 3,
    getState_Polygon: () => ({
      getSource: () => [100, 100, 'L', 200, 100],
    }),
  };

  const comp1 = {
    getState_PrimitiveId: () => 'comp-1',
    getState_AddIntoBom: () => true,
    getState_Designator: () => 'U1',
    getState_Layer: () => 1,
    getState_X: () => 500, // 12.7 mm
    getState_Y: () => 250, // 6.35 mm
    getState_Rotation: () => 90,
    getState_Footprint: () => ({ name: 'TYPE-C-16P' }),
    getState_Name: () => '={Value}',
    getState_SupplierId: () => 'C2765186',
    getState_Manufacturer: () => 'SHOU HAN',
    getState_ManufacturerId: () => '={Manufacturer Part}',
    getState_OtherProperty: () => ({
      Value: 'USB-C',
      Manufacturer: 'SHOU HAN',
      'Manufacturer Part': 'TYPE-C-16P',
    }),
  };
  const fiducial = {
    getState_PrimitiveId: () => 'comp-fid',
    getState_AddIntoBom: () => false,
    getState_Designator: () => 'FID1',
  };

  const pinsByComp = {
    'comp-1': [
      // Mixed mm pad
      {
        getState_X: () => 500,
        getState_Y: () => 250,
        getState_Rotation: () => 0,
        getState_Layer: () => 1,
        getState_Pad: () => ['RECT', 0.8, 0.9, 0],
        getState_Hole: () => null,
      },
      // Mil pad + 10-mil hole (4.0 * 0.254 = 1.016 mm)
      {
        getState_X: () => 600, // 15.24 mm
        getState_Y: () => 250, // 6.35 mm
        getState_Rotation: () => 0,
        getState_Layer: () => 12,
        getState_Pad: () => ['ELLIPSE', 80, 80], // 2.032 mm
        getState_Hole: () => ['ROUND', 4.0],
      },
      // Polygon pad with board-level coords in mil (around 700, 250 mil = 17.78, 6.35 mm)
      {
        getState_X: () => 700,
        getState_Y: () => 250,
        getState_Rotation: () => 0,
        getState_Layer: () => 1,
        getState_Pad: () => ['POLYGON', [680, 240, 'L', 720, 240, 720, 260, 680, 260]],
        getState_Hole: () => null,
      },
    ],
  };

  const { eda } = makeFakePcbApi({
    pcbs: [{ uuid: 'pcb-1', name: 'MainBoard' }],
    currentUuid: 'pcb-1',
    interactiveBomThrows: true,
    polylines: [polyOutline, polySilk],
    components: [comp1, fiducial],
    pinsByComp,
  });

  const progress = [];
  const res = await readPcbIbom({
    eda,
    settleMs: 0,
    onProgress: (e) => progress.push(e),
  });

  assert.equal(res.source, 'eda_pcb_api');
  assert.ok(res.warnings.length >= 1);
  assert.equal(res.ibom.outline.length, 1);
  assert.deepEqual(res.ibom.bounds, { min_x: 0, min_y: 0, max_x: 25.4, max_y: 12.7 });
  assert.equal(res.ibom.components.length, 1); // FID1 excluded
  const u1 = res.ibom.components[0];
  assert.equal(u1.designator, 'U1');
  assert.equal(u1.lcsc_code, 'C2765186');
  assert.equal(u1.value, 'USB-C');
  assert.ok(!JSON.stringify(res.ibom).includes('={'));
  assert.equal(u1.pads.length, 3);
  assert.equal(u1.pads[0].width, 0.8);
  assert.equal(u1.pads[1].width, 2.032);
  assert.equal(u1.pads[1].hole, 1.016);
  assert.equal(u1.pads[1].layer, 'multi');
  assert.equal(u1.pads[2].shape, 'polygon');
  // 680 mil - 700 mil = -20 mil = -0.508 mm relative offset
  assert.deepEqual(u1.pads[2].points[0], [-0.508, -0.254]);
  assert.ok(res.ibom.surfaces.top_svg.includes('<svg'));
  assert.equal(res.bomRows.length, 1);
  assert.equal(res.bomRows[0].value, 'USB-C');
  assert.equal(res.bomRows[0].mpn, 'TYPE-C-16P');
  assert.ok(progress.some((p) => p.stage === 'components' && p.done === 1 && p.total === 1));
});

test('readPcbIbom primitive fallback expands Manufacturer Part templates in value and mpn', async () => {
  const comp = {
    getState_PrimitiveId: () => 'comp-u2',
    getState_AddIntoBom: () => true,
    getState_Designator: () => 'U2',
    getState_Layer: () => 1,
    getState_X: () => 100,
    getState_Y: () => 100,
    getState_Rotation: () => 0,
    getState_Footprint: () => ({ name: 'QFN-10' }),
    getState_Name: () => '={Manufacturer Part}',
    getState_SupplierId: () => 'C54973455',
    getState_Manufacturer: () => 'ESPRESSIF',
    getState_ManufacturerId: () => '={Manufacturer Part}',
    getState_OtherProperty: () => ({ 'Manufacturer Part': 'ESP32-S3-MINI-1' }),
  };
  const { eda } = makeFakePcbApi({
    pcbs: [{ uuid: 'pcb-1', name: 'MainBoard' }],
    currentUuid: 'pcb-1',
    interactiveBomThrows: true,
    components: [comp],
  });

  const res = await readPcbIbom({ eda, settleMs: 0 });
  assert.equal(res.source, 'eda_pcb_api');
  assert.equal(res.ibom.components[0].value, 'ESP32-S3-MINI-1');
  assert.equal(res.bomRows[0].value, 'ESP32-S3-MINI-1');
  assert.equal(res.bomRows[0].mpn, 'ESP32-S3-MINI-1');
  assert.ok(!JSON.stringify(res).includes('={'));
});
