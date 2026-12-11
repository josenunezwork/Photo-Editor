import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { createBrandMarkLearner, type BrandMarkRaster } from '@/lib/automation/generalImage/methodBrandMarks';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { writeProjectPhotoPrep } from '@/lib/library/projectPhotoPrepStore';
import { summarizePhotoForBrandMarks } from '@/lib/marketplace/brandMarks';
import type { LibraryProject } from '@/lib/library/types';
import { clearLearnedBrandMarkCache, learnProjectBrandMarks } from './projectMethodBrandMarks';
import type { ProjectBrandMarkReply, ProjectBrandMarkTask } from './projectMethodBrandMarks.worker';

const EDGE = 320;

function cornerPhoto(width: number, height: number, productVariant: number): BrandMarkRaster {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = 255;
    rgba[i + 1] = 255;
    rgba[i + 2] = 255;
    rgba[i + 3] = 255;
  }
  // Distinct centered product silhouettes across variants so the learner sees distinct witnesses.
  const prodW = Math.round(width * (0.28 + (productVariant % 4) * 0.05));
  const prodH = Math.round(height * (0.48 - (productVariant % 3) * 0.04));
  const px0 = Math.round((width - prodW) / 2);
  const py0 = Math.round((height - prodH) / 2);
  const cr = 50 + ((productVariant * 47) % 130);
  const cg = 60 + ((productVariant * 83) % 120);
  const cb = 70 + ((productVariant * 113) % 110);
  for (let y = py0; y < py0 + prodH; y++) {
    for (let x = px0; x < px0 + prodW; x++) {
      const p = (y * width + x) * 4;
      rgba[p] = cr;
      rgba[p + 1] = cg;
      rgba[p + 2] = cb;
    }
  }
  // Repeating bottom-right corner badge with high-contrast bar + stripe structure.
  const bx0 = Math.round(width * 0.74);
  const by0 = Math.round(height * 0.87);
  const bw = Math.round(width * 0.22);
  const bh = Math.round(height * 0.09);
  for (let y = by0; y < by0 + bh; y++) {
    for (let x = bx0; x < bx0 + bw; x++) {
      const lx = x - bx0;
      const ly = y - by0;
      const isBorder = lx < 2 || lx >= bw - 2 || ly < 2 || ly >= bh - 2;
      const isStripe = ly >= 4 && ly < bh - 4 && (lx % 6 < 3);
      if (!isBorder && !isStripe) continue;
      const p = (y * width + x) * 4;
      rgba[p] = 20;
      rgba[p + 1] = 45;
      rgba[p + 2] = 115;
    }
  }
  rgba[0] = productVariant % 256;
  return { width, height, rgba };
}
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

function setup(count: number, waitForRead: (index: number) => Promise<void> = async () => {}) {
  const photos = Array.from({ length: count }, (_, index) => cornerPhoto(EDGE, EDGE, index));
  const files = photos.map((_, index) => new File([String(index)], String(index)));
  const reads: number[] = [];
  const completions: number[] = [];
  let inFlight = 0;
  let peakReads = 0;
  const handles = files.map((file, index) => ({
    queryPermission: vi.fn<() => Promise<PermissionState>>().mockResolvedValue('granted'),
    getFile: vi.fn(async () => {
      reads.push(index);
      peakReads = Math.max(peakReads, ++inFlight);
      try {
        await waitForRead(index);
        completions.push(index);
        return file;
      } finally {
        inFlight--;
      }
    }),
  }));
  const project: LibraryProject = {
    id: 'handle-speed', name: 'Handle speed', createdAt: 1, updatedAt: 1,
    documents: handles.map((handle, index) => ({
      id: String(index), title: String(index), width: EDGE, height: EDGE, addedAt: 1, layerCount: 1,
      thumbnail: null, source: { kind: 'handle', handle: handle as unknown as FileSystemFileHandle },
    })),
  };

  const decode = vi.fn(async (file: File) => ({
    width: EDGE, height: EDGE, index: Number(file.name), close() {},
  }));
  vi.stubGlobal('createImageBitmap', decode);
  vi.stubGlobal('OffscreenCanvas', class {
    getContext() {
      let index = -1;
      return {
        drawImage(bitmap: { index: number }) { index = bitmap.index; },
        getImageData() { return { data: photos[index]!.rgba.slice() }; },
      };
    }
  });
  return { project, photos, files, handles, reads, completions, decode, peakReads: () => peakReads };
}

afterEach(() => {
  clearLearnedBrandMarkCache();
  vi.unstubAllGlobals();
});

