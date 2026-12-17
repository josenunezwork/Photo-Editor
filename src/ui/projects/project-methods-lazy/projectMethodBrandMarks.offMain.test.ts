import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assembleBrandMarkSetFromSummaries,
  summarizePhotoForBrandMarks,
  type BrandMarkPhotoSummary,
  type BrandMarkRaster,
} from '@/lib/marketplace/brandMarks';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { clearLearnedBrandMarkCache, learnProjectBrandMarks } from './projectMethodBrandMarks';
import type { ProjectBrandMarkReply, ProjectBrandMarkTask } from './projectMethodBrandMarks.worker';
import type { ProjectMethodSourceReader } from './projectMethodFlow';

const shared = vi.hoisted(() => ({
  rasters: new Map<string, { width: number; height: number; rgba: Uint8Array }>(),
  prepared: new Map<string, unknown>(),
  delays: new Map<string, number>(),
  inWorker: false,
  decodes: { main: 0, worker: 0 },
}));

vi.mock('@/lib/library/projectPhotoBrandRaster', () => ({
  decodeProjectPhotoForBrandMarks: async (ref: Pick<LibraryDocumentRef, 'source'>) => {
    if (shared.inWorker) shared.decodes.worker++;
    else shared.decodes.main++;
    const id = ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : '';
    await new Promise(resolve => setTimeout(resolve, shared.delays.get(id) ?? 0));
    const raster = shared.rasters.get(id);
    return raster ? { ...raster, rgba: raster.rgba.slice() } : null;
  },
}));
vi.mock('@/lib/library/projectPhotoPrepStore', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/library/projectPhotoPrepStore')>(),
  readValidPhotoPreps: async () => shared.prepared,
}));

function cornerPhoto(edge: number, variant: number): BrandMarkRaster {
  const rgba = new Uint8Array(edge * edge * 4).fill(255);
  const prodW = Math.round(edge * (0.28 + (variant % 4) * 0.05));
  const prodH = Math.round(edge * (0.48 - (variant % 3) * 0.04));
  const x0 = Math.round((edge - prodW) / 2);
  const y0 = Math.round((edge - prodH) / 2);
  for (let y = y0; y < y0 + prodH; y++) {
    for (let x = x0; x < x0 + prodW; x++) {
      const p = (y * edge + x) * 4;
      rgba[p] = 50 + ((variant * 47) % 130);
      rgba[p + 1] = 60 + ((variant * 83) % 120);
      rgba[p + 2] = 70 + ((variant * 113) % 110);
    }
  }
  // The same striped badge in the bottom-right corner of every photo.
  const bx0 = Math.round(edge * 0.74);
  const by0 = Math.round(edge * 0.87);
  const bw = Math.round(edge * 0.22);
  const bh = Math.round(edge * 0.09);
  for (let y = by0; y < by0 + bh; y++) {
    for (let x = bx0; x < bx0 + bw; x++) {
      const lx = x - bx0;
      const ly = y - by0;
      if (!(lx < 2 || lx >= bw - 2 || ly < 2 || ly >= bh - 2) && !(ly >= 4 && ly < bh - 4 && lx % 6 < 3)) continue;
      const p = (y * edge + x) * 4;
      rgba[p] = 20;
      rgba[p + 1] = 45;
      rgba[p + 2] = 115;
    }
  }
  return { width: edge, height: edge, rgba };
}

/** Runs the real worker module in this thread, the way a browser would run it beside the page. */
function installInProcessWorker() {
  const workers: { terminated: boolean; tasks: string[] }[] = [];
  class InProcessWorker {
    onmessage: ((event: MessageEvent<ProjectBrandMarkReply>) => void) | null = null;
    onerror: ((event: ErrorEvent) => void) | null = null;
    onmessageerror: (() => void) | null = null;
    private readonly record = { terminated: false, tasks: [] as string[] };
    private readonly ready: Promise<(event: { data: ProjectBrandMarkTask }) => void>;
    constructor() {
      workers.push(this.record);
      const scope = globalThis as unknown as { onmessage?: unknown; postMessage?: unknown };
      this.ready = (async () => {
        vi.resetModules();
        scope.postMessage = (reply: ProjectBrandMarkReply) => {
          if (!this.record.terminated) this.onmessage?.(new MessageEvent('message', { data: structuredClone(reply) }));
        };
        await import('./projectMethodBrandMarks.worker');
        const handler = scope.onmessage as (event: { data: ProjectBrandMarkTask }) => void;
        delete scope.onmessage;
        return handler;
      })();
    }
    postMessage(task: ProjectBrandMarkTask, transfer: Transferable[] = []) {
      this.record.tasks.push(task.kind);
      const data = structuredClone(task, { transfer });
      void this.ready.then(handler => {
        if (this.record.terminated) return;
        shared.inWorker = true;
        try {
          handler({ data });
        } finally {
          shared.inWorker = false;
        }
      });
    }
    terminate() {
      this.record.terminated = true;
    }
  }
  vi.stubGlobal('window', {});
  vi.stubGlobal('OffscreenCanvas', class {});
  vi.stubGlobal('Worker', InProcessWorker);
  return workers;
}

