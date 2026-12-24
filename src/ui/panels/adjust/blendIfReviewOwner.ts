import { isRecord } from '@/lib/guards';
import type { Document } from '@/model/Document';
import { BLEND_IF_CHANNELS, DEFAULT_BLEND_IF, isDefaultBlendIf, type BlendIf, type BlendIfRange, type Layer } from '@/model/Layer';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';

type EditorState = ReturnType<typeof useEditorStore.getState>;
export type BlendIfApplyResult = 'applied' | 'unchanged' | 'refused' | 'unconfirmed';

export interface BlendIfReviewOwner {
  readonly document: WeakRef<Document>;
  readonly history: WeakRef<EditorState['history']>;
  readonly layer: WeakRef<Layer>;
  readonly selectedLayers: WeakRef<EditorState['selectedLayerIds']>;
  readonly editTarget: WeakRef<NonNullable<EditorState['activeEditTarget']>> | null;
  readonly documentId: string;
  readonly layerId: string;
  readonly revision: number;
  readonly replacementEpoch: number;
  readonly selectedEffectId: string | null;
  readonly experienceMode: EditorState['experienceMode'];
  readonly essentialPanel: EditorState['activeEssentialPanel'];
  readonly showPanels: boolean;
  readonly collapsedProperties: boolean;
  readonly original: BlendIf;
  readonly token: string;
}

function declaredFields(value: unknown, names: readonly string[]): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return (prototype === Object.prototype || prototype === null) && Reflect.ownKeys(value).length === names.length
    && names.every((name) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, name);
      return descriptor !== undefined && 'value' in descriptor && descriptor.enumerable;
    });
}

export const BLEND_IF_RANGE_FIELDS = ['blackFull', 'blackFade', 'whiteFade', 'whiteFull'] as const;

/** Validation preserves endpoint names; native normalization must never repair a reviewed candidate. */
export function boundedBlendIfRange(value: unknown): value is BlendIfRange {
  if (!declaredFields(value, BLEND_IF_RANGE_FIELDS)) return false;
  const values = BLEND_IF_RANGE_FIELDS.map((name) => value[name]);
  return values.every((stop, index) => typeof stop === 'number' && Number.isInteger(stop) && stop >= 0 && stop <= 255
    && (index === 0 || stop >= (values[index - 1] as number)));
}

export function boundedBlendIf(value: unknown): value is BlendIf {
  return declaredFields(value, ['channel', 'thisLayer', 'underlying'])
    && BLEND_IF_CHANNELS.some((channel) => channel === value.channel)
    && boundedBlendIfRange(value.thisLayer) && boundedBlendIfRange(value.underlying);
}

export function copyBlendIf(value: BlendIf): BlendIf {
  return { channel: value.channel, thisLayer: { ...value.thisLayer }, underlying: { ...value.underlying } };
}

export function blendIfSemanticallyEqual(left: BlendIf, right: BlendIf): boolean {
  return (isDefaultBlendIf(left) && isDefaultBlendIf(right)) || blendIfValuesEqual(left, right);
}

function blendIfValuesEqual(left: BlendIf, right: BlendIf): boolean {
  return left.channel === right.channel
    && BLEND_IF_RANGE_FIELDS.every((name) => left.thisLayer[name] === right.thisLayer[name] && left.underlying[name] === right.underlying[name]);
}

function panelAvailable(state: EditorState): boolean {
  return !state.hubOpen && !state.zenMode && !state.effectDraft && !state.opacityDraft
    && !state.automationDocumentIsolationActive && !state.automationIsolationQuarantine
    && !state.effectSoloTarget && !state.compareEffectsEnabled && !state.compareEffectsPeek
    && (state.experienceMode === 'essentials' ? state.activeEssentialPanel === 'properties' : !state.collapsedPanels.properties);
}

function soleLayer(state: EditorState, layerId: string): Layer | null {
  if (!state.document || !Number.isSafeInteger(state.document.revision) || state.document.revision < 0
    || state.document.activeLayerId !== layerId || state.activeLayerId !== layerId
    || state.selectedLayerIds.length !== 1 || state.selectedLayerIds[0] !== layerId) return null;
  const matches = state.document.layers.filter((layer) => layer.id === layerId);
  const layer = matches.length === 1 ? matches[0] : null;
  return layer && layer.type === 'raster' && !layer.locked
    && state.activeEditTarget !== null && state.activeEditTarget.layerId === layerId
    && (state.activeEditTarget.kind === 'layer' || layer.hasMask)
    && (layer.blendIf === undefined || boundedBlendIf(layer.blendIf)) ? layer : null;
}

/** Weak native witnesses keep loading and detached drafts independent of document and History resources. */
export function captureBlendIfReview(state: EditorState, documentId: string | null, layerId: string): BlendIfReviewOwner | null {
  const layer = soleLayer(state, layerId);
  if (!panelAvailable(state) || !layer || !state.document || state.document.id !== documentId) return null;
  return {
    document: new WeakRef(state.document), history: new WeakRef(state.history), layer: new WeakRef(layer),
    selectedLayers: new WeakRef(state.selectedLayerIds), editTarget: state.activeEditTarget ? new WeakRef(state.activeEditTarget) : null,
    documentId: state.document.id, layerId, revision: state.document.revision, replacementEpoch: state.documentReplacementEpoch,
    selectedEffectId: state.selectedEffectId, experienceMode: state.experienceMode,
    essentialPanel: state.activeEssentialPanel, showPanels: state.showPanels, collapsedProperties: state.collapsedPanels.properties,
    original: copyBlendIf(layer.blendIf ?? DEFAULT_BLEND_IF), token: crypto.randomUUID(),
  };
}

