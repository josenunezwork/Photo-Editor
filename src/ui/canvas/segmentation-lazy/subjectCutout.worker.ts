import type { FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import type { BusySubjectSceneEvidence } from '@/lib/marketplace/busySceneCutout';
import {
  computeSubjectCutout,
  warmSubjectCutoutRuntime,
  configureSubjectCutoutRuntime,
  type SubjectCutoutRefusalReason,
} from '@/ui/projects/marketplace-batch-lazy/subjectCutoutLocal';
import type { SubjectFinishPorts, ThingCutOut } from '@/lib/selection/subjectFinish';
import type { PhotoPart } from '@/lib/selection/thingFromCloseLook';
import type { SubjectCutoutWorkerRequest, SubjectCutoutWorkerResponse, SubjectFinishAnswer } from './subjectCutoutWorkerClient';
import { measurePhotoMessage, type PhotoMeasurementWorkerRequest } from '@/lib/library/photoMeasurementWorker';
import { analyzeProjectPhotoSubject } from './projectPhotoSubjectAnalyzer';
import type { LocalSegmentationRuntime } from './localSegmentationRuntime';

const jobs = new Map<number, AbortController>();
let peopleRuntime: LocalSegmentationRuntime | null = null;
let peopleWasmUrl: string | null = null;

/**
 * Runs the project run's people check (`detectProjectPhotoPeople`) off the page main thread,
 * reusing one LiteRT runtime in this worker across all photos in a batch.
 */
async function runPeopleCheck(
  data: Extract<SubjectCutoutWorkerRequest, { kind: 'people-check' }>,
): Promise<SubjectCutoutWorkerResponse> {
  try {
    const origin = typeof self.location?.origin === 'string' ? self.location.origin : null;
    if (origin && new URL(data.wasmUrl).origin !== origin) {
      throw new Error('Local model assets must be on this device.');
    }
    const [{ detectProjectPhotoPeople, localProjectPhotoPeopleModel }, { LocalSegmentationRuntime: Runtime }] = await Promise.all([
      import('./projectPhotoSubjectAnalyzer'),
      import('./localSegmentationRuntime'),
    ]);
    if (!peopleRuntime || peopleWasmUrl !== data.wasmUrl) {
      peopleRuntime?.dispose();
      peopleRuntime = new Runtime({ wasmUrl: data.wasmUrl });
      peopleWasmUrl = data.wasmUrl;
    }
    const verdict = await detectProjectPhotoPeople(data.frame, localProjectPhotoPeopleModel(peopleRuntime));
    return { id: data.id, ok: true, kind: 'people-check', verdict };
  } catch (error) {
    peopleRuntime?.dispose();
    peopleRuntime = null;
    peopleWasmUrl = null;
    return { id: data.id, ok: false, error: error instanceof Error ? error.message : 'people-check-unavailable' };
  }
}

/**
 * Runs a single 256×256 multiclass people inference pass in this worker's retained LiteRT runtime
 * and transfers the raw 256×256×6 logits back to the caller (used for clothing/hair recolor masks).
 */
async function runPeopleClasses(
  data: Extract<SubjectCutoutWorkerRequest, { kind: 'people-classes' }>,
  signal: AbortSignal,
): Promise<{ response: SubjectCutoutWorkerResponse; transfer: Transferable[] }> {
  try {
    const origin = typeof self.location?.origin === 'string' ? self.location.origin : null;
    if (origin && new URL(data.wasmUrl).origin !== origin) {
      throw new Error('Local model assets must be on this device.');
    }
    const { LocalSegmentationRuntime: Runtime } = await import('./localSegmentationRuntime');
    if (signal.aborted) return { response: { id: data.id, ok: false, error: 'cancelled' }, transfer: [] };
    if (!peopleRuntime || peopleWasmUrl !== data.wasmUrl) {
      peopleRuntime?.dispose();
      peopleRuntime = new Runtime({ wasmUrl: data.wasmUrl });
      peopleWasmUrl = data.wasmUrl;
    }
    const logits = await peopleRuntime.classScores(data.rgba256, signal);
    const transfer = logits.buffer instanceof ArrayBuffer ? [logits.buffer] : [];
    return { response: { id: data.id, ok: true, kind: 'people-classes', logits }, transfer };
  } catch (error) {
    if (!signal.aborted) {
      peopleRuntime?.dispose();
      peopleRuntime = null;
      peopleWasmUrl = null;
    }
    return {
      response: { id: data.id, ok: false, error: error instanceof Error ? error.message : 'people-classes-unavailable' },
      transfer: [],
    };
  }
}

/**
 * Runs overlapping-tile face detection for Edit ▸ Hide Private Details… off the main thread,
 * reusing this worker's LiteRT selfie runtime and streaming per-tile progress back to the dialog.
 */
async function runFindFaces(
  data: Extract<SubjectCutoutWorkerRequest, { kind: 'find-faces' }>,
  signal: AbortSignal,
): Promise<{ response: SubjectCutoutWorkerResponse; transfer: Transferable[] }> {
  try {
    const origin = typeof self.location?.origin === 'string' ? self.location.origin : null;
    if (origin && new URL(data.wasmUrl).origin !== origin) {
      throw new Error('Local model assets must be on this device.');
    }
    const [{ findFacesInTiledFrame }, { LocalSegmentationRuntime: Runtime }] = await Promise.all([
      import('@/lib/pixelOps/hidePrivate/findPrivateFaces'),
      import('./localSegmentationRuntime'),
    ]);
    if (signal.aborted) return { response: { id: data.id, ok: false, error: 'cancelled' }, transfer: [] };
    if (!peopleRuntime || peopleWasmUrl !== data.wasmUrl) {
      peopleRuntime?.dispose();
      peopleRuntime = new Runtime({ wasmUrl: data.wasmUrl });
      peopleWasmUrl = data.wasmUrl;
    }
    const runtime = peopleRuntime;
    const faces = await findFacesInTiledFrame(
      data.frame,
      data.docWidth,
      data.docHeight,
      (rgba256, tileSignal) => runtime.classScores(rgba256, tileSignal),
      signal,
      (fraction) => {
        if (!signal.aborted) {
          self.postMessage({ id: data.id, ok: true, kind: 'find-faces-progress', fraction } satisfies SubjectCutoutWorkerResponse);
        }
      },
    );
    const transfer = faces
      .map((face) => face.mask.alpha.buffer)
      .filter((buf): buf is ArrayBuffer => buf instanceof ArrayBuffer);
    return { response: { id: data.id, ok: true, kind: 'find-faces', faces }, transfer };
  } catch (error) {
    if (!signal.aborted) {
      peopleRuntime?.dispose();
      peopleRuntime = null;
      peopleWasmUrl = null;
    }
    return {
      response: { id: data.id, ok: false, error: error instanceof Error ? error.message : 'face-finder-unavailable' },
      transfer: [],
    };
  }
}

/** Runs Smooth Skin detection and refinement off the main thread, sharing this worker's LiteRT runtime. */
async function runSmoothSkin(
  data: Extract<SubjectCutoutWorkerRequest, { kind: 'smooth-skin' }>,
  signal: AbortSignal,
): Promise<{ response: SubjectCutoutWorkerResponse; transfer: Transferable[] }> {
  try {
    const origin = typeof self.location?.origin === 'string' ? self.location.origin : null;
    if (origin && new URL(data.wasmUrl).origin !== origin) throw new Error('Local model assets must be on this device.');
    const [{ findSkinInRuntime }, { LocalSegmentationRuntime: Runtime }] = await Promise.all([
      import('@/ui/canvas/smooth-skin-lazy/findSkinRuntime'),
      import('./localSegmentationRuntime'),
    ]);
    const getRuntime = async () => {
      if (!peopleRuntime || peopleWasmUrl !== data.wasmUrl) {
        peopleRuntime?.dispose();
        peopleRuntime = new Runtime({ wasmUrl: data.wasmUrl });
        peopleWasmUrl = data.wasmUrl;
      }
      return peopleRuntime;
    };
    const skin = await findSkinInRuntime(data.photo, data.document, getRuntime, signal, data.areaSize);
    const buffer = skin?.coverage.buffer;
    return { response: { id: data.id, ok: true, kind: 'smooth-skin', skin }, transfer: buffer instanceof ArrayBuffer ? [buffer] : [] };
  } catch (error) {
    if (!signal.aborted) { peopleRuntime?.dispose(); peopleRuntime = null; peopleWasmUrl = null; }
    return { response: { id: data.id, ok: false, error: error instanceof Error ? error.message : 'smooth-skin-unavailable' }, transfer: [] };
  }
}

/** A pick's subject matte from the same model a page-side pick loads, kept loaded here between clicks. */
const retainedCutout = (source: Parameters<typeof computeSubjectCutout>[0], signal: AbortSignal) =>
  computeSubjectCutout(source, signal, undefined, { retainRuntime: true });

/** Starts a photo's subject matte for Ask Point ahead of the first click; answers once it is ready (or failed). */
async function preparePointObject(data: Extract<SubjectCutoutWorkerRequest, { kind: 'point-object-prepare' }>): Promise<SubjectCutoutWorkerResponse> {
  try {
    const job = await import('./pointObjectWorkerJob');
    // Taken right after the job module loads (the only await before it), as a pick's are, so a pick posted right after
    // finds these pixels; one that still wins the race answers sample-missing and the client resends them.
    if (!job.admitPointObjectSample(data.job)) return { id: data.id, ok: true, kind: 'point-object-prepare', prepared: false };
    await configureSubjectCutoutRuntime(data.wasmUrl);
    const prepared = await job.preparePointObjectCutout({ ...data.job, sample: null }, retainedCutout);
    return { id: data.id, ok: true, kind: 'point-object-prepare', prepared };
  } catch (error) {
    return { id: data.id, ok: false, error: error instanceof Error ? error.message : 'subject-cutout-unavailable' };
  }
}

/** One Ask Point pick, next to the retained subject model. The resulting mask is transferred, not copied. */
async function runPointObject(
  data: Extract<SubjectCutoutWorkerRequest, { kind: 'point-object' }>,
  signal: AbortSignal,
): Promise<{ response: SubjectCutoutWorkerResponse; transfer: Transferable[] }> {
  try {
    // Loaded on the first pick. The pixels are taken right after it, before any other await, so picks posted back to
    // back find each other's pixels in order.
    const job = await import('./pointObjectWorkerJob');
    const sample = job.admitPointObjectSample(data.job);
    if (!sample) return { response: { id: data.id, ok: true, kind: 'point-object', pick: 'sample-missing' }, transfer: [] };
    await configureSubjectCutoutRuntime(data.wasmUrl);
    // One subject matte per photo revision, shared with a prepare and with earlier picks on the same photo.
    const pick = await job.isolatePointForAsk({ ...data.job, sample }, signal,
      job.sharedPointObjectCutout(data.job.sampleKey, retainedCutout));
    const buffer = pick.mask?.buffer;
    return { response: { id: data.id, ok: true, kind: 'point-object', pick }, transfer: buffer instanceof ArrayBuffer ? [buffer] : [] };
  } catch (error) {
    return { response: { id: data.id, ok: false, error: error instanceof Error ? error.message : 'subject-cutout-unavailable' }, transfer: [] };
  }
}

const asks = new Map<number, (answer: Omit<SubjectFinishAnswer, 'kind' | 'ask'>) => void>();
let lastAsk = 0;

/** Asks the page for the photo at its own size or a part of it, or for `seed` fitted to it there; nothing comes once the job is cancelled. */
function askPage(id: number, signal: AbortSignal, seed: Uint8Array | null, width = 0, height = 0, part?: PhotoPart): Promise<Omit<SubjectFinishAnswer, 'kind' | 'ask'>> {
  const ask = lastAsk += 1;
  return new Promise(resolve => {
    const gone = () => { asks.get(ask)?.({ photo: null, alpha: null }); };
    asks.set(ask, answer => { asks.delete(ask); signal.removeEventListener('abort', gone); resolve(answer); });
    if (signal.aborted) { gone(); return; }
    signal.addEventListener('abort', gone, { once: true });
    self.postMessage({ id, ok: true, kind: 'finish-ask', ask, seed, width, height, ...(part ? { part } : {}) } satisfies SubjectCutoutWorkerResponse);
  });
}

/** The last look at a found subject, or at the thing under a click. Its masks are transferred, not copied. */
async function runLastLook(
  data: Extract<SubjectCutoutWorkerRequest, { kind: 'finish' | 'thing' }>,
  signal: AbortSignal,
): Promise<{ response: SubjectCutoutWorkerResponse; transfer: Transferable[] }> {
  const { height, id, preview, width } = data;
  let photo: ReturnType<SubjectFinishPorts['full']> | null = null;
  const ports: SubjectFinishPorts = {
    preview: async () => preview,
    full: () => (photo ??= askPage(id, signal, null).then(answer => answer.photo)),
    part: part => askPage(id, signal, null, 0, 0, part).then(answer => answer.photo),
    refine: async (seed, grid) => (await askPage(id, signal, seed, grid.width, grid.height)).alpha,
  };
  // Each buffer once: two masks may be one and the same, and a buffer named twice makes the answer fail and the page wait for ever.
  const moved = (...masks: (Uint8Array | null | undefined)[]) => [...new Set(masks.flatMap(mask => mask?.buffer instanceof ArrayBuffer ? [mask.buffer] : []))];
  try {
    if (data.kind === 'thing') {
      const { cutThingInRing, cutThingUnderClick, draftOutlined, joinLooks } = await import('@/lib/selection/subjectFinish');
      const { told } = data;
      const thing: ThingCutOut | null = await (told && 'ring' in told ? cutThingInRing(told.ring, width, height, ports)
        : told && 'own' in told ? joinLooks(told.own, told.marked, told.close, width, height, preview, ports, told.isDrawn)
          : told ? draftOutlined(told.outline, width, height, ports)
            : cutThingUnderClick(data.x, data.y, data.withLarger, width, height, ports));
      return { response: { id, ok: true, kind: 'thing', thing }, transfer: moved(thing?.thing, thing?.larger, thing?.holes?.data, thing?.drawn?.alpha) };
    }
    const { finishFoundSubject } = await import('@/lib/selection/subjectFinish');
    const found = await finishFoundSubject(data.found, width, height, ports);
    return { response: { id, ok: true, kind: 'finish', found }, transfer: moved(found?.alpha) };
  } catch (error) {
    return { response: { id, ok: false, error: error instanceof Error ? error.message : 'subject-cutout-unavailable' }, transfer: [] };
  }
}

/** The old background out of a cut-out's edge. The squares that changed are transferred, not copied. */
async function runEdge({ id, job }: Extract<SubjectCutoutWorkerRequest, { kind: 'edge' }>): Promise<{ response: SubjectCutoutWorkerResponse; transfer: Transferable[] }> {
  try {
    const { cutoutEdge } = await import('@/lib/selection/cutoutEdgeColor');
    const tiles = cutoutEdge(job);
    return { response: { id, ok: true, kind: 'edge', tiles }, transfer: tiles.flatMap(({ pixels }) => pixels.buffer instanceof ArrayBuffer ? [pixels.buffer] : []) };
  } catch (error) {
    return { response: { id, ok: false, error: error instanceof Error ? error.message : 'subject-cutout-unavailable' }, transfer: [] };
  }
}

/** A cut-out's mask with its single strands (`keepStrands`). */
async function runStrands({ id, mask, person, photo }: Extract<SubjectCutoutWorkerRequest, { kind: 'strands' }>): Promise<{ response: SubjectCutoutWorkerResponse; transfer: Transferable[] }> {
  try {
    const { keepStrands } = await import('@/lib/selection/softStrands'), kept = keepStrands(mask, photo, person);
    return { response: { id, ok: true, kind: 'strands', mask: kept }, transfer: kept.buffer instanceof ArrayBuffer ? [kept.buffer] : [] };
  } catch (error) {
    return { response: { id, ok: false, error: error instanceof Error ? error.message : 'subject-cutout-unavailable' }, transfer: [] };
  }
}

self.onmessage = async ({ data }: MessageEvent<SubjectCutoutWorkerRequest | PhotoMeasurementWorkerRequest | SubjectFinishAnswer | { kind: 'cancel'; id: number }>) => {
  if (data.kind === 'cancel') {
    jobs.get(data.id)?.abort();
    return;
  }
  if (data.kind === 'finish-answer') {
    asks.get(data.ask)?.(data);
    return;
  }
  // Project photo measurements share this worker's segmentation code instead of shipping a second copy.
  if (data.kind === 'photo-measurement') {
    self.postMessage(await measurePhotoMessage(data, data.subject ? analyzeProjectPhotoSubject : undefined));
    return;
  }
  // A prepare is never cancelled: a later pick on the same photo waits for its matte.
  if (data.kind === 'point-object-prepare') {
    self.postMessage(await preparePointObject(data));
    return;
  }
  const controller = new AbortController();
  jobs.set(data.id, controller);
  if (data.kind === 'people-check') {
    const response = await runPeopleCheck(data);
    jobs.delete(data.id);
    self.postMessage(response);
    return;
  }
  if (data.kind === 'people-classes') {
    const { response, transfer } = await runPeopleClasses(data, controller.signal);
    jobs.delete(data.id);
    self.postMessage(response, { transfer });
    return;
  }
  if (data.kind === 'find-faces') {
    const { response, transfer } = await runFindFaces(data, controller.signal);
    jobs.delete(data.id);
    self.postMessage(response, { transfer });
    return;
  }
  if (data.kind === 'smooth-skin') {
    const { response, transfer } = await runSmoothSkin(data, controller.signal);
    jobs.delete(data.id);
    self.postMessage(response, { transfer });
    return;
  }
  if (data.kind === 'resolve-object-cutout') {
    try {
      const { resolveSubjectObjectCutout } = await import('@/ui/canvas/cutout-finder/subjectObjectCutoutChoice');
      if (controller.signal.aborted) return;
      const result = resolveSubjectObjectCutout(data.payload);
      const transfer = result.alpha?.buffer instanceof ArrayBuffer ? [result.alpha.buffer] : [];
      self.postMessage({ id: data.id, ok: true, kind: 'resolve-object-cutout', result } satisfies SubjectCutoutWorkerResponse, { transfer });
    } catch (error) {
      self.postMessage({ id: data.id, ok: false, error: error instanceof Error ? error.message : 'subject-cutout-unavailable' } satisfies SubjectCutoutWorkerResponse);
    } finally {
      jobs.delete(data.id);
    }
    return;
  }
  if (data.kind === 'point-object' || data.kind === 'finish' || data.kind === 'thing' || data.kind === 'edge' || data.kind === 'strands') {
    const { response, transfer } = data.kind === 'point-object' ? await runPointObject(data, controller.signal)
      : data.kind === 'edge' ? await runEdge(data) : data.kind === 'strands' ? await runStrands(data) : await runLastLook(data, controller.signal);
    jobs.delete(data.id);
    self.postMessage(response, { transfer });
    return;
  }
  let response: SubjectCutoutWorkerResponse;
  let personMatte = null as Uint8Array | null;
  try {
    await configureSubjectCutoutRuntime(data.wasmUrl);
    let faceGrid: FaceConfidenceGridV1 | null = null;
    let refusalReason: SubjectCutoutRefusalReason | null = null;
    let busyScene = null as BusySubjectSceneEvidence | null;
    let faceUnchecked = false;
    const result = data.kind === 'warm'
      ? (await warmSubjectCutoutRuntime(controller.signal), null)
      : await computeSubjectCutout(data.source, controller.signal, undefined, {
          retainRuntime: true,
          onFaceGrid: face => { faceGrid = face; },
          onRefusalReason: reason => { refusalReason = reason; },
          ...(data.litBackdrop ? { litBackdrop: true } : {}),
          onFaceUnchecked: () => { faceUnchecked = true; },
          ...(data.reportBusyScene ? { onBusyScene: scene => { busyScene = scene; } } : {}),
          // Copied by the cutout for this caller alone, so its buffer moves to the page instead of being cloned.
          ...(data.reportPersonMatte ? { onPersonMatte: matte => { personMatte = matte; } } : {}),
        });
    response = {
      id: data.id,
      ok: true,
      result,
      ...(faceGrid ? { faceGrid } : {}),
      ...(refusalReason ? { refusalReason } : {}),
      ...(faceUnchecked ? { faceUnchecked: true as const } : {}),
      ...(busyScene ? { busyScene } : {}),
      ...(data.kind === 'cutout' && data.reportPersonMatte ? { personMatte } : {}),
    };
  } catch (error) {
    response = { id: data.id, ok: false, error: error instanceof Error ? error.message : 'subject-cutout-unavailable' };
  } finally {
    jobs.delete(data.id);
  }
  const matteBuffer = response.ok && 'result' in response ? response.personMatte?.buffer : undefined;
  if (matteBuffer instanceof ArrayBuffer) self.postMessage(response, { transfer: [matteBuffer] });
  else self.postMessage(response);
};
