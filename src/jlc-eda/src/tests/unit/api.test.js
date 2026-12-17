import test from 'node:test';
import assert from 'node:assert/strict';
import { createLabApi } from '../../main/api.js';

function makeClient() {
  const calls = [];
  return {
    calls,
    async call(path, params) {
      calls.push({ path, params });
      return { ok: true };
    },
  };
}

test('search maps contract params and clamps limit', async () => {
  const client = makeClient();
  const api = createLabApi(client);
  await api.search({
    query: '  C123  ',
    category_id: '4',
    brands: ['Yageo', ''],
    packages: ['0402'],
    parameters: { resistance: '10k', tolerance: ['1%'] },
    stock_only: 1,
    cursor: 'abc',
    limit: 999,
  });
  const call = client.calls[0];
  assert.equal(call.path, '/lab/api/eda/catalog/search');
  assert.equal(call.params.query, 'C123');
  assert.equal(call.params.category_id, 4);
  assert.deepEqual(call.params.brands, ['Yageo']);
  assert.deepEqual(call.params.packages, ['0402']);
  assert.deepEqual(call.params.parameters, { resistance: ['10k'], tolerance: ['1%'] });
  assert.equal(call.params.stock_only, true);
  assert.equal(call.params.cursor, 'abc');
  assert.equal(call.params.limit, 200);
});

test('detail canonicalizes a bare C code and rejects invalid keys', async () => {
  const client = makeClient();
  const api = createLabApi(client);
  await api.detail('c123');
  assert.deepEqual(client.calls[0], { path: '/lab/api/eda/catalog/detail', params: { item_key: 'lcsc:C123' } });
  await assert.rejects(() => api.detail('C0'), (error) => error.code === 'VALIDATION_ERROR');
});

test('issue validates borrower, project and unique bag lines', async () => {
  const client = makeClient();
  const api = createLabApi(client);
  await api.issue({
    request_key: 'op-12345678',
    borrower_id: '7',
    project: '  Project A  ',
    lines: [{ bag_id: '1', quantity: '2' }],
    note: '',
  });
  assert.equal(client.calls[0].params.borrower_id, 7);
  assert.equal(client.calls[0].params.project, 'Project A');
  assert.deepEqual(client.calls[0].params.lines, [{ bag_id: 1, quantity: 2 }]);

  await assert.rejects(
    () =>
      api.issue({
        request_key: 'op-12345678',
        borrower_id: 7,
        project: 'P',
        lines: [{ bag_id: 1, quantity: 1 }, { bag_id: 1, quantity: 2 }],
      }),
    (error) => error.code === 'VALIDATION_ERROR',
  );
  await assert.rejects(
    () => api.issue({ request_key: 'op-12345678', borrower_id: 7, project: '   ', lines: [{ bag_id: 1, quantity: 1 }] }),
    (error) => error.code === 'VALIDATION_ERROR',
  );
});

test('projectsList trims the query and targets the EDA bearer endpoint', async () => {
  const client = makeClient();
  const api = createLabApi(client);
  await api.projectsList({ query: '  电源板  ' });
  assert.deepEqual(client.calls[0], {
    path: '/lab/api/eda/projects/list',
    params: { query: '电源板', limit: 100 },
  });
  await api.projectsList();
  assert.deepEqual(client.calls[1].params, { query: '', limit: 100 });
});

test('requisitionSubmit normalizes rows, forces source=eda and keeps the request key', async () => {
  const client = makeClient();
  const api = createLabApi(client);
  await api.requisitionSubmit({
    request_key: 'op-12345678',
    sets: '5',
    project_id: '7',
    source_ref: 'eda:project:sch_ManufactureData',
    snapshot_hash: 'snap-0123456789abcdef',
    borrower_id: '9',
    note: ' 加急 ',
    rows: [
      {
        item_key: 'C25804',
        qty_per_set: '2',
        catalog_code: 'C25804',
        name: '10k',
        designators: 'R1,R2',
        source_row: '1',
      },
    ],
  });
  assert.deepEqual(client.calls[0], {
    path: '/lab/api/eda/requisitions/submit',
    params: {
      sets: 5,
      rows: [
        {
          item_key: 'lcsc:C25804',
          qty_per_set: 2,
          catalog_code: 'C25804',
          name: '10k',
          designators: 'R1,R2',
          source_row: 1,
        },
      ],
      source: 'eda',
      source_ref: 'eda:project:sch_ManufactureData',
      snapshot_hash: 'snap-0123456789abcdef',
      request_key: 'op-12345678',
      project_id: 7,
      borrower_id: 9,
      note: '加急',
    },
  });
});

