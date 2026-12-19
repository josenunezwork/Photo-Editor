import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from 'react';

import { Select } from '@/ui/primitives/Select';
import { DIALOG_ACTION_HEIGHT_CLASS } from '@/ui/primitives/dialogLayout';
import { DialogIconTile } from '@/ui/primitives/dialogParts';
import * as Dialog from '@radix-ui/react-dialog';
import { CheckCircle2, Info, Play, Sparkles, X } from 'lucide-react';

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
import { automationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { AUTOMATION_EXECUTION_UNAVAILABLE_MESSAGE } from '@/lib/automation/recipe/status';
import { AutomationCurrentRun } from '@/ui/automation/jobs/AutomationCurrentRun';
import {
  projectAutomationDefaultVariables,
  projectAutomationInvocationId,
  projectAutomationSubmission,
  summarizeProjectAutomationSources,
  validateProjectAutomationPlan,
  type ProjectAutomationJobReceipt,
  type ProjectAutomationSubmission,
} from './projectAutomationModel';
import { EnergyMark } from '@/ui/primitives/energyEdge';
import { energyView } from '@/ui/primitives/energy';

const SPIN_WORKING = energyView('working');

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
}

interface ProjectAutomationQueuedReceiptPresentation {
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
      body: PROJECT_AUTOMATION_LOCAL_COPY.submitted,
      next: PROJECT_AUTOMATION_LOCAL_COPY.next,
      title: PROJECT_AUTOMATION_LOCAL_COPY.queued,
      tone: 'positive',
    });
  }

  const statusLabel =
    receipt.durableStatus[0]!.toUpperCase() + receipt.durableStatus.slice(1);
  return Object.freeze({
    body: PROJECT_AUTOMATION_LOCAL_COPY.existingStatus(statusLabel),
    next: PROJECT_AUTOMATION_LOCAL_COPY.next,
    title: PROJECT_AUTOMATION_LOCAL_COPY.existing,
    tone: 'neutral',
  });
}

