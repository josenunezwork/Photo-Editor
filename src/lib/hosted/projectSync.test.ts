import { describe, expect, it, afterEach, vi } from 'vitest';

import { HostedApiError } from '@/lib/hosted/types';
import { isNoConnectionSyncError } from '@/lib/library/cloudBackupFailure';
import {
  MAX_PROJECT_ARCHIVE_BYTES,
  MAX_REMOTE_THUMBNAIL_BYTES,
  asSyncClient,
  createProjectSyncApi,
  projectArchiveSha256,
  remoteProjectDescriptorFromColumns,
  remoteProjectRowFromColumns,
  remoteRowFromProject,
  type SyncClient,
  type SyncResult,
  type SyncableProject,
  PROJECT_COLOR_TAGS,
  type ProjectColorTag, type SyncSelectBuilder,
} from '@/lib/hosted/projectSync';
import { createClient } from '@supabase/supabase-js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const USER_ID = '02b2b048-11ff-4d0d-bdf8-d8d10688cf18';
const GENERATION = '44444444-4444-4444-8444-444444444444';
const OPERATION_ID = '55555555-5555-4555-8555-555555555555';
const SHA256 = 'a'.repeat(64);

function rawRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'proj-1',
    name: 'Trip photos',
    notes: 'Best of summer',
    color_tag: 'blue',
    created_at_ms: 1_700_000_000_000,
    updated_at_ms: 1_700_000_100_000,
    rev: 3,
    backup_generation: GENERATION,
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
  rpc?: (name: string, args: Readonly<Record<string, unknown>> | undefined) => SyncResult;
  upload?: (path: string, body: unknown, options: unknown) => SyncResult;
  download?: (path: string) => SyncResult;
  remove?: (paths: string[]) => SyncResult;
} = {}): { client: SyncClient; calls: Record<string, unknown[]> } {
  const calls: Record<string, unknown[]> = {
    select: [],
    selectEq: [],
    rpc: [],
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
        };
      },
    },
    rpc(name, args) {
      calls.rpc.push([name, args]);
      if (handlers.rpc) return Promise.resolve(handlers.rpc(name, args));
      return Promise.resolve(ok(name === 'get_project_backup_protocol_v2' ? {
        protocolVersion: 2,
        legacyMutationsDenied: true,
        maxManifestItems: 64,
        maxObjectBytes: MAX_PROJECT_ARCHIVE_BYTES,
        prepareTtlSeconds: 900,
        idempotencyRetentionSeconds: 2_592_000,
      } : null));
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
    const row = remoteProjectRowFromColumns(rawRow(), USER_ID);
    expect(row).toEqual({
      id: 'proj-1',
      name: 'Trip photos',
      notes: 'Best of summer',
      colorTag: 'blue',
      createdAtMs: 1_700_000_000_000,
      updatedAtMs: 1_700_000_100_000,
      rev: 3,
      backupGeneration: GENERATION,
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
    const row = remoteProjectRowFromColumns(rawRow({ notes: undefined, color_tag: null }), USER_ID);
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
    expect(() => remoteProjectRowFromColumns(value, USER_ID)).toThrow(HostedApiError);
  });

  it('accepts a null thumbnail', () => {
    const row = remoteProjectRowFromColumns(rawRow({ documents: [rawDoc({ thumbnail: null })] }), USER_ID);
    expect(row.documents[0].thumbnail).toBeNull();
  });

  it('carries valid cull rating and flag inbound', () => {
    const row = remoteProjectRowFromColumns(rawRow({
      documents: [rawDoc({ rating: 4, flag: 'pick' })],
    }), USER_ID);
    expect(row.documents[0].rating).toBe(4);
    expect(row.documents[0].flag).toBe('pick');
  });

  it('omits cull fields when absent', () => {
    const row = remoteProjectRowFromColumns(rawRow({ documents: [rawDoc()] }), USER_ID);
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
    const row = remoteProjectRowFromColumns(rawRow({ documents: [rawDoc(patch)] }), USER_ID);
    // The document survives; only the bad editorial field is dropped.
    expect(row.documents).toHaveLength(1);
    expect(row.documents[0].id).toBe('doc-1');
    if ('rating' in patch) expect(row.documents[0]).not.toHaveProperty('rating');
    if ('flag' in patch) expect(row.documents[0]).not.toHaveProperty('flag');
  });
});

