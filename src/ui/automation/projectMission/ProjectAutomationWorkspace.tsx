import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type HTMLAttributes,
} from 'react';

import * as Dialog from '@radix-ui/react-dialog';
import { CheckCircle2, Info, Loader2, Play, Sparkles, X } from 'lucide-react';

import {
  BUILT_IN_AUTOMATION_RECIPES,
  CUSTOM_AUTOMATION_RECIPES_CHANGED_EVENT,
  loadCustomAutomationRecipes,
  type AutomationRecipe,
} from '@/lib/automation/recipe/recipes';
import { projectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { projectAutomationSelection } from './projectAutomationSelection';
import { PROJECT_AUTOMATION_LOCAL_COPY, PROJECT_AUTOMATION_SCOPE_COPY } from './projectAutomationWorkspaceCopy';
import { useLibraryStore } from '@/state/libraryStore';
import { useProjectWithThumbnailDataUrls } from '@/ui/projects/useLibraryThumbnailSource';
import { automationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { AUTOMATION_EXECUTION_UNAVAILABLE_MESSAGE } from '@/lib/automation/recipe/status';
import { ConfirmDialog } from '@/ui/primitives/ConfirmDialog';
import type { AiTreatmentCanaryResult } from '@/lib/automation/project/aiTreatmentCanary';
import type { AiTreatmentPlanArtifact } from '@/lib/automation/project/aiTreatmentPlan';
import type { ProjectMissionScopeV1 } from '@/lib/automation/project/projectMissionScope';
import {
  consumeAgentLocalRegionHandoffV1,
  peekAgentLocalRegionHandoffV1,
} from '@/lib/automation/agent/local/agentLocalRegionHandoff';

import { AiTreatmentWorkspace } from '@/ui/automation/aiTreatment/AiTreatmentWorkspace';
import type { ProjectAiTreatmentCanaryRequest } from '@/ui/automation/aiTreatment/aiTreatmentWorkspaceModel';
import type { LocalRegionCleanupWorkspaceState } from '@/ui/automation/agentRun/autopilot/regions/LocalRegionCleanupWorkspace';
import { FullProjectRequestWorkspace } from './FullProjectRequestWorkspace';
import { projectAutomationDiscardLocalWorkCopy } from './projectAutomationWorkspaceCopy';
import { AutomationCurrentRun } from '@/ui/automation/jobs/AutomationCurrentRun';
import { AdaptiveBatchWorkspace } from '@/ui/automation/jobs/AdaptiveBatchWorkspace';
import { useAutomationRuntime } from '@/automationRuntime/useAutomationRuntime';

import {
  projectAutomationDefaultVariables,
  projectAutomationAiTreatmentSubmission,
  projectAutomationAiTreatmentRecipe,
  projectAutomationInvocationId,
  projectAutomationSubmission,
  summarizeProjectAutomationSources,
  validateProjectAutomationPlan,
  validateAiTreatmentPlanForProject,
  reparseAiTreatmentApprovalArtifact,
  type ProjectAutomationJobReceipt,
  type ProjectAutomationSubmission,
  type AiTreatmentApprovalContext,
} from './projectAutomationModel';

export interface ProjectAutomationWorkspaceProps {
  /** A project may disappear while this surface is open; that state stays actionable. */
  projectId: string;
  /** Parent owns route and focus restoration after an idle close. */
  onClose: () => void;
  /** Invoked by Radix before it restores focus; the parent may focus its launch trigger. */
  onCloseAutoFocus?: ComponentProps<typeof Dialog.Content>['onCloseAutoFocus'];
  /** Opens the parent-owned Jobs surface; the parent decides whether this workspace closes. */
  onOpenJobs?: () => void;
  /** Runtime and durable-job ownership deliberately stay above this UI boundary. */
  onSubmit: (
    submission: ProjectAutomationSubmission,
  ) => Promise<ProjectAutomationJobReceipt>;
  /** Host-owned runtime bridge; optional in static builds where plan import remains available. */
  onRunCanary?: (
    request: ProjectAiTreatmentCanaryRequest,
  ) => Promise<AiTreatmentCanaryResult>;
}

type WorkspaceStage = 'ai' | 'intent' | 'plan' | 'adaptive' | 'queued';

export interface ProjectAutomationQueuedReceiptPresentation {
  readonly body: string;
  readonly next: string;
  readonly title: string;
  readonly tone: 'neutral' | 'positive';
}

/** A receipt is an immutable acknowledgement; live durable status is projected separately. */
function projectAutomationQueuedReceiptPresentation(
  receipt: ProjectAutomationJobReceipt,
): ProjectAutomationQueuedReceiptPresentation {
  if (receipt.status === 'created') {
    return Object.freeze({
      body: 'This workspace submitted a durable local Batch Treatment. Its current status appears below; operational controls and the final report remain in Jobs.',
      next: 'Use the current status below or open Jobs for authoritative progress, recovery guidance, and results.',
      title: 'Batch Treatment Submitted',
      tone: 'positive',
    });
  }

  const statusLabel =
    receipt.durableStatus[0]!.toUpperCase() + receipt.durableStatus.slice(1);
  return Object.freeze({
    body: `At submission time, this request matched an existing durable Batch Treatment whose saved status was ${statusLabel}. Its current status appears below; Jobs remains the source of truth.`,
    next: 'Use the current status below or open Jobs for authoritative progress, recovery guidance, and results.',
    title: 'Existing Batch Treatment Found',
    tone: 'neutral',
  });
}

function queuedReceiptToneClass(
  tone: ProjectAutomationQueuedReceiptPresentation['tone'],
): string {
  if (tone === 'neutral') return 'border-border bg-panel-raised';
  return 'border-success-border bg-success-surface';
}

/** A consented provider request must stay mounted until its explicit recovery path settles it. */
export function projectAutomationCloseBlocked(options: {
  aiPlanning: boolean;
  canaryRunning: boolean;
  intentPlanning: boolean;
  running: boolean;
  approving?: boolean;
  handoffReviewing?: boolean;
}): boolean {
  return (
    options.running ||
    options.approving === true ||
    options.canaryRunning ||
    options.intentPlanning ||
    options.aiPlanning ||
    options.handoffReviewing === true
  );
}

export type ProjectAutomationWorkspaceSurface =
  'visible' | 'retained-hidden' | 'unmounted';

/**
 * The two planning workspaces share one local-review session. Keep them mounted
 * only while moving directly between them; a recipe plan or durable queue starts
 * a new treatment boundary and drops their local draft and approval state.
 */
export function projectAutomationWorkspaceSurface(
  stage: WorkspaceStage,
  workspace: 'ai' | 'intent',
): ProjectAutomationWorkspaceSurface {
  if (stage === workspace) return 'visible';
  return stage === 'ai' || stage === 'intent' ? 'retained-hidden' : 'unmounted';
}

export const PROJECT_AUTOMATION_FULL_PROJECT_BACK_ANNOUNCEMENT =
  'Full Project draft and review remain local and retained.';
export const PROJECT_AUTOMATION_INITIAL_DESCRIPTION =
  PROJECT_AUTOMATION_LOCAL_COPY.description;

/**
 * Agent Run opens the existing local-region workflow directly. Keep its dialog
 * name continuous with the handoff rather than exposing the broader launcher.
 */
export function projectAutomationEntryCopy(agentLocalRegionHandoff: boolean): {
  title: string;
  closeLabel: string;
  openingAnnouncement: string;
} {
  return agentLocalRegionHandoff
    ? {
        title: 'Local Region Review',
        closeLabel: 'Close Local Region Review',
        openingAnnouncement:
          'Local Region Review opened. The reviewed goal stays local; no mask, treatment, consent, approval, provider output, or execution authority was transferred.',
      }
    : {
        title: 'Automate Project',
        closeLabel: 'Close project automation',
        openingAnnouncement:
          PROJECT_AUTOMATION_LOCAL_COPY.opening,
      };
}

/** A retained child does not remount, so the parent restores the child heading focus on activation. */
export function projectAutomationActivationFocusWorkspace(
  previous: WorkspaceStage,
  next: WorkspaceStage,
): 'ai' | 'intent' | null {
  return previous !== next &&
    (previous === 'ai' || previous === 'intent') &&
    (next === 'ai' || next === 'intent')
    ? next
    : null;
}

function projectAutomationWorkspaceSurfaceProps(
  surface: ProjectAutomationWorkspaceSurface,
): HTMLAttributes<HTMLElement> {
  const hidden = surface !== 'visible';
  // React 18's bundled HTML attributes predate `inert`; preserve the native
  // attribute without widening the public component API for this local surface.
  return {
    'aria-hidden': hidden,
    hidden,
    ...({
      inert: hidden ? '' : undefined,
    } as unknown as HTMLAttributes<HTMLElement>),
  };
}

/**
 * CSS zoom scales a portalled Radix surface's visual rectangle without changing
 * its layout height. Cap only that scaled surface so its internal scroller and
 * sticky footer remain reachable in the visual viewport.
 */
export function projectAutomationZoomCappedHeight(options: {
  offsetHeight: number;
  rectHeight: number;
  viewportHeight: number;
}): number | null {
  const { offsetHeight, rectHeight, viewportHeight } = options;
  if (![offsetHeight, rectHeight, viewportHeight].every(Number.isFinite))
    return null;
  if (offsetHeight <= 0 || rectHeight <= 0 || viewportHeight <= 0) return null;
  const scale = rectHeight / offsetHeight;
  const epsilon = 0.001;
  if (
    !Number.isFinite(scale) ||
    scale <= 1 + epsilon ||
    rectHeight <= viewportHeight + epsilon
  )
    return null;
  const cappedHeight = Math.min(
    offsetHeight,
    Math.floor(viewportHeight / scale),
  );
  return cappedHeight > 0 && cappedHeight < offsetHeight ? cappedHeight : null;
}

function sourceBadgeClass(
  status: 'ready' | 'skipped' | 'verification-needed',
): string {
  // `sourceLabel` renders a different word per status, so the badge never
  // depends on hue. Colour rides the frame and the wash; the word stays on a
  // text token. The literal palette classes this replaced were one fixed hue
  // across both themes — `text-primary` measured 1.05:1 on the light panel.
  if (status === 'skipped') return 'border-danger bg-panel text-primary';
  if (status === 'verification-needed')
    return 'border-warn-border bg-warn-surface text-primary';
  return 'border-success-border bg-success-surface text-primary';
}

function sourceLabel(
  status: 'ready' | 'skipped' | 'verification-needed',
): string {
  return status === 'ready'
    ? 'Ready'
    : status === 'skipped'
      ? 'Skipped'
      : 'Permission at run';
}

/**
 * A project-first planning surface. It intentionally only produces an immutable
 * submission snapshot; source permission, snapshot reconstruction, and editor
 * mutation belong to the parent-owned batch runner.
 */
export function ProjectAutomationWorkspace({
  projectId,
  onClose,
  onCloseAutoFocus,
  onOpenJobs,
  onRunCanary,
  onSubmit,
}: ProjectAutomationWorkspaceProps) {
  const adaptiveRuntime = useAutomationRuntime();
  const [selectedPhotoIds] = useState(() => projectPhotoSelection(projectId));
  const storeProject = useLibraryStore(
    (state) =>
      state.projects.find((candidate) => candidate.id === projectId) ?? null,
  );
  // These surfaces read and send thumbnails as data URLs; project reads carry stored ones as references.
  // The workspaces below mount once the thumbnails are resolved; the header names the project meanwhile.
  const project = useProjectWithThumbnailDataUrls(storeProject);
  const [initialAgentLocalRegionHandoff] = useState(() =>
    peekAgentLocalRegionHandoffV1(projectId),
  );
  const entryCopy = projectAutomationEntryCopy(
    initialAgentLocalRegionHandoff !== null,
  );
  const execution = automationExecutionGate.getCapability();
  const [recipes, setRecipes] = useState<AutomationRecipe[]>(() => [
    ...BUILT_IN_AUTOMATION_RECIPES,
    ...loadCustomAutomationRecipes(),
  ]);
  const [recipeId, setRecipeId] = useState(() => recipes[0]?.id ?? '');
  const [variables, setVariables] = useState<Record<string, string>>({});
  const [stage, setStage] = useState<WorkspaceStage>(initialAgentLocalRegionHandoff ? 'ai' : 'plan');
  const [receipt, setReceipt] = useState<ProjectAutomationJobReceipt | null>(
    null,
  );
  const [running, setRunning] = useState(false);
  const [approving, setApproving] = useState(false);
  const [canaryRunning, setCanaryRunning] = useState(false);
  const [aiPlanning, setAiPlanning] = useState(false);
  const [intentPlanning, setIntentPlanning] = useState(false);
  const [intentTreatmentHandoff, setIntentTreatmentHandoff] = useState<{
    id: number;
    canonicalText: string;
  } | null>(null);
  const [handoffReviewing, setHandoffReviewing] = useState(false);
  const [intentTreatmentHandoffOutcome, setIntentTreatmentHandoffOutcome] =
    useState<'applied' | 'kept' | 'unavailable' | null>(null);
  const [focusIntentReviewLanesRequest, setFocusIntentReviewLanesRequest] =
    useState(0);
  const [localCleanup, setLocalCleanup] =
    useState<LocalRegionCleanupWorkspaceState>({
      active: false,
      busy: false,
      dirty: false,
      remotePreviewSuggestionAvailable: false,
      remoteSuggestionBusy: false,
    });
  const [discardLocalCleanupOpen, setDiscardLocalCleanupOpen] = useState(false);
  const discardAction = useRef<(() => void) | null>(null);
  const discardCancel = useRef<(() => void) | null>(null);
  const [intentLocalWork, setIntentLocalWork] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Retained after an enqueue error so retrying is idempotent. */
  const [enqueueInvocationId, setEnqueueInvocationId] = useState<string | null>(
    null,
  );
  const [status, setStatus] = useState(() => ({
    id: 0,
    message: entryCopy.openingAnnouncement,
  }));
  const statusTimer = useRef<number | null>(null);
  const announcementId = useRef(0);
  const nextIntentTreatmentHandoffId = useRef(0);
  const activeIntentTreatmentHandoffId = useRef<number | null>(null);
  const approvalReservation = useRef(false);
  const previousStage = useRef<WorkspaceStage>('ai');

  useEffect(() => {
    if (initialAgentLocalRegionHandoff)
      consumeAgentLocalRegionHandoffV1(projectId);
  }, [initialAgentLocalRegionHandoff, projectId]);

  const selectedRecipe = useMemo(
    () =>
      recipes.find((recipe) => recipe.id === recipeId) ?? recipes[0] ?? null,
    [recipeId, recipes],
  );

  const planValidation = useMemo(
    () =>
      // Recipe planning reads no thumbnails, so it works from the project as read.
      storeProject
        ? validateProjectAutomationPlan(storeProject, selectedRecipe, variables, projectAutomationSelection(storeProject, selectedPhotoIds))
        : { errors: ['This project is no longer available.'], plan: null },
    [storeProject, selectedRecipe, variables, selectedPhotoIds],
  );
  const plan = planValidation.plan;
  const reviewStageNumber = selectedRecipe?.parameters?.length ? 4 : 3;
  const sourceSummary = storeProject
    ? summarizeProjectAutomationSources(storeProject.documents.filter(ref => projectAutomationSelection(storeProject, selectedPhotoIds).includes(ref.id)))
    : [];
  const runButtonRef = useRef<HTMLButtonElement>(null);
  const queuedHeadingRef = useRef<HTMLHeadingElement>(null);
  const aiSurfaceRef = useRef<HTMLElement>(null);
  const intentSurfaceRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [contentNode, setContentNode] = useState<HTMLDivElement | null>(null);
  const [surfaceHeight, setSurfaceHeight] = useState<number | null>(null);
  const aiSurface = projectAutomationWorkspaceSurface(stage, 'ai');
  const intentSurface = projectAutomationWorkspaceSurface(stage, 'intent');

  const setContent = useCallback((node: HTMLDivElement | null) => {
    contentRef.current = node;
    setContentNode(node);
  }, []);

  useLayoutEffect(() => {
    if (!contentNode) return;
    const measure = () => {
      // A previous cap changes both measurements. Clear it synchronously to
      // observe the natural surface at the new viewport, then restore it before
      // React commits the next cap; no intermediate layout is painted.
      const previousHeight = contentNode.style.height;
      const previousMaxHeight = contentNode.style.maxHeight;
      contentNode.style.height = '';
      contentNode.style.maxHeight = '';
      const nextHeight = projectAutomationZoomCappedHeight({
        offsetHeight: contentNode.offsetHeight,
        rectHeight: contentNode.getBoundingClientRect().height,
        viewportHeight: window.visualViewport?.height ?? window.innerHeight,
      });
      contentNode.style.height = previousHeight;
      contentNode.style.maxHeight = previousMaxHeight;
      setSurfaceHeight((current) =>
        current === nextHeight ? current : nextHeight,
      );
    };
    measure();
    window.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('resize', measure);
    // CSS zoom can be applied after the portal mounts without producing a
    // visualViewport resize. Observe the root style/class for that browser
    // accessibility path while retaining the normal resize listeners above.
    const rootStyleObserver = new MutationObserver(measure);
    rootStyleObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'style'],
    });
    return () => {
      window.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('resize', measure);
      rootStyleObserver.disconnect();
    };
  }, [contentNode]);

  useEffect(() => {
    const refresh = () =>
      setRecipes([
        ...BUILT_IN_AUTOMATION_RECIPES,
        ...loadCustomAutomationRecipes(),
      ]);
    window.addEventListener(CUSTOM_AUTOMATION_RECIPES_CHANGED_EVENT, refresh);
    return () =>
      window.removeEventListener(
        CUSTOM_AUTOMATION_RECIPES_CHANGED_EVENT,
        refresh,
      );
  }, []);

  useEffect(() => {
    if (!selectedRecipe) {
      setVariables({});
      return;
    }
    setVariables(projectAutomationDefaultVariables(selectedRecipe));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Reset defaults only when the selected recipe id changes; recipe-list refreshes may replace the object and must preserve user-edited variables.
  }, [selectedRecipe?.id]);

  useEffect(() => {
    if (stage === 'queued') queuedHeadingRef.current?.focus();
  }, [stage]);

  useLayoutEffect(() => {
    const focusWorkspace = projectAutomationActivationFocusWorkspace(
      previousStage.current,
      stage,
    );
    previousStage.current = stage;
    const surface =
      focusWorkspace === 'ai'
        ? aiSurfaceRef.current
        : focusWorkspace === 'intent'
          ? intentSurfaceRef.current
          : null;
    surface?.querySelector<HTMLElement>('[tabindex="-1"]')?.focus();
  }, [stage]);

  useEffect(
    () => () => {
      if (statusTimer.current !== null)
        window.clearTimeout(statusTimer.current);
    },
    [],
  );

  const announce = (message: string) => {
    if (statusTimer.current !== null) window.clearTimeout(statusTimer.current);
    // Clear first and replace the live-region node with a unique identity so a
    // repeated Back announcement is announced instead of being ignored as text
    // that has not changed.
    setStatus({ id: ++announcementId.current, message: '' });
    statusTimer.current = window.setTimeout(
      () => setStatus({ id: ++announcementId.current, message }),
      120,
    );
  };

  const selectRecipe = (nextRecipeId: string) => {
    setRecipeId(nextRecipeId);
    setError(null);
    setEnqueueInvocationId(null);
    announce('Recipe changed. Review the plan before running.');
  };

  const updateVariable = (id: string, value: string) => {
    setVariables((current) => ({ ...current, [id]: value }));
    setError(null);
    setEnqueueInvocationId(null);
  };

  const closeBlocked =
    projectAutomationCloseBlocked({
      aiPlanning,
      canaryRunning,
      intentPlanning,
      running,
      handoffReviewing,
      approving,
    }) || localCleanup.busy;
  const reserveApproval = useCallback((): boolean => {
    if (approvalReservation.current) return false;
    approvalReservation.current = true;
    setApproving(true);
    return true;
  }, []);
  const releaseApproval = useCallback(() => {
    approvalReservation.current = false;
    setApproving(false);
  }, []);
  const handleCanaryRunningChange = useCallback(
    (nextCanaryRunning: boolean) => {
      setCanaryRunning(nextCanaryRunning);
    },
    [],
  );

  const handleClose = () => {
    if (closeBlocked) return;
    requestDiscardBefore(onClose);
  };
  const requestDiscardBefore = useCallback((action: () => void): boolean => {
    if ((localCleanup.active && localCleanup.dirty) || intentLocalWork) {
      discardAction.current = action;
      discardCancel.current = null;
      setDiscardLocalCleanupOpen(true);
      return false;
    }
    action();
    return true;
  }, [intentLocalWork, localCleanup.active, localCleanup.dirty]);

  const returnToAiTreatment = () => {
    setStage('ai');
    announce(PROJECT_AUTOMATION_FULL_PROJECT_BACK_ANNOUNCEMENT);
  };
  const openFullProjectRequest = useCallback(
    (reason?: 'review-excluded-items') => {
      setStage('intent');
      if (reason === 'review-excluded-items') {
        setFocusIntentReviewLanesRequest((current) => current + 1);
        announce(
          'Review the excluded Project Intent items. The fresh AI Treatment review remains local and retained.',
        );
      }
    },
    [],
  );
  const reviewIntentTreatmentHandoff = useCallback(
    (canonicalText: string) => {
      if (
        running ||
        aiPlanning ||
        intentPlanning ||
        canaryRunning ||
        localCleanup.busy ||
        handoffReviewing ||
        activeIntentTreatmentHandoffId.current !== null
      ) {
        throw new Error('Project Intent treatment handoff is unavailable.');
      }
      const id = nextIntentTreatmentHandoffId.current + 1;
      nextIntentTreatmentHandoffId.current = id;
      activeIntentTreatmentHandoffId.current = id;
      setIntentTreatmentHandoffOutcome(null);
      setHandoffReviewing(true);
      setIntentTreatmentHandoff({ id, canonicalText });
      setStage('ai');
      announce(
        'Opening a fresh local AI Treatment review. Nothing was sent, run, approved, or queued.',
      );
    },
    [
      aiPlanning,
      canaryRunning,
      handoffReviewing,
      intentPlanning,
      localCleanup.busy,
      running,
    ],
  );
  const settleIntentTreatmentHandoff = useCallback(
    (id: number, outcome: 'applied' | 'kept' | 'unavailable' = 'applied') => {
      if (activeIntentTreatmentHandoffId.current !== id) return;
      activeIntentTreatmentHandoffId.current = null;
      setIntentTreatmentHandoff((current) =>
        current?.id === id ? null : current,
      );
      setHandoffReviewing(false);
      setIntentTreatmentHandoffOutcome(outcome);
      if (outcome === 'kept') {
        setStage('intent');
        announce(
          'Current AI Treatment review was kept. Project Intent handoff remains local and untransferred.',
        );
      } else if (outcome === 'unavailable') {
        setStage('intent');
        announce('Project Intent treatment import is unavailable.');
      } else {
        announce(
          'Fresh AI Treatment review opened locally. Nothing was sent, run, approved, or queued.',
        );
      }
    },
    [],
  );

  const startRun = async () => {
    if (!plan || running) return;
    if (!reserveApproval()) return;
    setRunning(true);
    setError(null);
    announce('Preparing the project automation run.');
    try {
      // Keep this guard in the click path as well as the provider: callers can
      // supply a custom submitter, but no UI mutation should begin without it.
      automationExecutionGate.assertAvailable();
      const invocationId =
        enqueueInvocationId ?? projectAutomationInvocationId();
      setEnqueueInvocationId(invocationId);
      const submitted = await onSubmit(
        projectAutomationSubmission(plan, invocationId),
      );
      setReceipt(submitted);
      setStage('queued');
      announce(
        submitted.status === 'deduped'
          ? `Matching project automation job is ${submitted.durableStatus}.`
          : 'Project automation job queued.',
      );
    } catch (submissionError) {
      const message =
        submissionError instanceof Error
          ? submissionError.message
          : 'Project automation could not be completed.';
      setError(message);
      announce('Project automation needs attention.');
    } finally {
      setRunning(false);
      releaseApproval();
    }
  };
  const run = () => {
    if ((localCleanup.active && localCleanup.dirty) || intentLocalWork) {
      discardAction.current = () => void startRun();
      discardCancel.current = null;
      setDiscardLocalCleanupOpen(true);
      return;
    }
    void startRun();
  };

  const startApproveAiTreatment = async (
    artifact: AiTreatmentPlanArtifact,
    canary: AiTreatmentCanaryResult,
    context: AiTreatmentApprovalContext,
    projectMissionScope?: ProjectMissionScopeV1,
  ): Promise<void> => {
    if (!project) throw new Error('This project is no longer available.');
    if (running)
      throw new Error('Another automation request is already being queued.');
    const approvedArtifact = reparseAiTreatmentApprovalArtifact(artifact);
    const treatmentErrors = validateAiTreatmentPlanForProject(
      project,
      approvedArtifact,
    );
    if (treatmentErrors.length) throw new Error(treatmentErrors.join(' '));
    const projectedRecipe =
      projectAutomationAiTreatmentRecipe(approvedArtifact);
    const validated = validateProjectAutomationPlan(
      project,
      projectedRecipe,
      {},
      approvedArtifact.selectedProjectRefIds,
    );
    if (!validated.plan) throw new Error(validated.errors.join(' '));
    if (!reserveApproval())
      throw new Error('Another automation request is already being queued.');
    setRecipeId(approvedArtifact.recipeSnapshot.id);
    setVariables({});
    setError(null);
    setRunning(true);
    try {
      automationExecutionGate.assertAvailable();
      const invocationId =
        enqueueInvocationId ?? projectAutomationInvocationId();
      setEnqueueInvocationId(invocationId);
      const canarySource = {
        documentRefId: canary.document.documentRefId,
        ...(canary.sourceWitness ? { witness: canary.sourceWitness } : {}),
      };
      const submitted = await onSubmit(
        projectAutomationAiTreatmentSubmission(
          validated.plan,
          invocationId,
          canarySource,
          approvedArtifact,
          context,
          projectMissionScope,
        ),
      );
      setReceipt(submitted);
      setStage('queued');
      announce(
        submitted.status === 'deduped'
          ? `Matching approved treatment job is ${submitted.durableStatus}.`
          : 'Approved AI treatment job queued.',
      );
    } finally {
      setRunning(false);
      releaseApproval();
    }
  };
  const approveAiTreatment = (
    artifact: AiTreatmentPlanArtifact,
    canary: AiTreatmentCanaryResult,
    context: AiTreatmentApprovalContext,
    projectMissionScope?: ProjectMissionScopeV1,
  ): Promise<void> => {
    if (!intentLocalWork && !(localCleanup.active && localCleanup.dirty))
      return startApproveAiTreatment(artifact, canary, context, projectMissionScope);
    return new Promise<void>((resolve, reject) => {
      discardAction.current = () => {
        void startApproveAiTreatment(artifact, canary, context, projectMissionScope)
          .then(resolve, reject);
      };
      discardCancel.current = resolve;
      setDiscardLocalCleanupOpen(true);
    });
  };

  const approveAdaptiveBatch = async (submission: ProjectAutomationSubmission): Promise<void> => {
    if (running || !approvalReservation.current) throw new Error('Another automation request is already being queued.');
    setRunning(true);
    setError(null);
    try {
      automationExecutionGate.assertAvailable();
      const submitted = await onSubmit(submission);
      setReceipt(submitted);
      setStage('queued');
      announce(submitted.status === 'deduped' ? `Matching Adaptive Batch Treatment is ${submitted.durableStatus}.` : 'Adaptive Batch Treatment queued.');
    } finally {
      setRunning(false);
      releaseApproval();
    }
  };

  const queuedReceiptPresentation = receipt
    ? projectAutomationQueuedReceiptPresentation(receipt)
    : null;

  return (
    <Dialog.Root
      onOpenChange={(open) => {
        if (!open) handleClose();
      }}
      open
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/55 data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out" />
        <Dialog.Content
          data-gimpshop-focus-layer="true"
          aria-busy={closeBlocked}
          aria-describedby="project-automation-description"
          className="fixed inset-0 z-50 flex h-[100dvh] w-full flex-col overflow-hidden border-border bg-panel text-primary shadow-2xl shadow-black/50 outline-none sm:inset-1/2 sm:h-[min(860px,calc(100dvh-48px))] sm:w-[min(980px,calc(100vw-48px))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded"
          data-automation-workspace-host="true"
          onEscapeKeyDown={(event) => {
            if (closeBlocked || (localCleanup.active && localCleanup.dirty)) {
              event.preventDefault();
              if (!closeBlocked) setDiscardLocalCleanupOpen(true);
            }
          }}
          onCloseAutoFocus={onCloseAutoFocus}
          onInteractOutside={(event) => {
            if (closeBlocked || (localCleanup.active && localCleanup.dirty)) {
              event.preventDefault();
              if (!closeBlocked) setDiscardLocalCleanupOpen(true);
            }
          }}
          onPointerDownOutside={(event) => {
            if (closeBlocked || (localCleanup.active && localCleanup.dirty)) {
              event.preventDefault();
              if (!closeBlocked) setDiscardLocalCleanupOpen(true);
            }
          }}
          ref={setContent}
          style={
            surfaceHeight === null
              ? undefined
              : {
                  height: `${surfaceHeight}px`,
                  maxHeight: `${surfaceHeight}px`,
                }
          }
        >
          <header className="sticky top-0 z-10 flex min-h-[56px] shrink-0 items-center justify-between border-b border-border bg-panel-raised px-4 sm:px-5">
            <div className="min-w-0 flex-1">
              <Dialog.Title className="truncate text-sm font-semibold">
                {entryCopy.title}
              </Dialog.Title>
              <Dialog.Description
                className="truncate text-[12px] leading-5 text-secondary"
                id="project-automation-description"
              >
                {localCleanup.active
                  ? localCleanup.remotePreviewSuggestionAvailable
                    ? `${storeProject ? storeProject.name : 'Project unavailable'} · Guided local region treatment review. Manual treatment and its reviewed result stay local. An optional exact preview and query may be sent only after separate consent; nothing is queued or batched.`
                    : `${storeProject ? storeProject.name : 'Project unavailable'} · Guided local region treatment review. A new PNG download may be requested; nothing is queued, batched, or sent to a provider.`
                  : stage === 'adaptive'
                    ? `${storeProject ? storeProject.name : 'Project unavailable'} · Local-only adaptive opacity canary review. Inspect one disposable copy, review its exact result, then explicitly queue new browser-download exports.`
                  : stage === 'queued' && receipt
                    ? `${storeProject ? storeProject.name : 'Project unavailable'} · Adaptive or Batch Treatment submitted. Jobs shows its durable local progress, verification, and export results.`
                  : stage === 'plan'
                    ? `${storeProject ? storeProject.name : 'Project unavailable'} · ${PROJECT_AUTOMATION_LOCAL_COPY.description}`
                  : stage === 'intent'
                    ? `${storeProject ? storeProject.name : 'Project unavailable'} · Planning-only review. Nothing is edited or queued here.`
                    : `${storeProject ? storeProject.name : 'Project unavailable'} · ${PROJECT_AUTOMATION_LOCAL_COPY.providerDescription}`}
              </Dialog.Description>
            </div>
            <button
              aria-label={entryCopy.closeLabel}
              aria-describedby={
                closeBlocked
                  ? 'project-automation-close-blocked-status'
                  : undefined
              }
              className="focus-ring inline-flex h-11 w-11 shrink-0 items-center justify-center rounded text-secondary transition-colors hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-45"
              disabled={closeBlocked}
              onClick={handleClose}
              type="button"
            >
              <X aria-hidden="true" className="h-5 w-5" />
            </button>
          </header>

          <div aria-live="polite" className="sr-only">
            {status.message ? (
              <span key={status.id}>{status.message}</span>
            ) : null}
          </div>

          {stage === 'queued' && receipt && queuedReceiptPresentation ? (
            <main className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
              <section
                className="mx-auto max-w-3xl space-y-5"
                aria-labelledby="project-automation-queued-title"
              >
                <div
                  className={`rounded border p-4 ${queuedReceiptToneClass(queuedReceiptPresentation.tone)}`}
                >
                  <div className="flex items-start gap-3">
                    {queuedReceiptPresentation.tone === 'neutral' ? (
                      <Info
                        aria-hidden="true"
                        className="mt-0.5 h-5 w-5 shrink-0 text-secondary"
                      />
                    ) : (
                      <CheckCircle2
                        aria-hidden="true"
                        className="mt-0.5 h-5 w-5 shrink-0 text-success"
                      />
                    )}
                    <div>
                      <h2
                        className="text-sm font-semibold outline-none"
                        id="project-automation-queued-title"
                        ref={queuedHeadingRef}
                        tabIndex={-1}
                      >
                        {queuedReceiptPresentation.title}
                      </h2>
                      <p className="mt-1 text-[12px] leading-5 text-secondary">
                        {queuedReceiptPresentation.body}
                      </p>
                    </div>
                  </div>
                </div>
                <AutomationCurrentRun jobId={receipt.jobId} />
                <section
                  className="rounded border border-border bg-input p-4"
                  aria-labelledby="project-automation-receipt-title"
                >
                  <h2
                    className="text-sm font-semibold"
                    id="project-automation-receipt-title"
                  >
                    What Happens Next
                  </h2>
                  <p className="mt-2 text-[12px] leading-5 text-secondary">
                    {queuedReceiptPresentation.next}
                  </p>
                  <details className="mt-3 text-[12px]">
                    <summary className="cursor-pointer text-secondary hover:text-primary">
                      Technical Details
                    </summary>
                    <dl className="mt-3 grid gap-2 sm:grid-cols-[120px_1fr]">
                      <dt className="text-muted">Job ID</dt>
                      <dd className="break-all text-secondary">
                        {receipt.jobId}
                      </dd>
                    </dl>
                    <p className="mt-2 text-[11px] leading-4 text-muted">
                      Internal dedupe and plan-correlation markers stay hidden.
                    </p>
                  </details>
                </section>
              </section>
            </main>
          ) : (stage === 'ai' || stage === 'intent') && project ? (
            <>
              <main
                className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6"
                ref={aiSurfaceRef}
                {...projectAutomationWorkspaceSurfaceProps(aiSurface)}
              >
                <div className="mx-auto max-w-3xl">
                  <AiTreatmentWorkspace
                    active={stage === 'ai'}
                    executionReady={execution.available}
                    executionReason={
                      execution.available
                        ? undefined
                        : AUTOMATION_EXECUTION_UNAVAILABLE_MESSAGE
                    }
                    initialAgentLocalRegionHandoff={
                      initialAgentLocalRegionHandoff
                    }
                    onApprove={approveAiTreatment}
                    onCanaryRunningChange={handleCanaryRunningChange}
                    onLocalCleanupStateChange={setLocalCleanup}
                    onPlanningChange={setAiPlanning}
                    onProjectIntentTreatmentHandoff={intentTreatmentHandoff}
                    onProjectIntentTreatmentHandoffSettled={
                      settleIntentTreatmentHandoff
                    }
                  onReturnToProject={handleClose}
                    onRunCanary={execution.available ? onRunCanary : undefined}
                    onUseFullProjectRequest={openFullProjectRequest}
                  onUseRecipe={() => requestDiscardBefore(() => setStage('plan'))}
                    project={project}
                  />
                </div>
              </main>
              <main
                className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6"
                ref={intentSurfaceRef}
                {...projectAutomationWorkspaceSurfaceProps(intentSurface)}
              >
                <div className="mx-auto max-w-3xl">
                  <FullProjectRequestWorkspace
                    active={stage === 'intent'}
                    focusReviewLanesRequest={focusIntentReviewLanesRequest}
                    onBack={returnToAiTreatment}
                    onPlanningChange={setIntentPlanning}
                    onLocalWorkChange={setIntentLocalWork}
                    onReviewInAiTreatment={reviewIntentTreatmentHandoff}
                    project={project}
                    reviewInAiTreatmentOutcome={intentTreatmentHandoffOutcome}
                  />
                </div>
              </main>
            </>
          ) : stage === 'adaptive' && project ? (
            <main className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
              <div className="mx-auto max-w-3xl">
                <button className="focus-ring mb-4 min-h-11 rounded border border-border px-3 text-[12px] hover:bg-hover disabled:opacity-45" disabled={canaryRunning || approving} onClick={() => setStage('plan')} type="button">Back to Recipe Plan</button>
                <AdaptiveBatchWorkspace onApprove={approveAdaptiveBatch} onApprovalCancelled={releaseApproval} onApprovalStart={reserveApproval} onBusyChange={setCanaryRunning} plan={plan} project={project} runtime={execution.available ? adaptiveRuntime : undefined} />
              </div>
            </main>
          ) : (
            <main className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
              <div className="mx-auto max-w-3xl space-y-6">
                <section aria-labelledby="project-automation-sources-title">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div>
                      <h2
                        className="text-sm font-semibold"
                        id="project-automation-sources-title"
                      >
                        1. Sources
                      </h2>
                      <p className="mt-1 text-[12px] text-secondary">
                        No source is opened or materialized during review.
                      </p>
                    </div>
                    {plan ? (
                      <span className="text-[11px] text-muted">
                        {plan.sourceCounts.readySnapshots} ready snapshots ·{' '}
                        {plan.sourceCounts.permissionCheck} permission checks ·{' '}
                        {plan.sourceCounts.unavailable} unavailable
                      </span>
                    ) : null}
                  </div>
                  <p className="mb-3 text-[12px] text-secondary" role="status">{PROJECT_AUTOMATION_SCOPE_COPY.scope(selectedPhotoIds.length, sourceSummary.length)}</p>
                  <p className="mb-3 text-[12px] text-secondary">{PROJECT_AUTOMATION_SCOPE_COPY.retained}</p>
                  <ul className="mt-3 max-h-40 overflow-y-auto divide-y divide-border rounded border border-border bg-input">
                    {sourceSummary.map((source) => (
                      <li
                        className="flex items-start justify-between gap-3 px-3 py-3"
                        key={source.refId}
                      >
                        <div className="min-w-0">
                          <p className="truncate text-[12px] font-medium">
                            {source.title}
                          </p>
                          <p className="mt-0.5 text-[11px] leading-4 text-muted">
                            {source.detail}
                          </p>
                        </div>
                        <span
                          className={
                            'shrink-0 rounded border px-2 py-1 text-[10px] font-medium ' +
                            sourceBadgeClass(source.status)
                          }
                        >
                          {sourceLabel(source.status)}
                        </span>
                      </li>
                    ))}
                    {sourceSummary.length === 0 ? (
                      <li className="px-3 py-4 text-[12px] text-muted">
                        This project has no document references yet.
                      </li>
                    ) : null}
                  </ul>
                </section>

                <section aria-labelledby="project-automation-recipe-title">
                  <h2
                    className="text-sm font-semibold"
                    id="project-automation-recipe-title"
                  >
                    2. Recipe
                  </h2>
                  <label
                    className="mt-3 block text-[12px] text-secondary"
                    htmlFor="project-automation-recipe"
                  >
                    Choose a recipe
                  </label>
                  <select
                    className="focus-ring mt-1 h-11 w-full rounded border border-border bg-input px-3 text-[13px] text-primary outline-none transition-colors focus:border-accent"
                    id="project-automation-recipe"
                    onChange={(event) => selectRecipe(event.target.value)}
                    value={selectedRecipe?.id ?? ''}
                  >
                    {recipes.map((recipe) => (
                      <option key={recipe.id} value={recipe.id}>
                        {recipe.name} — {recipe.description}
                      </option>
                    ))}
                  </select>
                  {selectedRecipe ? (
                    <p className="mt-2 text-[11px] text-muted">
                      {selectedRecipe.tags.join(' · ')}
                    </p>
                  ) : (
                    <p className="mt-2 text-[12px] text-secondary">
                      No automation recipes are available.
                    </p>
                  )}
                </section>

                {selectedRecipe?.parameters?.length ? (
                  <section aria-labelledby="project-automation-variables-title">
                    <h2
                      className="text-sm font-semibold"
                      id="project-automation-variables-title"
                    >
                      3. Variables
                    </h2>
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      {selectedRecipe.parameters.map((parameter) => (
                        <label
                          className="block"
                          htmlFor={
                            'project-automation-variable-' + parameter.id
                          }
                          key={parameter.id}
                        >
                          <span className="text-[12px] text-secondary">
                            {parameter.label}
                            {parameter.required ? (
                              <span className="text-primary"> *</span>
                            ) : null}
                          </span>
                          <input
                            aria-describedby={
                              parameter.description
                                ? 'project-automation-variable-description-' +
                                  parameter.id
                                : undefined
                            }
                            aria-invalid={
                              parameter.required &&
                              (variables[parameter.id] ?? '').trim().length ===
                                0
                            }
                            className="focus-ring mt-1 h-11 w-full rounded border border-border bg-input px-3 text-[13px] text-primary outline-none transition-colors placeholder:text-muted focus:border-accent"
                            id={'project-automation-variable-' + parameter.id}
                            onChange={(event) =>
                              updateVariable(parameter.id, event.target.value)
                            }
                            placeholder={
                              parameter.description ?? 'Enter a value'
                            }
                            required={parameter.required}
                            value={variables[parameter.id] ?? ''}
                          />
                          {parameter.description ? (
                            <span
                              className="mt-1 block text-[11px] leading-4 text-muted"
                              id={
                                'project-automation-variable-description-' +
                                parameter.id
                              }
                            >
                              {parameter.description}
                            </span>
                          ) : null}
                        </label>
                      ))}
                    </div>
                  </section>
                ) : null}

                <section
                  className="rounded border border-border bg-panel-raised p-4"
                  aria-labelledby="project-automation-review-title"
                >
                  <h2
                    className="text-sm font-semibold"
                    id="project-automation-review-title"
                  >
                    {reviewStageNumber}. Review Plan
                  </h2>
                  {plan ? (
                    <>
                      <div className="mt-3 grid grid-cols-2 gap-3 text-[12px] sm:grid-cols-4">
                        <span>
                          <b className="block text-base text-primary">
                            {plan.sourceCounts.readySnapshots +
                              plan.sourceCounts.permissionCheck}
                          </b>
                          <span className="text-muted">potential inputs</span>
                        </span>
                        <span>
                          <b className="block text-base text-primary">
                            {plan.stats.totalStepCount}
                          </b>
                          <span className="text-muted">steps per source</span>
                        </span>
                        <span>
                          <b className="block text-base text-primary">
                            {plan.stats.exportStepCount}
                          </b>
                          <span className="text-muted">exports per source</span>
                        </span>
                        <span>
                          <b className="block text-base text-primary">
                            {plan.stats.noteCount}
                          </b>
                          <span className="text-muted">operator notes</span>
                        </span>
                      </div>
                      <ol className="mt-4 divide-y divide-border rounded border border-border bg-input">
                        {plan.reviewedSteps.map((step) => (
                          <li
                            className="px-3 py-2.5 text-[12px]"
                            key={step.index}
                          >
                            <span className="mr-2 text-muted">
                              {step.index}.
                            </span>
                            <span className="text-primary">{step.label}</span>
                            {step.detail ? (
                              <p className="mt-1 pl-5 text-[11px] leading-4 text-secondary">
                                {step.detail}
                              </p>
                            ) : null}
                          </li>
                        ))}
                      </ol>
                    </>
                  ) : (
                    <div className="mt-3 space-y-1 text-[12px] text-primary">
                      {planValidation.errors.map((validationError) => (
                        <p key={validationError}>{validationError}</p>
                      ))}
                    </div>
                  )}
                </section>
                {error ? (
                  <p
                    className="rounded border border-danger bg-panel p-3 text-[12px] text-primary"
                    role="alert"
                  >
                    {error}
                  </p>
                ) : null}
              </div>
            </main>
          )}

          <footer className="sticky bottom-0 flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border bg-panel-raised px-4 py-3 sm:px-5">
            <span
              className="text-[11px] text-muted"
              id="project-automation-close-blocked-status"
            >
              {localCleanup.active
                ? localCleanup.remoteSuggestionBusy
                  ? 'The exact preview and query were sent or may have been sent. Keep this workspace open; cancelling cannot retract content.'
                  : localCleanup.busy
                    ? 'Local region treatment is preparing a reviewed result. Keep this workspace open.'
                    : localCleanup.dirty
                      ? 'Local region treatment has unexported regions, proposals, or a reviewed result. Closing requires confirmation.'
                      : localCleanup.remotePreviewSuggestionAvailable
                        ? 'Manual treatment and its reviewed result stay local. An optional exact preview and query require separate consent; nothing is queued or batched.'
                        : 'Local region treatment stays on this device; no provider request or canary is involved.'
                : aiPlanning || intentPlanning
                  ? 'Planning is active. Use the visible cancel action before leaving; content already sent cannot be retracted.'
                : approving || running
                    ? 'Do not close this workspace while enqueueing.'
                    : canaryRunning
                      ? 'Wait for the disposable canary to finish before closing this workspace.'
                  : stage === 'adaptive'
                    ? `${storeProject ? storeProject.name : 'Project unavailable'} · Review a local-only adaptive opacity canary, then explicitly queue new browser-download exports.`
                  : stage === 'intent'
                        ? 'Planning-only review. Nothing is queued or edited in this stage.'
                        : stage === 'queued'
                          ? 'The durable job continues after this workspace closes.'
                          : stage === 'ai'
                            ? 'One disposable canary is required before an AI treatment can run.'
                            : plan
                              ? 'Queue this exact project snapshot.'
                              : (planValidation.errors[0] ??
                                'Review the project before queueing.')}
            </span>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                aria-describedby={
                  closeBlocked
                    ? 'project-automation-close-blocked-status'
                    : undefined
                }
                className="focus-ring inline-flex h-11 items-center justify-center rounded border border-border px-4 text-[12px] transition-colors hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                disabled={closeBlocked}
                onClick={handleClose}
                type="button"
              >
                Close
              </button>
              {stage === 'plan' ? <button className="focus-ring inline-flex h-11 items-center justify-center rounded border border-border px-4 text-[12px] hover:bg-hover" onClick={() => setStage('ai')} type="button">{PROJECT_AUTOMATION_LOCAL_COPY.providerPlanning}</button> : null}
              {stage === 'plan' ? (
                <button className="focus-ring inline-flex h-11 items-center justify-center rounded border border-accent-muted px-4 text-[12px] text-primary transition-colors hover:bg-accent-surface" onClick={() => setStage('adaptive')} type="button">Adaptive Batch Treatment…</button>
              ) : null}
              {stage === 'plan' ? (
                <button
                  aria-describedby={
                    !plan || !execution.available
                      ? 'project-automation-disabled-reason'
                      : undefined
                  }
                  className="focus-ring inline-flex h-11 items-center justify-center gap-2 rounded bg-action ring-1 ring-inset ring-action-border px-4 text-[12px] font-medium text-white transition-colors hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-45"
                  disabled={!plan || !execution.available || running}
                  onClick={() => void run()}
                  ref={runButtonRef}
                  type="button"
                >
                  {running ? (
                    <Loader2
                      aria-hidden="true"
                      className="h-4 w-4 animate-spin"
                    />
                  ) : (
                    <Play aria-hidden="true" className="h-4 w-4" />
                  )}
                  {running ? 'Queueing…' : 'Queue Automation'}
                </button>
              ) : stage === 'queued' ? (
                <>
                  <button
                    className="focus-ring inline-flex h-11 items-center justify-center gap-2 rounded border border-border px-4 text-[12px] transition-colors hover:bg-hover"
                    onClick={() => {
                      setStage('plan');
                      setReceipt(null);
                      setEnqueueInvocationId(null);
                    }}
                    type="button"
                  >
                    <Sparkles aria-hidden="true" className="h-4 w-4" />
                    {PROJECT_AUTOMATION_LOCAL_COPY.another}
                  </button>
                  {onOpenJobs ? (
                    <button
                      className="focus-ring inline-flex h-11 items-center justify-center rounded bg-action ring-1 ring-inset ring-action-border px-4 text-[12px] font-medium text-white transition-colors hover:bg-action-hover"
                      onClick={onOpenJobs}
                      type="button"
                    >
                      View Jobs
                    </button>
                  ) : null}
                </>
              ) : null}
            </div>
          </footer>
          {stage === 'plan' && (!plan || !execution.available) ? (
            <p
              className={
                execution.available
                  ? 'sr-only'
                  : 'mt-3 rounded border border-warn-border bg-warn-surface p-3 text-[12px] leading-5 text-primary'
              }
              id="project-automation-disabled-reason"
            >
              {execution.available
                ? (planValidation.errors[0] ??
                  'Complete the required fields before queueing automation.')
                : AUTOMATION_EXECUTION_UNAVAILABLE_MESSAGE}
            </p>
          ) : null}
          <ConfirmDialog
            body={projectAutomationDiscardLocalWorkCopy({ intent: intentLocalWork, localCleanup: localCleanup.active && localCleanup.dirty }).body}
            cancelLabel="Keep Editing"
            confirmLabel={projectAutomationDiscardLocalWorkCopy({ intent: intentLocalWork, localCleanup: localCleanup.active && localCleanup.dirty }).confirmLabel}
            onConfirm={() => { const action = discardAction.current ?? onClose; discardAction.current = null; discardCancel.current = null; action(); }}
            onOpenChange={(open) => {
              setDiscardLocalCleanupOpen(open);
              if (!open) {
                const cancel = discardCancel.current;
                discardAction.current = null;
                discardCancel.current = null;
                cancel?.();
              }
            }}
            open={discardLocalCleanupOpen}
            title={projectAutomationDiscardLocalWorkCopy({ intent: intentLocalWork, localCleanup: localCleanup.active && localCleanup.dirty }).title}
          />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
