import { describe, expect, it } from 'vitest';

import { HostedApiError } from '@/lib/hosted/types';
import {
  MAX_PROJECT_ARCHIVE_BYTES,
  MAX_REMOTE_THUMBNAIL_BYTES,
  asSyncClient,
  createProjectSyncApi,
  remoteProjectRowFromColumns,
  remoteRowFromProject,
  type SyncClient,
  type SyncResult,
  type SyncableProject,
} from '@/lib/hosted/projectSync';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const USER_ID = '02b2b048-11ff-4d0d-bdf8-d8d10688cf18';

function rawRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'proj-1',
    name: 'Trip photos',
    notes: 'Best of summer',
    color_tag: 'blue',
    created_at_ms: 1_700_000_000_000,
    updated_at_ms: 1_700_000_100_000,
    rev: 3,
    documents: [rawDoc()],
    ...overrides,
  };
}

function rawDoc(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'doc-1',
    title: 'beach.png',
    width: 1920,
    height: 1080,
    layerCount: 4,
    addedAt: 1_700_000_050_000,
    kind: 'snapshot',
    archived: false,
    thumbnail: 'data:image/png;base64,AAAA',
    ...overrides,
  };
}

/** A recording fake supabase-js surface. */
function fakeClient(handlers: {
  select?: (columns: string) => SyncResult;
  selectEq?: (column: string, value: string) => SyncResult;
  upsert?: (values: unknown, options: unknown) => SyncResult;
  deleteEq?: (column: string, value: string) => SyncResult;
  upload?: (path: string, body: unknown, options: unknown) => SyncResult;
  download?: (path: string) => SyncResult;
  remove?: (paths: string[]) => SyncResult;
} = {}): { client: SyncClient; calls: Record<string, unknown[]> } {
  const calls: Record<string, unknown[]> = {
    select: [],
    selectEq: [],
    upsert: [],
    upsertSelect: [],
    deleteEq: [],
    upload: [],
    download: [],
    remove: [],
  };
  const ok = (data: unknown): SyncResult => ({ data, error: null });

  const client: SyncClient = {
    from() {
      return {
        select(columns = '*') {
          calls.select.push(columns);
          const result = handlers.select ? handlers.select(columns) : ok([]);
          return Object.assign(Promise.resolve(result), {
            eq(column: string, value: string) {
              calls.selectEq.push([column, value]);
              const eqResult = handlers.selectEq ? handlers.selectEq(column, value) : ok([]);
              return Promise.resolve(eqResult);
            },
          });
        },
        upsert(values: unknown, options: unknown) {
          calls.upsert.push([values, options]);
          return {
            select(columns = '*') {
              calls.upsertSelect.push(columns);
              const result = handlers.upsert ? handlers.upsert(values, options) : ok([values]);
              return Promise.resolve(result);
            },
          };
        },
        delete() {
          return {
            eq(column: string, value: string) {
              calls.deleteEq.push([column, value]);
              const result = handlers.deleteEq ? handlers.deleteEq(column, value) : ok(null);
              return Promise.resolve(result);
            },
          };
        },
      };
    },
    storage: {
      from() {
        return {
          upload(path: string, body: unknown, options: unknown) {
            calls.upload.push([path, body, options]);
            return Promise.resolve(handlers.upload ? handlers.upload(path, body, options) : ok({ path }));
          },
          download(path: string) {
            calls.download.push([path]);
            return Promise.resolve(handlers.download ? handlers.download(path) : ok(new Uint8Array()));
          },
          remove(paths: string[]) {
            calls.remove.push([paths]);
            return Promise.resolve(handlers.remove ? handlers.remove(paths) : ok(null));
          },
          list() {
            return Promise.resolve(ok([]));
          },
        };
      },
    },
  };
  return { client, calls };
}

// ---------------------------------------------------------------------------
// asSyncClient
// ---------------------------------------------------------------------------

describe('asSyncClient', () => {
  it('accepts a structurally complete client', () => {
    const { client } = fakeClient();
    expect(asSyncClient(client)).toBe(client);
  });

  it('rejects a client missing the table or storage surface', () => {
    expect(() => asSyncClient({ from: () => ({}) })).toThrow(HostedApiError);
    expect(() => asSyncClient({ storage: { from: () => ({}) } })).toThrow(HostedApiError);
    expect(() => asSyncClient(null)).toThrow(HostedApiError);
    expect(() => asSyncClient({ from: 'nope', storage: { from: () => ({}) } }))
      .toThrow(HostedApiError);
  });
});

// ---------------------------------------------------------------------------
// Inbound validation
// ---------------------------------------------------------------------------

