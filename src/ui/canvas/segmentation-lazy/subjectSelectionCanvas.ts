import type { SubjectBackgroundSource } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation';
import type { Compositor } from '@/engine/Compositor';
import { createSubjectSelection } from '@/lib/selection/subjectSelection';
import { useEditorStore } from '@/state/editorStore';
import type { Document } from '@/model/Document';
import { startSubjectCutoutIdle } from './subjectCutoutIdle';
import type { SelectionCombineMode } from '@/model/Selection';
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
  let warming = false;
  const read = (): SubjectBackgroundSource | null => {
    const state = useEditorStore.getState(), renderer = readRenderer(), document = state.document;
    if (!renderer || !document || editIsActive() || state.studioPublicationTransitionQuarantine) return null;
    let publicationToken = publicationTokens.get(state.history);
    if (!publicationToken) { publicationToken = {}; publicationTokens.set(state.history, publicationToken); }
    return { publicationToken, publicationEpoch: state.documentReplacementEpoch, identity: document, revision: document.revision, width: document.width, height: document.height,
      sourceTier: 'S0', versionKey: subjectPhotoContentKey(document, renderer), cacheScope: renderer };
  };
  const selection = createSubjectSelection({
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
      // Shader compilation is synchronous; idle preparation leaves it for the explicit selection command.
      // Offscreen composite sampling preserves GL state, so idle warming must not mark the canvas dirty
      // and trip its own frame-activity guard into an abort-and-reschedule loop.
      if (!warming) {
        renderer.warmSubjectCutoutGpuRefiner();
        markDirty();
      }
      return sample;
    },
    capturePreviewAsync: async (source, signal) => {
      const renderer = readRenderer(), document = useEditorStore.getState().document;
      if (!renderer || document !== source.identity) return null;
      if (typeof renderer.captureCompositeSampleAsync !== 'function') {
        const sample = renderer.captureCompositeSample(withoutSelection(document), 1500);
        if (!warming) {
          renderer.warmSubjectCutoutGpuRefiner();
          markDirty();
        }
        return sample;
      }
      const sample = await renderer.captureCompositeSampleAsync(withoutSelection(document), 1500, signal);
      if (!sample || signal.aborted || useEditorStore.getState().document !== source.identity) return null;
      if (!warming) {
        renderer.warmSubjectCutoutGpuRefiner();
        markDirty();
      }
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
      let refusalReason: import('@/ui/projects/marketplace-batch-lazy/subjectCutout').SubjectCutoutRefusalReason | null = null;
      const outcome = await computeSubjectCutout(
        { ...source, rgba, documentId: useEditorStore.getState().document?.id ?? '' },
        signal,
        undefined,
        { retainRuntime: true, onRefusalReason: reason => { refusalReason = reason; } },
      );
      return outcome ?? (refusalReason ? { alpha: null, refusalReason } : null);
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
  return { ...selection,
    async warmPhoto(signal: AbortSignal) {
      warming = true;
      try { await selection.warmPhoto(signal); }
      finally { warming = false; }
    },
    async warmModel(signal: AbortSignal) {
      const { warmSubjectCutoutRuntime } = await import('@/ui/projects/marketplace-batch-lazy/subjectCutout');
      await warmSubjectCutoutRuntime(signal);
    },
  };
}


export function createCanvasSubjectSelectionController(readRenderer: () => Compositor | null,
  ports: () => { editIsActive(): boolean; canWarm(): boolean; notify(message: string): void; markDirty(): void }) {
  let selecting = false;
  const service = createCanvasSubjectSelection(readRenderer, () => ports().editIsActive(), message => ports().notify(message), () => ports().markDirty());
  const idle = startSubjectCutoutIdle({
    canRun: () => !selecting && ports().canWarm(),
    version: () => {
      const document = useEditorStore.getState().document, renderer = readRenderer();
      return document && renderer ? subjectPhotoContentKey(document, renderer) : null;
    },
    warmModel: signal => service.warmModel(signal),
    warmPhoto: signal => service.warmPhoto(signal),
  });
  return {
    pause: idle.pause,
    resume: idle.resume,
    async select(target: 'subject' | 'background', mode: SelectionCombineMode, signal: AbortSignal) {
      selecting = true; idle.pause();
      try { return await service.select(target, mode, signal); }
      finally { selecting = false; idle.resume(); }
    },
    dispose() { idle.dispose(); service.dispose(); },
  };
}