function queuedReceiptToneClass(
  tone: ProjectAutomationQueuedReceiptPresentation['tone'],
): string {
  if (tone === 'neutral') return 'bg-elevated';
  return 'bg-success-surface';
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
  if (status === 'skipped') return 'bg-danger-surface text-primary';
  if (status === 'verification-needed')
    return 'bg-warn-surface text-primary';
  return 'bg-success-surface text-primary';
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
  onSubmit,
}: ProjectAutomationWorkspaceProps) {
  const [selectedPhotoIds] = useState(() => projectPhotoSelection(projectId));
  const storeProject = useLibraryStore(
    (state) =>
      state.projects.find((candidate) => candidate.id === projectId) ?? null,
  );
  const execution = automationExecutionGate.getCapability();
  const [recipes, setRecipes] = useState<AutomationRecipe[]>(() => [
    ...BUILT_IN_AUTOMATION_RECIPES,
    ...loadCustomAutomationRecipes(),
  ]);
  const [recipeId, setRecipeId] = useState(() => recipes[0]?.id ?? '');
  const [variables, setVariables] = useState<Record<string, string>>({});
  const [receipt, setReceipt] = useState<ProjectAutomationJobReceipt | null>(
    null,
  );
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Retained after an enqueue error so retrying is idempotent. */
  const [enqueueInvocationId, setEnqueueInvocationId] = useState<string | null>(
    null,
  );
  const [status, setStatus] = useState(() => ({
    id: 0,
    message: PROJECT_AUTOMATION_LOCAL_COPY.opening,
  }));
  const statusTimer = useRef<number | null>(null);
  const announcementId = useRef(0);
  const enqueueInFlight = useRef(false);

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
  const queuedHeadingRef = useRef<HTMLHeadingElement>(null);
  const [contentNode, setContentNode] = useState<HTMLDivElement | null>(null);
  const [surfaceHeight, setSurfaceHeight] = useState<number | null>(null);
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
    if (receipt) queuedHeadingRef.current?.focus();
  }, [receipt]);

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
    // repeated message is announced even when its text has not changed.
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

  const handleClose = () => {
    if (!enqueueInFlight.current) onClose();
  };

  const startRun = async () => {
    if (!plan || enqueueInFlight.current) return;
    enqueueInFlight.current = true;
    setRunning(true);
    setError(null);
    announce(PROJECT_AUTOMATION_LOCAL_COPY.preparing);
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
      announce(
        submitted.status === 'deduped'
          ? PROJECT_AUTOMATION_LOCAL_COPY.matchingStatus(submitted.durableStatus)
          : PROJECT_AUTOMATION_LOCAL_COPY.queuedAnnouncement,
      );
    } catch (submissionError) {
      const message =
        submissionError instanceof Error
          ? submissionError.message
          : PROJECT_AUTOMATION_LOCAL_COPY.failed;
      setError(message);
      announce(PROJECT_AUTOMATION_LOCAL_COPY.needsAttention);
    } finally {
      setRunning(false);
      enqueueInFlight.current = false;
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
          aria-busy={running}
          aria-describedby="project-automation-description"
          className="fixed inset-0 z-50 flex h-[100dvh] w-full flex-col overflow-hidden border-border bg-panel text-primary shadow-2xl shadow-black/50 outline-none sm:inset-auto sm:left-1/2 sm:top-1/2 sm:h-auto sm:max-h-[min(860px,calc(100dvh-48px))] sm:w-[min(980px,calc(100vw-48px))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded"
          data-automation-workspace-host="true"
          onEscapeKeyDown={(event) => {
            if (enqueueInFlight.current) event.preventDefault();
          }}
          onCloseAutoFocus={onCloseAutoFocus}
          onInteractOutside={(event) => {
            if (enqueueInFlight.current) event.preventDefault();
          }}
          ref={setContentNode}
          style={
            surfaceHeight === null
              ? undefined
              : {
                  height: `${surfaceHeight}px`,
                  maxHeight: `${surfaceHeight}px`,
                }
          }
        >
          <header className="sticky top-0 z-10 flex min-h-[56px] shrink-0 items-center justify-between border-b border-hairline bg-elevated px-4 sm:px-5">
            <DialogIconTile icon={Sparkles} tone="tool" />
            <div className="ml-3 min-w-0 flex-1">
              <Dialog.Title className="truncate text-sm font-semibold">
                {PROJECT_AUTOMATION_LOCAL_COPY.title}
              </Dialog.Title>
              <Dialog.Description
                className="truncate text-[12px] leading-5 text-secondary"
                id="project-automation-description"
              >
                {storeProject?.name ?? PROJECT_AUTOMATION_LOCAL_COPY.projectUnavailable}
                {' · '}
                {receipt ? PROJECT_AUTOMATION_LOCAL_COPY.queuedDescription : PROJECT_AUTOMATION_LOCAL_COPY.description}
              </Dialog.Description>
            </div>
            <button
              aria-label={PROJECT_AUTOMATION_LOCAL_COPY.close}
              aria-describedby={
                running
                  ? 'project-automation-close-blocked-status'
                  : undefined
              }
              className={`focus-ring inline-flex ${DIALOG_ACTION_HEIGHT_CLASS} min-w-8 shrink-0 items-center justify-center rounded bg-control-fill px-2 text-secondary transition-colors hover:bg-control-fill-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-45 aria-disabled:cursor-not-allowed aria-disabled:opacity-45`}
              aria-disabled={running || undefined}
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

          {receipt && queuedReceiptPresentation ? (
            <main className="min-h-0 flex-auto overflow-y-auto p-4 sm:p-6">
              <section
                className="mx-auto max-w-3xl space-y-5"
                aria-labelledby="project-automation-queued-title"
              >
                <div
                  className={`rounded-floating p-4 ${queuedReceiptToneClass(queuedReceiptPresentation.tone)}`}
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
                  className="rounded-floating bg-control-fill p-4"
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
                    <summary className="focus-ring cursor-pointer rounded text-secondary hover:text-primary">
                      Technical Details
                    </summary>
                    <dl className="mt-3 grid gap-2 sm:grid-cols-[120px_1fr]">
                      <dt className="text-muted">Activity ID</dt>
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
          ) : (
            <main className="min-h-0 flex-auto overflow-y-auto p-4 sm:p-6">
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
                        Nothing is opened or changed until you queue the recipe.
                      </p>
                    </div>
                    {plan && (plan.sourceCounts.readySnapshots + plan.sourceCounts.permissionCheck + plan.sourceCounts.unavailable) > 0 ? (
                      <span className="text-[11px] text-muted">
                        {[
                          [plan.sourceCounts.readySnapshots, 'ready snapshots'],
                          [plan.sourceCounts.permissionCheck, 'permission checks'],
                          [plan.sourceCounts.unavailable, 'unavailable'],
                        ]
                          .filter(([count]) => (count as number) > 0)
                          .map(([count, label]) => `${count} ${label}`)
                          .join(' · ')}
                      </span>
                    ) : null}
                  </div>
                  <p className="mb-3 text-[12px] text-secondary" role="status">{PROJECT_AUTOMATION_SCOPE_COPY.scope(selectedPhotoIds.length, sourceSummary.length)}</p>
                  <p className="mb-3 text-[12px] text-secondary">{PROJECT_AUTOMATION_SCOPE_COPY.retained}</p>
                  <ul className="mt-3 max-h-40 overflow-y-auto divide-y divide-hairline rounded-floating bg-control-fill">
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
                            'shrink-0 rounded px-2 py-1 text-[10px] font-medium ' +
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
                  <div className="mt-3 block text-[12px] text-secondary">Choose a recipe</div>
                  <Select
                    className={`mt-1 ${DIALOG_ACTION_HEIGHT_CLASS} w-full`}
                    label="Choose a recipe"
                    onChange={(next) => selectRecipe(next)}
                    options={recipes.map((recipe) => ({ value: recipe.id, label: `${recipe.name} — ${recipe.description}` }))}
                    value={selectedRecipe?.id ?? ''}
                  />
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
                            className={`focus-ring mt-1 ${DIALOG_ACTION_HEIGHT_CLASS} w-full rounded bg-control-fill px-3 text-[13px] text-primary outline-none transition-colors placeholder:text-muted hover:bg-control-fill-hover`}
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
                        {plan.stats.noteCount > 0 ? (
                          <span>
                            <b className="block text-base text-primary">
                              {plan.stats.noteCount}
                            </b>
                            <span className="text-muted">operator notes</span>
                          </span>
                        ) : null}
                      </div>
                      <ol className="mt-4 divide-y divide-hairline rounded-floating bg-control-fill">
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
                    className="rounded-floating bg-danger-surface-strong p-3 text-[12px] text-primary"
                    role="alert"
                  >
                    {error}
                  </p>
                ) : null}
              </div>
            </main>
          )}

          <footer className="sticky bottom-0 flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-hairline bg-elevated px-4 py-3 sm:px-5">
            <span
              className="text-[11px] text-muted"
              id="project-automation-close-blocked-status"
            >
              {running
                ? PROJECT_AUTOMATION_LOCAL_COPY.queueingStatus
                : receipt
                  ? PROJECT_AUTOMATION_LOCAL_COPY.queuedStatus
                  : planValidation.errors[0]}
            </span>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                aria-describedby={
                  running
                    ? 'project-automation-close-blocked-status'
                    : undefined
                }
                className={`focus-ring inline-flex ${DIALOG_ACTION_HEIGHT_CLASS} items-center justify-center rounded bg-control-fill px-4 text-[12px] font-medium text-primary transition-colors hover:bg-control-fill-hover disabled:cursor-not-allowed disabled:opacity-45 aria-disabled:cursor-not-allowed aria-disabled:opacity-45`}
                aria-disabled={running || undefined}
                onClick={handleClose}
                type="button"
              >
                Close
              </button>
              {!receipt ? (
                <button
                  aria-describedby={
                    !plan || !execution.available
                      ? 'project-automation-disabled-reason'
                      : undefined
                  }
                  className={`focus-ring inline-flex ${DIALOG_ACTION_HEIGHT_CLASS} items-center justify-center gap-2 rounded bg-action ring-1 ring-inset ring-action-border px-4 text-[12px] font-medium text-on-action transition-colors hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-45 aria-disabled:cursor-not-allowed aria-disabled:opacity-45`}
                  disabled={!plan || !execution.available}
                  aria-disabled={running || undefined}
                  onClick={() => void startRun()}
                  type="button"
                >
                  {running ? (
                    <span aria-hidden="true" className="inline-flex shrink-0"><EnergyMark view={SPIN_WORKING} ask={false} /></span>
                  ) : (
                    <Play aria-hidden="true" className="h-4 w-4" />
                  )}
                  {running ? PROJECT_AUTOMATION_LOCAL_COPY.queueing : PROJECT_AUTOMATION_LOCAL_COPY.queue}
                </button>
              ) : (
                <>
                  <button
                    className={`focus-ring inline-flex ${DIALOG_ACTION_HEIGHT_CLASS} gap-2 items-center justify-center rounded bg-control-fill px-4 text-[12px] font-medium text-primary transition-colors hover:bg-control-fill-hover`}
                    onClick={() => {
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
                      className={`focus-ring inline-flex ${DIALOG_ACTION_HEIGHT_CLASS} items-center justify-center rounded bg-action ring-1 ring-inset ring-action-border px-4 text-[12px] font-medium text-on-action transition-colors hover:bg-action-hover`}
                      onClick={onOpenJobs}
                      type="button"
                    >
                      {PROJECT_AUTOMATION_LOCAL_COPY.viewActivity}
                    </button>
                  ) : null}
                </>
              )}
            </div>
          </footer>
          {!receipt && (!plan || !execution.available) ? (
            <p
              className={
                execution.available
                  ? 'sr-only'
                  : 'mt-3 rounded-floating bg-warn-surface p-3 text-[12px] leading-5 text-primary'
              }
              id="project-automation-disabled-reason"
            >
              {execution.available
                ? (planValidation.errors[0] ??
                  PROJECT_AUTOMATION_LOCAL_COPY.incomplete)
                : AUTOMATION_EXECUTION_UNAVAILABLE_MESSAGE}
            </p>
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
