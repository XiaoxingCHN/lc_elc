import test from 'node:test';
import assert from 'node:assert/strict';
import { createSdkTransport } from '../../main/transport.js';
import { createOdooClient } from '../../main/odoo.js';
import { createLabApi } from '../../main/api.js';

const TOKEN = 'eda_' + 'A'.repeat(43);
const UPLOAD_URL = 'https://lab.example.test/lab/api/eda/projects/assets';

function httpResponse({ status = 200, body = '', headers = {} } = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (name) => headers[String(name).toLowerCase()] || null },
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

/** The shaped result returned by transport.request/upload (text is a string). */
function transportResult({ status = 200, body = '' } = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    text: typeof body === 'string' ? body : JSON.stringify(body),
    contentType: 'application/json',
    method: 'POST',
    url: UPLOAD_URL,
    durationMs: 1,
  };
}

function makeFile(name = 'board.zip', content = 'zip-bytes') {
  return new File([content], name, { type: 'application/zip' });
}

/* ------------------------------------------------------------------------- */
/* transport.upload                                                           */
/* ------------------------------------------------------------------------- */

test('transport.upload posts FormData without a manual Content-Type', async () => {
  let captured;
  const transport = createSdkTransport({
    eda: {
      sys_ClientUrl: {
        request: async (url, method, data, options) => {
          captured = { url, method, data, options };
          return httpResponse({ body: '{"ok":true}' });
        },
      },
    },
    timeoutMs: 500,
  });

  const form = new FormData();
  form.append('file', makeFile(), 'board.zip');
  const result = await transport.upload(UPLOAD_URL, form, {
    headers: {
      Authorization: 'bearer ' + TOKEN,
      'Content-Type': 'multipart/form-data',
      accept: 'application/json',
    },
  });

  assert.equal(captured.url, UPLOAD_URL);
  assert.equal(captured.method, 'POST');
  assert.equal(captured.data, form, 'the FormData instance is passed through unchanged');
  assert.equal(captured.options.headers.Authorization, 'bearer ' + TOKEN);
  assert.equal(captured.options.headers.accept, 'application/json');
  const headerNames = Object.keys(captured.options.headers).map((name) => name.toLowerCase());
  assert.equal(headerNames.includes('content-type'), false, 'host must add the multipart boundary');
  assert.equal(result.status, 200);
  assert.equal(result.text, '{"ok":true}');
});

test('transport.upload keeps the transport error taxonomy', async () => {
  const transport = createSdkTransport({
    eda: {
      sys_ClientUrl: {
        request: async () => {
          throw new Error('Failed to fetch: CORS');
        },
      },
    },
    timeoutMs: 500,
  });
  const form = new FormData();
  await assert.rejects(
    () => transport.upload(UPLOAD_URL, form),
    (error) => error.code === 'NETWORK_OR_CORS' && error.mayHaveBeenSent === true,
  );
});

/* ------------------------------------------------------------------------- */
/* odoo.upload                                                                */
/* ------------------------------------------------------------------------- */

function makeUploadTransport(responder) {
  const uploads = [];
  return {
    uploads,
    async request() {
      throw new Error('JSON-RPC request must not be used for uploads');
    },
    async upload(url, formData, options) {
      uploads.push({ url, formData, options });
      return responder({ url, formData, options });
    },
  };
}

function makeClient(transport) {
  return createOdooClient({
    config: { serverUrl: 'https://lab.example.test', token: TOKEN },
    transport,
  });
}

test('odoo.upload sends bearer auth (no Content-Type) and unwraps {ok,data}', async () => {
  const transport = makeUploadTransport(() =>
    transportResult({ body: { ok: true, data: { asset_id: 11, kind: 'bom_csv', duplicated: false }, error: null } }));
  const client = makeClient(transport);
  const form = new FormData();
  form.append('kind', 'bom_csv');

  const data = await client.upload('/lab/api/eda/projects/assets', form);

  assert.deepEqual(data, { asset_id: 11, kind: 'bom_csv', duplicated: false });
  const sent = transport.uploads[0];
  assert.equal(sent.url, UPLOAD_URL);
  assert.equal(sent.formData, form);
  assert.equal(sent.options.headers.Authorization, 'bearer ' + TOKEN);
  assert.equal(sent.options.headers.Accept, 'application/json');
  assert.equal('Content-Type' in sent.options.headers, false);
});