describe('remoteProjectRowFromColumns', () => {
  it('maps snake_case columns into a camelCase row', () => {
    const row = remoteProjectRowFromColumns(rawRow());
    expect(row).toEqual({
      id: 'proj-1',
      name: 'Trip photos',
      notes: 'Best of summer',
      colorTag: 'blue',
      createdAtMs: 1_700_000_000_000,
      updatedAtMs: 1_700_000_100_000,
      rev: 3,
      documents: [
        {
          id: 'doc-1',
          title: 'beach.png',
          width: 1920,
          height: 1080,
          layerCount: 4,
          addedAt: 1_700_000_050_000,
          kind: 'snapshot',
          archived: false,
          thumbnail: 'data:image/png;base64,AAAA',
        },
      ],
    });
  });

  it('defaults missing notes and null color tag', () => {
    const row = remoteProjectRowFromColumns(rawRow({ notes: undefined, color_tag: null }));
    expect(row.notes).toBe('');
    expect(row.colorTag).toBeNull();
  });

  it.each([
    ['non-record', 42],
    ['bad id', rawRow({ id: 'has spaces' })],
    ['id too long', rawRow({ id: 'x'.repeat(65) })],
    ['empty name', rawRow({ name: '' })],
    ['name too long', rawRow({ name: 'x'.repeat(201) })],
    ['notes too long', rawRow({ notes: 'x'.repeat(10_001) })],
    ['invalid color tag', rawRow({ color_tag: 'chartreuse' })],
    ['non-integer created_at_ms', rawRow({ created_at_ms: 1.5 })],
    ['zero rev', rawRow({ rev: 0 })],
    ['documents not an array', rawRow({ documents: {} })],
    ['too many documents', rawRow({ documents: Array.from({ length: 65 }, () => rawDoc()) })],
    ['doc with bad id', rawRow({ documents: [rawDoc({ id: '' })] })],
    ['doc with bad kind', rawRow({ documents: [rawDoc({ kind: 'placeholder' })] })],
    ['doc with non-boolean archived', rawRow({ documents: [rawDoc({ archived: 'yes' })] })],
    ['doc with zero width', rawRow({ documents: [rawDoc({ width: 0 })] })],
    ['doc thumbnail over cap', rawRow({ documents: [rawDoc({ thumbnail: 'x'.repeat(MAX_REMOTE_THUMBNAIL_BYTES + 1) })] })],
  ])('rejects a malformed row (%s)', (_label, value) => {
    expect(() => remoteProjectRowFromColumns(value)).toThrow(HostedApiError);
  });

  it('accepts a null thumbnail', () => {
    const row = remoteProjectRowFromColumns(rawRow({ documents: [rawDoc({ thumbnail: null })] }));
    expect(row.documents[0].thumbnail).toBeNull();
  });

  it('carries valid cull rating and flag inbound', () => {
    const row = remoteProjectRowFromColumns(rawRow({
      documents: [rawDoc({ rating: 4, flag: 'pick' })],
    }));
    expect(row.documents[0].rating).toBe(4);
    expect(row.documents[0].flag).toBe('pick');
  });

  it('omits cull fields when absent', () => {
    const row = remoteProjectRowFromColumns(rawRow({ documents: [rawDoc()] }));
    expect(row.documents[0]).not.toHaveProperty('rating');
    expect(row.documents[0]).not.toHaveProperty('flag');
  });

  it.each([
    ['rating below range', { rating: 0 }],
    ['rating above range', { rating: 6 }],
    ['non-integer rating', { rating: 2.5 }],
    ['non-number rating', { rating: '5' }],
    ['unknown flag', { flag: 'maybe' }],
    ['non-string flag', { flag: 1 }],
  ])('drops an invalid cull value (%s) but still accepts the document', (_label, patch) => {
    const row = remoteProjectRowFromColumns(rawRow({ documents: [rawDoc(patch)] }));
    // The document survives; only the bad editorial field is dropped.
    expect(row.documents).toHaveLength(1);
    expect(row.documents[0].id).toBe('doc-1');
    if ('rating' in patch) expect(row.documents[0]).not.toHaveProperty('rating');
    if ('flag' in patch) expect(row.documents[0]).not.toHaveProperty('flag');
  });
});

// ---------------------------------------------------------------------------
// remoteRowFromProject — outbound boundary
// ---------------------------------------------------------------------------

