/**
 * WHY THIS FILE AND `ReviewedProcedureWorkspaceV3.tsx` BOTH EXIST.
 *
 * They are not two versions of one screen and neither is dead. This file is the
 * single mounted entry point — `autopilot/steps/StepsPauseWorkspace` (the
 * intake's Steps host, OAS M4c) renders only `ReviewedProcedureWorkspace`, and
 * nothing else in `src/` imports the V3 file except this one (its other
 * importers are its own tests).
 *
 * What this file is: the import/admission shell. It holds the untrusted JSON
 * import, the size fence, the versioned admission call, and the skill-library
 * and outcome-memory wiring that are common to every procedure version. Once
 * `admitAgentProcedureVersionedWorkspacePolicy` reports a version it hands off:
 *   • V1 — run inline by this component (the tail of the file);
 *   • V2 — `ReviewedProcedureWorkspaceV2`, defined below in this file;
 *   • V3 — `ReviewedProcedureWorkspaceV3`, the separate file.
 *
 * Why V3 is a separate file rather than another in-file branch: ADR 0007 gives
 * V3 its own control-flow interpreter, role binding, milestone-permit contract
 * and terminal outcome proof — a different execution boundary, not a different
 * layout. The two runners share no runner code, and the ~1.9% line overlap
 * between the files is import lines and closing JSX. IMP31 catalog item 11
 * called them "near-duplicates"; that measurement was wrong, and merging them
 * would fuse two deliberately separate authority paths.
 *
 * If you are here to reduce size: the duplication worth removing is *inside*
 * this file, not between the files.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';

import { Play, Square } from 'lucide-react';

import { buildAgentDocumentGraphV1 } from '@/lib/automation/agent/agentDocumentGraph';
import { sha256Text } from '@/lib/automation/core/index';
import {
  executeAgentLocalToolV1,
  type AgentLocalToolExecutionResultV1,
} from '@/lib/automation/agent/local/agentLocalToolExecution';
import { buildAgentObservationV1 } from '@/lib/automation/agent/review/agentObservation';
import {
  AGENT_PROCEDURE_REGISTRY,
  AGENT_PROCEDURE_VERSION,
  runAgentProcedureV1,
  type AgentProcedureCheckpointV1,
  type AgentProcedureResult,
  type AgentProcedureReviewWitnessV1,
  type AgentProcedureTool,
  type AgentProcedureV1,
} from '@/lib/automation/procedure/agentProcedure';
import { type AgentProcedureWorkspaceAuditV1 } from '@/lib/automation/procedure/agentProcedureWorkspacePolicy';
import { admitAgentProcedureVersionedWorkspacePolicy } from '@/lib/automation/procedure/agentProcedureVersionedWorkspacePolicy';
import {
  AGENT_PROCEDURE_V2_VERSION,
  type AgentProcedureCheckpointV2,
  type AgentProcedureV2,
} from '@/lib/automation/procedure/agentProcedureV2';
import {
  AGENT_PROCEDURE_V3_VERSION,
  type AgentProcedureV3,
  type AgentProcedureV3Instruction,
} from '@/lib/automation/procedure/agentProcedureV3';
import type { AgentProcedureWorkspaceAuditV3 } from '@/lib/automation/procedure/agentProcedureWorkspacePolicyV3';
import { createAgentProcedureDocumentEpochTracker } from '@/lib/automation/procedure/agentProcedureDocumentEpochV2';
import {
  confirmAgentProcedureRoleBindingV2,
  createAgentProcedureRoleCandidateSessionV2,
  revokeAgentProcedureRoleAuthorityV2,
  revokeAgentProcedureRoleCandidateSessionV2,
  type AgentProcedureRoleAuthorityV2,
  type AgentProcedureRoleCandidateSessionV2,
} from '@/lib/automation/procedure/agentProcedureRoleBindingV2';
import {
  runAgentProcedureRoleExecutionV2,
  type AgentProcedureRoleExecutionResultV2,
} from '@/lib/automation/procedure/agentProcedureRoleExecutionV2';
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';
import type { Document as EditorDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useAutomationRuntime } from '@/automationRuntime/useAutomationRuntime';
import {
  AutomationMemoryDatabase,
  type OutcomeExemplarDraftV1,
} from '@/lib/automation/project/memory';
import type { AgentProcedureTerminalOutcomeProofV3 } from '@/lib/automation/procedure/procedureTerminalOutcomeProofV3';
import {
  PROCEDURE_SKILL_HANDOFF_EVENT,
  PROCEDURE_SKILL_HANDOFF_ACK_EVENT,
  consumeProcedureSkillHandoffV1,
  type ProcedureSkillHandoffEventDetailV1,
  type ProcedureSkillHandoffDraftV1,
} from '@/automationRuntime/procedureSkillHandoff';
import { captureAdaptiveAgentPreview } from '@/ui/automation/agentRun/agentPreviewCapture';
import { agentProcedureTerminalProofSettlesRunV1 } from '@/ui/automation/agentRun/hooks/useStepsPause';
import { ProcedureRoleBindingsV2 } from './ProcedureRoleBindingsV2';
import { ReviewedProcedureWorkspaceV3 } from './ReviewedProcedureWorkspaceV3';
import { joinReviewedProcedureArray, mapReviewedProcedureArray } from './reviewedProcedureArrays';
import { ProcedureSkillLibraryPanel } from './ProcedureSkillLibraryPanel';
import { countNoun } from '@/lib/shell/copyFormat';
import { REVIEWED_PROCEDURE_NO_DOCUMENT_COPY, REVIEWED_PROCEDURE_RUN_ACTIVE_COPY } from './reviewedProcedureSharedCopy';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Outcome and Execution Contracts — Skill-outcome projection and execution records define the reviewed procedure boundary.
//   2. Status and Result Helpers        — Local status and result copy normalize the states consumed by every workspace version.
//   3. Reviewed V1 Workspace           — Import, preview, run, recovery, and skill-memory state remain in one authority closure.
//   4. V3 Instruction and Audit Views  — V3 instruction, program, and audit surfaces share one read-only projection vocabulary.
//   5. V2 Preview Workspace            — Role bindings, preview accounting, and execution stay coupled to the V2 runner contract.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Outcome and Execution Contracts ────────────────────────────────────────

const MAX_IMPORT_BYTES = 262_144;

export function procedureSkillOutcomeDraft(
  lineage: ProcedureSkillHandoffDraftV1,
  proof: AgentProcedureTerminalOutcomeProofV3,
): OutcomeExemplarDraftV1 | null {
  // The head of this predicate — a complete, proven, human-accepted outcome —
  // is the same one a steps pause settles a run on, and is imported rather than
  // re-typed so the two readers of "the run really succeeded" cannot drift.
  // What follows it are this record's own narrower memory conditions.
  if (!agentProcedureTerminalProofSettlesRunV1(proof) ||
    proof.assertionOutcomeCounts.failed !== 0)
    return null;
  const mutationCount = proof.operationClassCounts.mutation;
  const mutationBand = mutationCount === 1 ? '1' : mutationCount >= 2 && mutationCount <= 4 ? '2-4' : mutationCount >= 5 && mutationCount <= 8 ? '5-8' : mutationCount >= 9 && mutationCount <= 16 ? '9-16' : null;
  if (!mutationBand || proof.operationClassCounts.assertion > 16 || proof.operationClassCounts.assertion > proof.assertionOutcomeCounts.passed)
    return null;
  return Object.freeze({
    skillId: lineage.skillId,
    skillVersion: lineage.version,
    skillArtifactDigest: lineage.artifactDigest,
    taskProfile: Object.freeze({
      taskPack: 'general-layer-polish',
      assetClass: 'unknown',
      effects: Object.freeze(['layer-properties']),
      complexity: 'moderate',
    }),
    parameters: lineage.assignments,
    result: Object.freeze({
      status: 'accepted',
      mutationBand,
      assertionsPassed: proof.assertionOutcomeCounts.passed,
      milestoneReviews: Math.min(4, Math.max(1, proof.operationClassCounts.mutation)),
      recoveryCount: 0,
    }),
  });
}

export interface ReviewedProcedureExecutionLease {
  readonly generation: number;
  isActive(): boolean;
  release(): void;
  /** Local-only exact-publication lifecycle hooks supplied by Agent Run. */
  onExactPublication?(): void;
  detach?(): void;
  settle?(outcome: 'idle' | 'recovery-required' | 'quarantined'): void;
}

export interface ReviewedProcedureWorkspaceProps {
  readonly executionAvailable: boolean;
  /** Synchronous cross-workspace exclusion; never defer this authority to React state. */
  readonly acquireExecutionLease: () => ReviewedProcedureExecutionLease | null;
  /**
   * OAS M3 (ADR 0088) — observation only, for the host that renders this shell
   * at an Autopilot intake: `true` once a procedure has been admitted by the
   * unchanged version dispatcher below, `false` whenever no admitted procedure
   * is held. It reports; it authorizes nothing, it is never read back by the
   * shell, and no branch of the import fence, the envelope unwrap or the
   * version dispatch consults it. The host uses it to declare the run's
   * `proofRule` at the single grant-minting site — the declaration ADR 0088
   * calls "what the person supplied beside the prompt".
   */
  readonly onAdmissionChange?: (admission: ReviewedProcedureAdmissionV1 | null) => void;
  /** A live checked-local task may retain only the V3 procedure that can settle it. */
  readonly checkedLocalTaskActive?: boolean;
  /**
   * OAS M3 (ADR 0088) — observation only, beside `onAdmissionChange`: the V3
   * runner's own one-way terminal-outcome proof, forwarded unchanged to a host
   * that renders this shell as a paused run's steps. It is the same value, in
   * the same fixed shape, that this shell already consumes internally for
   * local skill memory — the runner emits it at most once per run and withholds
   * it for every non-terminal, reverted, recovered or uncertain outcome — so
   * adding this port gives a host no signal the shell did not already have, and
   * no authority at all. No branch of the import fence, the envelope unwrap,
   * the version dispatch or the runner consults it; V1 and V2 admissions have
   * no terminal-proof port and therefore never call it.
   */
  readonly onTerminalOutcomeProof?: (
    proof: AgentProcedureTerminalOutcomeProofV3,
  ) => void;
}

type AdmissionFocusIntent = {
  attempt: number | null;
  trigger: HTMLElement;
  ready: 'v2' | 'v3' | null;
};

/**
 * The versioned admission report for a Steps host. V1/V2 remain fully
 * executable in reviewed mode, while only V3 has the terminal-proof contract
 * a checked-local Autopilot task needs in order to settle truthfully.
 */
export type ReviewedProcedureAdmissionV1 = Readonly<{
  readonly version:
    | typeof AGENT_PROCEDURE_VERSION
    | typeof AGENT_PROCEDURE_V2_VERSION
    | typeof AGENT_PROCEDURE_V3_VERSION;
  readonly canSettleCheckedLocal: boolean;
}>;

/** A paused task cannot swap its V3 settlement witness for a legacy runner. */
export function canReplaceCheckedLocalProcedureAdmissionV1(
  checkedLocalTaskActive: boolean,
  nextVersion: ReviewedProcedureAdmissionV1['version'],
): boolean {
  return !checkedLocalTaskActive || nextVersion === AGENT_PROCEDURE_V3_VERSION;
}

type ProcedureState =
  | 'idle'
  | 'ready'
  | 'running'
  | 'stopping'
  | 'review-required'
  | 'review-recovery-required'
  | 'complete'
  | 'stopped'
  | 'attention-required'
  | 'failed';
type PreviewFence = Readonly<{
  document: EditorDocument;
  revision: number;
  generation: number;
  dataUrl: string;
  width: number;
  height: number;
}>;
type ProcedureRun = Readonly<{
  generation: number;
  controller: AbortController;
  lease: ReviewedProcedureExecutionLease;
}>;

// ── 2. Status and Result Helpers ──────────────────────────────────────────────

function localStatus(): AutomationEditorStatus | null {
  try {
    return window.gimpshopAutomation?.getStatus() ?? null;
  } catch {
    return null;
  }
}

