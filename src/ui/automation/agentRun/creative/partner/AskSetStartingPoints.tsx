import { lazy, Suspense, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { projectAskFixNoteFor, projectAskFixNoteRevision, subscribeProjectAskFixNote } from '@/lib/library/projectAskFixNote';
import { projectPhotoSelection, projectPhotoSelectionRevision, subscribeProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { hasLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CatalogueStageInputs } from '@/ui/projects/catalogue-flow/catalogueStage';
import { useAskProjectStanding } from '@/ui/projects/askProjectStanding';
import { useExportHeldUnderPointer } from '@/ui/projects/catalogue-flow/exportHeldUnderPointer';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { PRIMARY, SECONDARY } from '@/ui/projects/projectButtonStyles';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import type { ProjectMethodNeedCheckGroupKind } from '@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel';
import type { RgbaPixels } from '@/ui/projects/project-methods-lazy/RgbaView';
import type { ProjectWaiting } from '@/ui/projects/projectWaitingModel';
import { ASK_CLEAN_UP_TEXT_STARTER, ASK_SHOP_SET_STARTERS, type AskStarter } from './askCopy';
import { AskProjectArrival, useAskProjectArrival } from './AskProjectArrival';
import {
  askProjectRestState,
  type AskProjectLookChangeOption,
  type AskProjectLookOnPage,
  type AskProjectRestStateInput,
  type AskProjectRestStep,
} from './askProjectRestState';
import { ASK_PROJECT_REST_COPY as REST_COPY, ASK_SET_START_COPY as COPY } from './askSetCopy';
import { askSetGridHosted, askSetGridSnapshot, subscribeAskSetGrid } from './askSetGridResults';
import { askHeldPhotoAnswer, askHeldPhotoReason, type AskHeldPhotoAnswer } from './askStartingPointsCopy';
import { useEffectiveAskProjectScopeId } from './host/askProjectContext';

const STRIP_LIMIT = 8;
/**
 * The look's before/after wipe lives with the project screens' methods chunk; loaded on demand so Ask's own chunk never
 * statically imports that chunk (the cycle and closure the bundle guard forbids). The photo placeholder holds its seat.
 */
const LookPreview = lazy(() => import('@/ui/projects/catalogue-flow/CatalogueLookProposal').then(module => ({ default: module.LookPreview })));

const LOOK_CHANGE_BUTTON_CLASS =
  'btn btn-quiet focus-ring ask-focus-ring inline-flex min-h-7 items-center rounded border border-transparent bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:border-ask hover:bg-ask-muted focus:border-ask focus:bg-ask-muted';

/** The look proposal currently on the page, with optional 48 px Before/After wipe pixels. */
export interface AskProjectLookOnPageView extends AskProjectLookOnPage {
  readonly previewPixels?: { readonly before: RgbaPixels; readonly after: RgbaPixels } | null;
}

/** Band action callbacks wired by the host so Ask steps run the band's own actions with their existing prompts. */
export interface AskProjectRestActions {
  readonly onApplyLook?: () => void;
  readonly onReviseLook?: (words: string) => void;
  readonly onShowProposal?: () => void;
  readonly onKeepReady?: (jobId: string, count?: number) => void;
  readonly onShowHeld?: (jobId?: string) => void;
  readonly onChangeLook?: () => void;
  readonly onExport?: () => void;
  readonly onExportChanged?: () => void;
  readonly onOpenWaiting?: (waiting: ProjectWaiting) => void;
  readonly onStopImport?: () => void;
  readonly onStopExport?: () => void;
  readonly onStopKeep?: () => void;
}

export interface AskSetStartingPointsProps {
  readonly label: string | null;
  readonly sendable: boolean;
  readonly onChoose: (starter: AskStarter) => void;
  /** Kept optional for callers during transition; project Ask no longer shows a Make These Consistent tile. */
  readonly onMakeConsistent?: () => void;
  readonly renderChip: (starter: AskStarter) => ReactNode;
  /** The image route is open; only then is the paid Clean up text starter offered for a held text or marks photo. */
  readonly imageRouteAvailable?: boolean;
  /** Closes Ask after Back to Review has moved the hub to the photo's run. */
  readonly onLeave?: () => void;
  /** The band's stage inputs, so Ask's rest state derives from the exact same `catalogueStage` as the band. */
  readonly band?: CatalogueStageInputs | null;
  /** Optional explicit live or finished run counts (for example, photos held so far during a running job). */
  readonly runCounts?: AskProjectRestStateInput['runCounts'];
  /** The suggested look currently shown on the page (for the `no-look` stage). */
  readonly lookOnPage?: AskProjectLookOnPageView | null;
  /** Callbacks for the band's own next-step actions. */
  readonly actions?: AskProjectRestActions;
  /** Overrides the active selection count when supplied by a caller; defaults to the remembered grid selection. */
  readonly selectedCount?: number;
  /**
   * The thread already has a request: only the standing line and the band's next steps stay, as one compact row
   * above the thread. The look row, its changes, the hints and the selection strip belong to the empty thread.
   */
  readonly pinned?: boolean;
}

/** The photos a set covers, in project order: the remembered selection, or every photo with pixels when none is. */
export function askSetStartPhotos(project: LibraryProject | null, selectedIds: readonly string[]): readonly LibraryDocumentRef[] {
  if (!project) return [];
  const usable = project.documents.filter(doc => doc.source.kind !== 'placeholder');
  const selected = new Set(selectedIds);
  const chosen = usable.filter(doc => selected.has(doc.id));
  return chosen.length > 0 ? chosen : usable;
}

function useAskSetPhotos(): {
  projectId: string | null;
  projectPhotoCount: number;
  selectedCount: number;
  targets: readonly LibraryDocumentRef[];
} {
  const scopeId = useEffectiveAskProjectScopeId();
  const openDocId = useEditorStore(state => state.document?.id ?? null);
  const hubProjectId = useLibraryStore(state => state.hubProjectId);
  const projects = useLibraryStore(state => state.projects);
  const revision = useSyncExternalStore(subscribeProjectPhotoSelection, projectPhotoSelectionRevision, projectPhotoSelectionRevision);
  const linkedProjectId = openDocId ? getProjectDocumentLink(openDocId)?.projectId ?? null : null;
  const projectId = scopeId ?? linkedProjectId ?? hubProjectId;
  return useMemo(() => {
    void revision;
    const project = projectId ? projects.find(item => item.id === projectId) ?? null : null;
    if (!project) return { projectId: null, projectPhotoCount: 0, selectedCount: 0, targets: [] };
    const usable = project.documents.filter(doc => doc.source.kind !== 'placeholder');
    const selected = new Set(projectPhotoSelection(project.id));
    const chosen = usable.filter(doc => selected.has(doc.id));
    return {
      projectId: project.id,
      projectPhotoCount: usable.length,
      selectedCount: chosen.length,
      targets: chosen.length > 0 ? chosen : usable,
    };
  }, [projectId, projects, revision]);
}

/** Why the one targeted photo was handed to Ask from a held result, and its group size/reason when opened from a multi-photo need-you row. */
function useHeldPhotoContext(projectId: string | null, targets: readonly LibraryDocumentRef[]): {
  readonly answer: AskHeldPhotoAnswer | null;
  readonly heldGroup: AskProjectRestStateInput['heldGroup'];
} {
  const revision = useSyncExternalStore(subscribeProjectAskFixNote, projectAskFixNoteRevision, projectAskFixNoteRevision);
  return useMemo(() => {
    void revision;
    if (!projectId || targets.length !== 1) return { answer: null, heldGroup: null };
    const note = projectAskFixNoteFor(projectId, targets[0]!);
    if (!note) return { answer: null, heldGroup: null };
    const answer = askHeldPhotoAnswer(note.kind as ProjectMethodNeedCheckGroupKind);
    const heldGroup = note.groupCount !== undefined && Number.isInteger(note.groupCount) && note.groupCount > 1 && note.groupReasonLabel
      ? { count: note.groupCount, reasonLabel: note.groupReasonLabel }
      : null;
    return { answer, heldGroup };
  }, [projectId, targets, revision]);
}

function isStepDisabled(step: AskProjectRestStep): boolean {
  return (step.kind === 'stop-import' || step.kind === 'stop-export' || step.kind === 'stop-keep') && step.disabled;
}

function runRestStep(step: AskProjectRestStep, actions?: AskProjectRestActions): void {
  if (isStepDisabled(step)) return;
  switch (step.kind) {
    case 'apply-look': actions?.onApplyLook?.(); return;
    case 'show-proposal': actions?.onShowProposal?.(); return;
    case 'keep-ready': actions?.onKeepReady?.(step.jobId, step.count); return;
    case 'show-held': actions?.onShowHeld?.(step.jobId); return;
    case 'export': actions?.onExport?.(); return;
    case 'export-changed': actions?.onExportChanged?.(); return;
    case 'use-look-on-new': actions?.onOpenWaiting?.(step.waiting); return;
    case 'open-waiting': actions?.onOpenWaiting?.(step.waiting); return;
    case 'change-look': actions?.onChangeLook?.(); return;
    case 'stop-import': actions?.onStopImport?.(); return;
    case 'stop-export': actions?.onStopExport?.(); return;
    case 'stop-keep': actions?.onStopKeep?.(); return;
  }
}

/**
 * Project Ask's rest state before any request: one status sentence and at most three next steps derived from the
 * band's own stage. In the no-look stage it shows the look on the page as one row (48 px Before/After wipe thumbnail,
 * plain summary, and the same primary button) with three or four look changes beneath it. The thumbnail strip shows
 * only when a grid selection narrows the scope, and whole-project steps are withheld then.
 */
export function AskSetStartingPoints({
  label,
  sendable,
  onChoose,
  renderChip,
  imageRouteAvailable = false,
  onLeave,
  band: bandProp,
  runCounts,
  lookOnPage: lookOnPageProp = null,
  actions: actionsProp,
  selectedCount: selectedCountProp,
  pinned = false,
}: Readonly<AskSetStartingPointsProps>) {
  const { projectId, projectPhotoCount, selectedCount: storeSelectedCount, targets } = useAskSetPhotos();
  const selectedCount = selectedCountProp ?? storeSelectedCount;
  const { answer: held, heldGroup } = useHeldPhotoContext(projectId, targets);
  // Beside the project page the band already says where the project stands and offers its steps; repeating them here
  // put a second Keep beside the draft bar's. Ask beside a photo in the editor has no page, so it keeps them.
  const gridBridge = useSyncExternalStore(subscribeAskSetGrid, askSetGridSnapshot, askSetGridSnapshot);
  const pageOnScreen = askSetGridHosted(projectId, gridBridge);
  const arrival = useAskProjectArrival(projectId, targets);
  // What the caller does not pass comes from the project's own page (askProjectStanding): its band, the band's
  // actions and the look on it. With neither, the line can only count photos.
  const standing = useAskProjectStanding(projectId);
  const band = bandProp ?? standing?.band ?? null;
  const lookOnPage = useMemo<AskProjectLookOnPageView | null>(() => lookOnPageProp ?? (standing?.look ? { summary: standing.look.summary,
    settings: standing.look.settings, photoCount: standing.look.photoCount, photoTotal: standing.look.photoTotal, ready: standing.look.ready } : null), [lookOnPageProp, standing?.look]);
  const actions = useMemo<AskProjectRestActions | undefined>(() => actionsProp ?? (standing ? { ...standing.actions,
    ...(standing.look ? { onApplyLook: standing.look.apply } : {}) } : undefined), [actionsProp, standing]);

  const effectiveBand = useMemo<CatalogueStageInputs>(() => band ?? {
    photoCount: projectPhotoCount,
    importing: null,
    importResult: null,
    exportRun: null,
    waiting: null,
    secondaryWaiting: null,
    cullWaiting: null,
    withLook: 0,
    delivery: null,
    canChooseLook: projectPhotoCount >= 3,
  }, [band, projectPhotoCount]);

  const rest = useMemo(() => askProjectRestState({
    band: effectiveBand,
    runCounts,
    lookOnPage,
    selectedCount,
    heldGroup,
  }), [effectiveBand, runCounts, lookOnPage, selectedCount, heldGroup]);

  const photos = targets.filter(photo => hasLibraryThumbnail(photo.thumbnail));
  const strip = rest.showThumbnailStrip ? photos.slice(0, STRIP_LIMIT) : [];
  const hidden = rest.showThumbnailStrip ? photos.length - strip.length : 0;
  const cleanUp = imageRouteAvailable && held?.starterId === ASK_CLEAN_UP_TEXT_STARTER.id ? ASK_CLEAN_UP_TEXT_STARTER : null;
  const lookRowSteps = rest.lookRow && !pinned ? rest.steps.filter(step => step.kind !== 'apply-look') : rest.steps;
  // Export arrives in Keep N's seat when a Keep ends: held under the pointer that pressed Keep, as the band's is.
  const exportHeld = useExportHeldUnderPointer(lookRowSteps[0]?.kind);
  const stepButtons = lookRowSteps.map((step, index) => {
    const disabled = isStepDisabled(step) || (step.kind === 'apply-look' && rest.lookRow?.ready === false)
      || (index === 0 && exportHeld.held && (step.kind === 'export' || step.kind === 'export-changed'));
    return <button key={step.kind} type="button"
      data-ask-project-rest-step={step.kind}
      aria-disabled={disabled || undefined}
      className={step.primary ? PRIMARY : SECONDARY}
      onClick={() => { if (!disabled) runRestStep(step, actions); }}>
      {step.label}
    </button>;
  });

  const chooseLookChange = (option: AskProjectLookChangeOption) => {
    if (actions?.onReviseLook) {
      actions.onReviseLook(option.words);
      return;
    }
    if (!sendable) return;
    onChoose({ id: `look-change-${option.id}`, label: option.label, text: option.words });
  };

  const canChooseLookChange = Boolean(actions?.onReviseLook) || sendable;

  const lookPlaceholder = <span aria-hidden="true" data-ask-project-look-placeholder="true"
    className="h-12 w-12 shrink-0 overflow-hidden rounded bg-inset">
    {photos[0] ? <LibraryThumbnailImage value={photos[0].thumbnail} fallback={null} alt="" decoding="async" className="h-full w-full object-cover" /> : null}
  </span>;

  if (pinned) {
    if (pageOnScreen) return null;
    // A selection's own scope is said by the composer; the pinned row is for where the whole project stands.
    if (rest.scope.kind !== 'project' || !rest.sentence) return null;
    return <div data-ask-set-start="pinned" data-ask-project-rest-stage={rest.group} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
      <p data-ask-project-rest-status="true" className="min-w-0 flex-1 basis-40 text-[12px] leading-4 text-primary">{rest.sentence}</p>
      {stepButtons.length > 0 ? <div role="group" aria-label={REST_COPY.nextStepsLabel} data-ask-project-rest-steps="true"
        onPointerEnter={exportHeld.enter} onPointerLeave={exportHeld.leave}
        className="flex flex-wrap gap-1.5">{stepButtons}</div> : null}
    </div>;
  }

  return <div data-ask-set-start="true" data-ask-project-rest-stage={rest.group} className="grid gap-2 pt-2">
    {strip.length > 0 ? <ul aria-label={COPY.photos} data-ask-set-strip="true" className="flex min-w-0 gap-1 overflow-hidden">
      {strip.map(photo => <li key={photo.id} className="h-11 w-11 shrink-0 overflow-hidden rounded bg-inset">
        <LibraryThumbnailImage value={photo.thumbnail} fallback={null} alt={photo.title} decoding="async" className="h-full w-full object-cover" />
      </li>)}
      {hidden > 0 ? <li aria-label={COPY.morePhotosLabel(hidden)} className="flex h-11 min-w-11 shrink-0 items-center justify-center rounded bg-panel-raised px-1 text-[11px] text-secondary">
        <span aria-hidden="true">{COPY.morePhotos(hidden)}</span>
      </li> : null}
    </ul> : null}

    {label ? <p data-ask-project-set-hint="true" className="text-[12px] leading-4 text-secondary">{label}</p> : null}

    {arrival && projectId ? <AskProjectArrival projectId={projectId} arrival={arrival} onLeave={onLeave} /> : null}
    {held ? <div data-ask-held-reason="true" className="grid gap-0.5 text-[12px] leading-4">
      {arrival ? null : <p className="text-primary">{askHeldPhotoReason(held.reason)}</p>}
      {held.line ? <p className="text-secondary">{held.line}</p> : null}
    </div> : null}
    {sendable && cleanUp ? <div data-ask-clean-up-text="true" className="flex flex-wrap gap-1">{renderChip(cleanUp)}</div> : null}

    {rest.sentence && !pageOnScreen ? <p data-ask-project-rest-status="true" className="text-[12px] leading-4 text-primary">{rest.sentence}</p> : null}

    {rest.lookRow && !pageOnScreen ? <div role="group" aria-label={REST_COPY.lookRowLabel} data-ask-project-look-row="true"
      className="flex min-w-0 items-center gap-3 rounded bg-panel-raised p-2.5">
      {lookOnPage?.previewPixels ? <Suspense fallback={lookPlaceholder}><LookPreview pixels={lookOnPage.previewPixels} /></Suspense>
        : lookPlaceholder}
      <div className="grid min-w-0 flex-1 gap-1.5">
        <p data-ask-project-look-summary="true" className="min-w-0 text-[12px] leading-4 text-primary">{rest.lookRow.summary}</p>
        <button type="button" data-ask-project-rest-step="apply-look"
          aria-disabled={!rest.lookRow.ready || undefined}
          className={`${PRIMARY} w-fit`}
          onClick={() => { if (rest.lookRow?.ready) actions?.onApplyLook?.(); }}>
          {rest.lookRow.primaryLabel}
        </button>
      </div>
    </div> : null}

    {rest.lookChanges.length > 0 && !pageOnScreen ? <div role="group" aria-label={REST_COPY.lookChangesLabel} data-ask-project-look-changes="true"
      className="flex flex-wrap items-center gap-1.5">
      <span className="text-[11px] leading-4 text-secondary">{REST_COPY.lookChangesCaption}</span>
      {rest.lookChanges.map(option => <button key={option.id} type="button"
        data-ask-project-look-change={option.id}
        aria-disabled={!canChooseLookChange || undefined}
        className={LOOK_CHANGE_BUTTON_CLASS}
        onClick={() => { if (canChooseLookChange) chooseLookChange(option); }}>
        {option.label}
      </button>)}
    </div> : null}

    {lookRowSteps.length > 0 && !pageOnScreen ? <div role="group" aria-label={REST_COPY.nextStepsLabel} data-ask-project-rest-steps="true"
      onPointerEnter={exportHeld.enter} onPointerLeave={exportHeld.leave}
      className="flex flex-wrap gap-1.5">{stepButtons}</div> : null}

    {/* The next step in an empty column: the shop starters, sent as the box would send their words. */}
    {sendable && !held ? <div data-ask-set-starters="true" className="flex flex-wrap gap-1.5">
      {ASK_SHOP_SET_STARTERS.map(starter => renderChip(starter))}
    </div> : null}
  </div>;
}
