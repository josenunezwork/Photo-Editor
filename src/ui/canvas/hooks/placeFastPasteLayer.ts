import type { Compositor } from '@/engine/Compositor';
import { CLIPBOARD_PASTE_COPY } from '@/lib/clipboard/clipboardCopy';
import { takeFastPasteCarrier } from '@/lib/clipboard/clipboardFastPaste';
import { copiedAiMade, type CopiedRegion, type PastePlacement } from '@/lib/clipboard/pastePlacement';
import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { EFFECT_DRAFT_COPY } from '@/lib/effect/effectDraftCopy';
import { fittedStepLabels, fittedTakenOffText } from '@/lib/effect/fittedSteps';
import { PASTED_IMAGE_NAME, pastedImageName } from '@/lib/layer/layerNames';
import { LAYER_OPACITY_DRAFT_COPY } from '@/lib/layer/layerOpacityDraftCopy';
import type { ShowNotification } from '@/lib/platform/notifications';
import { OpeningCancelled } from '@/lib/platform/openingWait';
import { replaceLayers, type Document as EditorDocument } from '@/model/Document';
import { createRasterLayer, layerSourceSize, type Layer } from '@/model/Layer';
import type { Size } from '@/model/types';
import { useEditorStore, type DocumentCommitWitness } from '@/state/editorStore';
import { insertionIndexAboveActive, parentForNewLayer } from '@/state/layerStateHelpers';
import { computePixelBoundsFromRgba, copyKeptPixelBounds, seedKeptPixelBounds } from '@/ui/canvas/keptPixelBounds';

import type { LifecycleOpenOptions } from './documentIoContracts';
import { FileOpenRefusal, MemoryLimitRefusal } from './fileOpenRefusal';
import { maskedToSelection } from './pasteInto';
import { frameForPlacedImage, notePlaced, placedSetStep } from './placedSet';

export interface PlaceFastPasteParams {
  readonly file: File;
  readonly compositor: Compositor;
  readonly currentDocument: EditorDocument;
  readonly documentWitness: {
    readonly document: EditorDocument;
    readonly id: string;
    readonly revision: number;
  };
  readonly sourceDocumentEditIsActive: () => boolean;
  readonly options: LifecycleOpenOptions;
  readonly placed: (image: Size, fastRegion?: CopiedRegion | null) => PastePlacement;
  readonly showToast: ShowNotification;
  readonly commitDocumentChange: (
    label: string,
    beforeDocument: EditorDocument,
    afterDocument: EditorDocument,
    options?: Record<string, unknown>,
  ) => DocumentCommitWitness | null;
}

export type PlaceFastPasteResult =
  | { readonly kind: 'none' }
  | { readonly kind: 'placed' }
  | { readonly kind: 'fallback'; readonly file: File };

/**
 * Places an in-app Copy -> Paste directly from a GPU texture duplicate or already-read RGBA pixels,
 * skipping 24 MP PNG encode wait, system pasteboard round-trip, and PNG decode.
 */