test('requisitionSubmit uses project_name when no project id is given', async () => {
  const client = makeClient();
  const api = createLabApi(client);
  await api.requisitionSubmit({
    request_key: 'op-12345678',
    sets: 1,
    project_name: ' 新项目 ',
    source_ref: 'eda:page',
    snapshot_hash: 'snap-x',
    rows: [{ item_key: 'lcsc:C1', qty_per_set: 1 }],
  });
  const params = client.calls[0].params;
  assert.equal(params.project_name, '新项目');
  assert.equal('project_id' in params, false);
});

test('requisitionSubmit rejects empty rows, bad sets and a missing project', async () => {
  const client = makeClient();
  const api = createLabApi(client);
  const base = {
    request_key: 'op-12345678',
    sets: 1,
    project_id: 7,
    source_ref: 'eda:page',
    snapshot_hash: 'snap-x',
    rows: [{ item_key: 'lcsc:C1', qty_per_set: 1 }],
  };
  await assert.rejects(
    () => api.requisitionSubmit({ ...base, rows: [] }),
    (error) => error.code === 'VALIDATION_ERROR',
  );
  await assert.rejects(
    () => api.requisitionSubmit({ ...base, sets: 0 }),
    (error) => error.code === 'VALIDATION_ERROR',
  );
  await assert.rejects(
    () => api.requisitionSubmit({ ...base, project_id: null }),
    (error) => error.code === 'VALIDATION_ERROR',
  );
  assert.equal(client.calls.length, 0);
});

test('equivalents forwards name and footprint with each line', async () => {
  // 服务端要靠 name/footprint 在资料库没有该 C 编号时去实验室库存找候选。
  // 旧断言把「只有 item_key+quantity」当成正确结果，等于把 bug 固化进测试
  // ——这正是 4.1.2 包测试全绿却功能不生效的原因。
  const client = makeClient();
  const api = createLabApi(client);
  await api.equivalents([
    { item_key: 'lcsc:C51376376', quantity: 20, name: '100nF', footprint: '0603' },
    { item_key: '', quantity: 2 },
    null,
    { item_key: 'lcsc:C25804', quantity: '1', name: '  ' },
  ]);
  assert.deepEqual(client.calls[0], {
    path: '/lab/api/eda/catalog/equivalents',
    params: {
      lines: [
        { item_key: 'lcsc:C51376376', quantity: 20, name: '100nF', footprint: '0603' },
        { item_key: 'lcsc:C25804', quantity: 1 },
      ],
      limit_per_line: 5,
    },
  });
  await api.equivalents(null, 3);
  assert.deepEqual(client.calls[1].params, { lines: [], limit_per_line: 3 });
});

test('projectsList uses the EDA bearer endpoint and trims the query', async () => {
  const client = makeClient();
  const api = createLabApi(client);
  await api.projectsList({ query: '  电源板  ' });
  assert.deepEqual(client.calls[0], {
    path: '/lab/api/eda/projects/list',
    params: { query: '电源板', limit: 100 },
  });
});

test('projectsList forwards the paging cursor', async () => {
  const client = makeClient();
  const api = createLabApi(client);
  await api.projectsList({ query: '', cursor: '42' });
  assert.deepEqual(client.calls[0], {
    path: '/lab/api/eda/projects/list',
    params: { query: '', limit: 100, cursor: '42' },
  });
});

test('borrowers uses the EDA bearer endpoint', async () => {
  const client = makeClient();
  const api = createLabApi(client);
  await api.borrowers();
  assert.deepEqual(client.calls[0], { path: '/lab/api/eda/borrowers', params: {} });
});

