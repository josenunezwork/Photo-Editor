import { homedir } from 'node:os';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { readSmbLockerPhotoNames } from '@/../tests/runner/smb-development-photo-files';
import { join, resolve } from 'node:path';
import jpeg from 'jpeg-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BRAND_MARK_LEARN_MAX_EDGE, createBrandMarkLearner, type BrandMarkRaster } from '@/lib/automation/generalImage/methodBrandMarks';
import { ProjectMethodBatchPool, takeProjectMethodBatchPool } from '@/lib/automation/project/jobs/projectMethodBatchPool';
import { summarizePhotoForBrandMarks } from '@/lib/marketplace/brandMarks';
import * as projectDocuments from '@/lib/library/projectDocuments';
import type { LibraryProject } from '@/lib/library/types';
import { clearLearnedBrandMarkCache, learnProjectBrandMarks } from './projectMethodBrandMarks';
import type { ProjectBrandMarkReply, ProjectBrandMarkTask } from './projectMethodBrandMarks.worker';
import type { ProjectMethodSourceReader } from './projectMethodFlow';

const LOCKERS_DIR = [
  resolve(process.cwd(), 'tests/fixtures/photos/smb/lockers'),
  `${homedir()}/Projects/Photo Editor/tests/fixtures/photos/smb/lockers`,
].find(dir => existsSync(join(dir, '01-61362GY-A_f1.jpg')));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function makeSyntheticCornerLogoPhoto(width: number, height: number, productVariant: number): BrandMarkRaster {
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
  return { width, height, rgba };
}

