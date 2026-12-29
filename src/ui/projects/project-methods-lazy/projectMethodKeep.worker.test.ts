import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { SMALL_LAYERS_AVERAGED_AT } from '@/lib/automation/project/jobs/projectMethodEarlierDrawing';
import type { ProjectMethodKeepWork, ProjectMethodKeepWorkResult } from './projectMethodKeep.worker';

// The keep worker reports the full-size facts of a result it built itself, and only then. Storage, decoding and
// rendering are stand-ins; the worker's own message handler and branches run as shipped.
const io = vi.hoisted(() => ({
  candidate: null as unknown,
  materialized: null as unknown,
  reviewRasterValid: false,
  handler: null as null | ((event: { data: unknown }) => Promise<void>),
  posted: [] as unknown[],
  listCasHashes: vi.fn(async () => new Set<string>(['existing-hash'])),
  throwPrepare: false,
  shades: { now: 0, earlier: 0, beforeAveraging: 0 },
  endedAt: 0,
  bitDepth: undefined as 16 | undefined,
  savedSelections: undefined as unknown[] | undefined,
  source: {} as object,
  decodeToDocument: vi.fn(),
}));
const pixels = (shade = 0) => ({ width: 1, height: 1, data: Uint8Array.of(shade, 0, 0, 0) });
vi.mock('@/engine/Compositor', () => ({
  Compositor: class {
    caps = { maxTextureSize: 8192 };
    readCompositePixelsSrgb = () => pixels(io.shades.now);
    readEarlierCompositePixelsSrgb = (_document: unknown, beforeAveraging = false) =>
      pixels(beforeAveraging ? io.shades.beforeAveraging : io.shades.earlier);
    readLayerPixelsSrgb = () => pixels();
    readMaskPixelsSrgb = () => pixels();
    captureCompositeSample = () => pixels();
    uploadPixelsToLayer() { /* stand-in */ }
    disposeLayerResource() { /* stand-in */ }
    releaseDocumentPagingResources() { /* stand-in */ }
    isContextLost() { return false; }
  },
}));
vi.mock('@/lib/automation/core/digest', () => ({ sha256Bytes: async (bytes: Uint8Array) => bytes[0] === 0xff ? 'other bytes' : 'digest' }));
vi.mock('@/lib/image/open', () => ({ decodeToDocument: io.decodeToDocument }));
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  readMethodCandidate: async () => io.candidate,
  loadItemWithJob: async () => ({ job: { plan: {} }, item: { endedAt: io.endedAt, methodResult: { payloadDigest: 'draft' } } }),
} }));
vi.mock('@/lib/automation/project/jobs/projectMethodCandidate', () => ({
  materializeProjectMethodCandidate: async () => ({ kind: 'full', record: io.materialized }),
  validateMethodCandidate: async () => io.reviewRasterValid,
}));
vi.mock('@/lib/automation/project/jobs/projectMethodPlan', () => ({
  methodJobJson: () => '{}', projectMethodTargetHead: () => ({}), sameProjectMethodSourceHead: () => true,
}));
vi.mock('@/lib/automation/project/jobs/projectMethodResultResources', () => ({
  buildProjectMethodResources: () => ({ after: { id: 'after', width: 1, height: 1, dpi: 72, layers: [] }, rasters: [], upload() { /* stand-in */ } }),
  sameVisibleProjectMethodPixels: (actual: Uint8Array, stored: Uint8Array) => actual.every((value, i) => value === stored[i]),
}));
vi.mock('@/lib/automation/project/jobs/projectMethodTiming', () => ({
  measureProjectMethodTiming: (_name: string, run: () => unknown) => run(), startProjectMethodTiming: () => () => undefined,
}));
vi.mock('@/lib/automation/project/jobs/projectMethodTypes', () => ({
  projectMethodSource: () => ({ id: 'source', revision: 'r', pixelDigest: 'digest', width: 1, height: 1, decoder: 'snapshot', ...io.source }),
}));
vi.mock('@/lib/automation/project/jobs/projectMethodSourceReader', () => ({
  linkedWitnessFileSize: () => '0', PROJECT_METHOD_FILE_DECODER: 'file', PROJECT_METHOD_SNAPSHOT_DECODER: 'snapshot',
}));
vi.mock('@/lib/export/exportFormats', () => ({ encodePixelsToBlob: async () => { throw new Error('no encoder'); } }));
vi.mock('@/lib/image/decodeImageSurface', () => ({ decodeImageSurface: vi.fn() }));
vi.mock('@/lib/image/decodeWorkerClient', () => ({ unpackDecodedImageSurface: vi.fn() }));
vi.mock('@/lib/library/projectDocuments', () => ({
  estimateProjectSnapshotBytes: () => 0, MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES: 1, PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID: 'composite',
  listProjectSnapshotCasHashes: () => io.listCasHashes(),
  loadProjectDocumentSnapshotHeader: async () => ({ savedSelections: io.savedSelections,
    document: { id: 'doc', name: 'Photo', revision: 1, selection: null, layers: [], bitDepth: io.bitDepth },
    layerSourceResourceIds: new Map(), layerMaskResourceIds: new Map() }),
  loadProjectDocumentSnapshotResource: async () => pixels(),
  prepareProjectDocumentSnapshot: () => {
    if (io.throwPrepare) throw new Error('encode failed');
    return { document: { width: 1, height: 1 }, casWrites: [] };
  },
}));
vi.mock('@/lib/platform/gpuTextureLimits', () => ({ assertDocumentFitsTextureLimit: () => undefined }));
vi.mock('@/model/Document', () => ({
  bumpRevision: (document: unknown) => document,
  remapImportedDocumentIds: (document: unknown) => ({ document, sourceLayerIdByRuntimeId: new Map() }),
}));
vi.mock('@/model/Layer', () => ({ layerSourceSize: () => ({ w: 1, h: 1 }) }));
vi.mock('@/ui/canvas/snapshot/snapshotEncode', () => ({
  blobToDataUrl: async () => '', snapshotRgbaToMask: vi.fn(), assertSnapshotResourcePixels: () => undefined,
}));
vi.mock('@/ui/canvas/snapshot/snapshotLayerHydration', () => ({ ensureSnapshotMaskLayerResource: vi.fn() }));

