import { Compositor } from '@/engine/Compositor';
import { decodeToDocument } from '@/lib/image/open';
import { isSvgFile } from '@/lib/image/imageFileSupport';
import { loadProjectDocumentSnapshotHeader, loadProjectDocumentSnapshotResource } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { rememberReducedBits } from '@/lib/project/layersLeftOut';
import { bumpRevision, remapImportedDocumentIds, type Document } from '@/model/Document';
import type { SavedSelection } from '@/model/SavedSelection';
import { refuseCameraRaw } from '@/ui/canvas/hooks/documentOpenFailure';
import { loadEveryLayer, recognizeLayeredFile } from '@/ui/canvas/hooks/layeredFile';
import { captureOffscreenPhoto, warmPhotoReads, type PhotoToSave } from '@/ui/canvas/hooks/photoAtSave';
import { assertSnapshotResourcePixels, snapshotRgbaToMask } from '@/ui/canvas/snapshot/snapshotEncode';
import { hydratedSnapshotDocument, uploadSnapshotLayers } from '@/ui/canvas/snapshot/snapshotLayerHydration';

/** A photo on the canvas nobody sees. */
export interface OffscreenPhoto {
  readonly document: Document;
  /** The canvas it is on, to read it from and to make a mask or a layer on. */
  readonly renderer: Compositor;
  /** Its pixels with `edited` in place of `document`, on their way to memory when this returns; `release` may follow at once. */
  take(edited: Document): PhotoToSave;
  release(): void;
}

export interface OffscreenPhotos {
  open(ref: LibraryDocumentRef, file: File | null): Promise<OffscreenPhoto>;
  /** Only after every photo taken has been stored. */
  dispose(): void;
}

/** The kinds of linked file that `open` reads as the editor does. An SVG opens as shapes, which only the editor makes. */
export const opensOffscreen = (file: File | null): boolean => file === null || !isSvgFile(file);

/** Opens project photos on a canvas of its own: the photo in the editor and the page on screen stay as they are, and photos may overlap. */
export async function createOffscreenPhotos(): Promise<OffscreenPhotos> {
  const renderer = new Compositor(document.createElement('canvas'));
  // Without it each read holds the page until the graphics card has answered.
  await warmPhotoReads(renderer).catch(() => undefined);
  const { colorBufferFloat, maxTextureSize } = renderer.caps;

  const load = async (ref: LibraryDocumentRef, file: File | null, own: (layerId: string) => void): Promise<{
    readonly document: Document; readonly savedSelections?: readonly SavedSelection[];
  }> => {
    if (file) {
      await refuseCameraRaw(file);
      const layered = await recognizeLayeredFile(file);
      if (layered) return { document: await loadEveryLayer(layered, renderer, own) };
      const { document: opened, warning } = await decodeToDocument(file, renderer.resources, (id, image) => { own(id); renderer.uploadImageToLayer(id, image); }, {
        maxTextureSize, allowTextureLimitResize: false, preserveExistingResources: true,
        uploadDeepToLayer: colorBufferFloat ? (id, pixels) => { own(id); renderer.uploadDeepPixelsToLayer(id, pixels); } : undefined,
      });
      const extraNotes = await (await import('@/lib/image/openDiagnosis')).openedImageNotes(file);
      rememberReducedBits(opened, warning, extraNotes);
      return { document: opened };
    }
    if (ref.source.kind !== 'snapshot') throw new Error('A linked photo needs its file.');
    const { tileDocumentId } = ref.source;
    const header = await loadProjectDocumentSnapshotHeader(tileDocumentId);
    if (!header) throw new Error('The saved copy is not on this device.');
    const runtime = remapImportedDocumentIds(header.document);
    const uploaded = await uploadSnapshotLayers(renderer, header, runtime, (id) => loadProjectDocumentSnapshotResource(tileDocumentId, id),
      { assertSize: assertSnapshotResourcePixels, toMask: snapshotRgbaToMask }, own);
    const document = hydratedSnapshotDocument(runtime.document, uploaded);
    return { document: { ...document, name: ref.title.trim() || document.name }, savedSelections: header.savedSelections };
  };

  return {
    open: async (ref, file) => {
      const owned = new Set<string>();
      const release = () => { for (const id of owned) renderer.disposeLayerResource(id); owned.clear(); };
      try {
        const { document: opened, savedSelections } = await load(ref, file, (id) => owned.add(id));
        return {
          document: opened,
          renderer,
          take: (edited) => {
            // A layer the edit has added goes with the photo's own.
            for (const { id } of edited.layers) owned.add(id);
            return captureOffscreenPhoto(bumpRevision(edited), renderer, savedSelections);
          },
          release,
        };
      } catch (error) {
        release();
        throw error;
      }
    },
    dispose: () => { renderer.dispose(); },
  };
}
