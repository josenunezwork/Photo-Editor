import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef, LibraryProject } from './types';
import { measurePhoto, type CachedPhotoMeasurements, type PhotoMeasurements } from './photoMeasurements';
import type { PhotoMeasurementWorkerRequest } from './photoMeasurementWorker';
import { photoMeasurementFileKey, photoMeasurementSourceKey } from './photoMeasurementCache';

const ports = vi.hoisted(() => ({
  project: null as LibraryProject | null,
  loadCalls: 0,
  mutateCalls: 0,
  beforeLoad: null as ((call: number) => void) | null,
  beforeMutate: null as ((call: number, project: LibraryProject) => void) | null,
  previewHandler: null as ((ref: LibraryDocumentRef) => Promise<File | null>) | null,
  preparedIds: new Set<string>(),
  onPrepRead: null as (() => void) | null,
}));

vi.mock('./libraryDb', () => ({
  loadProjectStrict: async () => {
    ports.loadCalls++;
    ports.beforeLoad?.(ports.loadCalls);
    return ports.project;
  },
  mutateProject: async (_id: string, transform: (project: LibraryProject) => LibraryProject | null) => {
    ports.mutateCalls++;
    if (!ports.project) return { status: 'missing' };
    ports.beforeMutate?.(ports.mutateCalls, ports.project);
    const next = transform(ports.project);
    if (next) ports.project = next;
    return { status: next ? 'changed' : 'no-op', project: ports.project };
  },
}));

vi.mock('./projectGridThumbnails', () => ({
  projectPhotoPreviewFile: async (ref: LibraryDocumentRef) => {
    if (ports.previewHandler) return ports.previewHandler(ref);
    return new File([`synthetic-${ref.id}`], `${ref.id}.jpg`, { type: 'image/jpeg', lastModified: 100 });
  },
}));

const baseEvidence = measurePhoto({ width: 16, height: 16, data: new Uint8Array(16 * 16 * 4).fill(128) });
const evidenceFor = (tag: number): PhotoMeasurements => ({ ...baseEvidence, sharpness: tag });

vi.mock('./projectPhotoPrepStore', () => ({
  readValidPhotoPreps: async (_project: LibraryProject, ids: readonly string[]) => {
    ports.onPrepRead?.();
    const map = new Map<string, unknown>();
    for (const id of ids) {
      if (!ports.preparedIds.has(id)) continue;
      const idx = Number(id.split('-')[1] ?? 0);
      map.set(id, { measurements: evidenceFor(500 + idx), measurementFileKey: JSON.stringify([`synthetic-${id}`.length, 100, 'image/jpeg']) });
    }
    return map;
  },
}));

import { getProjectPhotoMeasurements } from './projectPhotoMeasurements';

const makeDocs = (count: number, kind: 'snapshot' | 'handle' | 'folder' = 'snapshot'): LibraryDocumentRef[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `doc-${i}`,
    title: `Photo ${i}`,
    width: 6000,
    height: 4000,
    addedAt: 10 + i,
    layerCount: 1,
    thumbnail: null,
    sourceByteHash: 'a'.repeat(64),
    source: kind === 'snapshot'
      ? { kind: 'snapshot', tileDocumentId: `tile-${i}` }
      : kind === 'handle'
        ? { kind: 'handle', handle: { name: `doc-${i}.jpg` } as unknown as FileSystemFileHandle }
        : { kind: 'folder', grantId: 'b'.repeat(32), path: `shoots/doc-${i}.jpg` },
  }));

function stubCores(cores: number) {
  vi.stubGlobal('navigator', { hardwareConcurrency: cores });
}

beforeEach(() => {
  ports.project = null;
  ports.loadCalls = 0;
  ports.mutateCalls = 0;
  ports.beforeLoad = null;
  ports.beforeMutate = null;
  ports.previewHandler = null;
  ports.preparedIds = new Set();
  ports.onPrepRead = null;
  stubCores(30);
});

afterEach(() => { vi.unstubAllGlobals(); });

