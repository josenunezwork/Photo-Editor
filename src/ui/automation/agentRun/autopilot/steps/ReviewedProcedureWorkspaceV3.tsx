/**
 * WHY THIS FILE AND `ReviewedProcedureWorkspace.tsx` BOTH EXIST.
 *
 * This is not a rewrite of `ReviewedProcedureWorkspace` and it is not dead
 * code. It is the Procedure M / V3 *runner*, mounted by that file: after the
 * shared import/admission shell there admits an `agent-procedure-v3` document,
 * it renders this component keyed on the audit's execution digest. This file
 * therefore never handles raw JSON import, versioned admission, or the skill
 * library — those belong to the shell and are deliberately not repeated here.
 *
 * It exists apart because ADR 0007 gives V3 a different execution boundary,
 * not a different look: its own control-flow interpreter, symbolic role
 * binding, milestone schedule acknowledgement and one-use activation witness,
 * revert-span witnesses, and a terminal outcome proof. None of that machinery
 * is shared with the V1/V2 runners, and the two files' actual line overlap is
 * ~1.9% — imports and closing JSX. IMP31 catalog item 11 recorded them as
 * "near-duplicates"; that was a wrong measurement, and a merge would collapse
 * two separately-reviewed authority paths into one.
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Play, Square, Undo2 } from 'lucide-react';

import type {
  AgentProcedureV3,
  AgentProcedureV3Ir,
} from '@/lib/automation/procedure/agentProcedureV3';
import { compileAgentProcedureV3 } from '@/lib/automation/procedure/agentProcedureV3';
import type { AgentProcedureWorkspaceAuditV3 } from '@/lib/automation/procedure/agentProcedureWorkspacePolicyV3';
import { loadAgentOperationPolicyV1 } from '@/lib/automation/agent/operation/agentOperationPolicyStore';
import {
  createInitialAgentProcedureInterpreterStateV3,
  runAgentProcedureInterpreterV3,
  validateAgentProcedureInterpreterStateV3,
  type AgentProcedureInterpreterStateV3,
} from '@/lib/automation/procedure/agentProcedureInterpreterV3';
import {
  confirmAgentProcedureRoleBindingV3,
  createAgentProcedureRoleCandidateSessionV3,
  executeAgentProcedureRoleMutationV3,
  resolveAgentProcedureRoleV3,
  revokeAgentProcedureRoleAuthorityV3,
  revokeAgentProcedureRoleCandidateSessionV3,
  type AgentProcedureRoleAuthorityV3,
  type AgentProcedureRoleCandidateSessionV3,
} from '@/lib/automation/procedure/agentProcedureRoleBindingV3';
import { createAgentProcedureDocumentEpochTracker } from '@/lib/automation/procedure/agentProcedureDocumentEpochV2';
import {
  AGENT_PROCEDURE_REVIEW_PLAN_V3,
  AGENT_PROCEDURE_REVIEW_WITNESS_V3,
  consumeAgentProcedureMilestoneExecutionPermitV3,
  digestAgentProcedureReviewPlanV3,
  digestAgentProcedureV3Domain,
  mintAgentProcedureReviewActivationV3,
  parseAgentProcedureReviewPlanV3,
  verifyAgentProcedureReviewPlanV3,
  type AgentProcedureReviewActivationCapabilityV3,
  type AgentProcedureReviewPlanV3,
  type AgentProcedureReviewWitnessTrustedStateV3,
} from '@/lib/automation/procedure/agentProcedureExecutionContractV3';
import {
  createAgentProcedureTerminalOutcomeProofV3,
  type AgentProcedureTerminalActionClassV3,
  type AgentProcedureTerminalOutcomeProofV3,
} from '@/lib/automation/procedure/procedureTerminalOutcomeProofV3';
import type { Document as EditorDocument } from '@/model/Document';
import {
  commandPublishedForDocument,
  useEditorStore,
} from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { captureAdaptiveAgentPreview } from '@/ui/automation/agentRun/agentPreviewCapture';
import { reviewedProcedureV3RunCoordinator } from '@/automationRuntime/reviewedProcedureV3RunCoordinator';
import { joinReviewedProcedureArray } from './reviewedProcedureArrays';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Provenance and Workspace Contracts — Lazy provenance, leases, and public props define the reviewed V3 entry boundary.
//   2. Run State and Review Helpers        — Fence records, command witnesses, and pure collectors share the interpreter model.
//   3. Review Plan Derivation              — Compiler-correlated review steps stay beside the workspace that consumes the plan.
//   4. V3 Workspace Closure                — Activation, preview, milestones, execution, revert, and JSX share one authority lifecycle.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Provenance and Workspace Contracts ─────────────────────────────────────

// Loaded only on the first expansion of the provenance disclosure below, so
// its own pure modules (pinned to the reserved `agent-learn` chunk) never
// load with the ordinary role-binding path. See `ProcedureProvenanceCard.tsx`
// for why it takes the operation policy as a prop rather than reading the
// store itself.
const ProcedureProvenanceCard = lazy(async () => ({
  default: (await import('./ProcedureProvenanceCard')).ProcedureProvenanceCard,
}));

interface ExecutionLease {
  readonly generation: number;
  isActive(): boolean;
  release(): void;
  onExactPublication?(): void;
  detach?(): void;
  settle?(outcome: 'idle' | 'recovery-required' | 'quarantined'): void;
}

export interface ReviewedProcedureWorkspaceV3Props {
  readonly procedure: AgentProcedureV3;
  readonly audit: AgentProcedureWorkspaceAuditV3;
  readonly executionAvailable: boolean;
  readonly acquireExecutionLease: () => ExecutionLease | null;
  readonly onClear: () => void;
  /**
   * A claim from an imported `agent-procedure-envelope-v1` file's own
   * `manifest` field, forwarded unopened by the shared import shell. Never
   * trusted: the provenance card recomputes its own manifest from this
   * admitted `procedure`/`audit` pair and only compares this value against
   * it, naming any difference. `undefined` for a plain (non-enveloped)
   * import — no comparison is shown in that case.
   */
  readonly declaredProvenanceManifest?: unknown;
  /**
   * A one-way, fixed-shape success signal for local outcome memory. It is
   * never given document, preview, authority, receipt, provider, or source
   * data, and is withheld for every non-terminal or uncertain outcome.
   */
  readonly onTerminalOutcomeProof?: (
    proof: AgentProcedureTerminalOutcomeProofV3,
  ) => void;
}
type ReviewedProcedureV3DevFault = Readonly<{
  postPublication?: 'no-successor' | 'bad-digest';
  persist?: 'fail';
  undoFailAt?: number;
}>;
declare global {
  interface Window {
    /** DEV/local-automation only. One run consumes and clears this hook. */
    __gimpshopReviewedProcedureV3Fault?: ReviewedProcedureV3DevFault;
  }
}

// ── 2. Run State and Review Helpers ───────────────────────────────────────────

type WorkspaceStatus =
  | 'binding'
  | 'ready'
  | 'preview-ready'
  | 'running'
  | 'stopping'
  | 'review-required'
  | 'complete'
  | 'attention-required';

type PreviewFence = Readonly<{
  kind: 'activation' | 'milestone' | 'final' | 'recovery';
  document: EditorDocument;
  revision: number;
  epoch: number;
  generation: number;
  dataUrl: string;
  digest: string;
}>;

type ActivationRecord = Readonly<{
  capability: AgentProcedureReviewActivationCapabilityV3;
  trusted: AgentProcedureReviewWitnessTrustedStateV3;
  plan: AgentProcedureReviewPlanV3;
  authority: AgentProcedureRoleAuthorityV3;
  state: AgentProcedureInterpreterStateV3;
  document: EditorDocument;
  epoch: number;
  preview: PreviewFence;
}>;

type PublishedCommand = NonNullable<
  ReturnType<typeof commandPublishedForDocument>
>;
type EditorHistory = ReturnType<typeof useEditorStore.getState>['history'];

type RevertWitness = Readonly<{
  beforeDocument: EditorDocument;
  beforeEpoch: number;
  afterDocument: EditorDocument;
  afterEpoch: number;
  afterAuthority?: AgentProcedureRoleAuthorityV3;
  afterHistory: EditorHistory;
  command: PublishedCommand;
  readonly undoStack: readonly PublishedCommand[];
  readonly redoStack: readonly PublishedCommand[];
  readonly maxDepth: number;
  /** Omitted only for an exact native publication whose checkpoint proof failed. */
  state?: AgentProcedureInterpreterStateV3;
}>;
type RevertSpanWitness = Readonly<{
  readonly baselineDocument: EditorDocument;
  readonly baselineEpoch: number;
  readonly baselineHistory: EditorHistory;
  readonly baselineUndoStack: readonly PublishedCommand[];
  readonly baselineRedoStack: readonly PublishedCommand[];
  readonly entries: readonly RevertWitness[];
  /** Failed checkpoint settlement: rollback may proceed, continuation may not. */
  readonly recoveryOnly?: true;
}>;

type ActiveRun = Readonly<{
  controller: AbortController;
  lease: ExecutionLease;
  operation: number;
}>;

function mapArray<T, U>(
  items: readonly T[],
  project: (item: T, index: number) => U,
): U[] {
  const output: U[] = [];
  for (let index = 0; index < items.length; index += 1)
    output.push(project(items[index]!, index));
  return output;
}

function last<T>(items: readonly T[]): T | undefined {
  return items.length > 0 ? items[items.length - 1] : undefined;
}
function copyCommands(items: readonly PublishedCommand[]): readonly PublishedCommand[] {
  const output: PublishedCommand[] = [];
  for (let index = 0; index < items.length; index += 1) output[index] = items[index]!;
  return Object.freeze(output);
}
function sameCommands(left: readonly PublishedCommand[], right: readonly PublishedCommand[]): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) if (left[index] !== right[index]) return false;
  return true;
}

function arrayContains<T>(items: readonly T[], candidate: T): boolean {
  for (let index = 0; index < items.length; index += 1)
    if (items[index] === candidate) return true;
  return false;
}

type RoleCandidate = AgentProcedureRoleCandidateSessionV3['candidates'][number];

function roleCandidateLabel(candidate: RoleCandidate, compatible: boolean): string {
  const type = candidate.type.slice(0, 1).toUpperCase() + candidate.type.slice(1);
  const state = !compatible ? 'Incompatible with this role' : candidate.locked ? 'Locked' : 'Available';
  return `${candidate.name} — ${type}; ${candidate.reviewPath}; candidate ${candidate.ordinal}; ${state}`;
}

function candidateForToken(candidates: readonly RoleCandidate[], token: string): RoleCandidate | null {
  for (let index = 0; index < candidates.length; index += 1)
    if (candidates[index]!.token === token) return candidates[index]!;
  return null;
}

function milestoneNodeId(state: AgentProcedureInterpreterStateV3): string {
  return last(state.checkpoint.cursor.frames)?.nodeId ?? 'root';
}

