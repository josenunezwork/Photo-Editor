/**
 * Coordinates a local, disposable parameter contact sheet.
 *
 * Candidate pixels never leave the canvas boundary and no candidate mutation
 * survives its reverted branch. A selected value is still applied through one
 * fresh exact command against the original document witness.
 */
import { executeExactAgentDocumentCommand } from '@/lib/automation/agent/execution/agentExactStoreCommand';
import type { AutomationCanvasActions } from '@/lib/automation/agent/canvasPort';
import {
  parseParameterCandidateRequestV1,
  readParameterCandidatePreviewBytes,
  renderParameterCandidates,
  revokeParameterCandidateSelection,
  selectParameterCandidate,
  type ParameterCandidateContactSheetV1,
  type ParameterCandidateRequestV1,
  type ParameterCandidateSelectionToken,
} from '@/lib/automation/project/parameterCandidates';
import {
  AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE,
  automationExecutionGate,
  type AutomationExecutionGate,
} from '@/lib/automation/recipe/executionGate';
import type { Document } from '@/model/Document';
import { findLayerById, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

export interface ParameterCandidateCoordinatorRuntime {
  readonly actions: Pick<AutomationCanvasActions, 'snapshotComposite' | 'withRevertedDocumentState'>;
  /** A monotonically-changing host/session generation; document revision alone is not an ABA fence. */
  readonly readGeneration: () => number;
  readonly gate?: Pick<AutomationExecutionGate, 'runExclusive'>;
}

export interface ActiveLayerOpacityCandidateInput {
  readonly values: readonly number[];
  readonly advisoryRanking?: readonly number[];
  readonly signal?: AbortSignal;
}

export interface ParameterCandidatePreviewDisplay {
  readonly bytes: Uint8Array;
  readonly mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
}

export interface ActiveLayerOpacityCandidateSession {
  readonly advisoryRanking: readonly number[] | null;
  readonly contactSheet: ParameterCandidateContactSheetV1;
  readonly previews: readonly ParameterCandidatePreviewDisplay[];
  readonly targetLayerId: string;
  applySelected: (index: number) => Promise<ParameterCandidateApplyResult>;
  discard: () => void;
}

export type ParameterCandidateApplyResult =
  | Readonly<{ readonly code: 'applied'; readonly opacity: number; readonly revisionAfter: number }>
  | Readonly<{ readonly code: 'selection-stale' | 'document-changed' | 'target-unavailable' | 'no-op' | 'commit-failed' | 'cancelled' }>;

function opacityRequest(values: readonly number[]): ParameterCandidateRequestV1 {
  const parsed = parseParameterCandidateRequestV1({
    kind: 'parameter-candidate-request',
    version: 1,
    operation: 'active-layer-opacity',
    parameter: 'opacity',
    values,
  });
  if (!parsed) throw new Error('Choose between two and six distinct opacity values from 0% through 100%.');
  return parsed;
}

function targetLayer(document: Document, id: string): Layer | null {
  const layer = findLayerById(document.layers, id) ?? null;
  return layer && !layer.locked ? layer : null;
}

function imageMimeType(value: string): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  return value === 'image/jpeg' || value === 'image/png' || value === 'image/webp' ? value : null;
}

function exactOpacityAfter(current: Document, layerId: string, opacity: number): Document | null {
  const layer = targetLayer(current, layerId);
  if (!layer || layer.opacity === opacity) return null;
  return {
    ...current,
    layers: current.layers.map((entry) => entry.id === layerId ? { ...entry, opacity } : entry),
  };
}

/**
 * Generates candidates under one cross-tab gate. Each preview gets its own
 * disposable document/history branch, which has restored before the next
 * variant begins or this function returns.
 */