function resultCopy(result: AgentProcedureResult | null): string {
  if (!result) return 'Import a reviewed procedure to begin.';
  if (result.status === 'complete')
    return 'Procedure complete. All local steps finished.';
  if (result.status === 'review-required')
    return 'Edit applied locally. Review the exact preview before continuing.';
  if (result.status === 'attention-required') {
    if (result.code === 'checkpoint-failed-after-mutation')
      return 'Attention required. The edit committed, but its local review checkpoint could not be retained.';
    if (result.code === 'observation-failed-after-mutation')
      return 'Attention required. The edit committed, but the updated document could not be verified.';
    if (result.code === 'mutation-outcome-unavailable')
      return 'Attention required. The action may have committed, but the document could not be rechecked. Inspect History and document state before further automation.';
    return 'Attention required. The document revision changed during a failed local action.';
  }
  if (result.code === 'cancelled')
    return 'Stopped. Applied edits remain undoable in the editor.';
  if (result.code === 'stale')
    return 'The document changed. This procedure can no longer continue.';
  return 'Local execution stopped: ' + result.code + '.';
}

/**
 * In-tab-only controller for a human-imported, closed procedure. It deliberately
 * has no companion, provider, Jobs, Library, or storage dependency.
 */
// ── 3. Reviewed V1 Workspace ──────────────────────────────────────────────────