function collectCallInstructions(
  instructions: AgentProcedureV3Ir['instructions'],
  output: AgentProcedureV3Ir['instructions'][number][] = [],
): AgentProcedureV3Ir['instructions'][number][] {
  if (!Array.isArray(instructions)) return output;
  for (let index = 0; index < instructions.length; index += 1) {
    const instruction = instructions[index]!;
    if (instruction.kind === 'call') output.push(instruction);
    if (instruction.kind === 'if' || instruction.kind === 'foreach')
      collectCallInstructions(instruction.thenInstructions ?? [], output);
    if (instruction.kind === 'if')
      collectCallInstructions(instruction.elseInstructions ?? [], output);
  }
  return output;
}

function mutationActionClassesForTerminalProof(
  ir: AgentProcedureV3Ir,
  receipts: AgentProcedureInterpreterStateV3['checkpoint']['receipts'],
): readonly AgentProcedureTerminalActionClassV3[] | null {
  const classesByNodeId = new Map<string, AgentProcedureTerminalActionClassV3>();
  const calls = collectCallInstructions(ir.instructions);
  for (let index = 0; index < calls.length; index += 1) {
    const call = calls[index]!;
    const args = call.args as Readonly<Record<string, unknown>> | undefined;
    const keys = args ? Object.keys(args) : [];
    const actionClass: AgentProcedureTerminalActionClassV3 | null =
      keys.length !== 1
        ? null
        : keys[0] === 'opacityBps' &&
            typeof args?.opacityBps === 'number' &&
            Number.isSafeInteger(args.opacityBps) &&
            args.opacityBps >= 0 &&
            args.opacityBps <= 10_000
          ? 'set-layer-opacity'
          : keys[0] === 'visible' && typeof args?.visible === 'boolean'
            ? 'set-layer-visibility'
            : null;
    if (!actionClass || classesByNodeId.has(call.id)) return null;
    classesByNodeId.set(call.id, actionClass);
  }
  const output: AgentProcedureTerminalActionClassV3[] = [];
  for (let index = 0; index < receipts.length; index += 1) {
    const receipt = receipts[index]!;
    if (receipt.kind !== 'mutation') continue;
    const actionClass = classesByNodeId.get(receipt.nodeId);
    if (!actionClass) return null;
    output.push(actionClass);
  }
  return Object.freeze(output);
}

/** Derives the inactive, compiler-correlated review plan used by this tab. */
// ── 3. Review Plan Derivation ─────────────────────────────────────────────────

export async function deriveAgentProcedureReviewPlanForWorkspaceV3(
  ir: AgentProcedureV3Ir,
  bindingDigest: string,
): Promise<AgentProcedureReviewPlanV3 | null> {
  let hasPostcondition = false;
  const checkedLocalKinds = new Set<
    'opacity' | 'visibility'
  >();
  let allCallsAreCheckedLocal = true;
  const calls = collectCallInstructions(ir.instructions);
  // V3's closed parser admits only gimpshop.set_layer_properties call nodes;
  // this is intentionally not a generic checked-local tool classifier.
  for (let index = 0; index < calls.length; index += 1) {
    const call = calls[index]!;
    const args = call.args as
      | Readonly<{ opacityBps?: unknown; visible?: unknown; blendMode?: unknown }>
      | undefined;
    const argKeys = args ? Object.keys(args) : [];
    if (!args || argKeys.length !== 1 || args.blendMode !== undefined) {
      allCallsAreCheckedLocal = false;
    } else if (
      argKeys[0] === 'opacityBps' &&
      typeof args.opacityBps === 'number' &&
      Number.isSafeInteger(args.opacityBps) &&
      args.opacityBps >= 0 &&
      args.opacityBps <= 10_000
    ) {
      checkedLocalKinds.add('opacity');
    } else if (argKeys[0] === 'visible' && typeof args.visible === 'boolean') {
      checkedLocalKinds.add('visibility');
    } else {
      allCallsAreCheckedLocal = false;
    }
    if (call.postcondition) hasPostcondition = true;
  }
  const invariantKinds: (
    'revision-pair' | 'native-commit' | 'numeric-postcondition'
  )[] = ['revision-pair', 'native-commit'];
  if (hasPostcondition) invariantKinds.push('numeric-postcondition');
  const sourceRequestsMilestones =
    ir.procedure.policy.review ===
    'human-approved-checked-local-milestones';
  // Source policy is only a non-authorizing request. The workspace derives a
  // schedule solely from compiled calls it can prove are checked-local.
  const canUseMilestones =
    sourceRequestsMilestones &&
    allCallsAreCheckedLocal &&
    checkedLocalKinds.size > 0;
  const reviewPolicy: AgentProcedureReviewPlanV3['reviewPolicy'] = canUseMilestones
    ? 'human-approved-checked-local-milestones'
    : 'after-every-mutation';
  // This is intentionally a runtime span rule, not a misleading static list
  // of call boundaries: branches and foreach expansion can change which call
  // is fourth. The interpreter consumes this same digest-bound cap.
  const milestones = Object.freeze([{
    nodeId: 'root',
    label: canUseMilestones
      ? 'Review after each runtime span of up to four checked-local mutations'
      : 'Review after every native mutation',
    maxUncheckedMutations: canUseMilestones ? 4 : 1,
  }]);
  const base = {
    version: AGENT_PROCEDURE_REVIEW_PLAN_V3,
    sourceDigest: ir.sourceDigest,
    executionDigest: ir.executionDigest,
    bindingDigest,
    profileId: 'procedure-m' as const,
    reviewPolicy,
    maxUncheckedMutations: canUseMilestones ? 4 : 1,
    checkedLocalInvariantKinds: Object.freeze(
      canUseMilestones ? [...checkedLocalKinds] : [],
    ),
    invariantKinds: Object.freeze(invariantKinds),
    milestones,
    humanApproved: false as const,
  };
  const candidate = {
    ...base,
    planDigest: await digestAgentProcedureReviewPlanV3(base),
  };
  const parsed = parseAgentProcedureReviewPlanV3(candidate);
  return parsed && (await verifyAgentProcedureReviewPlanV3(parsed))
    ? parsed
    : null;
}

/** Mounted, provider-free V3 authority. Nothing survives this component. */
// ── 4. V3 Workspace Closure ───────────────────────────────────────────────────

