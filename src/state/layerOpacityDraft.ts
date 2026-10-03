import type { Document } from '@/model/Document';
import type { HistoryState } from './history';

declare const layerOpacityToken: unique symbol;
export type LayerOpacityToken = Readonly<{ [layerOpacityToken]: true }>;
export type LayerOpacityResult = Readonly<{
  status: 'previewed' | 'committed' | 'cancelled' | 'kept' | 'unchanged' | 'conflict' | 'refused';
  undoReady?: boolean;
}>;
export type LayerOpacityBeginResult = Readonly<{ status: 'started'; token: LayerOpacityToken }>
  | Readonly<{ status: 'conflict' | 'refused' }>;

export interface LayerOpacityWitnessState {
  document: Document | null;
  history: HistoryState;
  selectedLayerIds: string[];
  activeLayerId: string | null;
  activeEditTarget: object | null;
  selectedEffectId: string | null;
  documentReplacementEpoch: number;
  documentStartContext: string | null;
  quickMaskActive: boolean;
  channelTarget: object;
  effectDraft: object | null;
  automationDocumentIsolationActive: boolean;
  automationIsolationQuarantine: object | null;
  studioPublicationTransitionQuarantine: object | null;
  resourceBridge: object | null;
}

export function layerOpacityWitness(state: LayerOpacityWitnessState) {
  return {
    document: state.document ? new WeakRef(state.document) : null,
    history: new WeakRef(state.history),
    selectedLayerIds: new WeakRef(state.selectedLayerIds),
    activeLayerId: state.activeLayerId,
    activeEditTarget: state.activeEditTarget ? new WeakRef(state.activeEditTarget) : null,
    selectedEffectId: state.selectedEffectId,
    replacementEpoch: state.documentReplacementEpoch,
    documentStartContext: state.documentStartContext,
    quickMaskActive: state.quickMaskActive,
    channelTarget: new WeakRef(state.channelTarget),
    effectDraft: state.effectDraft ? new WeakRef(state.effectDraft) : null,
    isolationActive: state.automationDocumentIsolationActive,
    isolationQuarantine: state.automationIsolationQuarantine ? new WeakRef(state.automationIsolationQuarantine) : null,
    publicationQuarantine: state.studioPublicationTransitionQuarantine ? new WeakRef(state.studioPublicationTransitionQuarantine) : null,
    resourceBridge: state.resourceBridge ? new WeakRef(state.resourceBridge) : null,
  };
}

export function ownsLayerOpacityDraft(draft: ReturnType<typeof layerOpacityWitness>, state: LayerOpacityWitnessState): boolean {
  return (draft.document ? draft.document.deref() === state.document : state.document === null)
    && draft.history.deref() === state.history && draft.selectedLayerIds.deref() === state.selectedLayerIds
    && draft.activeLayerId === state.activeLayerId && (draft.activeEditTarget?.deref() ?? null) === state.activeEditTarget
    && draft.selectedEffectId === state.selectedEffectId && draft.replacementEpoch === state.documentReplacementEpoch
    && draft.documentStartContext === state.documentStartContext && draft.quickMaskActive === state.quickMaskActive
    && draft.channelTarget.deref() === state.channelTarget && (draft.effectDraft?.deref() ?? null) === state.effectDraft
    && draft.isolationActive === state.automationDocumentIsolationActive
    && (draft.isolationQuarantine?.deref() ?? null) === state.automationIsolationQuarantine
    && (draft.publicationQuarantine?.deref() ?? null) === state.studioPublicationTransitionQuarantine
    && (draft.resourceBridge?.deref() ?? null) === state.resourceBridge;
}

interface LayerOpacityIdentity {
  readonly version: 1;
  readonly token: LayerOpacityToken;
  readonly requestedLayerId: string;
  readonly positiveRevisionFloor: number;
}
export interface ActiveLayerOpacityDraft extends LayerOpacityIdentity, ReturnType<typeof layerOpacityWitness> {
  readonly phase: 'active';
  readonly before: Document;
  readonly layerIds: readonly string[];
  readonly beforeSelectedLayerIds: readonly string[];
}
export interface ConflictedLayerOpacityDraft extends LayerOpacityIdentity { readonly phase: 'conflict' }
export type LayerOpacityDraft = ActiveLayerOpacityDraft | ConflictedLayerOpacityDraft;

/** A conflict retains no document, selection, History or rollback authority. */
export function conflictLayerOpacityDraft(draft: LayerOpacityDraft): ConflictedLayerOpacityDraft {
  return { version: 1, phase: 'conflict', token: draft.token, requestedLayerId: draft.requestedLayerId,
    positiveRevisionFloor: draft.positiveRevisionFloor };
}
