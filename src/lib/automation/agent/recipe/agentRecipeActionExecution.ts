import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { renderTextToPixels } from '@/lib/text/text';
import { findLayerById, layerSourceSize } from '@/model/Layer';
import type { HistoryState } from '@/state/history';
import { useEditorStore } from '@/state/editorStore';

import { resolveAgentLayerHandleV1, type AgentLayerBindingV1 } from '@/lib/automation/agent/agentDocumentGraph';
import { automationExecutionGate, AutomationExecutionGate, AutomationExecutionUnavailableError } from '@/lib/automation/recipe/executionGate';
import { digestLookPresetSnapshotV1, materializeLookPresetSnapshotV1, type LookPresetSnapshotV1 } from '@/lib/automation/project/lookPresetSnapshots';
import { buildAddTextLayerDocumentV1, buildAgentTextLayerV1, buildDocumentGeometryDocumentV1, buildPortableLookDocumentV1, buildResizedCanvasDocumentV1, isRepresentableAgentRecipeDocumentV1 } from './agentRecipeDocumentBuilders';
import { parseAgentAddTextLayerV1, parseAgentApplyPortableLookV1, parseAgentResizeCanvasV1, type AgentApplyPortableLookV1 } from './agentRecipeActions';
import { isExactAgentCommitWitnessV1 } from '@/lib/automation/agent/execution/agentCommitWitness';
import { executeExactAgentDocumentCommand, type ExactAgentPublication } from '@/lib/automation/agent/execution/agentExactStoreCommand';
import { bindHistoryRecipeMintWitnessPlanV1, createExactHistoryRecipeMintWitnessV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';

export interface AgentRecipeDocumentBindingV1 { readonly documentId: string; readonly revision: number; }
export const AGENT_RECIPE_ACTION_EXECUTION_CODES = ['committed', 'committed-renderer-unavailable', 'commit-state-uncertain', 'document-missing', 'document-changed', 'revision-changed', 'handle-invalid', 'target-locked', 'target-incompatible', 'selection-active', 'invalid-action', 'snapshot-invalid', 'snapshot-unavailable', 'capability-unavailable', 'unsafe', 'no-op', 'commit-failed', 'lock-unavailable', 'aborted'] as const;
export type AgentRecipeActionExecutionCodeV1 = typeof AGENT_RECIPE_ACTION_EXECUTION_CODES[number];
/** Provider-safe revision witness. History object/count details remain local-only. */
export interface AgentRecipeActionReceiptV1 { readonly revisionBefore: number; readonly revisionAfter: number; }
export interface AgentRecipeActionExecutionResultV1 { readonly code: AgentRecipeActionExecutionCodeV1; readonly receipt?: AgentRecipeActionReceiptV1; }
export interface ExecuteAgentRecipeActionOptionsV1 {
  readonly expectedDocument?: Document;
  readonly gate?: AutomationExecutionGate;
  /** Checked only inside the acquired execution lock; false means no store mutation. */
  readonly assertActive?: () => boolean;
  /** An optional Stop signal, checked alongside assertActive. */
  readonly signal?: AbortSignal;
  readonly onExactPublication?: (publication: ExactAgentPublication) => void;
  /**
   * Synchronous, inside-lock live Canvas/GPU admission seam. Canvas supplies
   * maxTextureSize and its conservative working-set calculation; executors
   * never allocate a text resource or publish a resize before it says `ok`.
   */
  readonly assessLiveCapability?: (request: Readonly<{
    kind: 'resize'; width: number; height: number;
  } | {
    kind: 'text'; width: number; height: number;
  }>, document: Document) => 'ok' | 'capability-unavailable' | 'unsafe';
}

function frozen<T extends object>(value: T): Readonly<T> { return Object.freeze(Object.assign(Object.create(null), value)) as Readonly<T>; }
function result(code: AgentRecipeActionExecutionCodeV1, receipt?: AgentRecipeActionReceiptV1): AgentRecipeActionExecutionResultV1 { return frozen({ code, ...(receipt ? { receipt } : {}) }); }

function bindingFailure(document: Document, binding: AgentRecipeDocumentBindingV1 | unknown): AgentRecipeActionExecutionCodeV1 | null {
  try {
    if (!binding || typeof binding !== 'object' || Array.isArray(binding) || Object.getPrototypeOf(binding) !== Object.prototype || Object.getOwnPropertySymbols(binding).length !== 0) return 'document-changed';
    const record = binding as Record<string, unknown>; const keys = Object.keys(record);
    if (keys.length !== 2 || !keys.includes('documentId') || !keys.includes('revision')) return 'document-changed';
    const id = Object.getOwnPropertyDescriptor(record, 'documentId'); const revision = Object.getOwnPropertyDescriptor(record, 'revision');
    if (!id || !revision || !('value' in id) || !('value' in revision) || typeof id.value !== 'string' || id.value !== document.id) return 'document-changed';
    return Number.isSafeInteger(revision.value) && revision.value === document.revision ? null : 'revision-changed';
  } catch { return 'document-changed'; }
}

/** Reads an opaque handle without ever evaluating an unknown object's property. */
function ownEnumerableDataString(binding: unknown, key: string): string | null {
  try {
    if (!binding || typeof binding !== 'object' || Array.isArray(binding)) return null;
    const descriptor = Object.getOwnPropertyDescriptor(binding, key);
    return descriptor && descriptor.enumerable && 'value' in descriptor && typeof descriptor.value === 'string'
      ? descriptor.value
      : null;
  } catch {
    return null;
  }
}

function activeOpaqueTarget(document: Document, binding: AgentLayerBindingV1 | unknown, requiredHandle?: string, requirePixelContent = false): Layer | AgentRecipeActionExecutionCodeV1 {
  if (!document.activeLayerId) return 'target-incompatible';
  const resolved = resolveAgentLayerHandleV1(document, binding);
  if (!resolved.ok) return resolved.reason;
  if (requiredHandle && ownEnumerableDataString(binding, 'handle') !== requiredHandle) return 'handle-invalid';
  if (resolved.layerId !== document.activeLayerId) return 'target-incompatible';
  const layer = findLayerById(document.layers, resolved.layerId);
  if (!layer) return 'handle-invalid';
  if (layer.locked) return 'target-locked';
  return layer.type === 'raster' && (!requirePixelContent || (layer.text === undefined && layer.vector === undefined))
    ? layer
    : 'target-incompatible';
}

function immutableSnapshot(input: unknown, presetId: AgentApplyPortableLookV1['presetId']): LookPresetSnapshotV1 | null {
  try { const snapshot = materializeLookPresetSnapshotV1(input); return snapshot.id === presetId ? snapshot : null; } catch { return null; }
}

function receipt(before: Document, expectedAfter: Document | null, historyBefore: HistoryState, label: string | null): AgentRecipeActionExecutionResultV1 {
  const state = useEditorStore.getState();
  if (!expectedAfter || !label || !isExactAgentCommitWitnessV1({ witness: { documentId: before.id, revision: before.revision + 1 }, before, after: expectedAfter, published: state.document, historyBefore, historyAfter: state.history, label })) return result('commit-failed');
  return result('committed', frozen({ revisionBefore: before.revision, revisionAfter: before.revision + 1 }));
}

/**
 * The store witness is the preferred success receipt.  This secondary check is
 * intentionally local-only and is used solely to avoid claiming a clean
 * pre-publication failure after a store implementation or subscriber has
 * already made the exact document command durable but lost/invalidated its
 * return value.  It is never surfaced as a provider success receipt.
 */
function exactPublicationIsVisible(before: Document, expectedAfter: Document | null, historyBefore: HistoryState, label: string | null): boolean {
  if (!expectedAfter || !label) return false;
  return isExactAgentCommitWitnessV1({
    witness: { documentId: before.id, revision: before.revision + 1 },
    before,
    after: expectedAfter,
    published: useEditorStore.getState().document,
    historyBefore,
    historyAfter: useEditorStore.getState().history,
    label,
  });
}

function rendererUnavailableReceipt(before: Document): AgentRecipeActionExecutionResultV1 {
  return result('committed-renderer-unavailable', frozen({ revisionBefore: before.revision, revisionAfter: before.revision + 1 }));
}

function isActive(options: ExecuteAgentRecipeActionOptionsV1): boolean {
  try { return options.signal?.aborted !== true && options.assertActive?.() !== false; } catch { return false; }
}

/** A re-entrant subscriber may publish a newer document after our command. */
function currentDocumentRetainsLayer(layerId: string): boolean {
  return useEditorStore.getState().document?.layers.some((layer) => layer.id === layerId) === true;
}

function hasVisibleTextAlpha(pixels: Uint8Array): boolean {
  for (let index = 3; index < pixels.length; index += 4) {
    if (pixels[index] !== 0) return true;
  }
  return false;
}

async function underLock(
  binding: AgentRecipeDocumentBindingV1 | unknown,
  options: ExecuteAgentRecipeActionOptionsV1,
  work: (before: Document, historyBefore: HistoryState, assertActive: () => boolean, expectCommit: (after: Document, label: string) => void) => AgentRecipeActionExecutionCodeV1 | void,
): Promise<AgentRecipeActionExecutionResultV1> {
  const observed = useEditorStore.getState().document;
  if (!observed) return result('document-missing');
  if (options.expectedDocument && observed !== options.expectedDocument) return result('document-changed');
  const initial = bindingFailure(observed, binding); if (initial) return result(initial);
  try {
    return await (options.gate ?? automationExecutionGate).runExclusive(() => {
      const before = useEditorStore.getState().document;
      if (!before) return result('document-missing');
      if (before !== observed || (options.expectedDocument && before !== options.expectedDocument)) return result('document-changed');
      const current = bindingFailure(before, binding); if (current) return result(current);
      if (!isActive(options)) return result('aborted');
      const historyBefore = useEditorStore.getState().history;
      let expectedAfter: Document | null = null;
      let label: string | null = null;
      let failure: AgentRecipeActionExecutionCodeV1 | void;
      try {
        failure = work(before, historyBefore, () => isActive(options), (after, expectedLabel) => { expectedAfter = after; label = expectedLabel; });
      } catch {
        return exactPublicationIsVisible(before, expectedAfter, historyBefore, label)
          ? result('commit-state-uncertain')
          : result('commit-failed');
      }
      if (failure === 'committed-renderer-unavailable') {
        const committed = receipt(before, expectedAfter, historyBefore, label);
        if (committed.code === 'committed' || exactPublicationIsVisible(before, expectedAfter, historyBefore, label)) return rendererUnavailableReceipt(before);
        return result('commit-failed');
      }
      if (failure) {
        return failure === 'commit-failed' && exactPublicationIsVisible(before, expectedAfter, historyBefore, label)
          ? result('commit-state-uncertain')
          : result(failure);
      }
      const committed = receipt(before, expectedAfter, historyBefore, label);
      if (committed.code === 'committed') {
        try { options.onExactPublication?.(Object.freeze({ before, after: expectedAfter!, published: useEditorStore.getState().document!, historyBefore, historyAfter: useEditorStore.getState().history, label: label! })); } catch { /* proven publication remains committed */ }
      }
      return committed;
    }, { signal: options.signal });
  } catch (error) { return !isActive(options) || (error instanceof Error && error.name === 'AbortError') ? result('aborted') : error instanceof AutomationExecutionUnavailableError ? result('lock-unavailable') : result('commit-failed'); }
}

/** Resizing clears any dimension-mismatched selection through the store's canonical Canvas size command. */
export async function executeAgentResizeCanvasV1(binding: AgentRecipeDocumentBindingV1 | unknown, input: unknown, options: ExecuteAgentRecipeActionOptionsV1 = {}): Promise<AgentRecipeActionExecutionResultV1> {
  const action = parseAgentResizeCanvasV1(input); if (!action || !('width' in action)) return result('invalid-action');
  const observed = useEditorStore.getState().document;
  if (!observed) return result('document-missing');
  if (options.expectedDocument && observed !== options.expectedDocument) return result('document-changed');
  const initial = bindingFailure(observed, binding); if (initial) return result(initial);
  if (!isRepresentableAgentRecipeDocumentV1(buildResizedCanvasDocumentV1(observed, action.width, action.height, action.anchor))) return result('commit-failed');
  const exact = await executeExactAgentDocumentCommand<AgentRecipeActionReceiptV1, AgentRecipeActionExecutionCodeV1>({
    expectedDocument: observed, label: 'Canvas size', gate: options.gate, signal: options.signal, assertActive: options.assertActive, onExactPublication: options.onExactPublication,
    historyRecipeMintWitness: createExactHistoryRecipeMintWitnessV1({ type: 'resize-canvas', width: action.width, height: action.height, anchor: action.anchor }, { parentRecipeDigest: null, parentRecipeId: null, producer: 'agent-resize-canvas', stepIndex: null }, observed),
    validateAfter: (_before, after) => isRepresentableAgentRecipeDocumentV1(after),
    rejectionCodes: ['document-changed', 'revision-changed', 'capability-unavailable', 'unsafe', 'no-op'] as const,
    build: (before) => {
    const current = bindingFailure(before, binding); if (current) return { ok: false, code: current };
    if (before.width === action.width && before.height === action.height) return { ok: false, code: 'no-op' };
    try {
      if (!options.assessLiveCapability) return { ok: false, code: 'capability-unavailable' };
      const capability = options.assessLiveCapability({ kind: 'resize', width: action.width, height: action.height }, before);
      if (capability !== 'ok') return { ok: false, code: capability };
    } catch { return { ok: false, code: 'capability-unavailable' }; }
    const after = buildResizedCanvasDocumentV1(before, action.width, action.height, action.anchor);
    if (!isRepresentableAgentRecipeDocumentV1(after)) return { ok: false, code: 'commit-failed' as const };
    return { ok: true, after, receipt: { revisionBefore: before.revision, revisionAfter: before.revision + 1 } };
    },
  });
  return result(exact.code === 'cancelled' ? 'aborted' : exact.code === 'plan-rejected' ? 'commit-failed' : exact.code, exact.receipt);
}

/** Executes the editor's existing whole-document flip/quarter-turn commands as one checked history step. */
export async function executeAgentDocumentGeometryV1(binding: AgentRecipeDocumentBindingV1 | unknown, input: unknown, options: ExecuteAgentRecipeActionOptionsV1 = {}): Promise<AgentRecipeActionExecutionResultV1> {
  const action = parseAgentResizeCanvasV1(input); if (!action || !('operation' in action)) return result('invalid-action');
  const observed = useEditorStore.getState().document;
  if (!observed) return result('document-missing');
  if (options.expectedDocument && observed !== options.expectedDocument) return result('document-changed');
  if (bindingFailure(observed, binding)) return result(bindingFailure(observed, binding)!);
  const label = action.operation === 'flip-horizontal' ? 'Flip Horizontal' : action.operation === 'flip-vertical' ? 'Flip Vertical' : action.operation === 'rotate-90-cw' ? 'Rotate 90° CW' : 'Rotate 90° CCW';
  const exact = await executeExactAgentDocumentCommand<AgentRecipeActionReceiptV1, AgentRecipeActionExecutionCodeV1>({
    expectedDocument: observed, label, gate: options.gate, signal: options.signal, assertActive: options.assertActive, onExactPublication: options.onExactPublication,
    validateAfter: (_before, after) => isRepresentableAgentRecipeDocumentV1(after),
    rejectionCodes: ['document-changed', 'revision-changed', 'no-op'] as const,
    resourceRedo: () => {
      const bridge = useEditorStore.getState().resourceBridge;
      if (!bridge) return;
      for (const layer of useEditorStore.getState().document?.layers ?? []) if (layer.type !== 'group') {
        if (action.operation === 'flip-horizontal') bridge.flipLayer(layer.id, true, false);
        else if (action.operation === 'flip-vertical') bridge.flipLayer(layer.id, false, true);
        else bridge.rotateLayer(layer.id, action.operation === 'rotate-90-cw');
      }
    },
    resourceUndo: () => {
      const bridge = useEditorStore.getState().resourceBridge;
      if (!bridge) return;
      for (const layer of observed.layers) if (layer.type !== 'group') {
        if (action.operation === 'flip-horizontal') bridge.flipLayer(layer.id, true, false);
        else if (action.operation === 'flip-vertical') bridge.flipLayer(layer.id, false, true);
        else bridge.rotateLayer(layer.id, action.operation !== 'rotate-90-cw');
      }
    },
    build: (before) => {
      const current = bindingFailure(before, binding); if (current) return { ok: false, code: current };
      const after = buildDocumentGeometryDocumentV1(before, action.operation);
      return isRepresentableAgentRecipeDocumentV1(after)
        ? { ok: true, after, receipt: { revisionBefore: before.revision, revisionAfter: before.revision + 1 } }
        : { ok: false, code: 'no-op' as const };
    },
  });
  return result(exact.code === 'cancelled' ? 'aborted' : exact.code === 'plan-rejected' ? 'commit-failed' : exact.code, exact.receipt);
}

/** Applies a reviewed, fully materialized snapshot to exactly the current opaque active raster layer. */
export async function executeAgentApplyPortableLookV1(binding: AgentRecipeDocumentBindingV1 | unknown, layerBinding: AgentLayerBindingV1 | unknown, input: unknown, snapshotInput: unknown, options: ExecuteAgentRecipeActionOptionsV1 = {}): Promise<AgentRecipeActionExecutionResultV1> {
  const action = parseAgentApplyPortableLookV1(input); if (!action) return result('invalid-action');
  const snapshot = immutableSnapshot(snapshotInput, action.presetId); if (!snapshot) return result('snapshot-invalid');
  const observed = useEditorStore.getState().document;
  if (!observed) return result('document-missing');
  if (options.expectedDocument && observed !== options.expectedDocument) return result('document-changed');
  const initial = bindingFailure(observed, binding); if (initial) return result(initial);
  const snapshotDigest = await digestLookPresetSnapshotV1(snapshot);
  const exact = await executeExactAgentDocumentCommand<AgentRecipeActionReceiptV1, AgentRecipeActionExecutionCodeV1>({
    expectedDocument: observed, label: 'Apply ' + snapshot.label, gate: options.gate, signal: options.signal, assertActive: options.assertActive, onExactPublication: options.onExactPublication,
    historyRecipeMintWitness: createExactHistoryRecipeMintWitnessV1(
      { type: 'apply-look-preset', presetId: action.presetId, snapshot, snapshotDigest },
      { parentRecipeDigest: null, parentRecipeId: null, producer: 'agent-portable-look', stepIndex: null },
      observed,
    ),
    rejectionCodes: ['document-changed', 'revision-changed', 'handle-invalid', 'target-locked', 'target-incompatible', 'selection-active', 'unsafe', 'no-op'] as const,
    build: (before) => {
    const current = bindingFailure(before, binding); if (current) return { ok: false, code: current };
    const target = activeOpaqueTarget(before, layerBinding, action.layer, true);
    if (typeof target === 'string') return { ok: false, code: target };
    if (before.selection !== null) return { ok: false, code: 'selection-active' };
    const after = buildPortableLookDocumentV1(before, target, snapshot);
    if (!after || !isRepresentableAgentRecipeDocumentV1(after)) return { ok: false, code: 'unsafe' };
    return { ok: true, after, receipt: { revisionBefore: before.revision, revisionAfter: before.revision + 1 } };
    },
  });
  return result(exact.code === 'cancelled' ? 'aborted' : exact.code === 'plan-rejected' ? 'commit-failed' : exact.code, exact.receipt);
}

/** Adds exact bounded text at the editor's deterministic local default position; coordinates and names are never accepted. */
export async function executeAgentAddTextLayerV1(binding: AgentRecipeDocumentBindingV1 | unknown, activeLayerBinding: AgentLayerBindingV1 | unknown, input: unknown, options: ExecuteAgentRecipeActionOptionsV1 = {}): Promise<AgentRecipeActionExecutionResultV1> {
  const action = parseAgentAddTextLayerV1(input); if (!action) return result('invalid-action');
  return underLock(binding, options, (before, _historyBefore, assertActive, expectCommit) => {
    const target = activeOpaqueTarget(before, activeLayerBinding); if (typeof target === 'string') return target;
    if (!assertActive()) return 'aborted';
    try {
      if (!options.assessLiveCapability) return 'capability-unavailable';
      const capability = options.assessLiveCapability({ kind: 'text', width: before.width, height: before.height }, before);
      if (capability !== 'ok') return capability;
    } catch { return 'capability-unavailable'; }
    const layer = buildAgentTextLayerV1(before, action, target.parentId);
    const after = buildAddTextLayerDocumentV1(before, layer);
    if (!isRepresentableAgentRecipeDocumentV1(after) || !assertActive()) return 'commit-failed';
    const initialBridge = useEditorStore.getState().resourceBridge;
    if (!initialBridge) return 'capability-unavailable';
    if (typeof initialBridge.installLayerPixelsChecked !== 'function') return 'capability-unavailable';
    // Capture once before publication: redo uploads these exact bytes and never
    // depends on a subsequently loaded font or a changed text rasterizer.
    const source = layerSourceSize(layer);
    let pixels: Uint8Array;
    try {
      // Node-only harnesses have no Canvas implementation; retain the exact
      // transparent backing bytes they can honestly render rather than falling
      // back to a later font-dependent redo.
      pixels = typeof document === 'undefined'
        ? new Uint8Array(source.w * source.h * 4)
        : renderTextToPixels(layer.text!, source.w, source.h);
    } catch { return 'commit-failed'; }
    // In a browser, nonblank reviewed text must rasterize visibly before any
    // resource/history work. A null 2D context otherwise yields transparent
    // bytes that a GPU residency check cannot distinguish from intended text.
    if (typeof document !== 'undefined' && !hasVisibleTextAlpha(pixels)) return 'commit-failed';
    const install = () => {
      const currentBridge = useEditorStore.getState().resourceBridge;
      if (!currentBridge) throw new Error('Text layer resource bridge is unavailable.');
      if (currentBridge.installLayerPixelsChecked?.(layer, source.w, source.h, pixels) !== true) {
        throw new Error('Text layer resource installation was not verified.');
      }
    };
    // Checked installer owns all-or-clean semantics for a failed allocation or
    // upload, so callers must not double-dispose the same provisional ID.
    const redo = () => install();
    const undo = () => useEditorStore.getState().resourceBridge?.disposeLayer(layer.id);
    try {
      redo();
    } catch {
      return 'commit-failed';
    }
    if (!assertActive()) {
      try { initialBridge.disposeLayer(layer.id); } catch { /* cancelled work must not publish */ }
      return 'aborted';
    }
    if (useEditorStore.getState().resourceBridge !== initialBridge) {
      try { initialBridge.disposeLayer(layer.id); } catch { /* bridge replacement before publication */ }
      return 'commit-failed';
    }
    try {
      expectCommit(after, 'Add text layer');
      const textRecipeWitness = action.fontFamily === undefined && action.fontWeight === undefined && action.fontStretch === undefined && action.letterSpacing === undefined && action.lineHeight === undefined
        ? createExactHistoryRecipeMintWitnessV1({ type: 'add-text-layer', text: { content: action.content, ...(action.align !== undefined ? { align: action.align } : {}), ...(action.bold !== undefined ? { bold: action.bold } : {}), ...(action.italic !== undefined ? { italic: action.italic } : {}), ...(action.color !== undefined ? { color: action.color } : {}), ...(action.fontSize !== undefined ? { fontSize: action.fontSize } : {}) } }, { parentRecipeDigest: null, parentRecipeId: null, producer: 'agent-add-text', stepIndex: null }, before)
        : undefined;
      // Text owns a paired resource command rather than the generic exact
      // executor. Bind its already-proven pure `after` plan before the store
      // adds the committed revision, exactly as the generic path does.
      if (textRecipeWitness && !bindHistoryRecipeMintWitnessPlanV1(textRecipeWitness, before, after)) {
        return 'commit-failed';
      }
      const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(
        'Add text layer', before, after, redo, undo, undefined, pixels.byteLength,
        ...(textRecipeWitness ? [{ recipeMintWitness: textRecipeWitness }] : []),
      );
      if (!witness || witness.documentId !== before.id || witness.revision !== before.revision + 1) {
        if (exactPublicationIsVisible(before, after, _historyBefore, 'Add text layer') && !useEditorStore.getState().resourceBridge) {
          return 'committed-renderer-unavailable';
        }
        return 'commit-failed';
      }
      // Subscribers can synchronously swap the renderer bridge as the atomic
      // document/history publication is observed. The retained text document
      // must never claim success while its exact backing bytes live only on a
      // now-obsolete bridge. Re-home first; if that upload fails, the already
      // published command remains the authoritative, undoable mutation and its
      // original bridge allocation stays owned by it. Do not native-undo here:
      // that would create a user-redoable command the Agent never journalled.
      const publishedBridge = useEditorStore.getState().resourceBridge;
      if (!publishedBridge) {
        // The exact document/history command is already committed and remains
        // undoable; tell the Workspace to stop and request renderer recovery.
        try { initialBridge.disposeLayer(layer.id); } catch { /* lost renderer cleanup is best effort */ }
        return 'committed-renderer-unavailable';
      }
      if (publishedBridge !== initialBridge) {
        let rehomed = false;
        let initialDisposed = false;
        // A bridge callback itself can synchronously trigger context recovery.
        // Follow at most two replacements; a continually changing renderer is
        // not a reason to dispose the still-owned original allocation.
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const bridge = useEditorStore.getState().resourceBridge;
          if (!bridge) break;
          try {
            if (typeof bridge.installLayerPixelsChecked !== 'function') break;
            const installed = bridge.installLayerPixelsChecked(layer, source.w, source.h, pixels);
            if (useEditorStore.getState().resourceBridge !== bridge) {
              try { bridge.disposeLayer(layer.id); } catch { /* replaced bridge owns this partial allocation */ }
              continue;
            }
            if (installed !== true) throw new Error('Replacement text resource installation was not verified.');
            if (useEditorStore.getState().resourceBridge === bridge) {
              if (!initialDisposed) {
                try { initialBridge.disposeLayer(layer.id); } catch { /* stale cleanup does not invalidate checked destination */ }
                initialDisposed = true;
              }
              // Stale-resource cleanup may synchronously trigger context
              // recovery. Re-home again before claiming a stable renderer.
              if (useEditorStore.getState().resourceBridge === bridge) {
                rehomed = true;
                break;
              }
              continue;
            }
          } catch {
            // This bridge owns a partial allocation from this re-home attempt,
            // not the history-owned original allocation. Dispose exactly it.
            try { bridge.disposeLayer(layer.id); } catch { /* preserve failed re-home */ }
            break;
          }
        }
        if (!rehomed) {
          // The document command was atomically published, so do not native
          // undo and risk clobbering a newer subscriber edit or resurrecting a
          // retired redo branch. But never claim a completed Agent action when
          // the live renderer lacks its exact pixels.
          if (!initialDisposed) {
            try { initialBridge.disposeLayer(layer.id); } catch { /* release no-longer-renderable initial allocation */ }
          }
          return 'committed-renderer-unavailable';
        }
      }
    } catch {
      // `pushCompletedCommand` rethrows when a subscriber publishes a newer
      // state after this command. At that point the layer/resource belongs to
      // the retained document/history branch; never tear it down underneath
      // the newer edit. Only an unretained pre-publication failure is ours.
      if (!currentDocumentRetainsLayer(layer.id)) {
        try { initialBridge.disposeLayer(layer.id); } catch { /* preserve original failure */ }
      }
      return 'commit-failed';
    }
  });
}

/**
 * A receipt is only acceptable for one adjacent revision. History proof stays
 * local: the executor validates the exact retained suffix and new top command.
 */
export function isAgentRecipeActionReceiptV1(value: unknown): value is AgentRecipeActionReceiptV1 {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== null) return false;
  const source = value as Record<string, unknown>; const keys = Object.keys(source);
  if (keys.length !== 2 || !keys.every((key) => ['revisionBefore', 'revisionAfter'].includes(key))) return false;
  const numbers = keys.map((key) => Object.getOwnPropertyDescriptor(source, key)?.value);
  return numbers.every((entry) => Number.isSafeInteger(entry) && (entry as number) >= 0)
    && source.revisionAfter === (source.revisionBefore as number) + 1;
}
