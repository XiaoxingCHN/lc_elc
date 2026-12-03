import test from 'node:test';
import { base64ToBytes } from '../../shared/assets.js';
import assert from 'node:assert/strict';
import {
  detectDelimiter,
  listProjectPcbs,
  normalizePdfPages,
  parsePcbBomCsv,
  parsePickAndPlaceCsv,
  readPcbBom,
  readPcbPdf,
  readPcbPickAndPlace,
  readProjectArchive,
} from '../../main/eda_assets.js';

function textFile(text, extra = {}) {
  return { text: async () => text, ...extra };
}

function pcbItem(overrides = {}) {
  return {
    itemType: 'Pcb',
    name: '主控板',
    parentBoardName: '',
    parentProjectUuid: 'proj-1',
    uuid: 'pcb-1',
    ...overrides,
  };
}

/* ------------------------------------------------------------------------- */
/* CSV parsing                                                                */
/* ------------------------------------------------------------------------- */

test('parsePcbBomCsv handles BOM, CRLF, quoted commas/quotes, blank lines and aliases', () => {
  const csv =
    '﻿Designators,Quantity,Comment,Footprint,LCSC Part,Manufacturer Part\r\n' +
    '"R1,R2",2,"10k, 1%",0603,C12345,MPN-1\r\n' +
    '\r\n' +
    '"U1",0,"STM32, ""A""",QFP-48,C99,MPN-2\r\n';
  const parsed = parsePcbBomCsv(csv);

  assert.deepEqual(parsed.columns, [
    'Designators', 'Quantity', 'Comment', 'Footprint', 'LCSC Part', 'Manufacturer Part',
  ]);
  assert.equal(parsed.rows.length, 2);

  const first = parsed.rows[0];
  assert.deepEqual(first.designators, ['R1', 'R2']);
  assert.equal(first.quantity, 2);
  assert.equal(first.name, '10k, 1%');
  assert.equal(first.footprint, '0603');
  assert.equal(first.catalog_code, 'C12345');
  assert.equal(first.mpn, 'MPN-1');
  assert.equal(first.raw['Comment'], '10k, 1%');

  const second = parsed.rows[1];
  assert.equal(second.name, 'STM32, "A"');
  assert.equal(second.quantity, 0);
  assert.ok(parsed.warnings.some((warning) => warning.includes('数量为 0')));
});

test('parsePcbBomCsv keeps a newline inside a quoted cell', () => {
  const parsed = parsePcbBomCsv('Designator,Quantity,Comment\r\n"R1",1,"line1\r\nline2"\r\n');
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].name, 'line1\r\nline2');
});

test('parsePcbBomCsv accepts tab-delimited Chinese headers', () => {
  const csv = '位号\t数量\t名称\t封装\t立创编号\t型号\r\nR1\t1\t10k\t0402\tC1\tMPN\r\nC1\t2\t100nF\t0603\tC2\tMPN2\r\n';
  assert.equal(detectDelimiter(csv), '\t');
  const parsed = parsePcbBomCsv(csv);
  assert.equal(parsed.delimiter, '\t');
  assert.equal(parsed.rows.length, 2);
  assert.deepEqual(parsed.rows[0].designators, ['R1']);
  assert.equal(parsed.rows[0].catalog_code, 'C1');
  assert.equal(parsed.rows[1].quantity, 2);
});

test('parsePcbBomCsv warns when the quantity column is missing', () => {
  const parsed = parsePcbBomCsv('Designator,Comment,LCSC Part\r\nR1,10k,C1\r\n');
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].quantity, 0);
  assert.ok(parsed.warnings.some((warning) => warning.includes('缺少数量列')));
});

test('parsePickAndPlaceCsv reads Mid X/Y and Ref X/Y aliases', () => {
  const mid = parsePickAndPlaceCsv('Designator,Layer,Rotation,Mid X,Mid Y\r\nR1,Top,90,1.5,-2.25\r\n');
  assert.equal(mid.rows[0].designator, 'R1');
  assert.equal(mid.rows[0].x, 1.5);
  assert.equal(mid.rows[0].y, -2.25);
  assert.equal(mid.rows[0].layer, 'Top');
  assert.equal(mid.rows[0].rotation, '90');

  const ref = parsePickAndPlaceCsv('Designator,Ref X,Ref Y\r\nC1,3,4\r\n');
  assert.equal(ref.rows[0].x, 3);
  assert.equal(ref.rows[0].y, 4);

  const invalid = parsePickAndPlaceCsv('Designator,Mid X,Mid Y\r\nR1,N/A,\r\n');
  assert.equal(invalid.rows[0].x, null);
  assert.equal(invalid.rows[0].y, null);
  assert.ok(invalid.warnings.some((warning) => warning.includes('X 坐标无法识别')));
});

