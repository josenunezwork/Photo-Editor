import { createClient } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  MAX_PROJECT_ARCHIVE_BYTES,
  asSyncClient,
  createProjectSyncApi,
  projectArchiveSha256,
  type SyncClient,
  type SyncResult,
  type SyncSelectBuilder,
} from '@/lib/hosted/projectSync';
import { HostedApiError } from '@/lib/hosted/types';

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