export function ReviewedProcedureWorkspaceV3({
  procedure,
  audit,
  executionAvailable,
  acquireExecutionLease,
  onClear,
  onTerminalOutcomeProof,
  declaredProvenanceManifest,
}: ReviewedProcedureWorkspaceV3Props) {
  const actions = useCanvasActions();
  const document = useEditorStore((state) => state.document);
  // Read once per mount: this is the same store `AgentRunWorkspace.tsx`
  // already reads (`agentOperationPolicyStore.ts:56`), so this card's
  // comparison uses the operator's real, current preference without this
  // file's chunk needing to re-read storage on every render.
  const operationPolicy = useMemo(() => loadAgentOperationPolicyV1(), []);
  const trackerRef = useRef<ReturnType<
    typeof createAgentProcedureDocumentEpochTracker
  > | null>(null);
  const sessionRef = useRef<AgentProcedureRoleCandidateSessionV3 | null>(null);
  const sessionDocumentRef = useRef<EditorDocument | null>(null);
  const authorityRef = useRef<AgentProcedureRoleAuthorityV3 | null>(null);
  const irRef = useRef<AgentProcedureV3Ir | null>(null);
  const planRef = useRef<AgentProcedureReviewPlanV3 | null>(null);
  const interpreterStateRef = useRef<AgentProcedureInterpreterStateV3 | null>(
    null,
  );
  const activationOwnerRef = useRef<object>({});
  const activationRef = useRef<ActivationRecord | null>(null);
  const revertWitnessRef = useRef<RevertSpanWitness | null>(null);
  const pendingRevertRef = useRef<Omit<RevertWitness, 'state'> | null>(null);
  const activeRunRef = useRef<ActiveRun | null>(null);
  const mountedRef = useRef(true);
  const exactPublicationRef = useRef(false);
  const detachedCleanupRef = useRef<(() => void) | null>(null);
  const ownedDocumentRef = useRef<EditorDocument | null>(null);
  const operationRef = useRef(0);
  const busyRef = useRef(false);
  const commitSettlingRef = useRef(false);
  const revertSettlingRef = useRef(false);
  const stopRequestedRef = useRef(false);
  const documentDriftRef = useRef(false);
  const partialRevertRef = useRef<Readonly<{ document: EditorDocument; epoch: number; history: EditorHistory }> | null>(null);
  const devFaultRef = useRef<ReviewedProcedureV3DevFault | null>(null);
  const terminalOutcomeDeliveredRef = useRef(false);
  const terminalOutcomeCallbackRef = useRef(onTerminalOutcomeProof);
  terminalOutcomeCallbackRef.current = onTerminalOutcomeProof;

  const [trackerReady, setTrackerReady] = useState(false);
  const [publicationVersion, setPublicationVersion] = useState(0);
  const [ir, setIr] = useState<AgentProcedureV3Ir | null>(null);
  const [session, setSession] =
    useState<AgentProcedureRoleCandidateSessionV3 | null>(null);
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [authority, setAuthority] =
    useState<AgentProcedureRoleAuthorityV3 | null>(null);
  const [interpreterState, setInterpreterState] =
    useState<AgentProcedureInterpreterStateV3 | null>(null);
  const [preview, setPreview] = useState<PreviewFence | null>(null);
  const [approvedMilestonePlanDigest, setApprovedMilestonePlanDigest] =
    useState<string | null>(null);
  const [finalReviewRequired, setFinalReviewRequired] = useState(false);
  const [status, setStatus] = useState<WorkspaceStatus>('binding');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(
    'Open or create a document before binding layer roles.',
  );

  const setBusyState = useCallback((value: boolean) => {
    busyRef.current = value;
    setBusy(value);
  }, []);

  const invalidateActivation = useCallback(() => {
    activationRef.current = null;
    setPreview((current) => (current?.kind === 'activation' ? null : current));
  }, []);

  const releaseRun = useCallback((run: ActiveRun) => {
    if (activeRunRef.current !== run) return;
    activeRunRef.current = null;
    run.lease.release();
  }, []);

  const finishDetachedResources = useCallback(() => {
    const cleanup = detachedCleanupRef.current;
    detachedCleanupRef.current = null;
    cleanup?.();
  }, []);
  const revokeDetachedCapabilities = useCallback(() => {
    const authority = authorityRef.current;
    authorityRef.current = null;
    if (authority) revokeAgentProcedureRoleAuthorityV3(authority);
    const session = sessionRef.current;
    sessionRef.current = null;
    sessionDocumentRef.current = null;
    if (session) revokeAgentProcedureRoleCandidateSessionV3(session);
  }, []);

  const revokeLocalAuthority = useCallback(() => {
    invalidateActivation();
    const existingAuthority = authorityRef.current;
    authorityRef.current = null;
    if (existingAuthority)
      revokeAgentProcedureRoleAuthorityV3(existingAuthority);
    const existingSession = sessionRef.current;
    sessionRef.current = null;
    sessionDocumentRef.current = null;
    if (existingSession)
      revokeAgentProcedureRoleCandidateSessionV3(existingSession);
    setAuthority(null);
    setSession(null);
  }, [invalidateActivation]);

  const installSessionForSnapshot = useCallback(
    (
      snapshot: Readonly<{ document: EditorDocument | null; epoch: number }>,
      copy?: string,
    ) => {
      operationRef.current += 1;
      setBusyState(false);
      revokeLocalAuthority();
      planRef.current = null;
      setApprovedMilestonePlanDigest(null);
      setFinalReviewRequired(false);
      interpreterStateRef.current = null;
      revertWitnessRef.current = null;
      pendingRevertRef.current = null;
      ownedDocumentRef.current = snapshot.document;
      setInterpreterState(null);
      setSelected({});
      setPreview(null);
      if (!snapshot.document) {
        setStatus('binding');
        setMessage(
          copy ?? 'Open or create a document before binding layer roles.',
        );
        return;
      }
      const next = createAgentProcedureRoleCandidateSessionV3(
        snapshot.document,
        procedure,
        audit.executionDigest,
        snapshot.epoch,
      );
      sessionRef.current = next;
      sessionDocumentRef.current = snapshot.document;
      setSession(next);
      setStatus(next ? 'binding' : 'attention-required');
      setMessage(
        next
          ? (copy ?? 'Select one exact local layer for every symbolic role.')
          : 'Local role candidates are unavailable for this document.',
      );
    },
    [audit.executionDigest, procedure, revokeLocalAuthority, setBusyState],
  );

  useEffect(() => {
    const tracker = createAgentProcedureDocumentEpochTracker(useEditorStore);
    trackerRef.current = tracker;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (mountedRef.current && state.document !== previous.document)
        setPublicationVersion((value) => value + 1);
    });
    setTrackerReady(true);
    return () => {
      mountedRef.current = false;
      operationRef.current += 1;
      activeRunRef.current?.lease.detach?.();
      activeRunRef.current?.controller.abort();
      // A detached run keeps its private exact recovery witness through its
      // unconditional async settlement. Do not revoke/release here.
      if (activeRunRef.current) {
        // Retain the private tracker only until the async run transfers its
        // exact recovery record. It must not remain subscribed to React.
        detachedCleanupRef.current = () => {
          unsubscribe();
          tracker.dispose();
          trackerRef.current = null;
        };
        return;
      }
      activeRunRef.current = null;
      unsubscribe();
      revokeLocalAuthority();
      tracker.dispose();
      trackerRef.current = null;
      setTrackerReady(false);
    };
  }, [revokeLocalAuthority]);

  useEffect(() => {
    mountedRef.current = true;
  }, []);

  useEffect(() => {
    let active = true;
    void compileAgentProcedureV3(procedure).then((compiled) => {
      if (!active) return;
      if (
        !compiled ||
        compiled.sourceDigest !== audit.sourceDigest ||
        compiled.executionDigest !== audit.executionDigest
      ) {
        irRef.current = null;
        setIr(null);
        setStatus('attention-required');
        setMessage(
          'The compiled Procedure V3 audit no longer matches this import.',
        );
        return;
      }
      irRef.current = compiled;
      setIr(compiled);
    });
    return () => {
      active = false;
    };
  }, [audit.executionDigest, audit.sourceDigest, procedure]);

  useEffect(() => {
    if (!trackerReady) return;
    const tracker = trackerRef.current;
    const snapshot = tracker?.snapshot();
    if (!tracker || !snapshot || snapshot.document !== document) return;
    if (commitSettlingRef.current || revertSettlingRef.current) return;
    if (activeRunRef.current) {
      documentDriftRef.current = true;
      activeRunRef.current.controller.abort();
      invalidateActivation();
      setStatus('stopping');
      setMessage(
        'The document changed while local execution was settling. Verifying the native outcome.',
      );
      return;
    }
    const exactOwned = ownedDocumentRef.current === snapshot.document;
    const exactSession =
      sessionRef.current && sessionDocumentRef.current === snapshot.document;
    const exactAuthority =
      authorityRef.current &&
      authorityRef.current.documentEpoch === snapshot.epoch &&
      authorityRef.current.revision === snapshot.document?.revision;
    const pendingRecovery = pendingRevertRef.current;
    const pendingHistory = useEditorStore.getState().history;
    const rollbackOnlyPublication =
      (pendingRecovery?.afterDocument === snapshot.document &&
        pendingRecovery.afterEpoch === snapshot.epoch &&
        pendingRecovery.afterHistory === pendingHistory &&
        sameCommands(pendingHistory.undoStack, pendingRecovery.undoStack) &&
        sameCommands(pendingHistory.redoStack, pendingRecovery.redoStack) &&
        pendingHistory.maxDepth === pendingRecovery.maxDepth) ||
      (() => {
        const recoverySpan = revertWitnessRef.current;
        const recoveryEntry = recoverySpan ? last(recoverySpan.entries) : null;
        return Boolean(
          recoverySpan?.recoveryOnly && recoveryEntry &&
          recoveryEntry.afterDocument === snapshot.document &&
          recoveryEntry.afterEpoch === snapshot.epoch &&
          recoveryEntry.afterHistory === pendingHistory &&
          sameCommands(pendingHistory.undoStack, recoveryEntry.undoStack) &&
          sameCommands(pendingHistory.redoStack, recoveryEntry.redoStack) &&
          pendingHistory.maxDepth === recoveryEntry.maxDepth,
        );
      })();
    const partialRevert = partialRevertRef.current;
    if (
      rollbackOnlyPublication ||
      (partialRevert?.document === snapshot.document &&
        partialRevert.epoch === snapshot.epoch &&
        partialRevert.history === useEditorStore.getState().history) ||
      (exactOwned && (exactSession || exactAuthority))
    ) return;
    installSessionForSnapshot(
      snapshot,
      'The document or its publication epoch changed. Bind roles again.',
    );
  }, [
    document,
    installSessionForSnapshot,
    invalidateActivation,
    publicationVersion,
    trackerReady,
  ]);

  const authorityIsCurrent = useCallback(
    (
      candidate: AgentProcedureRoleAuthorityV3,
      snapshot: Readonly<{ document: EditorDocument | null; epoch: number }>,
      requireInstalled = true,
    ): snapshot is Readonly<{ document: EditorDocument; epoch: number }> => {
      if (
        !snapshot.document ||
        (requireInstalled && candidate !== authorityRef.current) ||
        candidate.sourceDigest !== audit.sourceDigest ||
        candidate.executionDigest !== audit.executionDigest ||
        candidate.revision !== snapshot.document.revision ||
        candidate.documentEpoch !== snapshot.epoch
      )
        return false;
      for (let index = 0; index < procedure.roles.length; index += 1)
        if (
          !resolveAgentProcedureRoleV3(
            candidate,
            snapshot.document,
            procedure.roles[index]!.key,
            snapshot.epoch,
            candidate.generation,
          )
        )
          return false;
      return true;
    },
    [audit.executionDigest, audit.sourceDigest, procedure.roles],
  );

  const bind = useCallback(async () => {
    const tracker = trackerRef.current;
    const currentSession = sessionRef.current;
    const compiled = irRef.current;
    const snapshot = tracker?.snapshot();
    if (
      busyRef.current ||
      !tracker ||
      !currentSession ||
      !compiled ||
      !snapshot?.document ||
      sessionDocumentRef.current !== snapshot.document
    )
      return;
    const operation = ++operationRef.current;
    setBusyState(true);
    setFinalReviewRequired(false);
    const result = await confirmAgentProcedureRoleBindingV3(
      currentSession,
      selected,
      procedure,
      audit.sourceDigest,
      audit.executionDigest,
      {
        getSnapshot: () => {
          const next = tracker.snapshot();
          if (!next.document)
            throw new Error('The document is no longer available.');
          return { document: next.document, documentEpoch: next.epoch };
        },
      },
    );
    if (operationRef.current !== operation) return;
    setBusyState(false);
    if (!result.ok) {
      installSessionForSnapshot(
        tracker.snapshot(),
        'Role binding was rejected because the document or selection changed.',
      );
      return;
    }
    const after = tracker.snapshot();
    if (!authorityIsCurrent(result.authority, after, false)) {
      revokeAgentProcedureRoleAuthorityV3(result.authority);
      installSessionForSnapshot(
        after,
        'Role binding became stale before it could be retained.',
      );
      return;
    }
    const initialState = createInitialAgentProcedureInterpreterStateV3(
      compiled,
      result.authority.bindingDigest,
      after.document.revision,
    );
    const reviewPlan = await deriveAgentProcedureReviewPlanForWorkspaceV3(
      compiled,
      result.authority.bindingDigest,
    );
    if (
      operationRef.current !== operation ||
      !initialState ||
      !reviewPlan ||
      !(await validateAgentProcedureInterpreterStateV3(compiled, initialState, {
        revision: after.document.revision,
        bindingDigest: result.authority.bindingDigest,
        allowInitialCursor: 'trusted-initial',
      })) ||
      !authorityIsCurrent(result.authority, tracker.snapshot(), false)
    ) {
      revokeAgentProcedureRoleAuthorityV3(result.authority);
      installSessionForSnapshot(
        tracker.snapshot(),
        'The local execution binding could not be authenticated.',
      );
      return;
    }
    sessionRef.current = null;
    sessionDocumentRef.current = null;
    authorityRef.current = result.authority;
    planRef.current = reviewPlan;
    setApprovedMilestonePlanDigest(null);
    setFinalReviewRequired(false);
    interpreterStateRef.current = initialState;
    ownedDocumentRef.current = after.document;
    setSession(null);
    setAuthority(result.authority);
    setInterpreterState(initialState);
    setStatus('ready');
    setMessage(
      'Roles bound to exact local layers. Prepare and review the exact preview.',
    );
  }, [
    audit.executionDigest,
    audit.sourceDigest,
    authorityIsCurrent,
    installSessionForSnapshot,
    procedure,
    selected,
    setBusyState,
  ]);

  const activationIsCurrent = useCallback(
    (record: ActivationRecord): boolean => {
      const tracker = trackerRef.current;
      const snapshot = tracker?.snapshot();
      return Boolean(
        tracker &&
        snapshot &&
        record === activationRef.current &&
        record.authority === authorityRef.current &&
        record.state === interpreterStateRef.current &&
        record.plan === planRef.current &&
        record.preview === preview &&
        (record.preview.kind === 'activation' || record.preview.kind === 'final') &&
        record.document === snapshot.document &&
        record.epoch === snapshot.epoch &&
        record.trusted.documentRevision === snapshot.document?.revision &&
        record.trusted.documentEpoch === snapshot.epoch &&
        record.trusted.documentGeneration === record.authority.generation &&
        authorityIsCurrent(record.authority, snapshot),
      );
    },
    [authorityIsCurrent, preview],
  );

  const prepareExactPreview = useCallback(async (
    activationKind: 'activation' | 'final' = 'activation',
  ) => {
    const tracker = trackerRef.current;
    const compiled = irRef.current;
    const bound = authorityRef.current;
    const retainedState = interpreterStateRef.current;
    const reviewPlan = planRef.current;
    const snapshot = tracker?.snapshot();
    if (
      busyRef.current ||
      !actions ||
      !tracker ||
      !compiled ||
      !bound ||
      !retainedState ||
      !reviewPlan ||
      !snapshot ||
      !authorityIsCurrent(bound, snapshot)
    )
      return;
    if (
      reviewPlan.reviewPolicy ===
        'human-approved-checked-local-milestones' &&
      approvedMilestonePlanDigest !== reviewPlan.planDigest
    ) {
      setStatus('ready');
      setMessage(
        'Approve this exact Procedure M schedule before preparing its activation preview.',
      );
      return;
    }
    const operation = ++operationRef.current;
    invalidateActivation();
    setBusyState(true);
    setMessage('Capturing and validating the exact local preview…');
    const allowInitial =
      retainedState.checkpoint.receipts.length === 0
        ? 'trusted-initial'
        : undefined;
    const validState = await validateAgentProcedureInterpreterStateV3(
      compiled,
      retainedState,
      {
        revision: snapshot.document.revision,
        bindingDigest: bound.bindingDigest,
        ...(allowInitial ? { allowInitialCursor: allowInitial } : {}),
      },
    );
    if (
      !validState ||
      operationRef.current !== operation ||
      !authorityIsCurrent(bound, tracker.snapshot()) ||
      interpreterStateRef.current !== retainedState
    ) {
      if (operationRef.current === operation) {
        setBusyState(false);
        setStatus('attention-required');
        setMessage(
          'The retained checkpoint is stale or invalid. Bind roles again before running.',
        );
      }
      return;
    }
    const captured = await captureAdaptiveAgentPreview({
      capture: () =>
        actions.snapshotComposite({
          documentId: snapshot.document.id,
          expectedDocument: snapshot.document,
          expectedRevision: snapshot.document.revision,
          includeDataUrl: true,
          maxBytes: 1024 * 1024,
          maxEdge: 768,
          minEdge: 128,
        }),
      isCurrent: () =>
        operationRef.current === operation &&
        interpreterStateRef.current === retainedState &&
        authorityIsCurrent(bound, tracker.snapshot()),
    });
    if (
      operationRef.current !== operation ||
      captured.kind !== 'success' ||
      !captured.capture.dataUrl ||
      !authorityIsCurrent(bound, tracker.snapshot()) ||
      interpreterStateRef.current !== retainedState ||
      !(await verifyAgentProcedureReviewPlanV3(reviewPlan))
    ) {
      if (operationRef.current === operation) {
        setBusyState(false);
        setStatus('ready');
        setMessage(
          'The exact local preview became stale. Prepare it again before running.',
        );
      }
      return;
    }
    const previewDigest = await digestAgentProcedureV3Domain(
      {
        dataUrl: captured.capture.dataUrl,
        width: captured.capture.width,
        height: captured.capture.height,
        revision: snapshot.document.revision,
      },
      'review-witness',
    );
    const cursorDigest = await digestAgentProcedureV3Domain(
      retainedState.checkpoint.cursor,
      'cursor',
    );
    const checkpointDigest = await digestAgentProcedureV3Domain(
      retainedState.checkpoint,
      'checkpoint',
    );
    const trusted: AgentProcedureReviewWitnessTrustedStateV3 = Object.freeze({
      humanApprovedReviewPlanDigest: reviewPlan.planDigest,
      checkpointDigest,
      cursorDigest,
      documentRevision: snapshot.document.revision,
      documentEpoch: snapshot.epoch,
      documentGeneration: bound.generation,
      milestoneOrdinal: retainedState.checkpoint.cursor.milestone,
      milestoneNodeId: milestoneNodeId(retainedState),
      previewDigest,
    });
    const witness = Object.freeze({
      version: AGENT_PROCEDURE_REVIEW_WITNESS_V3,
      reviewPlanDigest: reviewPlan.planDigest,
      checkpointDigest,
      cursorDigest,
      documentRevision: snapshot.document.revision,
      documentEpoch: snapshot.epoch,
      documentGeneration: bound.generation,
      milestoneOrdinal: retainedState.checkpoint.cursor.milestone,
      milestoneNodeId: milestoneNodeId(retainedState),
      previewDigest,
      approvedAt: new Date().toISOString(),
    });
    const capability = await mintAgentProcedureReviewActivationV3(
      activationOwnerRef.current,
      reviewPlan,
      witness,
      trusted,
      compiled,
    );
    const nextPreview: PreviewFence = Object.freeze({
      kind: activationKind,
      document: snapshot.document,
      revision: snapshot.document.revision,
      epoch: snapshot.epoch,
      generation: bound.generation,
      dataUrl: captured.capture.dataUrl,
      digest: previewDigest,
    });
    if (
      operationRef.current !== operation ||
      !capability ||
      !authorityIsCurrent(bound, tracker.snapshot()) ||
      interpreterStateRef.current !== retainedState
    ) {
      if (operationRef.current === operation) {
        setBusyState(false);
        setStatus('ready');
        setMessage(
          'The exact preview review could not be activated. Prepare it again.',
        );
      }
      return;
    }
    const record: ActivationRecord = Object.freeze({
      capability,
      trusted,
      plan: reviewPlan,
      authority: bound,
      state: retainedState,
      document: snapshot.document,
      epoch: snapshot.epoch,
      preview: nextPreview,
    });
    activationRef.current = record;
    setPreview(nextPreview);
    setBusyState(false);
    setStatus(activationKind === 'final' ? 'review-required' : 'preview-ready');
    setMessage(
      activationKind === 'final'
        ? 'Final human review required. Accept the exact final result to complete this procedure.'
        : reviewPlan.maxUncheckedMutations === 1
        ? 'Exact local preview reviewed. Run can commit at most one native mutation.'
        : `Exact local preview reviewed. The human-approved checked-local schedule allows up to ${reviewPlan.maxUncheckedMutations} native mutations before the next review.`,
    );
  }, [
    actions,
    approvedMilestonePlanDigest,
    authorityIsCurrent,
    invalidateActivation,
    setBusyState,
  ]);

  const approveMilestonePlan = useCallback(() => {
    const reviewPlan = planRef.current;
    if (
      busyRef.current ||
      !reviewPlan ||
      reviewPlan.reviewPolicy !==
        'human-approved-checked-local-milestones'
    )
      return;
    setApprovedMilestonePlanDigest(reviewPlan.planDigest);
    invalidateActivation();
    setStatus('ready');
    setMessage(
      `Procedure M schedule approved for this tab: up to ${reviewPlan.maxUncheckedMutations} checked-local mutations, then an exact review.`,
    );
  }, [invalidateActivation]);

  const captureFinalPreview = useCallback(
    async (
      expected: EditorDocument,
      epoch: number,
      expectedAuthority: AgentProcedureRoleAuthorityV3 | null,
      operation: number,
      kind: 'milestone' | 'final' | 'recovery',
    ) => {
      const tracker = trackerRef.current;
      if (!tracker || !actions) return false;
      // Native Undo publishes through the renderer asynchronously. Recovery
      // previews have no execution authority, so wait two bounded frames for
      // the exact fenced document to reach the compositor before capture.
      if (expectedAuthority === null) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        const settled = tracker.snapshot();
        if (operationRef.current !== operation || settled.document !== expected || settled.epoch !== epoch)
          return false;
      }
      const captured = await captureAdaptiveAgentPreview({
        capture: () =>
          actions.snapshotComposite({
            documentId: expected.id,
            expectedDocument: expected,
            expectedRevision: expected.revision,
            includeDataUrl: true,
            maxBytes: 1024 * 1024,
            maxEdge: 768,
            minEdge: 128,
          }),
        isCurrent: () => {
          const current = tracker.snapshot();
          return (
            operationRef.current === operation &&
            current.document === expected &&
            current.epoch === epoch
          );
        },
      });
      if (
        captured.kind !== 'success' ||
        !captured.capture.dataUrl ||
        operationRef.current !== operation
      )
        return false;
      const digest = await digestAgentProcedureV3Domain(
        {
          dataUrl: captured.capture.dataUrl,
          width: captured.capture.width,
          height: captured.capture.height,
          revision: expected.revision,
        },
        'review-witness',
      );
      const current = tracker.snapshot();
      if (
        operationRef.current !== operation ||
        current.document !== expected ||
        current.epoch !== epoch ||
        (expectedAuthority !== null && (
          authorityRef.current !== expectedAuthority ||
          !authorityIsCurrent(expectedAuthority, current)
        ))
      )
        return false;
      setPreview(
        Object.freeze({
          kind,
          document: expected,
          revision: expected.revision,
          epoch,
          generation: expectedAuthority?.generation ?? 0,
          dataUrl: captured.capture.dataUrl,
          digest,
        }),
      );
      return true;
    },
    [actions, authorityIsCurrent],
  );

  /**
   * Reduces the exact terminal state to a deliberately small local-memory
   * proof. This is intentionally stricter than rendering “complete”: a
   * missing final capture, failed retained-state replay, stale history, or
   * any recovery/revert marker withholds the callback.
   */
  const emitTerminalOutcomeProof = useCallback(async (
    terminalState: AgentProcedureInterpreterStateV3,
    expectedDocument: EditorDocument,
    expectedEpoch: number,
    expectedAuthority: AgentProcedureRoleAuthorityV3,
    operation: number,
    finalPreviewCaptured: boolean,
  ): Promise<void> => {
    if (
      terminalOutcomeDeliveredRef.current ||
      !mountedRef.current ||
      !finalPreviewCaptured ||
      operationRef.current !== operation ||
      commitSettlingRef.current ||
      revertSettlingRef.current ||
      documentDriftRef.current ||
      pendingRevertRef.current !== null ||
      partialRevertRef.current !== null ||
      revertWitnessRef.current?.recoveryOnly
    ) return;
    const tracker = trackerRef.current;
    const compiled = irRef.current;
    const current = tracker?.snapshot();
    if (
      !tracker ||
      !compiled ||
      !current ||
      current.document !== expectedDocument ||
      current.epoch !== expectedEpoch ||
      authorityRef.current !== expectedAuthority ||
      interpreterStateRef.current !== terminalState ||
      !authorityIsCurrent(expectedAuthority, current)
    ) return;
    const stateValid = await validateAgentProcedureInterpreterStateV3(
      compiled,
      terminalState,
      {
        revision: expectedDocument.revision,
        bindingDigest: expectedAuthority.bindingDigest,
      },
    );
    if (
      !stateValid ||
      terminalOutcomeDeliveredRef.current ||
      !mountedRef.current ||
      operationRef.current !== operation ||
      documentDriftRef.current ||
      pendingRevertRef.current !== null ||
      partialRevertRef.current !== null ||
      revertWitnessRef.current?.recoveryOnly
    ) return;
    const settled = tracker.snapshot();
    const history = useEditorStore.getState().history;
    const receipts = terminalState.checkpoint.receipts;
    let mutationCount = 0;
    for (let index = 0; index < receipts.length; index += 1)
      if (receipts[index]!.kind === 'mutation') mutationCount += 1;
    const span = revertWitnessRef.current;
    const lastWitness = span ? last(span.entries) : null;
    if (
      settled.document !== expectedDocument ||
      settled.epoch !== expectedEpoch ||
      useEditorStore.getState().document !== expectedDocument ||
      !authorityIsCurrent(expectedAuthority, settled) ||
      (mutationCount === 0
        ? Boolean(span?.entries.length)
        : !span ||
          !lastWitness ||
          span.entries.length !== mutationCount ||
          lastWitness.afterDocument !== expectedDocument ||
          lastWitness.afterEpoch !== expectedEpoch ||
          lastWitness.afterAuthority !== expectedAuthority ||
          history !== lastWitness.afterHistory ||
          !sameCommands(history.undoStack, lastWitness.undoStack) ||
          !sameCommands(history.redoStack, lastWitness.redoStack) ||
          history.maxDepth !== lastWitness.maxDepth ||
          last(history.undoStack) !== lastWitness.command ||
          commandPublishedForDocument(expectedDocument) !== lastWitness.command)
    ) return;
    const actionClasses = mutationActionClassesForTerminalProof(compiled, receipts);
    const proof = actionClasses
      ? createAgentProcedureTerminalOutcomeProofV3(receipts, actionClasses)
      : null;
    if (!proof) return;
    // Mark before invoking foreign code: a synchronous rerender, duplicate
    // click, or callback exception must never create a second outcome record.
    terminalOutcomeDeliveredRef.current = true;
    try {
      terminalOutcomeCallbackRef.current?.(proof);
    } catch {
      // Outcome retention is advisory and must not downgrade a proven local
      // completion or retry with a potentially stale callback.
    }
  }, [authorityIsCurrent]);

  /**
   * Retained only by the local same-tab coordinator after unmount. It receives
   * no React setters, canvas actions, role authority, or document references
   * from a remount; it validates the private exact History witness and either
   * performs the complete inverse span or quarantines.
   */
  const revertDetachedRecovery = useCallback(async (): Promise<'reverted' | 'quarantined'> => {
    const span = revertWitnessRef.current;
    const witness = span ? last(span.entries) : null;
    if (!span || !witness) return 'quarantined';
    let store = useEditorStore.getState();
    if (
      store.document !== witness.afterDocument ||
      store.history !== witness.afterHistory ||
      store.history.maxDepth !== witness.maxDepth ||
      last(store.history.undoStack) !== witness.command ||
      !sameCommands(store.history.undoStack, witness.undoStack) ||
      !sameCommands(store.history.redoStack, witness.redoStack) ||
      commandPublishedForDocument(store.document) !== witness.command
    ) return 'quarantined';
    let expectedUndo = witness.undoStack;
    let expectedRedo = witness.redoStack;
    for (let index = span.entries.length - 1; index >= 0; index -= 1) {
      const entry = span.entries[index]!;
      store = useEditorStore.getState();
      if (
        store.document !== entry.afterDocument ||
        last(store.history.undoStack) !== entry.command ||
        !sameCommands(store.history.undoStack, expectedUndo) ||
        !sameCommands(store.history.redoStack, expectedRedo)
      ) return 'quarantined';
      try { useEditorStore.getState().undo(); } catch { return 'quarantined'; }
      const after = useEditorStore.getState();
      if (
        after.document !== entry.beforeDocument ||
        after.document?.revision !== entry.beforeDocument.revision ||
        after.history.undoStack.length !== store.history.undoStack.length - 1 ||
        last(after.history.redoStack) !== entry.command ||
        !sameCommands(after.history.undoStack, expectedUndo.slice(0, expectedUndo.length - 1)) ||
        !sameCommands(after.history.redoStack, [...expectedRedo, entry.command])
      ) return 'quarantined';
      expectedUndo = after.history.undoStack;
      expectedRedo = after.history.redoStack;
    }
    const final = useEditorStore.getState();
    if (
      final.document !== span.baselineDocument ||
      !sameCommands(final.history.undoStack, span.baselineUndoStack)
    ) return 'quarantined';
    revertWitnessRef.current = null;
    pendingRevertRef.current = null;
    return 'reverted';
  }, []);

  const run = useCallback(async () => {
    const tracker = trackerRef.current;
    const compiled = irRef.current;
    const record = activationRef.current;
    if (
      busyRef.current ||
      !executionAvailable ||
      !actions ||
      !tracker ||
      !compiled ||
      !record ||
      !activationIsCurrent(record)
    ) {
      invalidateActivation();
      setStatus('ready');
      setMessage(
        'The exact preview approval is stale. Prepare and review it again.',
      );
      return;
    }
    const acceptingFinalReview =
      record.preview.kind === 'final' && finalReviewRequired;
    const allowInitial =
      record.state.checkpoint.receipts.length === 0
        ? 'trusted-initial'
        : undefined;
    const valid = await validateAgentProcedureInterpreterStateV3(
      compiled,
      record.state,
      {
        revision: record.document.revision,
        bindingDigest: record.authority.bindingDigest,
        ...(allowInitial ? { allowInitialCursor: allowInitial } : {}),
      },
    );
    if (!valid || !mountedRef.current || !activationIsCurrent(record)) {
      if (!mountedRef.current) return;
      invalidateActivation();
      setStatus('attention-required');
      setMessage(
        'The retained checkpoint failed validation. Bind roles again before running.',
      );
      return;
    }
    const historyCapacity = useEditorStore.getState().history;
    if (!acceptingFinalReview && (
      historyCapacity.maxDepth - historyCapacity.undoStack.length <
      record.plan.maxUncheckedMutations
    )) {
      setStatus('attention-required');
      setMessage('Procedure M needs enough retained History depth for its complete reviewed span. Inspect History, then prepare again.');
      return;
    }
    const lease = acquireExecutionLease();
    if (!lease) {
      setMessage('Another reviewed automation run is active.');
      return;
    }
    if (!lease.isActive()) {
      lease.release();
      invalidateActivation();
      setStatus('ready');
      setMessage(
        'The one-use preview approval could not be consumed. Prepare it again.',
      );
      return;
    }
    // Install an abortable pending run before the permit await. Unmount can
    // otherwise strand a same-tab lease between acquisition and interpreter
    // ownership, then let a late permit continuation start against disposed
    // authority.
    const operation = ++operationRef.current;
    const controller = new AbortController();
    const runIdentity: ActiveRun = Object.freeze({ controller, lease, operation });
    activeRunRef.current = runIdentity;
    const abandonPendingRun = (): void => {
      if (activeRunRef.current === runIdentity) releaseRun(runIdentity);
      if (!mountedRef.current) {
        lease.settle?.('idle');
        revokeDetachedCapabilities();
        finishDetachedResources();
      }
    };
    // Test-only local fault injection. It is intentionally unavailable from
    // production builds and consumed once at the start of a local run.
    devFaultRef.current = import.meta.env.DEV
      ? (window.__gimpshopReviewedProcedureV3Fault ?? null)
      : null;
    if (import.meta.env.DEV) delete window.__gimpshopReviewedProcedureV3Fault;
    const milestonePermit = await consumeAgentProcedureMilestoneExecutionPermitV3(
      record.capability,
      activationOwnerRef.current,
      record.trusted,
      record.plan,
      compiled,
    );
    if (
      !mountedRef.current ||
      activeRunRef.current !== runIdentity ||
      operationRef.current !== operation ||
      !lease.isActive()
    ) {
      abandonPendingRun();
      return;
    }
    if (!milestonePermit) {
      abandonPendingRun();
      invalidateActivation();
      setStatus('ready');
      setMessage('The one-use preview approval could not be consumed. Prepare it again.');
      return;
    }
    activationRef.current = null;
    setPreview(null);
    // Continuing accepts the prior reviewed edit. Its exact Undo witness must
    // not suppress recovery for a later mutation that has only a pending
    // native witness when checkpoint settlement fails. A final acceptance is
    // read-only, however, so it retains that settled span for the terminal
    // proof instead of erasing the only exact settlement evidence.
    if (!acceptingFinalReview) {
      revertWitnessRef.current = Object.freeze({
        baselineDocument: record.document,
        baselineEpoch: record.epoch,
        baselineHistory: useEditorStore.getState().history,
        baselineUndoStack: copyCommands(useEditorStore.getState().history.undoStack),
        baselineRedoStack: copyCommands(useEditorStore.getState().history.redoStack),
        entries: Object.freeze([]),
      });
    }
    partialRevertRef.current = null;
    pendingRevertRef.current = null;
    exactPublicationRef.current = false;
    stopRequestedRef.current = false;
    documentDriftRef.current = false;
    setBusyState(true);
    setStatus('running');
    setMessage('Running local reads until the next native review boundary…');

    const result = await runAgentProcedureInterpreterV3(
      compiled,
      {
        revision: () => tracker.snapshot().document?.revision ?? -1,
        inspect: async (request) => {
          const bound = authorityRef.current;
          const before = tracker.snapshot();
          if (!bound || !authorityIsCurrent(bound, before)) return null;
          const measured = await actions.inspectImage({
            ...request,
            documentId: before.document.id,
            expectedDocument: before.document,
            expectedRevision: before.document.revision,
          });
          const after = tracker.snapshot();
          if (
            !measured ||
            after.document !== before.document ||
            after.epoch !== before.epoch ||
            authorityRef.current !== bound ||
            !authorityIsCurrent(bound, after)
          )
            return null;
          const values: Record<string, Record<string, number>> = {};
          const metricNames = Object.keys(measured.metrics);
          for (
            let metricIndex = 0;
            metricIndex < metricNames.length;
            metricIndex += 1
          ) {
            const metric = metricNames[metricIndex]!;
            const raw = measured.metrics[metric];
            if (!raw || typeof raw !== 'object') continue;
            const row: Record<string, number> = {};
            const fields = Object.keys(raw);
            for (
              let fieldIndex = 0;
              fieldIndex < fields.length;
              fieldIndex += 1
            ) {
              const field = fields[fieldIndex]!;
              const value = (raw as Record<string, unknown>)[field];
              if (typeof value === 'number') row[field] = value;
            }
            values[metric] = row;
          }
          return Object.freeze({
            digest: measured.digest,
            values: Object.freeze(values),
          });
        },
        mutate: async (role, args, signal) => {
          const bound = authorityRef.current;
          const before = tracker.snapshot();
          if (!bound || !authorityIsCurrent(bound, before)) return null;
          const storeBefore = useEditorStore.getState();
          if (storeBefore.document !== before.document) return null;
          const priorSpan = revertWitnessRef.current;
          const priorEntry = priorSpan ? last(priorSpan.entries) : null;
          if (priorEntry && (
            storeBefore.history !== priorEntry.afterHistory ||
            !sameCommands(storeBefore.history.undoStack, priorEntry.undoStack) ||
            !sameCommands(storeBefore.history.redoStack, priorEntry.redoStack)
          )) return null;
          commitSettlingRef.current = true;
          const outcome = await executeAgentProcedureRoleMutationV3(
            bound,
            before.document,
            role,
            before.epoch,
            args,
            () => {
              const next = tracker.snapshot();
              return { document: next.document, epoch: next.epoch };
            },
            {
              signal,
              assertActive: () => {
                const current = tracker.snapshot();
                return (
                  activeRunRef.current === runIdentity &&
                  lease.isActive() &&
                  current.document === before.document &&
                  current.epoch === before.epoch &&
                  authorityRef.current === bound &&
                  (!priorEntry || (
                    useEditorStore.getState().history === priorEntry.afterHistory &&
                    sameCommands(useEditorStore.getState().history.undoStack, priorEntry.undoStack) &&
                    sameCommands(useEditorStore.getState().history.redoStack, priorEntry.redoStack)
                  ))
                );
              },
              onExactPublication: (publication) => {
                // This hook is synchronous with the exact store witness. It
                // must run before successor/digest settlement can fail.
                lease.onExactPublication?.();
                exactPublicationRef.current = true;
                const published = publication.published;
                const publishedSnapshot = tracker.snapshot();
                const publishedCommand = commandPublishedForDocument(published);
                if (
                  publishedSnapshot.document === published &&
                  publishedSnapshot.epoch === before.epoch + 1 &&
                  published.revision === before.document.revision + 1 &&
                  publishedCommand &&
                  publishedCommand === last(publication.historyAfter.undoStack)
                ) {
                  pendingRevertRef.current = Object.freeze({
                    beforeDocument: before.document, beforeEpoch: before.epoch,
                    afterDocument: published, afterEpoch: publishedSnapshot.epoch,
                    afterHistory: publication.historyAfter, command: publishedCommand,
                    undoStack: copyCommands(publication.historyAfter.undoStack),
                    redoStack: copyCommands(publication.historyAfter.redoStack),
                    maxDepth: publication.historyAfter.maxDepth,
                  });
                } else {
                  // The coordinator knows an exact publication occurred, but
                  // this run could not transfer a complete local revert proof.
                  documentDriftRef.current = true;
                }
              },
            },
          );
          const after = tracker.snapshot();
          const storeAfter = useEditorStore.getState();
          const command = commandPublishedForDocument(after.document);
          const topCommand = last(storeAfter.history.undoStack);
          const postPublicationFault = devFaultRef.current?.postPublication;
          // Record the native publication before trusting an adapter outcome,
          // digest, successor authority, or checkpoint. This witness is
          // rollback-only until persist authenticates it.
          if (
            after.document && after.document !== before.document && command &&
            command === topCommand && after.document.revision === before.document.revision + 1 &&
            after.epoch === before.epoch + 1
          ) pendingRevertRef.current = Object.freeze({
            beforeDocument: before.document, beforeEpoch: before.epoch,
            afterDocument: after.document, afterEpoch: after.epoch,
            ...(outcome?.successor && postPublicationFault !== 'no-successor'
              ? { afterAuthority: outcome.successor }
              : {}),
            afterHistory: storeAfter.history, command,
            undoStack: copyCommands(storeAfter.history.undoStack),
            redoStack: copyCommands(storeAfter.history.redoStack),
            maxDepth: storeAfter.history.maxDepth,
          });
          if (pendingRevertRef.current && outcome?.successor && postPublicationFault !== 'no-successor') {
            pendingRevertRef.current = Object.freeze({ ...pendingRevertRef.current, afterAuthority: outcome.successor });
          }
          if (
            !outcome ||
            !outcome.successor ||
            !after.document ||
            storeAfter.document !== after.document ||
            after.document === before.document ||
            after.document.revision !== before.document.revision + 1 ||
            after.epoch !== before.epoch + 1 ||
            !command ||
            command !== topCommand
          ) {
            if (
              after.document !== before.document ||
              after.epoch !== before.epoch ||
              storeAfter.history !== storeBefore.history
            )
              documentDriftRef.current = true;
            if (
              after.document &&
              after.document !== before.document &&
              command &&
              command === topCommand
            ) {
              ownedDocumentRef.current = after.document;
            }
            return null;
          }
          if (postPublicationFault === 'no-successor') return null;
          authorityRef.current = outcome.successor;
          ownedDocumentRef.current = after.document;
          if (mountedRef.current) setAuthority(outcome.successor);
          return Object.freeze({
            committed: true,
            revisionBefore: outcome.revisionBefore,
            revisionAfter: outcome.revisionAfter,
            commandWitnessDigest: postPublicationFault === 'bad-digest' ? 'invalid' : outcome.commandWitnessDigest,
            invariantObservedDigest: outcome.invariantObservedDigest,
          });
        },
        persist: (nextState) => {
          if (devFaultRef.current?.persist === 'fail') return false;
          const pending = pendingRevertRef.current;
          const current = tracker.snapshot();
          const store = useEditorStore.getState();
          if (
            !pending ||
            current.document !== pending.afterDocument ||
            current.epoch !== pending.afterEpoch ||
            store.document !== pending.afterDocument ||
            store.history !== pending.afterHistory ||
            !sameCommands(store.history.undoStack, pending.undoStack) ||
            !sameCommands(store.history.redoStack, pending.redoStack) ||
            store.history.maxDepth !== pending.maxDepth ||
            commandPublishedForDocument(store.document) !== pending.command ||
            last(store.history.undoStack) !== pending.command ||
            nextState.checkpoint.cursor.revision !==
              pending.afterDocument.revision ||
            authorityRef.current !== pending.afterAuthority
          ) {
            documentDriftRef.current = true;
            return false;
          }
          const witness: RevertWitness = Object.freeze({
            ...pending,
            state: nextState,
          });
          const span = revertWitnessRef.current;
          const previous = span ? last(span.entries) : null;
          if (
            !span ||
            (previous
              ? previous.afterDocument !== pending.beforeDocument ||
                previous.afterEpoch !== pending.beforeEpoch
              : span.baselineDocument !== pending.beforeDocument ||
                span.baselineEpoch !== pending.beforeEpoch)
          ) {
            documentDriftRef.current = true;
            return false;
          }
          revertWitnessRef.current = Object.freeze({
            ...span,
            entries: Object.freeze([...span.entries, witness]),
          });
          interpreterStateRef.current = nextState;
          if (mountedRef.current) setInterpreterState(nextState);
          pendingRevertRef.current = null;
          return true;
        },
      },
      {
        signal: controller.signal,
        bindingDigest: record.authority.bindingDigest,
        resume: record.state,
        ...(allowInitial ? { allowInitialCursor: allowInitial } : {}),
        milestonePermit,
      },
    );

    commitSettlingRef.current = false;
    const stopRequested = stopRequestedRef.current;
    stopRequestedRef.current = false;
    const drifted = documentDriftRef.current;
    documentDriftRef.current = false;
    releaseRun(runIdentity);
    if (!mountedRef.current) {
      const recovery = Boolean(pendingRevertRef.current || revertWitnessRef.current?.entries.length);
      if (recovery) {
        runIdentity.lease.settle?.('recovery-required');
        const installed = reviewedProcedureV3RunCoordinator.installRecovery(
          runIdentity.lease.generation,
          revertDetachedRecovery,
        );
        if (!installed) runIdentity.lease.settle?.('quarantined');
      } else {
        runIdentity.lease.settle?.(exactPublicationRef.current ? 'quarantined' : 'idle');
      }
      revokeDetachedCapabilities();
      finishDetachedResources();
      return;
    }
    if (operationRef.current !== operation) return;
    setBusyState(false);
    const current = tracker.snapshot();
    const currentAuthority = authorityRef.current;
    // A command can publish before checkpoint validation/persist reports a
    // failure. Promote its exact native witness into rollback-only recovery;
    // it is never an authorization to continue, but it must not be discarded.
    const pendingRecovery = pendingRevertRef.current as Omit<
      RevertWitness,
      'state'
    > | null;
    if (
      pendingRecovery &&
      current.document === pendingRecovery.afterDocument &&
      current.epoch === pendingRecovery.afterEpoch &&
      useEditorStore.getState().document === pendingRecovery.afterDocument &&
      useEditorStore.getState().history === pendingRecovery.afterHistory &&
      sameCommands(useEditorStore.getState().history.undoStack, pendingRecovery.undoStack) &&
      sameCommands(useEditorStore.getState().history.redoStack, pendingRecovery.redoStack) &&
      useEditorStore.getState().history.maxDepth === pendingRecovery.maxDepth &&
      (!pendingRecovery.afterAuthority || currentAuthority === pendingRecovery.afterAuthority) &&
      last(useEditorStore.getState().history.undoStack) === pendingRecovery.command
    ) {
      const span = revertWitnessRef.current;
      if (span) {
        const witness: RevertWitness = Object.freeze({
          ...pendingRecovery,
          ...(result.state ? { state: result.state } : {}),
        });
        revertWitnessRef.current = Object.freeze({
          ...span, recoveryOnly: true, entries: Object.freeze([...span.entries, witness]),
        });
        pendingRevertRef.current = null;
      }
    }
    const spanForRecovery = revertWitnessRef.current;
    const terminalRecoveryWitness = spanForRecovery
      ? last(spanForRecovery.entries)
      : null;
    const recoveryHistory = useEditorStore.getState().history;
    const hasCommittedSpan = Boolean(
      terminalRecoveryWitness &&
      current.document === terminalRecoveryWitness.afterDocument &&
      current.epoch === terminalRecoveryWitness.afterEpoch &&
      recoveryHistory === terminalRecoveryWitness.afterHistory &&
      sameCommands(recoveryHistory.undoStack, terminalRecoveryWitness.undoStack) &&
      sameCommands(recoveryHistory.redoStack, terminalRecoveryWitness.redoStack) &&
      recoveryHistory.maxDepth === terminalRecoveryWitness.maxDepth,
    );
    const captureRecoveryBoundary = async (copy: string) => {
      if (
        !hasCommittedSpan || !current.document
      ) return false;
      const captured = await captureFinalPreview(
        current.document, current.epoch,
        currentAuthority && authorityIsCurrent(currentAuthority, current)
          ? currentAuthority
          : null,
        operation,
        'recovery',
      );
      if (operationRef.current !== operation) return true;
      setStatus(revertWitnessRef.current?.recoveryOnly ? 'attention-required' : 'review-required');
      setMessage(captured
        ? `${copy} Review the fresh exact result or Revert Unreviewed Span.`
        : `${copy} The fresh preview was unavailable; inspect History or Revert Unreviewed Span.`);
      return true;
    };

    if (result.status === 'review-required') {
      if (
        !result.state ||
        result.state !== interpreterStateRef.current ||
        !currentAuthority ||
        !authorityIsCurrent(currentAuthority, current)
      ) {
        setStatus('attention-required');
        setMessage(
          'Attention required. The native edit settled, but its exact review boundary is no longer current.',
        );
        return;
      }
      // A milestone is a review boundary, not merely a message. Capture a
      // fresh, document/epoch-fenced result before allowing the next approval.
      if (result.code === 'final-review-required') {
        setFinalReviewRequired(true);
        await prepareExactPreview('final');
        return;
      }
      const boundaryPreview = await captureFinalPreview(
        current.document,
        current.epoch,
        currentAuthority,
        operation,
        'milestone',
      );
      if (operationRef.current !== operation) return;
      setStatus('review-required');
      setFinalReviewRequired(false);
      setMessage(
        result.code === 'postcondition-failed'
          ? 'The native edit committed, but its numeric postcondition failed. Review the fresh exact result or Revert Native Edit.'
          : stopRequested
            ? 'Stop settled after a proven native edit. Review the fresh exact preview before any continuation.'
            : boundaryPreview
              ? 'Checked-local milestone reached. Review the fresh exact result before continuing.'
              : 'Native edit committed, but the fresh review preview was unavailable. Prepare it again before continuing.',
      );
      return;
    }

    if (result.status === 'complete') {
      if (result.state) {
        interpreterStateRef.current = result.state;
        setInterpreterState(result.state);
      }
      if (
        !current.document ||
        !currentAuthority ||
        drifted ||
        !authorityIsCurrent(currentAuthority, current)
      ) {
        setStatus('attention-required');
        setMessage(
          'Procedure reads completed, but the final document changed before verification.',
        );
        return;
      }
      // A read-only tail after an ordinary milestone still needs its one
      // terminal human acceptance. Mint a fresh, exact final activation; only
      // the subsequent one-use read-only resume may mark completion.
      if (!acceptingFinalReview) {
        setFinalReviewRequired(true);
        await prepareExactPreview('final');
        return;
      }
      const finalCaptured = await captureFinalPreview(
        current.document,
        current.epoch,
        currentAuthority,
        operation,
        'final',
      );
      if (operationRef.current !== operation) return;
      const completedSnapshot = tracker.snapshot();
      if (
        completedSnapshot.document !== current.document ||
        completedSnapshot.epoch !== current.epoch ||
        !authorityIsCurrent(currentAuthority, completedSnapshot)
      ) {
        setStatus('attention-required');
        setMessage(
          'Procedure reads completed, but the exact final document authority changed during preview verification.',
        );
        return;
      }
      setStatus('complete');
      setFinalReviewRequired(false);
      setMessage(
        finalCaptured
          ? 'Procedure complete. The final exact local preview is ready.'
          : 'Procedure complete. The final preview was unavailable; no further mutation was attempted.',
      );
      if (result.state) {
        await emitTerminalOutcomeProof(
          result.state,
          current.document,
          current.epoch,
          currentAuthority,
          operation,
          finalCaptured,
        );
      }
      return;
    }

    if (result.status === 'attention-required') {
      if ((revertWitnessRef.current?.entries.length ?? 0) > 0 && !hasCommittedSpan) {
        invalidateActivation();
        installSessionForSnapshot(
          current,
          'Attention required. History changed after a native publication, so no exact recovery witness remains. Inspect History, then clear or bind roles again.',
        );
        setStatus('attention-required');
        return;
      }
      if (await captureRecoveryBoundary(
        result.code === 'postcondition-unavailable'
          ? 'The native edit committed, but its postcondition proof was unavailable.'
          : 'The native edit committed, but local execution needs recovery.',
      )) return;
      if (
        (drifted ||
          result.code === 'commit-state-uncertain' ||
          pendingRevertRef.current !== null) &&
        !revertWitnessRef.current?.entries.length
      ) {
        installSessionForSnapshot(
          current,
          'Attention required. Document or History changed while the native command settled. Inspect History, then bind roles again.',
        );
        setStatus('attention-required');
        return;
      }
      setStatus('attention-required');
      setMessage(
        result.code === 'commit-state-uncertain'
          ? 'Attention required. A local command may have published without a complete checkpoint proof. Inspect History.'
          : result.code === 'postcondition-unavailable'
            ? 'Attention required. The native edit committed, but its postcondition was unavailable. Inspect the result or Revert Native Edit.'
            : `Attention required. Local execution stopped: ${
                result.code ?? 'checkpoint unavailable'
              }.`,
      );
      return;
    }

    if (drifted) {
      if (await captureRecoveryBoundary('A native edit committed before document drift was detected.')) return;
      installSessionForSnapshot(
        current,
        'The document changed while execution was active. Bind roles again.',
      );
      return;
    }
    if (await captureRecoveryBoundary(
      result.code === 'cancelled'
        ? 'Stop settled after a committed native edit.'
        : `A native edit committed before local execution stopped: ${result.code ?? 'unavailable'}.`,
    )) return;
    installSessionForSnapshot(
      current,
      result.code === 'cancelled'
        ? 'Stopped before a native edit committed. Bind roles again to try again.'
        : `Local execution stopped: ${result.code ?? 'unavailable'}. Bind roles again before retrying.`,
    );
  }, [
    acquireExecutionLease,
    actions,
    activationIsCurrent,
    authorityIsCurrent,
    captureFinalPreview,
    executionAvailable,
    emitTerminalOutcomeProof,
    finalReviewRequired,
    installSessionForSnapshot,
    invalidateActivation,
    prepareExactPreview,
    releaseRun,
    revertDetachedRecovery,
    revokeDetachedCapabilities,
    finishDetachedResources,
    setBusyState,
  ]);

  const stop = useCallback(() => {
    const runIdentity = activeRunRef.current;
    if (!runIdentity || !busyRef.current) return;
    stopRequestedRef.current = true;
    runIdentity.controller.abort();
    setStatus('stopping');
    setMessage(
      'Stop requested. Any possible native publication is being settled and checkpointed before control returns.',
    );
  }, []);

  const revertNativeEdit = useCallback(async () => {
    const tracker = trackerRef.current;
    const span = revertWitnessRef.current;
    const witness = span ? last(span.entries) : null;
    const current = tracker?.snapshot();
    const store = useEditorStore.getState();
    if (
      busyRef.current ||
      !tracker ||
      !span || !witness ||
      !current ||
      current.document !== witness.afterDocument ||
      current.epoch !== witness.afterEpoch ||
      store.document !== witness.afterDocument ||
      store.history !== witness.afterHistory ||
      last(store.history.undoStack) !== witness.command ||
      commandPublishedForDocument(store.document) !== witness.command ||
      (!span.recoveryOnly && (
        interpreterStateRef.current !== witness.state ||
        witness.state?.checkpoint.cursor.revision !== witness.afterDocument.revision
      )) ||
      (!span.recoveryOnly && authorityRef.current !== witness.afterAuthority)
    ) {
      setStatus('attention-required');
      setMessage(
        'Revert is unavailable because the exact document, checkpoint, or History witness changed.',
      );
      return;
    }
    // Fence the full native command suffix before making Undo destructive.
    // Individual History objects change after each undo, so the stable proof
    // is the ordered command chain plus the exact current document.
    for (let index = 0; index < span.entries.length; index += 1) {
      if (
        store.history.undoStack[
          store.history.undoStack.length - span.entries.length + index
        ] !== span.entries[index]!.command
      ) {
        setStatus('attention-required');
        setMessage('Revert is unavailable because the unreviewed History span changed.');
        return;
      }
    }
    if (
      store.history.maxDepth < span.entries.length ||
      !sameCommands(store.history.undoStack, witness.undoStack) ||
      !sameCommands(store.history.redoStack, witness.redoStack)
    ) {
      setStatus('attention-required');
      setMessage('Revert is unavailable because the exact History vectors or retention depth changed.');
      return;
    }
    setBusyState(true);
    setFinalReviewRequired(false);
    // A partial Undo must never leave the preceding milestone pixels dressed
    // up as recovery evidence.
    setPreview(null);
    revertSettlingRef.current = true;
    const operation = ++operationRef.current;
    let undoOrdinal = 0;
    let undoFailed = false;
    let undoneCount = 0;
    let after = current;
    let expectedUndo = witness.undoStack;
    let expectedRedo = witness.redoStack;
    for (let index = span.entries.length - 1; index >= 0; index -= 1) {
      const entry = span.entries[index]!;
      const beforeUndo = tracker.snapshot();
      const beforeHistory = useEditorStore.getState().history;
      if (
        beforeUndo.document !== entry.afterDocument ||
        last(beforeHistory.undoStack) !== entry.command ||
        !sameCommands(beforeHistory.undoStack, expectedUndo) ||
        !sameCommands(beforeHistory.redoStack, expectedRedo)
      ) { undoFailed = true; break; }
      try {
        useEditorStore.getState().undo();
        undoOrdinal += 1;
        if (devFaultRef.current?.undoFailAt === undoOrdinal)
          throw new Error('DEV reviewed-procedure Undo fault');
      } catch { undoFailed = true; break; }
      after = tracker.snapshot();
      const historyAfter = useEditorStore.getState().history;
      const nextUndo = expectedUndo.slice(0, expectedUndo.length - 1);
      const nextRedo = [...expectedRedo, entry.command];
      if (
        after.document !== entry.beforeDocument ||
        after.document.revision !== entry.beforeDocument.revision ||
        after.epoch !== beforeUndo.epoch + 1 ||
        historyAfter === beforeHistory ||
        !sameCommands(historyAfter.undoStack, nextUndo) ||
        !sameCommands(historyAfter.redoStack, nextRedo)
      ) { undoFailed = true; break; }
      expectedUndo = nextUndo;
      expectedRedo = nextRedo;
      undoneCount += 1;
    }
    const finalHistory = useEditorStore.getState().history;
    const baselineUndoMatches = sameCommands(finalHistory.undoStack, span.baselineUndoStack) &&
      sameCommands(finalHistory.undoStack, expectedUndo) &&
      sameCommands(finalHistory.redoStack, expectedRedo);
    const reverted = !undoFailed && baselineUndoMatches &&
      after.document === span.baselineDocument &&
      after.document.revision === span.baselineDocument.revision;
    revertSettlingRef.current = false;
    setBusyState(false);
    if (!reverted) {
      const partialSnapshot = tracker.snapshot();
      const partialHistory = useEditorStore.getState().history;
      const partialChanged =
        partialSnapshot.document !== current.document ||
        partialSnapshot.epoch !== current.epoch ||
        partialHistory !== store.history;
      if (partialSnapshot.document)
        partialRevertRef.current = Object.freeze({
          document: partialSnapshot.document,
          epoch: partialSnapshot.epoch,
          history: partialHistory,
        });
      if (partialSnapshot.document) {
        await captureFinalPreview(
          partialSnapshot.document,
          partialSnapshot.epoch,
          null,
          operation,
          'recovery',
        );
      }
      if (operationRef.current !== operation) return;
      setStatus('attention-required');
      setMessage(
        (undoneCount > 0 || partialChanged)
          ? `Attention required. Revert stopped after ${undoneCount} of ${span.entries.length} fully verified inverse edits; rollback may be partial. Inspect History before any further automation.`
          : 'Attention required. Native Undo did not prove the expected document and History transition.',
      );
      invalidateActivation();
      revokeLocalAuthority();
      return;
    }
    if (operationRef.current !== operation) return;
    revertWitnessRef.current = null;
    partialRevertRef.current = null;
    pendingRevertRef.current = null;
    interpreterStateRef.current = null;
    planRef.current = null;
    setApprovedMilestonePlanDigest(null);
    invalidateActivation();
    if (witness.afterAuthority) revokeAgentProcedureRoleAuthorityV3(witness.afterAuthority);
    authorityRef.current = null;
    setAuthority(null);
    setInterpreterState(null);
    ownedDocumentRef.current = after.document;
    installSessionForSnapshot(
      after,
      'Native edit reverted with History Undo. Bind roles again before running.',
    );
  }, [captureFinalPreview, installSessionForSnapshot, invalidateActivation, revokeLocalAuthority, setBusyState]);

  const clear = useCallback(() => {
    if (busyRef.current) return;
    operationRef.current += 1;
    revokeLocalAuthority();
    interpreterStateRef.current = null;
    planRef.current = null;
    setApprovedMilestonePlanDigest(null);
    revertWitnessRef.current = null;
    pendingRevertRef.current = null;
    onClear();
  }, [onClear, revokeLocalAuthority]);

  const snapshot = trackerRef.current?.snapshot();
  const presentationActivation = activationRef.current;
  const canRun = Boolean(
    executionAvailable &&
    (status === 'preview-ready' || (status === 'review-required' && finalReviewRequired)) &&
    !revertWitnessRef.current?.recoveryOnly &&
    !busy &&
    (preview?.kind === 'activation' ||
      (finalReviewRequired && preview?.kind === 'final')) &&
    presentationActivation &&
    presentationActivation.preview === preview &&
    presentationActivation.authority === authority &&
    presentationActivation.state === interpreterState &&
    snapshot?.document === presentationActivation.document &&
    snapshot.epoch === presentationActivation.epoch &&
    snapshot.document?.revision ===
      presentationActivation.trusted.documentRevision &&
    presentationActivation.trusted.documentGeneration ===
      presentationActivation.authority.generation,
  );
  const revertWitness = revertWitnessRef.current;
  const revertLast = revertWitness ? last(revertWitness.entries) : null;
  const canRevert = Boolean(
    !busy &&
    !partialRevertRef.current &&
    (status === 'review-required' ||
      status === 'attention-required' ||
      status === 'preview-ready') &&
    revertWitness && revertLast &&
    snapshot?.document === revertLast.afterDocument &&
    snapshot.epoch === revertLast.afterEpoch &&
    (revertWitness.recoveryOnly || interpreterState === revertLast.state) &&
    (revertWitness.recoveryOnly || authority === revertLast.afterAuthority),
  );
  const receipts = interpreterState?.checkpoint.receipts ?? [];
  const continuing = (interpreterState?.checkpoint.cursor.milestone ?? 0) > 0;
  const reviewPlan = planRef.current;
  const needsMilestoneApproval =
    reviewPlan?.reviewPolicy === 'human-approved-checked-local-milestones';
  const milestonePlanApproved =
    needsMilestoneApproval &&
    approvedMilestonePlanDigest === reviewPlan?.planDigest;

  return (
    <section
      aria-label="Reviewed Procedure"
      aria-busy={busy}
      className="space-y-3 border-t border-[var(--border)] p-3"
      data-agent-procedure-version="agent-procedure-v3"
      data-agent-procedure-v3-workspace
      data-agent-procedure-v3-status={status}
      data-agent-procedure-v3-checkpoint={
        interpreterState ? 'retained' : 'none'
      }
      data-agent-procedure-v3-final-review={finalReviewRequired ? 'required' : 'none'}
    >
      <div>
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">
          Reviewed Procedure V3
        </h3>
        <p className="text-xs text-[var(--text-secondary)]">
          Provider contacted: no. Jobs created: no. Authority and checkpoints
          remain only in this tab.
        </p>
      </div>
      <p className="break-all text-xs text-[var(--text-secondary)]">
        {reviewPlan?.reviewPolicy === 'human-approved-checked-local-milestones'
          ? `${milestonePlanApproved ? 'Approved' : 'Approval required for'} checked-local milestones · up to ${reviewPlan.maxUncheckedMutations} mutations per review · checked: ${joinReviewedProcedureArray(reviewPlan.checkedLocalInvariantKinds, ', ')}`
          : 'Policy: after every mutation'} · source <code>{audit.sourceDigest}</code>
      </p>
      <details className="rounded border border-[var(--border)] p-2 text-xs text-[var(--text-secondary)]">
        <summary className="focus-ring min-h-11 cursor-pointer py-2">
          What this procedure calls, and how it compares to your operation policy
        </summary>
        <Suspense fallback={<p className="mt-1">Loading provenance…</p>}>
          <ProcedureProvenanceCard
            procedure={procedure}
            audit={audit}
            operationPolicy={operationPolicy}
            declaredManifest={declaredProvenanceManifest}
          />
        </Suspense>
      </details>
      <fieldset
        disabled={!session || !!authority || busy}
        className="space-y-2"
      >
        <legend className="text-xs font-medium text-[var(--text-primary)]">
          Explicit Role Binding
        </legend>
        {mapArray(procedure.roles, (role) => {
          const selectedToken = Object.hasOwn(selected, role.key) ? selected[role.key] ?? '' : '';
          const selectedCandidate = candidateForToken(session?.candidates ?? [], selectedToken);
          return <label key={role.key} className="block min-w-0 text-xs text-[var(--text-secondary)] [overflow-wrap:anywhere]">
            {role.label}
            <select
              aria-label={`Bind ${role.label}`}
              className="focus-ring mt-2 min-h-11 min-w-0 max-w-full w-full rounded border border-[var(--border)] bg-[var(--bg-input)] px-3 text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-50"
              value={selectedToken}
              onChange={(event) =>
                setSelected((value) => ({
                  ...value,
                  [role.key]: event.target.value,
                }))
              }
            >
              <option value="">Choose a layer…</option>
              {mapArray(session?.candidates ?? [], (candidate) => {
                const compatible = arrayContains(role.accepts, candidate.type);
                return <option
                  key={candidate.token}
                  value={candidate.token}
                  disabled={candidate.locked || !compatible}
                >
                  {roleCandidateLabel(candidate, compatible)}
                </option>;
              })}
            </select>
            {selectedCandidate && (
              <span aria-hidden="true" className="mt-1 block min-w-0 text-[11px] [overflow-wrap:anywhere]">
                {roleCandidateLabel(selectedCandidate, arrayContains(role.accepts, selectedCandidate.type))}
              </span>
            )}
          </label>;
        })}
      </fieldset>
      <div className="grid gap-2 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => void bind()}
          disabled={!session || !!authority || busy || !ir}
          className="focus-ring min-h-11 rounded border border-[var(--border)] px-3 text-[14px] text-[var(--text-primary)] disabled:opacity-50"
        >
          Bind Roles
        </button>
        {needsMilestoneApproval && (
          <button
            type="button"
            onClick={approveMilestonePlan}
            disabled={!authority || !interpreterState || busy || milestonePlanApproved}
            className="focus-ring min-h-11 rounded border border-[var(--accent)] px-3 text-[14px] font-semibold text-[var(--text-primary)] disabled:opacity-50"
            data-agent-procedure-v3-approve-milestone-plan
          >
            {milestonePlanApproved
              ? 'Procedure M Schedule Approved'
              : 'Approve Procedure M Schedule'}
          </button>
        )}
        <button
          type="button"
          onClick={() => void prepareExactPreview()}
          disabled={!authority || !interpreterState || busy || status === 'complete' || revertWitnessRef.current?.recoveryOnly || (needsMilestoneApproval && !milestonePlanApproved)}
          className="focus-ring min-h-11 rounded border border-[var(--border)] px-3 text-[14px] text-[var(--text-primary)] disabled:opacity-50"
        >
          Prepare Exact Preview
        </button>
        <button
          type="button"
          onClick={() => void run()}
          disabled={!canRun}
          aria-describedby={
            executionAvailable
              ? undefined
              : 'reviewed-procedure-v3-disabled-reason'
          }
          className="focus-ring min-h-11 rounded bg-action px-3 text-[14px] font-semibold text-white ring-1 ring-inset ring-action-border hover:bg-action-hover disabled:opacity-50"
          data-agent-procedure-v3-primary-action
        >
          <Play className="mr-1 inline size-3" />
          {finalReviewRequired
            ? 'Accept Final Result'
            : continuing
            ? 'Keep Result & Continue'
            : reviewPlan?.reviewPolicy ===
                'human-approved-checked-local-milestones'
              ? 'Run Approved Milestone'
              : 'Run Until Next Review'}
        </button>
        <button
          type="button"
          onClick={stop}
          disabled={!busy || !activeRunRef.current}
          className="focus-ring min-h-11 rounded border border-[var(--border)] px-3 text-[14px] text-[var(--text-primary)] disabled:opacity-50"
        >
          <Square className="mr-1 inline size-3" />
          Stop
        </button>
      </div>
      {!executionAvailable && (
        <p
          id="reviewed-procedure-v3-disabled-reason"
          className="text-xs text-[var(--text-secondary)]"
        >
          Execution is unavailable until the editor enables local automation.
        </p>
      )}
      {canRevert && (
        <button
          type="button"
          onClick={() => void revertNativeEdit()}
          className="focus-ring min-h-11 w-full rounded border border-[var(--border)] px-3 text-[14px] text-[var(--text-primary)]"
          data-agent-procedure-v3-revert
        >
          <Undo2 className="mr-1 inline size-3" />
          {revertWitness && revertWitness.entries.length > 1
            ? 'Revert Unreviewed Span'
            : 'Revert Native Edit'}
        </button>
      )}
      {preview && (
        <figure className="space-y-1">
          <img
             alt={
              preview.kind === 'activation'
                ? 'Exact local procedure preview'
                : preview.kind === 'final'
                  ? 'Final exact local procedure preview'
                  : preview.kind === 'recovery'
                    ? 'Exact local procedure recovery preview'
                    : 'Exact local procedure result preview'
            }
            src={preview.dataUrl}
            data-agent-procedure-v3-preview-revision={preview.revision}
            className="max-h-40 rounded border border-[var(--border)]"
          />
          <figcaption className="text-xs text-[var(--text-muted)]">
            {preview.kind === 'activation'
              ? `Reviewed revision ${preview.revision}`
              : preview.kind === 'final'
                ? 'Final local result'
                : preview.kind === 'recovery'
                  ? `Exact local recovery result at revision ${preview.revision}`
                  : `Exact local result at revision ${preview.revision}`}
          </figcaption>
        </figure>
      )}
      <p
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="rounded text-xs text-[var(--text-secondary)]"
        data-agent-procedure-v3-live-status
      >
        {message}
      </p>
      {receipts.length > 0 && (
        <ol className="space-y-1 text-xs text-[var(--text-secondary)]">
          {mapArray(receipts, (receipt, index) => (
            <li key={`${receipt.resultDigest}-${index}`}>
              {receipt.kind}: {receipt.nodeId} ({receipt.revisionBefore} →{' '}
              {receipt.revisionAfter})
            </li>
          ))}
        </ol>
      )}
      <button
        type="button"
        onClick={clear}
        disabled={busy}
        className="focus-ring min-h-11 w-full rounded border border-[var(--border)] px-3 text-[14px] text-[var(--text-primary)] disabled:opacity-50"
      >
        Clear Procedure
      </button>
    </section>
  );
}