export async function tryPlaceFastPasteLayer(params: PlaceFastPasteParams): Promise<PlaceFastPasteResult> {
  const {
    file,
    compositor,
    currentDocument,
    documentWitness,
    sourceDocumentEditIsActive,
    options,
    placed,
    showToast,
    commitDocumentChange,
  } = params;
  const fastCarrier = options.pasted ? takeFastPasteCarrier(file) : null;
  if (!fastCarrier) return { kind: 'none' };

  const assertCanPlace = (): void => {
    if (options.placing?.signal.aborted) throw new OpeningCancelled();
    if (sourceDocumentEditIsActive()) {
      throw new FileOpenRefusal(
        useEditorStore.getState().effectDraft
          ? EFFECT_DRAFT_COPY.blocked
          : useEditorStore.getState().opacityDraft
            ? LAYER_OPACITY_DRAFT_COPY.blocked
            : 'Finish or cancel the active edit before placing an image.',
      );
    }
    const liveDocument = useEditorStore.getState().document;
    if (
      liveDocument !== documentWitness.document
      || liveDocument.id !== documentWitness.id
      || liveDocument.revision !== documentWitness.revision
    ) {
      throw new FileOpenRefusal('The document changed while the image was being placed. Try again.');
    }
  };

  const { source } = fastCarrier;
  const fastSize = source.kind === 'gpu-layer'
    ? { width: source.width, height: source.height }
    : { width: source.pixels.width, height: source.pixels.height };
  const sourceTexture = source.kind === 'gpu-layer' ? compositor.resources.getTexture(source.layerId) : null;
  const canGpuDuplicate = source.kind === 'gpu-layer'
    && sourceTexture !== null
    && sourceTexture.width === source.width
    && sourceTexture.height === source.height
    && !compositor.resources.isLayerResourcePaged(source.layerId)
    && compositor.getSourceRevision(source.layerId) === source.sourceRevision;

  const canUploadPixels = source.kind === 'pixels'
    && source.pixels.data.byteLength === source.pixels.width * source.pixels.height * 4;

  if (!canGpuDuplicate && !canUploadPixels) {
    const fallbackBlob = await fastCarrier.fallback();
    if (options.placing?.signal.aborted) throw new OpeningCancelled();
    if (!fallbackBlob) throw new FileOpenRefusal('The clipboard image could not be read. Try copying again.');
    return {
      kind: 'fallback',
      file: new File([fallbackBlob], `${PASTED_IMAGE_NAME}.png`, { type: fallbackBlob.type || 'image/png' }),
    };
  }

  assertCanPlace();
  const fastAdmission = admitDocumentByteGrowth({
    beforeDocument: currentDocument,
    afterDocument: {
      ...currentDocument,
      layers: [
        ...currentDocument.layers,
        createRasterLayer({ name: 'Placed image', width: fastSize.width, height: fastSize.height }),
      ],
    },
    historyBytes: useEditorStore.getState().history.estimatedMemoryBytes,
    history: useEditorStore.getState().history,
  });
  if (!fastAdmission.admitted) throw new MemoryLimitRefusal(fastAdmission.refusal);
  assertCanPlace();
  options.placing?.keep();

  const layer = createRasterLayer({ name: PASTED_IMAGE_NAME, width: fastSize.width, height: fastSize.height });
  let replacedLayer: Layer | null = null;
  let frameLayer: Layer | undefined;
  let scaledPercent: number | null = null;
  try {
    if (canGpuDuplicate && source.kind === 'gpu-layer') {
      compositor.duplicateLayerTexture(source.layerId, layer);
      copyKeptPixelBounds(compositor, source.layerId, layer.id);
    } else if (source.kind === 'pixels') {
      compositor.uploadPixelsToLayer(layer.id, source.pixels.width, source.pixels.height, source.pixels.data);
      seedKeptPixelBounds(
        compositor,
        layer.id,
        computePixelBoundsFromRgba(source.pixels.width, source.pixels.height, source.pixels.data),
      );
    }

    const parentId = parentForNewLayer(currentDocument);
    const insertIndex = insertionIndexAboveActive(currentDocument, parentId);
    const layers = [...currentDocument.layers];
    const { frame, replaced, ...covering } = frameForPlacedImage(currentDocument, layer.size, { ...options, copiedRegion: source.region }) ?? {};
    const placement = 'size' in covering ? covering : placed(layer.size, source.region);
    const unmasked: Layer = {
      ...layer,
      ...(source.region ? (source.region.aiMade ? { aiMade: source.region.aiMade } : {}) : copiedAiMade(layer.size)),
      ...(frame ? { clipToBelow: true } : {}),
      parentId: frame ? frame.parentId : parentId,
      name: pastedImageName(currentDocument.layers),
      sourceSize: layerSourceSize(layer),
      size: { w: Math.max(1, Math.round(placement.size.w)), h: Math.max(1, Math.round(placement.size.h)) },
      offset: placement.offset,
    };
    const placedLayer = options.into ? maskedToSelection(unmasked, currentDocument, compositor) : unmasked;
    layers.splice(frame ? layers.indexOf(frame) + 1 : insertIndex, 0, placedLayer);
    frameLayer = frame;
    replacedLayer = replaced ?? null;
    scaledPercent = placement.scale < 1 ? Math.max(1, Math.floor(placement.scale * 100)) : null;

    assertCanPlace();
    if (replacedLayer) {
      useEditorStore.getState().replaceFramedPhoto(replacedLayer.id, placedLayer, 'Replace photo');
    } else {
      const step = placedSetStep(options.placedSet);
      const commitWitness = commitDocumentChange(
        options.into ? 'Paste into selection' : 'Paste image',
        currentDocument,
        { ...replaceLayers(currentDocument, layers, layer.id), ...(placedLayer.hasMask ? { selection: null } : {}) },
        { consumesFreshCanvas: true, ...step.history },
      );
      const publishedDocument = useEditorStore.getState().document;
      if (
        !commitWitness
        || commitWitness.documentId !== documentWitness.id
        || commitWitness.revision <= documentWitness.revision
        || publishedDocument?.id !== commitWitness.documentId
        || publishedDocument.revision !== commitWitness.revision
      ) {
        throw new FileOpenRefusal('The document changed while the image was being placed. Try again.');
      }
    }
  } catch (error) {
    compositor.disposeLayerResource(layer.id);
    throw error;
  }

  if (replacedLayer) {
    const lost = fittedStepLabels(replacedLayer.effects);
    if (lost.length > 0) showToast(fittedTakenOffText(lost), 'info');
    return { kind: 'placed' };
  }
  notePlaced(options.placedSet, layer.id, frameLayer, options.pasted, source.region);
  if (scaledPercent !== null) showToast(CLIPBOARD_PASTE_COPY.scaled(scaledPercent), 'info');
  return { kind: 'placed' };
}
