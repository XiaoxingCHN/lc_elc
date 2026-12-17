import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASSET_KIND_LABELS,
  archiveFileName,
  assetFile,
  assetResultText,
  base64ToBytes,
  bomCsv,
  bomFileName,
  csvCell,
  designatorText,
  matchBoard,
  pdfFileName,
  pnpCsv,
  pnpFileName,
  safeFileStem,
  summarizeAssets,
  textToBase64,
  toCsv,
} from '../../shared/assets.js';

/* ------------------------------------------------------------------------- */
/* CSV                                                                        */
/* ------------------------------------------------------------------------- */

test('csvCell quotes commas, quotes and newlines but leaves plain text alone', () => {
  assert.equal(csvCell('R1'), 'R1');
  assert.equal(csvCell('10k,1%'), '"10k,1%"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('a\nb'), '"a\nb"');
  assert.equal(csvCell(null), '');
  assert.equal(csvCell(undefined), '');
  assert.equal(csvCell(0), '0');
});

test('toCsv writes a header plus CRLF rows', () => {
  const text = toCsv(['A', 'B'], [['1', '2'], ['x,y', 'z']]);
  assert.equal(text, 'A,B\r\n1,2\r\n"x,y",z\r\n');
});

test('designatorText joins arrays and trims strings', () => {
  assert.equal(designatorText(['R1', 'R2']), 'R1,R2');
  assert.equal(designatorText(' R3 , R4 '), 'R3 , R4');
  assert.equal(designatorText(null), '');
});

test('bomCsv emits the documented column order', () => {
  const text = bomCsv([
    {
      designators: ['R1', 'R2'],
      quantity: 2,
      name: '10k',
      footprint: '0402',
      catalog_code: 'C25804',
      mpn: 'RC0402',
    },
  ]);
  const lines = text.trim().split('\r\n');
  assert.equal(lines[0], 'Designator,Quantity,Name,Footprint,LCSC,MPN');
  assert.equal(lines[1], '"R1,R2",2,10k,0402,C25804,RC0402');
});

test('bomCsv leaves a missing quantity empty instead of writing 0', () => {
  const text = bomCsv([{ designators: 'R1', quantity: null, name: 'x' }]);
  assert.equal(text.split('\r\n')[1], 'R1,,x,,,');
});

test('pnpCsv writes designator/x/y/layer/rotation', () => {
  const text = pnpCsv([{ designator: 'U1', x: 1.5, y: -2, layer: 'Top', rotation: 90 }]);
  assert.equal(text, 'Designator,X,Y,Layer,Rotation\r\nU1,1.5,-2,Top,90\r\n');
});

/* ------------------------------------------------------------------------- */
/* File naming                                                                */
/* ------------------------------------------------------------------------- */

test('safeFileStem strips path separators and reserved characters', () => {
  assert.equal(safeFileStem('电源板/主控:V1'), '电源板_主控_V1');
  assert.equal(safeFileStem('  '), 'pcb');
  assert.equal(safeFileStem('a'.repeat(200)).length, 80);
});

test('file names carry the stem, the purpose and the stamp', () => {
  assert.equal(bomFileName('主控', '20261129-1010'), '主控-bom-20261129-1010.csv');
  assert.equal(pnpFileName('主控', '20261129-1010'), '主控-pnp-20261129-1010.csv');
  assert.equal(pdfFileName('主控', '20261129-1010'), '主控-20261129-1010.pdf');
  assert.equal(archiveFileName('主控', '20261129-1010'), '主控-20261129-1010.epro');
  assert.equal(bomFileName('主控'), '主控-bom-export.csv');
  assert.equal(pnpFileName('主控'), '主控-pnp-export.csv');
});

/* ------------------------------------------------------------------------- */
/* base64                                                                     */
/* ------------------------------------------------------------------------- */

test('textToBase64 and base64ToBytes round-trip UTF-8 text', () => {
  const text = 'Designator,Quantity\r\nR1,2\r\n';
  const bytes = base64ToBytes(textToBase64(text));
  assert.equal(new TextDecoder().decode(bytes), text);
});

test('textToBase64 keeps non-ASCII characters intact', () => {
  const text = '位号,数量\r\nR1,2\r\n';
  const decoded = new TextDecoder().decode(base64ToBytes(textToBase64(text)));
  assert.equal(decoded, text);
});

test('base64ToBytes tolerates whitespace and empty input', () => {
  assert.equal(base64ToBytes('').byteLength, 0);
  assert.equal(base64ToBytes(null).byteLength, 0);
  const padded = base64ToBytes(textToBase64('abc').replace(/(.{4})/g, '$1\n'));
  assert.equal(new TextDecoder().decode(padded), 'abc');
});

test('assetFile builds a JSON-safe upload descriptor', () => {
  assert.deepEqual(assetFile('a.csv', 'text/csv', 'QUJD'), {
    name: 'a.csv',
    type: 'text/csv',
    base64: 'QUJD',
  });
  assert.deepEqual(assetFile(null, null, null), {
    name: 'file',
    type: 'application/octet-stream',
    base64: '',
  });
});

/* ------------------------------------------------------------------------- */
/* Board matching                                                             */
/* ------------------------------------------------------------------------- */

test('matchBoard prefers an exact EDA uuid match over the name', () => {
  const boards = [
    { id: 1, name: '主控', code: 'other-uuid' },
    { id: 2, name: '同名板', code: 'uuid-2' },
  ];
  assert.equal(matchBoard(boards, { uuid: 'uuid-2', name: '主控' }).id, 2);
});

test('matchBoard falls back to a case-insensitive name match', () => {
  const boards = [{ id: 3, name: 'Power Board', code: '' }];
  assert.equal(matchBoard(boards, { uuid: 'unknown', name: ' power board ' }).id, 3);
});

test('matchBoard returns null when nothing matches or input is empty', () => {
  assert.equal(matchBoard([{ id: 1, name: 'A' }], { uuid: 'x', name: 'B' }), null);
  assert.equal(matchBoard([], { uuid: 'x', name: 'A' }), null);
  assert.equal(matchBoard([{ id: 1, name: 'A' }], null), null);
  assert.equal(matchBoard(null, { name: 'A' }), null);
});

/* ------------------------------------------------------------------------- */
/* Result summary                                                             */
/* ------------------------------------------------------------------------- */

test('summarizeAssets counts each status and reports allOk', () => {
  const summary = summarizeAssets([
    { kind: 'bom_csv', status: 'ok' },
    { kind: 'pnp_csv', status: 'ok', duplicated: true },
    { kind: 'pcb_pdf', status: 'skip' },
  ]);
  assert.equal(summary.ok, 2);
  assert.equal(summary.skipped, 1);
  assert.equal(summary.failed, 0);
  assert.equal(summary.total, 3);
  assert.equal(summary.allOk, false);
});

test('summarizeAssets tolerates junk entries and an empty list', () => {
  const summary = summarizeAssets([null, { status: 'weird' }, { status: 'fail' }]);
  assert.equal(summary.total, 3);
  assert.equal(summary.failed, 1);
  assert.equal(summarizeAssets(null).total, 0);
  assert.equal(summarizeAssets([]).allOk, false);
});

test('assetResultText never claims success when something failed', () => {
  assert.equal(assetResultText(null), '没有可同步的资料。');
  assert.match(assetResultText(summarizeAssets([])), /没有可同步的资料/);
  const partial = assetResultText(summarizeAssets([
    { status: 'ok' }, { status: 'fail' }, { status: 'skip' },
  ]));
  assert.match(partial, /成功 1/);
  assert.match(partial, /跳过 1/);
  assert.match(partial, /失败 1/);
  assert.match(partial, /不扣库存/);
});

test('every asset kind has a human label', () => {
  for (const kind of ['project_archive', 'bom_csv', 'pnp_csv', 'pcb_pdf', 'ibom_html', 'thumbnail', 'other']) {
    assert.ok(ASSET_KIND_LABELS[kind], 'missing label for ' + kind);
  }
});
