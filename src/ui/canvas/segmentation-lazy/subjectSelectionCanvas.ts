import type { SubjectBackgroundSource } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation';
import type { Compositor } from '@/engine/Compositor';
import { CREATIVE_MAX_SOURCE_PIXELS_V1 } from '@/lib/automation/agent/creative/regions/regionalPreservationBudget';
import { creativeInitialSourceShapeIsEligibleV1 } from '@/lib/automation/agent/creative/regions/regionalCorrectionAdmission';
import { classifyCreativePartnerExistingGraphV1 } from '@/lib/automation/agent/creativePartner/existingGraphAdmission';
import { createSubjectSelection } from '@/lib/selection/subjectSelection';
import { useEditorStore } from '@/state/editorStore';
import { creativePartnerDocumentWithoutSelectionV1 } from '@/ui/canvas/agent/creativePartnerSelectionContext';
import { askStarterPhotoContentKey } from '@/ui/canvas/agent/partner/askStarterThumbnails';

export function createCanvasSubjectSelection(readRenderer: () => Compositor | null, editIsActive: () => boolean, notify: (message: string) => void, markDirty: () => void) {
  const read = (): SubjectBackgroundSource | null => {
    const state = useEditorStore.getState(), renderer = readRenderer(), document = state.document;
    if (!renderer || !document || editIsActive() || state.studioPublicationTransitionQuarantine) return null;
    const plain = creativePartnerDocumentWithoutSelectionV1(document);
    const simple = creativeInitialSourceShapeIsEligibleV1(plain);
    const topology = simple ? null : classifyCreativePartnerExistingGraphV1(plain);
    const tier = topology?.code === 'topology-supported' ? topology.tier : 'S0';
    const sourceTier = tier === 'S2' && document.width * document.height > CREATIVE_MAX_SOURCE_PIXELS_V1
      && topology?.code === 'topology-supported' && topology.existingEffectCount === 0
      && topology.requiredMaskLayerIds.length === 0 && plain.layers.length === 1 ? 'S1'
      : tier === 'S4' ? 'S0' : tier;
    return { identity: document, revision: document.revision, width: document.width, height: document.height,
      sourceTier, versionKey: askStarterPhotoContentKey(plain, renderer), cacheScope: renderer };
  };
  return createSubjectSelection({
    read,
    capture: source => {
      const renderer = readRenderer(), document = useEditorStore.getState().document;
      if (!renderer || document !== source.identity) return null;
      const sample = renderer.captureCompositeSample(creativePartnerDocumentWithoutSelectionV1(document), Math.max(source.width, source.height));
      markDirty();
      return sample.data;
    },
    capturePreview: source => {
      const renderer = readRenderer(), document = useEditorStore.getState().document;
      if (!renderer || document !== source.identity) return null;
      const sample = renderer.captureCompositeSample(creativePartnerDocumentWithoutSelectionV1(document), 1500);
      renderer.warmSubjectCutoutGpuRefiner(); markDirty();
      return sample;
    },
    refineFullFromSource: async (source, seed, grid, signal) => {
      const renderer = readRenderer(), document = useEditorStore.getState().document;
      if (signal.aborted || !renderer || document !== source.identity) return null;
      const result = await renderer.refineSubjectCutoutGpu(creativePartnerDocumentWithoutSelectionV1(document), seed, grid);
      markDirty();
      return result;
    },
    cutout: async (source, rgba, signal) => {
      const { computeSubjectCutout } = await import('@/ui/projects/marketplace-batch-lazy/subjectCutout');
      return computeSubjectCutout({ ...source, rgba, documentId: useEditorStore.getState().document?.id ?? '' }, signal, undefined, { retainRuntime: true });
    },
    publish: (source, selection, mode, label) => {
      const live = read();
      if (!live || live.identity !== source.identity || live.revision !== source.revision || live.versionKey !== source.versionKey || live.cacheScope !== source.cacheScope) return false;
      const state = useEditorStore.getState();
      if (mode === 'replace') state.setSelectionDirect(selection, label);
      else state.applySelection(selection, mode, label);
      markDirty();
      return useEditorStore.getState().document?.selection !== null;
    },
    notify,
  });
}
