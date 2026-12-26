import type { Document } from '@/model/Document';
import { findLayerById, layerSourceSize, type Layer, type TextContent } from '@/model/Layer';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import { tryNormalizeTextUpdate } from '@/state/textStateHelpers';
import { offsetKeepingWordsOnPhoto } from '@/state/textKeptOnPhoto';
import { layerMovedToOffset } from '@/lib/layer/layerQuad';
import { sourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { planPointTextLayerV1, pointTextGrowthEligibleV1, textBoxReachV1, textBoxRoomV1 } from '@/lib/text/pointTextSourcePlan';
import { textBoxShowingWords } from '@/lib/text/textBoxGrowth';

type Editor = ReturnType<typeof useEditorStore.getState>;
export type TextMetric = 'boxWidth' | 'boxHeight' | 'x' | 'y' | 'fontSize' | 'lineHeight' | 'letterSpacing'
  | 'fontWeight' | 'fontStretch' | 'spaceBefore' | 'spaceAfter' | 'firstLineIndent' | 'baselineShift';
export const TEXT_METRIC_ENTRY_LIMIT = 32;
export interface TextMetricBounds { min: number; max: number; step: number }
export interface TextMetricOwner {
  readonly document: WeakRef<Document>;
  readonly layer: WeakRef<Layer>;
  readonly text: WeakRef<TextContent>;
  readonly history: WeakRef<Editor['history']>;
  readonly bridge: WeakRef<NonNullable<Editor['resourceBridge']>>;
  readonly replacePixels: WeakRef<NonNullable<NonNullable<Editor['resourceBridge']>['replaceLayerPixelsChecked']>> | null;
  readonly installPixels: WeakRef<NonNullable<NonNullable<Editor['resourceBridge']>['installLayerPixelsChecked']>> | null;
  readonly readTiles: WeakRef<NonNullable<NonNullable<Editor['resourceBridge']>['captureDrawableTiles']>> | null;
  readonly writeTiles: WeakRef<NonNullable<NonNullable<Editor['resourceBridge']>['restoreDrawableTiles']>> | null;
  readonly maxTextureSize: number | undefined;
  readonly selected: WeakRef<Editor['selectedLayerIds']>;
  readonly editTarget: WeakRef<NonNullable<Editor['activeEditTarget']>> | null;
  readonly documentId: string;
  readonly layerId: string;
  readonly revision: number;
  readonly epoch: number;
  readonly experienceMode: Editor['experienceMode'];
  readonly showPanels: boolean;
  readonly essentialPanel: Editor['activeEssentialPanel'];
  readonly selectedEffectId: string | null;
  readonly setter: WeakRef<Editor['setTextContent']>;
}

export function textMetricsAvailable(state: Editor): boolean {
  return !state.hubOpen && !state.zenMode && !state.automationDocumentIsolationActive
    && !state.automationIsolationQuarantine && !state.studioPublicationTransitionQuarantine
    && !state.effectDraft && !state.opacityDraft && !state.effectSoloTarget
    && !state.compareEffectsEnabled && !state.compareEffectsPeek
    && (state.experienceMode === 'essentials' ? state.activeEssentialPanel === 'properties' : !state.collapsedPanels.properties);
}

export function captureTextMetricOwner(documentId: string | null, layerId: string): TextMetricOwner | null {
  const state = useEditorStore.getState();
  const document = state.document;
  const layer = findLayerById(document?.layers, layerId);
  let matches = 0;
  for (const candidate of document?.layers ?? []) if (candidate.id === layerId) matches++;
  if (!textMetricsAvailable(state) || !document || document.id !== documentId || state.activeLayerId !== layerId
    || document.activeLayerId !== layerId || matches !== 1 || !layer?.text || layer.locked || !state.resourceBridge
    || (!state.resourceBridge.replaceLayerPixelsChecked && !state.resourceBridge.installLayerPixelsChecked)) return null;
  return {
    document: new WeakRef(document), layer: new WeakRef(layer), text: new WeakRef(layer.text),
    history: new WeakRef(state.history), bridge: new WeakRef(state.resourceBridge), selected: new WeakRef(state.selectedLayerIds),
    replacePixels: state.resourceBridge.replaceLayerPixelsChecked ? new WeakRef(state.resourceBridge.replaceLayerPixelsChecked) : null,
    installPixels: state.resourceBridge.installLayerPixelsChecked ? new WeakRef(state.resourceBridge.installLayerPixelsChecked) : null,
    readTiles: state.resourceBridge.captureDrawableTiles ? new WeakRef(state.resourceBridge.captureDrawableTiles) : null,
    writeTiles: state.resourceBridge.restoreDrawableTiles ? new WeakRef(state.resourceBridge.restoreDrawableTiles) : null,
    maxTextureSize: state.resourceBridge.maxTextureSize,
    editTarget: state.activeEditTarget ? new WeakRef(state.activeEditTarget) : null,
    documentId: document.id, layerId, revision: document.revision, epoch: state.documentReplacementEpoch,
    experienceMode: state.experienceMode, showPanels: state.showPanels, essentialPanel: state.activeEssentialPanel,
    selectedEffectId: state.selectedEffectId, setter: new WeakRef(state.setTextContent),
  };
}

function contextMatches(owner: TextMetricOwner, state: Editor): boolean {
  return textMetricsAvailable(state) && state.document?.id === owner.documentId && state.activeLayerId === owner.layerId
    && state.document.activeLayerId === owner.layerId && state.documentReplacementEpoch === owner.epoch
    && state.resourceBridge === owner.bridge.deref() && state.setTextContent === owner.setter.deref()
    && state.resourceBridge?.replaceLayerPixelsChecked === (owner.replacePixels?.deref() ?? undefined)
    && state.resourceBridge?.installLayerPixelsChecked === (owner.installPixels?.deref() ?? undefined)
    && state.resourceBridge?.captureDrawableTiles === (owner.readTiles?.deref() ?? undefined)
    && state.resourceBridge?.restoreDrawableTiles === (owner.writeTiles?.deref() ?? undefined)
    && state.resourceBridge?.maxTextureSize === owner.maxTextureSize
    && state.experienceMode === owner.experienceMode && state.showPanels === owner.showPanels
    && state.activeEssentialPanel === owner.essentialPanel && state.selectedEffectId === owner.selectedEffectId;
}

export function ownsTextMetric(owner: TextMetricOwner, state: Editor): boolean {
  const layer = findLayerById(state.document?.layers, owner.layerId);
  return contextMatches(owner, state) && state.document === owner.document.deref() && state.document?.revision === owner.revision
    && layer === owner.layer.deref() && layer?.text === owner.text.deref() && !layer?.locked
    && state.history === owner.history.deref() && state.selectedLayerIds === owner.selected.deref()
    && state.activeEditTarget === (owner.editTarget?.deref() ?? null);
}

export function parseTextMetricEntry(text: string): number | null {
  const trimmed = text.trim();
  if (text.length > TEXT_METRIC_ENTRY_LIMIT || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

export function textMetricValue(layer: Layer, field: TextMetric): number {
  const text = layer.text!;
  // Where the words start on the photo. A mask holds their layer still, so there it is the place in the layer.
  if (field === 'x' || field === 'y') return (pointTextGrowthEligibleV1(layer) ? sourceToDocumentPoint(layer, text) : text)[field];
  if (field === 'boxWidth') return text.boxWidth ?? layerSourceSize(layer).w;
  if (field === 'boxHeight') return text.boxHeight ?? layerSourceSize(layer).h;
  if (field === 'fontWeight') return text.fontWeight ?? (text.bold ? 700 : 400);
  if (field === 'fontStretch') return text.fontStretch ?? 100;
  return text[field] ?? 0;
}

function sameFields(left: object, right: object, except: readonly string[] = []): boolean {
  const keys = Reflect.ownKeys(left).filter(key => typeof key !== 'string' || !except.includes(key));
  const other = Reflect.ownKeys(right).filter(key => typeof key !== 'string' || !except.includes(key));
  return keys.length === other.length && keys.every(key => other.includes(key)
    && Object.getOwnPropertyDescriptor(left, key)?.value === Object.getOwnPropertyDescriptor(right, key)?.value);
}

/** A layer that grows gets its perspective and its adjustments' areas anew, with the same numbers each time. */
const sameNumbers = (left: unknown, right: unknown): boolean => left === right || JSON.stringify(left) === JSON.stringify(right);

/** Confirms the exact captured source plan rather than a merely compatible expansion. */
export function textMetricSuccessorMatches(after: Layer, planned: Layer): boolean {
  return !!after.text && !!planned.text && sameFields(after, planned, ['text', 'offset', 'size', 'sourceSize', 'quad', 'effects'])
    && sameNumbers(after.quad, planned.quad) && sameNumbers(after.effects, planned.effects)
    && sameFields(after.text, planned.text) && sameFields(after.offset, planned.offset)
    && sameFields(after.size, planned.size) && sameFields(after.sourceSize, planned.sourceSize);
}

/** The layer as the typed number makes it, and what is asked of its text: nothing when the words only go to another place. */
function planTextMetric(layer: Layer, text: TextContent, field: TextMetric, value: number, photo: Document, drawn: boolean)
  : Readonly<{ layer: Layer; patch: Partial<TextContent> | null }> | 'unchanged' | 'refused' {
  if ((field === 'x' || field === 'y') && pointTextGrowthEligibleV1(layer)) {
    const to = { ...layer.offset, [field]: layer.offset[field] + value - textMetricValue(layer, field) };
    // The store moves by whole pixels.
    return { patch: null, layer: layerMovedToOffset(layer, { x: Math.round(to.x), y: Math.round(to.y) }) };
  }
  const size = layerSourceSize(layer);
  const patch: Partial<TextContent> = { [field]: value };
  const room = drawn ? textBoxRoomV1(layer, photo) : size;
  const requested = tryNormalizeTextUpdate(text, patch, size.w, size.h, room);
  const baseline = tryNormalizeTextUpdate(text, {}, size.w, size.h);
  if (!requested.ok || !baseline.ok) return 'refused';
  // Compare the effective normalized dimension before a companion can turn point text into a box.
  if ((field === 'boxWidth' && requested.text.boxWidth === (baseline.text.boxWidth ?? size.w))
    || (field === 'boxHeight' && requested.text.boxHeight === (baseline.text.boxHeight ?? size.h))) return 'unchanged';
  if (sameFields(requested.text, baseline.text)) return 'unchanged';
  // Words that only have a width go on having no height of their own.
  const needsCompanion = (field === 'boxWidth' && text.boxHeight === undefined && text.boxWidth === undefined)
    || (field === 'boxHeight' && text.boxWidth === undefined);
  if (field === 'boxWidth' && needsCompanion) patch.boxHeight = size.h;
  if (field === 'boxHeight' && text.boxWidth === undefined) patch.boxWidth = size.w;
  const candidate = needsCompanion ? tryNormalizeTextUpdate(text, patch, size.w, size.h, room) : requested;
  if (!candidate.ok) return 'refused';
  if (needsCompanion && sameFields(candidate.text, baseline.text)) return 'unchanged';
  // As the store does: a drawn box grows with its words, and enlarged words stay on the photo, so the layer may move.
  const words = textBoxShowingWords(text, candidate.text, textBoxReachV1(layer, drawn ? photo : null).bottom);
  const placed = field === 'fontSize' ? { ...layer, offset: offsetKeepingWordsOnPhoto(layer, words, photo) } : layer;
  const plan = planPointTextLayerV1(placed, words);
  return plan.kind === 'refused' ? 'refused' : { layer: plan.layer, patch };
}

/** Only the store's own commands publish metrics; the exact native command witness confirms the result. */
export function applyTextMetric(owner: TextMetricOwner, field: TextMetric, value: number, bounds: TextMetricBounds,
  presented: () => boolean): 'applied' | 'unchanged' | 'refused' | 'unconfirmed' {
  const before = useEditorStore.getState();
  const layer = owner.layer.deref();
  const text = owner.text.deref();
  if (!presented() || !ownsTextMetric(owner, before) || !before.document || !layer || !text || !Number.isFinite(value)) return 'refused';
  const bounded = Math.min(bounds.max, Math.max(bounds.min, value));
  if (bounded === textMetricValue(layer, field)) return 'unchanged';
  const plan = planTextMetric(layer, text, field, bounded, before.document, before.resourceBridge !== null);
  if (typeof plan === 'string') return plan;
  if (!presented() || !ownsTextMetric(owner, useEditorStore.getState())) return 'refused';
  let dispatched = false;
  let interrupted = false;
  let publishedDocument: Document | null = null;
  let publishedHistory: Editor['history'] | null = null;
  const successor = (state: Editor): boolean => {
    const document = state.document;
    const target = findLayerById(document?.layers, owner.layerId);
    const selected = owner.selected.deref();
    const edit = owner.editTarget?.deref() ?? null;
    return contextMatches(owner, state) && document !== null && document !== before.document && document.revision === owner.revision + 1
      && !!target?.text && !target.locked && sameFields(before.document!, document, ['layers', 'revision'])
      && textMetricSuccessorMatches(target, plan.layer)
      && document.layers.length === before.document!.layers.length
      && before.document!.layers.every((entry, index) => document.layers[index] === (entry === layer ? target : entry))
      && selected !== undefined && selected.length === state.selectedLayerIds.length
      && selected.every((id, index) => id === state.selectedLayerIds[index])
      && (edit === null ? state.activeEditTarget === null : state.activeEditTarget !== null
        && sameFields(edit, state.activeEditTarget));
  };
  const available = (state: Editor): boolean => ownsTextMetric(owner, state)
    || (dispatched && state.document === publishedDocument && successor(state)
      && (state.history === before.history || state.history === publishedHistory));
  const stop = useEditorStore.subscribe((next, previous) => {
    if (next.document !== previous.document) {
      if (!dispatched || publishedDocument || previous.document !== before.document || previous.history !== before.history
        || next.history !== before.history || !successor(next)) interrupted = true;
      else publishedDocument = next.document;
    }
    if (next.history !== previous.history) {
      const command = next.history.undoStack[next.history.undoStack.length - 1];
      const retained = next.history.undoStack.length - 1;
      const offset = before.history.undoStack.length - retained;
      if (!publishedDocument || publishedHistory || previous.history !== before.history || previous.document !== publishedDocument
        || next.document !== publishedDocument || !command || before.history.undoStack.includes(command) || before.history.redoStack.includes(command)
        || next.history.redoStack.length !== 0 || offset < 0 || next.history.maxDepth !== before.history.maxDepth
        || next.history.maxMemoryBytes !== before.history.maxMemoryBytes
        || !next.history.undoStack.every((entry, index) => index === retained || entry === before.history.undoStack[offset + index])) interrupted = true;
      else publishedHistory = next.history;
    }
    if (!available(previous) || !available(next) || !available(useEditorStore.getState()) || !presented()) interrupted = true;
  });
  try {
    if (interrupted || !presented() || !ownsTextMetric(owner, useEditorStore.getState())) return 'refused';
    dispatched = true;
    if (plan.patch) before.setTextContent(owner.layerId, plan.patch);
    else before.setLayerOffset(owner.layerId, plan.layer.offset);
    const after = useEditorStore.getState();
    // Too large for the memory limit or the device: the store has said so, and what helps.
    if (!interrupted && after.document === before.document && after.history === before.history) return 'unchanged';
    const command = commandPublishedForDocument(after.document);
    return !interrupted && presented() && successor(after)
      && command !== null && after.history.undoStack[after.history.undoStack.length - 1] === command
      && after.document === publishedDocument && after.history === publishedHistory
      && !before.history.undoStack.includes(command) && !before.history.redoStack.includes(command) ? 'applied' : 'unconfirmed';
  } catch { return dispatched ? 'unconfirmed' : 'refused'; }
  finally { stop(); }
}
