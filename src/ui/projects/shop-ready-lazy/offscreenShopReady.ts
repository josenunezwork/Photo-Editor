import { Compositor } from '@/engine/Compositor';
import { sha256Blob } from '@/lib/automation/core/digest';
import { decodeToDocument } from '@/lib/image/open';
import { planShopReady } from '@/lib/layer/shopReadyPlan';
import { readLinkedFile } from '@/lib/library/linkedSource';
import { loadProjectDocumentSnapshotHeader, loadProjectDocumentSnapshotResource } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { LayersLeftOutError, rememberReducedBits } from '@/lib/project/layersLeftOut';
import { MODEL_START_COPY } from '@/lib/segmentation/modelStartCopy';
import { createSubjectSelection } from '@/lib/selection/subjectSelection';
import { SUBJECT_SELECTION_COPY } from '@/lib/selection/subjectSelectionCopy';
import { bumpRevision, remapImportedDocumentIds, type Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { SavedSelection } from '@/model/SavedSelection';
import type { Selection } from '@/model/Selection';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import { cutoutDoubt } from '@/tools/paint/cutoutMend';
import { loadEveryLayer, recognizeLayeredFile } from '@/ui/canvas/hooks/layeredFile';
import { captureOffscreenPhoto, type PhotoToSave } from '@/ui/canvas/hooks/photoAtSave';
import { judgeShopReady, shopReadyPhoto } from '@/ui/canvas/shop-ready-lazy/measureShopReady';
import { lookAgain, type FoundCutout } from '@/ui/canvas/shop-ready-lazy/secondLook';
import { installShopReady } from '@/ui/canvas/shop-ready-lazy/shopReadyRun';
import { assertSnapshotResourcePixels, snapshotRgbaToMask } from '@/ui/canvas/snapshot/snapshotEncode';
import { hydratedSnapshotDocument, uploadSnapshotLayers } from '@/ui/canvas/snapshot/snapshotLayerHydration';

import { PROJECT_SHOP_READY_COPY as COPY } from './projectShopReadyCopy';

/** Why a photo stays as it is. */
export class HeldBack extends Error {}
/** Why no photo can be made now. */
export class CannotRun extends Error {}

export interface FoundPhoto {
  readonly document: Document;
  /** What its version in the project holds; a linked file's are not read. */
  readonly savedSelections?: readonly SavedSelection[];
  readonly cutout: FoundCutout;
  /** Names the bytes of a linked file as they were read; null for a photo kept in the project. */
  readonly fileDigest: string | null;
  release(): void;
}

/** The finder Select Subject uses, on a photo that is not open. */
export async function findIn(renderer: Compositor, document: Document, signal: AbortSignal): Promise<FoundCutout> {
  const { height, revision, width } = document;
  const whole = Math.max(width, height);
  const source = { identity: document, revision, width, height, sourceTier: 'S0' as const, cacheScope: renderer };
  const sample = (edge: number, stop: AbortSignal) => renderer.captureCompositeSampleAsync(document, edge, stop);
  let selection: Selection | null = null, refusal: string | null = null;
  const finder = createSubjectSelection({
    read: () => source,
    capture: () => renderer.captureCompositeSample(document, whole).data,
    captureAsync: async (_source, stop) => (await sample(whole, stop))?.data ?? null,
    capturePreview: () => renderer.captureCompositeSample(document, 1500),
    capturePreviewAsync: (_source, stop) => sample(1500, stop),
    refineFullFromSource: (_source, seed, grid, stop) => renderer.refineSubjectCutoutGpu(document, seed, grid, stop),
    // A large photo is looked at small: `working` has the size of `rgba`, not the photo's.
    cutout: async (working, rgba, stop) => {
      const { computeSubjectCutout } = await import('@/ui/projects/marketplace-batch-lazy/subjectCutout');
      let refusalReason: import('@/ui/projects/marketplace-batch-lazy/subjectCutout').SubjectCutoutRefusalReason | null = null;
      const found = await computeSubjectCutout({ width: working.width, height: working.height, rgba, documentId: document.id }, stop, undefined,
        { retainRuntime: true, litBackdrop: true, onRefusalReason: (reason) => { refusalReason = reason; } });
      return found ?? (refusalReason ? { alpha: null, refusalReason } : null);
    },
    publish: (_source, found) => { selection = found; return 'review'; },
    fitEdge: async (_source, subject) => {
      const edge = await import('@/lib/selection/hardCutoutEdge');
      return edge.hasHardOutline(subject, width, height) ? edge.fitHardCutoutEdge(subject, renderer.captureCompositeSample(document, whole)) : subject;
    },
    finish: async (_source, found, stop) => {
      const { finishSubject } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
      return finishSubject(found, width, height, {
        preview: () => sample(1500, stop),
        full: () => sample(whole, stop),
        refine: async (seed, grid) => {
          const fitted = await renderer.refineSubjectCutoutGpu(document, seed, grid, stop);
          if (fitted || stop.aborted) return fitted;
          const photo = await sample(whole, stop);
          const { refineFullSubjectCutout } = await import('@/lib/automation/agent/creativePartner/regions/subjectCutoutFull');
          return photo && refineFullSubjectCutout(width, height, photo.data, seed, grid, stop);
        },
      }, stop);
    },
    notify: (message) => { refusal = message; },
  });
  try {
    await finder.select('subject', 'replace', signal);
    signal.throwIfAborted();
    const found = selection as Selection | null;
    if (found) return { selection: found, doubt: cutoutDoubt(found, finder.isUnsure()) };
    if (refusal === MODEL_START_COPY.message) throw new CannotRun(MODEL_START_COPY.message);
    if (refusal === SUBJECT_SELECTION_COPY.moreThanOneProduct) return { selection: null, doubt: { kind: 'several' } };
    if (refusal === SUBJECT_SELECTION_COPY.noSubject) return { selection: null, doubt: { kind: 'nothing' } };
    throw new HeldBack(COPY.reasons.failed);
  } finally { finder.dispose(); }
}

/** The one photo this works on. Throws why the document is held back. */
function requirePhoto(document: Document): Layer {
  const photo = shopReadyPhoto(document);
  if (typeof photo === 'string') throw new HeldBack(COPY.reasons[photo]);
  return photo;
}

/** Makes project photos on a canvas of its own, so the photo open in the editor is never touched. The next product may be looked for while one is made. */
export function createOffscreenShopReady() {
  const renderer = new Compositor(document.createElement('canvas'));
  const bridge: Pick<LayerResourceBridge, 'createLayer' | 'createMask' | 'deleteMask' | 'disposeLayer' | 'installLayerPixelsChecked'
    | 'readMaskPixels' | 'replaceLayerPixelsChecked' | 'uploadMask' | 'uploadMaskTopDown'> = {
    createLayer: (layer, fill) => renderer.createLayerTexture(layer, fill),
    createMask: (layer, fill) => renderer.createMask(layer, fill),
    deleteMask: (layerId) => renderer.deleteMaskResource(layerId),
    disposeLayer: (layerId) => renderer.disposeLayerResource(layerId),
    installLayerPixelsChecked: (layer, width, height, pixels) => renderer.installLayerPixelsChecked(layer, width, height, pixels),
    // The frame cuts the masks of hidden groups and adjustment layers too.
    readMaskPixels: (layer) => renderer.readMaskPixelsSrgb(layer),
    replaceLayerPixelsChecked: (layer, width, height, pixels) => renderer.replaceLayerPixelsChecked(layer, width, height, pixels),
    uploadMask: (layerId, width, height, data) => { renderer.uploadMaskData(layerId, width, height, data); },
    uploadMaskTopDown: (layerId, width, height, data) => { renderer.uploadMaskDataTopDown(layerId, width, height, data); },
  };
  const { maxTextureSize } = renderer.caps;

  async function load(ref: LibraryDocumentRef, signal: AbortSignal): Promise<Omit<FoundPhoto, 'cutout'>> {
    const owned = new Set<string>();
    const release = () => { for (const id of owned) renderer.disposeLayerResource(id); owned.clear(); };
    try {
      if (ref.source.kind === 'snapshot') {
        const { tileDocumentId } = ref.source;
        const header = await loadProjectDocumentSnapshotHeader(tileDocumentId);
        signal.throwIfAborted();
        if (!header) throw new HeldBack(COPY.reasons.file);
        const runtime = remapImportedDocumentIds({ ...header.document, selection: null });
        requirePhoto(runtime.document);
        const uploadResult = await uploadSnapshotLayers(renderer, header, runtime, (id) => loadProjectDocumentSnapshotResource(tileDocumentId, id),
          { assertSize: assertSnapshotResourcePixels, toMask: snapshotRgbaToMask }, (id) => owned.add(id));
        signal.throwIfAborted();
        return { document: hydratedSnapshotDocument(runtime.document, uploadResult), savedSelections: header.savedSelections, fileDigest: null, release };
      }
      const read = await readLinkedFile(ref.source, { mustBe: ref, prompt: true, stillWanted: () => !signal.aborted });
      signal.throwIfAborted();
      if (!read.ok) throw new HeldBack(read.reason === 'replaced' ? read.error.message : COPY.reasons.file);
      const layered = await recognizeLayeredFile(read.file);
      const fileDigest = await sha256Blob(read.file);
      const { document: opened, warning } = layered
        ? { document: await loadEveryLayer(layered, renderer, (id) => owned.add(id), requirePhoto), warning: null }
        : await decodeToDocument(read.file, renderer.resources, (id, image) => renderer.uploadImageToLayer(id, image),
          { maxTextureSize, allowTextureLimitResize: false, preserveExistingResources: true });
      for (const { id } of opened.layers) owned.add(id);
      const extraNotes = !layered
        ? await (await import('@/lib/image/openDiagnosis')).openedImageNotes(read.file)
        : undefined;
      rememberReducedBits(opened, warning, extraNotes);
      signal.throwIfAborted();
      return { document: { ...opened, selection: null, name: ref.title }, fileDigest, release };
    } catch (error) {
      release();
      if (signal.aborted || error instanceof HeldBack) throw error;
      throw new HeldBack(error instanceof LayersLeftOutError ? COPY.reasons.layered : COPY.reasons.file);
    }
  }

  /** Reads a photo and finds its product; the caller releases it. One at a time. Throws why it is held back. */
  async function find(ref: LibraryDocumentRef, signal: AbortSignal): Promise<FoundPhoto> {
    const loaded = await load(ref, signal);
    try { return { ...loaded, cutout: await lookAgain(loaded.document, await findIn(renderer, loaded.document, signal), renderer, signal) }; } catch (error) {
      loaded.release();
      throw error;
    }
  }

  /** The photo as the single command makes it, with its pixels already on their way to memory. Throws why it is held back. */
  function make({ cutout, document, savedSelections }: FoundPhoto): PhotoToSave {
    const layer = requirePhoto(document);
    const judged = judgeShopReady(document, layer, cutout, false, renderer);
    if (!judged) throw new HeldBack(COPY.reasons.failed);
    const { concern, doubt, facts, sure } = judged;
    if (doubt) throw new HeldBack(COPY.doubt(doubt));
    if (!sure) throw new HeldBack(COPY.reasons[concern ?? 'failed']);
    const plan = planShopReady(document, facts, { straighten: facts.turn !== 0, background: true, shadow: true, light: true, square: true },
      { maxTextureSize, reach: (effects, photo) => renderer.effectReach(effects, photo) });
    if (!plan) throw new HeldBack(COPY.reasons.failed);
    try {
      installShopReady(plan, facts.cutout?.coverage ?? null, layer, bridge);
      return captureOffscreenPhoto(bumpRevision(plan.after), renderer, savedSelections?.length && plan.move
        ? plan.move.moveSavedSelections(savedSelections, { w: document.width, h: document.height }, plan.move.selectionOperation) : savedSelections);
    } finally {
      // The photo's own layer goes with `release`.
      if (plan.backdrop) renderer.disposeLayerResource(plan.backdrop.id);
      if (plan.shadow) renderer.disposeLayerResource(plan.shadow.id);
    }
  }

  return { find, make, dispose: () => { renderer.dispose(); } };
}
