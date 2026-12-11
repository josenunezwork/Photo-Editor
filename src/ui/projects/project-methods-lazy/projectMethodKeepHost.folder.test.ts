import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { methodJobTestSetup } from '@/lib/automation/project/jobs/projectMethodTestFixtures';
import { readProjectMethodPlan } from '@/lib/automation/project/jobs/projectMethodPlan';
import type { DesktopErrorCode } from '@/lib/platform/host/desktopBridgeContract';
import { installPlatformHost, webPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import * as fsAccess from '@/lib/platform/fsAccess';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { ProjectMethodKeepWork, ProjectMethodKeepWorkResult } from './projectMethodKeep.worker';
import { createProjectMethodKeepPool, projectMethodKeepWorkingBytes } from './projectMethodKeepPool';
import { projectMethodKeepPorts } from './projectMethodKeepHost';

// Background Keep of a desktop folder-linked photo: the window thread reads the folder File (a worker has no
// platform host) only when the pool posts that photo, and a refused read leaves the photo on the editor path.
const GRANT = 'a'.repeat(32);
const PATH = 'shoots/day 1/photo.png';

class FakeWorker {
  readonly postMessage = vi.fn<(request: ProjectMethodKeepWork) => void>();
  readonly terminate = vi.fn();
  onmessage: ((event: { data: ProjectMethodKeepWorkResult | null }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  reply(data: ProjectMethodKeepWorkResult | null) { this.onmessage?.({ data }); }
}
const workers: FakeWorker[] = [];
const poolCalls = vi.hoisted(() => ({ readers: [] as unknown[] }));
vi.mock('./projectMethodKeepPool', async importOriginal => {
  const actual = await importOriginal<typeof import('./projectMethodKeepPool')>();
  return {
    ...actual,
    createProjectMethodKeepPool(...args: Parameters<typeof actual.createProjectMethodKeepPool>) {
      poolCalls.readers.push(args[6]);
      const makeWorker = () => { const worker = new FakeWorker(); workers.push(worker); return worker as unknown as Worker; };
      return actual.createProjectMethodKeepPool(args[0], args[1], args[2], makeWorker, args[4], args[5], args[6]);
    },
  };
});

function fakeFolders(reply: { bytes?: Uint8Array; code?: DesktopErrorCode }) {
  const reads: { grantId: string; path: string }[] = [];
  const other = vi.fn(async () => ({ ok: false as const, code: 'failed' as const }));
  const folders = {
    read: async (request: { grantId: string; path: string }) => {
      reads.push(request);
      return reply.code ? { ok: false as const, code: reply.code } : { ok: true as const, value: reply.bytes!.slice() };
    },
    grants: async () => ({ ok: true as const, value: [{ id: GRANT, name: 'Shoots' }] }),
    pick: other, entries: other, write: other, reveal: other, watch: other, unwatch: other, forget: other, onChanged: () => () => {},
  } as unknown as PlatformFoldersSection;
  installPlatformHost({ ...webPlatformHost, folders });
  return { reads, other };
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0));
beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('Worker', class {});
  vi.stubGlobal('OffscreenCanvas', class {});
  useLibraryStore.setState({ syncAuthorityReady: true, syncAuthorityAccountId: null, syncAuthorityByProjectId: {} });
  workers.length = 0;
  poolCalls.readers.length = 0;
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); installPlatformHost(webPlatformHost); });

async function prepareFor(source: 'folder' | 'handle') {
  const s = await methodJobTestSetup(undefined, source === 'folder' ? 'folder' : true);
  const job = (await s.database.loadItemWithJob('method-job', 0)).job!;
  const plan = await readProjectMethodPlan(job.plan);
  const permission = vi.spyOn(fsAccess, 'ensureReadPermission');
  const ports = projectMethodKeepPorts({} as CanvasActions);
  const prepared = ports.prepareKeep!('method-job', [0, 1, 2], s.project, plan);
  return { s, prepared, permission };
}
const posted = () => workers.flatMap(worker => worker.postMessage.mock.calls.map(([request]) => request));

