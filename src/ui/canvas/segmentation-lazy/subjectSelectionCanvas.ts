import type { SubjectBackgroundSource } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation';
import type { Compositor } from '@/engine/Compositor';
import { createSubjectSelection } from '@/lib/selection/subjectSelection';
import { useEditorStore } from '@/state/editorStore';
import type { Document } from '@/model/Document';
import { subjectPhotoContentKey } from '@/lib/selection/subjectPhotoKey';

const publicationTokens = new WeakMap<object, object>();
const neutralDocuments = new WeakMap<Document, Document>();
function withoutSelection(document: Document): Document {
  if (document.selection === null) return document;
  const cached = neutralDocuments.get(document);
  if (cached) return cached;
  const neutral = { ...document, selection: null };
  neutralDocuments.set(document, neutral);
  return neutral;
}

export function createCanvasSubjectSelection(readRenderer: () => Compositor | null, editIsActive: () => boolean, notify: (message: string) => void, markDirty: () => void) {
  const read = (): SubjectBackgroundSource | null => {
    const state = useEditorStore.getState(), renderer = readRenderer(), document = state.document;
    if (!renderer || !document || editIsActive() || state.studioPublicationTransitionQuarantine) return null;
    let publicationToken = publicationTokens.get(state.history);
    if (!publicationToken) { publicationToken = {}; publicationTokens.set(state.history, publicationToken); }
    return { publicationToken, publicationEpoch: state.documentReplacementEpoch, identity: document, revision: document.revision, width: document.width, height: document.height,
      sourceTier: 'S0', versionKey: subjectPhotoContentKey(document, renderer), cacheScope: renderer };
  };
  return createSubjectSelection({
    read,
    capture: source => {
      const renderer = readRenderer(), document = useEditorStore.getState().document;
      if (!renderer || document !== source.identity) return null;
      const sample = renderer.captureCompositeSample(withoutSelection(document), Math.max(source.width, source.height));
      markDirty();
      return sample.data;
    },
    capturePreview: source => {
      const renderer = readRenderer(), document = useEditorStore.getState().document;
      if (!renderer || document !== source.identity) return null;
      const sample = renderer.captureCompositeSample(withoutSelection(document), 1500);
      renderer.warmSubjectCutoutGpuRefiner(); markDirty();
      return sample;
    },
    refineFullFromSource: async (source, seed, grid, signal) => {
      const renderer = readRenderer(), document = useEditorStore.getState().document;
      if (signal.aborted || !renderer || document !== source.identity) return null;
      const result = await renderer.refineSubjectCutoutGpu(withoutSelection(document), seed, grid);
      markDirty();
      return result;
    },
    cutout: async (source, rgba, signal) => {
      const { computeSubjectCutout } = await import('@/ui/projects/marketplace-batch-lazy/subjectCutout');
      return computeSubjectCutout({ ...source, rgba, documentId: useEditorStore.getState().document?.id ?? '' }, signal, undefined, { retainRuntime: true });
    },
    publish: (source, selection, mode, label) => {
      const live = read();
      if (!live || live.identity !== source.identity || live.revision !== source.revision || live.versionKey !== source.versionKey || live.cacheScope !== source.cacheScope
        || live.publicationToken !== source.publicationToken || live.publicationEpoch !== source.publicationEpoch) return false;
      const state = useEditorStore.getState();
      if (mode === 'replace') state.setSelectionDirect(selection, label);
      else state.applySelection(selection, mode, label);
      markDirty();
      const after = useEditorStore.getState().document;
      return !!after && after.id === state.document?.id && after.revision !== source.revision && after.selection !== null;
    },
    notify,
  });
}