describe('remoteProjectDescriptorFromColumns', () => {
  it('keeps readable rows in the strict adoption arm', () => {
    expect(remoteProjectDescriptorFromColumns(rawRow(), USER_ID)).toMatchObject({
      status: 'readable',
      project: { id: 'proj-1', documents: [{ id: 'doc-1' }] },
    });
  });

  it('quarantines malformed documents without exposing document data or paths', () => {
    const result = remoteProjectDescriptorFromColumns(rawRow({
      documents: [{ ...rawDoc(), archive: { path: 'other-user/project/doc' }, archived: true }],
    }), USER_ID);

    expect(result).toEqual({
      status: 'unreadable',
      project: {
        id: 'proj-1',
        name: 'Trip photos',
        notes: 'Best of summer',
        colorTag: 'blue',
        createdAtMs: 1_700_000_000_000,
        updatedAtMs: 1_700_000_100_000,
        rev: 3,
        backupGeneration: GENERATION,
        reason: 'unreadable-documents',
      },
    });
    expect(JSON.stringify(result)).not.toContain('other-user');
  });

  it('still rejects malformed identity and delete-fence fields', () => {
    expect(() => remoteProjectDescriptorFromColumns(rawRow({ id: 'bad id', documents: {} }), USER_ID))
      .toThrow(HostedApiError);
    expect(() => remoteProjectDescriptorFromColumns(rawRow({ backup_generation: 'bad', documents: {} }), USER_ID))
      .toThrow(HostedApiError);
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
      backupGeneration: '',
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
      'id', 'name', 'notes', 'colorTag', 'createdAtMs', 'updatedAtMs', 'rev', 'backupGeneration', 'documents',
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
    }), USER_ID);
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
// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

function protocolV2() {
  return {
    protocolVersion: 2,
    legacyMutationsDenied: true,
    maxManifestItems: 64,
    maxObjectBytes: MAX_PROJECT_ARCHIVE_BYTES,
    prepareTtlSeconds: 900,
    idempotencyRetentionSeconds: 2_592_000,
  } as const;
}

const preparedPath = `${USER_ID}/v2/proj-1/${GENERATION}/${OPERATION_ID}/doc-1/${SHA256}.gimpshop`;

describe('createProjectSyncApi', () => {
  it('requires a UUID user id', async () => {
    const { client } = fakeClient();
    await expect(createProjectSyncApi(client, '')).rejects.toBeInstanceOf(HostedApiError);
    await expect(createProjectSyncApi(client, 'not-a-user')).rejects.toBeInstanceOf(HostedApiError);
  });

  it('keeps owner-scoped legacy reads available when the exact capability barrier is absent', async () => {
    const { client } = fakeClient({
      select: () => ({ data: [rawRow({ documents: [rawDoc({ archived: true })] })], error: null }),
      rpc: () => ({ data: { ...protocolV2(), legacyMutationsDenied: false }, error: null }),
    });
    const api = await createProjectSyncApi(client, USER_ID);

    expect(api.mutations).toBeNull();
    const rows = await api.listRemote();
    expect(rows[0]).toMatchObject({ status: 'readable' });
    if (rows[0]?.status !== 'readable') throw new Error('Expected a readable row.');
    expect(rows[0].project.documents[0].archive).toEqual({
      version: 'legacy', path: `${USER_ID}/proj-1/doc-1`,
    });
  });

  it('enables the mutation adapter only for the exact v2 capability', async () => {
    const { client, calls } = fakeClient();
    const api = await createProjectSyncApi(client, USER_ID);

    expect(api.mutations).not.toBeNull();
    expect(calls.rpc[0]).toEqual(['get_project_backup_protocol_v2', undefined]);
  });

  it('lists and fetches validated rows through the read-only table surface', async () => {
    const { client, calls } = fakeClient({
      select: () => ({ data: [rawRow()], error: null }),
      selectEq: () => ({ data: [rawRow()], error: null }),
    });
    const api = await createProjectSyncApi(client, USER_ID);

    await expect(api.listRemote()).resolves.toMatchObject([{
      status: 'readable', project: { id: 'proj-1', backupGeneration: GENERATION },
    }]);
    await expect(api.fetchRemote('proj-1')).resolves.toMatchObject({
      status: 'readable', project: { id: 'proj-1' },
    });
    expect(calls.select[0]).toContain('backup_generation');
    expect(calls.selectEq[0]).toEqual(['id', 'proj-1']);
  });

  it('lists valid rows alongside a delete-only descriptor for malformed historical documents', async () => {
    const { client } = fakeClient({
      select: () => ({
        data: [rawRow(), rawRow({ id: 'legacy-bad', documents: { old: 'shape' } })],
        error: null,
      }),
      selectEq: () => ({ data: [rawRow({ id: 'legacy-bad', documents: { old: 'shape' } })], error: null }),
    });
    const api = await createProjectSyncApi(client, USER_ID);

    await expect(api.listRemote()).resolves.toMatchObject([
      { status: 'readable', project: { id: 'proj-1' } },
      {
        status: 'unreadable',
        project: {
          id: 'legacy-bad', rev: 3, backupGeneration: GENERATION,
          reason: 'unreadable-documents',
        },
      },
    ]);
    await expect(api.fetchRemote('legacy-bad')).resolves.toMatchObject({
      status: 'unreadable', project: { id: 'legacy-bad', reason: 'unreadable-documents' },
    });
  });

  it('sends the exact begin RPC envelope and accepts server-constructed paths', async () => {
    const { client, calls } = fakeClient({
      rpc: (name) => ({ data: name === 'get_project_backup_protocol_v2' ? protocolV2() : {
        outcome: 'ready', operationId: OPERATION_ID,
        target: { generation: GENERATION, rev: 3, exists: true },
        expiresAt: '2030-01-01T00:00:00.000Z',
        uploads: [{ documentId: 'doc-1', path: preparedPath, sha256: SHA256, byteLength: 3 }],
      }, error: null }),
    });
    const api = await createProjectSyncApi(client, USER_ID);
    const request = {
      version: 'project-backup-write-v2' as const,
      operationId: OPERATION_ID,
      projectId: 'proj-1',
      expected: { generation: GENERATION, rev: 3, exists: true },
      explicitCreate: false,
      manifest: [{ documentId: 'doc-1', sha256: SHA256, byteLength: 3 }],
    };

    await expect(api.mutations?.beginWrite(request)).resolves.toMatchObject({ outcome: 'ready' });
    expect(calls.rpc[1]).toEqual(['begin_project_backup_write_v2', { request }]);
  });

  it('accepts projectless terminal begin replay and absent-operation cleanup terminals', async () => {
    const { client } = fakeClient({
      rpc: (name) => {
        if (name === 'get_project_backup_protocol_v2') return { data: protocolV2(), error: null };
        if (name === 'begin_project_backup_write_v2') return { data: {
          outcome: 'committed', operationId: OPERATION_ID,
          generation: GENERATION, rev: 9, exists: true,
        }, error: null };
        return { data: { outcome: 'operation_mismatch', operationId: OPERATION_ID }, error: null };
      },
    });
    const api = await createProjectSyncApi(client, USER_ID);
    const request = {
      version: 'project-backup-write-v2' as const,
      operationId: OPERATION_ID,
      projectId: 'proj-1',
      expected: null,
      explicitCreate: true,
      manifest: [],
    };

    await expect(api.mutations?.beginWrite(request)).resolves.toEqual({
      outcome: 'committed', operationId: OPERATION_ID,
      generation: GENERATION, rev: 9, exists: true,
    });
    await expect(api.mutations?.abandonWrite(OPERATION_ID)).resolves.toEqual({
      outcome: 'operation_mismatch', operationId: OPERATION_ID, paths: [],
    });
    await expect(api.mutations?.completeCleanup(OPERATION_ID)).resolves.toBe('operation_mismatch');
  });

  it('rejects a begin conflict that omits its cleanup inventory', async () => {
    const { client } = fakeClient({
      rpc: (name) => ({ data: name === 'get_project_backup_protocol_v2' ? protocolV2() : {
        outcome: 'conflict',
        operationId: OPERATION_ID,
        current: { generation: GENERATION, rev: 2, exists: true },
      }, error: null }),
    });
    const api = await createProjectSyncApi(client, USER_ID);

    await expect(api.mutations?.beginWrite({
      version: 'project-backup-write-v2',
      operationId: OPERATION_ID,
      projectId: 'proj-1',
      expected: null,
      explicitCreate: true,
      manifest: [],
    })).rejects.toMatchObject({ code: 'project_sync_invalid_response' });
  });

  it('hash-checks prepared bytes before upload and uses immutable storage options', async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const digest = await projectArchiveSha256(bytes);
    const path = `${USER_ID}/v2/proj-1/${GENERATION}/${OPERATION_ID}/doc-1/${digest}.gimpshop`;
    const { client, calls } = fakeClient();
    const api = await createProjectSyncApi(client, USER_ID);

    await api.mutations?.uploadPreparedArchive({
      documentId: 'doc-1', path, sha256: digest, byteLength: bytes.length,
    }, bytes);
    expect(calls.upload[0]).toEqual([path, bytes, { contentType: 'application/zip', upsert: false }]);

    await expect(api.mutations?.uploadPreparedArchive({
      documentId: 'doc-1', path, sha256: SHA256, byteLength: bytes.length,
    }, bytes)).rejects.toMatchObject({ code: 'project_sync_archive_mismatch' });
    expect(calls.upload).toHaveLength(1);
  });

  it('does not start an unfenced verification read after an ambiguous upload failure', async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const digest = await projectArchiveSha256(bytes);
    const path = `${USER_ID}/v2/proj-1/${GENERATION}/${OPERATION_ID}/doc-1/${digest}.gimpshop`;
    const { client, calls } = fakeClient({
      upload: () => ({ data: null, error: { message: 'already exists' } }),
      download: () => ({ data: bytes, error: null }),
    });
    const api = await createProjectSyncApi(client, USER_ID);

    await expect(api.mutations?.uploadPreparedArchive({
      documentId: 'doc-1', path, sha256: digest, byteLength: bytes.length,
    }, bytes)).rejects.toMatchObject({ code: 'project_sync_failed' });
    expect(calls.download).toEqual([]);
  });

  it('commits only the exact metadata allowlist and validates a flat success fence', async () => {
    const { client, calls } = fakeClient({
      rpc: (name) => ({ data: name === 'get_project_backup_protocol_v2' ? protocolV2() : {
        outcome: 'committed', operationId: OPERATION_ID,
        generation: GENERATION, rev: 4, exists: true,
      }, error: null }),
    });
    const api = await createProjectSyncApi(client, USER_ID);
    const row = remoteRowFromProject(sampleProject()) as ReturnType<typeof remoteRowFromProject> & { secret?: string };
    row.secret = 'never send';

    await expect(api.mutations?.commitWrite(OPERATION_ID, row)).resolves.toEqual({
      outcome: 'committed', operationId: OPERATION_ID,
      generation: GENERATION, rev: 4, exists: true,
    });
    const rpc = calls.rpc[1] as [string, { operation_id: string; metadata: Record<string, unknown> }];
    expect(rpc[0]).toBe('commit_project_backup_write_v2');
    expect(rpc[1].operation_id).toBe(OPERATION_ID);
    expect(Object.keys(rpc[1].metadata)).toEqual([
      'id', 'name', 'notes', 'colorTag', 'createdAtMs', 'updatedAtMs', 'documents',
    ]);
    expect(JSON.stringify(rpc[1].metadata)).not.toContain('secret');
  });

  it('uses the exact delete and cleanup RPC argument names', async () => {
    const cleanupPath = `${USER_ID}/proj-1/doc-1`;
    const { client, calls } = fakeClient({
      rpc: (name) => {
        if (name === 'get_project_backup_protocol_v2') return { data: protocolV2(), error: null };
        if (name === 'delete_project_backup_v2') return { data: {
          outcome: 'deleted', operationId: OPERATION_ID,
          generation: GENERATION, rev: 5, exists: false, cleanupPaths: [cleanupPath],
        }, error: null };
        if (name === 'list_project_backup_cleanup_v2') return { data: [{ operationId: OPERATION_ID, paths: [cleanupPath] }], error: null };
        return { data: { outcome: 'cleaned', operationId: OPERATION_ID }, error: null };
      },
    });
    const api = await createProjectSyncApi(client, USER_ID);
    const request = {
      version: 'project-backup-delete-v2' as const,
      operationId: OPERATION_ID,
      projectId: 'proj-1',
      expected: { generation: GENERATION, rev: 4, exists: true },
    };

    await expect(api.mutations?.deleteRemote(request)).resolves.toMatchObject({ outcome: 'deleted' });
    await expect(api.mutations?.listCleanup(12)).resolves.toEqual([{ operationId: OPERATION_ID, paths: [cleanupPath] }]);
    await expect(api.mutations?.completeCleanup(OPERATION_ID)).resolves.toBe('cleaned');
    expect(calls.rpc.slice(1)).toEqual([
      ['delete_project_backup_v2', { request }],
      ['list_project_backup_cleanup_v2', { limit: 12 }],
      ['complete_project_backup_cleanup_v2', { operation_id: OPERATION_ID }],
    ]);
  });

  it('hash-checks v2 downloads before returning bytes and retains legacy decode reads', async () => {
    const bytes = new Uint8Array([9, 8, 7]);
    const digest = await projectArchiveSha256(bytes);
    const v2Path = `${USER_ID}/v2/proj-1/${GENERATION}/${OPERATION_ID}/doc-1/${digest}.gimpshop`;
    const { client } = fakeClient({ download: () => ({ data: bytes, error: null }) });
    const api = await createProjectSyncApi(client, USER_ID);

    await expect(api.downloadDocumentArchive({
      version: 'v2', path: v2Path, sha256: digest, byteLength: bytes.length,
    })).resolves.toEqual(bytes);
    await expect(api.downloadDocumentArchive({
      version: 'v2', path: v2Path, sha256: SHA256, byteLength: bytes.length,
    })).rejects.toMatchObject({ code: 'project_sync_archive_mismatch' });
    await expect(api.downloadDocumentArchive({
      version: 'legacy', path: `${USER_ID}/proj-1/doc-1`,
    })).resolves.toEqual(bytes);
  });

  it('rejects non-owner and malformed server paths', async () => {
    const { client } = fakeClient({
      rpc: (name) => ({ data: name === 'get_project_backup_protocol_v2' ? protocolV2() : {
        outcome: 'ready', operationId: OPERATION_ID,
        target: { generation: GENERATION, rev: 3, exists: true },
        expiresAt: '2030-01-01T00:00:00.000Z',
        uploads: [{ documentId: 'doc-1', path: `other-user/v2/proj-1/${GENERATION}/${OPERATION_ID}/doc-1/${SHA256}.gimpshop`, sha256: SHA256, byteLength: 3 }],
      }, error: null }),
    });
    const api = await createProjectSyncApi(client, USER_ID);
    await expect(api.mutations?.beginWrite({
      version: 'project-backup-write-v2', operationId: OPERATION_ID, projectId: 'proj-1',
      expected: null, explicitCreate: true,
      manifest: [{ documentId: 'doc-1', sha256: SHA256, byteLength: 3 }],
    })).rejects.toMatchObject({ code: 'project_sync_invalid_response' });
  });

  it('normalizes transport failures without enabling a direct mutation fallback', async () => {
    const { client } = fakeClient({
      select: () => ({ data: null, error: { message: 'permission denied' } }),
    });
    const api = await createProjectSyncApi(client, USER_ID);
    const error = await api.listRemote().catch((reason: unknown) => reason);
    expect(error).toMatchObject({ code: 'project_sync_failed', message: 'permission denied' });
    expect(api).not.toHaveProperty('upsertRemote');
    expect(api).not.toHaveProperty('deleteRemote');
    expect(api).not.toHaveProperty('uploadDocumentArchive');
  });

  it('says a refusal in words when the service names it only in code', async () => {
    const said = async (message: string): Promise<string> => {
      const { client } = fakeClient({ select: () => ({ data: null, error: { message } }) });
      const api = await createProjectSyncApi(client, USER_ID);
      return api.listRemote().then(() => '', (reason: unknown) => (reason as Error).message);
    };
    const [full, other] = [await said('project_backup_cap_exceeded'), await said('project_backup_invalid_metadata')];
    for (const text of [full, other]) expect(text).toMatch(/^[A-Z][^_]+\.$/);
    expect(full).not.toBe(other);
  });
});