function sampleProject(overrides: Partial<SyncableProject> = {}): SyncableProject {
  return {
    id: 'proj-1',
    name: 'Trip photos',
    notes: 'Best of summer',
    colorTag: 'blue',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_100_000,
    documents: [
      {
        id: 'doc-snap',
        title: 'edit.gimpshop',
        width: 800,
        height: 600,
        layerCount: 3,
        thumbnail: 'data:image/png;base64,AAAA',
        addedAt: 1_700_000_050_000,
        source: { kind: 'snapshot' },
      },
      {
        id: 'doc-file',
        title: 'raw.jpg',
        width: 1000,
        height: 800,
        layerCount: 1,
        thumbnail: null,
        addedAt: 1_700_000_060_000,
        source: { kind: 'handle' },
      },
    ],
    ...overrides,
  };
}

describe('remoteRowFromProject', () => {
  it('maps source kinds and omits every local-only field', () => {
    const row = remoteRowFromProject(sampleProject());
    expect(row).toEqual({
      id: 'proj-1',
      name: 'Trip photos',
      notes: 'Best of summer',
      colorTag: 'blue',
      createdAtMs: 1_700_000_000_000,
      updatedAtMs: 1_700_000_100_000,
      rev: 0,
      documents: [
        {
          id: 'doc-snap',
          title: 'edit.gimpshop',
          width: 800,
          height: 600,
          layerCount: 3,
          addedAt: 1_700_000_050_000,
          kind: 'snapshot',
          archived: false,
          thumbnail: 'data:image/png;base64,AAAA',
        },
        {
          id: 'doc-file',
          title: 'raw.jpg',
          width: 1000,
          height: 800,
          layerCount: 1,
          addedAt: 1_700_000_060_000,
          kind: 'device-file',
          archived: false,
          thumbnail: null,
        },
      ],
    });
  });

  it('cannot leak handles, pixels, analytics, or sync meta', () => {
    // A malicious/rich local record carries fields the payload must never emit.
    const contaminated = {
      ...sampleProject(),
      lastOpenedAt: 1_700_000_999_000,
      openCount: 42,
      sync: { enabled: true, rev: 7 },
      documents: [
        {
          id: 'doc-file',
          title: 'raw.jpg',
          width: 1000,
          height: 800,
          layerCount: 1,
          thumbnail: null,
          addedAt: 1_700_000_060_000,
          source: { kind: 'handle', handle: { name: 'secret.jpg' } },
        },
      ],
    } as unknown as SyncableProject;
    const row = remoteRowFromProject(contaminated);
    const serialized = JSON.stringify(row);
    expect(serialized).not.toContain('lastOpenedAt');
    expect(serialized).not.toContain('openCount');
    expect(serialized).not.toContain('secret.jpg');
    expect(serialized).not.toContain('handle');
    expect(Object.keys(row)).toEqual([
      'id', 'name', 'notes', 'colorTag', 'createdAtMs', 'updatedAtMs', 'rev', 'documents',
    ]);
    expect(Object.keys(row.documents[0])).toEqual([
      'id', 'title', 'width', 'height', 'layerCount', 'addedAt', 'kind', 'archived', 'thumbnail',
    ]);
  });

  it('carries valid cull rating and flag outbound', () => {
    const project = sampleProject({
      documents: [{
        id: 'doc-snap',
        title: 'edit.gimpshop',
        width: 800,
        height: 600,
        layerCount: 3,
        thumbnail: null,
        addedAt: 1_700_000_050_000,
        source: { kind: 'snapshot' },
        rating: 5,
        flag: 'reject',
      }],
    });
    const row = remoteRowFromProject(project);
    expect(row.documents[0].rating).toBe(5);
    expect(row.documents[0].flag).toBe('reject');
    expect(Object.keys(row.documents[0])).toEqual([
      'id', 'title', 'width', 'height', 'layerCount', 'addedAt', 'kind', 'archived', 'thumbnail', 'rating', 'flag',
    ]);
  });

  it('never emits versions, per-doc analytics, or storage bytes (privacy contract)', () => {
    // rating/flag ARE editorial metadata and ride along; versions[] and the
    // analytics/storage fields are local-only and must never reach the row.
    const contaminated = sampleProject({
      documents: [{
        id: 'doc-snap',
        title: 'edit.gimpshop',
        width: 800,
        height: 600,
        layerCount: 3,
        thumbnail: null,
        addedAt: 1_700_000_050_000,
        source: { kind: 'snapshot' },
        rating: 3,
        flag: 'pick',
        versions: [{ id: 'v1', tileDocumentId: 'tile-v1', savedAt: 9, estimatedBytes: 10, revisionAtSave: 2 }],
        revisionAtAdd: 7,
        storageBytes: 4096,
        lastOpenedAt: 1_700_000_999_000,
        openCount: 12,
      }],
    } as unknown as SyncableProject);
    const row = remoteRowFromProject(contaminated);
    const serialized = JSON.stringify(row);
    for (const leak of [
      'versions', 'tileDocumentId', 'revisionAtSave', 'revisionAtAdd',
      'storageBytes', 'lastOpenedAt', 'openCount',
    ]) {
      expect(serialized).not.toContain(leak);
    }
    expect(row.documents[0]).toMatchObject({ rating: 3, flag: 'pick' });
    expect(Object.keys(row.documents[0])).toEqual([
      'id', 'title', 'width', 'height', 'layerCount', 'addedAt', 'kind', 'archived', 'thumbnail', 'rating', 'flag',
    ]);
  });

  it('drops an out-of-range or unknown cull value outbound', () => {
    const project = sampleProject({
      documents: [{
        id: 'doc-snap',
        title: 'edit.gimpshop',
        width: 800,
        height: 600,
        layerCount: 3,
        thumbnail: null,
        addedAt: 1_700_000_050_000,
        source: { kind: 'snapshot' },
        rating: 9,
        flag: 'maybe',
      }],
    } as unknown as SyncableProject);
    const row = remoteRowFromProject(project);
    expect(row.documents[0]).not.toHaveProperty('rating');
    expect(row.documents[0]).not.toHaveProperty('flag');
  });

  it('keeps a placeholder ref at its remembered remote kind', () => {
    const project = sampleProject({
      documents: [
        {
          id: 'doc-remote',
          title: 'on-other-device.gimpshop',
          width: 640,
          height: 480,
          layerCount: 2,
          thumbnail: null,
          addedAt: 1_700_000_070_000,
          source: { kind: 'placeholder', remoteKind: 'snapshot' },
        },
      ],
    });
    expect(remoteRowFromProject(project).documents[0].kind).toBe('snapshot');
  });

  it('carries prior archived state and last-known rev forward', () => {
    const prior = remoteProjectRowFromColumns(rawRow({
      documents: [rawDoc({ id: 'doc-snap', archived: true })],
    }));
    const row = remoteRowFromProject(sampleProject(), prior);
    expect(row.rev).toBe(prior.rev);
    expect(row.documents.find((doc) => doc.id === 'doc-snap')?.archived).toBe(true);
    expect(row.documents.find((doc) => doc.id === 'doc-file')?.archived).toBe(false);
  });

  it('defaults notes/color and enforces the thumbnail cap', () => {
    const minimal = remoteRowFromProject(sampleProject({ notes: undefined, colorTag: undefined }));
    expect(minimal.notes).toBe('');
    expect(minimal.colorTag).toBeNull();

    const oversized = sampleProject({
      documents: [{
        id: 'doc-big',
        title: 'big',
        width: 10,
        height: 10,
        layerCount: 1,
        thumbnail: 'x'.repeat(MAX_REMOTE_THUMBNAIL_BYTES + 1),
        addedAt: 1,
        source: { kind: 'snapshot' },
      }],
    });
    expect(() => remoteRowFromProject(oversized)).toThrow(HostedApiError);
  });
});

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