function project(count: number): LibraryProject {
  return {
    id: 'off-main', name: 'Off main', createdAt: 1, updatedAt: 1,
    documents: Array.from({ length: count }, (_, i) => ({
      id: `doc-${i}`, title: `Photo ${i}`, width: 320, height: 320, layerCount: 1,
      thumbnail: null, addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `tile-${i}` },
    })),
  };
}

beforeEach(() => {
  clearLearnedBrandMarkCache();
  shared.rasters.clear();
  shared.prepared.clear();
  shared.delays.clear();
  shared.decodes.main = shared.decodes.worker = 0;
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('brand-mark learning off the main thread', () => {
  it('decodes every unprepared photo in the worker and returns the byte-equal set the page would learn', async () => {
    const count = 12;
    const photos = Array.from({ length: count }, (_, i) => cornerPhoto(320, i));
    photos.forEach((photo, i) => {
      if (i !== 7) shared.rasters.set(`tile-${i}`, photo);
      // Later photos decode first, so arrival order differs from project order.
      shared.delays.set(`tile-${i}`, (count - i) * 3);
    });
    const preparedSummaries = new Map<number, BrandMarkPhotoSummary>([2, 5].map(i => [i, summarizePhotoForBrandMarks(photos[i]!)]));
    for (const [i, brandSummary] of preparedSummaries) shared.prepared.set(`doc-${i}`, { brandSummary });
    const readSource = vi.fn<ProjectMethodSourceReader>(async (_project, id) => ({
      ...photos[Number(id.slice(4))]!, identity: id, revision: '1', decoder: 'test', orientation: 1, profile: 'srgb',
    }));

    const expected = assembleBrandMarkSetFromSummaries(photos.map((photo, i) => preparedSummaries.get(i) ?? summarizePhotoForBrandMarks(photo)));
    expect(expected.templates.length).toBeGreaterThan(0);

    const onPage = await learnProjectBrandMarks(project(count), readSource, undefined, 'on-page');
    expect(shared.decodes).toEqual({ main: count - 2, worker: 0 });

    shared.decodes.main = 0;
    readSource.mockClear();
    const workers = installInProcessWorker();
    const offMain = await learnProjectBrandMarks(project(count), readSource, undefined, 'off-main');

    expect(JSON.stringify(onPage)).toBe(JSON.stringify(expected));
    expect(JSON.stringify(offMain)).toBe(JSON.stringify(expected));
    // Ten photos had no prepared summary; the worker decoded all ten and the page none.
    expect(shared.decodes).toEqual({ main: 0, worker: count - 2 });
    // The photo the worker could not read falls back to the page's full read, as before.
    expect(readSource).toHaveBeenCalledOnce();
    expect(readSource.mock.calls[0]![1]).toBe('doc-7');
    expect(workers).toHaveLength(1);
    expect(workers[0]!.tasks.filter(kind => kind === 'add-ref')).toHaveLength(count - 2);
    expect(workers[0]!.tasks.filter(kind => kind === 'add-summary')).toHaveLength(2);
    expect(workers[0]!.terminated).toBe(true);
  });

  it('stops the worker and rejects when learning is cancelled mid-decode', async () => {
    const count = 8;
    for (let i = 0; i < count; i++) {
      shared.rasters.set(`tile-${i}`, cornerPhoto(320, i));
      shared.delays.set(`tile-${i}`, 50);
    }
    const workers = installInProcessWorker();
    const controller = new AbortController();
    const learning = learnProjectBrandMarks(project(count), undefined, controller.signal, 'cancel');
    await vi.waitFor(() => expect(shared.decodes.worker).toBeGreaterThan(0));
    controller.abort();
    await expect(learning).rejects.toMatchObject({ name: 'AbortError' });
    expect(workers[0]!.terminated).toBe(true);
    expect(workers[0]!.tasks).not.toContain('finish');
    expect(shared.decodes.main).toBe(0);
  });
});
