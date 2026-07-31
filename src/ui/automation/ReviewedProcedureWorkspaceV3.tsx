import { useCallback, useEffect, useRef, useState } from "react";
import { Play, Square, Undo2 } from "lucide-react";

import type {
  AgentProcedureV3,
  AgentProcedureV3Ir,
} from "@/lib/automation/agentProcedureV3";
import { compileAgentProcedureV3 } from "@/lib/automation/agentProcedureV3";
import type { AgentProcedureWorkspaceAuditV3 } from "@/lib/automation/agentProcedureWorkspacePolicyV3";
import {
  createInitialAgentProcedureInterpreterStateV3,
  runAgentProcedureInterpreterV3,
  validateAgentProcedureInterpreterStateV3,
  type AgentProcedureInterpreterStateV3,
} from "@/lib/automation/agentProcedureInterpreterV3";
import {
  confirmAgentProcedureRoleBindingV3,
  createAgentProcedureRoleCandidateSessionV3,
  executeAgentProcedureRoleMutationV3,
  resolveAgentProcedureRoleV3,
  revokeAgentProcedureRoleAuthorityV3,
  revokeAgentProcedureRoleCandidateSessionV3,
  type AgentProcedureRoleAuthorityV3,
  type AgentProcedureRoleCandidateSessionV3,
} from "@/lib/automation/agentProcedureRoleBindingV3";
import { createAgentProcedureDocumentEpochTracker } from "@/lib/automation/agentProcedureDocumentEpochV2";
import {
  AGENT_PROCEDURE_REVIEW_PLAN_V3,
  AGENT_PROCEDURE_REVIEW_WITNESS_V3,
  consumeAgentProcedureReviewActivationV3,
  digestAgentProcedureReviewPlanV3,
  digestAgentProcedureV3Domain,
  mintAgentProcedureReviewActivationV3,
  parseAgentProcedureReviewPlanV3,
  verifyAgentProcedureReviewPlanV3,
  type AgentProcedureReviewActivationCapabilityV3,
  type AgentProcedureReviewPlanV3,
  type AgentProcedureReviewWitnessTrustedStateV3,
} from "@/lib/automation/agentProcedureExecutionContractV3";
import type { Document as EditorDocument } from "@/model/Document";
import {
  commandPublishedForDocument,
  useEditorStore,
} from "@/state/editorStore";
import { useCanvasActions } from "@/ui/canvas/CanvasActionsContext";
import { captureAdaptiveAgentPreview } from "./agentPreviewCapture";

interface ExecutionLease {
  readonly generation: number;
  isActive(): boolean;
  release(): void;
}

interface ReviewedProcedureWorkspaceV3Props {
  readonly procedure: AgentProcedureV3;
  readonly audit: AgentProcedureWorkspaceAuditV3;
  readonly executionAvailable: boolean;
  readonly acquireExecutionLease: () => ExecutionLease | null;
  readonly onClear: () => void;
}

type WorkspaceStatus =
  | "binding"
  | "ready"
  | "preview-ready"
  | "running"
  | "stopping"
  | "review-required"
  | "complete"
  | "attention-required";