/** Native publication may normalize selection arrays while preserving the sole selected identity. */
export function blendIfContextMatches(owner: BlendIfReviewOwner, state: EditorState): boolean {
  const target = owner.editTarget?.deref() ?? null;
  return panelAvailable(state) && soleLayer(state, owner.layerId) !== null && state.document?.id === owner.documentId
    && state.documentReplacementEpoch === owner.replacementEpoch && state.selectedEffectId === owner.selectedEffectId
    && state.experienceMode === owner.experienceMode && state.activeEssentialPanel === owner.essentialPanel && state.showPanels === owner.showPanels
    && state.collapsedPanels.properties === owner.collapsedProperties
    && (owner.editTarget === null ? state.activeEditTarget === null : target !== null && state.activeEditTarget !== null
      && target.kind === state.activeEditTarget.kind && target.layerId === state.activeEditTarget.layerId);
}

export function blendIfOwnsState(owner: BlendIfReviewOwner, state: EditorState): boolean {
  const layer = owner.layer.deref();
  return blendIfContextMatches(owner, state) && owner.document.deref() === state.document && state.document?.revision === owner.revision
    && owner.history.deref() === state.history && owner.selectedLayers.deref() === state.selectedLayerIds
    && (owner.editTarget === null ? state.activeEditTarget === null : owner.editTarget.deref() === state.activeEditTarget)
    && layer !== undefined && state.document.layers.find((entry) => entry.id === owner.layerId) === layer
    && blendIfValuesEqual(layer.blendIf ?? DEFAULT_BLEND_IF, owner.original);
}

function sameOtherFields(left: object, right: object, except: readonly string[]): boolean {
  const keys = Reflect.ownKeys(left).filter((key) => typeof key !== 'string' || !except.includes(key));
  const other = Reflect.ownKeys(right).filter((key) => typeof key !== 'string' || !except.includes(key));
  return keys.length === other.length && keys.every((key) => other.includes(key)
    && Object.getOwnPropertyDescriptor(left, key)?.value === Object.getOwnPropertyDescriptor(right, key)?.value);
}

/** Observe both native publications, including trimmed History, and require the final native command witness. */
export function applyBlendIfReview(owner: BlendIfReviewOwner, candidate: BlendIf, presented: () => boolean): BlendIfApplyResult {
  const before = useEditorStore.getState();
  const originalLayer = owner.layer.deref();
  if (!presented() || !blendIfOwnsState(owner, before) || !originalLayer || !before.document || !boundedBlendIf(candidate)) return 'refused';
  if (blendIfSemanticallyEqual(owner.original, candidate)) return 'unchanged';
  let dispatched = false;
  let interrupted = false;
  let publishedDocument: Document | null = null;
  let publishedHistory: EditorState['history'] | null = null;
  const successor = (state: EditorState): boolean => {
    const document = state.document;
    const layer = document?.layers.find((entry) => entry.id === owner.layerId);
    return blendIfContextMatches(owner, state) && document !== null && document !== before.document
      && document.revision === owner.revision + 1 && layer !== undefined && layer !== originalLayer
      && sameOtherFields(before.document!, document, ['layers', 'revision'])
      && sameOtherFields(originalLayer, layer, ['blendIf'])
      && (isDefaultBlendIf(candidate) ? !Object.prototype.hasOwnProperty.call(layer, 'blendIf')
        : boundedBlendIf(layer.blendIf) && blendIfValuesEqual(layer.blendIf, candidate))
      && document.layers.length === before.document!.layers.length
      && before.document!.layers.every((entry, index) => entry === originalLayer ? document.layers[index] === layer : document.layers[index] === entry);
  };
  const available = (state: EditorState): boolean => blendIfOwnsState(owner, state)
    || (dispatched && state.document === publishedDocument && successor(state)
      && (state.history === before.history || state.history === publishedHistory));
  const unsubscribe = useEditorStore.subscribe((next, previous) => {
    if (next.document !== previous.document) {
      if (!dispatched || publishedDocument || previous.document !== before.document
        || previous.history !== before.history || next.history !== before.history || !successor(next)) interrupted = true;
      else publishedDocument = next.document;
    }
    if (next.history !== previous.history) {
      const command = next.history.undoStack[next.history.undoStack.length - 1];
      const retained = next.history.undoStack.length - 1;
      const offset = before.history.undoStack.length - retained;
      if (!publishedDocument || publishedHistory || previous.history !== before.history
        || previous.document !== publishedDocument || next.document !== publishedDocument
        || !command || before.history.undoStack.includes(command) || before.history.redoStack.includes(command)
        || next.history.redoStack.length !== 0 || offset < 0
        || next.history.maxDepth !== before.history.maxDepth || next.history.maxMemoryBytes !== before.history.maxMemoryBytes
        || !next.history.undoStack.every((entry, index) => index === retained || entry === before.history.undoStack[offset + index])) interrupted = true;
      else publishedHistory = next.history;
    }
    if (!available(previous) || !available(next) || !available(useEditorStore.getState()) || !presented()) interrupted = true;
  });
  try {
    if (interrupted || !presented() || !blendIfOwnsState(owner, useEditorStore.getState())) return 'refused';
    dispatched = true;
    useEditorStore.getState().setLayerBlendIf(owner.layerId, candidate);
    const after = useEditorStore.getState();
    const command = commandPublishedForDocument(after.document);
    return !interrupted && presented() && successor(after)
      && command !== null && after.history.undoStack[after.history.undoStack.length - 1] === command
      && after.document === publishedDocument && after.history === publishedHistory
      && !before.history.undoStack.includes(command) && !before.history.redoStack.includes(command) ? 'applied' : 'unconfirmed';
  } catch {
    return dispatched ? 'unconfirmed' : 'refused';
  } finally {
    unsubscribe();
  }
}
