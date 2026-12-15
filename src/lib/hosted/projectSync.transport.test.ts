import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  MAX_PROJECT_ARCHIVE_BYTES,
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