test('requisitionSubmit posts the frozen snapshot to the EDA bearer endpoint', async () => {
  const client = makeClient();
  const api = createLabApi(client);
  await api.requisitionSubmit({
    request_key: 'op-12345678',
    project_id: '7',
    sets: '3',
    source: 'should-be-overridden',
    source_ref: 'eda:bom',
    snapshot_hash: 'snap-0123456789abcdef',
    rows: [
      { item_key: 'lcsc:C25804', qty_per_set: '2', catalog_code: 'C25804', name: '10k', designators: 'R1,R2' },
      { item_key: 'c1525', quantity_per_set: 1, package: '0402' },
    ],
    borrower_id: '42',
    note: '首批',
  });
  assert.equal(client.calls[0].path, '/lab/api/eda/requisitions/submit');
  const params = client.calls[0].params;
  // The plugin always stamps source=eda; callers cannot override it.
  assert.equal(params.source, 'eda');
  assert.equal(params.project_id, 7);
  assert.equal(params.sets, 3);
  assert.equal(params.source_ref, 'eda:bom');
  assert.equal(params.snapshot_hash, 'snap-0123456789abcdef');
  assert.equal(params.request_key, 'op-12345678');
  assert.equal(params.borrower_id, 42);
  assert.equal(params.note, '首批');
  assert.deepEqual(params.rows, [
    { item_key: 'lcsc:C25804', qty_per_set: 2, catalog_code: 'C25804', name: '10k', designators: 'R1,R2' },
    { item_key: 'lcsc:C1525', qty_per_set: 1, package: '0402' },
  ]);
  assert.ok(!('project_name' in params));
});

test('picksDispatch maps contract params and forces channel=eda', async () => {
  const client = makeClient();
  const api = createLabApi(client);
  await api.picksDispatch({
    request_key: 'op-12345678',
    project_id: '7',
    board_id: '3',
    direction: 'whole',
    mode: 'exact',
    borrower_id: '9',
    channel: 'web',
    source_ref: '  eda:bom  ',
    note: '  加急  ',
  });
  assert.deepEqual(client.calls[0], {
    path: '/lab/api/eda/picks/dispatch',
    params: {
      request_key: 'op-12345678',
      project_id: 7,
      direction: 'whole',
      mode: 'exact',
      channel: 'eda',
      board_id: 3,
      borrower_id: 9,
      source_ref: 'eda:bom',
      note: '加急',
    },
  });
});

test('picksDispatch omits optional board, borrower, source and note', async () => {
  const client = makeClient();
  const api = createLabApi(client);
  await api.picksDispatch({
    request_key: 'op-12345678',
    project_id: 7,
    direction: 'refill',
    mode: 'bag',
    board_id: '',
    borrower_id: null,
    source_ref: '',
    note: '',
  });
  assert.deepEqual(client.calls[0], {
    path: '/lab/api/eda/picks/dispatch',
    params: {
      request_key: 'op-12345678',
      project_id: 7,
      direction: 'refill',
      mode: 'bag',
      channel: 'eda',
    },
  });
});

test('picksDispatch rejects invalid direction, mode, project and request key', async () => {
  const client = makeClient();
  const api = createLabApi(client);
  const base = {
    request_key: 'op-12345678',
    project_id: 7,
    direction: 'refill',
    mode: 'bag',
  };
  await assert.rejects(
    () => api.picksDispatch({ ...base, direction: 'sideways' }),
    (error) => error.code === 'VALIDATION_ERROR' && error.fields.direction === 'invalid',
  );
  await assert.rejects(
    () => api.picksDispatch({ ...base, mode: 'loose' }),
    (error) => error.code === 'VALIDATION_ERROR' && error.fields.mode === 'invalid',
  );
  await assert.rejects(
    () => api.picksDispatch({ ...base, project_id: 0 }),
    (error) => error.code === 'VALIDATION_ERROR',
  );
  await assert.rejects(
    () => api.picksDispatch({ ...base, request_key: 'x' }),
    (error) => error.code === 'VALIDATION_ERROR',
  );
  assert.equal(client.calls.length, 0, 'nothing should be sent on validation failure');
});

test('picksList forwards filters and clamps the limit', async () => {
  const client = makeClient();
  const api = createLabApi(client);
  await api.picksList({ state: 'reserved', channel: 'eda', mine: 1, cursor: '42', limit: 999 });
  assert.deepEqual(client.calls[0], {
    path: '/lab/api/eda/picks/list',
    params: { state: 'reserved', channel: 'eda', mine: true, cursor: '42', limit: 200 },
  });
  await api.picksList();
  assert.deepEqual(client.calls[1], {
    path: '/lab/api/eda/picks/list',
    params: { state: null, channel: null, mine: false, cursor: null, limit: 30 },
  });
});

