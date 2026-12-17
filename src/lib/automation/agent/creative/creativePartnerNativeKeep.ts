import type { Document } from '@/model/Document';
import { useEditorStore, commandPublishedForDocument } from '@/state/editorStore';
import { EXACT_AGENT_DOCUMENT_FINGERPRINT_MAX_BYTES } from '@/lib/automation/agent/execution/agentExactDocumentFingerprintBudget';
import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { executeExactAgentDocumentCommand, type ExactAgentPublication } from '@/lib/automation/agent/execution/agentExactStoreCommand';
import { isCanonicalAgentDocumentAfter } from '@/lib/automation/agent/execution/agentCanonicalDocumentAfter';
import { captureAgentMutationCheckpoint, type AgentMutationCheckpoint } from '@/lib/automation/agent/run/agentMutationCheckpoint';
import { AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE, automationExecutionGate, type AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import type { CreativeAssignmentCompilerPortV1, CreativeAssignmentCompiledV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentRefusalV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { creativeAssignmentHistoryLabelV1 } from '@/lib/automation/agent/creativePartner/replyLine';
import type { CreativePartnerKeepPreparationV1, CreativePartnerKeepTicketV1, CreativePartnerResourceOwnerV1 } from './creativePartnerNativePorts';

export type CreativePartnerNativeKeepResultV1 =
  | Readonly<{ code: 'refused'; reason: CreativeAssignmentRefusalV1 }>
  | Readonly<{ code: 'uncertain' }>
  | Readonly<{ code: 'committed'; publication: ExactAgentPublication; checkpoint: AgentMutationCheckpoint | null; recoveryRequired: boolean }>;

export interface CreativePartnerNativeKeepPortsV1 {
  readonly compiler: CreativeAssignmentCompilerPortV1;
  /** Compares every document field, with immutable pixel planes represented by identity. */
  readonly documentModel?: (document: Document) => string;
  /** Removes the private ticket even when its contents have become stale. */
  readonly claim: (ticket: CreativePartnerKeepTicketV1) => CreativePartnerKeepPreparationV1 | null;
  readonly isCurrent: (preparation: CreativePartnerKeepPreparationV1) => boolean;
  /** Detach only this frame and prove its temporary native resources absent. */
  readonly releasePreview: (preparation: CreativePartnerKeepPreparationV1) => boolean;
  /** Null means this exact transition needs no native allocation/deletion. */
  readonly resources: (preparation: CreativePartnerKeepPreparationV1, compiled: CreativeAssignmentCompiledV1) => CreativePartnerResourceOwnerV1 | null;
  /** After matching the checked graph, the local geometry host may map that graph onto its planned crop. */
  readonly materializeForKeep?: (preparation: CreativePartnerKeepPreparationV1, compiled: CreativeAssignmentCompiledV1) => Document | null;
  readonly verifyKept?: (preparation: CreativePartnerKeepPreparationV1, compiled: CreativeAssignmentCompiledV1) => Promise<boolean>;
  readonly onRecovery: () => void;
  readonly onPublication: (preparation: CreativePartnerKeepPreparationV1, publication: ExactAgentPublication) => void;
  /** Runs the final synchronous command inside the candidate's already-held context transaction. */
  readonly withPublication?: (preparation: CreativePartnerKeepPreparationV1, action: () => unknown) => unknown | Promise<unknown>;
  readonly gate?: Pick<AutomationExecutionGate, 'runExclusive'>;
}

/** Only locally registered tickets reach the compiler and exact native command boundary. */
export function createCreativePartnerNativeKeepV1(ports: CreativePartnerNativeKeepPortsV1) {
  return async (ticket: CreativePartnerKeepTicketV1): Promise<CreativePartnerNativeKeepResultV1> => {
    const preparation = ports.claim(ticket);
    const refuse = (reason: CreativeAssignmentRefusalV1): CreativePartnerNativeKeepResultV1 => ({ code: 'refused', reason });
    if (!preparation) return refuse('publication-refused');
    const p = preparation;
    let owner: CreativePartnerResourceOwnerV1 | null = null;
    let publication: ExactAgentPublication | null = null;
    let checkpoint: AgentMutationCheckpoint | null = null;
    let attempted = false;
    const recovery = (): CreativePartnerNativeKeepResultV1 => {
      try { ports.onRecovery(); } catch { /* Reporting cannot release quarantine. */ }
      return { code: 'uncertain' };
    };
    const current = () => {
      try { return !p.signal.aborted && ports.isCurrent(p)
        && useEditorStore.getState().document === p.anchor.document
        && useEditorStore.getState().history === p.anchor.history; } catch { return false; }
    };
    const rollback = () => {
      if (!owner) return true;
      if (owner.isBlocked() || !owner.rollbackUnpublished()) return false;
      owner.disposeRetainedData(); return true;
    };
    if (!current()) return refuse(p.signal.aborted ? 'cancelled' : 'stale-source');
    try {
      return await (ports.gate ?? automationExecutionGate).runExclusive(async () => {
        if (!current()) return refuse(p.signal.aborted ? 'cancelled' : 'stale-source');
        const documentModel = ports.documentModel ?? JSON.stringify;
        const data = () => JSON.stringify({ review: p.review, attempt: p.attempt, draft: p.draft,
          compileInput: { ...p.compileInput, sourceDocument: documentModel(p.compileInput.sourceDocument),
            anchorDocument: documentModel(p.compileInput.anchorDocument) },
          preview: { ...p.preview, document: documentModel(p.preview.document) }, previewIds: p.previewIds, commitIds: p.commitIds });
        const original = data();
        const compiled = ports.compiler.compile({ ...p.compileInput, ownedIds: p.commitIds });
        if (compiled.code !== 'compiled') return compiled;
        if (!ports.compiler.matchesPreparedGraph(p.preview, compiled, { from: p.previewIds, to: p.commitIds })) return refuse('stale-frame');
        const document = p.attempt.origin === 'local' && ports.materializeForKeep
          ? ports.materializeForKeep(p, compiled) : compiled.document;
        if (!document) return refuse('unsupported');
        const mapped = document !== compiled.document;
        // A crop can leave a look nothing to change; its layer is then not in the mapped document and needs no mask.
        const kept = new Set(document.layers.map(layer => layer.id));
        const built = mapped ? { ...compiled, document, resourcePlan: compiled.resourcePlan.filter(resource => kept.has(resource.targetLayerId)),
          proofStages: compiled.proofStages.filter(stage => kept.has(stage.adjustmentLayerId)) } : compiled;
        const model = documentModel(built.document);
        owner = ports.resources(p, built);
        if (!admitDocumentByteGrowth({ beforeDocument: p.anchor.document, afterDocument: built.document,
          historyBytes: p.anchor.history.estimatedMemoryBytes + (owner?.retainedMemoryBytes ?? 0) }).admitted) {
          owner?.disposeRetainedData(); return refuse('capacity');
        }
        if (!current() || original !== data() || !ports.releasePreview(p)) {
          owner?.disposeRetainedData(); return refuse(p.signal.aborted ? 'cancelled' : 'stale-frame');
        }
        let resourcesPrepared = false;
        const active = () => current() && data() === original && documentModel(built.document) === model
          && (!resourcesPrepared || !owner || owner.verifyInstalled());
        attempted = true;
        const result = await executeExactAgentDocumentCommand({ expectedDocument: p.anchor.document,
          ...(p.attempt.origin === 'local' && ports.verifyKept && p.anchor.document.selection
            && built.document.selection === p.anchor.document.selection ? {
            maximumFingerprintBytes: EXACT_AGENT_DOCUMENT_FINGERPRINT_MAX_BYTES + p.anchor.document.selection.data.byteLength,
          } : {}),
          label: creativeAssignmentHistoryLabelV1(p.draft.graph), executionAuthority: AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE,
          ...(mapped ? {
            validateAfter: (before, after) => after === built.document
              && isCanonicalAgentDocumentAfter({ ...before, width: built.document.width, height: built.document.height }, after),
          } : {}),
          signal: p.signal, assertActive: active,
          async withPublication(action) {
            let reentered = false;
            const runSync = async <T>(fn: () => T | undefined): Promise<T | undefined> => {
              if (!ports.withPublication) return fn();
              let open = true; let entered = false; let value: T | undefined;
              const step = () => {
                if (!open || entered) { if (entered) reentered = true; return undefined; }
                entered = true;
                value = fn();
                return value;
              };
              try {
                const returned: unknown = ports.withPublication(p, step);
                // Same lifetime rule as the exact command: a host wrapper that returns a non-thenable
                // has finished, so close before yielding to a microtask it queued. A late action must
                // not install native resources or publish after the transaction has already returned.
                if (typeof (returned as { then?: unknown } | null | undefined)?.then === 'function') await returned;
                return reentered ? undefined : value;
              } finally { open = false; }
            };
            const canPrepare = () => current() && data() === original && documentModel(built.document) === model && !reentered;
            const prepareResources = (): boolean | undefined => {
              if (!canPrepare()) return undefined;
              // No old mask is removed while asynchronous project-context validation is pending.
              if (owner && !owner.prepare() || reentered) return undefined;
              resourcesPrepared = true;
              return true;
            };
            if (!ports.verifyKept && !owner?.prepareAsync) return await runSync(() => prepareResources() ? action() : undefined);
            if (!owner) {
              const verified = await ports.verifyKept!(p, built);
              if (!verified || !active() || reentered) return undefined;
              return await runSync(() => prepareResources() ? action() : undefined);
            }
            if (owner.prepareAsync) {
              if (!await runSync(() => canPrepare() ? true : undefined)) return undefined;
              if (!(await owner.prepareAsync(p.signal)) || !canPrepare()) return undefined;
              resourcesPrepared = true;
              if (!active()) return undefined;
            } else if (!await runSync(prepareResources)) return undefined;
            if (ports.verifyKept) {
              const verified = await ports.verifyKept(p, built);
              if (!verified || !active() || reentered) return undefined;
            }
            return await runSync(() => active() && !reentered ? action() : undefined);
          },
          build: () => ({ ok: true, after: built.document, receipt: { reviewId: p.review.reviewId, branchId: p.draft.branchId, graphDigest: p.draft.graphDigest } }),
          ...(owner ? { resourceRedo: owner.redo, resourceUndo: owner.undo, resourceMemoryBytes: owner.retainedMemoryBytes,
            resourceDisposeRetainedData: owner.disposeRetainedData } : {}),
          onExactPublication(value) {
            publication = value;
            const command = commandPublishedForDocument(value.published);
            if (command) {
              const captured = captureAgentMutationCheckpoint({ beforeDocument: p.anchor.document, afterDocument: value.published,
                beforeHistory: value.historyBefore, state: { document: value.published, history: value.historyAfter },
                expectedCommand: command, actionDigest: p.draft.graphDigest });
              if (captured.ok) checkpoint = captured.checkpoint;
            }
            ports.onPublication(p, value);
          },
        });
        if (result.code === 'committed' && publication) {
          const recoveryRequired = !checkpoint || !!owner && !owner.verifyInstalled();
          if (recoveryRequired) { try { ports.onRecovery(); } catch { /* Proven publication stays recorded. */ } }
          return { code: 'committed', publication, checkpoint, recoveryRequired };
        }
        if (publication || result.code === 'commit-state-uncertain') return recovery();
        return rollback() ? refuse(p.signal.aborted ? 'cancelled' : 'publication-refused') : recovery();
      }, { signal: p.signal });
    } catch {
      // A late Stop or observer exception must never disguise an already published edit.
      if (publication || attempted && (useEditorStore.getState().document !== p.anchor.document || useEditorStore.getState().history !== p.anchor.history)) return recovery();
      return rollback() ? refuse(p.signal.aborted ? 'cancelled' : 'publication-refused') : recovery();
    }
  };
}