/* ------------------------------------------------------------------------- */
/* Board list                                                                 */
/* ------------------------------------------------------------------------- */

test('listProjectPcbs maps items and marks the current PCB', async () => {
  const eda = {
    dmt_Pcb: {
      getAllPcbsInfo: async () => [
        pcbItem({ uuid: 'pcb-1', name: '主控板' }),
        pcbItem({ uuid: 'pcb-2', name: '电源板', parentBoardName: '主控板' }),
      ],
      getCurrentPcbInfo: async () => ({ uuid: 'pcb-2' }),
    },
  };
  const list = await listProjectPcbs({ eda });
  assert.equal(list.length, 2);
  assert.deepEqual(list[0], {
    uuid: 'pcb-1',
    name: '主控板',
    parentProjectUuid: 'proj-1',
    parentBoardName: '',
    isCurrent: false,
  });
  assert.equal(list[1].isCurrent, true);
});

test('listProjectPcbs returns an empty array when the project has no PCB', async () => {
  const eda = {
    dmt_Pcb: {
      getAllPcbsInfo: async () => [],
      getCurrentPcbInfo: async () => { throw new Error('nothing open'); },
    },
  };
  assert.deepEqual(await listProjectPcbs({ eda }), []);
});

test('listProjectPcbs reports a clear EDA context error without dmt_Pcb', async () => {
  await assert.rejects(() => listProjectPcbs({ eda: {} }), (error) => error.code === 'EDA_CONTEXT');
});

/* ------------------------------------------------------------------------- */
/* BOM export                                                                 */
/* ------------------------------------------------------------------------- */

test('readPcbBom exports the PCB BOM with the Add into BOM filter', async () => {
  let received = null;
  const csv = 'Designator,Quantity,Comment,Footprint,Supplier Part\r\nR1,1,10k,0402,C1\r\n';
  const eda = {
    dmt_Pcb: { getCurrentPcbInfo: async () => pcbItem() },
    pcb_ManufactureData: {
      getBomFile: async (...args) => {
        received = args;
        return textFile(csv);
      },
    },
  };
  const result = await readPcbBom({ eda });
  assert.equal(received[0], 'pcb-bom');
  assert.equal(received[1], 'csv');
  assert.equal(received[2], undefined);
  assert.deepEqual(received[3], [{ property: 'Add into BOM', includeValue: 'yes' }]);
  assert.equal(result.source, 'pcb-bom-csv');
  assert.deepEqual(result.pcb, { uuid: 'pcb-1', name: '主控板' });
  assert.equal(result.rows[0].catalog_code, 'C1');
  assert.deepEqual(result.warnings, []);
});

const NL = String.fromCharCode(10);
const bomHeader = 'Designator,Quantity,Comment,Footprint,Supplier Part' + NL;

test('readPcbBom retries without the Add into BOM filter when that export has no rows', async () => {
  const argsSeen = [];
  const headerOnly = 'Designator,Quantity,Comment,Footprint,Supplier Part' + NL;
  const full = bomHeader + 'R1,1,10k,0402,C1' + NL;
  const eda = {
    dmt_Pcb: { getCurrentPcbInfo: async () => pcbItem() },
    pcb_ManufactureData: {
      getBomFile: async (...args) => {
        argsSeen.push(args);
        // 带过滤的导出只有表头；不带过滤的才有数据。
        return textFile(args.length >= 4 && args[3] ? headerOnly : full);
      },
    },
  };
  const result = await readPcbBom({ eda });
  assert.equal(argsSeen.length, 2, '应该重试一次');
  assert.deepEqual(argsSeen[0][3], [{ property: 'Add into BOM', includeValue: 'yes' }]);
  assert.equal(argsSeen[1].length, 3, '重试不再带过滤参数');
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].catalog_code, 'C1');
  assert.ok(
    result.warnings.some((warning) => /过滤|完整导出/.test(warning)),
    '重试成功要留下说明：' + JSON.stringify(result.warnings),
  );
});