describe('projectPhotoMeasurements worker pool, batching, and durability', () => {
  it('pools up to 12 plain workers and 4 subject workers, batches IDB writes by 16, preserves refs order on out-of-order completion, and terminates every worker', async () => {
    const runPoolCase = async (subject: boolean) => {
      ports.project = { id: 'p', name: 'Project', createdAt: 1, updatedAt: 1, notes: '', documents: makeDocs(60) };
      ports.mutateCalls = 0;
      ports.loadCalls = 0;
      let created = 0, terminated = 0, active = 0, peak = 0;
      const progress: number[] = [];

      class PoolWorker {
        onmessage: ((e: { data: { evidence: PhotoMeasurements } }) => void) | null = null;
        onerror: (() => void) | null = null;
        constructor() { created++; }
        postMessage(req: PhotoMeasurementWorkerRequest) {
          const idx = Number((req.file as File).name.replace(/^doc-|\.jpg$/gu, ''));
          active++;
          if (active > peak) peak = active;
          // Reverse-skewed delays force out-of-order worker completion.
          const delay = ((60 - idx) % 7) + 1;
          setTimeout(() => {
            active--;
            this.onmessage?.({ data: { evidence: evidenceFor(idx + 1) } });
          }, delay);
        }
        terminate() { terminated++; }
      }

      const results = await getProjectPhotoMeasurements('p', {
        workerFactory: () => new PoolWorker() as unknown as Worker,
        subject,
        progress: done => progress.push(done),
      });

      expect(results).toHaveLength(60);
      expect(results.map(r => r.id)).toEqual(Array.from({ length: 60 }, (_, i) => `doc-${i}`));
      expect(results.map(r => r.evidence?.sharpness)).toEqual(Array.from({ length: 60 }, (_, i) => i + 1));
      expect(progress).toEqual(Array.from({ length: 61 }, (_, i) => i));
      // 60 photos flushed in batches of 16 -> ceil(60 / 16) = 4 mutateProject transactions.
      expect(ports.mutateCalls).toBe(4);
      expect(ports.loadCalls).toBe(1);
      expect(terminated).toBe(created);
      return { created, peak };
    };

    const plain = await runPoolCase(false);
    expect(plain.created).toBe(12);
    expect(plain.peak).toBeGreaterThan(1);
    expect(plain.peak).toBeLessThanOrEqual(12);

    const subject = await runPoolCase(true);
    expect(subject.created).toBe(4);
    expect(subject.peak).toBeGreaterThan(1);
    expect(subject.peak).toBeLessThanOrEqual(4);
  });

  it('caps pool at uncached count and max(1, floor(cores/2)) and overlaps projectPhotoPreviewFile with active workers', async () => {
    stubCores(2); // max(1, floor(2/2)) = 1 worker
    ports.project = { id: 'p', name: 'Project', createdAt: 1, updatedAt: 1, notes: '', documents: makeDocs(6) };
    let workerBusy = false;
    let previewWhileWorkerBusy = 0;
    let created = 0, terminated = 0;

    ports.previewHandler = async (ref) => {
      if (workerBusy) previewWhileWorkerBusy++;
      await new Promise(resolve => setTimeout(resolve, 4));
      return new File([`synthetic-${ref.id}`], `${ref.id}.jpg`, { type: 'image/jpeg', lastModified: 100 });
    };

    class SinglePoolWorker {
      onmessage: ((e: { data: { evidence: PhotoMeasurements } }) => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() { created++; }
      postMessage(req: PhotoMeasurementWorkerRequest) {
        const idx = Number((req.file as File).name.replace(/^doc-|\.jpg$/gu, ''));
        workerBusy = true;
        setTimeout(() => {
          workerBusy = false;
          this.onmessage?.({ data: { evidence: evidenceFor(idx + 10) } });
        }, 12);
      }
      terminate() { terminated++; }
    }

    const results = await getProjectPhotoMeasurements('p', { workerFactory: () => new SinglePoolWorker() as unknown as Worker });
    expect(results).toHaveLength(6);
    expect(created).toBe(1);
    expect(terminated).toBe(1);
    expect(previewWhileWorkerBusy).toBeGreaterThan(0);

    // Small uncached count (2 photos on 30 cores) caps at uncached count = 2.
    stubCores(30);
    ports.project = { id: 'p', name: 'Project', createdAt: 1, updatedAt: 1, notes: '', documents: makeDocs(2) };
    created = 0;
    await getProjectPhotoMeasurements('p', { workerFactory: () => new SinglePoolWorker() as unknown as Worker });
    expect(created).toBe(2);
  });

  it('verifies 60 prepared cache hits against a single loadProjectStrict snapshot and catches a photo modified during prep read', async () => {
    const docs = makeDocs(60, 'handle');
    ports.project = { id: 'p', name: 'Project', createdAt: 1, updatedAt: 1, notes: '', documents: docs };
    ports.preparedIds = new Set(docs.map(d => d.id));
    ports.onPrepRead = () => {
      // Simulate doc-13 changing on disk while readValidPhotoPreps was running, and doc-2 being renamed.
      ports.project = {
        ...ports.project!,
        documents: ports.project!.documents.map(doc =>
          doc.id === 'doc-13' ? { ...doc, sourceByteHash: 'f'.repeat(64) }
            : doc.id === 'doc-2' ? { ...doc, title: 'Renamed 2' } : doc),
      };
    };
    let created = 0;
    const results = await getProjectPhotoMeasurements('p', {
      workerFactory: () => { created++; return { postMessage() {}, terminate() {} } as unknown as Worker; },
    });

    // 1 initial load + 1 single verification snapshot for all 60 prepared hits (NOT 61!).
    expect(ports.loadCalls).toBe(2);
    expect(ports.mutateCalls).toBe(0);
    expect(created).toBe(0);
    expect(results).toHaveLength(60);
    expect(results[2].title).toBe('Renamed 2');
    expect(results[2].evidence?.sharpness).toBe(502);
    expect(results[13]).toMatchObject({ id: 'doc-13', evidence: null, unavailable: 'Photo changed during review.' });
    expect(results.filter(r => r.evidence !== null)).toHaveLength(59);
  });

  it('flushes completed measurements in finally on mid-run abort (both <16 and >16) so zero completed work is lost', async () => {
    // Sub-batch abort: 20 uncached photos, abort after 5 complete (before batch threshold 16).
    stubCores(2); // 1 worker so completion count at abort is deterministic.
    ports.project = { id: 'p', name: 'Project', createdAt: 1, updatedAt: 1, notes: '', documents: makeDocs(20) };
    const abort1 = new AbortController();
    let decoded1 = 0, created1 = 0, terminated1 = 0;

    class AbortableWorker {
      onmessage: ((e: { data: { evidence: PhotoMeasurements } }) => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() { created1++; }
      postMessage(req: PhotoMeasurementWorkerRequest) {
        const idx = Number((req.file as File).name.replace(/^doc-|\.jpg$/gu, ''));
        decoded1++;
        setTimeout(() => {
          this.onmessage?.({ data: { evidence: evidenceFor(idx + 1) } });
          if (decoded1 === 5) abort1.abort();
        }, 2);
      }
      terminate() { terminated1++; }
    }

    await expect(getProjectPhotoMeasurements('p', {
      workerFactory: () => new AbortableWorker() as unknown as Worker,
      signal: abort1.signal,
    })).rejects.toThrow();

    expect(terminated1).toBe(created1);
    const savedAfterSubBatch = ports.project.documents.filter(d => d.photoMeasurements !== undefined);
    expect(savedAfterSubBatch).toHaveLength(5);
    expect(ports.mutateCalls).toBe(1);

    // Follow-up run reuses all 5 saved measurements and only decodes the remaining 15.
    let decodedFollowup = 0;
    class FastWorker {
      onmessage: ((e: { data: { evidence: PhotoMeasurements } }) => void) | null = null;
      onerror: (() => void) | null = null;
      postMessage(req: PhotoMeasurementWorkerRequest) {
        const idx = Number((req.file as File).name.replace(/^doc-|\.jpg$/gu, ''));
        decodedFollowup++;
        queueMicrotask(() => this.onmessage?.({ data: { evidence: evidenceFor(idx + 1) } }));
      }
      terminate() {}
    }
    const resumed = await getProjectPhotoMeasurements('p', { workerFactory: () => new FastWorker() as unknown as Worker });
    expect(decodedFollowup).toBe(15);
    expect(resumed.every(r => r.evidence !== null)).toBe(true);

    // Post-batch abort: 30 uncached photos, abort after 20 complete (16 flushed in batch 1 + 4 flushed in finally).
    ports.project = { id: 'p', name: 'Project', createdAt: 1, updatedAt: 1, notes: '', documents: makeDocs(30) };
    ports.mutateCalls = 0;
    const abort2 = new AbortController();
    let decoded2 = 0;
    class AbortAt20Worker {
      onmessage: ((e: { data: { evidence: PhotoMeasurements } }) => void) | null = null;
      onerror: (() => void) | null = null;
      postMessage(req: PhotoMeasurementWorkerRequest) {
        const idx = Number((req.file as File).name.replace(/^doc-|\.jpg$/gu, ''));
        decoded2++;
        setTimeout(() => {
          this.onmessage?.({ data: { evidence: evidenceFor(idx + 1) } });
          if (decoded2 === 20) abort2.abort();
        }, 1);
      }
      terminate() {}
    }

    await expect(getProjectPhotoMeasurements('p', {
      workerFactory: () => new AbortAt20Worker() as unknown as Worker,
      signal: abort2.signal,
    })).rejects.toThrow();

    expect(ports.project.documents.filter(d => d.photoMeasurements !== undefined)).toHaveLength(20);
    expect(ports.mutateCalls).toBe(2);
  });

  it('recovers cleanly from a crash between batch 1 and batch 2, reusing batch 1 without re-decoding', async () => {
    stubCores(2); // deterministic 0..15 in batch 1, 16..31 in batch 2
    ports.project = { id: 'p', name: 'Project', createdAt: 1, updatedAt: 1, notes: '', documents: makeDocs(32) };
    ports.beforeMutate = (call) => {
      if (call === 2) throw new Error('Simulated tab close before batch 2 commit');
    };

    let decoded = 0;
    class DeterministicWorker {
      onmessage: ((e: { data: { evidence: PhotoMeasurements } }) => void) | null = null;
      onerror: (() => void) | null = null;
      postMessage(req: PhotoMeasurementWorkerRequest) {
        const idx = Number((req.file as File).name.replace(/^doc-|\.jpg$/gu, ''));
        decoded++;
        queueMicrotask(() => this.onmessage?.({ data: { evidence: evidenceFor(idx + 100) } }));
      }
      terminate() {}
    }

    const firstRun = await getProjectPhotoMeasurements('p', { workerFactory: () => new DeterministicWorker() as unknown as Worker });
    expect(firstRun.slice(0, 16).every(r => r.evidence !== null)).toBe(true);
    expect(firstRun.slice(16).every(r => r.evidence === null && r.unavailable === 'Simulated tab close before batch 2 commit')).toBe(true);

    // Inspect in-between disk state: batch 1 (0..15) is valid and intact, batch 2 (16..31) is unmeasured, project metadata untouched.
    expect(ports.project.createdAt).toBe(1);
    expect(ports.project.updatedAt).toBe(1);
    expect(ports.project.documents.slice(0, 16).every(d => d.photoMeasurements?.evidence.sharpness !== undefined)).toBe(true);
    expect(ports.project.documents.slice(16).every(d => d.photoMeasurements === undefined)).toBe(true);

    // Next start recovers: 0..15 reused with 0 re-decodes, only 16..31 decoded and persisted in 1 batch.
    ports.beforeMutate = null;
    ports.mutateCalls = 0;
    decoded = 0;
    const recovered = await getProjectPhotoMeasurements('p', { workerFactory: () => new DeterministicWorker() as unknown as Worker });
    expect(decoded).toBe(16);
    expect(ports.mutateCalls).toBe(1);
    expect(recovered.map(r => r.evidence?.sharpness)).toEqual(Array.from({ length: 32 }, (_, i) => i + 100));
  });

  it('reads existing main-shape stored CachedPhotoMeasurements rows unchanged with 0 workers and 0 writes', async () => {
    const mixed: LibraryDocumentRef[] = [
      ...makeDocs(2, 'snapshot').map((d, i) => ({ ...d, id: `s-${i}` })),
      ...makeDocs(2, 'handle').map((d, i) => ({ ...d, id: `h-${i}` })),
      ...makeDocs(2, 'folder').map((d, i) => ({ ...d, id: `f-${i}` })),
    ];
    // Write records in the exact main shape (version 1, no faceVersion field, serialized via JSON).
    const seeded = mixed.map((ref, idx) => {
      const sourceKey = photoMeasurementSourceKey(ref);
      const file = new File([`synthetic-${ref.id}`], `${ref.id}.jpg`, { type: 'image/jpeg', lastModified: 100 });
      const fileKey = ref.source.kind === 'snapshot' ? sourceKey : photoMeasurementFileKey(file);
      const oldRow = JSON.parse(JSON.stringify({ sourceKey, fileKey, evidence: evidenceFor(77 + idx) })) as CachedPhotoMeasurements;
      return { ...ref, photoMeasurements: oldRow };
    });
    const originalRefs = seeded.map(d => d.photoMeasurements);
    ports.project = { id: 'p', name: 'Project', createdAt: 1, updatedAt: 1, notes: '', documents: seeded };

    let created = 0;
    const results = await getProjectPhotoMeasurements('p', {
      workerFactory: () => { created++; return { postMessage() {}, terminate() {} } as unknown as Worker; },
    });

    expect(created).toBe(0);
    expect(ports.mutateCalls).toBe(0);
    expect(results.map(r => r.evidence?.sharpness)).toEqual(seeded.map((_, idx) => 77 + idx));
    // Every stored record object reference remains completely untouched.
    ports.project.documents.forEach((doc, idx) => expect(doc.photoMeasurements).toBe(originalRefs[idx]));
  });

  it('skips overwriting a photo changed mid-batch while saving unchanged siblings, and rejects all if project createdAt changed', async () => {
    ports.project = { id: 'p', name: 'Project', createdAt: 1, updatedAt: 1, notes: '', documents: makeDocs(16) };
    ports.beforeMutate = () => {
      ports.project = {
        ...ports.project!,
        documents: ports.project!.documents.map(doc =>
          doc.id === 'doc-7' ? { ...doc, source: { kind: 'snapshot', tileDocumentId: 'tile-replaced' } } : doc),
      };
    };

    class FastWorker {
      onmessage: ((e: { data: { evidence: PhotoMeasurements } }) => void) | null = null;
      onerror: (() => void) | null = null;
      postMessage(req: PhotoMeasurementWorkerRequest) {
        const idx = Number((req.file as File).name.replace(/^doc-|\.jpg$/gu, ''));
        queueMicrotask(() => this.onmessage?.({ data: { evidence: evidenceFor(idx + 1) } }));
      }
      terminate() {}
    }

    const results = await getProjectPhotoMeasurements('p', { workerFactory: () => new FastWorker() as unknown as Worker });
    expect(results[7]).toMatchObject({ id: 'doc-7', evidence: null, unavailable: 'Photo changed during review.' });
    expect(ports.project.documents[7].photoMeasurements).toBeUndefined();
    expect(results.filter(r => r.evidence !== null)).toHaveLength(15);
    expect(ports.project.documents.filter(d => d.photoMeasurements !== undefined)).toHaveLength(15);

    // Recreated project (different createdAt) refuses all writes.
    ports.project = { id: 'p', name: 'Project', createdAt: 1, updatedAt: 1, notes: '', documents: makeDocs(4) };
    ports.beforeMutate = () => { ports.project = { ...ports.project!, createdAt: 999 }; };
    const recreated = await getProjectPhotoMeasurements('p', { workerFactory: () => new FastWorker() as unknown as Worker });
    expect(recreated.every(r => r.evidence === null && r.unavailable === 'Photo changed during review.')).toBe(true);
    expect(ports.project.documents.every(d => d.photoMeasurements === undefined)).toBe(true);
  });

  it('recovers a worker slot after worker onerror or decode failure without deadlocking remaining photos', async () => {
    stubCores(4); // 2 workers
    ports.project = { id: 'p', name: 'Project', createdAt: 1, updatedAt: 1, notes: '', documents: makeDocs(8) };
    let created = 0, terminated = 0;

    class FlakyWorker {
      onmessage: ((e: { data: { evidence?: PhotoMeasurements } }) => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() { created++; }
      postMessage(req: PhotoMeasurementWorkerRequest) {
        const idx = Number((req.file as File).name.replace(/^doc-|\.jpg$/gu, ''));
        setTimeout(() => {
          if (idx === 2) this.onerror?.();
          else if (idx === 4) this.onmessage?.({ data: {} });
          else this.onmessage?.({ data: { evidence: evidenceFor(idx + 1) } });
        }, 2);
      }
      terminate() { terminated++; }
    }

    const results = await getProjectPhotoMeasurements('p', { workerFactory: () => new FlakyWorker() as unknown as Worker });
    expect(results).toHaveLength(8);
    expect(results[2]).toMatchObject({ id: 'doc-2', evidence: null, unavailable: 'Measurement worker failed.' });
    expect(results[4]).toMatchObject({ id: 'doc-4', evidence: null, unavailable: 'Photo could not be decoded.' });
    expect(results.filter(r => r.evidence !== null)).toHaveLength(6);
    // The 2 original workers plus 1 respawned worker after doc-2's crash all terminated cleanly.
    expect(created).toBe(3);
    expect(terminated).toBe(3);
  });
});