export function ReviewedProcedureWorkspace({
  checkedLocalTaskActive = false,
  executionAvailable,
  acquireExecutionLease,
  onAdmissionChange,
  onTerminalOutcomeProof,
}: ReviewedProcedureWorkspaceProps) {
  const actions = useCanvasActions();
  const runtime = useAutomationRuntime();
  const document = useEditorStore((state) => state.document);
  const [rawJson, setRawJson] = useState('');
  const [audit, setAudit] = useState<AgentProcedureWorkspaceAuditV1 | null>(
    null,
  );
  const [v2Admission, setV2Admission] = useState<Readonly<{
    procedure: AgentProcedureV2;
    digest: string;
  }> | null>(null);
  const [v3Admission, setV3Admission] = useState<Readonly<{
    procedure: AgentProcedureV3;
    audit: AgentProcedureWorkspaceAuditV3;
    /** An unopened envelope claim, forwarded to the provenance card only to be compared, never trusted. */
    declaredProvenanceManifest?: unknown;
  }> | null>(null);
  const procedureRef = useRef<AgentProcedureV1 | null>(null);
  const [state, setState] = useState<ProcedureState>('idle');
  /*
   * OAS M3 (ADR 0088) — the admission report, derived rather than wired into
   * the dispatcher. Every admitted version sets exactly one of the three
   * holders below and clears the other two, so their disjunction is the whole
   * answer to "does this shell hold an admitted procedure?" without a single
   * branch of the import fence, the envelope unwrap or the version dispatch
   * changing. Every admitted version remains readable and reviewed-executable;
   * only V3 reports the terminal-proof capability a checked-local task needs.
   */
  const procedureAdmission = useMemo<ReviewedProcedureAdmissionV1 | null>(() => {
    if (v3Admission !== null)
      return Object.freeze({
        version: AGENT_PROCEDURE_V3_VERSION,
        canSettleCheckedLocal: true,
      });
    if (v2Admission !== null)
      return Object.freeze({
        version: AGENT_PROCEDURE_V2_VERSION,
        canSettleCheckedLocal: false,
      });
    if (audit !== null)
      return Object.freeze({
        version: AGENT_PROCEDURE_VERSION,
        canSettleCheckedLocal: false,
      });
    return null;
  }, [audit, v2Admission, v3Admission]);
  useEffect(() => {
    onAdmissionChange?.(procedureAdmission);
  }, [onAdmissionChange, procedureAdmission]);
  const [message, setMessage] = useState(
    'Paste a reviewed procedure JSON. No data is sent to Gemini or saved to Jobs.',
  );
  const [acknowledged, setAcknowledged] = useState(false);
  const [result, setResult] = useState<AgentProcedureResult | null>(null);
  const [receipt, setReceipt] = useState('');
  const [preview, setPreview] = useState<PreviewFence | null>(null);
  const [previewCaptureBusy, setPreviewCaptureBusy] = useState(false);
  const [receipts, setReceipts] = useState<readonly string[]>([]);
  const previewGenerationRef = useRef(0);
  /** Changes whenever imported procedure authority is replaced or cleared. */
  const procedureGenerationRef = useRef(0);
  /** Fences asynchronous import reads and policy admission to their initiating intent. */
  const admissionGenerationRef = useRef(0);
  const admissionFocusIntentRef = useRef<AdmissionFocusIntent | null>(null);
  const v2HeadingRef = useRef<HTMLHeadingElement | null>(null);
  const v3HeadingRef = useRef<HTMLHeadingElement | null>(null);
  const runGenerationRef = useRef(0);
  const activeRunRef = useRef<ProcedureRun | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const leaseRef = useRef<ReviewedProcedureExecutionLease | null>(null);
  const checkpointRef = useRef<AgentProcedureCheckpointV1 | null>(null);
  const witnessRef = useRef<AgentProcedureReviewWitnessV1 | null>(null);
  const previewFenceRef = useRef<PreviewFence | null>(null);
  const richResultRef = useRef<AgentLocalToolExecutionResultV1 | null>(null);
  /** The sole exact-object authority for every async read and tool call in a run. */
  const expectedDocumentRef = useRef<EditorDocument | null>(null);
  const captureBusyRef = useRef(false);
  const captureAttemptRef = useRef<number | null>(null);
  const stopRequestedRef = useRef(false);
  const acknowledgementRef = useRef<HTMLInputElement | null>(null);
  const previewStatusRef = useRef<HTMLParagraphElement | null>(null);
  const reviewStatusRef = useRef<HTMLParagraphElement | null>(null);
  const messageRef = useRef<HTMLParagraphElement | null>(null);
  const preparePreviewButtonRef = useRef<HTMLButtonElement | null>(null);
  const previousAuditRef = useRef<AgentProcedureWorkspaceAuditV1 | null>(null);
  const previousPreviewRef = useRef<PreviewFence | null>(null);
  const previousStateRef = useRef<ProcedureState>('idle');
  const restoreFocusAfterPreviewRevocationRef = useRef(false);
  /** Only an opaque saved-skill handoff can set this provenance. */
  const procedureSkillLineageRef = useRef<ProcedureSkillHandoffDraftV1 | null>(null);
  const outcomeMemoryDatabaseRef = useRef<AutomationMemoryDatabase | null>(null);
  if (!outcomeMemoryDatabaseRef.current)
    outcomeMemoryDatabaseRef.current = new AutomationMemoryDatabase();

  const isCurrentRun = useCallback(
    (run: ProcedureRun) =>
      activeRunRef.current === run &&
      controllerRef.current === run.controller &&
      leaseRef.current === run.lease &&
      run.lease.isActive(),
    [],
  );

  /** Never release a lease or abort a controller acquired by a newer run. */
  const releaseRun = useCallback(
    (run: ProcedureRun, retainExpectedDocument = false) => {
      if (activeRunRef.current !== run) return false;
      activeRunRef.current = null;
      if (controllerRef.current === run.controller) {
        run.controller.abort();
        controllerRef.current = null;
      }
      if (leaseRef.current === run.lease) {
        run.lease.release();
        leaseRef.current = null;
      }
      if (!retainExpectedDocument) expectedDocumentRef.current = null;
      return true;
    },
    [],
  );

  const releaseCurrentRun = useCallback(() => {
    const run = activeRunRef.current;
    if (run) releaseRun(run);
  }, [releaseRun]);

  const beginAdmissionAttempt = useCallback((retainFocusIntent = false) => {
    const attempt = ++admissionGenerationRef.current;
    if (retainFocusIntent && admissionFocusIntentRef.current)
      admissionFocusIntentRef.current.attempt = attempt;
    else admissionFocusIntentRef.current = null;
    return attempt;
  }, []);

  const captureAdmissionFocus = useCallback((trigger: HTMLElement, attempt: number | null) => {
    admissionFocusIntentRef.current = { trigger, attempt, ready: null };
  }, []);

  useEffect(() => {
    const abandon = () => { admissionFocusIntentRef.current = null; };
    const onFocusIn = (event: FocusEvent) => {
      if (admissionFocusIntentRef.current && event.target !== admissionFocusIntentRef.current.trigger)
        abandon();
    };
    globalThis.document.addEventListener('focusin', onFocusIn, true);
    globalThis.document.addEventListener('pointerdown', abandon, true);
    globalThis.document.addEventListener('keydown', abandon, true);
    globalThis.document.addEventListener('wheel', abandon, true);
    globalThis.window.addEventListener('blur', abandon);
    return () => {
      globalThis.document.removeEventListener('focusin', onFocusIn, true);
      globalThis.document.removeEventListener('pointerdown', abandon, true);
      globalThis.document.removeEventListener('keydown', abandon, true);
      globalThis.document.removeEventListener('wheel', abandon, true);
      globalThis.window.removeEventListener('blur', abandon);
    };
  }, []);

  // V2 mounts a tracker placeholder before its heading; keep the ticket until that heading exists.
  const completeAdmissionFocus = useCallback((version?: 'v2' | 'v3') => {
    const intent = admissionFocusIntentRef.current;
    if (!intent?.ready || (version && intent.ready !== version)) return;
    const target = intent.ready === 'v2' ? v2HeadingRef.current : v3HeadingRef.current;
    if (!target) return;
    admissionFocusIntentRef.current = null;
    const active = globalThis.document.activeElement;
    if (intent.trigger.isConnected || !globalThis.document.hasFocus()) return;
    if (active && active !== globalThis.document.body && active !== globalThis.document.documentElement && active.isConnected) return;
    target.focus({ preventScroll: true });
  }, []);

  useLayoutEffect(() => {
    completeAdmissionFocus();
  }, [completeAdmissionFocus, v2Admission, v3Admission]);

  const isCurrentAdmissionAttempt = useCallback(
    (attempt: number) => admissionGenerationRef.current === attempt,
    [],
  );

  const failAdmission = useCallback(
    (attempt: number, copy: string) => {
      if (!isCurrentAdmissionAttempt(attempt)) return;
      if (admissionFocusIntentRef.current?.attempt === attempt) admissionFocusIntentRef.current = null;
      setState('failed');
      setMessage(copy);
    },
    [isCurrentAdmissionAttempt],
  );

  const revokeReview = useCallback((copy?: string) => {
    // If this exact preview status owns focus, React removing it would otherwise
    // leave keyboard focus on the document body during a run or recovery.
    if (globalThis.document.activeElement === previewStatusRef.current) {
      restoreFocusAfterPreviewRevocationRef.current = true;
    }
    previewFenceRef.current = null;
    witnessRef.current = null;
    setPreview(null);
    previewGenerationRef.current += 1;
    if (copy) setMessage(copy);
  }, []);

  useEffect(
    () => () => {
      admissionGenerationRef.current += 1;
      admissionFocusIntentRef.current = null;
      releaseCurrentRun();
    },
    [releaseCurrentRun],
  );

  useEffect(() => {
    const fence = previewFenceRef.current;
    if (
      fence &&
      (document !== fence.document || document?.revision !== fence.revision)
    ) {
      revokeReview(
        'The exact local preview is stale because the document object or revision changed.',
      );
      if (state === 'review-required' || state === 'running') {
        releaseCurrentRun();
        setState('failed');
      }
    }
  }, [document, releaseCurrentRun, revokeReview, state]);

  useEffect(() => {
    const imported = audit !== null && previousAuditRef.current !== audit;
    previousAuditRef.current = audit;
    if (imported) {
      window.requestAnimationFrame(() =>
        acknowledgementRef.current?.focus({ preventScroll: true }),
      );
    }
  }, [audit]);

  useEffect(() => {
    const previewBecameReady =
      preview !== null && previousPreviewRef.current !== preview;
    previousPreviewRef.current = preview;
    if (previewBecameReady) {
      window.requestAnimationFrame(() =>
        previewStatusRef.current?.focus({ preventScroll: true }),
      );
      return;
    }
    if (preview === null && restoreFocusAfterPreviewRevocationRef.current) {
      restoreFocusAfterPreviewRevocationRef.current = false;
      window.requestAnimationFrame(() =>
        messageRef.current?.focus({ preventScroll: true }),
      );
    }
  }, [preview]);

  useEffect(() => {
    const previous = previousStateRef.current;
    previousStateRef.current = state;
    if (previous === state || state === 'running' || state === 'stopping')
      return;
    if (state === 'review-required') {
      window.requestAnimationFrame(() =>
        reviewStatusRef.current?.focus({ preventScroll: true }),
      );
      return;
    }
    if (
      state === 'failed' ||
      state === 'complete' ||
      state === 'attention-required'
    ) {
      window.requestAnimationFrame(() => {
        if (
          state === 'failed' &&
          procedureRef.current &&
          !previewFenceRef.current
        ) {
          preparePreviewButtonRef.current?.focus({ preventScroll: true });
          return;
        }
        messageRef.current?.focus({ preventScroll: true });
      });
    }
  }, [state]);

  const admit = useCallback(
    async (
      text: string,
      attempt: number,
      skillLineage: ProcedureSkillHandoffDraftV1 | null = null,
    ) => {
      if (!isCurrentAdmissionAttempt(attempt)) return;
      if (new TextEncoder().encode(text).byteLength > MAX_IMPORT_BYTES) {
        failAdmission(
          attempt,
          'Procedure JSON exceeds the local import limit.',
        );
        return;
      }
      // Optional envelope unwrap, entirely behind the byte fence above and
      // never a fourth procedure version: if `text` parses as JSON and forms
      // an exact-key `agent-procedure-envelope-v1` root, its inner
      // `procedure` and `sourceDigest` are handed to the *unchanged*
      // dispatcher below exactly as `expectedDigest` already supports; any
      // other shape — including invalid JSON — falls through to admitting
      // `text` itself, today's unmodified path. The envelope parser is
      // dynamically imported so it never loads with this shell.
      let admissionInput: unknown = text;
      let expectedDigest: string | undefined;
      let declaredProvenanceManifest: unknown;
      try {
        const parsedForEnvelope = JSON.parse(text) as unknown;
        const { parseAgentProcedureEnvelopeV1 } = await import(
          '@/lib/automation/procedure/agentProcedureEnvelopeV1'
        );
        const envelope = parseAgentProcedureEnvelopeV1(parsedForEnvelope);
        if (envelope) {
          admissionInput = envelope.procedure;
          expectedDigest = envelope.sourceDigest;
          declaredProvenanceManifest = envelope.declaredManifest;
        }
      } catch {
        // Not JSON, or the envelope module could not be reached: admit
        // `text` itself below, unchanged.
      }
      if (!isCurrentAdmissionAttempt(attempt)) return;
      try {
        const admitted = await admitAgentProcedureVersionedWorkspacePolicy(
          admissionInput,
          expectedDigest,
        );
        if (!isCurrentAdmissionAttempt(attempt)) return;
        if (admitted.status !== 'admitted') {
          if (admissionFocusIntentRef.current?.attempt === attempt) admissionFocusIntentRef.current = null;
          setState('failed');
          setAudit(null);
          procedureRef.current = null;
          procedureSkillLineageRef.current = null;
          setMessage('Procedure import was rejected: ' + admitted.code + '.');
          return;
        }
        if (!canReplaceCheckedLocalProcedureAdmissionV1(
          checkedLocalTaskActive,
          admitted.version,
        )) {
          if (admissionFocusIntentRef.current?.attempt === attempt) admissionFocusIntentRef.current = null;
          setMessage(
            'This paused checked-local task remains bound to its admitted Procedure V3. Stop this task before replacing its steps with Procedure V1 or V2.',
          );
          return;
        }
        // Drop untrusted source text once only normalized, frozen procedure/audit data remains.
        setRawJson('');
        procedureGenerationRef.current += 1;
        if (admitted.version === AGENT_PROCEDURE_V2_VERSION) {
          if (admissionFocusIntentRef.current?.attempt === attempt) admissionFocusIntentRef.current.ready = 'v2';
          releaseCurrentRun();
          procedureRef.current = null;
          setAudit(null);
          setV3Admission(null);
          procedureSkillLineageRef.current = null;
          setV2Admission(
            Object.freeze({
              procedure: admitted.procedure,
              digest: admitted.audit.digest,
            }),
          );
          setState('ready');
          setMessage(
            'Procedure admitted locally. Bind every symbolic layer role before preparing a preview.',
          );
          admissionGenerationRef.current += 1;
          return;
        }
        if (admitted.version === AGENT_PROCEDURE_V3_VERSION) {
          if (admissionFocusIntentRef.current?.attempt === attempt) admissionFocusIntentRef.current.ready = 'v3';
          releaseCurrentRun();
          procedureRef.current = null;
          setAudit(null);
          setV2Admission(null);
          setV3Admission(
            Object.freeze({
              procedure: admitted.procedure,
              audit: admitted.audit,
              declaredProvenanceManifest,
            }),
          );
          procedureSkillLineageRef.current = skillLineage;
          setState('ready');
          setMessage(
            'Procedure V3 admitted locally. Bind roles, acknowledge the review schedule, and prepare an exact preview before execution.',
          );
          admissionGenerationRef.current += 1;
          return;
        }
        setV2Admission(null);
        setV3Admission(null);
        if (admissionFocusIntentRef.current?.attempt === attempt) admissionFocusIntentRef.current = null;
        procedureSkillLineageRef.current = null;
        procedureRef.current = admitted.procedure;
        setAudit(admitted.audit);
        checkpointRef.current = null;
        witnessRef.current = null;
        previewFenceRef.current = null;
        setPreview(null);
        setAcknowledged(false);
        setResult(null);
        setReceipt('');
        setReceipts([]);
        setState('ready');
        setMessage(
          'Procedure admitted locally. It contains ' +
            admitted.audit.mutationCount +
            ' of 4 allowed edits; provider contacted: no; retained only in this tab.',
        );
        // This normalized replacement closes the winning import attempt.
        admissionGenerationRef.current += 1;
      } catch {
        failAdmission(
          attempt,
          'The reviewed procedure could not be admitted locally.',
        );
      }
    },
    [
      checkedLocalTaskActive,
      failAdmission,
      isCurrentAdmissionAttempt,
      releaseCurrentRun,
    ],
  );

  /**
   * Full Project can publish only a process-local opaque skill locator. This
   * listener reloads and verifies the immutable local row before the existing
   * admission path sees freshly instantiated source. Nothing restores a
   * binding, schedule acknowledgement, preview, lease, or execution permit.
   */
  useEffect(() => {
    const onHandoff = (event: Event) => {
      const detail = (event as CustomEvent<ProcedureSkillHandoffEventDetailV1>).detail;
      const attempt = beginAdmissionAttempt();
      void consumeProcedureSkillHandoffV1(detail?.handoffId).then((result) => {
        if (!isCurrentAdmissionAttempt(attempt)) return;
        if (result.status !== 'admitted') {
          failAdmission(
            attempt,
            'The selected local procedure skill is missing, stale, invalid, or was already loaded. Nothing was restored.',
          );
          return;
        }
        window.dispatchEvent(new CustomEvent(PROCEDURE_SKILL_HANDOFF_ACK_EVENT, {
          detail: Object.freeze({ handoffId: detail.handoffId }),
        }));
        setRawJson(result.source);
        void admit(result.source, attempt, result.lineage);
      }).catch(() => {
        failAdmission(
          attempt,
          'The selected local procedure skill could not be loaded for fresh review.',
        );
      });
    };
    window.addEventListener(PROCEDURE_SKILL_HANDOFF_EVENT, onHandoff);
    return () => window.removeEventListener(PROCEDURE_SKILL_HANDOFF_EVENT, onHandoff);
  }, [admit, beginAdmissionAttempt, failAdmission, isCurrentAdmissionAttempt]);

  const captureExactLocalPreview = useCallback(
    async (
      expected: EditorDocument,
      revision: number,
      run?: ProcedureRun,
    ): Promise<boolean> => {
      if (captureBusyRef.current) return false;
      // Revoke old visual/witness authority before the first await.
      previewFenceRef.current = null;
      witnessRef.current = null;
      setPreview(null);
      captureBusyRef.current = true;
      setPreviewCaptureBusy(true);
      const generation = ++previewGenerationRef.current;
      const procedureGeneration = procedureGenerationRef.current;
      captureAttemptRef.current = generation;
      const isCaptureCurrent = () =>
        procedureGenerationRef.current === procedureGeneration &&
        previewGenerationRef.current === generation &&
        (!run || isCurrentRun(run));
      try {
        const statusBefore = localStatus();
        if (
          !actions ||
          !statusBefore?.document ||
          statusBefore.document.id !== expected.id ||
          statusBefore.document.revision !== revision
        ) {
          return false;
        }
        const isCurrent = () =>
          useEditorStore.getState().document === expected &&
          expected.revision === revision &&
          localStatus()?.document?.id === expected.id &&
          localStatus()?.document?.revision === revision;
        const captured = await captureAdaptiveAgentPreview({
          capture: () =>
            actions.snapshotComposite({
              documentId: expected.id,
              expectedDocument: expected,
              expectedRevision: revision,
              includeDataUrl: true,
              maxBytes: 1024 * 1024,
              maxEdge: 768,
              minEdge: 128,
            }),
          isCurrent,
        });
        if (
          captured.kind !== 'success' ||
          !captured.capture.dataUrl ||
          !isCurrent() ||
          !isCaptureCurrent()
        ) {
          return false;
        }
        const next = Object.freeze({
          document: expected,
          revision,
          generation,
          dataUrl: captured.capture.dataUrl,
          width: captured.capture.width,
          height: captured.capture.height,
        });
        previewFenceRef.current = next;
        setPreview(next);
        return true;
      } catch {
        return false;
      } finally {
        if (captureAttemptRef.current === generation) {
          captureAttemptRef.current = null;
          captureBusyRef.current = false;
          setPreviewCaptureBusy(false);
        }
      }
    },
    [actions, isCurrentRun],
  );

  const prepareInitialPreview = useCallback(async () => {
    const current = useEditorStore.getState().document;
    if (!current) {
      setMessage('Open or create a document before preparing a local preview.');
      return;
    }
    const procedureGeneration = procedureGenerationRef.current;
    setMessage('Preparing an exact local preview. No data leaves this tab.');
    if (await captureExactLocalPreview(current, current.revision)) {
      if (procedureGenerationRef.current !== procedureGeneration) return;
      setState('ready');
      setResult(null);
      setReceipt('');
      setMessage(
        'Exact local preview ready. You can run until the next review.',
      );
    } else {
      if (procedureGenerationRef.current !== procedureGeneration) return;
      setState('failed');
      setMessage(
        'The local preview could not be captured. Running is blocked.',
      );
    }
  }, [captureExactLocalPreview]);

  const run = useCallback(
    async (continueAfterReview: boolean) => {
      const procedure = procedureRef.current;
      const auditNow = audit;
      const retainedRun = continueAfterReview ? activeRunRef.current : null;
      if (
        !procedure ||
        !auditNow ||
        !acknowledged ||
        !executionAvailable ||
        state === 'complete'
      )
        return;
      const current = useEditorStore.getState().document;
      if (!current) {
        if (retainedRun) releaseRun(retainedRun);
        setState('failed');
        setMessage(
          'Open or create a document before running a reviewed procedure.',
        );
        return;
      }
      const initialPreview = previewFenceRef.current;
      if (
        !continueAfterReview &&
        (!initialPreview ||
          initialPreview.document !== current ||
          initialPreview.revision !== current.revision)
      ) {
        setMessage(
          'Prepare an exact local preview before running this procedure.',
        );
        return;
      }
      if (continueAfterReview) {
        const checkpoint = checkpointRef.current;
        const witness = witnessRef.current;
        const preview = previewFenceRef.current;
        if (
          !checkpoint ||
          !witness ||
          !preview ||
          preview.document !== current ||
          preview.revision !== current.revision ||
          witness.digest !== auditNow.digest ||
          witness.revision !== current.revision ||
          witness.nextStep !== checkpoint.nextStep
        ) {
          if (retainedRun) releaseRun(retainedRun);
          setState('failed');
          setMessage('The review witness is stale. Continuing is blocked.');
          return;
        }
      }
      const lease = continueAfterReview
        ? leaseRef.current
        : acquireExecutionLease();
      if (!lease || !lease.isActive()) {
        if (lease) lease.release();
        setMessage(REVIEWED_PROCEDURE_RUN_ACTIVE_COPY);
        return;
      }
      leaseRef.current = lease;
      const controller = new AbortController();
      const runIdentity = Object.freeze({
        generation: ++runGenerationRef.current,
        controller,
        lease,
      });
      activeRunRef.current = runIdentity;
      controllerRef.current = controller;
      expectedDocumentRef.current = current;
      stopRequestedRef.current = false;
      setState('running');
      setMessage('Running locally until the next required review.');
      const adapter = {
        observe: async () => {
          const observed = expectedDocumentRef.current;
          const status = localStatus();
          if (
            !isCurrentRun(runIdentity) ||
            !observed ||
            useEditorStore.getState().document !== observed ||
            !status?.document ||
            status.document.id !== observed.id ||
            status.document.revision !== observed.revision
          )
            return { ok: false, revision: 0, activeLayerHandle: null };
          const graph = await buildAgentDocumentGraphV1(observed);
          if (
            !graph ||
            !isCurrentRun(runIdentity) ||
            expectedDocumentRef.current !== observed ||
            useEditorStore.getState().document !== observed ||
            graph.document.revision !== observed.revision
          )
            return {
              ok: false,
              revision: observed.revision,
              activeLayerHandle: null,
            };
          return {
            ok: true,
            revision: observed.revision,
            activeLayerHandle: graph.activeHandle,
          };
        },
        execute: async (tool: AgentProcedureTool, args: unknown) => {
          const observed = expectedDocumentRef.current;
          const status = localStatus();
          if (
            !isCurrentRun(runIdentity) ||
            !observed ||
            useEditorStore.getState().document !== observed ||
            !status?.document ||
            status.document.id !== observed.id ||
            status.document.revision !== observed.revision
          )
            return { ok: false, revision: observed?.revision ?? 0 };
          richResultRef.current = null;
          if (AGENT_PROCEDURE_REGISTRY[tool].sideEffect === 'mutation') {
            // Revoke the pre-edit witness before the first await. React can
            // observe a native store publication before the executor promise
            // resumes, so post-commit revocation alone is too late.
            revokeReview();
          }
          const graph = await buildAgentDocumentGraphV1(observed);
          if (
            !graph ||
            expectedDocumentRef.current !== observed ||
            useEditorStore.getState().document !== observed
          )
            return { ok: false, revision: observed.revision };
          try {
            const observation = await buildAgentObservationV1(
              status,
              [],
              undefined,
              graph,
            );
            if (
              !isCurrentRun(runIdentity) ||
              expectedDocumentRef.current !== observed ||
              useEditorStore.getState().document !== observed
            )
              return { ok: false, revision: observed.revision };
            const local = await executeAgentLocalToolV1({
              tool,
              args,
              actions,
              runtime,
              getStatus: () => {
                const currentStatus = localStatus();
                if (!currentStatus) throw new Error('local-status-unavailable');
                return currentStatus;
              },
              observedDocument: observed,
              observedStatus: status,
              observation,
              actionDigest: auditNow.digest,
              signal: controller.signal,
              assertActive: () =>
                isCurrentRun(runIdentity) && !stopRequestedRef.current,
            });
            if (!isCurrentRun(runIdentity))
              return { ok: false, revision: observed.revision };
            richResultRef.current = local;
            if (local.kind === 'committed') {
              const published = useEditorStore.getState().document;
              if (
                !published ||
                published === observed ||
                published.revision !== local.revisionAfter
              )
                return {
                  ok: false,
                  revision: published?.revision ?? observed.revision,
                };
              // A proven immutable commit intentionally replaces the Document object.
              previewFenceRef.current = null;
              witnessRef.current = null;
              setPreview(null);
              previewGenerationRef.current += 1;
              expectedDocumentRef.current = published;
              setReceipt(
                'Local receipt: step committed at revision ' +
                  local.revisionAfter +
                  '.',
              );
              return { ok: true, revision: local.revisionAfter };
            }
            if (local.kind === 'read')
              return { ok: true, revision: local.revision };
            const revision =
              'revisionAfter' in local ? local.revisionAfter : local.revision;
            return { ok: false, revision };
          } catch {
            return { ok: false, revision: observed.revision };
          }
        },
        // The kernel adapter is typed async, but this in-memory validation and retention
        // happens before the returned promise is created; preview capture is deliberately later.
        checkpoint: async (checkpoint: AgentProcedureCheckpointV1) => {
          const currentAfter = expectedDocumentRef.current;
          const last = richResultRef.current;
          if (
            !isCurrentRun(runIdentity) ||
            !currentAfter ||
            useEditorStore.getState().document !== currentAfter ||
            currentAfter.revision !== checkpoint.revision ||
            last?.kind !== 'committed'
          )
            return false;
          checkpointRef.current = checkpoint;
          return true;
        },
      };
      const next = await runAgentProcedureV1(
        procedure,
        auditNow.digest,
        adapter,
        {
          checkpoint: checkpointRef.current ?? undefined,
          reviewedCheckpoint: continueAfterReview
            ? (witnessRef.current ?? undefined)
            : undefined,
          signal: controller.signal,
        },
      );
      if (!isCurrentRun(runIdentity)) return;
      setResult(next);
      setMessage(resultCopy(next));
      if (next.status === 'review-required') {
        const committed = expectedDocumentRef.current;
        const previewOk =
          committed &&
          (richResultRef.current?.kind !== 'committed' ||
            richResultRef.current.rendererAvailable)
            ? await captureExactLocalPreview(
                committed,
                next.checkpoint.revision,
                runIdentity,
              )
            : false;
        if (!isCurrentRun(runIdentity)) return;
        setReceipts(
          next.checkpoint.receipts
            .slice(-4)
            .map(
              (entry) =>
                'Step ' +
                entry.step +
                ': revision ' +
                entry.revisionBefore +
                ' → ' +
                entry.revisionAfter,
            ),
        );
        if (previewOk && !stopRequestedRef.current) {
          setState('review-required');
          setReceipt(
            'Local receipt: step ' +
              next.receipt.step +
              ' completed. Review the exact local preview, then continue.',
          );
        } else if (next.receipt && checkpointRef.current) {
          if (stopRequestedRef.current) {
            setState('stopped');
            setReceipt(
              'Stop completed after step ' +
                next.receipt.step +
                ' committed. The local edit remains undoable.',
            );
            releaseRun(runIdentity);
          } else {
            setState('review-recovery-required');
            setReceipt(
              'Checkpoint retained. The post-mutation preview is unavailable; prepare a recovery preview before continuing.',
            );
          }
        }
      } else if (next.status === 'complete') {
        setState('complete');
        setReceipts(
          next.receipts
            .slice(-4)
            .map(
              (entry) =>
                'Step ' +
                entry.step +
                ': revision ' +
                entry.revisionBefore +
                ' → ' +
                entry.revisionAfter,
            ),
        );
        releaseRun(runIdentity);
      } else if (next.status === 'attention-required') {
        checkpointRef.current = null;
        witnessRef.current = null;
        setState('attention-required');
        releaseRun(runIdentity);
      } else {
        setState(next.code === 'cancelled' ? 'stopped' : 'failed');
        releaseRun(runIdentity);
      }
    },
    [
      acknowledged,
      actions,
      acquireExecutionLease,
      audit,
      captureExactLocalPreview,
      executionAvailable,
      isCurrentRun,
      releaseRun,
      revokeReview,
      runtime,
      state,
    ],
  );

  const stop = useCallback(() => {
    if (state === 'running') {
      stopRequestedRef.current = true;
      activeRunRef.current?.controller.abort();
      setState('stopping');
      setMessage('Stopping after the active local action settles.');
      return;
    }
    releaseCurrentRun();
    checkpointRef.current = null;
    witnessRef.current = null;
    expectedDocumentRef.current = null;
    setState('stopped');
    setMessage('Stopped. Any applied local edits remain undoable.');
  }, [releaseCurrentRun, state]);

  const prepareRecoveryPreview = useCallback(async () => {
    const retainedRun = activeRunRef.current;
    const checkpoint = checkpointRef.current;
    const current = useEditorStore.getState().document;
    if (
      !checkpoint ||
      !current ||
      current.revision !== checkpoint.revision ||
      expectedDocumentRef.current !== current
    ) {
      if (retainedRun) releaseRun(retainedRun);
      setState('failed');
      setMessage('The retained checkpoint is stale. Replace the procedure.');
      return;
    }
    const retainedLease = retainedRun?.lease;
    if (retainedRun && retainedLease?.isActive() !== true) {
      releaseRun(retainedRun);
    }
    const lease =
      retainedLease?.isActive() === true
        ? retainedLease
        : acquireExecutionLease();
    if (!lease || !lease.isActive()) {
      if (lease) lease.release();
      if (retainedRun) releaseRun(retainedRun);
      setState('failed');
      setMessage(REVIEWED_PROCEDURE_RUN_ACTIVE_COPY);
      return;
    }
    leaseRef.current = lease;
    const controller = new AbortController();
    const recoveryRun = Object.freeze({
      generation: ++runGenerationRef.current,
      controller,
      lease,
    });
    activeRunRef.current = recoveryRun;
    controllerRef.current = controller;
    expectedDocumentRef.current = current;
    if (
      (await captureExactLocalPreview(
        current,
        checkpoint.revision,
        recoveryRun,
      )) &&
      isCurrentRun(recoveryRun) &&
      useEditorStore.getState().document === current &&
      checkpointRef.current === checkpoint
    ) {
      setState('review-required');
      setMessage('Recovery preview ready. Review it before continuing.');
    } else {
      if (!isCurrentRun(recoveryRun)) return;
      // Keep the exact checkpoint/document witness: retrying recovery is safe.
      releaseRun(recoveryRun, true);
      setState('review-recovery-required');
      setMessage('Recovery preview is still unavailable.');
    }
  }, [
    acquireExecutionLease,
    captureExactLocalPreview,
    isCurrentRun,
    releaseRun,
  ]);

  const keepAndContinue = useCallback(() => {
    const retainedRun = activeRunRef.current;
    const checkpoint = checkpointRef.current;
    const preview = previewFenceRef.current;
    const current = useEditorStore.getState().document;
    if (
      !checkpoint ||
      !preview ||
      preview.document !== current ||
      preview.revision !== current?.revision ||
      !audit
    ) {
      if (retainedRun) releaseRun(retainedRun);
      setState('failed');
      setMessage('The local review preview is stale. Continuing is blocked.');
      return;
    }
    witnessRef.current = Object.freeze({
      digest: audit.digest,
      revision: checkpoint.revision,
      nextStep: checkpoint.nextStep,
    });
    void run(true);
  }, [audit, releaseRun, run]);

  const clearProcedure = useCallback(() => {
    procedureGenerationRef.current += 1;
    admissionGenerationRef.current += 1;
    admissionFocusIntentRef.current = null;
    previewGenerationRef.current += 1;
    captureAttemptRef.current = null;
    captureBusyRef.current = false;
    setPreviewCaptureBusy(false);
    releaseCurrentRun();
    procedureRef.current = null;
    procedureSkillLineageRef.current = null;
    setV2Admission(null);
    setV3Admission(null);
    checkpointRef.current = null;
    witnessRef.current = null;
    previewFenceRef.current = null;
    setAudit(null);
    setRawJson('');
    setPreview(null);
    setReceipts([]);
    setAcknowledged(false);
    setResult(null);
    setReceipt('');
    setState('idle');
    setMessage('Procedure cleared from this tab. No procedure data was saved.');
  }, [releaseCurrentRun]);

  const loadProcedureSkillForReview = useCallback((source: string) => {
    setRawJson(source);
    const attempt = beginAdmissionAttempt(true);
    void admit(source, attempt);
  }, [admit, beginAdmissionAttempt]);

  const beginProcedureSkillLoad = useCallback((trigger: HTMLButtonElement) => {
    captureAdmissionFocus(trigger, null);
  }, [captureAdmissionFocus]);

  const recordProcedureSkillOutcome = useCallback((
    proof: AgentProcedureTerminalOutcomeProofV3,
    lineage: ProcedureSkillHandoffDraftV1 | null,
  ) => {
    const draft = lineage ? procedureSkillOutcomeDraft(lineage, proof) : null;
    // This is a terminal one-way advisory record. Consume the provenance before
    // storage I/O so a remount/callback replay cannot create a second outcome.
    if (procedureSkillLineageRef.current === lineage)
      procedureSkillLineageRef.current = null;
    if (!draft) return;
    void outcomeMemoryDatabaseRef.current!.recordOutcomeExemplar(draft).catch(() => {
      // Never downgrade a proven completed procedure because optional local
      // memory was unavailable or quota-limited.
    });
  }, []);

  if (v2Admission) {
    return <>
      <ReviewedProcedureWorkspaceV2
        headingRef={(node) => { v2HeadingRef.current = node; if (node) completeAdmissionFocus('v2'); }}
        procedure={v2Admission.procedure}
        procedureDigest={v2Admission.digest}
        actions={actions}
        executionAvailable={executionAvailable}
        acquireExecutionLease={acquireExecutionLease}
        onClear={clearProcedure}
      />
      <ProcedureSkillLibraryPanel onBeginLoadForReview={beginProcedureSkillLoad} onLoadForReview={loadProcedureSkillForReview} />
    </>;
  }

  if (v3Admission) {
    const admittedSkillLineage = procedureSkillLineageRef.current;
    return <>
      <ReviewedProcedureWorkspaceV3
        headingRef={(node) => { v3HeadingRef.current = node; if (node) completeAdmissionFocus('v3'); }}
        key={v3Admission.audit.executionDigest}
        procedure={v3Admission.procedure}
        audit={v3Admission.audit}
        executionAvailable={executionAvailable}
        acquireExecutionLease={acquireExecutionLease}
        onClear={clearProcedure}
        onTerminalOutcomeProof={(proof) => {
          // The shell's own skill-memory record runs FIRST and unconditionally:
          // a host observer that throws must never cost this shell the outcome
          // it already had. The observer sees exactly the same proof object.
          recordProcedureSkillOutcome(proof, admittedSkillLineage);
          onTerminalOutcomeProof?.(proof);
        }}
        declaredProvenanceManifest={v3Admission.declaredProvenanceManifest}
      />
      <ProcedureSkillLibraryPanel procedure={v3Admission.procedure} onBeginLoadForReview={beginProcedureSkillLoad} onLoadForReview={loadProcedureSkillForReview} />
    </>;
  }

  const primary =
    state === 'review-required'
      ? 'Keep Result & Continue Procedure'
      : 'Run Until Next Review';
  return (
    <section
      aria-label="Reviewed Procedure"
      aria-busy={
        state === 'running' || state === 'stopping' || previewCaptureBusy
      }
      className="space-y-3 border-t border-[var(--border)] p-3"
      data-agent-procedure-result-code={
        result && 'code' in result ? result.code : (result?.status ?? 'none')
      }
      data-agent-procedure-local-outcome={
        richResultRef.current
          ? richResultRef.current.kind +
            ('code' in richResultRef.current
              ? ':' + richResultRef.current.code
              : '')
          : 'none'
      }
      data-agent-procedure-status={state}
      data-agent-procedure-step={checkpointRef.current?.nextStep ?? 0}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">
            Reviewed Procedure
          </h3>
          <p className="text-xs text-[var(--text-secondary)]">
            Local-only import. No data is sent to Gemini and nothing is saved to
            Jobs.
          </p>
        </div>
      </div>
      {!audit && (
        <>
          <textarea
            aria-label="Reviewed procedure JSON"
            value={rawJson}
            onChange={(event) => {
              // A changed draft invalidates any pending file read or admission before it can replace this text.
              beginAdmissionAttempt();
              setRawJson(event.currentTarget.value);
              if (state === 'failed') {
                setState('idle');
                setMessage('');
              }
            }}
            className="min-h-28 w-full rounded border border-[var(--border)] bg-[var(--bg-input)] p-2 font-mono text-xs"
            placeholder="Paste reviewed procedure JSON"
          />
          <div className="focus-ring-within relative min-h-11 w-full max-w-full rounded">
            <label
              htmlFor="reviewed-procedure-file"
              className="flex min-h-11 w-full max-w-full items-center justify-center overflow-hidden rounded border border-[var(--border)] bg-[var(--bg-panel-raised)] px-3 text-center text-[14px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] [overflow-wrap:anywhere]"
            >
              Choose Reviewed Procedure JSON File…
            </label>
            <input
              id="reviewed-procedure-file"
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              type="file"
              accept="application/json,.json"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                const attempt = beginAdmissionAttempt();
                captureAdmissionFocus(event.currentTarget, attempt);
                if (file.size > MAX_IMPORT_BYTES) {
                  failAdmission(
                    attempt,
                    'Procedure JSON exceeds the local import limit.',
                  );
                  event.currentTarget.value = '';
                  return;
                }
                void file
                  .text()
                  .then((text) => admit(text, attempt))
                  .catch(() => {
                    failAdmission(
                      attempt,
                      'The local JSON file could not be read.',
                    );
                  });
                event.currentTarget.value = '';
              }}
            />
          </div>
          <button
            type="button"
            className="focus-ring min-h-11 rounded bg-action px-3 text-[14px] font-semibold text-white ring-1 ring-inset ring-action-border transition-colors hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50"
            disabled={!rawJson.trim()}
            onClick={(event) => {
              const attempt = beginAdmissionAttempt();
              captureAdmissionFocus(event.currentTarget, attempt);
              void admit(rawJson, attempt);
            }}
          >
            Review Imported Procedure
          </button>
        </>
      )}
      {audit && (
        <div className="space-y-2 rounded border border-[var(--border)] bg-[var(--bg-panel-raised)] p-2">
          <p className="text-xs text-[var(--text-secondary)]">
            {audit.title} · {audit.mutationCount}/4 edits · provider contacted:
            no · in-tab only
          </p>
          <ol className="space-y-2 text-xs">
            {audit.steps.map((step) => (
              <li key={step.number}>
                <strong>
                  {step.number}. {step.title}
                </strong>
                <div>
                  {step.tool} · {step.sideEffect} · {step.target.semantics}
                </div>
                <code className="break-all text-[var(--text-muted)]">
                  {step.canonicalArgsJson}
                </code>
              </li>
            ))}
          </ol>
        </div>
      )}
      {audit && (
        <label className="flex min-h-11 items-center gap-2 text-xs">
          <input
            ref={acknowledgementRef}
            type="checkbox"
            checked={acknowledged}
            onChange={(event) => setAcknowledged(event.target.checked)}
          />
          I acknowledge that mutations are local, review-gated, and undoable.
        </label>
      )}
      <p
        ref={messageRef}
        aria-atomic="true"
        aria-live="polite"
        data-agent-procedure-live-status
        className="rounded text-xs text-[var(--text-secondary)] focus:ring-2 focus:ring-[var(--accent)]"
        role="status"
        tabIndex={-1}
      >
        {message}
      </p>
      {preview && (
        <figure className="rounded border border-[var(--border)] bg-[var(--bg-canvas)] p-2">
          <img
            src={preview.dataUrl}
            width={preview.width}
            height={preview.height}
            alt="Exact local procedure preview"
            className="max-h-48 w-full object-contain"
          />
          <figcaption
            ref={previewStatusRef}
            className="mt-1 rounded text-xs text-[var(--text-secondary)] focus:ring-2 focus:ring-[var(--accent)]"
            data-agent-procedure-preview-status
            tabIndex={-1}
          >
            Exact local preview · {preview.width} × {preview.height}
          </figcaption>
        </figure>
      )}
      {audit && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            ref={preparePreviewButtonRef}
            className="min-h-11 rounded border border-[var(--border)] px-3 text-sm disabled:opacity-50"
            disabled={
              !acknowledged ||
              state === 'running' ||
              state === 'stopping' ||
              previewCaptureBusy
            }
            onClick={() => void prepareInitialPreview()}
          >
            Prepare Local Preview
          </button>
          {state === 'review-recovery-required' && (
            <button
              type="button"
              className="min-h-11 rounded border border-[var(--border)] px-3 text-sm disabled:opacity-50"
              disabled={previewCaptureBusy}
              onClick={() => void prepareRecoveryPreview()}
            >
              Prepare Recovery Preview
            </button>
          )}
          <button
            type="button"
            data-agent-procedure-primary-action={primary}
            aria-describedby={
              !executionAvailable
                ? 'reviewed-procedure-execution-disabled-reason'
                : undefined
            }
            className="focus-ring min-h-11 rounded bg-action px-3 text-[14px] font-semibold text-white ring-1 ring-inset ring-action-border transition-colors hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50"
            disabled={
              !audit ||
              !acknowledged ||
              !executionAvailable ||
              !preview ||
              previewCaptureBusy ||
              state === 'running' ||
              state === 'stopping' ||
              state === 'review-recovery-required' ||
              state === 'attention-required' ||
              state === 'failed' ||
              state === 'complete'
            }
            onClick={() =>
              state === 'review-required' ? keepAndContinue() : void run(false)
            }
          >
            <Play className="mr-1 inline size-4" />
            {primary}
          </button>
          <button
            type="button"
            className="min-h-11 rounded border border-[var(--border)] px-3 text-sm disabled:opacity-50"
            disabled={
              state !== 'running' &&
              state !== 'review-required' &&
              state !== 'review-recovery-required' &&
              state !== 'attention-required'
            }
            onClick={stop}
          >
            <Square className="mr-1 inline size-4" />
            Stop Procedure
          </button>
          <button
            type="button"
            className="min-h-11 rounded border border-[var(--border)] px-3 text-sm"
            disabled={state === 'running' || state === 'stopping'}
            onClick={clearProcedure}
          >
            Clear / Replace Procedure
          </button>
        </div>
      )}
      {audit && !executionAvailable && (
        <p
          id="reviewed-procedure-execution-disabled-reason"
          className="text-xs text-[var(--text-secondary)]"
        >
          Execution is unavailable until the editor enables local automation.
        </p>
      )}
      <p
        ref={reviewStatusRef}
        data-agent-procedure-receipt={receipt ? 'available' : 'none'}
        className="rounded text-xs text-[var(--text-secondary)] focus:ring-2 focus:ring-[var(--accent)]"
        data-agent-procedure-review-status
        tabIndex={-1}
      >
        {receipt}
      </p>
      {receipts.length > 0 && (
        <ol className="space-y-1 text-xs text-[var(--text-secondary)]">
          {receipts.map((entry) => (
            <li key={entry}>{entry}</li>
          ))}
        </ol>
      )}
      {audit && (
        <p className="text-xs text-[var(--text-muted)]">
          Applied edits are native, local editor commands. Use Undo in GIMPshop
          Web to revert them.
        </p>
      )}
      <ProcedureSkillLibraryPanel onBeginLoadForReview={beginProcedureSkillLoad} onLoadForReview={loadProcedureSkillForReview} />
    </section>
  );
}