const receipt = { failures: [], checks: [], planDigest: 'plan', pixelDigest: 'digest' };
const fullReceipt = { ...receipt, checks: [{ id: 'full-size' }] };
const draft = { id: 'method:job:0', jobId: 'job', ordinal: 0, payloadDigest: 'draft', receipt, nativePixels: {},
  candidate: { deferredRaster: true, source: { rgba: new Uint8Array(4) } } };
const full = { ...draft, payloadDigest: 'full', receipt: fullReceipt, candidate: { source: draft.candidate.source }, reviewOverride: 'keep-size' };
const work: ProjectMethodKeepWork = { jobId: 'job', ordinal: 0, title: 'Photo', workingBytes: 1,
  target: { documentRefId: 'photo', headTileDocumentId: 'tile', revisionAtAdd: null, versionCount: 0, sourceJson: '{}' } as ProjectMethodKeepWork['target'] };

beforeAll(async () => {
  vi.stubGlobal('OffscreenCanvas', class {});
  vi.stubGlobal('addEventListener', (_type: string, handler: typeof io.handler) => { io.handler = handler; });
  vi.stubGlobal('postMessage', (message: unknown) => { io.posted.push(message); });
  await import('./projectMethodKeep.worker');
});
beforeEach(() => {
  io.candidate = draft;
  io.materialized = full;
  io.reviewRasterValid = false;
  io.posted = [];
  io.throwPrepare = false;
  io.shades = { now: 0, earlier: 0, beforeAveraging: 0 };
  io.listCasHashes.mockClear();
});

async function keep(request: ProjectMethodKeepWork = work): Promise<ProjectMethodKeepWorkResult> {
  await io.handler!({ data: request });
  expect(io.posted).toHaveLength(1);
  return io.posted[0] as ProjectMethodKeepWorkResult;
}

it('reports the receipt and review override of a full-size result it built itself', async () => {
  const result = await keep();
  expect(result).toMatchObject({ jobId: 'job', ordinal: 0, payloadDigest: 'draft', rasterPayloadDigest: 'full' });
  expect(result.fullSize).toEqual({ receipt: fullReceipt, reviewOverride: 'keep-size' });
});

it('reports no review override when the built result has none', async () => {
  const { reviewOverride: _none, ...plain } = full;
  io.materialized = plain;
  expect((await keep()).fullSize).toEqual({ receipt: fullReceipt });
});