it('posts a folder photo with its folder bytes and posts handle and tile photos exactly as before', async () => {
  const bytes = new Uint8Array([9, 8, 7, 6, 5]);
  const folders = fakeFolders({ bytes });
  const { s, prepared, permission } = await prepareFor('folder');
  expect(prepared).not.toBeNull();
  await flush();
  const requests = posted();
  const folder = requests.find(request => request.ordinal === 0)!;
  expect(folder.sourceFolder).toBe(true);
  expect(folder.sourceHandle).toBeUndefined();
  expect([...new Uint8Array(await folder.sourceFile!.arrayBuffer())]).toEqual([...bytes]);
  expect(folders.reads).toEqual([{ grantId: GRANT, path: PATH }]);
  for (const tile of requests.filter(request => request.ordinal !== 0)) {
    expect(Object.keys(tile).sort()).toEqual(['jobId', 'ordinal', 'target', 'title', 'workingBytes']);
    expect(tile.target.headTileDocumentId).toBe(s.project.documents[tile.ordinal]!.source.kind === 'snapshot' ? `head-${tile.ordinal}` : null);
  }
  expect(folders.other).not.toHaveBeenCalled();
  expect(permission).not.toHaveBeenCalled();
  prepared!.dispose();
});

it('gives the folder reader to the pool only when a folder photo is in the batch', async () => {
  fakeFolders({ bytes: new Uint8Array([1]) });
  const handle = await prepareFor('handle');
  await flush();
  expect(poolCalls.readers).toEqual([undefined]);
  const request = posted().find(item => item.ordinal === 0)!;
  expect(request.sourceHandle).toBeDefined();
  expect('sourceFolder' in request || 'sourceFile' in request).toBe(false);
  handle.prepared!.dispose();
});

it.each(['denied', 'not-found', 'unavailable'] as const)('leaves a folder photo on the editor path when the read is %s, without a prompt', async code => {
  const folders = fakeFolders({ code });
  const { prepared, permission } = await prepareFor('folder');
  const next = prepared!.takeNext(new Set([0]));
  await flush();
  expect(posted().some(request => request.ordinal === 0)).toBe(false);
  expect(await next).toEqual({ index: 0, result: null });
  expect(folders.reads).toHaveLength(1);
  expect(permission).not.toHaveBeenCalled();
  prepared!.dispose();
});

it('falls back on the web, where there is no folders section', async () => {
  installPlatformHost(webPlatformHost);
  const { prepared } = await prepareFor('folder');
  const next = prepared!.takeNext(new Set([0]));
  await flush();
  expect(posted().some(request => request.ordinal === 0)).toBe(false);
  expect(await next).toEqual({ index: 0, result: null });
  prepared!.dispose();
});

it('reads each folder file only when the pool posts that photo', async () => {
  const work = [0, 1, 2].map((ordinal): ProjectMethodKeepWork => ({ jobId: 'job', ordinal, title: 'Photo', sourceFolder: true,
    workingBytes: projectMethodKeepWorkingBytes(1_000_000),
    target: { documentRefId: `photo-${ordinal}`, headTileDocumentId: null, revisionAtAdd: null, versionCount: 0, sourceJson: '{}' } }));
  const reads: number[] = [];
  const readSourceFile = vi.fn(async (request: ProjectMethodKeepWork) => { reads.push(request.ordinal); return new File([new Uint8Array([request.ordinal])], 'p.png'); });
  // The module mock swaps in a FakeWorker; one worker slot serves all three photos.
  const pool = createProjectMethodKeepPool(work, { workers: 1, window: 3, budget: Infinity }, undefined,
    undefined, undefined, undefined, readSourceFile);
  await flush();
  const [worker] = workers as [FakeWorker];
  // One worker: the second and third files are not read while the first photo is still being prepared.
  expect(reads).toEqual([0]);
  expect(worker.postMessage).toHaveBeenCalledTimes(1);
  worker.reply(null);
  await flush();
  expect(reads).toEqual([0, 1]);
  worker.reply(null);
  await flush();
  expect(reads).toEqual([0, 1, 2]);
  expect(worker.postMessage.mock.calls.map(([request]) => [request.ordinal, request.sourceFile?.size])).toEqual([[0, 1], [1, 1], [2, 1]]);
  pool.dispose();
});