test('odoo.upload maps MISSING_TOKEN / INVALID_TOKEN to SESSION_EXPIRED', async () => {
  for (const code of ['MISSING_TOKEN', 'INVALID_TOKEN']) {
    const transport = makeUploadTransport(() =>
      transportResult({
        status: 401,
        body: { ok: false, data: null, error: { code, message: '密钥无效', fields: {} } },
      }));
    const client = makeClient(transport);
    await assert.rejects(
      () => client.upload('/lab/api/eda/projects/assets', new FormData()),
      (error) => error.code === 'SESSION_EXPIRED' && error.action === 'login',
      code,
    );
  }
});

test('odoo.upload keeps business error codes and fields', async () => {
  const transport = makeUploadTransport(() =>
    transportResult({
      status: 200,
      body: {
        ok: false,
        data: null,
        error: { code: 'VALIDATION_ERROR', message: '单个文件不能超过 128 MB', fields: { file: 'too_large' } },
      },
    }));
  const client = makeClient(transport);
  await assert.rejects(
    () => client.upload('/lab/api/eda/projects/assets', new FormData()),
    (error) => error.code === 'VALIDATION_ERROR' && error.fields.file === 'too_large',
  );
});

test('odoo.upload rejects a missing token before touching the network', async () => {
  const transport = makeUploadTransport(() => transportResult({ body: '{"ok":true}' }));
  const client = createOdooClient({
    config: { serverUrl: 'https://lab.example.test', token: '' },
    transport,
  });
  await assert.rejects(
    () => client.upload('/lab/api/eda/projects/assets', new FormData()),
    (error) => error.code === 'SESSION_REQUIRED' && error.action === 'login',
  );
  assert.equal(transport.uploads.length, 0);
});

test('odoo.upload reports a non-JSON 5xx as HTTP', async () => {
  const transport = makeUploadTransport(() =>
    transportResult({ status: 502, body: '<html>bad gateway</html>' }));
  const client = makeClient(transport);
  await assert.rejects(
    () => client.upload('/lab/api/eda/projects/assets', new FormData()),
    (error) => error.code === 'HTTP' && error.httpStatus === 502,
  );
});

test('odoo.upload requires a transport that implements upload', async () => {
  const client = createOdooClient({
    config: { serverUrl: 'https://lab.example.test', token: TOKEN },
    transport: { request: async () => httpResponse({ body: '{}' }) },
  });
  await assert.rejects(
    () => client.upload('/lab/api/eda/projects/assets', new FormData()),
    (error) => error.code === 'EXTERNAL_INTERACTION_DISABLED',
  );
});

/* ------------------------------------------------------------------------- */
/* api.projectAssetUpload / list / detail                                     */
/* ------------------------------------------------------------------------- */

function makeApiClient() {
  const calls = [];
  const uploads = [];
  return {
    calls,
    uploads,
    async call(path, params) {
      calls.push({ path, params });
      return { ok: true };
    },
    async upload(path, form, options) {
      uploads.push({ path, form, options });
      return { asset_id: 21, duplicated: false };
    },
  };
}

