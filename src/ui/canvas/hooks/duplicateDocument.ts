import type { Compositor } from '@/engine/Compositor';
import { createGimpshopArchive } from '@/lib/project/gimpshop';
import { PROJECT_FILE_EXTENSION } from '@/lib/project/projectFileKinds';
import { uint8ArrayToArrayBuffer } from '@/lib/export/exportFormats';
import { duplicateLayerNameDraft } from '@/lib/layer/layerNames';
import { useEditorStore } from '@/state/editorStore';
import { viewportToSave } from '@/state/slices/viewportSlice';
import { settleMissingMasks } from '@/ui/canvas/missingLayerMasks';
import { deepSaveOptions } from './documentDepth';

/** "scene.png" becomes "scene copy", then "scene copy 2" while that one is open. */
export function duplicateDocumentName(title: string, openTitles: readonly string[]): string {
  const named = (name: string) => ({ name: name.replace(/\.[a-z0-9]{2,8}$/i, ''), parentId: null });
  return duplicateLayerNameDraft(openTitles.map(named), named(title));
}

/** The open document as a project file under another name: what Save would write, handed to a new tab instead of a disk. */
export async function captureDocumentCopy(compositor: Compositor, tabId: string, name: string, onReduced?: (layers: number) => void): Promise<File> {
  const session = useEditorStore.getState().captureDocumentSession();
  const document = session.document;
  if (!document) throw new Error('No document to duplicate.');
  const isCurrent = () => useEditorStore.getState().document === document;
  const settled = await settleMissingMasks({ document, tabId, masks: compositor, isCurrent });
  // A copy without its mask would look like a finished duplicate, so none is made.
  if (settled.unreadable.length > 0) throw new Error('A layer mask could not be read.');
  const archive = await createGimpshopArchive({
    // A copy goes its own way: a change in the poster is not meant for the other try of it.
    document: { ...settled.document, name, sizeLink: undefined },
    viewport: viewportToSave(session),
    readLayerPixels: (layer) => compositor.readLayerPixelsSrgb(layer),
    readMaskPixels: (layer) => compositor.readMaskPixelsSrgb(layer),
    savedSelections: useEditorStore.getState().savedSelectionsForDocument(document.id),
    ...deepSaveOptions(compositor, settled.document, (layerIds) => { onReduced?.(layerIds.length); }),
  });
  if (!isCurrent()) throw new Error('The document changed while it was being duplicated.');
  return new File([uint8ArrayToArrayBuffer(archive)], name + PROJECT_FILE_EXTENSION, { type: 'application/x-gimpshop' });
}