describe('createProjectSyncApi', () => {
  it('requires a user id', () => {
    const { client } = fakeClient();
    expect(() => createProjectSyncApi(client, '')).toThrow(HostedApiError);
  });

  it('lists and validates remote rows', async () => {
    const { client, calls } = fakeClient({ select: () => ({ data: [rawRow()], error: null }) });
    const api = createProjectSyncApi(client, USER_ID);
    const rows = await api.listRemote();
    expect(rows).toHaveLength(1);
    expect(rows[0].colorTag).toBe('blue');
    expect(calls.select[0]).toContain('color_tag');
  });

  it('fetchRemote returns null for an empty result and the first row otherwise', async () => {
    const empty = fakeClient({ selectEq: () => ({ data: [], error: null }) });
    await expect(createProjectSyncApi(empty.client, USER_ID).fetchRemote('proj-1')).resolves.toBeNull();
    expect(empty.calls.selectEq[0]).toEqual(['id', 'proj-1']);

    const hit = fakeClient({ selectEq: () => ({ data: [rawRow()], error: null }) });
    await expect(createProjectSyncApi(hit.client, USER_ID).fetchRemote('proj-1'))
      .resolves.toMatchObject({ id: 'proj-1' });
  });

  it('upsertRemote maps camel→snake, injects user_id, and never sends rev', async () => {
    const { client, calls } = fakeClient({
      upsert: (values) => ({ data: [{ ...(values as Record<string, unknown>), rev: 8 }], error: null }),
    });
    const api = createProjectSyncApi(client, USER_ID);
    const row = remoteRowFromProject(sampleProject());
    const result = await api.upsertRemote(row);
    expect(result).toEqual({ rev: 8 });

    const [values, options] = calls.upsert[0] as [Record<string, unknown>, Record<string, unknown>];
    expect(values.user_id).toBe(USER_ID);
    expect(values.color_tag).toBe('blue');
    expect(values.created_at_ms).toBe(1_700_000_000_000);
    expect(values).not.toHaveProperty('rev');
    expect(values).not.toHaveProperty('server_updated_at');
    expect(values).not.toHaveProperty('colorTag');
    expect(options).toEqual({ onConflict: 'user_id,id' });
  });

  it('deleteRemote targets the id and rejects malformed ids', async () => {
    const { client, calls } = fakeClient();
    const api = createProjectSyncApi(client, USER_ID);
    await api.deleteRemote('proj-1');
    expect(calls.deleteEq[0]).toEqual(['id', 'proj-1']);
    await expect(api.deleteRemote('bad id')).rejects.toBeInstanceOf(HostedApiError);
  });

  it('uploadDocumentArchive builds the owner-scoped path and sets the zip content type', async () => {
    const { client, calls } = fakeClient();
    const api = createProjectSyncApi(client, USER_ID);
    await api.uploadDocumentArchive('proj-1', 'doc-1', new Uint8Array([1, 2, 3]));
    const [path, , options] = calls.upload[0] as [string, unknown, Record<string, unknown>];
    expect(path).toBe(`${USER_ID}/proj-1/doc-1`);
    expect(options).toEqual({ contentType: 'application/zip', upsert: true });
  });

  it('uploadDocumentArchive pre-checks the 50 MiB cap without calling storage', async () => {
    const { client, calls } = fakeClient();
    const api = createProjectSyncApi(client, USER_ID);
    const oversized = { length: MAX_PROJECT_ARCHIVE_BYTES + 1 } as unknown as Uint8Array;
    await expect(api.uploadDocumentArchive('proj-1', 'doc-1', oversized))
      .rejects.toMatchObject({ code: 'project_sync_payload_too_large' });
    expect(calls.upload).toHaveLength(0);
  });

  it('uploadDocumentArchive rejects path-traversing ids', async () => {
    const { client } = fakeClient();
    const api = createProjectSyncApi(client, USER_ID);
    await expect(api.uploadDocumentArchive('../other', 'doc-1', new Uint8Array()))
      .rejects.toBeInstanceOf(HostedApiError);
  });

  it('downloadDocumentArchive normalizes a Blob-like body to bytes', async () => {
    const blob = { arrayBuffer: () => Promise.resolve(new Uint8Array([9, 8, 7]).buffer) };
    const { client } = fakeClient({ download: () => ({ data: blob, error: null }) });
    const api = createProjectSyncApi(client, USER_ID);
    const bytes = await api.downloadDocumentArchive('proj-1', 'doc-1');
    expect(Array.from(bytes)).toEqual([9, 8, 7]);
  });

  it('removeProjectObjects maps every doc id to a path and skips empty lists', async () => {
    const { client, calls } = fakeClient();
    const api = createProjectSyncApi(client, USER_ID);
    await api.removeProjectObjects('proj-1', ['doc-1', 'doc-2']);
    expect(calls.remove[0]).toEqual([[`${USER_ID}/proj-1/doc-1`, `${USER_ID}/proj-1/doc-2`]]);

    await api.removeProjectObjects('proj-1', []);
    expect(calls.remove).toHaveLength(1);
  });

  it('normalizes a supabase error envelope into a HostedApiError', async () => {
    const { client } = fakeClient({ select: () => ({ data: null, error: { message: 'permission denied' } }) });
    const api = createProjectSyncApi(client, USER_ID);
    const error = await api.listRemote().catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(HostedApiError);
    expect(error).toMatchObject({ code: 'project_sync_failed', message: 'permission denied' });
  });

  it('normalizes a thrown transport error into a retryable HostedApiError', async () => {
    const reject = () => Promise.reject(new Error('offline'));
    const client: SyncClient = {
      from() {
        return {
          select() {
            return Object.assign(Promise.reject(new Error('offline')), { eq: reject });
          },
          upsert() { return { select: reject }; },
          delete() { return { eq: reject }; },
        };
      },
      storage: { from() { return {} as never; } },
    };
    const api = createProjectSyncApi(client, USER_ID);
    const error = await api.listRemote().catch((reason: unknown) => reason);
    expect(error).toMatchObject({ code: 'project_sync_unavailable', status: 0 });
    expect((error as HostedApiError).details.retryable).toBe(true);
  });
});