test('readPcbBom stops after one retry when both exports are empty', async () => {
  let calls = 0;
  const eda = {
    dmt_Pcb: { getCurrentPcbInfo: async () => pcbItem() },
    pcb_ManufactureData: {
      getBomFile: async () => {
        calls += 1;
        return textFile('Designator,Quantity,Supplier Part' + NL);
      },
    },
  };
  const result = await readPcbBom({ eda });
  assert.equal(calls, 2, '不能无限重试');
  assert.equal(result.rows.length, 0);
  assert.equal(result.source, 'pcb-bom-csv');
});

test('readPcbBom opens an explicitly named PCB before exporting', async () => {
  const calls = [];
  const eda = {
    dmt_Pcb: {
      getPcbInfo: async (uuid) => pcbItem({ uuid }),
    },
    dmt_EditorControl: {
      openDocument: async (uuid) => { calls.push(['open', uuid]); },
    },
    dmt_Project: {
      waitForReady: async (projectUuid, timeoutMs) => { calls.push(['ready', projectUuid, timeoutMs]); },
    },
    pcb_ManufactureData: {
      getBomFile: async () => textFile('Designator,Quantity,Supplier Part\r\nR1,1,C1\r\n'),
    },
  };
  await readPcbBom({ eda, pcbUuid: 'pcb-9' });
  assert.deepEqual(calls[0], ['open', 'pcb-9']);
  assert.equal(calls[1][0], 'ready');
  assert.equal(calls[1][1], 'proj-1');
});

test('readPcbBom turns a thrown getBomFile into an EDA_CONTEXT error', async () => {
  const eda = {
    dmt_Pcb: { getCurrentPcbInfo: async () => pcbItem() },
    pcb_ManufactureData: {
      getBomFile: async () => { throw new Error('beta failure'); },
    },
  };
  await assert.rejects(
    () => readPcbBom({ eda }),
    (error) => error.code === 'EDA_CONTEXT' && error.message.includes('beta failure'),
  );
});

test('readPcbBom turns an undefined getBomFile result into a clear error', async () => {
  const eda = {
    dmt_Pcb: { getCurrentPcbInfo: async () => pcbItem() },
    pcb_ManufactureData: { getBomFile: async () => undefined },
  };
  await assert.rejects(
    () => readPcbBom({ eda }),
    (error) => error.code === 'EDA_CONTEXT' && error.message.includes('没有返回文件'),
  );
});

/* ------------------------------------------------------------------------- */
/* Pick & place / PDF                                                         */
/* ------------------------------------------------------------------------- */

test('readPcbPickAndPlace requests millimetres and parses coordinates', async () => {
  let received = null;
  const eda = {
    sys_Unit: { MILLIMETER: 'mm-unit' },
    dmt_Pcb: { getCurrentPcbInfo: async () => pcbItem() },
    pcb_ManufactureData: {
      getPickAndPlaceFile: async (...args) => {
        received = args;
        return textFile('Designator,Layer,Rotation,Mid X,Mid Y\r\nR1,Top,180,12.5,-3.75\r\n');
      },
    },
  };
  const result = await readPcbPickAndPlace({ eda });
  assert.equal(received[0], 'pcb-pnp');
  assert.equal(received[1], 'csv');
  assert.equal(received[2], 'mm-unit');
  assert.equal(result.source, 'pcb-pnp-csv');
  assert.deepEqual(result.rows[0].designator, 'R1');
  assert.equal(result.rows[0].x, 12.5);
  assert.equal(result.rows[0].y, -3.75);
  assert.equal(result.rows[0].layer, 'Top');
  assert.equal(result.rows[0].rotation, '180');
});

test('readPcbPdf returns {error} when the API yields no file', async () => {
  const eda = {
    dmt_Pcb: { getCurrentPcbInfo: async () => pcbItem() },
    pcb_ManufactureData: { getPdfFile: async () => undefined },
  };
  const result = await readPcbPdf({ eda });
  assert.equal(result.error.code, 'EDA_CONTEXT');
  assert.ok(result.error.message.includes('没有返回文件'));
  assert.equal(result.base64, undefined);
});

