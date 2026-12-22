import type { SubjectBackgroundSource } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation';
import type { Compositor } from '@/engine/Compositor';
import { labelComponents } from '@/lib/marketplace/morphology';
import { createSubjectSelection, type SubjectSelectionPorts } from '@/lib/selection/subjectSelection';
import { useEditorStore } from '@/state/editorStore';
import type { Document } from '@/model/Document';
import { startSubjectCutoutIdle } from './subjectCutoutIdle';
import { combineSelectionsOwned, createSelectionFromNormalizedMask, type Selection, type SelectionCombineMode } from '@/model/Selection';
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

export type SubjectPartsChoice = 'all' | 'largest';
export type ReviewedSubjectReceiver = (source: Document, selection: Selection) => boolean;

export interface SubjectPartsReview {
  readonly mode: SelectionCombineMode;
  preview(choice: SubjectPartsChoice): Selection | null;
  keep(): boolean;
}

function separateLargestPart(selection: Selection): Selection | null {
  const { width, height, bounds, data } = selection;
  if (!bounds) return null;
  const { x, y, w, h } = bounds;
  const covered = new Uint8Array(w * h);
  for (let row = 0; row < h; row++) {
    const offset = (y + row) * width + x;
    for (let col = 0; col < w; col++) {
      if (data[offset + col]! > 0) covered[row * w + col] = 1;
    }
  }
  // Label all positive coverage so the largest part retains its soft edges.
  const { labels, components } = labelComponents(covered, w, h);
  if (components.length < 2) return null;
  const largest = components.reduce((best, part) => part.pixels > best.pixels ? part : best);
  const box = largest.box;
  const isolated = new Float32Array(data.length);
  for (let row = box.y; row < box.y + box.height; row++) {
    const offset = (y + row) * width + x;
    for (let col = box.x; col < box.x + box.width; col++) {
      if (labels[row * w + col] === largest.id) isolated[offset + col] = data[offset + col]!;
    }
  }
  return createSelectionFromNormalizedMask(width, height, isolated, selection.feather,
    { x: x + box.x, y: y + box.y, w: box.width, h: box.height });
}

export function createCanvasSubjectSelection(readRenderer: () => Compositor | null, editIsActive: () => boolean, notify: (message: string) => void, markDirty: () => void) {
  let warming = false;
  let reviewEpoch = 0;
  const read = (): SubjectBackgroundSource | null => {
    const state = useEditorStore.getState(), renderer = readRenderer(), document = state.document;
    if (!renderer || !document || editIsActive() || state.studioPublicationTransitionQuarantine) return null;
    let publicationToken = publicationTokens.get(state.history);
    if (!publicationToken) { publicationToken = {}; publicationTokens.set(state.history, publicationToken); }
    return { publicationToken, publicationEpoch: state.documentReplacementEpoch, identity: document, revision: document.revision, width: document.width, height: document.height,
      sourceTier: 'S0', versionKey: subjectPhotoContentKey(document, renderer), cacheScope: renderer };
  };
  const validate = (source: SubjectBackgroundSource) => {
    const live = read();
    return live && live.identity === source.identity && live.revision === source.revision && live.versionKey === source.versionKey
      && live.cacheScope === source.cacheScope && live.publicationToken === source.publicationToken && live.publicationEpoch === source.publicationEpoch;
  };
  const publish = (source: SubjectBackgroundSource, selection: Selection, mode: SelectionCombineMode, label: string) => {
    if (!validate(source)) return false;
    const state = useEditorStore.getState();
    if (mode === 'replace') state.setSelectionDirect(selection, label);
    else state.applySelection(selection, mode, label);
    markDirty();
    const after = useEditorStore.getState().document;
    return !!after && after.id === state.document?.id && after.revision !== source.revision && after.selection !== null;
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
    captureAsync: async (source, signal) => {
      const renderer = readRenderer(), document = useEditorStore.getState().document;
      if (!renderer || document !== source.identity) return null;
      if (typeof renderer.captureCompositeSampleAsync !== 'function') {
        const sample = renderer.captureCompositeSample(withoutSelection(document), Math.max(source.width, source.height));
        markDirty();
        return sample.data;
      }
      // Same full-size exact-texel read as `capture`, through PBO + fence instead of a synchronous readPixels.
      const sample = await renderer.captureCompositeSampleAsync(withoutSelection(document), Math.max(source.width, source.height), signal);
      if (!sample || signal.aborted || useEditorStore.getState().document !== source.identity
        || sample.width !== source.width || sample.height !== source.height) return null;
      // The async read restores GL state; idle warming must not trip its own frame-activity guard.
      if (!warming) markDirty();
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
      const result = await renderer.refineSubjectCutoutGpu(withoutSelection(document), seed, grid, signal);
      if (signal.aborted) return null;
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
        { retainRuntime: true, litBackdrop: true, onRefusalReason: reason => { refusalReason = reason; } },
      );
      return outcome ?? (refusalReason ? { alpha: null, refusalReason } : null);
    },
    publish,
    notify,
  });
  return { ...selection,
    async select(target: 'subject' | 'background', mode: SelectionCombineMode, signal?: AbortSignal,
      onReview?: (review: SubjectPartsReview) => void, onCandidate?: ReviewedSubjectReceiver) {
      const epoch = ++reviewEpoch;
      if (target === 'background' || (!onReview && !onCandidate)) return selection.select(target, mode, signal);
      const accept: SubjectSelectionPorts['publish'] = (source, candidate, acceptedMode, label) => {
        if (!onCandidate) return publish(source, candidate, acceptedMode, label);
        const document = useEditorStore.getState().document;
        return !!document && validate(source) && onCandidate(document, candidate) ? 'review' : false;
      };
      const reviewOrPublish: SubjectSelectionPorts['publish'] = (source, allParts, mode, label) => {
        if (!validate(source)) return false;
        const largestPart = onReview ? separateLargestPart(allParts) : null;
        if (!onReview || !largestPart) return accept(source, allParts, mode, label);
        const preceding = useEditorStore.getState().document?.selection ?? null;
        let preview: Selection | null = null;
        onReview({
          mode,
          preview(choice) {
            preview = combineSelectionsOwned(preceding, choice === 'largest' ? largestPart : allParts, mode, source.width, source.height);
            return preview;
          },
          keep() {
            if (!preview || epoch !== reviewEpoch || signal?.aborted) return false;
            reviewEpoch += 1;
            return Boolean(accept(source, preview, 'replace', label));
          },
        });
        return 'review';
      };
      return selection.select(target, mode, signal, reviewOrPublish);
    },
    dispose() { reviewEpoch += 1; selection.dispose(); },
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
    async select(target: 'subject' | 'background', mode: SelectionCombineMode, signal: AbortSignal, onReview?: (review: SubjectPartsReview) => void, onCandidate?: ReviewedSubjectReceiver) {
      selecting = true; idle.pause();
      try { return await service.select(target, mode, signal, onReview, onCandidate); }
      finally { selecting = false; idle.resume(); }
    },
    dispose() { idle.dispose(); service.dispose(); },
  };
}
