import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from 'react';

import { Select } from '@/ui/primitives/Select';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS, DIALOG_OVERLAY_CLASS } from '@/ui/primitives/dialogLayout';
import { pressDialogActionFromChoice } from '@/ui/primitives/dialogChoiceEnter';
import { DialogIconTile } from '@/ui/primitives/dialogParts';
import { Checkbox } from '@/ui/primitives/Checkbox';
import * as Dialog from '@radix-ui/react-dialog';
import { CheckCircle2, Info, ListChecks, Play, X } from 'lucide-react';

import {
  BUILT_IN_AUTOMATION_RECIPES,
  CUSTOM_AUTOMATION_RECIPES_CHANGED_EVENT,
  loadCustomAutomationRecipes,
  type AutomationRecipe,
} from '@/lib/automation/recipe/recipes';
import { HISTORY_RECIPE_DEFAULT_DESCRIPTION } from '@/lib/automation/recipe/historyRecipeRecorder';
import { projectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { projectAutomationSelection } from './projectAutomationSelection';
import { clearRecordedStepsSource, recordedStepsSource } from './recordedStepsSource';
import { PROJECT_AUTOMATION_APPLY_COPY, PROJECT_AUTOMATION_LOCAL_COPY, PROJECT_AUTOMATION_SCOPE_COPY } from './projectAutomationWorkspaceCopy';
import { useLibraryStore } from '@/state/libraryStore';
import { automationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { AUTOMATION_EXECUTION_UNAVAILABLE_MESSAGE } from '@/lib/automation/recipe/status';
import { AutomationCurrentRun } from '@/ui/automation/jobs/AutomationCurrentRun';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import {
  projectAutomationDefaultVariables,
  projectAutomationInvocationId,
  projectAutomationReviewedSteps,
  projectAutomationSubmission,
  summarizeProjectAutomationSources,
  validateProjectAutomationPlan,
  type ProjectAutomationJobReceipt,
  type ProjectAutomationSourceSummary,
  type ProjectAutomationSubmission,
} from './projectAutomationModel';
import { EnergyMark } from '@/ui/primitives/energyMark';
import { energyView } from '@/ui/primitives/energy';
import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';

const SPIN_WORKING = energyView('working');

const AutomationSourceRow = memo(function AutomationSourceRow({
  refId,
  title,
  thumbnail,
  checked,
  disabled,
  note,
  onToggle,
}: {
  readonly refId: string;
  readonly title: string;
  readonly thumbnail: string | null | undefined;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly note: string | null;
  readonly onToggle: (refId: string, checked: boolean) => void;
}) {
  return (
    <li className="py-1">
      <Checkbox
        aria-describedby={note === null ? undefined : `project-automation-photo-${refId}`}
        checked={checked}
        className="w-full"
        disabled={disabled}
        label={(
          <span className="flex min-w-0 items-center gap-2">
            <span className="h-10 w-10 shrink-0 overflow-hidden rounded-[4px] bg-control-fill">
              <LibraryThumbnailImage alt="" className="h-full w-full object-contain" decoding="async" fallback={null} value={thumbnail} />
            </span>
            <span className="min-w-0 truncate" title={title}>{title}</span>
          </span>
        )}
        onChange={(event) => onToggle(refId, event.target.checked)}
        rowClassName="min-h-8 min-w-0 [@media(pointer:coarse)]:min-h-11"
      />
      {note === null ? null : (
        <p className="pb-1 pl-6 text-[11px] leading-4 text-secondary" id={`project-automation-photo-${refId}`}>
          {note}
        </p>
      )}
    </li>
  );
});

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

const QUIET_ACTION_CLASS = 'btn btn-ghost focus-ring mo-press inline-flex h-8 items-center rounded px-2 text-[12px] text-secondary font-medium transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary';

interface ProjectAutomationQueuedReceiptPresentation {
  readonly body: string;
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
      title: PROJECT_AUTOMATION_LOCAL_COPY.queued,
      tone: 'positive',
    });
  }

  const statusLabel =
    receipt.durableStatus[0]!.toUpperCase() + receipt.durableStatus.slice(1);
  return Object.freeze({
    body: PROJECT_AUTOMATION_LOCAL_COPY.existingStatus(statusLabel),
    title: PROJECT_AUTOMATION_LOCAL_COPY.existing,
    tone: 'neutral',
  });
}

