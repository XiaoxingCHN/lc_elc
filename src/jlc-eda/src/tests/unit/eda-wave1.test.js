import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearResolvedDeviceCache,
  collectDirtyIssues,
  placeDevice,
  readPrimitive,
  resolveDevice,
  resolveTemplateName,
  scanSchematic,
} from '../../main/eda.js';

function makePrimitive(options = {}) {
  return {
    getState_PrimitiveType: () => ('type' in options ? options.type : 'Component'),
    getState_ComponentType: () => options.componentType,
    getState_PrimitiveId: () => options.id || 'p1',
    getState_Designator: () => ('designator' in options ? options.designator : 'R1'),
    getState_SubPartName: () => options.subPartName || '',
    getState_Name: () => ('name' in options ? options.name : '10k'),
    getState_SupplierId: () => options.supplierId || '',
    getState_Supplier: () => options.supplier || '',
    getState_Manufacturer: () => options.manufacturer || '',
    getState_ManufacturerId: () => options.manufacturerId || '',
    getState_AddIntoBom: () => ('addIntoBom' in options ? options.addIntoBom : true),
    getState_OtherProperty: () => options.properties || {},
    getState_Footprint: () => ('footprint' in options ? options.footprint : { name: '0402' }),
  };
}

test('resolveTemplateName expands single and embedded ={Attr} tokens', () => {
  assert.equal(resolveTemplateName('={Value}', { Value: '100nF' }, ''), '100nF');
  assert.equal(
    resolveTemplateName('={Value} ={Tolerance}', { value: '10k', tolerance: '1%' }, ''),
    '10k 1%',
  );
  assert.equal(
    resolveTemplateName('={Manufacturer Part}', {}, 'LM358DR'),
    'LM358DR',
  );
  const comp = readPrimitive(
    makePrimitive({
      name: '={Value}',
      properties: { Value: '22uF', Package: '0805' },
      manufacturerId: 'CL21A226MQQNNNE',
      footprint: '',
    }),
  );
  assert.equal(comp.name, '22uF');
  assert.equal(comp.value, '22uF');
  assert.equal(comp.footprint, '0805');
});

test('collectDirtyIssues detects all 4 issue types without false positives on consistent multi-unit parts', () => {
  const recs = [
    { isBlockSymbol: true, primitiveId: 'blk1', designator: 'PWR_BLK', name: 'PowerBlock', page: 'P1' },
    { isBlockSymbol: false, component: readPrimitive(makePrimitive({ id: '1', designator: 'R?', name: '10k' }), { page: 'P1' }) },
    { isBlockSymbol: false, component: readPrimitive(makePrimitive({ id: '2', designator: '', name: '100nF' }), { page: 'P1' }) },
    { isBlockSymbol: false, component: readPrimitive(makePrimitive({ id: '3', designator: 'R1', supplierId: 'C1', name: '10k' }), { page: 'P1' }) },
    { isBlockSymbol: false, component: readPrimitive(makePrimitive({ id: '4', designator: 'R1', supplierId: 'C1', name: '10k' }), { page: 'P2' }) },
    // Consistent multi-unit part U1 (A & B): must NOT trigger duplicate or unitMismatch
    { isBlockSymbol: false, component: readPrimitive(makePrimitive({ id: '5', designator: 'U1', subPartName: 'A', supplierId: 'C100', name: 'LM358', footprint: 'SOIC-8' }), { page: 'P1' }) },
    { isBlockSymbol: false, component: readPrimitive(makePrimitive({ id: '6', designator: 'U1', subPartName: 'B', supplierId: 'C100', name: 'LM358', footprint: 'SOIC-8' }), { page: 'P2' }) },
    // Mismatched multi-unit part U2 (A & B): must trigger unitMismatch
    { isBlockSymbol: false, component: readPrimitive(makePrimitive({ id: '7', designator: 'U2', subPartName: 'A', supplierId: 'C200', name: 'OP07', footprint: 'SOIC-8' }), { page: 'P1' }) },
    { isBlockSymbol: false, component: readPrimitive(makePrimitive({ id: '8', designator: 'U2', subPartName: 'B', supplierId: 'C201', name: 'NE5532', footprint: 'DIP-8' }), { page: 'P1' }) },
  ];

  const dirty = collectDirtyIssues(recs);
  assert.equal(dirty.blockSymbol.length, 1);
  assert.equal(dirty.blockSymbol[0].designator, 'PWR_BLK');

  assert.equal(dirty.unannotated.length, 2);
  assert.deepEqual(dirty.unannotated.map((x) => x.designator), ['R?', '(空位号)']);

  assert.equal(dirty.duplicate.length, 1);
  assert.equal(dirty.duplicate[0].designator, 'R1');
  assert.equal(dirty.duplicate[0].count, 2);
  assert.deepEqual(dirty.duplicate[0].pages, ['P1', 'P2']);

  assert.equal(dirty.unitMismatch.length, 1);
  assert.equal(dirty.unitMismatch[0].designator, 'U2');
  assert.match(dirty.unitMismatch[0].reason, /C 编号不一致/);
  assert.match(dirty.unitMismatch[0].reason, /名称不一致/);
  assert.match(dirty.unitMismatch[0].reason, /封装不一致/);
});