test('picksDetail and picksCancel validate pick_order_id', async () => {
  const client = makeClient();
  const api = createLabApi(client);
  await api.picksDetail({ pick_order_id: '5' });
  await api.picksCancel({ pick_order_id: 6 });
  assert.deepEqual(client.calls[0], {
    path: '/lab/api/eda/picks/detail',
    params: { pick_order_id: 5 },
  });
  assert.deepEqual(client.calls[1], {
    path: '/lab/api/eda/picks/cancel',
    params: { pick_order_id: 6 },
  });
  await assert.rejects(
    () => api.picksDetail({ pick_order_id: 0 }),
    (error) => error.code === 'VALIDATION_ERROR',
  );
  await assert.rejects(
    () => api.picksCancel({}),
    (error) => error.code === 'VALIDATION_ERROR',
  );
});

test('projectsBoards targets the bearer endpoint and validates the project id', async () => {
  const client = makeClient();
  const api = createLabApi(client);
  await api.projectsBoards('7');
  assert.deepEqual(client.calls[0], {
    path: '/lab/api/eda/projects/boards',
    params: { project_id: 7 },
  });
  await assert.rejects(
    () => api.projectsBoards(0),
    (error) => error.code === 'VALIDATION_ERROR',
  );
});

test('requisitionSubmit rejects missing project, empty rows and bad request keys', async () => {
  const client = makeClient();
  const api = createLabApi(client);
  const base = {
    request_key: 'op-12345678',
    sets: 1,
    source_ref: 'eda:bom',
    snapshot_hash: 'snap-0123456789abcdef',
    rows: [{ item_key: 'lcsc:C1', qty_per_set: 1 }],
  };
  await assert.rejects(
    () => api.requisitionSubmit({ ...base, project_id: 7, sets: 0 }),
    (error) => error.code === 'VALIDATION_ERROR',
  );
  await assert.rejects(
    () => api.requisitionSubmit({ ...base, sets: 1, rows: [] }),
    (error) => error.code === 'VALIDATION_ERROR',
  );
  await assert.rejects(
    () => api.requisitionSubmit({ ...base }),
    (error) => error.code === 'VALIDATION_ERROR',
  );
  await assert.rejects(
    () => api.requisitionSubmit({ ...base, project_id: 7, request_key: 'x' }),
    (error) => error.code === 'VALIDATION_ERROR',
  );
  assert.equal(client.calls.length, 0, 'nothing should be sent on validation failure');
});


test('projectsBoardCreate validates the project and forwards optional fields', async () => {
  const client = makeClient();
  const api = createLabApi(client);
  await api.projectsBoardCreate({ project_id: '7', name: ' 主控 ', code: 'uuid-1', multiplier: '2' });
  assert.deepEqual(client.calls[0], {
    path: '/lab/api/eda/projects/board_create',
    params: { project_id: 7, name: '主控', code: 'uuid-1', multiplier: 2 },
  });
  await assert.rejects(
    () => api.projectsBoardCreate({ project_id: 0, name: 'x' }),
    (error) => error.code === 'VALIDATION_ERROR',
  );
  await assert.rejects(
    () => api.projectsBoardCreate({ project_id: 7, name: '   ' }),
    (error) => error.code === 'VALIDATION_ERROR',
  );
  assert.equal(client.calls.length, 1, 'invalid calls must not reach the server');
});