export async function createActiveLayerOpacityCandidateSession(
  runtime: ParameterCandidateCoordinatorRuntime,
  input: ActiveLayerOpacityCandidateInput,
): Promise<ActiveLayerOpacityCandidateSession> {
  const request = opacityRequest(input.values);
  const source = useEditorStore.getState().document;
  const target = source?.activeLayerId ? targetLayer(source, source.activeLayerId) : null;
  const withRevertedDocumentState = runtime.actions.withRevertedDocumentState;
  if (!source || !target) throw new Error('Open or create a document before generating parameter candidates.');
  if (!withRevertedDocumentState) throw new Error('Canvas actions are not ready for disposable parameter previews.');
  const sourceGeneration = runtime.readGeneration();
  if (!Number.isSafeInteger(sourceGeneration) || sourceGeneration < 0) throw new Error('The current document witness is unavailable.');

  let token: ParameterCandidateSelectionToken | null = null;
  let disposed = false;
  const gate = runtime.gate ?? automationExecutionGate;
  try {
    const rendered = await gate.runExclusive(async () => renderParameterCandidates({
      binding: {
        document: source,
        identity: { id: source.id, revision: source.revision, generation: sourceGeneration },
        readCurrentDocument: () => useEditorStore.getState().document,
        readCurrentIdentity: () => {
          const current = useEditorStore.getState().document;
          return current ? { id: current.id, revision: current.revision, generation: runtime.readGeneration() } : null;
        },
      },
      request,
      signal: input.signal,
      // The core rechecks the source binding after `renderPreview` resolves.
      // Therefore the actual disposable branch belongs inside that renderer:
      // it is fully restored before the core observes the source again.
      withRevertedDocumentState: async (callback) => callback(),
      renderPreview: async ({ value, maxEdge }) => withRevertedDocumentState(async () => {
        if (typeof value !== 'number' || value < 0 || value > 1) throw new Error('Unsupported parameter candidate.');
        const exact = await executeExactAgentDocumentCommand<{ readonly opacity: number }, 'target-unavailable' | 'no-op'>({
          expectedDocument: source,
          executionAuthority: AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE,
          label: 'Preview Active Layer Opacity Candidate',
          rejectionCodes: ['target-unavailable', 'no-op'] as const,
          build: (current) => {
            const after = exactOpacityAfter(current, target.id, value);
            if (!targetLayer(current, target.id)) return { ok: false, code: 'target-unavailable' };
            if (!after) return { ok: false, code: 'no-op' };
            return { ok: true, after, receipt: { opacity: value } };
          },
        });
        // A candidate equal to the current value is still useful for visual
        // comparison; it has no branch mutation but its exact source preview
        // remains a valid candidate.
        if (exact.code !== 'committed' && exact.code !== 'no-op') throw new Error('Candidate preview could not apply its exact local branch.');
        const previewDocument = useEditorStore.getState().document;
        if (!previewDocument) throw new Error('Candidate preview document is unavailable.');
        const snapshot = await runtime.actions.snapshotComposite({
          expectedDocument: previewDocument,
          expectedRevision: previewDocument.revision,
          includeDataUrl: false,
          maxBytes: 1_000_000,
          maxEdge,
          minEdge: 64,
          scope: 'document',
        });
        const mimeType = snapshot ? imageMimeType(snapshot.blob.type) : null;
        if (!snapshot || !mimeType) throw new Error('Candidate preview could not capture an exact local image.');
        return {
          bytes: new Uint8Array(await snapshot.blob.arrayBuffer()),
          height: snapshot.height,
          mimeType,
          width: snapshot.width,
        };
      }),
    }), { signal: input.signal });
    token = rendered.selectionToken;
    const previews = rendered.contactSheet.previews.map((preview, index) => {
      const bytes = readParameterCandidatePreviewBytes(rendered.selectionToken, index);
      if (!bytes) throw new Error('Candidate preview became unavailable before it could be displayed.');
      return Object.freeze({ bytes, mimeType: preview.mimeType });
    });
    const ranking = input.advisoryRanking
      && input.advisoryRanking.length === rendered.contactSheet.previews.length
      && new Set(input.advisoryRanking).size === input.advisoryRanking.length
      && input.advisoryRanking.every((index: number) => Number.isSafeInteger(index) && index >= 0 && index < rendered.contactSheet.previews.length)
      ? Object.freeze([...input.advisoryRanking])
      : null;
    return Object.freeze({
      advisoryRanking: ranking,
      contactSheet: rendered.contactSheet,
      previews: Object.freeze(previews),
      targetLayerId: target.id,
      discard: () => {
        if (!disposed && token) revokeParameterCandidateSelection(token);
        disposed = true;
        token = null;
      },
      applySelected: async (index: number) => {
        if (disposed || !token) return Object.freeze({ code: 'selection-stale' });
        const activeToken = token;
        token = null;
        disposed = true;
        try {
          return await gate.runExclusive(async () => {
            const selection = selectParameterCandidate(activeToken, index);
            if (!selection || selection.operation !== 'active-layer-opacity' || selection.parameter !== 'opacity' || typeof selection.value !== 'number') {
              return Object.freeze({ code: 'selection-stale' });
            }
            const selectedOpacity = selection.value;
            const exact = await executeExactAgentDocumentCommand<{ readonly opacity: number; readonly revisionAfter: number }, 'target-unavailable' | 'no-op'>({
              expectedDocument: source,
              executionAuthority: AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE,
              label: 'Apply Selected Active Layer Opacity',
              rejectionCodes: ['target-unavailable', 'no-op'] as const,
              build: (current) => {
                const after = exactOpacityAfter(current, target.id, selectedOpacity);
                if (!targetLayer(current, target.id)) return { ok: false, code: 'target-unavailable' };
                if (!after) return { ok: false, code: 'no-op' };
                return { ok: true, after, receipt: { opacity: selectedOpacity, revisionAfter: current.revision + 1 } };
              },
            });
            if (exact.code === 'committed' && exact.receipt) return Object.freeze({ code: 'applied', ...exact.receipt });
            if (exact.code === 'document-changed' || exact.code === 'document-missing') return Object.freeze({ code: 'document-changed' });
            if (exact.code === 'target-unavailable') return Object.freeze({ code: 'target-unavailable' });
            if (exact.code === 'no-op') return Object.freeze({ code: 'no-op' });
            if (exact.code === 'cancelled') return Object.freeze({ code: 'cancelled' });
            return Object.freeze({ code: 'commit-failed' });
          });
        } catch {
          return Object.freeze({ code: 'commit-failed' });
        } finally {
          revokeParameterCandidateSelection(activeToken);
        }
      },
    });
  } catch (error) {
    if (token) revokeParameterCandidateSelection(token);
    throw error;
  }
}
