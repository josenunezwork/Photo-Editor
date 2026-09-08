import type { Document } from '@/model/Document';
import { activeLayerOf, layerSourceSize } from '@/model/Layer';
import { borderSelection, boundsFromMask, combineSelections, createFullSelection, featherSelection, growSelection, invertSelection, rasterizePolygon, shrinkSelection, type Selection } from '@/model/Selection';
import { layerDocumentCorners, sourceSelectionToDocument } from '@/lib/layer/layerTransform';
import { textToSelection } from '@/lib/text/textSelection';
import { savedSelectionToSelection, type SavedSelection } from '@/model/SavedSelection';
import { useEditorStore } from '@/state/editorStore';

import { parseAgentManageSelectionV1, type AgentManageSelectionV1, type AgentSelectionDocumentBindingV1 } from './agentSelection';
import { type AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { executeExactAgentDocumentCommand, type ExactAgentPublication } from '@/lib/automation/agent/execution/agentExactStoreCommand';
import { EXACT_AGENT_DOCUMENT_FINGERPRINT_MAX_BYTES } from '@/lib/automation/agent/execution/agentExactDocumentFingerprintBudget';
import type { AgentColorRangeSelectionV1 } from './agentColorRangeSelection';

const MAX_SELECTION_PIXELS = 32 * 1024 * 1024;
const MAX_SELECTION_BYTES = 128 * 1024 * 1024;
/** Bounds synchronous samples in the current non-vectorized Selection model. */
const MAX_SELECTION_SAMPLE_OPERATIONS = 150 * 1024 * 1024;

export const AGENT_SELECTION_EXECUTION_CODES_V1 = [
  'committed', 'invalid-selection', 'document-missing', 'document-changed', 'revision-changed', 'selection-missing',
  'selection-corrupt', 'no-op', 'over-budget', 'cancelled', 'lock-unavailable', 'commit-failed', 'commit-state-uncertain',
  'saved-selection-empty-slot',
  'color-range-unavailable',
  'geometry-source-unavailable',
] as const;
export type AgentSelectionExecutionCodeV1 = typeof AGENT_SELECTION_EXECUTION_CODES_V1[number];

/** Never contains local IDs, names, geometry, mask bytes, provider data, or authority. */
export interface AgentSelectionExecutionReceiptV1 {
  readonly operation: AgentManageSelectionV1['operation'];
  readonly revisionBefore: number;
  readonly revisionAfter: number;
  readonly hasSelection: boolean;
  readonly hasBounds: boolean;
}
export interface AgentSelectionExecutionResultV1 { readonly code: AgentSelectionExecutionCodeV1; readonly receipt?: AgentSelectionExecutionReceiptV1; }
export interface ExecuteAgentManageSelectionOptionsV1 {
  readonly expectedDocument?: Document;
  readonly gate?: AutomationExecutionGate;
  readonly assertActive?: () => boolean;
  readonly signal?: AbortSignal;
  readonly onExactPublication?: (publication: ExactAgentPublication) => void;
  /** Injected Canvas-only composite computation; no pixels enter this module. */
  readonly computeColorRangeSelection?: (request: AgentColorRangeSelectionV1, document: Document) => Promise<Selection | null>;
}

function frozen<T extends object>(value: T): Readonly<T> { return Object.freeze(Object.assign(Object.create(null), value)) as Readonly<T>; }
/** Ordinal lookup into one document's parking lot. Returns the entry or nothing; never a name, id, or count. */
function savedSelectionAtSlot(documentId: string, slot: number): SavedSelection | null {
  try { return useEditorStore.getState().savedSelectionsForDocument(documentId)[slot - 1] ?? null; } catch { return null; }
}
function result(code: AgentSelectionExecutionCodeV1, receipt?: AgentSelectionExecutionReceiptV1): AgentSelectionExecutionResultV1 { return frozen({ code, ...(receipt ? { receipt } : {}) }); }
function active(options: ExecuteAgentManageSelectionOptionsV1): boolean { try { return !options.signal?.aborted && (options.assertActive?.() ?? true); } catch { return false; } }

function bindingFailure(document: Document, binding: AgentSelectionDocumentBindingV1 | unknown): AgentSelectionExecutionCodeV1 | null {
  try {
    if (binding === null || typeof binding !== 'object' || Array.isArray(binding) || Object.getPrototypeOf(binding) !== Object.prototype && Object.getPrototypeOf(binding) !== null || Object.getOwnPropertySymbols(binding).length) return 'document-changed';
    const candidate = binding as Record<string, unknown>; const keys = Object.keys(candidate);
    if (keys.length !== 2 || !keys.includes('documentId') || !keys.includes('revision')) return 'document-changed';
    const id = Object.getOwnPropertyDescriptor(candidate, 'documentId'); const revision = Object.getOwnPropertyDescriptor(candidate, 'revision');
    if (!id || !revision || !('value' in id) || !('value' in revision) || typeof id.value !== 'string' || id.value !== document.id) return 'document-changed';
    return Number.isSafeInteger(revision.value) && revision.value === document.revision ? null : 'revision-changed';
  } catch { return 'document-changed'; }
}

function withinDocumentBudget(document: Document): boolean {
  return Number.isSafeInteger(document.width) && Number.isSafeInteger(document.height) && document.width > 0 && document.height > 0
    && document.width <= MAX_SELECTION_PIXELS && document.height <= MAX_SELECTION_PIXELS
    && document.width * document.height <= MAX_SELECTION_PIXELS && document.width * document.height * Float32Array.BYTES_PER_ELEMENT <= MAX_SELECTION_BYTES;
}

/** Peak live Float32 masks, including a reachable prior selection and constructor copies. */
function allocationMultiplier(operation: AgentManageSelectionV1['operation']): number {
  switch (operation) {
    case 'clear': return 0;
    case 'select-all': return 3;
    case 'invert': return 3;
    case 'feather': case 'grow': case 'shrink': return 4;
    // Decoded coverage, an optional inverted copy, the combine result, a
    // reachable prior selection, and constructor copies.
    case 'load-saved-selection': return 6;
    case 'color-range': return 4;
    case 'selection-from-geometry': return 4;
    case 'border': return 8;
  }
}

function withinOperationBudget(document: Document, operation: AgentManageSelectionV1['operation']): boolean {
  if (!withinDocumentBudget(document)) return false;
  return document.width * document.height * Float32Array.BYTES_PER_ELEMENT * allocationMultiplier(operation) <= MAX_SELECTION_BYTES;
}

/** A Clear retains the current selection in Undo, so exact publication must be possible for it. */
function clearSelectionWithinExactFingerprintBudget(document: Document): boolean {
  try {
    return document.selection === null
      || document.selection.data.byteLength <= EXACT_AGENT_DOCUMENT_FINGERPRINT_MAX_BYTES;
  } catch {
    return false;
  }
}

function featherKernelWidth(radius: number): number {
  let length = Math.ceil((radius / 3.5) * 6.5);
  length += (length + 1) % 2;
  return Math.max(3, length);
}

/** Mirrors the actual nested-loop sample counts in Selection.ts without allocating masks. */
function estimatedSampleOperations(document: Document, action: AgentManageSelectionV1): number {
  const pixels = document.width * document.height;
  switch (action.operation) {
    case 'clear': case 'select-all': return 0;
    case 'invert': return pixels;
    // Decode, optional inversion, combine, and the bounds scan.
    case 'load-saved-selection': return pixels * 4;
    case 'color-range': return pixels * 4;
    case 'selection-from-geometry': return pixels * 4;
    case 'feather': return pixels * 2 * featherKernelWidth(action.radius!);
    case 'grow': case 'shrink': return pixels * (4 * action.radius! + 2);
    case 'border': return pixels * (8 * action.radius! + 4);
  }
}

function withinComplexityBudget(document: Document, action: AgentManageSelectionV1): boolean {
  const work = estimatedSampleOperations(document, action);
  return Number.isSafeInteger(work) && work <= MAX_SELECTION_SAMPLE_OPERATIONS;
}

function sameBounds(a: Selection['bounds'], b: Selection['bounds']): boolean {
  return a === b || !!a && !!b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

/** Stored selections are untrusted project state at this automation boundary. */
function hasValidSelectionModel(selection: Selection, document: Document): boolean {
  try {
    if (selection.width !== document.width || selection.height !== document.height || !(selection.data instanceof Float32Array) || selection.data.length !== document.width * document.height || !Number.isFinite(selection.feather) || selection.feather < 0) return false;
    for (let index = 0; index < selection.data.length; index += 1) {
      const value = selection.data[index]!;
      if (!Number.isFinite(value) || value < 0 || value > 1) return false;
    }
    return sameBounds(selection.bounds, boundsFromMask(document.width, document.height, selection.data));
  } catch { return false; }
}

function sameSelection(a: Selection | null, b: Selection | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.width !== b.width || a.height !== b.height || a.feather !== b.feather || a.data.length !== b.data.length) return false;
  for (let index = 0; index < a.data.length; index += 1) if (a.data[index] !== b.data[index]) return false;
  return true;
}

/**
 * Restore one parked selection into the current document, then combine it.
 *
 * The record is captured before the lock is taken (the builder must stay a pure
 * model transformation) so the entry applied is the entry the caller addressed,
 * not whatever later slid into that slot. A stored record is untrusted project
 * state: anything that fails to decode into a bounded mask is `selection-corrupt`.
 */
function loadedSelection(document: Document, action: AgentManageSelectionV1, record: SavedSelection): Selection | null | AgentSelectionExecutionCodeV1 {
  const restored = savedSelectionToSelection(record, document.width, document.height);
  if (!restored) return 'selection-corrupt';
  const oriented = action.invert === true ? invertSelection(restored, document.width, document.height) : restored;
  // An inversion that covers nothing is not a selection to apply; the local
  // Load Selection path refuses the same case rather than deselecting.
  if (!oriented.bounds) return 'no-op';
  return combineSelections(document.selection, oriented, action.mode ?? 'replace', document.width, document.height);
}

function geometrySelection(document: Document, action: AgentManageSelectionV1): Selection | null {
  const layer = activeLayerOf(document);
  if (!layer) return null;
  if (action.source === 'layer-bounds') {
    if (layer.type === 'group' || layer.size.w <= 0 || layer.size.h <= 0) return null;
    return rasterizePolygon(layerDocumentCorners(layer), { width: document.width, height: document.height, antialias: true });
  }
  if (!layer.text) return null;
  return sourceSelectionToDocument(textToSelection(layer.text, layerSourceSize(layer).w, layerSourceSize(layer).h), layer, document);
}

function nextSelection(document: Document, action: AgentManageSelectionV1, record: SavedSelection | null, colorRange: Selection | null): Selection | null | AgentSelectionExecutionCodeV1 {
  const current = document.selection;
  if (action.operation === 'select-all') return createFullSelection(document.width, document.height);
  if (action.operation === 'clear') return null;
  if (current && !hasValidSelectionModel(current, document)) return 'selection-corrupt';
  if (action.operation === 'invert') return invertSelection(current, document.width, document.height);
  if (action.operation === 'load-saved-selection') return record ? loadedSelection(document, action, record) : 'saved-selection-empty-slot';
  if (action.operation === 'color-range') return colorRange ? combineSelections(document.selection, colorRange, action.combine ?? 'replace', document.width, document.height) : 'color-range-unavailable';
  if (action.operation === 'selection-from-geometry') {
    const geometry = geometrySelection(document, action);
    return geometry?.bounds ? combineSelections(document.selection, geometry, action.combine ?? 'replace', document.width, document.height) : 'geometry-source-unavailable';
  }
  if (!current) return 'selection-missing';
  const radius = action.radius!;
  if (action.operation === 'feather') return featherSelection(current, radius, true);
  if (action.operation === 'grow') return growSelection(current, radius);
  if (action.operation === 'shrink') return shrinkSelection(current, radius, true);
  return borderSelection(current, radius, false);
}

/** Mutates selection algebra only after the document object and binding are rechecked under the Web Lock. */
export async function executeAgentManageSelectionV1(binding: AgentSelectionDocumentBindingV1 | unknown, input: unknown, options: ExecuteAgentManageSelectionOptionsV1 = {}): Promise<AgentSelectionExecutionResultV1> {
  const action = parseAgentManageSelectionV1(input);
  if (!action) return result('invalid-selection');
  if (!active(options)) return result('cancelled');
  const observed = useEditorStore.getState().document;
  if (!observed) return result('document-missing');
  if (options.expectedDocument && observed !== options.expectedDocument) return result('document-changed');
  const initialBindingFailure = bindingFailure(observed, binding); if (initialBindingFailure) return result(initialBindingFailure);
  if (action.operation === 'clear' && !clearSelectionWithinExactFingerprintBudget(observed)) return result('over-budget');
  if (!withinOperationBudget(observed, action.operation)) return result('over-budget');
  if (!withinComplexityBudget(observed, action)) return result('over-budget');
  // Resolved before the lock because the builder must stay a pure model
  // transformation. Nothing about the entry — not its name, its id, its bounds,
  // nor how many entries exist — leaves this function.
  let record: SavedSelection | null = null;
  let colorRange: Selection | null = null;
  if (action.operation === 'load-saved-selection') {
    record = savedSelectionAtSlot(observed.id, action.slot!);
    if (!record) return result('saved-selection-empty-slot');
  }
  if (action.operation === 'color-range') {
    // This repeats the policy fence at the mutation boundary: a missing
    // last-picked source must refuse before the injected Canvas port is called.
    if (action.reference === 'last-picked' && !useEditorStore.getState().lastPickedColor) return result('color-range-unavailable');
    const compute = options.computeColorRangeSelection;
    if (!compute) return result('color-range-unavailable');
    colorRange = await compute({ reference: action.reference!, threshold: action.threshold!, feather: action.feather ?? 0, criterion: action.criterion ?? 'composite', combine: action.combine ?? 'replace' }, observed);
    if (!colorRange || bindingFailure(useEditorStore.getState().document ?? observed, binding)) return result('color-range-unavailable');
  }
  const exact = await executeExactAgentDocumentCommand<AgentSelectionExecutionReceiptV1, AgentSelectionExecutionCodeV1>({
    expectedDocument: observed,
    label: 'Manage Agent Selection',
    gate: options.gate,
    signal: options.signal,
    assertActive: options.assertActive,
    onExactPublication: options.onExactPublication,
    rejectionCodes: ['revision-changed', 'selection-missing', 'selection-corrupt', 'over-budget', 'no-op', 'saved-selection-empty-slot', 'color-range-unavailable', 'geometry-source-unavailable'] as const,
    build: (before) => {
      const lockedBindingFailure = bindingFailure(before, binding);
      if (lockedBindingFailure) return { ok: false, code: lockedBindingFailure };
      if (action.operation === 'clear' && !clearSelectionWithinExactFingerprintBudget(before)) return { ok: false, code: 'over-budget' };
      if (!withinOperationBudget(before, action.operation)) return { ok: false, code: 'over-budget' };
      if (!withinComplexityBudget(before, action)) return { ok: false, code: 'over-budget' };
      const selection = nextSelection(before, action, record, colorRange); if (typeof selection === 'string') return { ok: false, code: selection };
      if (sameSelection(before.selection, selection)) return { ok: false, code: 'no-op' };
      const after: Document = { ...before, selection };
      return { ok: true, after, receipt: { operation: action.operation, revisionBefore: before.revision, revisionAfter: before.revision + 1, hasSelection: selection !== null, hasBounds: selection === null ? false : selection.bounds !== null } };
    },
  });
  return result(exact.code === 'plan-rejected' ? 'commit-failed' : exact.code, exact.receipt);
}