type PreviewFence = Readonly<{
  kind: "activation" | "final";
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
type EditorHistory = ReturnType<typeof useEditorStore.getState>["history"];

type RevertWitness = Readonly<{
  beforeDocument: EditorDocument;
  beforeEpoch: number;
  afterDocument: EditorDocument;
  afterEpoch: number;
  afterAuthority: AgentProcedureRoleAuthorityV3;
  afterHistory: EditorHistory;
  command: PublishedCommand;
  state: AgentProcedureInterpreterStateV3;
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

function arrayContains<T>(items: readonly T[], candidate: T): boolean {
  for (let index = 0; index < items.length; index += 1)
    if (items[index] === candidate) return true;
  return false;
}

function milestoneNodeId(state: AgentProcedureInterpreterStateV3): string {
  return last(state.checkpoint.cursor.frames)?.nodeId ?? "root";
}

/** Derives the inactive, compiler-correlated review plan used by this tab. */
export async function deriveAgentProcedureReviewPlanForWorkspaceV3(
  ir: AgentProcedureV3Ir,
  bindingDigest: string,
): Promise<AgentProcedureReviewPlanV3 | null> {
  const milestones: {
    nodeId: string;
    label: string;
    maxUncheckedMutations: number;
  }[] = [];
  let hasPostcondition = false;
  for (let index = 0; index < ir.primitiveLinks.length; index += 1) {
    const link = ir.primitiveLinks[index]!;
    if (link.kind === "postcondition") hasPostcondition = true;
    if (link.kind !== "call") continue;
    milestones.push({
      nodeId: link.sourceNodeId,
      label: link.foreachIterationRole
        ? `Review ${link.sourceNodeId} · iteration ${
            (link.foreachIterationOrdinal ?? 0) + 1
          }`
        : `Review ${link.sourceNodeId}`,
      maxUncheckedMutations: 1,
    });
  }
  if (milestones.length === 0)
    milestones.push({
      nodeId: "root",
      label: "Review Read-Only Completion",
      maxUncheckedMutations: 1,
    });
  if (milestones.length > 16) return null;
  const invariantKinds: (
    "revision-pair" | "native-commit" | "numeric-postcondition"
  )[] = ["revision-pair", "native-commit"];
  if (hasPostcondition) invariantKinds.push("numeric-postcondition");
  const base = {
    version: AGENT_PROCEDURE_REVIEW_PLAN_V3,
    sourceDigest: ir.sourceDigest,
    executionDigest: ir.executionDigest,
    bindingDigest,
    profileId: "procedure-m" as const,
    maxUncheckedMutations: 1,
    invariantKinds: Object.freeze(invariantKinds),
    milestones: Object.freeze(milestones),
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
export function ReviewedProcedureWorkspaceV3({
  procedure,
  audit,
  executionAvailable,
  acquireExecutionLease,
  onClear,
}: ReviewedProcedureWorkspaceV3Props) {
  const actions = useCanvasActions();
  const document = useEditorStore((state) => state.document);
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
  const revertWitnessRef = useRef<RevertWitness | null>(null);
  const pendingRevertRef = useRef<Omit<RevertWitness, "state"> | null>(null);
  const activeRunRef = useRef<ActiveRun | null>(null);
  const ownedDocumentRef = useRef<EditorDocument | null>(null);
  const operationRef = useRef(0);
  const busyRef = useRef(false);
  const commitSettlingRef = useRef(false);
  const revertSettlingRef = useRef(false);
  const stopRequestedRef = useRef(false);
  const documentDriftRef = useRef(false);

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
  const [status, setStatus] = useState<WorkspaceStatus>("binding");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(
    "Open or create a document before binding layer roles.",
  );

  const setBusyState = useCallback((value: boolean) => {
    busyRef.current = value;
    setBusy(value);
  }, []);

  const invalidateActivation = useCallback(() => {
    activationRef.current = null;
    setPreview((current) => (current?.kind === "activation" ? null : current));
  }, []);

  const releaseRun = useCallback((run: ActiveRun) => {
    if (activeRunRef.current !== run) return;
    activeRunRef.current = null;
    run.lease.release();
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
      revokeLocalAuthority();
      planRef.current = null;
      interpreterStateRef.current = null;
      revertWitnessRef.current = null;
      pendingRevertRef.current = null;
      ownedDocumentRef.current = snapshot.document;
      setInterpreterState(null);
      setSelected({});
      setPreview(null);
      if (!snapshot.document) {
        setStatus("binding");
        setMessage(
          copy ?? "Open or create a document before binding layer roles.",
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
      setStatus(next ? "binding" : "attention-required");
      setMessage(
        next
          ? (copy ?? "Select one exact local layer for every symbolic role.")
          : "Local role candidates are unavailable for this document.",
      );
    },
    [audit.executionDigest, procedure, revokeLocalAuthority],
  );

  useEffect(() => {
    const tracker = createAgentProcedureDocumentEpochTracker(useEditorStore);
    trackerRef.current = tracker;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (state.document !== previous.document)
        setPublicationVersion((value) => value + 1);
    });
    setTrackerReady(true);
    return () => {
      operationRef.current += 1;
      activeRunRef.current?.controller.abort();
      activeRunRef.current?.lease.release();
      activeRunRef.current = null;
      unsubscribe();
      revokeLocalAuthority();
      tracker.dispose();
      trackerRef.current = null;
      setTrackerReady(false);
    };
  }, [revokeLocalAuthority]);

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
        setStatus("attention-required");
        setMessage(
          "The compiled Procedure V3 audit no longer matches this import.",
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
      setStatus("stopping");
      setMessage(
        "The document changed while local execution was settling. Verifying the native outcome.",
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
    if (exactOwned && (exactSession || exactAuthority)) return;
    installSessionForSnapshot(
      snapshot,
      "The document or its publication epoch changed. Bind roles again.",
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
            throw new Error("The document is no longer available.");
          return { document: next.document, documentEpoch: next.epoch };
        },
      },
    );
    if (operationRef.current !== operation) return;
    setBusyState(false);
    if (!result.ok) {
      installSessionForSnapshot(
        tracker.snapshot(),
        "Role binding was rejected because the document or selection changed.",
      );
      return;
    }
    const after = tracker.snapshot();
    if (!authorityIsCurrent(result.authority, after, false)) {
      revokeAgentProcedureRoleAuthorityV3(result.authority);
      installSessionForSnapshot(
        after,
        "Role binding became stale before it could be retained.",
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
        allowInitialCursor: "trusted-initial",
      })) ||
      !authorityIsCurrent(result.authority, tracker.snapshot(), false)
    ) {
      revokeAgentProcedureRoleAuthorityV3(result.authority);
      installSessionForSnapshot(
        tracker.snapshot(),
        "The local execution binding could not be authenticated.",
      );
      return;
    }
    sessionRef.current = null;
    sessionDocumentRef.current = null;
    authorityRef.current = result.authority;
    planRef.current = reviewPlan;
    interpreterStateRef.current = initialState;
    ownedDocumentRef.current = after.document;
    setSession(null);
    setAuthority(result.authority);
    setInterpreterState(initialState);
    setStatus("ready");
    setMessage(
      "Roles bound to exact local layers. Prepare and review the exact preview.",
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
        record.preview.kind === "activation" &&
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

  const prepareExactPreview = useCallback(async () => {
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
    const operation = ++operationRef.current;
    invalidateActivation();
    setBusyState(true);
    setMessage("Capturing and validating the exact local preview…");
    const allowInitial =
      retainedState.checkpoint.receipts.length === 0
        ? "trusted-initial"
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
        setStatus("attention-required");
        setMessage(
          "The retained checkpoint is stale or invalid. Bind roles again before running.",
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
      captured.kind !== "success" ||
      !captured.capture.dataUrl ||
      !authorityIsCurrent(bound, tracker.snapshot()) ||
      interpreterStateRef.current !== retainedState ||
      !(await verifyAgentProcedureReviewPlanV3(reviewPlan))
    ) {
      if (operationRef.current === operation) {
        setBusyState(false);
        setStatus("ready");
        setMessage(
          "The exact local preview became stale. Prepare it again before running.",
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
      "review-witness",
    );
    const cursorDigest = await digestAgentProcedureV3Domain(
      retainedState.checkpoint.cursor,
      "cursor",
    );
    const checkpointDigest = await digestAgentProcedureV3Domain(
      retainedState.checkpoint,
      "checkpoint",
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
    );
    const nextPreview: PreviewFence = Object.freeze({
      kind: "activation",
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
        setStatus("ready");
        setMessage(
          "The exact preview review could not be activated. Prepare it again.",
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
    setStatus("preview-ready");
    setMessage(
      "Exact local preview reviewed. Run can commit at most one native mutation.",
    );
  }, [actions, authorityIsCurrent, invalidateActivation, setBusyState]);

  const captureFinalPreview = useCallback(
    async (
      expected: EditorDocument,
      epoch: number,
      expectedAuthority: AgentProcedureRoleAuthorityV3,
      operation: number,
    ) => {
      const tracker = trackerRef.current;
      if (!tracker || !actions) return false;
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
        captured.kind !== "success" ||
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
        "review-witness",
      );
      const current = tracker.snapshot();
      if (
        operationRef.current !== operation ||
        current.document !== expected ||
        current.epoch !== epoch ||
        authorityRef.current !== expectedAuthority ||
        !authorityIsCurrent(expectedAuthority, current)
      )
        return false;
      setPreview(
        Object.freeze({
          kind: "final" as const,
          document: expected,
          revision: expected.revision,
          epoch,
          generation: expectedAuthority.generation,
          dataUrl: captured.capture.dataUrl,
          digest,
        }),
      );
      return true;
    },
    [actions, authorityIsCurrent],
  );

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
      setStatus("ready");
      setMessage(
        "The exact preview approval is stale. Prepare and review it again.",
      );
      return;
    }
    const allowInitial =
      record.state.checkpoint.receipts.length === 0
        ? "trusted-initial"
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
    if (!valid || !activationIsCurrent(record)) {
      invalidateActivation();
      setStatus("attention-required");
      setMessage(
        "The retained checkpoint failed validation. Bind roles again before running.",
      );
      return;
    }
    const lease = acquireExecutionLease();
    if (!lease) {
      setMessage("Another reviewed automation run is active.");
      return;
    }
    if (
      !lease.isActive() ||
      !consumeAgentProcedureReviewActivationV3(
        record.capability,
        activationOwnerRef.current,
        record.trusted,
      )
    ) {
      lease.release();
      invalidateActivation();
      setStatus("ready");
      setMessage(
        "The one-use preview approval could not be consumed. Prepare it again.",
      );
      return;
    }
    activationRef.current = null;
    setPreview(null);
    // Continuing accepts the prior reviewed edit. Its exact Undo witness must
    // not suppress recovery for a later mutation that has only a pending
    // native witness when checkpoint settlement fails.
    revertWitnessRef.current = null;
    pendingRevertRef.current = null;
    const operation = ++operationRef.current;
    const controller = new AbortController();
    const runIdentity: ActiveRun = Object.freeze({
      controller,
      lease,
      operation,
    });
    activeRunRef.current = runIdentity;
    stopRequestedRef.current = false;
    documentDriftRef.current = false;
    setBusyState(true);
    setStatus("running");
    setMessage("Running local reads until the next native review boundary…");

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
            if (!raw || typeof raw !== "object") continue;
            const row: Record<string, number> = {};
            const fields = Object.keys(raw);
            for (
              let fieldIndex = 0;
              fieldIndex < fields.length;
              fieldIndex += 1
            ) {
              const field = fields[fieldIndex]!;
              const value = (raw as Record<string, unknown>)[field];
              if (typeof value === "number") row[field] = value;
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
                  authorityRef.current === bound
                );
              },
            },
          );
          const after = tracker.snapshot();
          const storeAfter = useEditorStore.getState();
          const command = commandPublishedForDocument(after.document);
          const topCommand = last(storeAfter.history.undoStack);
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
          authorityRef.current = outcome.successor;
          ownedDocumentRef.current = after.document;
          setAuthority(outcome.successor);
          pendingRevertRef.current = Object.freeze({
            beforeDocument: before.document,
            beforeEpoch: before.epoch,
            afterDocument: after.document,
            afterEpoch: after.epoch,
            afterAuthority: outcome.successor,
            afterHistory: storeAfter.history,
            command,
          });
          return Object.freeze({
            committed: true,
            revisionBefore: outcome.revisionBefore,
            revisionAfter: outcome.revisionAfter,
            commandWitnessDigest: outcome.commandWitnessDigest,
            invariantObservedDigest: outcome.invariantObservedDigest,
          });
        },
        persist: (nextState) => {
          const pending = pendingRevertRef.current;
          const current = tracker.snapshot();
          const store = useEditorStore.getState();
          if (
            !pending ||
            current.document !== pending.afterDocument ||
            current.epoch !== pending.afterEpoch ||
            store.document !== pending.afterDocument ||
            store.history !== pending.afterHistory ||
            commandPublishedForDocument(store.document) !== pending.command ||
            last(store.history.undoStack) !== pending.command ||
            nextState.checkpoint.cursor.revision !==
              pending.afterDocument.revision ||
            authorityRef.current !== pending.afterAuthority
          ) {
            documentDriftRef.current = true;
            return false;
          }
          interpreterStateRef.current = nextState;
          setInterpreterState(nextState);
          const witness: RevertWitness = Object.freeze({
            ...pending,
            state: nextState,
          });
          revertWitnessRef.current = witness;
          pendingRevertRef.current = null;
          return true;
        },
      },
      {
        signal: controller.signal,
        bindingDigest: record.authority.bindingDigest,
        resume: record.state,
        ...(allowInitial ? { allowInitialCursor: allowInitial } : {}),
      },
    );

    commitSettlingRef.current = false;
    const stopRequested = stopRequestedRef.current;
    stopRequestedRef.current = false;
    const drifted = documentDriftRef.current;
    documentDriftRef.current = false;
    releaseRun(runIdentity);
    if (operationRef.current !== operation) return;
    setBusyState(false);
    const current = tracker.snapshot();
    const currentAuthority = authorityRef.current;

    if (result.status === "review-required") {
      if (
        !result.state ||
        result.state !== interpreterStateRef.current ||
        !currentAuthority ||
        !authorityIsCurrent(currentAuthority, current)
      ) {
        setStatus("attention-required");
        setMessage(
          "Attention required. The native edit settled, but its exact review boundary is no longer current.",
        );
        return;
      }
      setStatus("review-required");
      setMessage(
        result.code === "postcondition-failed"
          ? "The native edit committed, but its numeric postcondition failed. Review the result or Revert Native Edit."
          : stopRequested
            ? "Stop settled after a proven native edit. Review the fresh exact preview before any continuation."
            : "Native edit committed. Prepare and review the fresh exact preview before Continue.",
      );
      return;
    }

    if (result.status === "complete") {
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
        setStatus("attention-required");
        setMessage(
          "Procedure reads completed, but the final document changed before verification.",
        );
        return;
      }
      const finalCaptured = await captureFinalPreview(
        current.document,
        current.epoch,
        currentAuthority,
        operation,
      );
      if (operationRef.current !== operation) return;
      const completedSnapshot = tracker.snapshot();
      if (
        completedSnapshot.document !== current.document ||
        completedSnapshot.epoch !== current.epoch ||
        !authorityIsCurrent(currentAuthority, completedSnapshot)
      ) {
        setStatus("attention-required");
        setMessage(
          "Procedure reads completed, but the exact final document authority changed during preview verification.",
        );
        return;
      }
      setStatus("complete");
      setMessage(
        finalCaptured
          ? "Procedure complete. The final exact local preview is ready."
          : "Procedure complete. The final preview was unavailable; no further mutation was attempted.",
      );
      return;
    }

    if (result.status === "attention-required") {
      if (
        (drifted ||
          result.code === "commit-state-uncertain" ||
          pendingRevertRef.current !== null) &&
        !revertWitnessRef.current
      ) {
        installSessionForSnapshot(
          current,
          "Attention required. Document or History changed while the native command settled. Inspect History, then bind roles again.",
        );
        setStatus("attention-required");
        return;
      }
      setStatus("attention-required");
      setMessage(
        result.code === "commit-state-uncertain"
          ? "Attention required. A local command may have published without a complete checkpoint proof. Inspect History."
          : result.code === "postcondition-unavailable"
            ? "Attention required. The native edit committed, but its postcondition was unavailable. Inspect the result or Revert Native Edit."
            : `Attention required. Local execution stopped: ${
                result.code ?? "checkpoint unavailable"
              }.`,
      );
      return;
    }

    if (drifted) {
      installSessionForSnapshot(
        current,
        "The document changed while execution was active. Bind roles again.",
      );
      return;
    }
    installSessionForSnapshot(
      current,
      result.code === "cancelled"
        ? "Stopped before a native edit committed. Bind roles again to try again."
        : `Local execution stopped: ${result.code ?? "unavailable"}. Bind roles again before retrying.`,
    );
  }, [
    acquireExecutionLease,
    actions,
    activationIsCurrent,
    authorityIsCurrent,
    captureFinalPreview,
    executionAvailable,
    installSessionForSnapshot,
    invalidateActivation,
    releaseRun,
    setBusyState,
  ]);

  const stop = useCallback(() => {
    const runIdentity = activeRunRef.current;
    if (!runIdentity || !busyRef.current) return;
    stopRequestedRef.current = true;
    runIdentity.controller.abort();
    setStatus("stopping");
    setMessage(
      "Stop requested. Any possible native publication is being settled and checkpointed before control returns.",
    );
  }, []);

  const revertNativeEdit = useCallback(() => {
    const tracker = trackerRef.current;
    const witness = revertWitnessRef.current;
    const current = tracker?.snapshot();
    const store = useEditorStore.getState();
    if (
      busyRef.current ||
      !tracker ||
      !witness ||
      !current ||
      current.document !== witness.afterDocument ||
      current.epoch !== witness.afterEpoch ||
      store.document !== witness.afterDocument ||
      store.history !== witness.afterHistory ||
      last(store.history.undoStack) !== witness.command ||
      commandPublishedForDocument(store.document) !== witness.command ||
      interpreterStateRef.current !== witness.state ||
      witness.state.checkpoint.cursor.revision !==
        witness.afterDocument.revision ||
      authorityRef.current !== witness.afterAuthority
    ) {
      setStatus("attention-required");
      setMessage(
        "Revert is unavailable because the exact document, checkpoint, or History witness changed.",
      );
      return;
    }
    setBusyState(true);
    revertSettlingRef.current = true;
    const operation = ++operationRef.current;
    let undoFailed = false;
    try {
      useEditorStore.getState().undo();
    } catch {
      undoFailed = true;
    }
    const after = tracker.snapshot();
    const historyAfter = useEditorStore.getState().history;
    const reverted =
      !undoFailed &&
      after.document === witness.beforeDocument &&
      after.document.revision === witness.beforeDocument.revision &&
      after.epoch > witness.afterEpoch &&
      historyAfter !== witness.afterHistory &&
      last(historyAfter.redoStack) === witness.command;
    revertSettlingRef.current = false;
    setBusyState(false);
    if (!reverted) {
      setStatus("attention-required");
      setMessage(
        "Attention required. Native Undo did not prove the expected document and History transition.",
      );
      return;
    }
    if (operationRef.current !== operation) return;
    revertWitnessRef.current = null;
    pendingRevertRef.current = null;
    interpreterStateRef.current = null;
    planRef.current = null;
    invalidateActivation();
    revokeAgentProcedureRoleAuthorityV3(witness.afterAuthority);
    authorityRef.current = null;
    setAuthority(null);
    setInterpreterState(null);
    ownedDocumentRef.current = after.document;
    installSessionForSnapshot(
      after,
      "Native edit reverted with History Undo. Bind roles again before running.",
    );
  }, [installSessionForSnapshot, invalidateActivation, setBusyState]);

  const clear = useCallback(() => {
    if (busyRef.current) return;
    operationRef.current += 1;
    revokeLocalAuthority();
    interpreterStateRef.current = null;
    planRef.current = null;
    revertWitnessRef.current = null;
    pendingRevertRef.current = null;
    onClear();
  }, [onClear, revokeLocalAuthority]);

  const snapshot = trackerRef.current?.snapshot();
  const presentationActivation = activationRef.current;
  const canRun = Boolean(
    executionAvailable &&
    !busy &&
    preview?.kind === "activation" &&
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
  const canRevert = Boolean(
    !busy &&
    (status === "review-required" ||
      status === "attention-required" ||
      status === "preview-ready") &&
    revertWitness &&
    snapshot?.document === revertWitness.afterDocument &&
    snapshot.epoch === revertWitness.afterEpoch &&
    interpreterState === revertWitness.state &&
    authority === revertWitness.afterAuthority,
  );
  const receipts = interpreterState?.checkpoint.receipts ?? [];
  const continuing = (interpreterState?.checkpoint.cursor.milestone ?? 0) > 0;

  return (
    <section
      aria-label="Reviewed Procedure"
      aria-busy={busy}
      className="space-y-3 border-t border-[var(--border)] p-3"
      data-agent-procedure-version="agent-procedure-v3"
      data-agent-procedure-v3-workspace
      data-agent-procedure-v3-status={status}
      data-agent-procedure-v3-checkpoint={
        interpreterState ? "retained" : "none"
      }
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
        Policy: after every mutation · source <code>{audit.sourceDigest}</code>
      </p>
      <fieldset
        disabled={!session || !!authority || busy}
        className="space-y-2"
      >
        <legend className="text-xs font-medium text-[var(--text-primary)]">
          Explicit Role Binding
        </legend>
        {mapArray(procedure.roles, (role) => (
          <label key={role.key} className="block text-xs">
            {role.label}
            <select
              aria-label={`Bind ${role.label}`}
              className="ml-2 rounded bg-[var(--bg-input)] p-1"
              value={selected[role.key] ?? ""}
              onChange={(event) =>
                setSelected((value) => ({
                  ...value,
                  [role.key]: event.target.value,
                }))
              }
            >
              <option value="">Choose a layer…</option>
              {mapArray(session?.candidates ?? [], (candidate) => (
                <option
                  key={candidate.token}
                  value={candidate.token}
                  disabled={
                    candidate.locked ||
                    !arrayContains(role.accepts, candidate.type)
                  }
                >
                  {candidate.name} · {candidate.type}
                </option>
              ))}
            </select>
          </label>
        ))}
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
        <button
          type="button"
          onClick={() => void prepareExactPreview()}
          disabled={
            !authority || !interpreterState || busy || status === "complete"
          }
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
              : "reviewed-procedure-v3-disabled-reason"
          }
          className="focus-ring min-h-11 rounded bg-[var(--accent-muted)] px-3 text-[14px] font-semibold text-[var(--text-primary)] disabled:opacity-50"
          data-agent-procedure-v3-primary-action
        >
          <Play className="mr-1 inline size-3" />
          {continuing ? "Keep Result & Continue" : "Run Until Next Review"}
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
          onClick={revertNativeEdit}
          className="focus-ring min-h-11 w-full rounded border border-[var(--border)] px-3 text-[14px] text-[var(--text-primary)]"
          data-agent-procedure-v3-revert
        >
          <Undo2 className="mr-1 inline size-3" />
          Revert Native Edit
        </button>
      )}
      {preview && (
        <figure className="space-y-1">
          <img
            alt={
              preview.kind === "final"
                ? "Final exact local procedure preview"
                : "Exact local procedure preview"
            }
            src={preview.dataUrl}
            className="max-h-40 rounded border border-[var(--border)]"
          />
          <figcaption className="text-xs text-[var(--text-muted)]">
            {preview.kind === "final"
              ? "Final local result"
              : `Reviewed revision ${preview.revision}`}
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
              {receipt.kind}: {receipt.nodeId} ({receipt.revisionBefore} →{" "}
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