test('readPcbPdf returns size and base64 for an exported file', async () => {
  const bytes = Uint8Array.from([1, 2, 3, 4]);
  const eda = {
    dmt_Pcb: { getCurrentPcbInfo: async () => pcbItem() },
    pcb_ManufactureData: {
      getPdfFile: async () => ({
        name: 'board.pdf',
        size: 4,
        type: 'application/pdf',
        arrayBuffer: async () => bytes.buffer,
      }),
    },
  };
  const result = await readPcbPdf({ eda });
  assert.equal(result.error, undefined);
  assert.equal(result.name, 'board.pdf');
  assert.equal(result.size, 4);
  assert.equal(result.type, 'application/pdf');
  assert.equal(result.base64, 'AQIDBA==');
  assert.equal(result.pages, 'top-bottom');
});

test('normalizePdfPages understands top/bottom selections', () => {
  assert.deepEqual(normalizePdfPages(), { top: true, bottom: true });
  assert.deepEqual(normalizePdfPages('top'), { top: true, bottom: false });
  assert.deepEqual(normalizePdfPages('bottom'), { top: false, bottom: true });
  assert.deepEqual(normalizePdfPages('top-bottom'), { top: true, bottom: true });
});
/* ------------------------------------------------------------------------- */
/* Whole-project archive                                                      */
/* ------------------------------------------------------------------------- */

function binaryFile(bytes, name = 'project.epro2') {
  return {
    name,
    size: bytes.byteLength,
    type: 'application/octet-stream',
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  };
}

test('readProjectArchive tries epro2 first and inlines a bounded base64 copy', async () => {
  const calls = [];
  const bytes = new TextEncoder().encode('archive-bytes');
  const eda = {
    dmt_Project: {
      getCurrentProjectInfo: async () => ({ uuid: 'proj-1', name: '电源板' }),
    },
    sys_FileManager: {
      getProjectFile: async (name, path, format) => {
        calls.push([name, path, format]);
        if (format === 'epro2') return binaryFile(bytes);
        return null;
      },
    },
  };
  const result = await readProjectArchive({ eda });
  assert.equal(result.error, undefined);
  assert.equal(result.format, 'epro2');
  assert.equal(result.size, bytes.byteLength);
  assert.deepEqual(result.project, { uuid: 'proj-1', name: '电源板' });
  assert.equal(new TextDecoder().decode(base64ToBytes(result.base64)), 'archive-bytes');
  assert.deepEqual(calls[0], ['电源板', '', 'epro2']);
});

test('readProjectArchive falls back to epro when epro2 is unavailable', async () => {
  const bytes = new TextEncoder().encode('legacy');
  const eda = {
    dmt_Project: {
      getCurrentProjectInfo: async () => ({ uuid: 'p', name: '板' }),
    },
    sys_FileManager: {
      getProjectFile: async (name, path, format) => (format === 'epro' ? binaryFile(bytes) : null),
    },
  };
  const result = await readProjectArchive({ eda });
  assert.equal(result.format, 'epro');
  assert.equal(result.size, bytes.byteLength);
});

test('readProjectArchive reports a clear error when the host has no archive API', async () => {
  const result = await readProjectArchive({ eda: {} });
  assert.ok(result.error);
  assert.equal(result.error.code, 'EDA_CONTEXT');
  assert.match(result.error.message, /getProjectFile/);
});

test('readProjectArchive reports an error instead of fabricating an empty archive', async () => {
  const eda = {
    dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: 'p', name: '板' }) },
    sys_FileManager: { getProjectFile: async () => null },
  };
  const result = await readProjectArchive({ eda });
  assert.ok(result.error);
  assert.match(result.error.message, /没有返回整工程备份文件/);
  assert.equal(result.base64, undefined);
});

test('readProjectArchive surfaces a thrown export failure as an error result', async () => {
  const eda = {
    dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: 'p', name: '板' }) },
    sys_FileManager: {
      getProjectFile: async () => { throw new Error('permission denied'); },
    },
  };
  const result = await readProjectArchive({ eda });
  assert.ok(result.error);
  assert.match(result.error.message, /permission denied/);
});