test('projectAssetUpload builds the full multipart form and keeps the filename', async () => {
  const client = makeApiClient();
  const api = createLabApi(client);
  const file = makeFile('电源板 工程.zip', 'archive-bytes');

  const data = await api.projectAssetUpload({
    projectId: '7',
    boardId: '12',
    kind: 'project_archive',
    file,
    edaProjectUuid: 'eda-proj-1',
    edaBoardUuid: 'eda-board-1',
    note: '  首次归档  ',
  });

  assert.deepEqual(data, { asset_id: 21, duplicated: false });
  assert.equal(client.uploads.length, 1);
  const sent = client.uploads[0];
  assert.equal(sent.path, '/lab/api/eda/projects/assets');
  assert.ok(sent.form instanceof FormData);
  assert.equal(sent.form.get('project_id'), '7');
  assert.equal(sent.form.get('board_id'), '12');
  assert.equal(sent.form.get('kind'), 'project_archive');
  const sentFile = sent.form.get('file');
  assert.equal(sentFile.name, '电源板 工程.zip');
  assert.equal(await sentFile.text(), 'archive-bytes');
  assert.equal(sent.form.get('eda_project_uuid'), 'eda-proj-1');
  assert.equal(sent.form.get('eda_board_uuid'), 'eda-board-1');
  assert.equal(sent.form.get('note'), '首次归档');
  assert.equal(sent.options.timeoutMs, 180000);
});

test('projectAssetUpload omits board_id when not given', async () => {
  const client = makeApiClient();
  const api = createLabApi(client);
  await api.projectAssetUpload({ projectId: 7, kind: 'other', file: makeFile() });
  const form = client.uploads[0].form;
  assert.equal(form.has('board_id'), false);
  assert.equal(form.get('project_id'), '7');
});

test('projectAssetUpload validates projectId, kind and file before any request', async () => {
  const client = makeApiClient();
  const api = createLabApi(client);
  const base = { projectId: 7, kind: 'bom_csv', file: makeFile() };

  await assert.rejects(
    () => api.projectAssetUpload({ ...base, projectId: null }),
    (error) => error.code === 'VALIDATION_ERROR' && error.fields.project_id !== undefined,
  );
  await assert.rejects(
    () => api.projectAssetUpload({ ...base, kind: '' }),
    (error) => error.code === 'VALIDATION_ERROR' && error.fields.kind === 'required',
  );
  await assert.rejects(
    () => api.projectAssetUpload({ ...base, kind: 'not-a-kind' }),
    (error) => error.code === 'VALIDATION_ERROR' && error.fields.kind === 'invalid',
  );
  await assert.rejects(
    () => api.projectAssetUpload({ ...base, file: null }),
    (error) => error.code === 'VALIDATION_ERROR' && error.fields.file === 'required',
  );
  assert.equal(client.uploads.length, 0, 'nothing should be sent on validation failure');
});

test('projectAssetsList targets the bearer list endpoint and forwards filters', async () => {
  const client = makeApiClient();
  const api = createLabApi(client);
  await api.projectAssetsList({ projectId: '5', boardId: '9', kind: 'bom_csv' });
  assert.deepEqual(client.calls[0], {
    path: '/lab/api/eda/projects/assets/list',
    params: { project_id: 5, board_id: 9, kind: 'bom_csv' },
  });

  await api.projectAssetsList({ projectId: 5 });
  assert.deepEqual(client.calls[1], {
    path: '/lab/api/eda/projects/assets/list',
    params: { project_id: 5 },
  });
});

test('projectAssetsList rejects an unknown kind', async () => {
  const client = makeApiClient();
  const api = createLabApi(client);
  await assert.rejects(
    () => api.projectAssetsList({ projectId: 5, kind: 'exe' }),
    (error) => error.code === 'VALIDATION_ERROR' && error.fields.kind === 'invalid',
  );
  assert.equal(client.calls.length, 0);
});

test('projectAssetDetail targets the detail endpoint with asset_id and content', async () => {
  const client = makeApiClient();
  const api = createLabApi(client);
  await api.projectAssetDetail({ assetId: '4', content: true });
  assert.deepEqual(client.calls[0], {
    path: '/lab/api/eda/projects/assets/detail',
    params: { asset_id: 4, content: true },
  });

  await api.projectAssetDetail({ assetId: 4 });
  assert.deepEqual(client.calls[1].params, { asset_id: 4, content: false });
});