function queuedReceiptToneClass(
  tone: ProjectAutomationQueuedReceiptPresentation['tone'],
): string {
  if (tone === 'neutral') return 'bg-elevated';
  return 'bg-control-fill';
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

/** The person's own saved steps, newest first, then the built-in ones. */
function loadStepChoices(): { readonly own: readonly AutomationRecipe[]; readonly builtIn: readonly AutomationRecipe[] } {
  return { own: loadCustomAutomationRecipes().reverse(), builtIn: BUILT_IN_AUTOMATION_RECIPES };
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
  const [choices, setChoices] = useState(loadStepChoices);
  const recipes = useMemo(() => [...choices.own, ...choices.builtIn], [choices]);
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

  /** The photos listed: the project's selection when it opened, or every photo. */
  const [scopeIds, setScopeIds] = useState(selectedPhotoIds);
  /** `null` until the person ticks or unticks a photo; then exactly the photos they left ticked. */
  const [pickedIds, setPickedIds] = useState<readonly string[] | null>(null);
  const sources = useMemo(() => {
    if (!storeProject) return [];
    const scope = new Set(projectAutomationSelection(storeProject, scopeIds));
    return summarizeProjectAutomationSources(storeProject.documents.filter(ref => scope.has(ref.id)));
  }, [storeProject, scopeIds]);
  const thumbnailById = useMemo(() => new Map(storeProject?.documents.map(ref => [ref.id, ref.thumbnail])), [storeProject]);
  const usableIds = useMemo(() => sources.filter(source => source.status !== 'skipped').map(source => source.refId), [sources]);
  const [recordedOnId] = useState(() => recordedStepsSource(projectId));
  useEffect(() => clearRecordedStepsSource(), []);
  const chosenIds = useMemo(() => {
    if (!storeProject) return [];
    if (pickedIds !== null) {
      const pickedSet = new Set(pickedIds);
      return usableIds.filter(id => pickedSet.has(id));
    }
    // A stale selection keeps its missing ids, so the plan refuses instead of running on fewer photos unasked.
    const scope = projectAutomationSelection(storeProject, scopeIds);
    const unusable = new Set(sources.filter(source => source.status === 'skipped').map(source => source.refId));
    const usable = scope.filter(id => !unusable.has(id));
    return usable.length > 0 ? usable.filter(id => id !== recordedOnId) : scope;
  }, [storeProject, pickedIds, usableIds, scopeIds, sources, recordedOnId]);
  const chosen = useMemo(() => {
    const usableSet = new Set(usableIds);
    return new Set(chosenIds.filter(id => usableSet.has(id)));
  }, [chosenIds, usableIds]);
  const chosenRef = useRef(chosen);
  chosenRef.current = chosen;
  const usableIdsRef = useRef(usableIds);
  usableIdsRef.current = usableIds;

  const planValidation = useMemo(() => {
    if (!storeProject) return { errors: [PROJECT_AUTOMATION_LOCAL_COPY.projectGone], plan: null };
    if (storeProject.documents.length === 0) return { errors: [PROJECT_AUTOMATION_LOCAL_COPY.noPhotos], plan: null };
    const missing = selectedRecipe?.parameters?.find(parameter => parameter.required && (variables[parameter.id] ?? '').trim() === '');
    if (missing) return { errors: [PROJECT_AUTOMATION_APPLY_COPY.missingValue(missing.label)], plan: null };
    // Planning reads no thumbnails, so it works from the project as read.
    return validateProjectAutomationPlan(storeProject, selectedRecipe, variables, chosenIds);
  }, [storeProject, selectedRecipe, variables, chosenIds]);
  const plan = planValidation.plan;
  const reviewedSteps = plan?.reviewedSteps ?? (selectedRecipe ? projectAutomationReviewedSteps(selectedRecipe) : []);
  const downloads = selectedRecipe?.steps.filter(step => step.type === 'export').length ?? 0;
  const queuedHeadingRef = useRef<HTMLHeadingElement>(null);
  const stepsRef = useRef<HTMLElement>(null);
  const photosHeadingRef = useRef<HTMLHeadingElement>(null);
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
    const refresh = () => setChoices(loadStepChoices());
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
    announce(PROJECT_AUTOMATION_LOCAL_COPY.stepsChanged);
  };

  const pickPhotos = useCallback((ids: readonly string[] | null) => {
    if (enqueueInFlight.current) return;
    setPickedIds(ids);
    setError(null);
    setEnqueueInvocationId(null);
  }, []);

  const toggleSourcePhoto = useCallback((refId: string, checked: boolean) => {
    const current = chosenRef.current;
    pickPhotos(checked
      ? usableIdsRef.current.filter((id) => id === refId || current.has(id))
      : usableIdsRef.current.filter((id) => id !== refId && current.has(id)));
  }, [pickPhotos]);

  const showAllPhotos = () => {
    if (enqueueInFlight.current) return;
    setScopeIds([]);
    pickPhotos(null);
    // The button leaves with the narrower list it belonged to.
    photosHeadingRef.current?.focus();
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
  const noteFor = (source: ProjectAutomationSourceSummary): string | null => source.status !== 'ready' ? source.detail
    : source.refId === recordedOnId ? PROJECT_AUTOMATION_APPLY_COPY.recordedHere : null;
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
        <Dialog.Overlay className={DIALOG_OVERLAY_CLASS} />
        <Dialog.Content
          data-gimpshop-focus-layer="true"
          aria-busy={running}
          aria-describedby="project-automation-description"
          className="fixed inset-0 z-dialog flex h-[100dvh] w-full flex-col overflow-hidden border-border bg-panel text-primary shadow-dialog outline-none sm:inset-auto sm:left-1/2 sm:top-1/2 sm:h-auto sm:max-h-[min(860px,calc(100dvh-48px))] sm:w-[min(980px,calc(100vw-48px))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded"
          data-automation-workspace-host="true"
          onKeyDown={pressDialogActionFromChoice}
          onEscapeKeyDown={(event) => {
            if (enqueueInFlight.current) event.preventDefault();
          }}
          onCloseAutoFocus={onCloseAutoFocus}
          onOpenAutoFocus={(event) => {
            // Start on the first decision, not on the header's Close.
            const steps = stepsRef.current?.querySelector<HTMLElement>('button');
            if (!steps) return;
            event.preventDefault();
            steps.focus({ preventScroll: true });
          }}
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
            <DialogIconTile icon={ListChecks} tone="tool" />
            <div className="ml-3 min-w-0 flex-1">
              <Dialog.Title className="truncate text-[15px] font-semibold leading-5">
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
              className={`focus-ring inline-flex ${DIALOG_ACTION_HEIGHT_CLASS} min-w-8 shrink-0 items-center justify-center rounded bg-control-fill px-2 text-secondary transition-colors hover:bg-control-fill-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-dim aria-disabled:cursor-not-allowed aria-disabled:opacity-dim`}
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
                        className="text-[13px] font-semibold leading-5 outline-none"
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
              </section>
            </main>
          ) : (
            <main className="min-h-0 flex-auto overflow-y-auto p-4 sm:p-6">
              <div className="mx-auto max-w-3xl space-y-6">
                <section aria-labelledby="project-automation-recipe-title" ref={stepsRef}>
                  <h2 className="text-[13px] font-semibold leading-5" id="project-automation-recipe-title">
                    {PROJECT_AUTOMATION_LOCAL_COPY.steps}
                  </h2>
                  <Select
                    className={`mt-2 ${DIALOG_ACTION_HEIGHT_CLASS} w-full`}
                    describedBy="project-automation-steps-about"
                    groups={[
                      { label: PROJECT_AUTOMATION_LOCAL_COPY.yourSteps, options: choices.own.map((recipe) => ({ value: recipe.id, label: recipe.name })) },
                      { label: PROJECT_AUTOMATION_LOCAL_COPY.builtInSteps, options: choices.builtIn.map((recipe) => ({ value: recipe.id, label: recipe.name })) },
                    ].filter((group) => group.options.length > 0)}
                    label={PROJECT_AUTOMATION_LOCAL_COPY.stepsLabel}
                    onChange={(next) => selectRecipe(next)}
                    value={selectedRecipe?.id ?? ''}
                  />
                  <p className="mt-2 text-[12px] leading-5 text-secondary" id="project-automation-steps-about">
                    {selectedRecipe?.description.startsWith(PROJECT_AUTOMATION_APPLY_COPY.oldHistoryDescription) ? HISTORY_RECIPE_DEFAULT_DESCRIPTION : selectedRecipe?.description}
                  </p>
                  <ol className="mt-3 divide-y divide-hairline rounded-floating bg-control-fill">
                    {reviewedSteps.map((step) => (
                      <li className="px-3 py-2 text-[12px]" key={step.index}>
                        <span className="mr-2 tabular-nums text-muted">{step.index}.</span>
                        <span className="text-primary">{step.label}</span>
                        {step.detail ? <span className="ml-2 text-[11px] text-secondary">{step.detail}</span> : null}
                      </li>
                    ))}
                  </ol>
                </section>

                {selectedRecipe?.parameters?.length ? (
                  <section aria-labelledby="project-automation-variables-title">
                    <h2
                      className="text-[13px] font-semibold leading-5"
                      id="project-automation-variables-title"
                    >
                      {PROJECT_AUTOMATION_LOCAL_COPY.values}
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
                            className={TEXT_FIELD_CLASS.dialog + ' mt-1'}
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

                <section aria-labelledby="project-automation-sources-title">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-[13px] font-semibold leading-5 outline-none" id="project-automation-sources-title" ref={photosHeadingRef} tabIndex={-1}>
                      {PROJECT_AUTOMATION_LOCAL_COPY.photos}
                      <span className="ml-2 text-[12px] font-normal tabular-nums text-secondary" role="status">
                        {PROJECT_AUTOMATION_APPLY_COPY.chosen(chosen.size, sources.length)}
                      </span>
                    </h2>
                    <div className="flex gap-1">
                      {storeProject && scopeIds.length > 0 && storeProject.documents.length > sources.length ? (
                        <button className={QUIET_ACTION_CLASS} aria-disabled={running || undefined} onClick={showAllPhotos} type="button">
                          {PROJECT_AUTOMATION_APPLY_COPY.allPhotos(storeProject.documents.length)}
                        </button>
                      ) : null}
                      {usableIds.length > 1 ? (
                        <button className={QUIET_ACTION_CLASS} aria-disabled={running || undefined} onClick={() => pickPhotos(chosen.size === usableIds.length ? [] : usableIds)} type="button">
                          {chosen.size === usableIds.length ? PROJECT_AUTOMATION_LOCAL_COPY.selectNone : PROJECT_AUTOMATION_LOCAL_COPY.selectAll}
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <p className="mt-1 text-[12px] leading-5 text-secondary">{PROJECT_AUTOMATION_SCOPE_COPY.retained}</p>
                  {downloads > 0 ? (
                    <p className="text-[12px] leading-5 text-secondary">{PROJECT_AUTOMATION_APPLY_COPY.downloads(downloads)}</p>
                  ) : null}
                  {sources.length > 0 ? (
                    <ul className="mt-3 grid max-h-60 gap-x-4 overflow-y-auto rounded-floating bg-control-fill px-3 py-1 sm:grid-cols-2">
                      {sources.map((source) => (
                        <AutomationSourceRow
                          checked={chosen.has(source.refId)}
                          disabled={source.status === 'skipped'}
                          key={source.refId}
                          note={noteFor(source)}
                          onToggle={toggleSourcePhoto}
                          refId={source.refId}
                          thumbnail={thumbnailById.get(source.refId)}
                          title={source.title}
                        />
                      ))}
                    </ul>
                  ) : null}
                </section>
                {/* How to add steps of your own is help, so it follows the work instead of parting the steps from their words. */}
                {choices.own.length === 0 ? (
                  <p className="text-[11px] leading-4 text-muted">{PROJECT_AUTOMATION_LOCAL_COPY.noOwnSteps}</p>
                ) : null}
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
                  ? null
                  : planValidation.errors[0] ?? PROJECT_AUTOMATION_LOCAL_COPY.nothingYet}
            </span>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                aria-describedby={
                  running
                    ? 'project-automation-close-blocked-status'
                    : undefined
                }
                className={DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS}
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
                  className={`focus-ring inline-flex ${DIALOG_ACTION_HEIGHT_CLASS} items-center justify-center gap-2 rounded bg-action ring-1 ring-inset ring-action-border px-4 text-[12px] font-medium text-on-action transition-colors hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-dim aria-disabled:cursor-not-allowed aria-disabled:opacity-dim`}
                  data-dialog-form-submit=""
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
                  <SteadyLabel busy={running} rest={PROJECT_AUTOMATION_APPLY_COPY.action(chosen.size)} working={PROJECT_AUTOMATION_LOCAL_COPY.queueing} />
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
                ? planValidation.errors[0]
                : AUTOMATION_EXECUTION_UNAVAILABLE_MESSAGE}
            </p>
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