test('scanSchematic traverses multi-page schematics and restores original page in finally', async () => {
  let activePage = 'page-2';
  const opened = [];
  const getAllCalls = [];
  const pageData = {
    'page-1': [
      makePrimitive({ id: 'p1', designator: 'R1', supplierId: 'C1', name: '1k' }),
      makePrimitive({ id: 'blk', type: 'block_symbol', designator: 'BLK1', name: 'SubSheet' }),
    ],
    'page-2': [
      makePrimitive({ id: 'p2', designator: 'R2', supplierId: 'C2', name: '2k' }),
      makePrimitive({ id: 'p3', designator: 'R?', supplierId: 'C3', name: '3k' }),
    ],
  };

  const eda = {
    dmt_Schematic: {
      getCurrentSchematicInfo: async () => ({
        uuid: 'sch-1',
        page: [
          { uuid: 'page-1', name: 'Power' },
          { uuid: 'page-2', name: 'MCU' },
        ],
      }),
    },
    dmt_SelectControl: {
      getCurrentDocumentInfo: async () => ({
        uuid: activePage,
        parentSchematicUuid: 'sch-1',
        documentType: 1,
      }),
    },
    dmt_EditorControl: {
      openDocument: async (uuid) => {
        opened.push(uuid);
        activePage = uuid;
        return 'tab-' + uuid;
      },
    },
    sch_PrimitiveComponent: {
      getAll: async (type, allPages) => {
        getAllCalls.push([type, allPages, activePage]);
        return pageData[activePage] || [];
      },
    },
  };

  const res = await scanSchematic({ eda, scope: 'loaded', settleMs: 1, pollMs: 1 });
  assert.equal(res.pageInfo.traversed, true);
  assert.equal(res.pageInfo.total, 2);
  assert.equal(res.components.length, 3);
  assert.equal(res.components[0].page, 'Power');
  assert.equal(res.components[1].page, 'MCU');
  assert.equal(res.dirtyIssues.blockSymbol.length, 1);
  assert.equal(res.dirtyIssues.unannotated.length, 1);
  assert.deepEqual(getAllCalls, [
    [undefined, false, 'page-1'],
    [undefined, false, 'page-2'],
  ]);
  // Restored back to page-2 at the end
  assert.equal(activePage, 'page-2');
  assert.equal(opened[opened.length - 1], 'page-2');
});

test('scanSchematic does not yank user back if user navigated to another schematic during scan', async () => {
  let activePage = 'page-1';
  let activeSchematic = 'sch-1';
  const opened = [];

  const eda = {
    dmt_Schematic: {
      getCurrentSchematicInfo: async () => ({
        uuid: activeSchematic,
        page: [
          { uuid: 'page-1', name: 'P1' },
          { uuid: 'page-2', name: 'P2' },
        ],
      }),
    },
    dmt_SelectControl: {
      getCurrentDocumentInfo: async () => ({
        uuid: activePage,
        parentSchematicUuid: activeSchematic,
        documentType: 1,
      }),
    },
    dmt_EditorControl: {
      openDocument: async (uuid) => {
        opened.push(uuid);
        activePage = uuid;
      },
    },
    sch_PrimitiveComponent: {
      getAll: async () => {
        if (activePage === 'page-2') {
          // Simulate user switching to a completely different schematic/PCB
          activeSchematic = 'sch-other';
          activePage = 'pcb-1';
        }
        return [makePrimitive({ id: 'p1', designator: 'R1', supplierId: 'C1' })];
      },
    },
  };

  await scanSchematic({ eda, scope: 'loaded', settleMs: 1, pollMs: 1 });
  // page-2 was opened, then user moved away; page-1 must NOT be forced back open.
  assert.deepEqual(opened, ['page-2']);
  assert.equal(activePage, 'pcb-1');
});

