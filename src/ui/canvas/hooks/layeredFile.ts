/**
 * Files that hold layers, read as the editor opens them: for Revert to Saved, and for work that changes a project's photos
 * without a person opening them. Decoded like a photo, such a file comes out as one flat picture, or not at all.
 */
import type { MutableRefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import { isTiffSignature } from '@/lib/image/openableImageFile';
import { createRasterSourceProvenance } from '@/lib/image/sourceProvenance';
import { isModulePreloadError } from '@/lib/platform/errorLog';
import { TextureLimitError } from '@/lib/platform/gpuTextureLimits';
import { OpeningCancelled } from '@/lib/platform/openingWait';
import { LayersLeftOutError, openedWithoutLayers, PhotoLeftAloneError, unseenLosses, type UnseenLoss } from '@/lib/project/layersLeftOut';
import { loadPhotoshop, PhotoshopSupportUnavailableError } from '@/lib/project/photoshopLoader';
import { isGimpshopProjectFile, isOpenRasterFile } from '@/lib/project/projectFileKinds';
import { effectivelyVisibleLayers } from '@/lib/stampVisible';
import { remapImportedDocumentIds, type Document } from '@/model/Document';
import type { SavedSelection } from '@/model/SavedSelection';
import { useEditorStore, type DocumentTransitionToken } from '@/state/editorStore';
import { isPhotoshopFileCandidate } from '@/ui/canvas/canvasFileRouting';

import type { ContextReopenSource } from './contextReopenSources';
import { installPreparedReopen, prepareContextReopen, type PreparedReopenLayers } from './contextRestoreSource';
import { DOCUMENT_IO_ERROR_COPY } from './documentIoErrorCopy';
import { FileOpenRefusal } from './fileOpenRefusal';
import { looksDifferentFrom } from './photoshopLayersOnScreen';

export type LayeredFile = Extract<ContextReopenSource, { readonly kind: 'project' | 'openraster' | 'photoshop' }>;

export interface ReadLayers {
  /** Its layers have ids of their own, so they can lie beside the ones on screen. */
  readonly document: Document;
  readonly savedSelections: readonly SavedSelection[];
  readonly loss: LossOnReading;
  /** Puts the layers on the graphics card. `own` hears of each before anything is uploaded, so a failure can free them. */
  readonly upload: (renderer: Compositor, own: (layerId: string) => void) => void;
  /** Refuses a Photoshop file whose uploaded layers look different here than its finished picture: nobody would see it. */
  readonly assertLooksAsSaved: (renderer: Compositor) => Promise<void>;
  /** Frees what was decoded, uploaded or not. */
  readonly close: () => void;
}

/** What of the file `document` has not: `leftOut` when the picture misses it or looks different without it. */
type LossOnReading = UnseenLoss & { readonly leftOut: boolean };

/** How the editor opens `file` as layers; null for one picture. A TIFF's content tells, even when its layers cannot be read here. */
export async function recognizeLayeredFile(file: File): Promise<LayeredFile | null> {
  if (isGimpshopProjectFile(file)) return { kind: 'project', file };
  if (isOpenRasterFile(file)) return { kind: 'openraster', file };
  if (isPhotoshopFileCandidate(file)) return { kind: 'photoshop', file, layeredTiff: false };
  // A file that fails here must not pass for one picture: it may hold layers.
  if (!isTiffSignature(new Uint8Array(await file.slice(0, 4).arrayBuffer()))) return null;
  const { tiffHoldsPhotoshopLayers } = await import('@/lib/image/tiffLayers');
  return await tiffHoldsPhotoshopLayers(file) ? { kind: 'photoshop', file, layeredTiff: true } : null;
}

function lossOnReading({ document, report }: PreparedReopenLayers): LossOnReading {
  if (!report) return { bits: null, editing: false, leftOut: false };
  const shown = new Set(effectivelyVisibleLayers(document).map(({ id }) => id));
  const losses = report.warnings.filter(({ loses }) => loses !== undefined);
  return {
    bits: report.bits > 8 ? report.bits : null,
    editing: losses.length > 0,
    // An OpenRaster file does not say which layer looks different, so it counts as one that is shown.
    leftOut: losses.some(({ layerId, loses }) => loses === 'part' || (loses === 'look' && (layerId === undefined || shown.has(layerId)))),
  };
}

export async function readLayers(layered: LayeredFile, maxTextureSize: number): Promise<ReadLayers> {
  // The reader refuses it too, but only after the whole file is in memory.
  if (layered.kind === 'photoshop' && !layered.layeredTiff) {
    const { MAX_PHOTOSHOP_FILE_BYTES: limit } = await loadPhotoshop();
    if (layered.file.size > limit) throw new FileOpenRefusal(DOCUMENT_IO_ERROR_COPY.largePhotoshop(limit));
  }
  const prepared = await prepareContextReopen(layered, { maxTextureSize });
  if (prepared.kind !== 'layers') throw new Error('The file did not open as layers.');
  try {
    const selections = await prepared.readSelections?.();
    let source = prepared.document;
    if (layered.kind === 'photoshop') {
      const sourceProvenance = await createRasterSourceProvenance(layered.file, 'open', await layered.file.arrayBuffer());
      source = { ...source, layers: source.layers.map((layer) => (layer.type === 'raster' ? { ...layer, sourceProvenance } : layer)) };
    }
    const { document: remapped } = remapImportedDocumentIds(source);
    const document = selections ? selections.select(remapped) : remapped;
    return {
      document, savedSelections: selections?.saved ?? [], loss: lossOnReading(prepared), close: prepared.close,
      upload: (renderer, own) => {
        for (const layer of document.layers) own(layer.id);
        installPreparedReopen(prepared, document, renderer);
      },
      assertLooksAsSaved: async (renderer) => {
        const { finishedPicture: picture } = prepared;
        if (picture && await looksDifferentFrom({ width: picture.width, height: picture.height, data: picture.data }, document, renderer)) throw new LayersLeftOutError();
      },
    };
  } catch (error) {
    prepared.close();
    throw error;
  }
}

/** Nobody sees this photo open: one that misses something is refused, and what cannot be seen is for its save to say. */
function unseenOf({ bits, editing, leftOut }: LossOnReading): UnseenLoss | null {
  if (leftOut) throw new LayersLeftOutError();
  return bits !== null || editing ? { bits, editing } : null;
}

function admitUnseen(document: Document, loss: LossOnReading): void {
  const unseen = unseenOf(loss);
  if (unseen) unseenLosses.set(document.id, unseen);
}

/**
 * For a copy that is saved before anyone has seen it: every layer the file holds, or a refusal. `admit` throws for a photo
 * the caller has no use for, before its layers take room on the graphics card.
 */
export async function loadEveryLayer(layered: LayeredFile, renderer: Compositor, own: (layerId: string) => void,
  admit?: (document: Document) => void): Promise<Document> {
  const { assertLooksAsSaved, close, document, loss, upload } = await readLayers(layered, renderer.caps.maxTextureSize);
  try {
    admit?.(document);
    admitUnseen(document, loss);
    upload(renderer, own);
    await assertLooksAsSaved(renderer);
    return document;
  } finally { close(); }
}

/**
 * For work that opens a file through the editor and saves the photo before anyone has seen it: what the save has to say, by
 * `unseenLosses`. Refuses a file whose layers cannot all be read.
 */
export async function readUnseenLoss(file: File, maxTextureSize: number): Promise<UnseenLoss | null> {
  const layered = await recognizeLayeredFile(file);
  // A `.gimpshop` holds nothing the editor cannot read.
  if (!layered || layered.kind === 'project') return null;
  const { close, loss } = await readLayers(layered, maxTextureSize);
  close();
  return unseenOf(loss);
}

export interface LayeredTab {
  readonly compositorRef: MutableRefObject<Compositor | null>;
  /** Opens the file in the same tab as one picture. */
  readonly openPicture: () => Promise<void>;
  readonly setLoadedDocument: (document: Document, options: {
    dirty: false;
    savedProjectName: null;
    transitionToken: DocumentTransitionToken;
    initialSavedSelections: readonly SavedSelection[];
    reopenSource: ContextReopenSource;
  }) => void;
  readonly transitionToken: DocumentTransitionToken;
}

/** A failure that every other photo would meet too, or that has its own words already. */
const isNotTheFiles = (error: unknown): boolean => error instanceof PhotoLeftAloneError || error instanceof TextureLimitError
  || error instanceof OpeningCancelled || error instanceof PhotoshopSupportUnavailableError || isModulePreloadError(error);

/**
 * Opens a photo in the tab that an automation run or Ask borrows for a moment, with every layer the file holds. One that
 * misses something, or cannot be read, is left alone with the reason, and the run goes on. Only a TIFF whose layers cannot
 * be read opens all the same, as its finished picture. That is right to look at or export, and noted, so it is never saved
 * over the photo.
 */
export async function openWithLayers(file: File, tab: LayeredTab): Promise<void> {
  try {
    await openFile(file, tab);
  } catch (error) {
    throw isNotTheFiles(error) || tab.compositorRef.current?.isContextLost() ? error : new PhotoLeftAloneError(`Could not open "${file.name}".`);
  }
}

async function openFile(file: File, { compositorRef, openPicture, setLoadedDocument, transitionToken }: LayeredTab): Promise<void> {
  const renderer = compositorRef.current;
  const layered = renderer && await recognizeLayeredFile(file);
  if (!layered) {
    await openPicture();
    return;
  }
  let read: ReadLayers;
  try {
    read = await readLayers(layered, renderer.caps.maxTextureSize);
  } catch (error) {
    if (layered.kind !== 'photoshop' || !layered.layeredTiff) throw error;
    // The first image of a TIFF is its finished picture.
    const { document: before } = useEditorStore.getState();
    await openPicture();
    const { document } = useEditorStore.getState();
    if (document && document !== before) openedWithoutLayers.documentId = document.id;
    return;
  }
  const { assertLooksAsSaved, close, document, loss, savedSelections, upload } = read;
  const owned: string[] = [];
  try {
    admitUnseen(document, loss);
    upload(renderer, (layerId) => { owned.push(layerId); });
    await assertLooksAsSaved(renderer);
    setLoadedDocument(document, { dirty: false, savedProjectName: null, transitionToken, initialSavedSelections: savedSelections, reopenSource: layered });
  } catch (error) {
    for (const layerId of owned) renderer.disposeLayerResource(layerId);
    throw error;
  } finally { close(); }
}