test('projectAssetUpload rebuilds a base64 descriptor into a real File', async () => {
  const calls = [];
  const client = {
    calls,
    async call(path, params) {
      calls.push({ path, params });
      return { ok: true };
    },
    async upload(path, form) {
      const file = form.get('file');
      calls.push({
        path,
        project: form.get('project_id'),
        board: form.get('board_id'),
        kind: form.get('kind'),
        name: file && file.name,
        type: file && file.type,
        bytes: file ? new TextDecoder().decode(new Uint8Array(await file.arrayBuffer())) : '',
      });
      return { asset_id: 1, size: 5 };
    },
  };
  const api = createLabApi(client);
  const base64 = Buffer.from('hello').toString('base64');
  const result = await api.projectAssetUpload({
    projectId: '7',
    boardId: '3',
    kind: 'bom_csv',
    name: 'board-bom.csv',
    type: 'text/csv',
    base64,
  });
  assert.equal(result.asset_id, 1);
  const upload = calls.find((entry) => entry.path.endsWith('/projects/assets'));
  assert.equal(upload.project, '7');
  assert.equal(upload.board, '3');
  assert.equal(upload.kind, 'bom_csv');
  assert.equal(upload.name, 'board-bom.csv');
  assert.equal(upload.type, 'text/csv');
  assert.equal(upload.bytes, 'hello');
});

test('projectAssetUpload rejects an empty base64 payload before uploading', async () => {
  const client = { calls: [], async call() { this.calls.push('call'); }, async upload() { this.calls.push('upload'); } };
  const api = createLabApi(client);
  await assert.rejects(
    () => api.projectAssetUpload({ projectId: 7, kind: 'bom_csv', name: 'x.csv', base64: '' }),
    (error) => error.code === 'VALIDATION_ERROR' && error.fields.file === 'required',
  );
  assert.deepEqual(client.calls, []);
});

test('projectAssetsList accepts camelCase boardId and forwards the filter', async () => {
  const client = makeClient();
  const api = createLabApi(client);
  await api.projectAssetsList({ projectId: '7', boardId: '4', kind: 'pcb_pdf' });
  assert.deepEqual(client.calls[0], {
    path: '/lab/api/eda/projects/assets/list',
    params: { project_id: 7, board_id: 4, kind: 'pcb_pdf' },
  });
});

test('saveBoardIbom posts validated ibom payload to /projects/board/ibom_save', async () => {
  const client = makeClient();
  const api = createLabApi(client);
  const ibom = { schema_version: 1, unit: 'mm', y_up: true, bounds: { min_x: 0, min_y: 0, max_x: 10, max_y: 10 }, outline: [], components: [] };
  await api.saveBoardIbom({
    project_id: '7',
    board_id: '4',
    ibom,
    import_bom_lines: [{ item_key: 'lcsc:C25804', qty_per_set: 2 }],
  });
  assert.deepEqual(client.calls[0], {
    path: '/lab/api/eda/projects/board/ibom_save',
    params: {
      board_id: 4,
      project_id: 7,
      ibom,
      import_bom_lines: [{ item_key: 'lcsc:C25804', qty_per_set: 2 }],
    },
  });
  await assert.rejects(
    () => api.saveBoardIbom({ board_id: 4 }),
    (error) => error.code === 'VALIDATION_ERROR' && error.fields.ibom === 'required',
  );
});

test('getBoardIbom posts board_id, project_id, include_layout to /projects/board/ibom_get', async () => {
  const client = makeClient();
  const api = createLabApi(client);
  await api.getBoardIbom({ projectId: '7', boardId: '4', includeLayout: false });
  assert.deepEqual(client.calls[0], {
    path: '/lab/api/eda/projects/board/ibom_get',
    params: {
      board_id: 4,
      project_id: 7,
      include_layout: false,
    },
  });
});

test('getCatalogNotes posts normalized target to /catalog/notes/list and validates missing key', async () => {
  const client = makeClient();
  const api = createLabApi(client);
  await api.getCatalogNotes({ itemKey: 'c25804', kind: 'pitfall', limit: 999 });
  assert.deepEqual(client.calls[0], {
    path: '/lab/api/eda/catalog/notes/list',
    params: {
      limit: 200,
      item_key: 'lcsc:C25804',
      kind: 'pitfall',
    },
  });

  await api.getCatalogNotes({ catalogCode: 'C14663', productTemplateId: '12' });
  assert.deepEqual(client.calls[1], {
    path: '/lab/api/eda/catalog/notes/list',
    params: {
      limit: 50,
      catalog_code: 'C14663',
      product_tmpl_id: 12,
    },
  });

  await assert.rejects(
    () => api.getCatalogNotes({}),
    (error) => error.code === 'VALIDATION_ERROR' && error.fields.item_key === 'required',
  );
});