describe('projectMethodBrandMarks shared learner', () => {
  it('streams one fitted photo at a time to a worker and returns the same marks as the local learner', async () => {
    const photos = Array.from({ length: 6 }, (_, i) => makeSyntheticCornerLogoPhoto(320, 320, i));
    const project: LibraryProject = {
      id: 'worker-parity', name: 'Worker Parity', createdAt: 1, updatedAt: 1,
      documents: photos.map((photo, i) => ({
        id: String(i), title: String(i), width: photo.width, height: photo.height, layerCount: 1,
        thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: String(i) },
      })),
    };
    vi.spyOn(projectDocuments, 'loadProjectDocumentFittedComposite').mockImplementation(async (id) => {
      if (id === '0') return null;
      const { width, height, rgba } = photos[Number(id)]!;
      return { pixels: { width, height, data: rgba.slice() }, sourceWidth: width, sourceHeight: height };
    });
    const readSource = vi.fn<ProjectMethodSourceReader>().mockResolvedValue({
      ...photos[0]!, identity: '0', revision: '1', decoder: 'test', orientation: 1, profile: 'srgb',
    });
    const local = await learnProjectBrandMarks(project, readSource, undefined, 'local');
    const learner = createBrandMarkLearner();
    const terminate = vi.fn();
    const transfers: number[] = [];
    let awaitingReply = false;
    vi.stubGlobal('window', {});
    vi.stubGlobal('Worker', class {
      onmessage: ((event: MessageEvent<ProjectBrandMarkReply>) => void) | null = null;
      terminate = terminate;
      postMessage(task: ProjectBrandMarkTask, transfer: ArrayBuffer[]) {
        expect(awaitingReply).toBe(false);
        awaitingReply = true;
        const request = structuredClone(task, { transfer });
        if (request.kind === 'add') transfers.push(transfer.length);
        queueMicrotask(() => {
          awaitingReply = false;
          if (request.kind === 'add') {
            learner.add(request.image);
            this.onmessage?.(new MessageEvent('message', { data: { kind: 'added' } }));
          } else {
            this.onmessage?.(new MessageEvent('message', { data: { kind: 'finished', result: learner.finish() } }));
          }
        });
      }
    });

    const remote = await learnProjectBrandMarks(project, readSource, undefined, 'worker');
    expect(remote).toEqual(local);
    expect(remote.templates.length).toBeGreaterThan(0);
    expect(transfers).toEqual([0, 1, 1, 1, 1, 1]);
    expect(photos[0]!.rgba.byteLength).toBe(320 * 320 * 4);
    expect(terminate).toHaveBeenCalledOnce();
  });

  it('terminates the worker when learning is cancelled during computation', async () => {
    const photo = makeSyntheticCornerLogoPhoto(320, 320, 0);
    const project: LibraryProject = {
      id: 'cancel-worker', name: 'Cancel Worker', createdAt: 1, updatedAt: 1,
      documents: [{
        id: 'photo', title: 'Photo', width: photo.width, height: photo.height, layerCount: 1,
        thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'photo' },
      }],
    };
    const load = vi.spyOn(projectDocuments, 'loadProjectDocumentFittedComposite').mockResolvedValue({
      pixels: { width: photo.width, height: photo.height, data: photo.rgba }, sourceWidth: photo.width, sourceHeight: photo.height,
    });
    const terminate = vi.fn();
    const controller = new AbortController();
    const started = vi.fn(() => controller.abort());
    vi.stubGlobal('window', {});
    vi.stubGlobal('Worker', class { postMessage = started; terminate = terminate; });
    await expect(learnProjectBrandMarks(project, undefined, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(started).toHaveBeenCalledOnce();
    expect(terminate).toHaveBeenCalledOnce();
    expect(load).toHaveBeenCalledOnce();
  });

  it('uses fitted composites up to BRAND_MARK_LEARN_MAX_EDGE, never fetches data URLs, and never downgrades to 256 px thumbnails', async () => {
    const photos = Array.from({ length: 6 }, (_, i) => makeSyntheticCornerLogoPhoto(320, 320, i));
    const byTile = new Map(photos.map((photo, i) => [`tile-${i}`, photo]));
    const fittedSpy = vi.spyOn(projectDocuments, 'loadProjectDocumentFittedComposite').mockImplementation(async (tileId, maxEdge) => {
      expect(maxEdge).toBe(BRAND_MARK_LEARN_MAX_EDGE);
      const photo = byTile.get(tileId);
      if (!photo) return null;
      return {
        pixels: { width: photo.width, height: photo.height, data: new Uint8Array(photo.rgba) },
        sourceWidth: photo.width,
        sourceHeight: photo.height,
      };
    });
    const fetchSpy = vi.fn(() => Promise.reject(new TypeError('Refused to connect to data: URL under CSP')));
    vi.stubGlobal('fetch', fetchSpy);

    const project: LibraryProject = {
      id: 'proj-shared-learner',
      name: 'Shared Learner',
      createdAt: 1,
      updatedAt: 1,
      documents: photos.map((photo, i) => ({
        id: `doc-${i}`,
        title: `Photo ${i}`,
        width: photo.width,
        height: photo.height,
        layerCount: 1,
        thumbnail: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
        addedAt: 1,
        source: { kind: 'snapshot' as const, tileDocumentId: `tile-${i}` },
      })),
    };

    const readSource = vi.fn(async () => {
      throw new Error('Should not need full readSource when fitted composite is available');
    });

    const sampleSet = await learnProjectBrandMarks(project, undefined, undefined, '1'.repeat(64));
    const jobSet = await learnProjectBrandMarks(project, readSource, undefined, '2'.repeat(64));

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(readSource).not.toHaveBeenCalled();
    expect(fittedSpy).toHaveBeenCalledTimes(12);
    expect(sampleSet.templates.length).toBeGreaterThanOrEqual(1);
    expect(jobSet.templates.map(t => ({ id: t.id, corner: t.corner, members: t.members, witnesses: t.witnesses }))).toEqual(
      sampleSet.templates.map(t => ({ id: t.id, corner: t.corner, members: t.members, witnesses: t.witnesses })),
    );

    vi.stubGlobal('Worker', class {});
    vi.stubGlobal('OffscreenCanvas', class {});
    const workerRead = vi.spyOn(ProjectMethodBatchPool.prototype, 'brandSummary')
      .mockImplementation(async source => summarizePhotoForBrandMarks(byTile.get(source.tileDocumentId)!));
    try {
      const parallelSet = await learnProjectBrandMarks(project, readSource, undefined, '3'.repeat(64), { useWorkers: true });
      expect(parallelSet).toEqual(sampleSet);
      expect(workerRead).toHaveBeenCalledTimes(photos.length);
      expect(fittedSpy).toHaveBeenCalledTimes(photos.length * 2);
    } finally {
      takeProjectMethodBatchPool(project.id, 1).dispose();
    }
  });

  it('learns the ACME badge on the sixteen 320 px lockers identically across the sample and job paths', async () => {
    if (!LOCKERS_DIR) return;
    const files = (await readSmbLockerPhotoNames(join(LOCKERS_DIR, '..'))).filter(name => /\.jpe?g$/i.test(name)).slice(0, 16);
    expect(files).toHaveLength(16);

    const byTile = new Map<string, BrandMarkRaster>();
    for (let i = 0; i < files.length; i++) {
      const buf = await readFile(join(LOCKERS_DIR, files[i]!));
      const decoded = jpeg.decode(buf, { useTArray: true, maxMemoryUsageInMB: 512, maxResolutionInMP: 50 });
      byTile.set(`locker-tile-${i}`, {
        width: decoded.width,
        height: decoded.height,
        rgba: new Uint8Array(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength),
      });
    }

    vi.spyOn(projectDocuments, 'loadProjectDocumentFittedComposite').mockImplementation(async (tileId, maxEdge) => {
      expect(maxEdge).toBe(BRAND_MARK_LEARN_MAX_EDGE);
      const photo = byTile.get(tileId);
      if (!photo) return null;
      return {
        pixels: { width: photo.width, height: photo.height, data: new Uint8Array(photo.rgba) },
        sourceWidth: photo.width,
        sourceHeight: photo.height,
      };
    });
    const fetchSpy = vi.fn(() => Promise.reject(new TypeError('CSP blocks fetch(dataUrl)')));
    vi.stubGlobal('fetch', fetchSpy);

    const project: LibraryProject = {
      id: 'proj-lockers-16',
      name: 'Lockers 16',
      createdAt: 1,
      updatedAt: 1,
      documents: files.map((name, i) => {
        const photo = byTile.get(`locker-tile-${i}`)!;
        return {
          id: `locker-${i}`,
          title: name,
          width: photo.width,
          height: photo.height,
          layerCount: 1,
          thumbnail: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
          addedAt: 1,
          source: { kind: 'snapshot' as const, tileDocumentId: `locker-tile-${i}` },
        };
      }),
    };

    const readSource = vi.fn(async (_proj: LibraryProject, id: string) => {
      const index = Number(id.replace('locker-', ''));
      const photo = byTile.get(`locker-tile-${index}`)!;
      return {
        ...photo,
        identity: id,
        revision: '1',
        decoder: 'test-srgb',
        orientation: 1,
        profile: 'srgb' as const,
      };
    });

    const sampleSet = await learnProjectBrandMarks(project, undefined, undefined, '3'.repeat(64));
    const jobSet = await learnProjectBrandMarks(project, readSource, undefined, '4'.repeat(64));

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(sampleSet.templates.length).toBeGreaterThanOrEqual(1);
    expect(sampleSet.templates.some(t => t.corner === 'bottom-right' && t.members >= 10)).toBe(true);
    expect(jobSet.templates.map(t => ({ id: t.id, corner: t.corner, members: t.members, witnesses: t.witnesses }))).toEqual(
      sampleSet.templates.map(t => ({ id: t.id, corner: t.corner, members: t.members, witnesses: t.witnesses })),
    );
  }, 30_000);

  it('prevents the sample step and job run from diverging onto separate brand-mark learners', async () => {
    const [dialogSrc, authoringSrc, flowSrc, coordinatorSrc, marksSrc, markUiSrc, rasterSrc] = await Promise.all([
      readFile(resolve(process.cwd(), 'src/ui/projects/project-methods-lazy/ProjectMethodsDialog.tsx'), 'utf8'),
      readFile(resolve(process.cwd(), 'src/ui/projects/catalogue-flow/useProjectLookAuthoring.ts'), 'utf8'),
      readFile(resolve(process.cwd(), 'src/ui/projects/project-methods-lazy/projectMethodFlow.ts'), 'utf8'),
      readFile(resolve(process.cwd(), 'src/automationRuntime/AutomationJobCoordinatorProvider.tsx'), 'utf8'),
      readFile(resolve(process.cwd(), 'src/ui/projects/project-methods-lazy/projectMethodBrandMarks.ts'), 'utf8'),
      readFile(resolve(process.cwd(), 'src/ui/projects/project-methods-lazy/projectMethodBrandMarkUi.ts'), 'utf8'),
      readFile(resolve(process.cwd(), 'src/lib/library/projectPhotoBrandRaster.ts'), 'utf8'),
    ]);

    expect(dialogSrc).toContain('useProjectLookAuthoring');
    expect(dialogSrc).not.toContain('learnProjectThumbnailBrandMarks');
    expect(authoringSrc).toContain('learnProjectBrandMarks');
    expect(authoringSrc).not.toContain('learnProjectThumbnailBrandMarks');
    expect(flowSrc).toContain('learnProjectBrandMarks');
    expect(coordinatorSrc).toContain('learnProjectBrandMarks');

    expect(marksSrc).not.toMatch(/\bfetch\s*\(/);
    expect(marksSrc).not.toContain('localThumbnailDataUrl');
    expect(marksSrc).toContain('decodeProjectPhotoForBrandMarks');
    expect(rasterSrc).toContain('loadProjectDocumentFittedComposite');
    expect(rasterSrc).not.toMatch(/\bfetch\s*\(/);

    expect(markUiSrc).not.toContain('createBrandMarkLearner');
    expect(markUiSrc).not.toContain('learnProjectThumbnailBrandMarks');
  });

  it('never caches an empty or partly unreadable result, and invalidates cache when the photo set or content versions change', async () => {
    clearLearnedBrandMarkCache();
    const photos = Array.from({ length: 4 }, (_, i) => makeSyntheticCornerLogoPhoto(320, 320, i));
    const byTile = new Map(photos.map((photo, i) => [`tile-${i}`, photo]));
    let unreadableTiles = new Set<string>(['tile-2', 'tile-3']);

    const fittedSpy = vi.spyOn(projectDocuments, 'loadProjectDocumentFittedComposite').mockImplementation(async (tileId) => {
      if (unreadableTiles.has(tileId)) return null;
      const photo = byTile.get(tileId);
      if (!photo) return null;
      return {
        pixels: { width: photo.width, height: photo.height, data: new Uint8Array(photo.rgba) },
        sourceWidth: photo.width,
        sourceHeight: photo.height,
      };
    });

    const project: LibraryProject = {
      id: 'proj-cache-guards',
      name: 'Cache Guards',
      createdAt: 1,
      updatedAt: 1,
      documents: photos.map((photo, i) => ({
        id: `doc-${i}`,
        title: `Photo ${i}`,
        width: photo.width,
        height: photo.height,
        layerCount: 1,
        thumbnail: null,
        addedAt: 1,
        revisionAtAdd: 1,
        source: { kind: 'snapshot' as const, tileDocumentId: `tile-${i}` },
      })),
    };

    const sameDigest = '5'.repeat(64);
    // 1) Partly unreadable & empty result must NOT be cached.
    const first = await learnProjectBrandMarks(project, undefined, undefined, sameDigest);
    expect(first.unreadablePhotos).toBe(2);
    expect(first.templates).toHaveLength(0);
    expect(fittedSpy).toHaveBeenCalledTimes(4);

    // Once the remaining sources become readable under the exact same digest, the next call must re-read and learn the logo.
    unreadableTiles = new Set();
    const second = await learnProjectBrandMarks(project, undefined, undefined, sameDigest);
    expect(second.unreadablePhotos).toBeUndefined();
    expect(second.templates.length).toBeGreaterThanOrEqual(1);
    expect(fittedSpy).toHaveBeenCalledTimes(8);

    // 2) Complete non-empty result IS cached for the exact same photo set and content versions.
    const cached = await learnProjectBrandMarks(project, undefined, undefined, sameDigest);
    expect(cached).toEqual(second);
    expect(fittedSpy).toHaveBeenCalledTimes(8);

    // 3) Changing one photo's content version (tileDocumentId or revisionAtAdd) invalidates cache even under the same digest.
    byTile.set('tile-0-v2', photos[0]!);
    const updatedVersionProject: LibraryProject = {
      ...project,
      documents: project.documents.map((doc, i) => i === 0
        ? { ...doc, revisionAtAdd: 2, source: { kind: 'snapshot' as const, tileDocumentId: 'tile-0-v2' } }
        : doc),
    };
    const afterVersionChange = await learnProjectBrandMarks(updatedVersionProject, undefined, undefined, sameDigest);
    expect(afterVersionChange.templates.length).toBeGreaterThanOrEqual(1);
    expect(fittedSpy).toHaveBeenCalledTimes(12);

    // 4) Changing the photo set (subset of 3 vs 4 photos) invalidates cache even under the same digest.
    const subsetProject: LibraryProject = {
      ...project,
      documents: project.documents.slice(0, 3),
    };
    await learnProjectBrandMarks(subsetProject, undefined, undefined, sameDigest);
    expect(fittedSpy).toHaveBeenCalledTimes(15);

    // 5) Reordering the same photos hits the cache without re-decoding.
    const reorderedProject: LibraryProject = {
      ...project,
      documents: [...project.documents].reverse(),
    };
    const reordered = await learnProjectBrandMarks(reorderedProject, undefined, undefined, sameDigest);
    expect(reordered).toEqual(second);
    expect(fittedSpy).toHaveBeenCalledTimes(15);
  });

  it('caches a fully readable result with no templates', async () => {
    clearLearnedBrandMarkCache();
    const photo = makeSyntheticCornerLogoPhoto(320, 320, 1);
    const decode = vi.spyOn(projectDocuments, 'loadProjectDocumentFittedComposite').mockResolvedValue({
      pixels: { width: photo.width, height: photo.height, data: photo.rgba },
      sourceWidth: photo.width, sourceHeight: photo.height,
    });
    const project: LibraryProject = { id: 'one-mark', name: 'One Mark', createdAt: 1, updatedAt: 1,
      documents: [{ id: 'one-photo', title: 'Photo', width: photo.width, height: photo.height, thumbnail: null,
        layerCount: 1, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'one-tile' } }] };
    const result = await learnProjectBrandMarks(project);
    expect(result).toEqual({ templates: [], photos: 1, distinctPhotos: 1 });
    expect(await learnProjectBrandMarks(project)).toEqual(result);
    expect(decode).toHaveBeenCalledOnce();
  });

  it('invalidates the shared learner cache when a handle-backed photo changes content under the same filename and mtime', async () => {
    clearLearnedBrandMarkCache();
    const photos = Array.from({ length: 4 }, (_, i) => makeSyntheticCornerLogoPhoto(320, 320, i));
    const byTile = new Map(photos.map((photo, i) => [`tile-${i}`, photo]));
    vi.spyOn(projectDocuments, 'loadProjectDocumentFittedComposite').mockImplementation(async (tileId) => {
      const photo = byTile.get(tileId);
      if (!photo) return null;
      return {
        pixels: { width: photo.width, height: photo.height, data: new Uint8Array(photo.rgba) },
        sourceWidth: photo.width,
        sourceHeight: photo.height,
      };
    });
    const makeHandle = (payload: string) => ({
      kind: 'file' as const,
      name: 'same-name.jpg',
      queryPermission: async () => 'granted' as const,
      getFile: async () => new File([payload], 'same-name.jpg', { lastModified: 1_700_000_000_000 }),
    } as unknown as FileSystemFileHandle);
    const readSource = vi.fn(async (_project: LibraryProject, refId: string) => ({
      ...photos[3]!,
      identity: refId,
      revision: '1',
      decoder: 'test-srgb',
      orientation: 1,
      profile: 'srgb' as const,
    }));
    const baseDocs = photos.slice(0, 3).map((photo, i) => ({
      id: `doc-${i}`,
      title: `Photo ${i}`,
      width: photo.width,
      height: photo.height,
      layerCount: 1,
      thumbnail: 'data:image/webp;base64,SAME',
      addedAt: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: `tile-${i}` },
    }));
    const projectA: LibraryProject = {
      id: 'proj-handle-cache',
      name: 'Handle Cache',
      createdAt: 1,
      updatedAt: 1,
      documents: [
        ...baseDocs,
        {
          id: 'doc-handle',
          title: 'same-name.jpg',
          width: 320,
          height: 320,
          layerCount: 1,
          thumbnail: 'data:image/webp;base64,SAME',
          addedAt: 1,
          source: { kind: 'handle' as const, handle: makeHandle('file-bytes-AAAA') },
        },
      ],
    };
    const projectB: LibraryProject = {
      ...projectA,
      documents: projectA.documents.map(doc => (
        doc.id === 'doc-handle'
          ? { ...doc, source: { kind: 'handle' as const, handle: makeHandle('file-bytes-BBBB') } }
          : doc
      )),
    };

    await learnProjectBrandMarks(projectA, readSource);
    expect(readSource).toHaveBeenCalledTimes(1);
    // Same handle bytes under reordered documents hits cache.
    await learnProjectBrandMarks({ ...projectA, documents: [...projectA.documents].reverse() }, readSource);
    expect(readSource).toHaveBeenCalledTimes(1);
    // Different handle bytes under the exact same name, size, mtime, and thumbnail invalidates cache.
    await learnProjectBrandMarks(projectB, readSource);
    expect(readSource).toHaveBeenCalledTimes(2);
  });
  it('reports a first-pass mark set from evenly spread photos before finishing the full pass, and honours abort', async () => {
    const photos = Array.from({ length: 12 }, (_, i) => makeSyntheticCornerLogoPhoto(320, 320, i));
    const project: LibraryProject = {
      id: 'fast-pass', name: 'Fast Pass', createdAt: 1, updatedAt: 1,
      documents: photos.map((photo, i) => ({
        id: String(i), title: String(i), width: photo.width, height: photo.height, layerCount: 1,
        thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: String(i) },
      })),
    };
    const decoded: string[] = [];
    vi.spyOn(projectDocuments, 'loadProjectDocumentFittedComposite').mockImplementation(async id => {
      decoded.push(id);
      const { width, height, rgba } = photos[Number(id)]!;
      return { pixels: { width, height, data: rgba.slice() }, sourceWidth: width, sourceHeight: height };
    });
    const seen: number[] = [];
    const full = await learnProjectBrandMarks(project, undefined, undefined, 'fast-pass-a', {
      fastPassCount: 4, onPreliminary: set => seen.push(set.photos),
    });
    expect(seen).toEqual([4]);
    expect(full.photos).toBe(12);
    expect(full.templates.length).toBeGreaterThan(0);

    clearLearnedBrandMarkCache();
    const controller = new AbortController();
    const early = vi.fn(() => controller.abort());
    await expect(learnProjectBrandMarks(project, undefined, controller.signal, 'fast-pass-b', {
      fastPassCount: 4, onPreliminary: early,
    })).rejects.toMatchObject({ name: 'AbortError' });
    expect(early).toHaveBeenCalledOnce();
  });
});
