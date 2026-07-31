import type { Document } from '@/model/Document';
import { borderSelection, boundsFromMask, createFullSelection, featherSelection, growSelection, invertSelection, shrinkSelection, type Selection } from '@/model/Selection';
import { useEditorStore, type DocumentCommitWitness } from '@/state/editorStore';

import { isExactAgentCommitWitnessV1 } from './agentCommitWitness';
import { parseAgentManageSelectionV1, type AgentManageSelectionV1, type AgentSelectionDocumentBindingV1 } from './agentSelection';
import { AutomationExecutionUnavailableError, automationExecutionGate, type AutomationExecutionGate } from './executionGate';

const MAX_SELECTION_PIXELS = 32 * 1024 * 1024;
const MAX_SELECTION_BYTES = 128 * 1024 * 1024;
/** Bounds synchronous samples in the current non-vectorized Selection model. */
const MAX_SELECTION_SAMPLE_OPERATIONS = 150 * 1024 * 1024;

export const AGENT_SELECTION_EXECUTION_CODES_V1 = [
  'committed', 'invalid-selection', 'document-missing', 'document-changed', 'revision-changed', 'selection-missing',
  'selection-corrupt', 'no-op', 'over-budget', 'cancelled', 'lock-unavailable', 'commit-failed', 'commit-state-uncertain',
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
}

function frozen<T extends object>(value: T): Readonly<T> { return Object.freeze(Object.assign(Object.create(null), value)) as Readonly<T>; }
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
    case 'border': return 8;
  }
}

function withinOperationBudget(document: Document, operation: AgentManageSelectionV1['operation']): boolean {
  if (!withinDocumentBudget(document)) return false;
  return document.width * document.height * Float32Array.BYTES_PER_ELEMENT * allocationMultiplier(operation) <= MAX_SELECTION_BYTES;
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

function nextSelection(document: Document, action: AgentManageSelectionV1): Selection | null | AgentSelectionExecutionCodeV1 {
  const current = document.selection;
  if (action.operation === 'select-all') return createFullSelection(document.width, document.height);
  if (action.operation === 'clear') return null;
  if (current && !hasValidSelectionModel(current, document)) return 'selection-corrupt';
  if (action.operation === 'invert') return invertSelection(current, document.width, document.height);
  if (!current) return 'selection-missing';
  const radius = action.radius!;
  if (action.operation === 'feather') return featherSelection(current, radius, true);
  if (action.operation === 'grow') return growSelection(current, radius);
  if (action.operation === 'shrink') return shrinkSelection(current, radius, true);
  return borderSelection(current, radius, false);
}

function exactWitness(witness: DocumentCommitWitness | null | undefined, before: Document, after: Document, historyBefore: ReturnType<typeof useEditorStore.getState>['history']): witness is DocumentCommitWitness {
  return isExactAgentCommitWitnessV1({ witness, before, after, historyBefore, published: useEditorStore.getState().document, historyAfter: useEditorStore.getState().history, label: 'Manage Agent Selection' });
}

/** A commit error after publication must never be reported as a safe non-mutation. */
function publicationMayHaveOccurred(before: Document, historyBefore: ReturnType<typeof useEditorStore.getState>['history']): boolean {
  try {
    const state = useEditorStore.getState();
    return state.document !== before || state.history !== historyBefore;
  } catch { return true; }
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
  if (!withinOperationBudget(observed, action.operation)) return result('over-budget');
  if (!withinComplexityBudget(observed, action)) return result('over-budget');
  try {
    return await (options.gate ?? automationExecutionGate).runExclusive(() => {
      if (!active(options)) return result('cancelled');
      const before = useEditorStore.getState().document;
      if (!before) return result('document-missing');
      if (before !== observed || (options.expectedDocument && before !== options.expectedDocument)) return result('document-changed');
      const lockedBindingFailure = bindingFailure(before, binding); if (lockedBindingFailure) return result(lockedBindingFailure);
      if (!withinOperationBudget(before, action.operation)) return result('over-budget');
      if (!withinComplexityBudget(before, action)) return result('over-budget');
      const selection = nextSelection(before, action); if (typeof selection === 'string') return result(selection);
      if (sameSelection(before.selection, selection)) return result('no-op');
      const after: Document = { ...before, selection };
      if (!active(options)) return result('cancelled');
      let historyBefore: ReturnType<typeof useEditorStore.getState>['history'] | null = null;
      try {
        historyBefore = useEditorStore.getState().history;
        const witness = useEditorStore.getState().commitDocumentChange('Manage Agent Selection', before, after);
        if (!exactWitness(witness, before, after, historyBefore)) return result(publicationMayHaveOccurred(before, historyBefore) ? 'commit-state-uncertain' : 'commit-failed');
        return result('committed', frozen({ operation: action.operation, revisionBefore: before.revision, revisionAfter: witness.revision, hasSelection: selection !== null, hasBounds: selection === null ? false : selection.bounds !== null }));
      } catch { return result(historyBefore && publicationMayHaveOccurred(before, historyBefore) ? 'commit-state-uncertain' : 'commit-failed'); }
    }, { signal: options.signal });
  } catch (error) {
    if (!active(options) || error instanceof Error && error.name === 'AbortError') return result('cancelled');
    return error instanceof AutomationExecutionUnavailableError ? result('lock-unavailable') : result('commit-failed');
  }
}
