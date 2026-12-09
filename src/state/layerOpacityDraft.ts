import type { Document } from '@/model/Document';
import { effectDraftWitness, ownsEffectDraft, type EffectDraftWitnessState } from './effectDraft';

declare const layerOpacityToken: unique symbol;
export type LayerOpacityToken = Readonly<{ [layerOpacityToken]: true }>;
export type LayerOpacityResult = Readonly<{
  status: 'previewed' | 'committed' | 'cancelled' | 'kept' | 'unchanged' | 'conflict' | 'refused';
  undoReady?: boolean;
}>;
export type LayerOpacityBeginResult = Readonly<{ status: 'started'; token: LayerOpacityToken }>
  | Readonly<{ status: 'conflict' | 'refused' }>;

/** The effect-draft document cursor plus every mode and authority that may not change under an opacity draft. */
export interface LayerOpacityWitnessState extends EffectDraftWitnessState {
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
    ...effectDraftWitness(state),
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
  return ownsEffectDraft(draft, state)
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