test('resolveDevice prefers LCSC C code, falls back to MPN, caches full item, and placeDevice reuses cache', async () => {
  clearResolvedDeviceCache();
  const cache = new Map();
  let getCalls = 0;
  let placedItem = null;
  let hidden = 0;
  let shown = 0;
  let activatedTab = '';
  const toasts = [];

  const eda = {
    lib_Device: {
      getByLcscIds: async (ids) => {
        if (ids[0] === 'C25804') {
          return [
            {
              uuid: 'dev-1',
              libraryUuid: 'sys-lib',
              name: '10k 0402',
              symbol: { name: 'R_US', uuid: 'sym-1', libraryUuid: 'sys-lib' },
              footprint: { name: 'R0402', uuid: 'fp-1', libraryUuid: 'sys-lib' },
            },
          ];
        }
        return [];
      },
      searchByProperties: async (props) => {
        if (props.partNumber === 'NE555DR') {
          return [
            {
              uuid: 'dev-mpn',
              libraryUuid: 'sys-lib',
              name: 'NE555DR',
              symbolName: 'NE555',
              footprintName: 'SOIC-8',
            },
          ];
        }
        return [];
      },
      get: async (uuid, libraryUuid) => {
        getCalls += 1;
        return {
          uuid,
          libraryUuid,
          name: uuid === 'dev-1' ? '10k_FULL' : 'NE555DR_FULL',
          association: { symbol: { uuid: 'sym-1', libraryUuid } },
          property: {
            manufacturer: uuid === 'dev-1' ? 'UNI-ROYAL' : 'TI',
            manufacturerId: uuid === 'dev-1' ? '0402WGF1002TCE' : 'NE555DR',
            supplierId: uuid === 'dev-1' ? 'C25804' : 'C46749',
          },
        };
      },
    },
    dmt_SelectControl: {
      getCurrentDocumentInfo: async () => ({ documentType: 1, tabId: 'sch-tab-1', uuid: 'page-1' }),
    },
    dmt_EditorControl: {
      activateDocument: async (tabId) => {
        activatedTab = tabId;
        return true;
      },
    },
    sys_IFrame: {
      hideIFrame: async () => {
        hidden += 1;
        return true;
      },
      showIFrame: async () => {
        shown += 1;
        return true;
      },
    },
    sys_Message: {
      showToastMessage: (msg, type) => toasts.push({ msg, type }),
    },
    sch_PrimitiveComponent: {
      placeComponentWithMouse: async (item) => {
        placedItem = item;
        return true;
      },
    },
  };

  const r1 = await resolveDevice({ lcscCode: 'c25804' }, { eda, cache });
  assert.equal(r1.candidates.length, 1);
  assert.equal(r1.candidates[0].canPlace, true);
  assert.equal(r1.candidates[0].symbol, 'R_US');
  assert.equal(r1.candidates[0].footprint, 'R0402');
  assert.equal(r1.candidates[0].manufacturer, 'UNI-ROYAL');
  assert.equal(r1.candidates[0].lcscPartNumber, 'C25804');
  assert.equal(getCalls, 1);

  // Place using cached item: lib_Device.get must NOT be called again
  const p1 = await placeDevice({ uuid: 'dev-1', libraryUuid: 'sys-lib' }, { eda, cache });
  assert.equal(p1.ok, true);
  assert.equal(getCalls, 1);
  assert.equal(placedItem.name, '10k_FULL');
  assert.equal(hidden, 1);
  assert.equal(shown, 0);
  assert.equal(activatedTab, 'sch-tab-1');
  assert.equal(toasts.length, 1);

  // Fallback by MPN when C code absent
  const r2 = await resolveDevice({ mpn: 'NE555DR' }, { eda, cache });
  assert.equal(r2.candidates.length, 1);
  assert.equal(r2.candidates[0].uuid, 'dev-mpn');
  assert.equal(r2.candidates[0].mpn, 'NE555DR');
});

test('placeDevice rejects non-schematic context with NO_SCHEMATIC and restores panel on placement error', async () => {
  const cache = new Map();
  let shown = 0;
  let hidden = 0;

  const nonSchEda = {
    dmt_SelectControl: {
      getCurrentDocumentInfo: async () => ({ documentType: 3, tabId: 'pcb-tab' }),
    },
    sys_IFrame: {
      hideIFrame: async () => { hidden += 1; return true; },
      showIFrame: async () => { shown += 1; return true; },
    },
    sch_PrimitiveComponent: {
      placeComponentWithMouse: async () => true,
    },
  };

  await assert.rejects(
    () => placeDevice({ uuid: 'u1', libraryUuid: 'l1' }, { eda: nonSchEda, cache }),
    (err) => err.code === 'NO_SCHEMATIC',
  );
  assert.equal(hidden, 0);

  const failingPlaceEda = {
    dmt_SelectControl: {
      getCurrentDocumentInfo: async () => ({ documentType: 1, tabId: 'sch-tab' }),
    },
    sys_IFrame: {
      hideIFrame: async () => { hidden += 1; return true; },
      showIFrame: async () => { shown += 1; return true; },
    },
    sch_PrimitiveComponent: {
      placeComponentWithMouse: async () => false,
    },
  };

  await assert.rejects(
    () => placeDevice({ uuid: 'u1', libraryUuid: 'l1' }, { eda: failingPlaceEda, cache }),
    (err) => err.code === 'EDA_CONTEXT',
  );
  assert.equal(hidden, 1);
  assert.equal(shown, 1);
});