// ---------------------------------------------------------------------------
// The color-tag mirror
// ---------------------------------------------------------------------------

/**
 * A total record over this module's own `ProjectColorTag` union — the mirror of
 * the migration's CHECK constraint. It closes the direction the assignment in
 * `projectSync.ts` cannot: a tag added to the constraint (and so to the union
 * here) but never to the canonical list is a type error in this file, because the
 * key set must stay exactly the list.
 */
const CONSTRAINT_TAGS: Record<ProjectColorTag, true> = {
  blue: true,
  gray: true,
  green: true,
  orange: true,
  pink: true,
  purple: true,
  red: true,
  yellow: true,
};

describe('the project color-tag mirror', () => {
  it('covers exactly the canonical list', () => {
    expect(Object.keys(CONSTRAINT_TAGS).sort()).toEqual([...PROJECT_COLOR_TAGS].sort());
  });
});

describe('projectSync.transport', () => {
  const USER_ID = '02b2b048-11ff-4d0d-bdf8-d8d10688cf18';
  const GENERATION = '44444444-4444-4444-8444-444444444444';
  const OPERATION_ID = '55555555-5555-4555-8555-555555555555';
  const SUPABASE_URL = 'https://example.supabase.co';
  const ANON_KEY = 'anon-key-placeholder';

  const FALLBACK_UNAVAILABLE_MESSAGE = 'The cloud backup service could not be reached.';
  const OFFLINE_MESSAGE = 'This device is offline, so Cloud backup could not be reached. Reconnect, then try again.';
  const AUTH_EXPIRED_MESSAGE = 'Your sign-in expired. Sign in again to resume Cloud backup.';
  const TIMEOUT_MESSAGE = 'The Cloud backup service did not respond in time. Check your connection and try again.';

  function protocolV2() {
    return {
      protocolVersion: 2,
      legacyMutationsDenied: true,
      maxManifestItems: 64,
      maxObjectBytes: MAX_PROJECT_ARCHIVE_BYTES,
      prepareTtlSeconds: 900,
      idempotencyRetentionSeconds: 2_592_000,
    } as const;
  }

  function fakeClient(handlers: {
    select?: (columns: string) => PromiseLike<SyncResult>;
    selectEq?: (column: string, value: string) => PromiseLike<SyncResult>;
    rpc?: (name: string, args: Readonly<Record<string, unknown>> | undefined) => PromiseLike<SyncResult>;
    upload?: (path: string, body: unknown, options: unknown) => PromiseLike<SyncResult>;
    download?: (path: string) => PromiseLike<SyncResult>;
    remove?: (paths: string[]) => PromiseLike<SyncResult>;
  } = {}): SyncClient {
    const ok = (data: unknown): SyncResult => ({ data, error: null });

    return {
      from() {
        return {
          select(columns = '*'): SyncSelectBuilder {
            return {
              then(onFulfilled, onRejected) {
                const request = handlers.select ? handlers.select(columns) : Promise.resolve(ok([]));
                return Promise.resolve(request).then(onFulfilled, onRejected);
              },
              eq(column: string, value: string) {
                return handlers.selectEq ? handlers.selectEq(column, value) : Promise.resolve(ok([]));
              },
            };
          },
        };
      },
      storage: {
        from() {
          return {
            upload(path: string, body: unknown, options: unknown) {
              return handlers.upload ? handlers.upload(path, body, options) : Promise.resolve(ok({ path }));
            },
            download(path: string) {
              return handlers.download ? handlers.download(path) : Promise.resolve(ok(new Uint8Array()));
            },
            remove(paths: string[]) {
              return handlers.remove ? handlers.remove(paths) : Promise.resolve(ok(null));
            },
          };
        },
      },
      rpc(name, args) {
        if (handlers.rpc) return handlers.rpc(name, args);
        return Promise.resolve(ok(name === 'get_project_backup_protocol_v2' ? protocolV2() : null));
      },
    };
  }

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe('projectSync transport errors and read timeouts', () => {
    it('replaces raw browser transport rejections with fixed fallback copy when online', async () => {
      vi.stubGlobal('navigator', { onLine: true });
      const rawErrors = [
        new TypeError('Failed to fetch'),
        new TypeError('Load failed'),
        new TypeError('NetworkError when attempting to fetch resource.'),
      ];

      for (const raw of rawErrors) {
        const client = fakeClient({
          select: () => Promise.reject(raw),
        });
        const api = await createProjectSyncApi(client, USER_ID);
        const error = await api.listRemote().catch((reason: unknown) => reason);

        expect(error).toBeInstanceOf(HostedApiError);
        expect(error).toMatchObject({
          code: 'project_sync_unavailable',
          details: { retryable: true, stage: 'list' },
          message: FALLBACK_UNAVAILABLE_MESSAGE,
          status: 0,
        });
        expect((error as HostedApiError).message).not.toContain(raw.message);
        // Recorded as the project's lastError, this must read as "no connection" so automatic retry runs.
        expect(isNoConnectionSyncError((error as HostedApiError).message)).toBe(true);
      }
    });

    it('uses the offline copy when navigator.onLine is false', async () => {
      vi.stubGlobal('navigator', { onLine: false });
      const client = fakeClient({
        select: () => Promise.reject(new TypeError('Failed to fetch')),
      });
      const api = await createProjectSyncApi(client, USER_ID);
      const error = await api.listRemote().catch((reason: unknown) => reason);

      expect(error).toBeInstanceOf(HostedApiError);
      expect(error).toMatchObject({
        code: 'project_sync_unavailable',
        details: { retryable: true, stage: 'list' },
        message: OFFLINE_MESSAGE,
        status: 0,
      });
      expect(isNoConnectionSyncError((error as HostedApiError).message)).toBe(true);
    });

    it('maps PGRST301 and JWT expired server errors to project_sync_auth_expired', async () => {
      const expiredPayloads: unknown[] = [
        { code: 'PGRST301', message: 'JWT expired' },
        { code: 'PGRST301', message: 'invalid signature' },
        { message: 'JWT expired' },
        { message: 'Auth failed: jwt expired at boundary' },
      ];

      for (const payload of expiredPayloads) {
        const client = fakeClient({
          select: () => Promise.resolve({ data: null, error: payload }),
        });
        const api = await createProjectSyncApi(client, USER_ID);
        const error = await api.listRemote().catch((reason: unknown) => reason);

        expect(error).toBeInstanceOf(HostedApiError);
        expect(error).toMatchObject({
          code: 'project_sync_auth_expired',
          details: { stage: 'list' },
          message: AUTH_EXPIRED_MESSAGE,
        });
      }
    });

    it('leaves unrelated server error messages unchanged', async () => {
      const client = fakeClient({
        select: () => Promise.resolve({ data: null, error: { code: '42501', message: 'permission denied' } }),
      });
      const api = await createProjectSyncApi(client, USER_ID);
      const error = await api.listRemote().catch((reason: unknown) => reason);

      expect(error).toBeInstanceOf(HostedApiError);
      expect(error).toMatchObject({
        code: 'project_sync_failed',
        details: { retryable: true, stage: 'list' },
        message: 'permission denied',
        status: 502,
      });
      expect(isNoConnectionSyncError((error as HostedApiError).message)).toBe(false);
    });

    it('times out a hung fetchRemote after 20 s and clears timers on settlement', async () => {
      vi.useFakeTimers();
      let rejectLate = null as ((reason: unknown) => void) | null;
      const client = fakeClient({
        selectEq: () => new Promise<SyncResult>((_resolve, reject) => {
          rejectLate = reject;
        }),
      });
      const api = await createProjectSyncApi(client, USER_ID);

      let settled = false;
      const outcome = api.fetchRemote('proj-1').catch((reason: unknown) => {
        settled = true;
        return reason;
      });

      await vi.advanceTimersByTimeAsync(19_999);
      expect(settled).toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      expect(settled).toBe(true);
      const error = await outcome;
      expect(error).toBeInstanceOf(HostedApiError);
      expect(error).toMatchObject({
        code: 'project_sync_timeout',
        details: { retryable: true, stage: 'fetch' },
        message: TIMEOUT_MESSAGE,
        status: 0,
      });
      expect(isNoConnectionSyncError((error as HostedApiError).message)).toBe(true);
      expect(vi.getTimerCount()).toBe(0);

      // Late rejection from the abandoned request must not trigger an unhandled rejection.
      rejectLate?.(new TypeError('Failed to fetch'));
      await Promise.resolve();
    });

    it('times out a hung listRemote after 20 s and clears its timer on fast settlement', async () => {
      vi.useFakeTimers();
      const fastClient = fakeClient({
        select: () => Promise.resolve({ data: [], error: null }),
      });
      const fastApi = await createProjectSyncApi(fastClient, USER_ID);
      await expect(fastApi.listRemote()).resolves.toEqual([]);
      expect(vi.getTimerCount()).toBe(0);

      const hungClient = fakeClient({
        select: () => new Promise<SyncResult>(() => {}),
      });
      const hungApi = await createProjectSyncApi(hungClient, USER_ID);
      let settled = false;
      const outcome = hungApi.listRemote().catch((reason: unknown) => {
        settled = true;
        return reason;
      });

      await vi.advanceTimersByTimeAsync(20_000);
      expect(settled).toBe(true);
      const error = await outcome;
      expect(error).toBeInstanceOf(HostedApiError);
      expect(error).toMatchObject({
        code: 'project_sync_timeout',
        details: { retryable: true, stage: 'list' },
        message: TIMEOUT_MESSAGE,
        status: 0,
      });
      expect(vi.getTimerCount()).toBe(0);
    });

    it('does not time out download, upload, or protocol requests at 20 s', async () => {
      vi.useFakeTimers();
      const bytes = new Uint8Array([1, 2, 3]);
      const digest = await projectArchiveSha256(bytes);
      const v2Path = `${USER_ID}/v2/proj-1/${GENERATION}/${OPERATION_ID}/doc-1/${digest}.gimpshop`;

      const client = fakeClient({
        download: () => new Promise<SyncResult>(() => {}),
        upload: () => new Promise<SyncResult>(() => {}),
      });
      const api = await createProjectSyncApi(client, USER_ID);

      let downloadSettled = false;
      void api.downloadDocumentArchive({
        version: 'legacy',
        path: `${USER_ID}/proj-1/doc-1`,
      }).then(
        () => { downloadSettled = true; },
        () => { downloadSettled = true; },
      );

      let uploadSettled = false;
      void api.mutations?.uploadPreparedArchive(
        { documentId: 'doc-1', path: v2Path, sha256: digest, byteLength: bytes.length },
        bytes,
      ).then(
        () => { uploadSettled = true; },
        () => { uploadSettled = true; },
      );

      const hungProtocolClient = fakeClient({
        rpc: () => new Promise<SyncResult>(() => {}),
      });
      let protocolSettled = false;
      void createProjectSyncApi(hungProtocolClient, USER_ID).then(
        () => { protocolSettled = true; },
        () => { protocolSettled = true; },
      );

      await vi.advanceTimersByTimeAsync(60_000);
      expect(downloadSettled).toBe(false);
      expect(uploadSettled).toBe(false);
      expect(protocolSettled).toBe(false);
    });
  });

  function protocolResponse(): Response {
    return new Response(JSON.stringify(protocolV2()), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  function makeRealSupabaseSyncClient(customFetch: typeof fetch): SyncClient {
    const client = createClient(SUPABASE_URL, ANON_KEY, {
      auth: {
        autoRefreshToken: false,
        detectSessionInUrl: false,
        persistSession: false,
      },
      global: {
        fetch: customFetch,
      },
    });
    return asSyncClient(client);
  }

  describe('real @supabase/supabase-js resolved transport error envelopes', () => {
    it('normalizes PostgREST RPC fetch rejections without leaking raw browser text', async () => {
      vi.stubGlobal('navigator', { onLine: true });
      const rawErrors = [
        new TypeError('Failed to fetch'),
        new TypeError('Load failed'),
        new TypeError('NetworkError when attempting to fetch resource.'),
      ];

      for (const raw of rawErrors) {
        let calls = 0;
        const customFetch: typeof fetch = async () => {
          calls += 1;
          if (calls === 1) return protocolResponse();
          throw raw;
        };
        const api = await createProjectSyncApi(makeRealSupabaseSyncClient(customFetch), USER_ID);
        const error = await api.mutations!.listCleanup().catch((reason: unknown) => reason);

        expect(error).toBeInstanceOf(HostedApiError);
        expect(error).toMatchObject({
          code: 'project_sync_unavailable',
          details: { retryable: true, stage: 'list-cleanup' },
          message: FALLBACK_UNAVAILABLE_MESSAGE,
          status: 0,
        });
        expect((error as HostedApiError).message).not.toContain(raw.message);
        // Recorded as the project's lastError, this must read as "no connection" so automatic retry runs.
        expect(isNoConnectionSyncError((error as HostedApiError).message)).toBe(true);
      }
    });

    it('normalizes PostgREST select() and fetchRemote() rejections to offline copy when offline', async () => {
      vi.useFakeTimers();
      vi.stubGlobal('navigator', { onLine: false });

      const makeOfflineApi = async () => {
        let calls = 0;
        const customFetch: typeof fetch = async () => {
          calls += 1;
          if (calls === 1) return protocolResponse();
          throw new TypeError('Failed to fetch');
        };
        return createProjectSyncApi(makeRealSupabaseSyncClient(customFetch), USER_ID);
      };

      const listApi = await makeOfflineApi();
      const listPending = listApi.listRemote().catch((reason: unknown) => reason);
      // postgrest-js retries GET 3 times (1s + 2s + 4s = 7s) before resolving status: 0.
      await vi.advanceTimersByTimeAsync(10_000);
      const listError = await listPending;

      expect(listError).toBeInstanceOf(HostedApiError);
      expect(listError).toMatchObject({
        code: 'project_sync_unavailable',
        details: { retryable: true, stage: 'list' },
        message: OFFLINE_MESSAGE,
        status: 0,
      });
      expect(vi.getTimerCount()).toBe(0);

      const fetchApi = await makeOfflineApi();
      const fetchPending = fetchApi.fetchRemote('proj-1').catch((reason: unknown) => reason);
      await vi.advanceTimersByTimeAsync(10_000);
      const fetchError = await fetchPending;

      expect(fetchError).toBeInstanceOf(HostedApiError);
      expect(fetchError).toMatchObject({
        code: 'project_sync_unavailable',
        details: { retryable: true, stage: 'fetch' },
        message: OFFLINE_MESSAGE,
        status: 0,
      });
      expect(vi.getTimerCount()).toBe(0);
    });

    it('normalizes Storage download(), upload(), and remove() fetch rejections online and offline', async () => {
      const bytes = new Uint8Array([1, 2, 3]);
      const digest = await projectArchiveSha256(bytes);
      const v2Path = `${USER_ID}/v2/proj-1/${GENERATION}/${OPERATION_ID}/doc-1/${digest}.gimpshop`;

      const makeFailingApi = async (raw: Error) => {
        let calls = 0;
        const customFetch: typeof fetch = async () => {
          calls += 1;
          if (calls === 1) return protocolResponse();
          throw raw;
        };
        return createProjectSyncApi(makeRealSupabaseSyncClient(customFetch), USER_ID);
      };

      vi.stubGlobal('navigator', { onLine: true });
      const downloadApi = await makeFailingApi(new TypeError('Failed to fetch'));
      const downloadError = await downloadApi.downloadDocumentArchive({
        version: 'legacy',
        path: `${USER_ID}/proj-1/doc-1`,
      }).catch((reason: unknown) => reason);
      expect(downloadError).toBeInstanceOf(HostedApiError);
      expect(downloadError).toMatchObject({
        code: 'project_sync_unavailable',
        details: { retryable: true, stage: 'download' },
        message: FALLBACK_UNAVAILABLE_MESSAGE,
        status: 0,
      });
      expect(isNoConnectionSyncError((downloadError as HostedApiError).message)).toBe(true);

      vi.stubGlobal('navigator', { onLine: false });
      const uploadApi = await makeFailingApi(new TypeError('Load failed'));
      const uploadError = await uploadApi.mutations!.uploadPreparedArchive(
        { documentId: 'doc-1', path: v2Path, sha256: digest, byteLength: bytes.length },
        bytes,
      ).catch((reason: unknown) => reason);
      expect(uploadError).toBeInstanceOf(HostedApiError);
      expect(uploadError).toMatchObject({
        code: 'project_sync_unavailable',
        details: { retryable: true, stage: 'upload' },
        message: OFFLINE_MESSAGE,
        status: 0,
      });
      expect(isNoConnectionSyncError((uploadError as HostedApiError).message)).toBe(true);

      const removeApi = await makeFailingApi(new TypeError('NetworkError when attempting to fetch resource.'));
      const removeError = await removeApi.mutations!.removeCleanupObjects([v2Path])
        .catch((reason: unknown) => reason);
      expect(removeError).toBeInstanceOf(HostedApiError);
      expect(removeError).toMatchObject({
        code: 'project_sync_unavailable',
        details: { retryable: true, stage: 'remove-cleanup' },
        message: OFFLINE_MESSAGE,
        status: 0,
      });
      expect(isNoConnectionSyncError((removeError as HostedApiError).message)).toBe(true);
    });

    it('keeps real PostgREST and Storage HTTP error responses mapped to auth-expired or project_sync_failed', async () => {
      vi.stubGlobal('navigator', { onLine: false });

      const makeResponseApi = async (response: Response) => {
        let calls = 0;
        const customFetch: typeof fetch = async () => {
          calls += 1;
          if (calls === 1) return protocolResponse();
          return response;
        };
        return createProjectSyncApi(makeRealSupabaseSyncClient(customFetch), USER_ID);
      };

      const pgAuthApi = await makeResponseApi(new Response(
        JSON.stringify({ code: 'PGRST301', message: 'JWT expired', details: null, hint: null }),
        { status: 401, headers: { 'Content-Type': 'application/json' } },
      ));
      const pgAuthError = await pgAuthApi.mutations!.listCleanup().catch((reason: unknown) => reason);
      expect(pgAuthError).toMatchObject({
        code: 'project_sync_auth_expired',
        details: { retryable: false, stage: 'list-cleanup' },
        message: AUTH_EXPIRED_MESSAGE,
        status: 401,
      });

      const pgServerApi = await makeResponseApi(new Response(
        JSON.stringify({ code: '42501', message: 'permission denied', details: null, hint: null }),
        { status: 403, headers: { 'Content-Type': 'application/json' } },
      ));
      const pgServerError = await pgServerApi.mutations!.listCleanup().catch((reason: unknown) => reason);
      expect(pgServerError).toMatchObject({
        code: 'project_sync_failed',
        details: { retryable: true, stage: 'list-cleanup' },
        message: 'permission denied',
        status: 502,
      });

      const storageAuthApi = await makeResponseApi(new Response(
        JSON.stringify({ statusCode: '403', error: 'Unauthorized', message: 'JWT expired' }),
        { status: 401, headers: { 'Content-Type': 'application/json' } },
      ));
      const storageAuthError = await storageAuthApi.downloadDocumentArchive({
        version: 'legacy',
        path: `${USER_ID}/proj-1/doc-1`,
      }).catch((reason: unknown) => reason);
      expect(storageAuthError).toMatchObject({
        code: 'project_sync_auth_expired',
        details: { retryable: false, stage: 'download' },
        message: AUTH_EXPIRED_MESSAGE,
        status: 401,
      });

      const storageNotFoundApi = await makeResponseApi(new Response(
        JSON.stringify({ statusCode: '404', error: 'not_found', message: 'Object not found' }),
        { status: 404, headers: { 'Content-Type': 'application/json' } },
      ));
      const storageNotFoundError = await storageNotFoundApi.downloadDocumentArchive({
        version: 'legacy',
        path: `${USER_ID}/proj-1/doc-1`,
      }).catch((reason: unknown) => reason);
      expect(storageNotFoundError).toMatchObject({
        code: 'project_sync_failed',
        details: { retryable: true, stage: 'download' },
        message: 'Object not found',
        status: 502,
      });
    });
  });
});
