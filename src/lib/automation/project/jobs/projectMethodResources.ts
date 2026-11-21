import type { ProjectMethodNativePixels } from './projectMethodNativePixels';
import type { Document } from '@/model/Document';
import { useEditorStore, type CompletedDocumentResourceCommandOptions } from '@/state/editorStore';
import type { LocalMethodCandidate } from '@/lib/automation/generalImage/methodLocalRunner';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import { buildProjectMethodResources, type ProjectMethodResourcePort } from './projectMethodResultResources';

export { projectMethodResultDocument, type ProjectMethodResourcePort } from './projectMethodResultResources';

/** Called at Keep, never during staging. Sources stay intact; framing is a transform and tone stays nodes. */
export function applyProjectMethodCandidate(candidate: LocalMethodCandidate, before: Document, renderer: ProjectMethodResourcePort,
  options?: CompletedDocumentResourceCommandOptions, preparedPixels?: ProjectMethodNativePixels) {
  if (useEditorStore.getState().document !== before) return null;
  let retained: ReturnType<typeof buildProjectMethodResources> | null =
    buildProjectMethodResources(candidate, before, preparedPixels, true);
  const { after, memoryBytes } = retained;
  const ids = retained.rasters.map(raster => raster.id);
  const dispose = () => { for (const id of ids) renderer.disposeLayerResource(id); renderer.invalidate(); };
  const upload = () => {
    if (!retained) throw new Error(COPY.retiredResources);
    retained.upload(renderer);
  };
  try {
    upload();
    const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(COPY.keep, before, after, upload, dispose, [], memoryBytes,
      { ...options, disposeRetainedSnapshots: () => { retained = null; options?.disposeRetainedSnapshots?.(); } });
    if (!witness) { dispose(); retained = null; return null; }
    return { witness, before, after: useEditorStore.getState().document!, command: useEditorStore.getState().history.undoStack.at(-1)! };
  } catch (error) {
    if (useEditorStore.getState().document === before) { dispose(); retained = null; }
    throw error;
  }
}
