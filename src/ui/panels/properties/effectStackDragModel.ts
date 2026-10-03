import type { Document } from '@/model/Document';
import type { EffectDropPosition } from '@/model/EditorValueTypes';
import { findLayerById } from '@/model/Layer';
import type { useEditorStore } from '@/state/editorStore';

type EditorState = ReturnType<typeof useEditorStore.getState>;

export interface EffectStackDragOwner {
  readonly document: WeakRef<Document>;
  readonly history: WeakRef<EditorState['history']>;
  readonly selectedLayers: WeakRef<EditorState['selectedLayerIds']>;
  readonly editTarget: WeakRef<NonNullable<EditorState['activeEditTarget']>> | null;
  readonly documentId: string;
  readonly layerId: string;
  readonly sourceId: string;
  readonly selectedEffectId: string | null;
  readonly revision: number;
  readonly replacementEpoch: number;
  readonly experienceMode: EditorState['experienceMode'];
  readonly essentialPanel: EditorState['activeEssentialPanel'];
  readonly showPanels: boolean;
  readonly token: string;
}

export interface EffectStackDragDestination {
  readonly nodeId: string;
  readonly position: EffectDropPosition;
  readonly index: number;
}

export function effectDragPanelAvailable(state: EditorState): boolean {
  return !state.hubOpen && !state.zenMode
    && (state.experienceMode === 'essentials' ? state.activeEssentialPanel === 'properties' : !state.collapsedPanels.properties)
    && !state.effectDraft && !state.opacityDraft
    && !state.automationDocumentIsolationActive && !state.automationIsolationQuarantine;
}

/** Weak witnesses prevent an interrupted gesture from retaining the native stack or History. */
export function captureEffectStackDrag(state: EditorState, sourceId: string): EffectStackDragOwner | null {
  const layer = findLayerById(state.document?.layers, state.activeLayerId);
  if (!state.document || !layer || !effectDragPanelAvailable(state)
    || layer.effects.filter((node) => node.id === sourceId).length !== 1) return null;
  return {
    document: new WeakRef(state.document), history: new WeakRef(state.history),
    selectedLayers: new WeakRef(state.selectedLayerIds),
    editTarget: state.activeEditTarget ? new WeakRef(state.activeEditTarget) : null,
    documentId: state.document.id, layerId: layer.id, sourceId, selectedEffectId: state.selectedEffectId,
    revision: state.document.revision, replacementEpoch: state.documentReplacementEpoch,
    experienceMode: state.experienceMode, essentialPanel: state.activeEssentialPanel, showPanels: state.showPanels,
    token: crypto.randomUUID(),
  };
}

/** Publication can normalize selection objects; their values must still describe the original context. */
export function effectStackDragContextMatches(owner: EffectStackDragOwner, state: EditorState): boolean {
  const selected = owner.selectedLayers.deref();
  const editTarget = owner.editTarget?.deref() ?? null;
  return effectDragPanelAvailable(state) && state.document?.id === owner.documentId
    && state.documentReplacementEpoch === owner.replacementEpoch && state.activeLayerId === owner.layerId
    && state.selectedEffectId === owner.selectedEffectId && state.experienceMode === owner.experienceMode
    && state.activeEssentialPanel === owner.essentialPanel && state.showPanels === owner.showPanels
    && selected !== undefined && selected.length === state.selectedLayerIds.length
    && selected.every((id, index) => id === state.selectedLayerIds[index])
    && (owner.editTarget === null ? state.activeEditTarget === null
      : editTarget !== null && state.activeEditTarget !== null
        && editTarget.kind === state.activeEditTarget.kind && editTarget.layerId === state.activeEditTarget.layerId);
}

export function effectStackDragOwnsState(owner: EffectStackDragOwner, state: EditorState): boolean {
  return effectStackDragContextMatches(owner, state) && owner.document.deref() === state.document
    && state.document?.revision === owner.revision && owner.history.deref() === state.history
    && owner.selectedLayers.deref() === state.selectedLayerIds
    && (owner.editTarget === null ? state.activeEditTarget === null : owner.editTarget.deref() === state.activeEditTarget);
}

/** Match native above/below insertion, omitting placements that leave the processing order unchanged. */
export function effectStackDragDestination(
  owner: EffectStackDragOwner, state: EditorState, targetId: string, position: EffectDropPosition,
): EffectStackDragDestination | null {
  if (!effectStackDragOwnsState(owner, state) || targetId === owner.sourceId) return null;
  const effects = findLayerById(state.document?.layers, owner.layerId)?.effects;
  if (!effects || effects.filter((node) => node.id === owner.sourceId).length !== 1
    || effects.filter((node) => node.id === targetId).length !== 1) return null;
  const from = effects.findIndex((node) => node.id === owner.sourceId);
  const to = effects.findIndex((node) => node.id === targetId);
  const insertion = to + (position === 'below' ? 1 : 0);
  const index = from < insertion ? insertion - 1 : insertion;
  return index === from ? null : { nodeId: targetId, position, index };
}