// ── 4. V3 Instruction and Audit Views ─────────────────────────────────────────

type ReviewedProcedureWorkspaceV3Props = Readonly<{
  procedure: AgentProcedureV3;
  audit: AgentProcedureWorkspaceAuditV3;
  onClear: () => void;
}>;

function reviewedProcedureV3InstructionCopy(
  instruction: AgentProcedureV3Instruction,
): string {
  if (instruction.kind === 'foreach') {
    const iterations = instruction.iterations?.length ?? 0;
    return `${instruction.id} · foreach ${instruction.targetSet ? `“${instruction.targetSet}”` : ''} · ${iterations} expanded iteration${iterations === 1 ? '' : 's'}${instruction.iterations?.length ? `: ${joinReviewedProcedureArray(instruction.iterations, ', ')}` : ''}`;
  }
  if (instruction.kind === 'if') {
    const thenCount = instruction.thenInstructions?.length ?? 0;
    const elseCount = instruction.elseInstructions?.length ?? 0;
    return `${instruction.id} · conditional${instruction.when ? ` · ${JSON.stringify(instruction.when)}` : ''} · then ${thenCount}, else ${elseCount} instruction${elseCount === 1 ? '' : 's'}`;
  }
  const details =
    instruction.kind === 'inspect'
      ? ` · bind “${instruction.bind ?? 'unavailable'}”${instruction.args && 'metrics' in instruction.args ? ` · ${instruction.args.scope}: ${joinReviewedProcedureArray(instruction.args.metrics, ', ')}` : ''}`
      : `${instruction.target ? ` · ${instruction.target.kind === 'role' ? instruction.target.role : instruction.target.variable}` : ''}${instruction.postcondition ? ` · assertion “${instruction.postcondition.bind}” → ${instruction.postcondition.onFailure}` : ''}`;
  return `${instruction.id} · ${instruction.kind}${details}`;
}