describe('project brand-mark input scheduling', () => {
  it('hashes 40 handles in parallel and decodes the same Files with one getFile per photo', async () => {
    const { project, reads, decode, peakReads } = setup(40);
    const cold = await learnProjectBrandMarks(project);

    expect(cold.photos).toBe(40);
    expect(reads).toHaveLength(40);
    expect(new Set(reads).size).toBe(40);
    expect(peakReads()).toBeGreaterThan(1);
    expect(peakReads()).toBeLessThanOrEqual(8);
    expect(decode).toHaveBeenCalledTimes(40);

    const warm = await learnProjectBrandMarks({ ...project, documents: [...project.documents].reverse() });
    expect(warm).toBe(cold);
    expect(reads).toHaveLength(80);
    expect(decode).toHaveBeenCalledTimes(40);
  });

  it.each([{ docs: 40, cap: 40 }, { docs: 300, cap: 256 }])(
    'matches the serial learner on $cap of $docs photos', async ({ docs, cap }) => {
      const { project, photos, reads, decode } = setup(docs);
      const serial = createBrandMarkLearner();
      for (const raster of photos.slice(0, cap)) serial.add(raster);

      const result = await learnProjectBrandMarks(project);
      const expected = serial.finish();
      expect(result).toEqual(expected);
      expect(JSON.stringify(result)).toBe(JSON.stringify(expected));
      expect(result.templates.length).toBeGreaterThan(0);
      expect(result.photos).toBe(cap);
      expect(reads).toHaveLength(cap);
      expect(decode).toHaveBeenCalledTimes(cap);
    },
  );

  it('keeps four photos in flight in the worker, never decodes on the page, and adds them in project order', async () => {
    const { project, photos, files, decode } = setup(8);
    const firstGate = deferred();
    const arrivals: number[] = [];
    const learner = createBrandMarkLearner();
    let expected: ReturnType<typeof learner.finish> | undefined;
    vi.stubGlobal('window', {});
    vi.stubGlobal('Worker', class {
      onmessage: ((event: MessageEvent<ProjectBrandMarkReply>) => void) | null = null;
      private queue = Promise.resolve();
      terminate() {}
      postMessage(task: ProjectBrandMarkTask) {
        if (task.kind === 'add-ref') {
          arrivals.push(task.index);
          expect(task.file).toBe(files[task.index]);
        }
        // A worker answers in arrival order.
        this.queue = this.queue.then(() => this.reply(task));
      }
      async reply(task: ProjectBrandMarkTask) {
        if (task.kind === 'add-ref') {
          if (task.index === 0) await firstGate.promise;
          learner.add(photos[task.index]!);
          this.onmessage?.(new MessageEvent('message', { data: { kind: 'added' } }));
        } else if (task.kind === 'finish') {
          expected = learner.finish();
          this.onmessage?.(new MessageEvent('message', { data: { kind: 'finished', result: expected } }));
        }
      }
    });

    const result = learnProjectBrandMarks(project);
    try {
      await vi.waitFor(() => expect(arrivals).toHaveLength(4));
      expect(arrivals).toEqual([0, 1, 2, 3]);
    } finally {
      firstGate.resolve();
    }
    const learned = await result;
    expect(arrivals).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(decode).not.toHaveBeenCalled();
    expect(learned).toBe(expected);
    expect(learned.photos).toBe(8);
  });

  it('counts denied and throwing handles as unreadable and retries on reopen', async () => {
    const { project, handles, decode } = setup(4);
    handles[1]!.queryPermission.mockResolvedValue('denied');
    handles[2]!.getFile.mockRejectedValue(new Error('file unavailable'));

    const first = await learnProjectBrandMarks(project);
    expect(first.photos).toBe(2);
    expect(first.unreadablePhotos).toBe(2);
    expect(decode).toHaveBeenCalledTimes(2);
    expect(handles[1]!.getFile).not.toHaveBeenCalled();

    const reopened = await learnProjectBrandMarks(project);
    expect(reopened).toEqual(first);
    expect(reopened).not.toBe(first);
    expect(decode).toHaveBeenCalledTimes(4);
  });

  it('checks a prepared linked photo against the already-hashed File', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('navigator', { storage: { estimate: async () => ({ usage: 0, quota: 1_000_000_000 }) } });
    const { project, photos, files, handles, reads, decode } = setup(2);
    const raster = photos[0]!;
    const file = files[0]!;
    const digest = await sha256Bytes(new Uint8Array(await file.arrayBuffer()));
    const ref = { ...project.documents[0]!, sourceByteHash: digest };
    const prepared = { ...project, documents: [ref, project.documents[1]!] };
    const witness = (await methodSampleWitness(ref.id, {
      ...raster, identity: ref.id, decoder: 'browser-srgb-file-v1',
      revision: `file:${file.lastModified}:${file.size}`, originalByteDigest: digest,
      originalByteLength: file.size, orientation: 1, profile: 'srgb',
    }))!;
    const brandSummary = summarizePhotoForBrandMarks(raster);
    expect(await writeProjectPhotoPrep(prepared, ref, { witness, brandSummary })).toBe(true);

    expect((await learnProjectBrandMarks(prepared)).photos).toBe(2);
    expect(reads).toHaveLength(2);
    expect(decode.mock.calls).toEqual([[files[1]]]);

    const changed = new File(['9'], file.name, { lastModified: file.lastModified });
    handles[0]!.getFile.mockResolvedValue(changed);
    expect((await learnProjectBrandMarks(prepared)).photos).toBe(2);
    expect(decode.mock.calls.some(([decoded]) => decoded === changed)).toBe(true);
    expect(handles[0]!.getFile).toHaveBeenCalledTimes(2);
  });

  it('keeps the File paired with the correct photo when older rows share an ID', async () => {
    const { project, files, reads, decode } = setup(2);
    const duplicateIds = { ...project, documents: project.documents.map(doc => ({ ...doc, id: 'same-id' })) };
    expect((await learnProjectBrandMarks(duplicateIds)).photos).toBe(2);
    expect(decode.mock.calls).toContainEqual([files[0]]);
    expect(decode.mock.calls).toContainEqual([files[1]]);
    expect(reads).toHaveLength(2);
  });
});
