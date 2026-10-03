import type { Document } from '@/model/Document';
import type { HistoryState } from './history';

declare const effectDraftToken: unique symbol;
export type EffectDraftToken = Readonly<{ [effectDraftToken]: true }>;
export type EffectDraftKind = 'param' | 'opacity';
export type EffectDraftResult = Readonly<{ status: 'previewed' | 'committed' | 'cancelled' | 'kept' | 'unchanged' | 'conflict' | 'refused'; undoReady?: boolean }>;
export type EffectDraftBeginResult = Readonly<{ status: 'started'; token: EffectDraftToken }> | Readonly<{ status: 'conflict' | 'refused' }>;

interface EffectDraftIdentity {
  readonly version: 1;
  readonly token: EffectDraftToken;
  readonly layerId: string;
  readonly nodeId: string;
  readonly kind: EffectDraftKind;
  readonly positiveRevisionFloor: number;
}
export interface ActiveEffectDraft extends EffectDraftIdentity {
  readonly phase: 'active';
  readonly before: Document;
  readonly beforeSelectedLayerIds: readonly string[];
  readonly document: WeakRef<Document> | null;
  readonly history: WeakRef<HistoryState>;
  readonly selectedLayerIds: WeakRef<string[]>;
  readonly activeLayerId: string | null;
  readonly activeEditTarget: WeakRef<object> | null;
  readonly selectedEffectId: string | null;
  readonly replacementEpoch: number;
}
export interface ConflictedEffectDraft extends EffectDraftIdentity { readonly phase: 'conflict' }
export type EffectDraft = ActiveEffectDraft | ConflictedEffectDraft;

export interface EffectDraftWitnessState {
  document: Document | null;
  history: HistoryState;
  selectedLayerIds: string[];
  activeLayerId: string | null;
  activeEditTarget: object | null;
  selectedEffectId: string | null;
  documentReplacementEpoch: number;
}

export function effectDraftWitness(state: EffectDraftWitnessState) {
  return {
    document: state.document ? new WeakRef(state.document) : null,
    history: new WeakRef(state.history),
    selectedLayerIds: new WeakRef(state.selectedLayerIds),
    activeLayerId: state.activeLayerId,
    activeEditTarget: state.activeEditTarget ? new WeakRef(state.activeEditTarget) : null,
    selectedEffectId: state.selectedEffectId,
    replacementEpoch: state.documentReplacementEpoch,
  };
}

export function ownsEffectDraft(draft: ReturnType<typeof effectDraftWitness>, state: EffectDraftWitnessState): boolean {
  return (draft.document ? draft.document.deref() === state.document : state.document === null) && draft.history.deref() === state.history
    && draft.selectedLayerIds.deref() === state.selectedLayerIds && draft.activeLayerId === state.activeLayerId
    && (draft.activeEditTarget?.deref() ?? null) === state.activeEditTarget
    && draft.selectedEffectId === state.selectedEffectId && draft.replacementEpoch === state.documentReplacementEpoch;
}

/** Recovery retains identity and a revision floor, never a rollback document or command. */
export function conflictEffectDraft(draft: EffectDraft): ConflictedEffectDraft {
  return {
    version: 1, phase: 'conflict', token: draft.token, layerId: draft.layerId, nodeId: draft.nodeId,
    kind: draft.kind, positiveRevisionFloor: draft.positiveRevisionFloor,
  };
}
