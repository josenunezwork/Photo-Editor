import { lazy, Suspense, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';

import {
  parseAgentBriefScopeV1,
  type AgentBriefScopeV1,
} from '@/lib/automation/agent/brief/agentBriefScopeDraft';
import type { AgentAcceptedMutationLedgerV1 } from '@/lib/automation/agent/run/agentRunProcedureRecorder';
import type { ProjectLookRehearsalHostV1, ProjectLookRehearsalStateV1 } from '@/ui/automation/agentRun/project/agentProjectRehearsalHost';
import type { ProjectLookTargetWitnessV1 } from '@/lib/automation/project/jobs/types';
import type { ProjectLookExecutableRecipeV1 } from '@/lib/automation/recipe/libraryVersionOutput';
import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import type { CreativeSeriesIntentV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import type { ProjectSeriesPreparedViewV1 } from '@/lib/automation/agent/project/projectSeriesAdaptation';
import type { ProjectSeriesIntentDraftV1, ProjectSeriesManifestProps } from '@/ui/automation/agentRun/project/ProjectSeriesManifest';
import { PROJECT_SERIES_INTENT_COPY } from '@/ui/automation/agentRun/project/projectSeriesManifestCopy';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { LibraryProject } from '@/lib/library/types';
import { listAgentAssignmentsV1 } from '@/lib/automation/agent/delegation/agentAssignmentStore';
import { assessProjectSnapshotCapacity } from '@/lib/library/projectDocuments';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import {
  projectSyncAuthorityProjection,
  useLibraryStore,
  type ProjectSyncAuthorityProjection,
} from '@/state/libraryStore';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import {
  AGENT_RUN_RECIPE_MINT_REFUSAL_COPY,
  agentRunRecipeMintBlockerSummaryV1,
  mintAgentRunRecipeV1,
} from '@/lib/automation/agent/run/agentRunRecipeMint';
import { useAgentRunRecipeHandoff } from './useAgentRunRecipeHandoff';
import { AgentRunRecipeHandoffResult } from './AgentRunRecipeHandoffResult';
import { AGENT_RUN_RECIPE_HANDOFF_COPY } from './agentRunRecipeHandoffCopy';
import type { AgentRunRecipeHandoffBinding, AgentRunRecipeProjectHandler } from './agentRunRecipeHandoffTypes';
import {
  AGENT_APPLY_RUN_NOT_QUEUED_COPY,
  agentApplyRunFrozenScopeSentenceV1,
  agentApplyRunRecipeSummarySentenceV1,
  agentApplyRunUnavailableScopeSentenceV1,
} from './copy';

/* ─────────────────────────────────────────────────────────────────────────────
 * CR9 § 3B / CR9b — the reachable branch, and the four facts that gate it.
 *
 * CR9 landed everything below this control — the closed compiler, the counted
 * grant, the version-first executor — and deliberately left this branch absent,
 * because § 3B condition 2 asks for an explicit **Keep verdict** on the canary
 * and condition 3 asks which **Assignment** the run belongs to, and neither was
 * readable here. CR9b publishes both on the decision region's seam, so the
 * branch can finally be written from values the operator actually released.
 *
 * The shape of the gate matters more than its contents. Four synchronous
 * preconditions decide whether a single byte of rollout code is fetched:
 *
 *   1. the run is a `local-planner` run — a provider seat never reaches here;
 *   2. the ledger mints a recipe — a run with nothing to replay has no offer;
 *   3. an explicit Keep verdict stands right now — not an admission, not a
 *      timer, and gone again the moment an undo, a rewind, a rollback or a
 *      Stop writes the next status code;
 *   4. the run is bound to an Assignment.
 *
 * Everything else — the Assignment record's scope and digest, the project, the
 * canary's Library ref, open tabs, storage, per-ref version slots, the closed
 * op subset — is resolved behind `await import()` afterwards. So every seat
 * that fails one of the four renders today's ADR 0028 bridge with zero new
 * bytes fetched, which is what makes "provider seats byte-identical" true here
 * rather than merely intended.
 *
 * And when the deeper resolution refuses, the bridge comes back. A refusal is
 * never presented as a degraded rollout: it is the existing offer, verbatim,
 * with at most one sentence above it naming what could not be included.
 * ───────────────────────────────────────────────────────────────────────────*/

const RehearsalSheet = lazy(async () => ({ default: (await import('@/ui/automation/agentRun/project/RehearsalSheet')).RehearsalSheet }));

const ProjectSeriesManifest = lazy(async () => ({ default: (await import('@/ui/automation/agentRun/project/ProjectSeriesManifest')).ProjectSeriesManifest }));
const ProjectSeriesIntentControls = lazy(async () => ({ default: (await import('@/ui/automation/agentRun/project/ProjectSeriesManifest')).ProjectSeriesIntentControls }));

type SeriesUiState = { readonly kind: 'closed' | 'intent' | 'preparing' | 'failed' | 'stopped' | 'stoppedSubmitted' }
  | { readonly kind: 'prepared'; readonly prepared: ProjectSeriesPreparedViewV1; readonly intent: CreativeSeriesIntentV1; readonly onAccept: ProjectSeriesManifestProps['onAccept'] };
interface SeriesUiSession { readonly controller: AbortController; release(): void; isCurrent(): boolean }

interface RolloutRehearsal {
  readonly offer: ProjectLookRolloutOfferV1;
  readonly host: ProjectLookRehearsalHostV1;
  readonly state: ProjectLookRehearsalStateV1;
  readonly digest: string | null;
}

/** The four constant sentences, resolved with the rest of the rollout chunk. */
interface ProjectLookRolloutCopyV1 {
  readonly heading: string;
  readonly capacity: string;
  readonly authorityPending: string;
  readonly empty: string;
  readonly expired: string;
  readonly queueFailed: string;
  readonly rehearsalLoading: string;
  readonly selectionEmpty: string;
  readonly selectionBinding: string;
}

interface ProjectLookRolloutSkipLineV1 {
  readonly documentRefId: string;
  /** The machine reason, carried into the durable job's skipped items. */
  readonly reason: string;
  /** What the person reads. */
  readonly sentence: string;
}

interface ProjectLookRolloutOfferV1 {
  /** The live store object, re-read at the press before anything is built. */
  readonly project: LibraryProject;
  readonly canaryDocumentRefId: string;
  readonly assignmentId: string;
  readonly assignmentRecordDigest: string;
  readonly executable: ProjectLookExecutableRecipeV1;
  readonly targets: readonly ProjectLookTargetWitnessV1[];
  readonly body: string;
  readonly primaryLabel: string;
  readonly pendingLabel: string;
  readonly primaryDescription: string;
  readonly queuedSentence: string;
  readonly skipped: readonly ProjectLookRolloutSkipLineV1[];
  readonly describeCount: (count: number) => Pick<ProjectLookRolloutOfferV1, 'body' | 'primaryLabel' | 'pendingLabel' | 'primaryDescription' | 'queuedSentence'>;
}

type ProjectLookRolloutStateV1 =
  /** No dynamic import has happened, and none will while this is the state. */
  | Readonly<{ kind: 'idle' }>
  | Readonly<{ kind: 'checking'; copy: ProjectLookRolloutCopyV1 }>
  /** Cloud-backup authority has not resolved, so no local mutation may be offered. */
  | Readonly<{ kind: 'unavailable'; authority: ProjectSyncAuthorityProjection; copy: ProjectLookRolloutCopyV1; projectId: string; sentence: string }>
  /** Resolved to "not this run": the bridge renders, unchanged. */
  | Readonly<{ kind: 'ineligible' }>
  /**
   * § 3B condition 4 — a goal clause the canary never served is named FIRST,
   * and the bridge renders below it. Offering the rollout instead would be the
   * partial-recipe lie § 12 item 16 warns about.
   */
  | Readonly<{ kind: 'unserved'; sentences: readonly string[] }>
  /** Eligible in kind, but no photo can run. The bridge renders below. */
  | Readonly<{
      kind: 'empty';
      authority: ProjectSyncAuthorityProjection;
      copy: ProjectLookRolloutCopyV1;
      projectId: string;
      skipped: readonly ProjectLookRolloutSkipLineV1[];
    }>
  | Readonly<{
      kind: 'offer';
      authority: ProjectSyncAuthorityProjection;
      copy: ProjectLookRolloutCopyV1;
      offer: ProjectLookRolloutOfferV1;
      /** True between the press and the durable receipt. */
      queueing: boolean;
    }>
  | Readonly<{ kind: 'queued'; sentence: string }>
  | Readonly<{ kind: 'refused'; authority?: ProjectSyncAuthorityProjection; copy: ProjectLookRolloutCopyV1; projectId?: string; sentence: string }>;

/**
 * Resolves the deep half of § 3B's eligibility.
 *
 * It reads the operator's own stores and refuses on anything it cannot prove.
 * It writes nothing, reserves nothing, and grants nothing: the return value is
 * an OFFER, and the only thing that can turn an offer into work is the press
 * below, which mints a counted grant of its own.
 */
async function resolveProjectLookRolloutOfferV1(
  recipe: AutomationRecipe,
  assignmentId: string,
  unservedClauses: readonly { text: string; reason: string }[] | null,
): Promise<ProjectLookRolloutStateV1> {
  // The three CR9 modules are the only dynamic edge: they carry the closed
  // compiler, the target classifier and the rollout's own sentences, and they
  // are pinned to `agent-project` so nothing that never reaches this branch
  // downloads them. Everything else read below is already in the boot graph.
  const [copyModule, planModule, outputModule] = await Promise.all([
    import('./projectLookRolloutCopy'),
    import('@/lib/automation/project/jobs/projectLookRolloutPlan'),
    import('@/lib/automation/recipe/libraryVersionOutput'),
  ]);
  const copy = copyModule.PROJECT_LOOK_ROLLOUT_COPY_V1;
  // Condition 4, before anything else is read: a clause the canary did not
  // serve is the operator's business before a count is offered for it.
  if (unservedClauses && unservedClauses.length > 0) {
    return {
      kind: 'unserved',
      sentences: unservedClauses.map((clause) =>
        copyModule.projectLookRolloutUnservedClauseSentenceV1(clause.text),
      ),
    };
  }
  // Condition 3: the Assignment must still parse, still be open, and still
  // name a project. A closed or repointed Assignment is drift, not scope.
  const assignments = await listAgentAssignmentsV1();
  if (assignments.status !== 'ready') return { kind: 'ineligible' };
  const assignment = assignments.assignments.find(
    (candidate) => candidate.id === assignmentId,
  );
  if (!assignment || assignment.lifecycle === 'closed')
    return { kind: 'ineligible' };
  const scope = assignment.scope;
  if (scope.kind !== 'project') return { kind: 'ineligible' };
  const project = useLibraryStore
    .getState()
    .projects.find((candidate) => candidate.id === scope.projectId);
  if (!project) return { kind: 'ineligible' };
  // Condition 6: the canary must be one of THIS project's photos. The link is
  // the same in-memory mapping "Save version" uses; a document opened from a
  // file, or from another project, has none and is not a canary for this scope.
  const document = useEditorStore.getState().document;
  if (!document) return { kind: 'ineligible' };
  const link = getProjectDocumentLink(document.id);
  if (!link || link.projectId !== project.id) return { kind: 'ineligible' };
  // Condition 5: the whole look, or nothing. This is the same closed compiler
  // the durable decoder re-runs before the first mutation of every target, so
  // an offer that appears here is an offer that can still be proved later.
  const compiled = await outputModule.createProjectLookExecutableRecipeV1(recipe);
  if (compiled.status !== 'accepted') return { kind: 'ineligible' };
  // Ref ids open in ANY tab, active or not: replacing the Library head under a
  // document somebody is editing would silently orphan their work.
  const openDocumentRefIds = new Set<string>();
  for (const tab of useDocumentTabsStore.getState().tabs) {
    const openDocument = tab.session?.document;
    if (!openDocument) continue;
    const openLink = getProjectDocumentLink(openDocument.id);
    if (openLink && openLink.projectId === project.id)
      openDocumentRefIds.add(openLink.refId);
  }
  const authority = projectSyncAuthorityProjection(useLibraryStore.getState(), project.id);
  if (authority === 'unknown') {
    return {
      kind: 'unavailable',
      authority,
      copy,
      projectId: project.id,
      sentence: copy.authorityPending,
    };
  }
  if (authority === 'enabled') {
    return {
      kind: 'refused',
      authority,
      copy,
      projectId: project.id,
      sentence: copyModule.projectLookRolloutCloudRefusalSentenceV1(project.name),
    };
  }
  const capacity = await assessProjectSnapshotCapacity(document, 'editable');
  // Capacity is asynchronous. Re-read before classifying so an account switch
  // or a loading lease cannot turn a stale local-only read into an offer.
  const currentAuthority = projectSyncAuthorityProjection(useLibraryStore.getState(), project.id);
  if (currentAuthority === 'unknown') {
    return {
      kind: 'unavailable',
      authority: currentAuthority,
      copy,
      projectId: project.id,
      sentence: copy.authorityPending,
    };
  }
  if (currentAuthority === 'enabled') {
    return {
      kind: 'refused',
      authority: currentAuthority,
      copy,
      projectId: project.id,
      sentence: copyModule.projectLookRolloutCloudRefusalSentenceV1(project.name),
    };
  }
  const classification = planModule.classifyProjectLookTargetsV1({
    project,
    // `enabled` returned above as a refusal, so this path is proven local-only.
    accountBoundBackup: false,
    canaryDocumentRefId: link.refId,
    openDocumentRefIds,
    aggregateSnapshotBytes: capacity.aggregateBytes ?? 0,
  });
  const skipped: ProjectLookRolloutSkipLineV1[] = classification.skipped.map((entry) => ({
    documentRefId: entry.documentRefId,
    reason: entry.reason,
    sentence: copyModule.projectLookRolloutSkipSentenceV1(
      entry.reason,
      entry.title,
      project.name,
    ),
  }));
  // The classifier stops at 23. Name every remaining photo without making it
  // a replacement candidate when a person excludes one of the frozen targets.
  const classifiedIds = new Set([...classification.runnable, ...classification.skipped].map((entry) => entry.documentRefId));
  for (const ref of project.documents) {
    if (ref.id !== link.refId && !classifiedIds.has(ref.id)) skipped.push({ documentRefId: ref.id, reason: 'rollout-limit', sentence: copyModule.PROJECT_LOOK_ROLLOUT_COPY_V1.overflow(ref.title) });
  }
  if (classification.runnable.length === 0)
    return { kind: 'empty', authority: currentAuthority, copy, projectId: project.id, skipped };
  const count = classification.runnable.length;
  return {
    kind: 'offer',
    authority: currentAuthority,
    copy,
    queueing: false,
    offer: {
      project,
      canaryDocumentRefId: link.refId,
      assignmentId: assignment.id,
      assignmentRecordDigest: assignment.recordDigest,
      executable: compiled.executable,
      targets: classification.runnable,
      body: copyModule.projectLookRolloutBodySentenceV1(count, project.name),
      primaryLabel: copyModule.projectLookRolloutPrimaryLabelV1(count),
      pendingLabel: copyModule.projectLookRolloutPendingLabelV1(count),
      primaryDescription:
        copyModule.projectLookRolloutPrimaryDescriptionV1(count),
      queuedSentence: copyModule.projectLookRolloutQueuedSentenceV1(count),
      skipped,
      describeCount: (includedCount) => ({
        body: copyModule.projectLookRolloutBodySentenceV1(includedCount, project.name),
        primaryLabel: copyModule.projectLookRolloutPrimaryLabelV1(includedCount),
        pendingLabel: copyModule.projectLookRolloutPendingLabelV1(includedCount),
        primaryDescription: copyModule.projectLookRolloutPrimaryDescriptionV1(includedCount),
        queuedSentence: copyModule.projectLookRolloutQueuedSentenceV1(includedCount),
      }),
    },
  };
}

/**
 * Whether the offer on screen and the offer just re-resolved describe the same
 * decision.
 *
 * Order is part of the identity, not an incidental detail: "the other 7" is a
 * promise about a specific, visible sequence of photos, and a set comparison
 * would let a deletion plus an insertion pass as the same seven.
 */
function projectLookRolloutOffersAgreeV1(
  displayed: ProjectLookRolloutOfferV1,
  current: ProjectLookRolloutOfferV1,
): boolean {
  return (
    displayed.project.id === current.project.id &&
    displayed.project.updatedAt === current.project.updatedAt &&
    displayed.canaryDocumentRefId === current.canaryDocumentRefId &&
    displayed.assignmentId === current.assignmentId &&
    displayed.assignmentRecordDigest === current.assignmentRecordDigest &&
    displayed.executable.recipeDigest === current.executable.recipeDigest &&
    displayed.targets.length === current.targets.length &&
    displayed.targets.every(
      (target, index) =>
        target.documentRefId === current.targets[index]?.documentRefId &&
        target.headTileDocumentId === current.targets[index]?.headTileDocumentId &&
        target.versionCount === current.targets[index]?.versionCount,
    )
  );
}

/**
 * ADR 0028 — the settled-run → Jobs bridge offer ("Apply this result to more
 * images"). Terminal-row control that mints one settled run's committed edits
 * into a reusable automation recipe draft, saves it into the device-local
 * custom recipe library (the same library the Automate Project workspace's
 * "Choose a recipe" list reads live), and asks the workspace to open the
 * existing project-batch flow.
 *
 * Saving and opening is the end of this control's authority: nothing is
 * queued, and the Automate Project workspace still requires its own project
 * review, target selection, test photo, and explicit queue gesture. When any
 * committed edit cannot be expressed as a recipe step, the offer is withheld
 * and the mint's closed refusal copy names each blocked edit instead.
 */
export function ApplyRunToProject({
  busy,
  ledger,
  mutationsUsed,
  onOpenAutomateProject,
  onNavigateAutomateProject,
  isRecipeHandoffCurrent,
  projects,
  scope = null,
  visible,
  // ── CR9b — the rollout gate's inputs ──────────────────────────────────────
  runId = null,
  runSource = null,
  keptCanaryWitness = null,
  readAssignmentIdentity,
  planUnservedClausesRef,
  // ── end CR9b ──────────────────────────────────────────────────────────────
}: {
  readonly busy: boolean;
  readonly ledger: AgentAcceptedMutationLedgerV1;
  /** The run's consumed mutation-authority count (the workspace counter). */
  readonly mutationsUsed: number;
  /**
   * Adds the reviewed current document to the chosen (or a new) project and
   * opens the existing Automate Project workspace. Never queues anything.
   */
  readonly onOpenAutomateProject: AgentRunRecipeProjectHandler;
  readonly onNavigateAutomateProject: AgentRunRecipeProjectHandler;
  readonly isRecipeHandoffCurrent: (binding: AgentRunRecipeHandoffBinding) => boolean;
  readonly projects: readonly { readonly id: string; readonly name: string }[];
  /** AX16 — optional until the deferred Project Library entry point is wired. */
  readonly scope?: AgentBriefScopeV1 | null;
  readonly visible: boolean;
  /*
   * ── CR9b — the four gate values, every one optional and every one defaulting
   * to the refusing answer. A caller that supplies none of them gets today's
   * ADR 0028 bridge, byte for byte, and fetches nothing new.
   */
  /** The settled run's identity, bound into the grant. */
  readonly runId?: string | null;
  /** The live run source. Only `'local-planner'` can open the branch. */
  readonly runSource?: string | null;
  /** CR4's explicit Keep verdict on the canary; `null` after any undo/rewind. */
  readonly keptCanaryWitness?: string | null;
  /** AX9's Assignment binding, read at call time from the workspace's refs. */
  readonly readAssignmentIdentity?: () =>
    | Readonly<{ assignmentId: string; segmentId: string }>
    | null;
  /** CR1's unserved goal clauses; a non-empty list withholds the branch. */
  readonly planUnservedClausesRef?: MutableRefObject<
    readonly { text: string; reason: string }[] | null
  >;
}) {
  const actions = useOptionalCanvasActions();
  const [series, setSeries] = useState<SeriesUiState>({ kind: 'closed' });
  const [seriesDidSubmit, setSeriesDidSubmit] = useState(false);
  const [seriesAccepting, setSeriesAccepting] = useState(false);
  const seriesSessionRef = useRef<SeriesUiSession | null>(null);
  const seriesSavingRef = useRef(false);
  const seriesExecutingRef = useRef(false);
  const seriesContextRef = useRef({ runId, runSource, keptCanaryWitness, readAssignmentIdentity, visible });
  seriesContextRef.current = { runId, runSource, keptCanaryWitness, readAssignmentIdentity, visible };
  const liveSeriesDocument = useEditorStore((state) => state.document);
  const [projectChoice, setProjectChoice] = useState('');
  const [rollout, setRollout] = useState<ProjectLookRolloutStateV1>({
    kind: 'idle',
  });
  const [rehearsal, setRehearsal] = useState<RolloutRehearsal | null>(null);
  const rehearsalRef = useRef<RolloutRehearsal | null>(null);
  const liveProjects = useLibraryStore((state) => state.projects);
  const liveDocumentId = useEditorStore((state) => state.document?.id);
  const mint = useMemo(
    () => mintAgentRunRecipeV1(ledger, { mutationsUsed }),
    [ledger, mutationsUsed],
  );
  const recipeHandoff = useAgentRunRecipeHandoff({
    ledger, runId, mutationsUsed, visible,
    documentRevision: liveSeriesDocument?.revision ?? null,
    replacementEpoch: useEditorStore.getState().documentReplacementEpoch,
    isRunCurrent: isRecipeHandoffCurrent,
    onOpenProject: onOpenAutomateProject,
    onNavigateProject: onNavigateAutomateProject,
  });
  const applying = recipeHandoff.view.pending;
  const frozenScope = useMemo(
    () => parseAgentBriefScopeV1(scope),
    [scope],
  );
  const scopedProjectIsCurrent = Boolean(
    frozenScope &&
      projects.some((project) => project.id === frozenScope.projectId),
  );
  const projectChoiceIsCurrent = projects.some(
    (project) => project.id === projectChoice,
  );
  const selectedProjectId = recipeHandoff.view.attempt ? recipeHandoff.view.attempt.selectedProjectId :
    (projectChoiceIsCurrent ? projectChoice : null) ??
    (frozenScope
      ? scopedProjectIsCurrent
        ? frozenScope.projectId
        : null
      : (projects[0]?.id ?? null));
  const showFrozenScope = Boolean(
    frozenScope &&
      (!projectChoiceIsCurrent ||
        selectedProjectId === frozenScope.projectId),
  );
  /* ── CR9b — the gate, and the one place it is decided ────────────────────
   *
   * Read during render rather than in the effect: the Assignment binding lives
   * in the workspace's refs and moves between two of them at the receipt's
   * one-shot close, so the value is only correct when it is read at the moment
   * it is used. It is an identity, never authority.
   */
  const rolloutAssignmentId = readAssignmentIdentity?.()?.assignmentId ?? null;
  const rolloutRecipe = mint.status === 'minted' ? mint.recipe : null;
  const rolloutGateOpen =
    visible &&
    runSource === 'local-planner' &&
    keptCanaryWitness !== null &&
    rolloutAssignmentId !== null &&
    rolloutRecipe !== null;
  const rolloutProjectId =
    rollout.kind === 'offer'
      ? rollout.offer.project.id
      : rollout.kind === 'empty' || rollout.kind === 'unavailable'
        ? rollout.projectId
        : rollout.kind === 'refused'
          ? rollout.projectId ?? null
          : null;
  // Select the resolved project's projection rather than the whole sidecar map:
  // another project's backup must not restart this project's rehearsal.
  const rolloutAuthority = useLibraryStore((state) => (
    rolloutProjectId === null
      ? null
      : projectSyncAuthorityProjection(state, rolloutProjectId)
  ));
  const resolvedAuthority =
    rollout.kind === 'offer' || rollout.kind === 'empty' || rollout.kind === 'unavailable'
      ? rollout.authority
      : rollout.kind === 'refused'
        ? rollout.authority ?? null
        : null;
  const authorityMismatchRef = useRef<string | null>(null);
  const [authorityRevision, setAuthorityRevision] = useState(0);
  useEffect(() => {
    if (
      rolloutProjectId === null ||
      rolloutAuthority === null ||
      resolvedAuthority === null ||
      rolloutAuthority === resolvedAuthority
    ) {
      authorityMismatchRef.current = null;
      return;
    }
    const mismatch = `${rolloutProjectId}:${resolvedAuthority}:${rolloutAuthority}`;
    if (authorityMismatchRef.current === mismatch) return;
    authorityMismatchRef.current = mismatch;
    setAuthorityRevision((revision) => revision + 1);
  }, [resolvedAuthority, rolloutAuthority, rolloutProjectId]);
  /**
   * ADR 0075 Decision 3 — "component unmount" revokes.
   *
   * The grant is a module singleton so it survives this component; that is
   * what lets a queued rollout keep running while the workspace re-renders.
   * It must not survive the workspace going away, so the job id is remembered
   * here and revoked on unmount. It is set only after a durable receipt, so
   * a StrictMode double-mount before any press has nothing to revoke.
   */
  const queuedJobIdRef = useRef<string | null>(null);
  useEffect(
    () => () => {
      const jobId = queuedJobIdRef.current;
      queuedJobIdRef.current = null;
      if (jobId === null) return;
      void import('@/automationRuntime/agentProjectLookRolloutController').then(
        (module) => {
          module.agentProjectLookGrantRegistry.revoke(jobId, 'unmounted');
        },
      );
    },
    [],
  );
  useEffect(() => {
    if (!rolloutGateOpen || rolloutRecipe === null || rolloutAssignmentId === null) {
      setRollout({ kind: 'idle' });
      return;
    }
    // A plain local flag, not a ref: a ref set before an await and cleared in
    // cleanup is the one-way latch this repo has now been bitten by twice.
    let cancelled = false;
    void (async () => {
      const copyModule = await import('./projectLookRolloutCopy');
      if (cancelled) return;
      setRollout({
        kind: 'checking',
        copy: copyModule.PROJECT_LOOK_ROLLOUT_COPY_V1,
      });
      const resolved = await resolveProjectLookRolloutOfferV1(
        rolloutRecipe,
        rolloutAssignmentId,
        planUnservedClausesRef?.current ?? null,
      );
      if (cancelled) return;
      setRollout(resolved);
    })();
    return () => {
      cancelled = true;
    };
  }, [
    rolloutAssignmentId,
    rolloutGateOpen,
    rolloutRecipe,
    planUnservedClausesRef,
    keptCanaryWitness,
    runId,
    authorityRevision,
  ]);
  const rehearsalOffer = rollout.kind === 'offer' ? rollout.offer : null;
  useEffect(() => {
    if (!rehearsalOffer) return;
    let alive = true;
    let host: ProjectLookRehearsalHostV1 | null = null;
    void Promise.all([
      import('@/ui/automation/agentRun/project/projectSeriesRehearsalAdapter'),
      import('@/lib/automation/agent/project/projectSeriesRehearsalBinding'),
    ]).then(([adapter, binding]) => {
      if (!alive) return;
      const ownedHost = adapter.createProjectSeriesRehearsalHostV1();
      host = ownedHost;
      ownedHost.subscribe((state) => {
        const snapshot: RolloutRehearsal = { offer: rehearsalOffer, host: ownedHost, state, digest: null };
        rehearsalRef.current = snapshot;
        setRehearsal(snapshot);
        void binding.projectSeriesRehearsalDigestV1({
          runId: runId ?? '', keptCanaryWitness: keptCanaryWitness ?? '',
          assignmentId: rehearsalOffer.assignmentId, assignmentRecordDigest: rehearsalOffer.assignmentRecordDigest,
          projectId: rehearsalOffer.project.id, projectUpdatedAt: rehearsalOffer.project.updatedAt,
          canaryDocumentRefId: rehearsalOffer.canaryDocumentRefId,
          recipeDigest: rehearsalOffer.executable.recipeDigest, targets: rehearsalOffer.targets,
          excludedDocumentRefIds: state.tiles.filter((tile) => tile.status === 'excluded').map((tile) => tile.documentRefId),
          generation: state.generation,
        }).then((digest) => {
          if (!alive || rehearsalRef.current !== snapshot) return;
          const bound = { ...snapshot, digest };
          rehearsalRef.current = bound;
          setRehearsal(bound);
        }).catch(() => { /* An unbound selection keeps its queue control disabled. */ });
      });
      ownedHost.start({
        steps: rehearsalOffer.executable.steps.filter((step) => step.type !== 'library-version'),
        targets: rehearsalOffer.targets.map((target) => ({
          documentRefId: target.documentRefId, tileDocumentId: target.headTileDocumentId,
          title: rehearsalOffer.project.documents.find((ref) => ref.id === target.documentRefId)?.title ?? '',
        })),
      });
    }).catch(() => {
      if (alive) setRollout((current) => current.kind === 'offer' ? { kind: 'refused', copy: current.copy, sentence: current.copy.queueFailed } : current);
    });
    return () => { alive = false; host?.release(); rehearsalRef.current = null; };
  }, [rehearsalOffer, runId, keptCanaryWitness]);
  useEffect(() => {
    if (!rehearsalOffer || seriesSavingRef.current || seriesExecutingRef.current || seriesDidSubmit) return;
    const project = liveProjects.find((candidate) => candidate.id === rehearsalOffer.project.id);
    const link = liveDocumentId ? getProjectDocumentLink(liveDocumentId) : null;
    if (project?.updatedAt !== rehearsalOffer.project.updatedAt || link?.projectId !== project?.id || link?.refId !== rehearsalOffer.canaryDocumentRefId) {
      // An external-store refresh can flush before React installs our proved saved offer.
      // Only invalidate the exact offer inspected by this effect, never its queued successor.
      setRollout((current) => current.kind === 'offer' && current.offer === rehearsalOffer ? { kind: 'refused', copy: current.copy, sentence: current.copy.expired } : current);
    }
  }, [rehearsalOffer, liveProjects, liveDocumentId, series.kind, seriesDidSubmit]);
  const activeRehearsal = rehearsal?.offer === rehearsalOffer ? rehearsal : null;
  const includedCount = activeRehearsal?.state.total ?? rehearsalOffer?.targets.length ?? 0;
  const displayedOffer = rehearsalOffer ? { ...rehearsalOffer, ...rehearsalOffer.describeCount(includedCount) } : null;
  useEffect(() => {
    setSeries({ kind: 'closed' }); setSeriesDidSubmit(false); setSeriesAccepting(false);
    return () => {
      seriesSessionRef.current?.release(); seriesSessionRef.current = null;
      seriesSavingRef.current = false; seriesExecutingRef.current = false;
    };
  }, [runId, keptCanaryWitness, rolloutAssignmentId]);
  useEffect(() => {
    const session = seriesSessionRef.current;
    if (session && !session.isCurrent()) {
      session.release(); seriesSessionRef.current = null; seriesSavingRef.current = false; seriesExecutingRef.current = false;
      setSeries({ kind: 'failed' });
    }
  }, [liveSeriesDocument, liveProjects, runId, runSource, keptCanaryWitness, rolloutAssignmentId, visible]);
  // ── end CR9b gate ────────────────────────────────────────────────────────
  if (!visible) return null;
  // A run without committed edits has nothing to bridge; stay silent rather
  // than explaining an offer that could never have existed.
  if (mint.status === 'refused' && mint.reason === 'no-committed-mutations')
    return null;

  const stopSeries = () => {
    seriesSessionRef.current?.release(); seriesSessionRef.current = null;
    const hadSubmission = seriesExecutingRef.current;
    seriesSavingRef.current = false; seriesExecutingRef.current = false; setSeries({ kind: hadSubmission ? 'stoppedSubmitted' : 'stopped' });
  };
  const prepareSeries = async (draft: ProjectSeriesIntentDraftV1) => {
    if (rollout.kind !== 'offer' || rollout.queueing || series.kind === 'preparing' || !actions || !runId || !keptCanaryWitness || !rolloutRecipe) return;
    const sourceDocument = useEditorStore.getState().document;
    if (!sourceDocument) return;
    seriesSessionRef.current?.release();
    let expectedOffer = rollout.offer;
    let releaseOwned = () => undefined as void;
    let isOwnedTransient = () => false;
    const controller = new AbortController();
    const capturedRunId = runId, capturedKeep = keptCanaryWitness, capturedRevision = sourceDocument.revision;
    const session: SeriesUiSession = {
      controller,
      release: () => { controller.abort(); releaseOwned(); },
      isCurrent: () => {
        const context = seriesContextRef.current;
        const editor = useEditorStore.getState();
        const document = editor.document;
        const managedTarget = seriesExecutingRef.current && isOwnedTransient();
        const link = document ? getProjectDocumentLink(document.id) : null;
        const project = useLibraryStore.getState().projects.find((candidate) => candidate.id === expectedOffer.project.id);
        return !controller.signal.aborted && context.visible && context.runSource === 'local-planner' && context.runId === capturedRunId && context.keptCanaryWitness === capturedKeep
          && context.readAssignmentIdentity?.()?.assignmentId === expectedOffer.assignmentId
          && (managedTarget || document === sourceDocument && document.revision === capturedRevision
            && link?.projectId === expectedOffer.project.id && link.refId === expectedOffer.canaryDocumentRefId)
          && (seriesExecutingRef.current || project?.updatedAt === expectedOffer.project.updatedAt);
      },
    };
    seriesSessionRef.current = session; seriesSavingRef.current = true; seriesExecutingRef.current = false;
    setSeriesDidSubmit(false); setSeries({ kind: 'preparing' });
    try {
      const [capture, intentModule, preparation, runtime] = await Promise.all([
        import('@/ui/automation/agentRun/project/creativeSeriesCanaryCapture'),
        import('@/lib/automation/agent/project/projectSeriesIntent'),
        import('@/lib/automation/agent/project/projectSeriesAdaptation'),
        import('@/ui/automation/agentRun/project/creativeSeriesRenderHost'),
      ]);
      const currentOffer = await resolveProjectLookRolloutOfferV1(rolloutRecipe, expectedOffer.assignmentId, planUnservedClausesRef?.current ?? null);
      if (!session.isCurrent() || currentOffer.kind !== 'offer' || !projectLookRolloutOffersAgreeV1(expectedOffer, currentOffer.offer)) throw new Error('Series offer changed.');
      const saved = await capture.saveCreativeSeriesCanaryV1({ project: expectedOffer.project, documentRefId: expectedOffer.canaryDocumentRefId,
        document: sourceDocument, runId: capturedRunId, keptCanaryWitness: capturedKeep }, { capture: actions.captureLibrarySnapshot, isCurrent: session.isCurrent });
      if (saved.status === 'refused') throw new Error('Kept example could not be saved.');
      const prior = expectedOffer.project.documents.find((ref) => ref.id === expectedOffer.canaryDocumentRefId);
      const next = saved.project.documents.find((ref) => ref.id === expectedOffer.canaryDocumentRefId);
      const proved = saved.status === 'saved' && prior?.source.kind === 'snapshot' && prior.source.tileDocumentId === saved.oldHeadTileDocumentId
        && next?.source.kind === 'snapshot' && next.source.tileDocumentId === saved.newHeadTileDocumentId && next.revisionAtAdd === capturedRevision && saved.savedDocumentRevision === capturedRevision;
      // Rebind the reviewed offer and cache together to this single expected save. Other Library changes remain stale.
      const oldProjectUpdatedAt = expectedOffer.project.updatedAt;
      expectedOffer = { ...expectedOffer, project: saved.project };
      setRollout((current) => current.kind === 'offer' ? { ...current, offer: expectedOffer } : current);
      useLibraryStore.setState((state) => ({ projects: state.projects.map((project) => project.id === saved.project.id && project.updatedAt === oldProjectUpdatedAt ? saved.project : project) }));
      seriesSavingRef.current = false;
      if (!proved || !session.isCurrent() || seriesSessionRef.current !== session) throw new Error('Saved example identity changed.');
      const input = intentModule.createProjectSeriesPreparationInputV1(saved.project, expectedOffer.assignmentId, expectedOffer.assignmentRecordDigest, {
        ...draft, intentId: `series-intent:${crypto.randomUUID()}`, manifestId: `series-manifest:${crypto.randomUUID()}`, revision: 1,
        canaryDocumentRefId: expectedOffer.canaryDocumentRefId, orderedOtherTargetIds: expectedOffer.targets.map((target) => target.documentRefId),
      });
      if (!input) throw new Error('Series intent refused.');
      const renderHost = runtime.createCreativeSeriesRenderHostV1();
      const submissionHost = runtime.createCreativeSeriesSubmissionHostV1(renderHost.registry, { runId: capturedRunId, sourceDocument });
      isOwnedTransient = submissionHost.isOwnedTransient;
      let prepared: ProjectSeriesPreparedViewV1 | null = null;
      releaseOwned = () => { prepared?.release(); renderHost.port.dispose(); submissionHost.dispose(); };
      prepared = await preparation.prepareProjectSeriesV1(input, renderHost.port, controller.signal);
      if (!prepared || !session.isCurrent() || seriesSessionRef.current !== session) throw new Error('Series preparation refused.');
      const displayed = prepared;
      setSeries({ kind: 'prepared', prepared: displayed, intent: input.intent, onAccept: async (acceptance, signal) => {
        if (signal.aborted || !session.isCurrent()) return 'refused';
        setSeriesAccepting(true);
        try {
        const rechecked = await resolveProjectLookRolloutOfferV1(rolloutRecipe, expectedOffer.assignmentId, planUnservedClausesRef?.current ?? null);
        if (signal.aborted || !session.isCurrent() || rechecked.kind !== 'offer' || !projectLookRolloutOffersAgreeV1(expectedOffer, rechecked.offer)) return 'refused';
        seriesExecutingRef.current = true;
        const result = await submissionHost.submit({ intent: input.intent, manifest: displayed.manifest, acceptance, artifacts: displayed.artifacts }, signal);
        if (result.status !== 'submitted') seriesExecutingRef.current = false;
        else setSeriesDidSubmit(true);
        return result.status;
        } finally { setSeriesAccepting(false); }
      } });
    } catch {
      const stopped = controller.signal.aborted;
      session.release();
      if (seriesSessionRef.current === session) { seriesSessionRef.current = null; setSeries({ kind: stopped ? 'stopped' : 'failed' }); }
    } finally { if (seriesSessionRef.current === session || seriesSessionRef.current === null) seriesSavingRef.current = false; }
  };

  /**
   * CR9 § 3B — the press.
   *
   * The whole eligibility resolution runs a SECOND time here, and the result
   * must still describe the same project, the same currentness, the same
   * recipe, the same Assignment digest and the same ordered targets that were
   * on screen. Anything else and the person would be granting a count for a
   * set they never saw; the offer is withdrawn rather than reconciled.
   *
   * Only then is the durable job written, and only then is one memory-only
   * grant registered against its id. The job says `executionAuthority: 'none'`
   * and means it: the grant in this tab is the only thing that can run it.
   */
  const queueRollout = async () => {
    if (rollout.kind !== 'offer' || rollout.queueing) return;
    const reviewed = rehearsalRef.current;
    if (!reviewed?.digest || reviewed.offer !== rollout.offer || reviewed.state.total === 0 || reviewed.state.status === 'running') return;
    const displayed = rollout.offer;
    const excludedIds = new Set(reviewed.state.tiles.filter((tile) => tile.status === 'excluded').map((tile) => tile.documentRefId));
    const copy = rollout.copy;
    setRollout({ ...rollout, queueing: true });
    const [planModule, grantModule, controllerModule] = await Promise.all([
      import('@/lib/automation/project/jobs/projectLookRolloutPlan'),
      import('@/lib/automation/agent/project/agentProjectLookGrant'),
      import('@/automationRuntime/agentProjectLookRolloutController'),
    ]);
    const rechecked =
      rolloutRecipe === null || rolloutAssignmentId === null
        ? { kind: 'ineligible' as const }
        : await resolveProjectLookRolloutOfferV1(
            rolloutRecipe,
            rolloutAssignmentId,
            planUnservedClausesRef?.current ?? null,
          );
    if (
      rechecked.kind !== 'offer' ||
      !projectLookRolloutOffersAgreeV1(displayed, rechecked.offer) ||
      rehearsalRef.current !== reviewed
    ) {
      setRollout({ kind: 'refused', copy, sentence: copy.expired });
      return;
    }
    const { projectSeriesIncludedTargetsV1 } = await import('@/lib/automation/agent/project/projectSeriesRehearsalBinding');
    if (rehearsalRef.current !== reviewed) { setRollout({ kind: 'refused', copy, sentence: copy.expired }); return; }
    const targets = projectSeriesIncludedTargetsV1(rechecked.offer.targets, excludedIds);
    const current = { ...rechecked.offer, targets };
    const grant = grantModule.createAgentProjectLookGrantV1(
      {
        runId: runId ?? '',
        runSource: 'local-planner',
        canaryKeepWitness: keptCanaryWitness ?? '',
        assignmentId: current.assignmentId,
        assignmentRecordDigest: current.assignmentRecordDigest,
        projectId: current.project.id,
        projectUpdatedAt: current.project.updatedAt,
        orderedTargetIds: current.targets.map((target) => target.documentRefId),
        recipeDigest: current.executable.recipeDigest,
        rehearsalDigest: reviewed.digest,
        // The number the person read, compared rather than recomputed.
        displayedCount: reviewed.state.total,
      },
      Date.now(),
    );
    if (grant.status !== 'granted') {
      setRollout({ kind: 'refused', copy, sentence: copy.expired });
      return;
    }
    let queued: Awaited<
      ReturnType<typeof controllerModule.submitAgentProjectLookRolloutV1>
    >;
    try {
      const submission = planModule.buildProjectLookRolloutSubmissionV1({
        dedupeKey: `project-look-rollout:${current.project.id}:${reviewed.digest}`,
        assignmentId: current.assignmentId,
        assignmentRecordDigest: current.assignmentRecordDigest,
        project: current.project,
        canaryDocumentRefId: current.canaryDocumentRefId,
        executable: current.executable,
        rehearsalDigest: reviewed.digest,
        targets: current.targets,
        excluded: [...current.skipped.map((entry) => ({ documentRefId: entry.documentRefId, reason: entry.reason })),
          ...[...excludedIds].map((documentRefId) => ({ documentRefId, reason: 'excluded-by-operator' }))],
      });
      queued = await controllerModule.submitAgentProjectLookRolloutV1(
        submission,
        grant.grant,
        { submit: (value) => useAutomationJobsStore.getState().submit(value) },
      );
    } catch {
      setRollout({
        kind: 'refused',
        copy,
        sentence: copy.queueFailed,
      });
      return;
    }
    if (queued.status !== 'queued') {
      setRollout({
        kind: 'refused',
        copy,
        sentence: copy.queueFailed,
      });
      return;
    }
    if (rehearsalRef.current !== reviewed) {
      controllerModule.agentProjectLookGrantRegistry.revoke(queued.jobId, 'unmounted');
      return;
    }
    queuedJobIdRef.current = queued.jobId;
    setRollout({ kind: 'queued', sentence: displayed.describeCount(reviewed.state.total).queuedSentence });
  };

  const apply = async () => {
    if (
      mint.status !== 'minted' ||
      busy ||
      applying ||
      (projects.length > 0 && !selectedProjectId)
    )
      return;
    await recipeHandoff.start(mint.recipe, selectedProjectId);
  };

  /*
   * CR9b — the rollout's own section, rendered INSTEAD of the ADR 0028 bridge
   * while a rollout is live, and never as a modified version of it.
   *
   * `checking`, `offer` and `queued` replace the bridge; `unserved` and `empty`
   * print one honest sentence and then let the bridge render below, because in
   * both of those the bridge is exactly the right next step; `idle`,
   * `ineligible` and every seat that never opened the gate render the bridge
   * alone, unchanged and with nothing fetched.
   */
  const rolloutSection =
    rollout.kind === 'checking' ||
    rollout.kind === 'unavailable' ||
    rollout.kind === 'offer' ||
    rollout.kind === 'refused' ? (
      <section
        aria-label={rollout.copy.heading}
        className="mt-2 rounded border border-border bg-panel p-3"
        data-testid="agent-run-project-look-rollout"
      >
        <h3 className="text-[13px] font-medium text-primary">
          {rollout.copy.heading}
        </h3>
        {rollout.kind === 'checking' ? (
          <p className="mt-2 text-[12px] text-secondary" role="status">
            {rollout.copy.capacity}
          </p>
        ) : null}
        {rollout.kind === 'unavailable' ? (
          <p className="mt-2 text-[12px] text-secondary" role="status">
            {rollout.sentence}
          </p>
        ) : null}
        {rollout.kind === 'refused' ? (
          <p className="mt-2 text-[12px] text-secondary" role="status">
            {rollout.sentence}
          </p>
        ) : null}
        {rollout.kind === 'offer' ? (
          <>
            <p className="mt-2 text-[12px] text-secondary">
              {displayedOffer?.body}
            </p>
            {rollout.offer.skipped.length > 0 ? (
              <ul
                aria-label="Photos this rollout will skip"
                className="mt-2 space-y-1"
                data-testid="agent-run-project-look-rollout-skipped"
              >
                {rollout.offer.skipped.map((entry) => (
                  <li
                    className="rounded border border-border bg-panel px-2 py-1 text-[10px] leading-4 text-muted"
                    key={entry.documentRefId}
                  >
                    {entry.sentence}
                  </li>
                ))}
              </ul>
            ) : null}
            <p
              className="mt-2 text-[11px] leading-5 text-muted"
              id="agent-run-project-look-rollout-description"
            >
              {displayedOffer?.primaryDescription}
            </p>
            {activeRehearsal ? (
              <Suspense fallback={<p className="mt-2 text-[12px] text-secondary">{rollout.copy.rehearsalLoading}</p>}>
                <RehearsalSheet host={activeRehearsal.host} beforeThumbnails={{}} disabled={busy || rollout.queueing || series.kind !== 'closed'} />
              </Suspense>
            ) : <p className="mt-2 text-[12px] text-secondary">{rollout.copy.rehearsalLoading}</p>}
            {activeRehearsal && includedCount === 0 ? <p className="mt-2 text-[12px] text-secondary">{rollout.copy.selectionEmpty}</p> : null}
            <button
              aria-describedby="agent-run-project-look-rollout-description"
              className="focus-ring mt-2 min-h-11 w-full rounded border border-action-border bg-action px-2 text-[12px] text-white hover:bg-action-hover disabled:opacity-45"
              data-testid="agent-run-project-look-rollout-offer"
              disabled={busy || rollout.queueing || series.kind !== 'closed' || !activeRehearsal?.digest || includedCount === 0 || activeRehearsal.state.status === 'running'}
              onClick={() => void queueRollout()}
              type="button"
            >
              {rollout.queueing
                ? displayedOffer?.pendingLabel
                : displayedOffer?.primaryLabel}
            </button>
            {series.kind === 'closed' ? <button className="focus-ring mt-2 min-h-11 w-full rounded border border-border px-3 text-[12px] text-primary hover:bg-hover disabled:opacity-45" disabled={busy || rollout.queueing || !actions} onClick={() => setSeries({ kind: 'intent' })} type="button">{PROJECT_SERIES_INTENT_COPY.choose}</button> : null}
            {series.kind !== 'closed' ? <button className="focus-ring mt-2 min-h-11 w-full rounded border border-border px-3 text-[12px] text-primary hover:bg-hover disabled:opacity-45" disabled={series.kind === 'preparing' || seriesAccepting || seriesDidSubmit} onClick={() => { stopSeries(); setSeries({ kind: 'closed' }); }} type="button">{PROJECT_SERIES_INTENT_COPY.back}</button> : null}
            {series.kind !== 'closed' && series.kind !== 'prepared' && series.kind !== 'stoppedSubmitted' ? <Suspense fallback={<p className="mt-2 text-[12px] text-secondary">{rollout.copy.rehearsalLoading}</p>}>
              <ProjectSeriesIntentControls project={rollout.offer.project} canaryDocumentRefId={rollout.offer.canaryDocumentRefId}
                orderedOtherTargetIds={rollout.offer.targets.map((target) => target.documentRefId)} busy={series.kind === 'preparing'}
                previewUrls={new Map(activeRehearsal?.state.tiles.flatMap((tile) => tile.beforeUrl ? [[tile.documentRefId, tile.beforeUrl] as const] : []) ?? [])}
                onPrepare={(draft) => void prepareSeries(draft)} onStop={stopSeries} />
            </Suspense> : null}
            {series.kind === 'failed' || series.kind === 'stopped' || series.kind === 'stoppedSubmitted' ? <p className="mt-2 text-[12px] text-secondary" role="status">{PROJECT_SERIES_INTENT_COPY[series.kind]}</p> : null}
            {series.kind === 'prepared' ? <Suspense fallback={<p className="mt-2 text-[12px] text-secondary">{rollout.copy.rehearsalLoading}</p>}>
              <ProjectSeriesManifest prepared={series.prepared} intent={series.intent} titles={new Map(rollout.offer.project.documents.map((ref) => [ref.id, ref.title]))} onAccept={series.onAccept} />
              <button className="focus-ring mt-2 min-h-11 w-full rounded border border-border px-3 text-[12px] text-primary hover:bg-hover" disabled={seriesAccepting} onClick={() => { stopSeries(); if (!seriesDidSubmit) setSeries({ kind: 'intent' }); }} type="button">{seriesDidSubmit ? PROJECT_SERIES_INTENT_COPY.stopRemaining : PROJECT_SERIES_INTENT_COPY.change}</button>
            </Suspense> : null}
          </>
        ) : null}
      </section>
    ) : rollout.kind === 'queued' ? (
      <section
        className="mt-2 rounded border border-border bg-panel p-3"
        data-testid="agent-run-project-look-rollout-queued"
      >
        <p className="text-[12px] text-secondary" role="status">
          {rollout.sentence}
        </p>
      </section>
    ) : null;
  if (rolloutSection !== null) return rolloutSection;

  return (
    <>
      {rollout.kind === 'unserved' ? (
        <ul
          aria-label="Goal clauses the canary did not complete"
          className="mt-2 space-y-1"
          data-testid="agent-run-project-look-rollout-unserved"
        >
          {rollout.sentences.map((sentence) => (
            <li
              className="rounded border border-border bg-panel px-2 py-1 text-[11px] leading-4 text-muted"
              key={sentence}
            >
              {sentence}
            </li>
          ))}
        </ul>
      ) : null}
      {rollout.kind === 'empty' ? (
        <p
          className="mt-2 text-[11px] leading-4 text-muted"
          data-testid="agent-run-project-look-rollout-empty"
        >
          {rollout.copy.empty}
        </p>
      ) : null}
    <section
      aria-label="Apply this result to more images"
      className="mt-2 rounded border border-border bg-panel p-3"
      data-testid="agent-run-jobs-bridge"
    >
      <h3 className="text-[13px] font-medium text-primary">
        Apply This Result to More Images
      </h3>
      {mint.status === 'minted' ? (
        <>
          <p className="mt-2 text-[12px] text-secondary">
            {agentApplyRunRecipeSummarySentenceV1(mint.stepCount)}
          </p>
          <p className="mt-2 text-[11px] leading-5 text-muted">
            {AGENT_APPLY_RUN_NOT_QUEUED_COPY}
          </p>
          {frozenScope && showFrozenScope ? (
            <p
              className="mt-2 rounded border border-accent bg-accent-surface p-2 text-[11px] leading-5 text-primary"
              data-testid="agent-run-jobs-bridge-scope"
            >
              {scopedProjectIsCurrent ? (
                agentApplyRunFrozenScopeSentenceV1(
                  frozenScope.documentRefIds.length,
                  frozenScope.projectName,
                )
              ) : (
                agentApplyRunUnavailableScopeSentenceV1(
                  frozenScope.projectName,
                )
              )}
            </p>
          ) : null}
          {projects.length > 0 || recipeHandoff.view.attempt?.selectedProjectId ? (
            <>
              <label
                className="mt-2 block text-[11px] text-secondary"
                htmlFor="agent-run-jobs-bridge-project"
              >
                Apply in a local project
              </label>
              <select
                className="focus-ring mt-1 min-h-11 w-full rounded border border-border bg-panel px-2 text-[12px] text-primary"
                disabled={applying || recipeHandoff.view.attempt !== null}
                id="agent-run-jobs-bridge-project"
                onChange={(event) => setProjectChoice(event.currentTarget.value)}
                value={selectedProjectId ?? ''}
              >
                {!selectedProjectId ? (
                  <option disabled value="">
                    Choose a project
                  </option>
                ) : null}
                {selectedProjectId && !projects.some((project) => project.id === selectedProjectId) ? (
                  <option value={selectedProjectId}>{AGENT_RUN_RECIPE_HANDOFF_COPY.missingProject}</option>
                ) : null}
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
            </>
          ) : null}
          <button
            className="focus-ring mt-2 min-h-11 w-full rounded border border-border bg-input px-2 text-[12px] text-primary hover:bg-hover disabled:opacity-45"
            data-testid="agent-run-jobs-bridge-offer"
            disabled={
              busy ||
              applying ||
              recipeHandoff.view.attempt !== null ||
              (projects.length > 0 && !selectedProjectId)
            }
            onClick={() => void apply()}
            type="button"
          >
            {applying
              ? recipeHandoff.view.attempt
                ? AGENT_RUN_RECIPE_HANDOFF_COPY.recovering
                : AGENT_RUN_RECIPE_HANDOFF_COPY.pending
              : projects.length > 0
                ? AGENT_RUN_RECIPE_HANDOFF_COPY.save
                : AGENT_RUN_RECIPE_HANDOFF_COPY.create}
          </button>
        </>
      ) : (
        <>
          <p className="mt-2 text-[12px] text-secondary">
            {AGENT_RUN_RECIPE_MINT_REFUSAL_COPY[mint.reason]}
          </p>
          {mint.blockers.length > 0 ? (
            <ul
              aria-label="Edits that blocked the batch recipe"
              className="mt-2 space-y-1"
              data-testid="agent-run-jobs-bridge-blockers"
            >
              {mint.blockers.map((blocker) => (
                <li
                  className="rounded border border-border bg-panel px-2 py-1 text-[10px] leading-4 text-muted"
                  key={blocker.step}
                >
                  {agentRunRecipeMintBlockerSummaryV1(blocker)}
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
      <AgentRunRecipeHandoffResult
        disabled={busy}
        onCheck={() => void recipeHandoff.check()}
        onOpen={() => void recipeHandoff.open()}
        onRetry={() => void recipeHandoff.retry()}
        view={recipeHandoff.view}
      />
    </section>
    </>
  );
}