function ReviewedProcedureV3Instructions({
  instructions,
}: Readonly<{ instructions: readonly AgentProcedureV3Instruction[] }>) {
  return (
    <ol className="space-y-1">
      {mapReviewedProcedureArray(instructions, (instruction, index) => (
        <li
          key={`${instruction.id}-${index}`}
          className="[overflow-wrap:anywhere]"
        >
          {reviewedProcedureV3InstructionCopy(instruction)}
          {instruction.kind === 'if' && (
            <div className="mt-1 grid gap-1 border-l border-[var(--border)] pl-2">
              <p>
                <span className="font-medium text-[var(--text-primary)]">
                  Then
                </span>
              </p>
              <ReviewedProcedureV3Instructions
                instructions={instruction.thenInstructions ?? []}
              />
              <p>
                <span className="font-medium text-[var(--text-primary)]">
                  Else
                </span>
              </p>
              <ReviewedProcedureV3Instructions
                instructions={instruction.elseInstructions ?? []}
              />
            </div>
          )}
          {instruction.kind === 'foreach' && (
            <div className="mt-1 grid gap-1 border-l border-[var(--border)] pl-2">
              <p>
                <span className="font-medium text-[var(--text-primary)]">
                  Per-Iteration Template
                </span>
              </p>
              <ReviewedProcedureV3Instructions
                instructions={instruction.thenInstructions ?? []}
              />
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}

function ReviewedProcedureV3Program({
  nodes,
}: Readonly<{ nodes: AgentProcedureV3['body'] }>) {
  return (
    <ol className="space-y-2">
      {mapReviewedProcedureArray(nodes, (node) => (
        <li key={node.id} className="min-w-0 [overflow-wrap:anywhere]">
          <span className="font-medium text-[var(--text-primary)]">
            {node.title}
          </span>
          {node.kind === 'inspect' && (
            <p>{`Inspection bind “${node.bind}” · ${node.args.scope} · ${joinReviewedProcedureArray(node.args.metrics, ', ')}`}</p>
          )}
          {node.kind === 'call' && (
            <>
              <p>{`${node.tool} · ${node.target.kind === 'role' ? node.target.role : node.target.variable}`}</p>
              {node.postcondition && (
                <p>{`Assertion bind “${node.postcondition.bind}” · ${joinReviewedProcedureArray(node.postcondition.inspect.metrics, ', ')} · on failure: ${node.postcondition.onFailure}`}</p>
              )}
            </>
          )}
          {node.kind === 'if' && (
            <div className="mt-1 grid gap-1 border-l border-[var(--border)] pl-2">
              <p>
                <span className="font-medium text-[var(--text-primary)]">
                  Then
                </span>
              </p>
              <ReviewedProcedureV3Program nodes={node.then} />
              <p>
                <span className="font-medium text-[var(--text-primary)]">
                  Else
                </span>
              </p>
              <ReviewedProcedureV3Program nodes={node.else} />
            </div>
          )}
          {node.kind === 'foreach' && (
            <div className="mt-1 border-l border-[var(--border)] pl-2">
              <p>{`For each target in “${node.targetSet}” as “${node.as}”`}</p>
              <ReviewedProcedureV3Program nodes={node.body} />
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}

/** Legacy static projection retained for historical imports; live V3 uses the execution workspace above. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- the doc comment above states the retention: this projection is deliberately kept unrendered, and IMP56 Stage A does not delete code.
function ReviewedProcedureWorkspaceV3Audit({
  procedure,
  audit,
  onClear,
}: ReviewedProcedureWorkspaceV3Props) {
  const displayDigest = (label: string, digest: string) => (
    <p className="min-w-0 text-xs text-[var(--text-secondary)]">
      <span className="font-medium text-[var(--text-primary)]">{label}</span>{' '}
      <code className="break-all">{digest}</code>
    </p>
  );
  return (
    <section
      aria-label="Reviewed Procedure"
      aria-busy="false"
      className="space-y-3 border-t border-[var(--border)] p-3"
      data-agent-procedure-version={AGENT_PROCEDURE_V3_VERSION}
      data-agent-procedure-v3-audit
    >
      <div>
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">
          Reviewed Procedure V3
        </h3>
        <p className="text-xs text-[var(--text-secondary)]">
          Locally compiled review projection. No data is sent to Gemini and
          nothing is saved to Jobs from this projection.
        </p>
      </div>
      <div
        aria-label="Legacy Static Projection"
        className="rounded border border-[var(--accent-muted)] bg-[var(--bg-panel-raised)] p-3"
        role="status"
        aria-atomic="true"
        tabIndex={-1}
      >
        <p className="text-sm font-semibold text-[var(--text-primary)]">
          This legacy projection does not expose controls.
        </p>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">
          Live V3 admissions continue through the checked role binding,
          review-schedule acknowledgement, exact-preview, and local execution
          workflow. This projection itself has no controls.
        </p>
      </div>
      <div
        className="min-w-0 space-y-3 rounded border border-[var(--border)] bg-[var(--bg-input)] p-3 text-xs text-[var(--text-secondary)]"
        data-agent-procedure-v3-summary
      >
        <div>
          <h4 className="font-medium text-[var(--text-primary)]">
            {audit.title}
          </h4>
          <p className="mt-1">
            Policy: review after every mutation; assertion failure stops for
            review.
          </p>
        </div>
        <div>
          <h5 className="font-medium text-[var(--text-primary)]">
            Symbolic Roles
          </h5>
          <ul className="mt-1 space-y-1">
            {mapReviewedProcedureArray(audit.roles, (role) => (
              <li key={role.key}>
                <span className="font-medium text-[var(--text-primary)]">
                  {role.label}
                </span>
                {' · '}
                {joinReviewedProcedureArray(role.accepts, ', ')}
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h5 className="font-medium text-[var(--text-primary)]">
            Target Sets
          </h5>
          <ul className="mt-1 space-y-1">
            {mapReviewedProcedureArray(audit.targetSets, (set) => (
              <li key={set.key}>
                <span className="font-medium text-[var(--text-primary)]">
                  {set.label}
                </span>
                {' · '}
                {set.roles.length} symbolic target
                {set.roles.length === 1 ? '' : 's'}
                {' · Members: '}
                {joinReviewedProcedureArray(set.roles, ', ')}
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h5 className="font-medium text-[var(--text-primary)]">
            Compiled Scope
          </h5>
          <p className="mt-1">
            {audit.sourceNodeCount} source node
            {audit.sourceNodeCount === 1 ? '' : 's'} ·{' '}
            {audit.expandedPrimitiveCount} expanded primitive template
            {audit.expandedPrimitiveCount === 1 ? '' : 's'}
          </p>
        </div>
        <div>
          <h5 className="font-medium text-[var(--text-primary)]">
            Worst-Case Bounds
          </h5>
          <p className="mt-1">
            {audit.worstCasePrimitiveExecutions} executions ·{' '}
            {audit.worstCaseMutations} mutations · {audit.worstCaseInspections}{' '}
            inspections · {audit.worstCaseAssertions} assertions ·{' '}
            {audit.worstCaseInstructions} instructions ·{' '}
            {audit.worstCaseReviews} required reviews · {audit.previewsCaptured}{' '}
            previews captured
          </p>
          <p className="mt-1">
            Policy: {audit.reviewPolicy}; assertion failure:{' '}
            {audit.assertionFailurePolicy}.
          </p>
        </div>
        <div>
          <h5 className="font-medium text-[var(--text-primary)]">
            Expanded Instructions and Branches
          </h5>
          <div className="mt-1">
            <ReviewedProcedureV3Instructions
              instructions={audit.instructions}
            />
          </div>
        </div>
        <div>
          <h5 className="font-medium text-[var(--text-primary)]">
            Compiled Primitives and Canonical Args
          </h5>
          <ol className="mt-1 space-y-2">
            {mapReviewedProcedureArray(audit.compiledSteps, (step, index) => (
              <li
                key={`${step.id}-${index}`}
                className="min-w-0 [overflow-wrap:anywhere]"
              >
                <span className="font-medium text-[var(--text-primary)]">
                  {step.title}
                </span>
                {` · ${step.tool}`}
                {step.targetRole ? ` → ${step.targetRole}` : ''}
                <span className="mt-1 block text-[var(--text-muted)]">
                  {`Primitive ${step.id} · source “${step.sourceNodeId}” · ${step.kind}`}
                  {step.foreachIterationRole
                    ? ` · iteration ${step.foreachIterationOrdinal! + 1}: ${step.foreachIterationRole}`
                    : ''}
                  {step.postconditionParentId
                    ? ` · verifies “${step.postconditionParentId}”`
                    : ''}
                </span>
                <code className="mt-1 block break-all text-[var(--text-muted)]">
                  {step.canonicalArgsJson}
                </code>
              </li>
            ))}
          </ol>
        </div>
        <div>
          <h5 className="font-medium text-[var(--text-primary)]">
            Program, Inspection Binds, and Assertions
          </h5>
          <div className="mt-1">
            <ReviewedProcedureV3Program nodes={procedure.body} />
          </div>
        </div>
        <div className="space-y-1">
          {displayDigest('Source Digest:', audit.sourceDigest)}
          {displayDigest('Execution Digest:', audit.executionDigest)}
        </div>
      </div>
      <p
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="rounded text-xs text-[var(--text-secondary)] focus:ring-2 focus:ring-[var(--accent)]"
        tabIndex={-1}
        data-agent-procedure-v3-live-status
      >
        Static review projection is ready.
      </p>
      <button
        type="button"
        className="focus-ring min-h-11 w-full rounded border border-[var(--border)] px-3 text-[14px] text-[var(--text-primary)]"
        onClick={onClear}
      >
        Clear Audit
      </button>
    </section>
  );
}

// ── 5. V2 Preview Workspace ───────────────────────────────────────────────────

type ReviewedProcedureWorkspaceV2Props = Readonly<{
  headingRef?: Ref<HTMLHeadingElement>;
  procedure: AgentProcedureV2;
  procedureDigest: string;
  actions: ReturnType<typeof useCanvasActions>;
  executionAvailable: boolean;
  acquireExecutionLease: () => ReviewedProcedureExecutionLease | null;
  onClear: () => void;
}>;

type V2Preview = Readonly<{
  document: EditorDocument;
  revision: number;
  epoch: number;
  generation: number;
  dataUrl: string;
  digest: string;
}>;


function countReviewedProcedureMutations(
  steps: AgentProcedureV2['steps'],
): number {
  let count = 0;
  for (let index = 0; index < steps.length; index += 1) {
    if (steps[index]?.tool === 'gimpshop.set_layer_properties') count += 1;
  }
  return count;
}

function reviewedProcedureArrayIncludes<T>(
  items: readonly T[],
  value: T,
): boolean {
  for (let index = 0; index < items.length; index += 1)
    if (items[index] === value) return true;
  return false;
}

async function reviewedProcedurePreviewDigest(
  dataUrl: string,
): Promise<string | null> {
  try {
    return await sha256Text(dataUrl);
  } catch {
    return null;
  }
}

/** V2 remains local: its only executable authority lives in the private role bridge. */
function ReviewedProcedureWorkspaceV2({
  headingRef,
  procedure,
  procedureDigest,
  actions,
  executionAvailable,
  acquireExecutionLease,
  onClear,
}: ReviewedProcedureWorkspaceV2Props) {
  const trackerRef = useRef<ReturnType<
    typeof createAgentProcedureDocumentEpochTracker
  > | null>(null);
  const [trackerReady, setTrackerReady] = useState(false);
  useEffect(() => {
    const next = createAgentProcedureDocumentEpochTracker(useEditorStore);
    trackerRef.current = next;
    setTrackerReady(true);
    return () => {
      next.dispose();
      if (trackerRef.current === next) trackerRef.current = null;
    };
  }, []);
  // Handler effects below guard initialization; this assertion keeps their
  // closed, post-mount local tracker surface precise.
  const tracker = trackerRef.current as ReturnType<
    typeof createAgentProcedureDocumentEpochTracker
  >;
  const [session, setSession] =
    useState<AgentProcedureRoleCandidateSessionV2 | null>(null);
  const sessionRef = useRef<AgentProcedureRoleCandidateSessionV2 | null>(null);
  const [selections, setSelections] = useState<
    Readonly<Record<string, string | undefined>>
  >({});
  const [authority, setAuthority] =
    useState<AgentProcedureRoleAuthorityV2 | null>(null);
  const authorityRef = useRef<AgentProcedureRoleAuthorityV2 | null>(null);
  const checkpointRef = useRef<AgentProcedureCheckpointV2 | null>(null);
  const [preview, setPreview] = useState<V2Preview | null>(null);
  const previewRef = useRef<V2Preview | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [recoveryRequired, setRecoveryRequired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [message, setMessage] = useState(
    'Bind each symbolic role to a reviewed local layer.',
  );
  const [receipt, setReceipt] = useState('');
  const importSignal = useRef(0);
  const acknowledgementRef = useRef<HTMLInputElement>(null);
  const previewButtonRef = useRef<HTMLButtonElement>(null);
  const runButtonRef = useRef<HTMLButtonElement>(null);
  const reviewRef = useRef<HTMLInputElement>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const activeRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  /** Invalidates every async V2 operation, including confirmation and preview. */
  const operationGenerationRef = useRef(0);
  /** Stop may win after publication; retain only proven, local receipt evidence. */
  const stopPendingSettlementRef = useRef(false);
  /** Short-lived exact state that may be published by the V2 kernel itself. */
  const ownedMutationFenceRef = useRef<Readonly<{
    document: EditorDocument;
    revision: number;
    epoch: number;
  }> | null>(null);
  /** Only the closed kernel may classify a document publication while running. */
  const runPhaseRef = useRef(false);

  const snapshot = useCallback(() => {
    if (!tracker) throw new Error('reviewed-procedure-v2-initializing');
    const epoch = tracker.snapshot();
    const state = useEditorStore.getState();
    return {
      document: epoch.document,
      documentEpoch: epoch.epoch,
      generation: authorityRef.current?.generation ?? 0,
      history: state.history,
    };
  }, [tracker]);
  const revoke = useCallback(() => {
    if (authorityRef.current)
      revokeAgentProcedureRoleAuthorityV2(authorityRef.current);
    authorityRef.current = null;
    setAuthority(null);
  }, []);
  const invalidateV2Operation = useCallback(() => {
    operationGenerationRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    if (sessionRef.current)
      revokeAgentProcedureRoleCandidateSessionV2(sessionRef.current);
    sessionRef.current = null;
    setSession(null);
    revoke();
    checkpointRef.current = null;
    previewRef.current = null;
    setPreview(null);
    setAcknowledged(false);
    setReviewed(false);
    setRecoveryRequired(false);
    setBusy(false);
  }, [revoke]);
  const resetForRebind = useCallback(() => {
    // Candidate sessions are real one-shot local capabilities too. Rebind
    // consumes the old one before publishing replacement candidate tokens.
    if (!tracker) return;
    invalidateV2Operation();
    setSelections({});
    setStale(false);
    setRecoveryRequired(false);
    const current = tracker.snapshot();
    const next =
      current.document && tracker.isActive()
        ? createAgentProcedureRoleCandidateSessionV2(
            current.document,
            procedure,
            procedureDigest,
            current.epoch,
          )
        : null;
    sessionRef.current = next;
    setSession(next);
    importSignal.current += 1;
    setMessage(
      next
        ? 'Choose every layer role explicitly. Names are never matched automatically.'
        : REVIEWED_PROCEDURE_NO_DOCUMENT_COPY,
    );
  }, [invalidateV2Operation, procedure, procedureDigest, tracker]);

  useEffect(() => {
    // Development StrictMode performs setup -> cleanup -> setup without an
    // intervening render. Keep this exact instance live when the second setup
    // immediately reclaims it; a real unmount is disposed in the microtask.
    activeRef.current = true;
    resetForRebind();
    return () => {
      activeRef.current = false;
      invalidateV2Operation();
    };
  }, [invalidateV2Operation, resetForRebind, tracker]);

  useEffect(() => {
    if (!trackerReady || !trackerRef.current) return;
    return useEditorStore.subscribe((state) => {
      const current = tracker.snapshot();
      if (!activeRef.current || !authorityRef.current) return;
      if (runPhaseRef.current) return;
      const owned = ownedMutationFenceRef.current;
      // Store subscriptions run synchronously during a command publication, before
      // the kernel can atomically install its successor authority. This narrow
      // fence permits only its exact immutable N -> N+1 / E -> E+1 publication;
      // the kernel still proves the command and installs the successor immediately.
      if (
        owned &&
        state.document !== owned.document &&
        state.document?.id === owned.document.id &&
        state.document?.revision === owned.revision + 1 &&
        current.epoch === owned.epoch + 1
      )
        return;
      if (
        state.document !== current.document ||
        state.document?.revision !== authorityRef.current.revision ||
        current.epoch !== authorityRef.current.documentEpoch
      ) {
        revoke();
        checkpointRef.current = null;
        previewRef.current = null;
        setPreview(null);
        setAcknowledged(false);
        setReviewed(false);
        setStale(true);
        setMessage(
          'Bindings are stale because the document changed. Rebind Layer Roles before continuing.',
        );
      }
    });
  }, [revoke, trackerReady, tracker]);

  useEffect(() => {
    if (!preview) return;
    window.requestAnimationFrame(() => {
      if (checkpointRef.current)
        reviewRef.current?.focus({ preventScroll: true });
      else if (authorityRef.current && !stale)
        runButtonRef.current?.focus({ preventScroll: true });
      else statusRef.current?.focus({ preventScroll: true });
    });
  }, [preview, stale]);

  const candidates = session?.candidates ?? [];
  const roles = mapReviewedProcedureArray(procedure.roles, (role) => ({
    roleKey: role.key,
    label: role.label,
    accepts: mapReviewedProcedureArray(role.accepts, (type) => type),
    candidates: mapReviewedProcedureArray(candidates, (candidate) => ({
      candidateToken: candidate.token,
      layerName: candidate.name,
      layerType: candidate.type,
      reviewPath: candidate.reviewPath,
      ordinal: candidate.ordinal,
      locked: candidate.locked,
      ...(!reviewedProcedureArrayIncludes(role.accepts, candidate.type)
        ? { unavailableReason: 'Incompatible with this role' }
        : {}),
    })),
  }));

  const confirm = useCallback(async () => {
    const currentSession = session;
    const initial = tracker.snapshot();
    if (!currentSession || !initial.document || stale || busy) return;
    const operation = ++operationGenerationRef.current;
    setBusy(true);
    const result = await confirmAgentProcedureRoleBindingV2(
      currentSession,
      selections,
      {
        getSnapshot: () => ({
          document: tracker.snapshot().document!,
          documentEpoch: tracker.snapshot().epoch,
        }),
      },
    );
    if (
      !activeRef.current ||
      operationGenerationRef.current !== operation ||
      sessionRef.current !== currentSession
    ) {
      if (result.ok) revokeAgentProcedureRoleAuthorityV2(result.authority);
      return;
    }
    setBusy(false);
    if (!result.ok) {
      setStale(true);
      setMessage(
        'Layer bindings could not be confirmed. Rebind Layer Roles and choose each layer again.',
      );
      return;
    }
    if (
      tracker.snapshot().document !== initial.document ||
      tracker.snapshot().epoch !== initial.epoch
    ) {
      revokeAgentProcedureRoleAuthorityV2(result.authority);
      setStale(true);
      setMessage(
        'The document changed while bindings were confirmed. Rebind Layer Roles.',
      );
      return;
    }
    authorityRef.current = result.authority;
    setAuthority(result.authority);
    setMessage('Role bindings confirmed.');
    window.requestAnimationFrame(() =>
      acknowledgementRef.current?.focus({ preventScroll: true }),
    );
  }, [busy, selections, session, stale, tracker]);

  const capturePreview = useCallback(
    async (retainAuthorityOnFailure = false) => {
      const current = tracker.snapshot();
      const bound = authorityRef.current;
      if (
        !current.document ||
        !bound ||
        busy ||
        stale ||
        current.epoch !== bound.documentEpoch ||
        current.document.revision !== bound.revision
      )
        return;
      const operation = ++operationGenerationRef.current;
      setBusy(true);
      setReviewed(false);
      previewRef.current = null;
      setPreview(null);
      const captured = await captureAdaptiveAgentPreview({
        capture: () =>
          actions
            ? actions.snapshotComposite({
                documentId: current.document!.id,
                expectedDocument: current.document!,
                expectedRevision: current.document!.revision,
                includeDataUrl: true,
                maxBytes: 1024 * 1024,
                maxEdge: 768,
                minEdge: 128,
              })
            : Promise.resolve(null),
        isCurrent: () => {
          const now = tracker.snapshot();
          return (
            activeRef.current &&
            now.document === current.document &&
            now.epoch === current.epoch &&
            now.document?.revision === current.document?.revision &&
            authorityRef.current === bound
          );
        },
      });
      const digest =
        captured.kind === 'success' && captured.capture.dataUrl
          ? await reviewedProcedurePreviewDigest(captured.capture.dataUrl)
          : null;
      if (!activeRef.current || operationGenerationRef.current !== operation)
        return;
      setBusy(false);
      if (
        !digest ||
        !captured ||
        captured.kind !== 'success' ||
        !captured.capture.dataUrl ||
        !tracker.isActive() ||
        tracker.snapshot().document !== current.document ||
        tracker.snapshot().epoch !== current.epoch ||
        authorityRef.current !== bound
      ) {
        if (retainAuthorityOnFailure && checkpointRef.current) {
          setRecoveryRequired(true);
          setMessage(
            'Checkpoint retained. Prepare Recovery Preview before continuing.',
          );
          return;
        }
        revoke();
        setStale(true);
        setMessage(
          'The exact local preview could not be retained. Rebind Layer Roles.',
        );
        return;
      }
      const next = Object.freeze({
        document: current.document,
        revision: current.document.revision,
        epoch: current.epoch,
        generation: bound.generation,
        dataUrl: captured.capture.dataUrl,
        digest,
      });
      previewRef.current = next;
      setPreview(next);
      setRecoveryRequired(false);
      setMessage(
        'Exact local preview ready. You can run until the next review.',
      );
    },
    [actions, busy, revoke, stale, tracker],
  );

  const captureStoppedRecoveryPreview = useCallback(
    async (revision: number) => {
      const current = tracker.snapshot();
      if (
        !current.document ||
        current.document.revision !== revision ||
        !actions
      )
        return;
      const captured = await captureAdaptiveAgentPreview({
        capture: () =>
          actions.snapshotComposite({
            documentId: current.document!.id,
            expectedDocument: current.document!,
            expectedRevision: revision,
            includeDataUrl: true,
            maxBytes: 1024 * 1024,
            maxEdge: 768,
            minEdge: 128,
          }),
        isCurrent: () => {
          const next = tracker.snapshot();
          return (
            activeRef.current &&
            next.document === current.document &&
            next.epoch === current.epoch &&
            next.document?.revision === revision
          );
        },
      });
      const digest =
        captured.kind === 'success' && captured.capture.dataUrl
          ? await reviewedProcedurePreviewDigest(captured.capture.dataUrl)
          : null;
      const next = tracker.snapshot();
      if (
        !activeRef.current ||
        !digest ||
        captured.kind !== 'success' ||
        !captured.capture.dataUrl ||
        next.document !== current.document ||
        next.epoch !== current.epoch ||
        next.document?.revision !== revision
      )
        return;
      const preview = Object.freeze({
        document: current.document,
        revision,
        epoch: current.epoch,
        generation: 0,
        dataUrl: captured.capture.dataUrl,
        digest,
      });
      previewRef.current = preview;
      setPreview(preview);
      setMessage(
        'Stopped after a local edit committed. Exact local recovery preview ready; rebind Layer Roles before further automation.',
      );
      window.requestAnimationFrame(() =>
        statusRef.current?.focus({ preventScroll: true }),
      );
    },
    [actions, tracker],
  );

  const stopCheckpoint = useCallback(() => {
    revoke();
    if (sessionRef.current)
      revokeAgentProcedureRoleCandidateSessionV2(sessionRef.current);
    sessionRef.current = null;
    setSession(null);
    checkpointRef.current = null;
    setAcknowledged(false);
    setReviewed(false);
    setRecoveryRequired(false);
    setStale(true);
    setMessage(
      'Procedure stopped. The committed local edit remains undoable; rebind Layer Roles before further automation.',
    );
    window.requestAnimationFrame(() =>
      statusRef.current?.focus({ preventScroll: true }),
    );
  }, [revoke]);

  const run = useCallback(
    async (continueAfterReview: boolean) => {
      const bound = authorityRef.current;
      const current = tracker.snapshot();
      const previousPreview = previewRef.current;
      if (
        !bound ||
        !current.document ||
        !executionAvailable ||
        busy ||
        stale ||
        (!continueAfterReview && !acknowledged) ||
        !previousPreview ||
        previousPreview.document !== current.document ||
        previousPreview.revision !== current.document.revision ||
        previousPreview.epoch !== current.epoch ||
        previousPreview.generation !== bound.generation ||
        (continueAfterReview && !reviewed)
      )
        return;
      const lease = acquireExecutionLease();
      if (!lease?.isActive()) {
        lease?.release();
        setMessage(REVIEWED_PROCEDURE_RUN_ACTIVE_COPY);
        return;
      }
      const operation = ++operationGenerationRef.current;
      const controller = new AbortController();
      abortRef.current = controller;
      stopPendingSettlementRef.current = false;
      runPhaseRef.current = true;
      ownedMutationFenceRef.current = Object.freeze({
        document: current.document,
        revision: current.document.revision,
        epoch: current.epoch,
      });
      setBusy(true);
      setReceipt('');
      let result: AgentProcedureRoleExecutionResultV2;
      try {
        result = await runAgentProcedureRoleExecutionV2(
          procedure,
          procedureDigest,
          bound,
          {
            snapshot,
            getStatus: localStatus,
            inspectImage: actions?.inspectImage,
            persistReviewBoundary: (boundary) => {
              if (!activeRef.current || authorityRef.current !== bound)
                return false;
              checkpointRef.current = boundary.checkpoint;
              authorityRef.current = boundary.authority;
              setAuthority(boundary.authority);
              return true;
            },
            installedAuthority: () => authorityRef.current,
          },
          {
            ...(continueAfterReview
              ? {
                  checkpoint: checkpointRef.current,
                  reviewedCheckpoint: {
                    procedureDigest,
                    bindingDigest: bound.bindingDigest,
                    previewDigest: previousPreview.digest,
                    revision: previousPreview.revision,
                    nextStep: checkpointRef.current?.nextStep,
                  },
                  expectedPreviewDigest: previousPreview.digest,
                }
              : {}),
            signal: controller.signal,
          },
        );
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        ownedMutationFenceRef.current = null;
        runPhaseRef.current = false;
        lease.release();
      }
      if (!activeRef.current) return;
      if (operationGenerationRef.current !== operation) {
        // Stop never revives a continuation authority, but it must not hide a
        // mutation already proven by the closed kernel while the abort settled.
        if (
          stopPendingSettlementRef.current &&
          result.status === 'review-required'
        ) {
          revokeAgentProcedureRoleAuthorityV2(result.authority);
          checkpointRef.current = null;
          previewRef.current = null;
          setPreview(null);
          setReceipt(
            `Stop completed after step ${result.receipt.step}: revision ${result.receipt.revisionBefore} → ${result.receipt.revisionAfter}. The local edit remains undoable.`,
          );
          setMessage(
            'Stopped after a local edit committed. Rebind Layer Roles before further automation.',
          );
          void captureStoppedRecoveryPreview(result.receipt.revisionAfter);
        } else if (
          stopPendingSettlementRef.current &&
          result.status === 'attention-required'
        ) {
          setReceipt(
            result.receipt
              ? `Stop settled after step ${result.receipt.step}: revision ${result.receipt.revisionBefore} → ${result.receipt.revisionAfter}.`
              : '',
          );
          setMessage(
            'Attention required. Stop settled after an uncertain local action; inspect History before further automation.',
          );
        } else if (stopPendingSettlementRef.current) {
          setMessage(
            'Stopped. No additional local edit was proven; any earlier edits remain undoable.',
          );
        }
        return;
      }
      setBusy(false);
      if (result.status === 'review-required') {
        authorityRef.current = result.authority;
        setAuthority(result.authority);
        checkpointRef.current = result.checkpoint;
        setReceipt(
          `Step ${result.receipt.step}: revision ${result.receipt.revisionBefore} → ${result.receipt.revisionAfter}; target ${result.receipt.targetRole}.`,
        );
        setReviewed(false);
        previewRef.current = null;
        setPreview(null);
        const checkpointIdentity = result.checkpoint;
        const successorIdentity = result.authority;
        const after = tracker.snapshot();
        if (
          after.document === null ||
          after.document.revision !== result.checkpoint.revision ||
          after.epoch !== result.authority.documentEpoch
        ) {
          revoke();
          setStale(true);
          setMessage(
            'The document changed after the local commit. Rebind Layer Roles.',
          );
          return;
        }
        setMessage(
          'Edit applied locally. Capturing the exact checkpoint preview before another mutation.',
        );
        await capturePreview(true);
        const publishedPreview = previewRef.current as V2Preview | null;
        if (
          activeRef.current &&
          checkpointRef.current === checkpointIdentity &&
          authorityRef.current === successorIdentity &&
          publishedPreview?.document === after.document &&
          publishedPreview.revision === checkpointIdentity.revision
        )
          setMessage(
            'Review this exact checkpoint before the next local mutation.',
          );
        return;
      }
      if (result.status === 'complete') {
        invalidateV2Operation();
        setMessage('Procedure complete. All local steps finished.');
        window.requestAnimationFrame(() =>
          statusRef.current?.focus({ preventScroll: true }),
        );
        return;
      }
      if (result.status === 'attention-required') {
        setReceipt(
          result.receipt
            ? `Step ${result.receipt.step}: revision ${result.receipt.revisionBefore} → ${result.receipt.revisionAfter}.`
            : '',
        );
        invalidateV2Operation();
        setMessage(
          'Attention required. The local edit may need History review before further automation.',
        );
        window.requestAnimationFrame(() =>
          statusRef.current?.focus({ preventScroll: true }),
        );
        return;
      }
      revoke();
      setStale(true);
      setMessage(
        result.code === 'cancelled'
          ? 'Stopped. Applied edits remain undoable in the editor.'
          : 'Local execution stopped. Rebind Layer Roles before continuing.',
      );
    },
    [
      acknowledged,
      acquireExecutionLease,
      actions,
      busy,
      capturePreview,
      captureStoppedRecoveryPreview,
      executionAvailable,
      invalidateV2Operation,
      procedure,
      procedureDigest,
      reviewed,
      revoke,
      snapshot,
      stale,
      tracker,
    ],
  );

  if (!trackerReady)
    return (
      <section
        aria-label="Reviewed Procedure"
        aria-busy="true"
        className="space-y-3 border-t border-[var(--border)] p-3"
        data-agent-procedure-version={AGENT_PROCEDURE_V2_VERSION}
      >
        <p role="status" className="text-xs text-[var(--text-secondary)]">
          Initializing local role binding…
        </p>
      </section>
    );
  return (
    <section
      aria-label="Reviewed Procedure"
      aria-busy={busy}
      className="space-y-3 border-t border-[var(--border)] p-3"
      data-agent-procedure-version={AGENT_PROCEDURE_V2_VERSION}
      data-agent-procedure-result-code={
        checkpointRef.current ? 'review-required' : 'none'
      }
    >
      <div>
        <h3 ref={headingRef} tabIndex={-1} className="focus-ring scroll-mt-2 rounded text-sm font-semibold text-[var(--text-primary)]">
          Reviewed Procedure
        </h3>
        <p className="text-xs text-[var(--text-secondary)]">
          Local-only symbolic role binding. No data is sent to Gemini and
          nothing is saved to Jobs.
        </p>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">
          {procedure.title}
        </p>
      </div>
      <div
        className="min-w-0 rounded border border-[var(--border)] bg-[var(--bg-input)] p-3 text-xs text-[var(--text-secondary)]"
        data-agent-procedure-v2-audit
      >
        <h4 className="font-medium text-[var(--text-primary)]">
          Reviewed Steps
        </h4>
        <p>{`${countNoun(countReviewedProcedureMutations(procedure.steps), 'local mutation')} in ${countNoun(procedure.steps.length, 'reviewed step')}.`}</p>
        <ol className="mt-2 list-decimal space-y-2 pl-5">
          {mapReviewedProcedureArray(procedure.steps, (step) => (
            <li className="min-w-0 [overflow-wrap:anywhere]" key={step.id}>
              <span className="font-medium text-[var(--text-primary)]">
                {step.title}
              </span>
              {`: ${step.tool}${step.target ? ` → ${step.target.role}` : ''}; `}
              <code className="break-all">{JSON.stringify(step.args)}</code>
            </li>
          ))}
        </ol>
      </div>
      <ProcedureRoleBindingsV2
        roles={roles}
        selections={selections}
        initialImportSignal={importSignal.current}
        stale={stale}
        confirmed={!!authority}
        disabled={busy}
        liveReviewCheckpoint={checkpointRef.current !== null}
        onSelect={(role, token) => {
          revoke();
          checkpointRef.current = null;
          previewRef.current = null;
          setPreview(null);
          setSelections((value) => ({ ...value, [role]: token }));
          setAcknowledged(false);
          setReviewed(false);
        }}
        onConfirm={() => void confirm()}
        onChangeBindings={resetForRebind}
      />
      {authority && (
        <>
          <label className="flex min-h-11 items-center gap-2 text-xs text-[var(--text-secondary)]">
            <input
              ref={acknowledgementRef}
              className="focus-ring"
              aria-label="I acknowledge that mutations are local, review-gated, and undoable."
              type="checkbox"
              checked={acknowledged}
              onChange={(event) => {
                setAcknowledged(event.target.checked);
                if (event.target.checked)
                  window.requestAnimationFrame(() =>
                    previewButtonRef.current?.focus({ preventScroll: true }),
                  );
              }}
            />
            I acknowledge that mutations are local, review-gated, and undoable.
          </label>
          <button
            ref={previewButtonRef}
            type="button"
            aria-describedby={
              !executionAvailable
                ? 'reviewed-procedure-v2-disabled-reason'
                : undefined
            }
            className="focus-ring min-h-11 rounded bg-[var(--accent-muted)] px-3 text-[14px] font-semibold text-[var(--text-primary)] disabled:opacity-50"
            disabled={!acknowledged || busy || !!preview || !executionAvailable}
            onClick={() => void capturePreview()}
          >
            Prepare Local Preview
          </button>
        </>
      )}
      {preview && (
        <>
          <img
            alt="Exact local procedure preview"
            className="max-h-48 w-full rounded object-contain"
            src={preview.dataUrl}
          />
          {checkpointRef.current && (
            <label className="flex min-h-11 items-center gap-2 text-xs text-[var(--text-secondary)]">
              <input
                ref={reviewRef}
                className="focus-ring"
                aria-label="I reviewed this exact local checkpoint."
                type="checkbox"
                checked={reviewed}
                onChange={(event) => setReviewed(event.target.checked)}
              />
              I reviewed this exact local checkpoint.
            </label>
          )}
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          ref={runButtonRef}
          type="button"
          aria-describedby={
            !executionAvailable
              ? 'reviewed-procedure-v2-disabled-reason'
              : undefined
          }
          className="focus-ring min-h-11 rounded bg-[var(--accent-muted)] px-3 text-[14px] font-semibold text-[var(--text-primary)] disabled:opacity-50"
          disabled={
            !preview ||
            busy ||
            recoveryRequired ||
            (checkpointRef.current === null && !acknowledged) ||
            (checkpointRef.current !== null && !reviewed) ||
            !executionAvailable
          }
          onClick={() => void run(!!checkpointRef.current)}
        >
          {checkpointRef.current
            ? 'Keep Result & Continue Procedure'
            : 'Run Until Next Review'}
        </button>
        {checkpointRef.current !== null && !busy && (
          <button
            type="button"
            className="focus-ring min-h-11 rounded border border-[var(--border)] px-3 text-[14px] text-[var(--text-primary)]"
            onClick={stopCheckpoint}
          >
            Stop Procedure
          </button>
        )}
        {recoveryRequired && (
          <button
            type="button"
            className="focus-ring min-h-11 rounded border border-[var(--border)] px-3 text-[14px] text-[var(--text-primary)]"
            disabled={busy}
            onClick={() => void capturePreview(true)}
          >
            Prepare Recovery Preview
          </button>
        )}
        {busy && (
          <button
            type="button"
            className="focus-ring min-h-11 rounded border border-[var(--border)] px-3 text-[14px] text-[var(--text-primary)]"
            onClick={() => {
              const proven =
                checkpointRef.current !== null || receipt.length > 0;
              stopPendingSettlementRef.current = true;
              invalidateV2Operation();
              setBusy(false);
              setStale(true);
              setMessage(
                proven
                  ? 'Stopped after a proven local edit. The receipt remains available for review.'
                  : 'Stopped. No local edit was proven; any earlier edits remain undoable.',
              );
              window.requestAnimationFrame(() =>
                statusRef.current?.focus({ preventScroll: true }),
              );
            }}
          >
            Stop
          </button>
        )}
        <button
          type="button"
          className="focus-ring min-h-11 rounded border border-[var(--border)] px-3 text-[14px] text-[var(--text-primary)]"
          disabled={busy}
          onClick={() => {
            invalidateV2Operation();
            onClear();
          }}
        >
          Clear / Replace Procedure
        </button>
      </div>
      {!executionAvailable && (
        <p
          id="reviewed-procedure-v2-disabled-reason"
          className="text-xs text-[var(--text-secondary)]"
        >
          Execution is unavailable until the editor enables local automation.
        </p>
      )}
      <p
        data-agent-procedure-receipt={receipt ? 'available' : 'none'}
        className="text-xs text-[var(--text-secondary)]"
      >
        {receipt}
      </p>
      <p
        ref={statusRef}
        role="status"
        tabIndex={-1}
        className="rounded text-xs text-[var(--text-secondary)] focus:ring-2 focus:ring-[var(--accent)]"
      >
        {message}
      </p>
    </section>
  );
}
