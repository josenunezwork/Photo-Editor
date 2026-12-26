/**
 * Files that hold layers, read as the editor opens them: for Revert to Saved, and for work that changes a project's photos
 * without a person opening them. Decoded like a photo, such a file comes out as one flat picture, or not at all.
 */
import type { MutableRefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import { isTiffSignature } from '@/lib/image/openableImageFile';
import { createRasterSourceProvenance } from '@/lib/image/sourceProvenance';
import { LayersLeftOutError, openedWithoutLayers } from '@/lib/project/layersLeftOut';
import { loadPhotoshop } from '@/lib/project/photoshopLoader';
import { isGimpshopProjectFile, isOpenRasterFile } from '@/lib/project/projectFileKinds';
import { remapImportedDocumentIds, type Document } from '@/model/Document';
import type { SavedSelection } from '@/model/SavedSelection';
import { useEditorStore, type DocumentTransitionToken } from '@/state/editorStore';
import { isPhotoshopFileCandidate } from '@/ui/canvas/canvasFileRouting';

import type { ContextReopenSource } from './contextReopenSources';
import { installPreparedReopen, prepareContextReopen, type PreparedReopenLayers } from './contextRestoreSource';
import { DOCUMENT_IO_ERROR_COPY } from './documentIoErrorCopy';
import { FileOpenRefusal } from './fileOpenRefusal';

export type LayeredFile = Extract<ContextReopenSource, { readonly kind: 'project' | 'openraster' | 'photoshop' }>;

export interface ReadLayers {
  /** Its layers have ids of their own, so they can lie beside the ones on screen. */
  readonly document: Document;
  readonly savedSelections: readonly SavedSelection[];
  /** The file holds layers that `document` has not. */
  readonly leftOut: boolean;
  /** Puts the layers on the graphics card. `own` hears of each before anything is uploaded, so a failure can free them. */
  readonly upload: (renderer: Compositor, own: (layerId: string) => void) => void;
  /** Frees what was decoded, uploaded or not. */
  readonly close: () => void;
}

/** How the editor opens `file` as layers; null for one picture. A TIFF's content tells, even when its layers cannot be read here. */
export async function recognizeLayeredFile(file: File): Promise<LayeredFile | null> {
  if (isGimpshopProjectFile(file)) return { kind: 'project', file };
  if (isOpenRasterFile(file)) return { kind: 'openraster', file };
  if (isPhotoshopFileCandidate(file)) return { kind: 'photoshop', file, layeredTiff: false };
  try {
    if (!isTiffSignature(new Uint8Array(await file.slice(0, 4).arrayBuffer()))) return null;
  } catch {
    // What is wrong with a file that cannot be read is for the opening to say.
    return null;
  }
  const { tiffHoldsPhotoshopLayers } = await import('@/lib/image/tiffLayers');
  return await tiffHoldsPhotoshopLayers(file) ? { kind: 'photoshop', file, layeredTiff: true } : null;
}

/** Whether the file holds layers the reader had to leave out. Of a CMYK file (color mode 4) it reads only the finished picture. */
function lacksLayers({ document, report }: PreparedReopenLayers): boolean {
  if (!report) return false;
  const read = new Set(document.layers.map(({ id }) => id));
  // The Photoshop reader names the layer in its warning; the OpenRaster reader has two kinds of warning for it.
  return report.colorMode === 4 || report.warnings.some(({ code, layerId }) => (
    layerId === undefined ? code === 'layer-omitted-from-document' || code === 'unsupported-stack-element' : !read.has(layerId)
  ));
}

export async function readLayers(layered: LayeredFile, maxTextureSize: number): Promise<ReadLayers> {
  // The reader refuses it too, but only after the whole file is in memory.
  if (layered.kind === 'photoshop' && !layered.layeredTiff && layered.file.size > (await loadPhotoshop()).MAX_PHOTOSHOP_FILE_BYTES) {
    throw new FileOpenRefusal(DOCUMENT_IO_ERROR_COPY.largePhotoshop);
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
      document, savedSelections: selections?.saved ?? [], leftOut: lacksLayers(prepared), close: prepared.close,
      upload: (renderer, own) => {
        for (const layer of document.layers) own(layer.id);
        installPreparedReopen(prepared, document, renderer);
      },
    };
  } catch (error) {
    prepared.close();
    throw error;
  }
}

/**
 * For a copy that is saved before anyone has seen it: every layer the file holds, or a refusal. `admit` throws for a photo
 * the caller has no use for, before its layers take room on the graphics card.
 */
export async function loadEveryLayer(layered: LayeredFile, renderer: Compositor, own: (layerId: string) => void,
  admit?: (document: Document) => void): Promise<Document> {
  const { close, document, leftOut, upload } = await readLayers(layered, renderer.caps.maxTextureSize);
  try {
    admit?.(document);
    if (leftOut) throw new LayersLeftOutError();
    upload(renderer, own);
    return document;
  } finally { close(); }
}

/** For work that opens a file through the editor and saves the photo before anyone has seen it: refuses one whose layers cannot all be read. */
export async function assertEveryLayerReadable(file: File, maxTextureSize: number): Promise<void> {
  const layered = await recognizeLayeredFile(file);
  // A `.gimpshop` holds nothing the editor cannot read.
  if (!layered || layered.kind === 'project') return;
  const { close, leftOut } = await readLayers(layered, maxTextureSize);
  close();
  if (leftOut) throw new LayersLeftOutError();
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

/**
 * Opens a photo in the tab that an automation run or Ask borrows for a moment, with every layer the file holds, or refuses:
 * without some it would look different too, and nobody is there to be told. Only a TIFF whose layers cannot be read opens
 * all the same, as its finished picture. That is right to look at or export, and noted, so it is never saved over the photo.
 */
export async function openWithLayers(file: File, { compositorRef, openPicture, setLoadedDocument, transitionToken }: LayeredTab): Promise<void> {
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
  const { close, document, leftOut, savedSelections, upload } = read;
  const owned: string[] = [];
  try {
    if (leftOut) throw new LayersLeftOutError();
    upload(renderer, (layerId) => { owned.push(layerId); });
    setLoadedDocument(document, { dirty: false, savedProjectName: null, transitionToken, initialSavedSelections: savedSelections, reopenSource: layered });
  } catch (error) {
    for (const layerId of owned) renderer.disposeLayerResource(layerId);
    throw error;
  } finally { close(); }
}