it('reports nothing when the host handed it the full-size raster (the host told the record already) or none was needed', async () => {
  io.reviewRasterValid = true;
  const handed = await keep({ ...work, reviewRaster: { draftDigest: 'draft', plan: {} as never, record: full as never } });
  expect(handed).not.toHaveProperty('fullSize');
  expect(handed).toMatchObject({ rasterPayloadDigest: 'full' });
  io.posted = [];
  io.candidate = { ...draft, candidate: { source: draft.candidate.source } };
  const direct = await keep();
  expect(direct).not.toHaveProperty('fullSize');
  expect(direct).not.toHaveProperty('rasterPayloadDigest');
});

it('keeps the rest of its answer as before: the same fields beside the new one', async () => {
  const { fullSize, ...rest } = await keep();
  expect(fullSize).toBeDefined();
  expect(Object.keys(rest).sort()).toEqual(['candidateId', 'jobId', 'ordinal', 'originalSnapshot', 'payloadDigest', 'rasterPayloadDigest',
    'snapshot', 'thumbnail', ...('timings' in rest ? ['timings'] : [])].sort());
});

it('leaves a 16-bit photo, and one with named selections, to the editor, which keeps them', async () => {
  try {
    io.bitDepth = 16;
    expect(await keep()).toBeNull();
    io.posted = [];
    io.bitDepth = undefined;
    io.savedSelections = [{ name: 'Sky' }];
    expect(await keep()).toBeNull();
  } finally {
    io.bitDepth = undefined;
    io.savedSelections = undefined;
  }
});

it('lists CAS hashes once across multiple keeps in one worker lifetime and invalidates the cache on error', async () => {
  // Force a fresh cache by triggering a preparation error first, then clear the mock counter.
  io.throwPrepare = true;
  await io.handler!({ data: work });
  expect(io.posted).toEqual([null]);
  io.throwPrepare = false;
  io.posted = [];
  io.listCasHashes.mockClear();

  for (let i = 0; i < 5; i++) {
    io.posted = [];
    const result = await keep({ ...work, ordinal: i });
    expect(result.ordinal).toBe(i);
  }
  expect(io.listCasHashes).toHaveBeenCalledTimes(1);

  // An error clears the cached key set so the next keep rescans CAS fresh.
  io.throwPrepare = true;
  io.posted = [];
  await io.handler!({ data: work });
  expect(io.posted).toEqual([null]);
  io.throwPrepare = false;
  io.posted = [];
  await keep();
  expect(io.listCasHashes).toHaveBeenCalledTimes(2);
});

it.each([[0, -1, true], [0, 0, false], [1, -1, false]])(
  'prepares a photo that only drew as saved before small layers were averaged (%i shades off, result made %i ms from the change): %s',
  async (off, age, prepared) => {
    io.shades = { now: 9, earlier: 9, beforeAveraging: off };
    io.endedAt = SMALL_LAYERS_AVERAGED_AT + age;
    await io.handler!({ data: work });
    expect(io.posted[0] !== null).toBe(prepared);
  });

it('takes a linked photo that the decoder gets as another file for the unchanged one it is, and still refuses a changed one', async () => {
  io.source = { sourceIdentity: 'photo', decoder: 'file', revision: 'file:5:1', originalByteDigest: 'digest' };
  // A WebP stored turned: what reaches the decoder is a PNG made from it.
  io.decodeToDocument.mockImplementation(async (_file: File, _resources, _upload, { decodeSurface }) => {
    await decodeSurface({}, Uint8Array.of(0xff));
    return { document: { id: 'doc', name: 'Photo', revision: 1, selection: null, layers: [] } };
  });
  const linked = (byte: number) => ({ ...work, target: { ...work.target, headTileDocumentId: null },
    sourceHandle: { getFile: async () => new File([Uint8Array.of(byte)], 'a.webp', { lastModified: 5 }) } }) as unknown as ProjectMethodKeepWork;
  await io.handler!({ data: linked(1) });
  await expect(io.decodeToDocument.mock.results[0]!.value).resolves.toMatchObject({ document: { id: 'doc' } });
  await io.handler!({ data: linked(0xff) });
  expect(io.decodeToDocument).toHaveBeenCalledOnce();
  io.source = {};
});
