import { ProgressFill } from '@/ui/primitives/ProgressFill';
import { WaitBlock } from '@/ui/primitives/Waiting';
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, type ReactNode } from 'react';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Archive, Check, ChevronRight, Copy, FolderKanban, MoreHorizontal, Palette, Pin, type LucideIcon } from 'lucide-react';
import { Trash2 } from '@/ui/icons/startupIcons';
import { Pencil } from '@/ui/icons/toolIcons';

import { formatBytes } from '@/lib/document/documentStats';
import { formatRecentRelativeTime } from '@/lib/library/recentAssetView';
import type { LibraryDocumentRef, LibraryProject, ProjectColorTag } from '@/lib/library/types';
import { MAX_PROJECT_NAME_CHARS, projectNameLimitNote } from '@/lib/library/projectNames';
import { UNDOABLE_NOTIFICATION_DELAY_MS } from '@/lib/platform/notifications';
import { useLibraryStore } from '@/state/libraryStore';
import { useHubProjectStatus } from '@/ui/hub/hubProjectStatus';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ConfirmDialog, Dialog, Tooltip } from '@/ui/primitives';
import { ConfirmDialogRefusal, refusedChangeWords } from '@/ui/primitives/confirmDialogCopy';
import { PROJECT_CHANGE_STILL_FINISHING } from './refusedProjectControlCopy';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import {
  MENU_PLACEMENT, MENU_ROW_CLASS, MENU_ROW_DANGER_CLASS, MENU_ROW_DIM_ALL_CLASS, MENU_ROW_ICON_CLASS, MENU_SEPARATOR_CLASS,
  MENU_SURFACE_CLASS, REFUSED_ROW_PROPS,
} from '@/ui/primitives/menuStyles';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';

import { catalogueKeepAllProgress, subscribeCatalogueKeepAll } from './catalogue-flow/catalogueKeepAllState';
import { isProjectShopReadyRunning, SHOP_READY_RUNNING_REFUSAL, subscribeProjectShopReady } from './shop-ready-lazy/shopReadyRunState';
import { linkedPhotoCount, pickCoverThumbnails, projectCardDocumentSummary, projectLocalStorageBytes, type ProjectSortOrder } from './browserModel';
import { projectOpenedAt } from '@/lib/library/projectOpenedAt';
import { useLibraryThumbnailVisibility } from './LibraryThumbnailImage';
import { useLibraryThumbnail } from './useLibraryThumbnailSource';
import { projectIngestScanning } from './folderScanCopy';
import { PROJECT_CARD_COPY, projectCardProgressCopy, projectCardStopLabel } from './projectCardCopy';
import { ProjectStageBar } from './overview/ProjectStageBar';
import { PROJECT_OVERVIEW_COPY } from './overview/projectOverviewCopy';
import { ProjectColorSubmenu } from './ProjectColorSubmenu';
import { SECONDARY } from './projectButtonStyles';
import { PROJECT_RENAME_COPY } from './projectRenameCopy';
import { unreadablePhotosRefusal } from './unreadable-photos/unreadablePhotosCopy';
import { PROJECT_LIFECYCLE_COPY } from './projectLifecycleCopy';
import { PROJECT_DELETE_FACTS, projectDeleteConfirmationBody } from './projectDeleteCopy';
import { PROJECT_COLOR_HEX } from './projectColor';
import { ProjectCardSyncBadge } from './SyncControls';
import { projectCullWaiting, type ProjectWaiting, type ProjectWaitingDestination } from './projectWaitingModel';
import { projectWaitingDotClass, ProjectWaitingReviewMenu } from './ProjectWaitingNotice';
import { useProjectWaiting, type ProjectWaitingInputs } from './useProjectWaiting';
import { ProgressStatus } from '@/ui/projects/ProgressStatus';

// Re-exported so pre-existing importers (`ProjectDetail`, hub `ProjectsSection`)
// keep resolving the swatch map from here; the canonical copy lives in
// `./projectColor`.
export { PROJECT_COLOR_HEX };

/** Live ingest progress for a card mid-drop. Scanning has no known total. */
export type CardIngestProgress =
  | { done: number; total: null }
  | { done: number; total: number };

export type CardIngestPhase = 'preparing' | 'adding' | 'stopping';

/** Sentence case, no terminal period — the export-batch Stop idiom (`exportBatchCopy.ts`). */
export const INGEST_STOP_LABEL = 'Stop';
export const INGEST_STOP_TOOLTIP = 'Stop after the file being added now';

const COVER_LAYOUTS = [
  '',
  'grid-cols-1 grid-rows-1',
  'grid-cols-2 grid-rows-1',
  'grid-cols-[2fr_1fr] grid-rows-2',
  'grid-cols-2 grid-rows-2',
] as const;

function coverAspect(width: number, height: number): number | null {
  return width > 0 && height > 0 ? width / height : null;
}

/** Wider than 2:1 or taller than 1:2: cropping to the 4:3 cover would hide most of the photo. */
function farFromCoverAspect(aspect: number | null): boolean {
  return aspect !== null && (aspect > 2 || aspect < 0.5);
}

function ProjectCardCoverImage({ coverProjectId, document, showWholePhoto }: {
  coverProjectId?: string; document: LibraryDocumentRef; showWholePhoto: boolean;
}) {
  const { source, pending } = useLibraryThumbnail(document.thumbnail);
  // Stored size first so an extreme photo does not jump on load; the loaded thumbnail wins.
  const [loadedAspect, setLoadedAspect] = useState(null as number | null);
  const aspect = loadedAspect ?? coverAspect(document.width, document.height);
  const fitWhole = showWholePhoto && farFromCoverAspect(aspect);
  return source ? (
    <img alt="" className={`block h-full w-full ${fitWhole ? 'object-contain' : 'object-cover'}`} data-project-card-cover={coverProjectId} decoding="async"
      onLoad={(event) => setLoadedAspect(coverAspect(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight))} src={source} />
  ) : pending ? <div className="wait-quiet h-full"><WaitBlock className="h-full !rounded-none" /></div> : null;
}

function ProjectCardMosaic({ cover, projectId, showWholePhoto }: {
  cover: readonly LibraryDocumentRef[]; projectId: string; showWholePhoto: boolean;
}) {
  const { host, near } = useLibraryThumbnailVisibility<HTMLDivElement>();
  return (
    <div className={`absolute inset-0 grid gap-0.5 ${near && !showWholePhoto ? 'bg-app' : 'bg-inset'} ${COVER_LAYOUTS[cover.length]}`} data-project-card-mosaic={cover.length} ref={host}>
      {near ? cover.map((document, index) => (
        <div className={`min-h-0 min-w-0 overflow-hidden bg-inset ${cover.length === 3 && index === 0 ? 'row-span-2' : ''}`} key={document.id}>
          <ProjectCardCoverImage coverProjectId={index === 0 ? projectId : undefined} document={document} showWholePhoto={showWholePhoto} />
        </div>
      )) : null}
    </div>
  );
}

interface ProjectCardProps {
  project: LibraryProject;
  /** Selects this project's detail view (`selectHubProject`). */
  onOpen: (id: string, destination?: ProjectWaitingDestination) => void;
  onOpenIntent?: () => void;
  waitingInputs?: ProjectWaitingInputs;
  /**
   * The hub's `ProjectStatusProbes` computes this project's status; the card reads it from there
   * and never runs the waiting hook itself. Without it the card runs the hook as before.
   */
  hubStatus?: boolean;
  /** The list's sort: Last opened, Date created and Stored size put their own value on the meta line, so the order can be read. */
  sortedBy?: ProjectSortOrder;
  /** An accepted parent visit owns focus after the overflow menu closes. */
  onDuplicate: (id: string, name: string, opener: HTMLButtonElement | null) => boolean;
  duplicateBusy?: boolean;
  /**
   * IMP9 drag-drop ingest — the drop logic (handle/directory resolution +
   * `bulkIngest`) is owned by `ProjectsSection`; the card stays presentational and
   * merely wires the passed drag handlers onto its root and renders the affordance.
   * `dropActive` shows the dashed-accent drop ring; `ingestPhase` shows the
   * preparation status before `ingestProgress` can render numeric progress.
   * Both are optional so non-drop callers pass nothing.
   */
  dropActive?: boolean;
  ingestProgress?: CardIngestProgress | null;
  ingestPhase?: CardIngestPhase | null;
  /** Ends the in-flight ingest for this card. The Stop control renders only when supplied. */
  onStopIngest?: () => void;
  onCardDragEnter?: (event: DragEvent<HTMLDivElement>) => void;
  onCardDragOver?: (event: DragEvent<HTMLDivElement>) => void;
  onCardDragLeave?: (event: DragEvent<HTMLDivElement>) => void;
  onCardDrop?: (event: DragEvent<HTMLDivElement>) => void;
  /** When inside a roving grid, only the active card stays in the Tab sequence (`tabIndex={0}`); defaults to `true`. */
  rovingActive?: boolean;
  onCardFocus?: () => void;
  onCardKeyDown?: (event: ReactKeyboardEvent<HTMLButtonElement>) => void;
  pinned?: boolean;
  /** Rows the hub adds above Archive. `opensDialog` leaves focus to the dialog it opens. */
  menuExtras?: readonly ProjectCardMenuExtra[];
  /** Draws the card as one list row: what its button holds, given the card's own color dot and pin. */
  row?: (marks: ReactNode) => ReactNode;
  /** While projects are being chosen the card is a checkbox: it neither opens nor offers its menu. */
  selection?: { readonly on: boolean; readonly onToggle: (range: boolean) => void };
}

export interface ProjectCardMenuExtra {
  readonly key: string;
  readonly icon: LucideIcon;
  readonly label: string;
  readonly opensDialog?: boolean;
  readonly onSelect: (opener: HTMLButtonElement | null) => void;
}

function CardWaitingButton({ projectId, status, onOpen, compact = false, tabIndex }: {
  projectId: string; status: ProjectWaiting; onOpen: ProjectCardProps['onOpen']; compact?: boolean; tabIndex?: number;
}) {
  const tone = projectWaitingDotClass(status.destination);
  const button = <button className="btn btn-ghost focus-ring mo-press flex min-h-7 max-w-full items-center gap-1.5 rounded px-1.5 text-left text-[12px] font-medium text-primary hover:bg-button-fill [@media(pointer:coarse)]:min-h-11"
    data-project-card-status={projectId}
    onClick={status.reviewBatches ? undefined : () => onOpen(projectId, status.destination)} tabIndex={tabIndex} type="button">
    <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${tone}`} data-project-card-status-dot />
    <span className="truncate" title={status.label}>{(compact || status.destination.kind === 'stale-look' || status.destination.kind === 'new-photos' ? status.compactLabel : undefined) ?? status.label}</span>
  </button>;
  return status.reviewBatches
    ? <ProjectWaitingReviewMenu batches={status.reviewBatches} onOpen={destination => onOpen(projectId, destination)}>{button}</ProjectWaitingReviewMenu>
    : button;
}

function CardLookWaiting({ project, inputs, cull, onOpen, tabIndex }: {
  project: LibraryProject; inputs: ProjectWaitingInputs; cull: ProjectWaiting | null; onOpen: ProjectCardProps['onOpen']; tabIndex?: number;
}) {
  const { waiting, secondaryWaiting } = useProjectWaiting(project, inputs);
  return <CardWaitingStrip projectId={project.id} status={waiting ?? cull} secondaryWaiting={secondaryWaiting} onOpen={onOpen} tabIndex={tabIndex} />;
}

/** The hub already computed this project's status; until it reports, the card shows its cull prompt. */
function CardHubWaiting({ project, cull, onOpen, tabIndex }: {
  project: LibraryProject; cull: ProjectWaiting | null; onOpen: ProjectCardProps['onOpen']; tabIndex?: number;
}) {
  const status = useHubProjectStatus(project);
  return <CardWaitingStrip projectId={project.id} status={status ? status.waiting : cull} secondaryWaiting={status?.secondaryWaiting ?? null} nextStep={status?.standing?.nextStep} onOpen={onOpen} tabIndex={tabIndex} />;
}

/** A Keep All Ready still running for this project replaces the (now stale) ready count; opens the project like the strip. */
function CardKeepingButton({ projectId, label, onOpen, tabIndex }: { projectId: string; label: string; onOpen: ProjectCardProps['onOpen']; tabIndex?: number }) {
  return <button className="btn btn-ghost focus-ring mo-press flex min-h-7 max-w-full items-center gap-1.5 rounded px-1.5 text-left text-[12px] font-medium text-primary hover:bg-button-fill [@media(pointer:coarse)]:min-h-11"
    data-project-card-keeping={projectId} data-project-card-status={projectId} onClick={() => onOpen(projectId)} tabIndex={tabIndex} type="button">
    <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-accent" data-project-card-status-dot />
    <span className="numeric truncate" title={label}>{label}</span>
  </button>;
}

function CardWaitingStrip({ projectId, status, secondaryWaiting, nextStep = null, onOpen, tabIndex }: {
  projectId: string; status: ProjectWaiting | null; secondaryWaiting: ProjectWaiting | null; nextStep?: string | null; onOpen: ProjectCardProps['onOpen']; tabIndex?: number;
}) {
  const keeping = useSyncExternalStore(subscribeCatalogueKeepAll, () => catalogueKeepAllProgress(projectId));
  if (keeping) return <CardKeepingButton projectId={projectId} label={PROJECT_CARD_COPY.keeping(keeping.done, keeping.total, keeping.stopping, keeping.undoing)} onOpen={onOpen} tabIndex={tabIndex} />;
  if (!status) return nextStep ? <button className="btn btn-ghost focus-ring mo-press flex min-h-7 max-w-full items-center rounded px-1 text-left text-[12px] text-secondary hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:min-h-11"
    data-project-card-next-step={projectId} onClick={() => onOpen(projectId)} tabIndex={tabIndex} type="button">
    <span className="numeric truncate" title={nextStep}>{nextStep}</span>
  </button> : null;
  const primary = <CardWaitingButton compact={Boolean(secondaryWaiting)} projectId={projectId} status={status} onOpen={onOpen} tabIndex={tabIndex} />;
  return secondaryWaiting ? <div className="flex flex-wrap items-center gap-x-1">
    {primary}
    <CardWaitingButton projectId={projectId} status={secondaryWaiting} onOpen={onOpen} tabIndex={tabIndex} />
  </div> : primary;
}

/** The card after this one in its grid, else the one before it: where focus goes when this one leaves. */
function neighbouringCardId(wrap: HTMLElement | null): string | null {
  const cards = Array.from(wrap?.parentElement?.querySelectorAll<HTMLElement>(':scope > [data-project-card-wrap]') ?? []);
  const index = wrap ? cards.indexOf(wrap) : -1;
  return (cards[index + 1] ?? cards[index - 1])?.dataset.projectCardWrap ?? null;
}

/**
 * Archiving, deleting, or a recolour the hub's colour filter hides removes the focused card. Focus that
 * fell to the page moves to the neighbouring card, or to New Project when that card is gone too. Focus
 * the person has since put elsewhere stays, and nothing moves while the card is still shown.
 */
function focusAfterCardLeaves(ownerDocument: Document, archivedId: string, neighbourId: string | null): void {
  const cards = Array.from(ownerDocument.querySelectorAll<HTMLButtonElement>('button[data-project-card]'));
  if (cards.some((card) => card.dataset.projectCard === archivedId)) return;
  const active = ownerDocument.activeElement;
  if (active?.isConnected && active !== ownerDocument.body && active !== ownerDocument.documentElement) return;
  const target = cards.find((card) => card.dataset.projectCard === neighbourId)
    ?? ownerDocument.querySelector<HTMLButtonElement>('[data-project-create-first], [data-project-create]');
  target?.focus();
}

/** The card menu's rows: the same 14 px icon column as the project page's Project options menu. */
const MENU_ITEM = `${MENU_ROW_CLASS} ${MENU_ROW_ICON_CLASS} ${MENU_ROW_DIM_ALL_CLASS}`;
const DANGER_MENU_ITEM = `${MENU_ROW_DANGER_CLASS} ${MENU_ROW_ICON_CLASS} ${MENU_ROW_DIM_ALL_CLASS}`;

/**
 * A card menu row that may be refused. A refused row keeps focus (`aria-disabled`, not `disabled`), so a
 * keyboard user can land on it, and names its reason in a tooltip and an sr-only description; choosing it
 * does nothing. The pattern of the project page's Project options menu.
 */
function RefusableMenuItem({ children, className, data, label, onSelect, refusal }: {
  children: ReactNode; className: string; data: Readonly<Record<string, string>>; label: string; onSelect: () => void; refusal: string | null;
}) {
  const reasonId = useId();
  const item = (
    <DropdownMenu.Item
      aria-describedby={refusal ? reasonId : undefined}
      // The name stays the label alone; the reason is announced after it as the description.
      aria-label={refusal ? label : undefined}
      className={className}
      onSelect={(event) => {
        if (refusal) { event.preventDefault(); return; }
        onSelect();
      }}
      {...(refusal ? REFUSED_ROW_PROPS : {})}
      {...data}
    >
      {children}
      {refusal ? <span className="sr-only" id={reasonId}>{refusal}</span> : null}
    </DropdownMenu.Item>
  );
  return refusal ? <Tooltip content={refusal} side="left">{item}</Tooltip> : item;
}

function MenuIcon({ icon: Icon }: { icon: LucideIcon }) {
  return <Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />;
}

/** Reasons the card's Rename… is unavailable, shown beside the button. */
export const CARD_RENAME_COPY = {
  blankRefusal: 'Type a name to rename this project.',
  unchangedRefusal: 'Type a different name to rename this project.',
} as const;

const CARD_RENAME_INPUT_CLASS = TEXT_FIELD_CLASS.dialog;

const CARD_RENAME_SUBMIT_DISABLED_CLASS =
  'aria-disabled:cursor-default aria-disabled:border-transparent aria-disabled:bg-[var(--button-disabled-fill)] aria-disabled:text-[var(--button-disabled-text)] aria-disabled:shadow-none aria-disabled:hover:bg-[var(--button-disabled-fill)] aria-disabled:hover:ring-0 aria-disabled:active:scale-100';

type CardRenameSave = (name: string) => Promise<string | null>;

/**
 * The card's Rename… dialog. It stays open while saving; a failed save shows why
 * inline and keeps the typed name. Blank and unchanged names leave Rename
 * focusable but unavailable, with the reason beside it.
 */
function CardRenameDialog({ name, onClose, onSave, photoCount, returnFocus }: {
  name: string;
  onClose: () => void;
  onSave: CardRenameSave;
  photoCount: number;
  returnFocus: () => HTMLElement | null;
}) {
  const [draft, setDraft] = useState(name);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState(null as string | null);
  const composing = useRef(false);
  const savingRef = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const formId = useId();
  const reasonId = useId();
  const failureId = useId();
  const trimmed = draft.trim();
  const limit = projectNameLimitNote(draft);
  const refusal = !trimmed ? CARD_RENAME_COPY.blankRefusal : trimmed.length > MAX_PROJECT_NAME_CHARS ? limit ?? null
    : trimmed === name ? CARD_RENAME_COPY.unchangedRefusal : null;
  const line = refusal ?? limit;
  const submit = () => {
    if (refusal || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setFailure(null);
    void onSave(trimmed).then((reason) => {
      savingRef.current = false;
      setSaving(false);
      if (reason === null) onClose();
      else setFailure(reason);
    });
  };
  const describedBy = [refusal ? reasonId : null, failure ? failureId : null].filter(Boolean).join(' ') || undefined;
  const footer = (
    <>
      <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} type="button">{PROJECT_RENAME_COPY.cancel}</button>
      <button
        aria-busy={saving || undefined}
        aria-describedby={describedBy}
        aria-disabled={refusal !== null || saving || undefined}
        className={`${DIALOG_SUBMIT_BUTTON_CLASS} ${CARD_RENAME_SUBMIT_DISABLED_CLASS}`}
        form={formId}
        type="submit"
      >
        <SteadyLabel busy={saving} rest={PROJECT_RENAME_COPY.rename} working={PROJECT_RENAME_COPY.pending} />
      </button>
    </>
  );
  return (
    <Dialog
      footer={footer}
      icon={Pencil}
      initialFocusRef={input}
      onOpenChange={(open) => { if (!open) onClose(); }}
      open
      returnFocusFallback={returnFocus}
      subtitle={PROJECT_RENAME_COPY.subtitle(name, photoCount)}
      title={PROJECT_RENAME_COPY.title}
      tone={failure ? 'warn' : 'tool'}
    >
      <form
        aria-busy={saving}
        className="space-y-4"
        id={formId}
        onKeyDownCapture={(event) => {
          if (event.key === 'Escape' && (composing.current || event.nativeEvent.isComposing || event.keyCode === 229)) {
            event.stopPropagation();
          }
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (!composing.current) submit();
        }}
      >
        <div className="grid grid-cols-[72px_minmax(0,1fr)] items-center gap-x-2 gap-y-1.5">
          <label className="text-[12px] text-secondary" htmlFor="project-card-rename-name">{PROJECT_RENAME_COPY.name}</label>
          <input
            aria-describedby={failure ? failureId : limit ? reasonId : undefined}
            className={CARD_RENAME_INPUT_CLASS}
            data-project-card-rename-name="true"
            id="project-card-rename-name"
            maxLength={MAX_PROJECT_NAME_CHARS}
            onChange={(event) => { setDraft(event.currentTarget.value); setFailure(null); }}
            onCompositionEnd={() => { composing.current = false; }}
            onCompositionStart={() => { composing.current = true; }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229 || composing.current) {
                if (event.key === 'Enter') event.preventDefault();
                if (event.key === 'Escape') event.stopPropagation();
              }
            }}
            readOnly={saving}
            ref={input}
            value={draft}
          />
          {line ? (
            <p className="col-start-2 text-[11px] text-muted" data-project-card-rename-refusal="true" id={reasonId}>
              {line}
            </p>
          ) : null}
        </div>
        {failure ? (
          <p
            className="rounded-floating bg-warn-surface p-3 text-[12px] leading-5 text-primary shadow-[inset_0_0_0_1px_var(--warn-border)]"
            data-project-card-rename-failure="true"
            id={failureId}
            role="alert"
          >
            {failure}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}

/**
 * A single project tile in the Projects-browser grid. The card body is a `button`
 * that opens the detail view; the corner overflow menu ("…") is a *sibling* of that
 * button (never nested — a button cannot contain a button), absolutely positioned
 * over the cover so it stays clickable without triggering card-open. The menu is a
 * Radix DropdownMenu for rename, duplication, the mutually exclusive color labels, Archive Project and
 * Delete Project (behind its confirmation). Color, archive and delete mutations use `useLibraryStore`; the parent owns duplication and detail navigation.
 */
export function ProjectCard({
  project,
  onOpen,
  onOpenIntent,
  waitingInputs,
  hubStatus = false,
  sortedBy,
  onDuplicate,
  duplicateBusy = false,
  dropActive = false,
  ingestProgress = null,
  ingestPhase = null,
  onStopIngest,
  onCardDragEnter,
  onCardDragOver,
  onCardDragLeave,
  onCardDrop,
  rovingActive = true,
  onCardFocus,
  onCardKeyDown,
  pinned = false,
  menuExtras,
  row,
  selection,
}: ProjectCardProps) {
  const setProjectColor = useLibraryStore((state) => state.setProjectColor);
  const [renaming, setRenaming] = useState(false);
  const actions = useCanvasActions();
  const [menuOpen, setMenuOpen] = useState(false);
  // Right-click opens the menu at the pointer (a zero-size anchor there); null keeps the ⋯ button as the anchor.
  const [pointerAt, setPointerAt] = useState<{ x: number; y: number } | null>(null);
  const cardButton = useRef<HTMLButtonElement>(null);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const renameReturnTarget = useRef<() => HTMLElement | null>(() => menuTrigger.current);
  const duplicateHandoff = useRef(false);
  const renameHandoff = useRef(false);
  const contextOpener = useRef<HTMLElement | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  // The project the open menu belongs to: a different project under the same id is not it.
  const menuProjectCreatedAt = useRef(project.createdAt);
  const archiving = useRef(false);
  const [deleting, setDeleting] = useState(false);
  const deleteHandoff = useRef(false);
  const cardTabIndex = rovingActive ? 0 : -1;

  const cover = useMemo(() => pickCoverThumbnails(project.documents), [project.documents]);
  const summary = useMemo(() => projectCardDocumentSummary(project.documents), [project.documents]);
  const reported = useHubProjectStatus(project);
  const exportedMark = reported?.kind === 'exported';
  const standing = hubStatus ? reported?.standing ?? null : null;
  const documentCount = project.documents.length;
  const cull = projectCullWaiting(summary, documentCount);
  // Only the size walk is worth keeping between renders; the relative times must stay fresh.
  const storedBytes = useMemo(() => sortedBy === 'size' ? projectLocalStorageBytes(project) : null, [project, sortedBy]);
  const openedAt = sortedBy === 'opened' ? projectOpenedAt(project) : null;
  const meta = openedAt !== null
    ? PROJECT_CARD_COPY.cardMetaOpened(documentCount, summary.allPhotos, formatRecentRelativeTime(openedAt))
    : sortedBy === 'created'
    ? PROJECT_CARD_COPY.cardMetaCreated(documentCount, summary.allPhotos, formatRecentRelativeTime(project.createdAt))
    : sortedBy === 'size'
      ? PROJECT_CARD_COPY.cardMetaSize(documentCount, summary.allPhotos, storedBytes === null ? null : formatBytes(storedBytes), linkedPhotoCount(project.documents))
      : PROJECT_CARD_COPY.cardMeta(documentCount, summary.allPhotos, formatRecentRelativeTime(project.updatedAt));

  const shopReadyRunning = useSyncExternalStore(
    subscribeProjectShopReady,
    useCallback(() => isProjectShopReadyRunning(project.id), [project.id]),
  );

  const handleDuplicate = () => {
    if (!duplicateBusy && !isProjectShopReadyRunning(project.id)) duplicateHandoff.current = onDuplicate(project.id, project.name, menuTrigger.current);
  };

  // A colour filter in the hub can hide the recoloured card; focus then moves on like Archive. Undo puts the previous label back.
  const handleColor = (colorTag: ProjectColorTag | null) => {
    const projectId = project.id;
    const name = project.name;
    const previous = useLibraryStore.getState().projects.find((candidate) => candidate.id === projectId)?.colorTag ?? null;
    const ownerDocument = wrap.current?.ownerDocument;
    const neighbourId = neighbouringCardId(wrap.current);
    const colorFailed = (error: unknown) => actions?.showToast(unreadablePhotosRefusal(project) ?? refusedChangeWords(error, PROJECT_CARD_COPY.colorSaveFailed(name)), 'error');
    void setProjectColor(projectId, colorTag).then(() => {
      if (ownerDocument) requestAnimationFrame(() => focusAfterCardLeaves(ownerDocument, projectId, neighbourId));
      const key = `project-color:${projectId}`;
      actions?.showToast(PROJECT_CARD_COPY.colorSet(name, colorTag), 'success', previous === colorTag ? undefined : {
        label: PROJECT_CARD_COPY.colorUndo,
        run: () => { void useLibraryStore.getState().setProjectColor(projectId, previous).catch(colorFailed); },
      }, undefined, {
        subject: { kind: 'application', key }, replaceKey: key,
        ending: { kind: 'timed', delayMs: UNDOABLE_NOTIFICATION_DELAY_MS },
      });
    }).catch(colorFailed);
  };

  // The dialog refuses blank and unchanged names and stays open while saving. A failure is shown in the
  // dialog with the typed name kept; if the dialog was closed meanwhile, it toasts like colour and archive.
  const renameOpen = useRef(false);
  const closeRename = () => { renameOpen.current = false; setRenaming(false); };
  const handleRename: CardRenameSave = (name) => {
    const failed = (reason: string) => {
      if (!renameOpen.current) actions?.showToast(reason, 'error');
      return reason;
    };
    return useLibraryStore.getState().renameProject(project.id, name).then(
      (result) => result.status === 'missing' ? failed(`${PROJECT_RENAME_COPY.missing} ${PROJECT_RENAME_COPY.missingNotice}`) : null,
      (error: unknown) => failed(unreadablePhotosRefusal(project) ?? refusedChangeWords(error, PROJECT_CARD_COPY.renameFailed(project.name))),
    );
  };

  // Right-click opens the same menu (one item list) instead of the browser's.
  const handleContextMenu = (event: MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (selection) return;
    menuProjectCreatedAt.current = project.createdAt;
    // The keyboard context-menu key reports no pointer button; it keeps the ⋯ anchor.
    const fromPointer = event.button === 2 || event.ctrlKey;
    setPointerAt(fromPointer ? { x: event.clientX, y: event.clientY } : null);
    const focused = document.activeElement;
    contextOpener.current = focused instanceof HTMLElement && focused !== menuTrigger.current && wrap.current?.contains(focused) ? focused : cardButton.current;
    setMenuOpen(true);
  };

  const addingProgress = ingestProgress?.total != null ? ingestProgress : null;
  const progressPercent = addingProgress
    ? addingProgress.total > 0
      ? Math.round((addingProgress.done / addingProgress.total) * 100)
      : 0
    : 0;
  const progressCopy = addingProgress
    ? projectCardProgressCopy(project.name, addingProgress.done, addingProgress.total)
    : null;
  const shownIngestPhase = ingestPhase ?? (addingProgress ? 'adding' : ingestProgress ? 'preparing' : null);

  // Stop stays focusable while stopping (aria-disabled). When the import ends its row leaves; if Stop
  // held focus and focus fell to the page, the card itself takes it.
  const stopHeldFocus = useRef(false);
  useEffect(() => {
    if (shownIngestPhase !== null || !stopHeldFocus.current) return;
    stopHeldFocus.current = false;
    const ownerDocument = wrap.current?.ownerDocument;
    const active = ownerDocument?.activeElement;
    if (!ownerDocument || (active?.isConnected && active !== ownerDocument.body && active !== ownerDocument.documentElement)) return;
    wrap.current?.querySelector<HTMLButtonElement>('button[data-project-card]')?.focus();
  }, [shownIngestPhase]);

  // Archive keeps every photo and version; Archived offers Unarchive. No confirmation, as in the project's own menu.
  const ingestRefusal = shopReadyRunning ? SHOP_READY_RUNNING_REFUSAL : shownIngestPhase !== null ? PROJECT_CARD_COPY.ingestRefusal : null;
  const handleArchive = () => {
    if (archiving.current || shownIngestPhase || isProjectShopReadyRunning(project.id)) return;
    const library = useLibraryStore.getState();
    const current = library.projects.find((candidate) => candidate.id === project.id);
    if (!current || current.createdAt !== menuProjectCreatedAt.current
      || current.archivedAt !== undefined || current.deletedAt !== undefined) return;
    const ownerDocument = wrap.current?.ownerDocument;
    const neighbourId = neighbouringCardId(wrap.current);
    archiving.current = true;
    void library.archiveProject(project.id, true).then(() => {
      // After the grid has dropped the card.
      if (ownerDocument) requestAnimationFrame(() => focusAfterCardLeaves(ownerDocument, project.id, neighbourId));
    }, (error: unknown) => {
      actions?.showToast(unreadablePhotosRefusal(project) ?? refusedChangeWords(error, PROJECT_LIFECYCLE_COPY.failure), 'error');
    }).finally(() => { archiving.current = false; });
  };

  // Delete moves the project to Recently deleted after the same confirmation as the project page; the bar offers Undo.
  const confirmDelete = async () => {
    const library = useLibraryStore.getState();
    const current = library.projects.find((candidate) => candidate.id === project.id);
    if (!current || current.createdAt !== menuProjectCreatedAt.current || current.deletedAt !== undefined) {
      setDeleting(false);
      return;
    }
    // Photos began arriving after the dialog opened; closing here would read as deleted.
    if (isProjectShopReadyRunning(project.id)) throw new ConfirmDialogRefusal(SHOP_READY_RUNNING_REFUSAL);
    if (shownIngestPhase) throw new ConfirmDialogRefusal(PROJECT_CHANGE_STILL_FINISHING);
    const unreadable = unreadablePhotosRefusal(current);
    if (unreadable) throw new ConfirmDialogRefusal(unreadable);
    const ownerDocument = wrap.current?.ownerDocument;
    const neighbourId = neighbouringCardId(wrap.current);
    await library.deleteProject(project.id);
    // After the grid has dropped the card.
    if (ownerDocument) requestAnimationFrame(() => focusAfterCardLeaves(ownerDocument, project.id, neighbourId));
  };

  const marks = <>
    {project.colorTag ? (
      <span
        aria-label={`Color label ${project.colorTag}`}
        className="h-2.5 w-2.5 shrink-0 rounded-full"
        data-project-card-color={project.colorTag}
        role="img"
        style={{ backgroundColor: PROJECT_COLOR_HEX[project.colorTag] }}
      />
    ) : null}
    {pinned ? <Pin aria-label={PROJECT_CARD_COPY.pinned} className="h-3 w-3 shrink-0 text-muted" data-project-card-pinned={project.id} role="img" /> : null}
  </>;
  const mark = selection ? (
    <span aria-hidden="true" className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border ${selection.on ? 'border-accent bg-accent text-on-accent' : 'border-control bg-panel'}`}
      data-project-card-select={selection.on ? 'on' : 'off'}>
      {selection.on ? <Check className="h-3.5 w-3.5" /> : null}
    </span>
  ) : null;

  // A card holds four rows of its grid (cover, name, dates and stages, what waits), so a name of two lines keeps the lines of
  // the cards beside it level.
  return (
    <div
      className={row ? 'group relative flex min-h-12 items-center gap-x-4 rounded px-2 hover:bg-hover' : 'group relative row-span-4 grid grid-cols-1 grid-rows-subgrid gap-y-0 overflow-visible rounded'}
      data-project-card-drop={dropActive ? 'true' : undefined}
      data-ingest-progress={addingProgress ? `${addingProgress.done}/${addingProgress.total}` : undefined}
      data-ingest-phase={shownIngestPhase ?? undefined}
      data-project-card-wrap={project.id}
      ref={wrap}
      role="listitem"
      onDragEnter={onCardDragEnter}
      onDragLeave={onCardDragLeave}
      onDragOver={onCardDragOver}
      onDrop={onCardDrop}
      onFocusCapture={onCardFocus}
      onContextMenu={handleContextMenu}
    >
      <button
        aria-pressed={selection?.on}
        className={row ? 'focus-ring flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded text-left' : 'focus-ring focus-visible:!outline-offset-2 row-span-3 grid w-full grid-cols-1 grid-rows-subgrid rounded-floating text-left'}
        data-project-card={project.id}
        onClick={(event) => { if (selection) selection.onToggle(event.shiftKey); else onOpen(project.id); }}
        onFocus={onOpenIntent}
        onKeyDown={(event) => {
          if (
            !event.defaultPrevented &&
            !event.altKey &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.shiftKey &&
            !event.nativeEvent.isComposing &&
            event.key === 'F2' && !selection
          ) {
            event.preventDefault();
            renameReturnTarget.current = () => cardButton.current;
            renameOpen.current = true;
            setRenaming(true);
            return;
          }
          onCardKeyDown?.(event);
        }}
        onPointerDown={onOpenIntent}
        onPointerEnter={onOpenIntent}
        ref={cardButton}
        tabIndex={cardTabIndex}
        type="button"
      >
        {row ? <>{mark}{row(marks)}</> : <><div className="relative aspect-[4/3] w-full overflow-hidden rounded-floating bg-inset transition-[filter] duration-150 ease-pro group-hover:brightness-[1.04]" data-project-card-cover-frame>
          {cover.length > 0 ? (
            <ProjectCardMosaic cover={cover} projectId={project.id} showWholePhoto={documentCount === 1 && summary.allPhotos} />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 text-muted">
              <FolderKanban aria-hidden="true" className="h-8 w-8" />
              {documentCount === 0 ? <span className="text-[12px] text-secondary" data-project-card-empty-drop>{PROJECT_CARD_COPY.dropHere}</span> : null}
            </div>
          )}
          {mark ? <span className="absolute left-2 top-2">{mark}</span> : null}
        </div>
        <div className="flex min-w-0 items-start gap-1.5 px-1 pt-2">
          <span className="flex h-[18px] shrink-0 items-center gap-1.5 empty:hidden">{marks}</span>
          <span
            className="line-clamp-2 min-w-0 break-words text-[13px] font-medium leading-[18px] text-primary"
            data-project-card-name={project.id}
            title={project.name}
          >
            {project.name}
          </span>
          {/* Sync-badge slot: hosted + backup-enabled projects only; plain cards stay clean. */}
          <span className="flex h-[18px] shrink-0 items-center empty:hidden"><ProjectCardSyncBadge project={project} /></span>
        </div>
        <div className="flex min-w-0 flex-col gap-1 px-1 pb-2 pt-1">
          {/* "9 photos · Edited 2 hours ago · Exported" is wider than a 184 px card: an exported line wraps rather than clip the word it was added to say. */}
          <p className={`numeric text-[11px] text-secondary ${hubStatus && exportedMark ? 'break-words' : 'truncate'}`} data-project-card-meta={project.id}
            title={PROJECT_CARD_COPY.cardDates(project.updatedAt, project.createdAt)}>
            {meta}{hubStatus && exportedMark ? PROJECT_CARD_COPY.exportedMeta : ''}
          </p>
          {/* The seat is held before the counts are read, so the card never grows. */}
          {hubStatus && documentCount > 0 ? <span className="mt-0.5 block h-1" data-project-card-stages={project.id}
            {...(standing?.parts ? { role: 'img', 'aria-label': PROJECT_OVERVIEW_COPY.bar(standing.counts), title: PROJECT_OVERVIEW_COPY.bar(standing.counts) } : {})}>
            {standing?.parts ? <ProjectStageBar parts={standing.parts} /> : null}
          </span> : null}
        </div></>}
      </button>

      <div className={row ? 'min-w-0 w-[200px] shrink-0' : 'contents'}>
      {row && hubStatus && exportedMark && !shownIngestPhase ? <span className="px-1.5 text-[12px] text-secondary">{PROJECT_CARD_COPY.exported}</span> : null}
      {!shownIngestPhase ? hubStatus
        ? <CardHubWaiting project={project} cull={cull} onOpen={onOpen} tabIndex={cardTabIndex} />
        : (waitingInputs?.jobs?.length || waitingInputs?.looks?.length)
          ? <CardLookWaiting project={project} inputs={waitingInputs} cull={cull} onOpen={onOpen} tabIndex={cardTabIndex} />
          : <CardWaitingStrip projectId={project.id} status={cull} secondaryWaiting={null} onOpen={onOpen} tabIndex={cardTabIndex} />
        : null}

      {/* Before the total is known, preparation is a status. Once adding starts,
          the progressbar owns its numeric attributes while Stop stays a sibling. It takes the
          waiting line's place under the name, so the card still says which project is being filled. */}
      {shownIngestPhase ? (
        <div className="flex items-center gap-2 px-1 pb-1" data-project-card-ingest={project.id}>
          {addingProgress ? (
            <div className="min-w-0 flex-1">
              <div
                aria-busy="true"
                aria-label={progressCopy?.label}
                aria-valuemax={addingProgress.total}
                aria-valuemin={0}
                aria-valuenow={addingProgress.done}
                aria-valuetext={progressCopy?.text}
                role="progressbar"
              >
                <div className="h-1 w-full overflow-hidden rounded-full bg-input">
                  <ProgressFill percent={progressPercent} />
                </div>
              </div>
              <p className="numeric mt-1 text-[11px] text-secondary" role={shownIngestPhase === 'stopping' ? 'status' : undefined}>
                {shownIngestPhase === 'stopping' ? PROJECT_CARD_COPY.importStopping : `${progressCopy?.text}…`}
              </p>
            </div>
          ) : (
            <ProgressStatus className="min-w-0 flex-1 text-[11px] text-secondary" phase={shownIngestPhase}
              text={shownIngestPhase === 'stopping'
                ? PROJECT_CARD_COPY.importStopping
                : ingestProgress ? projectIngestScanning(ingestProgress.done) : PROJECT_CARD_COPY.importPreparing} />
          )}
          {onStopIngest ? (
            <button
              aria-disabled={shownIngestPhase === 'stopping' || undefined}
              aria-label={projectCardStopLabel(project.name, shownIngestPhase)}
              className={SECONDARY}
              data-ingest-stop="true"
              onBlur={(event) => { if (event.relatedTarget) stopHeldFocus.current = false; }}
              onClick={() => { if (shownIngestPhase !== 'stopping') onStopIngest(); }}
              onFocus={() => { stopHeldFocus.current = true; }}
              title={shownIngestPhase === 'preparing' ? PROJECT_CARD_COPY.stopPreparingTooltip : INGEST_STOP_TOOLTIP}
              type="button"
            >
              {INGEST_STOP_LABEL}
            </button>
          ) : null}
        </div>
      ) : null}
      </div>

      {selection ? (row ? <span aria-hidden="true" className="w-7 shrink-0" /> : null) : <DropdownMenu.Root onOpenChange={(open) => {
        if (open) { menuProjectCreatedAt.current = project.createdAt; contextOpener.current = null; setPointerAt(null); }
        setMenuOpen(open);
      }} open={menuOpen}>
        <DropdownMenu.Trigger asChild>
          <button
            aria-label={`Project actions for ${project.name}`}
            className={
              (row ? 'shrink-0 ' : 'absolute right-1.5 top-1.5 ') + 'focus-ring grid h-7 w-7 place-items-center rounded bg-panel-raised text-primary transition-opacity duration-150 ease-pro hover:bg-hover hover:text-primary focus-visible:opacity-100 data-[state=open]:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10 [@media(pointer:coarse)]:opacity-100 ' +
              (menuOpen ? 'opacity-100' : 'opacity-0')
            }
            data-project-card-menu={project.id}
            title={PROJECT_CARD_COPY.menuTitle}
            onClick={(event) => event.stopPropagation()}
            ref={menuTrigger}
            tabIndex={cardTabIndex}
            type="button"
          >
            <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
          </button>
        </DropdownMenu.Trigger>
        {pointerAt ? (
          <DropdownMenu.Trigger asChild>
            <span
              aria-hidden="true"
              className="pointer-events-none fixed h-0 w-0"
              data-project-card-menu-pointer-anchor={project.id}
              style={{ left: pointerAt.x, top: pointerAt.y }}
            />
          </DropdownMenu.Trigger>
        ) : null}
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align={pointerAt ? 'start' : 'end'}
            {...MENU_PLACEMENT}
            className={'min-w-[160px] ' + MENU_SURFACE_CLASS}
            data-project-card-menu-anchor={pointerAt ? 'pointer' : 'button'}
            sideOffset={pointerAt ? 0 : 4}
            onCloseAutoFocus={event => {
              const opener = contextOpener.current;
              contextOpener.current = null;
              // A right-click anchors the menu to a bare point, which cannot take focus back: return it to the card.
              const handedOff = duplicateHandoff.current || renameHandoff.current || deleteHandoff.current;
              if (opener?.isConnected && !handedOff && (!document.activeElement || document.activeElement === document.body)) {
                event.preventDefault();
                opener.focus({ preventScroll: true });
              }
              if (duplicateHandoff.current) { event.preventDefault(); duplicateHandoff.current = false; }
              if (renameHandoff.current) { event.preventDefault(); renameHandoff.current = false; }
              if (deleteHandoff.current) { event.preventDefault(); deleteHandoff.current = false; }
            }}
          >
            <DropdownMenu.Item
              className={MENU_ITEM}
              data-project-card-rename={project.id}
              onSelect={() => { renameReturnTarget.current = () => menuTrigger.current; renameHandoff.current = true; renameOpen.current = true; setRenaming(true); }}
            >
              <MenuIcon icon={Pencil} />
              {PROJECT_CARD_COPY.cardRename}
            </DropdownMenu.Item>
            <RefusableMenuItem
              className={MENU_ITEM}
              data={{ 'data-project-duplicate': project.id }}
              label={PROJECT_CARD_COPY.cardDuplicate}
              onSelect={handleDuplicate}
              refusal={shopReadyRunning ? SHOP_READY_RUNNING_REFUSAL : duplicateBusy ? PROJECT_CARD_COPY.duplicateRefusal : null}
            >
              <MenuIcon icon={Copy} />
              {PROJECT_CARD_COPY.cardDuplicate}
            </RefusableMenuItem>
            <ProjectColorSubmenu
              colorTag={project.colorTag}
              itemAttributes={(colorTag) => colorTag ? { 'data-project-set-color': `${project.id}:${colorTag}` } : { 'data-project-clear-color': project.id }}
              itemClassName={MENU_ITEM}
              onColor={handleColor}
              trigger={<>
                <MenuIcon icon={Palette} />
                {PROJECT_CARD_COPY.colorLabel}
                <ChevronRight aria-hidden="true" className="ml-auto h-3.5 w-3.5" />
              </>}
              triggerClassName={MENU_ITEM}
            />
            {menuExtras?.map(({ icon: Icon, key, label, onSelect, opensDialog }) => (
              <DropdownMenu.Item className={MENU_ITEM} data-project-card-extra={key} key={key}
                onSelect={() => { if (opensDialog) duplicateHandoff.current = true; onSelect(menuTrigger.current); }}>
                <MenuIcon icon={Icon} />
                {label}
              </DropdownMenu.Item>
            ))}
            {/* Refused only while this card is adding photos; like the project's own menu, the row stays focusable and says why. */}
            <RefusableMenuItem
              className={MENU_ITEM}
              data={{ 'data-project-card-archive': project.id }}
              label={PROJECT_CARD_COPY.cardArchive}
              onSelect={handleArchive}
              refusal={ingestRefusal}
            >
              <MenuIcon icon={Archive} />
              {PROJECT_CARD_COPY.cardArchive}
            </RefusableMenuItem>
            <DropdownMenu.Separator className={MENU_SEPARATOR_CLASS} />
            <RefusableMenuItem
              className={DANGER_MENU_ITEM}
              data={{ 'data-project-card-delete': project.id }}
              label={PROJECT_CARD_COPY.cardDelete}
              onSelect={() => { deleteHandoff.current = true; setDeleting(true); }}
              refusal={ingestRefusal}
            >
              <MenuIcon icon={Trash2} />
              {PROJECT_CARD_COPY.cardDelete}
            </RefusableMenuItem>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>}

      <ConfirmDialog body={deleting ? projectDeleteConfirmationBody(project) : ''} confirmLabel={PROJECT_LIFECYCLE_COPY.deleteConfirm}
        facts={PROJECT_DELETE_FACTS(documentCount)} failureMessage={PROJECT_LIFECYCLE_COPY.failure} icon={Trash2} onConfirm={confirmDelete}
        onOpenChange={setDeleting} open={deleting} subtitle={project.name} title={PROJECT_LIFECYCLE_COPY.deleteTitle} tone="danger" />

      {renaming ? <CardRenameDialog name={project.name} onClose={closeRename} onSave={handleRename}
        photoCount={documentCount} returnFocus={() => renameReturnTarget.current()} /> : null}

      {/* Dashed-accent drop affordance while a file drag hovers the card, naming the project the drop adds to. */}
      {dropActive ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-floating border-2 border-dashed border-accent bg-accent-veil p-2"
          data-project-card-drop-ring
        >
          <span className="max-w-full truncate rounded bg-panel-raised px-2.5 py-1 text-[12px] font-medium text-primary shadow-lg">{PROJECT_CARD_COPY.dropToAdd(project.name)}</span>
        </div>
      ) : null}
    </div>
  );
}
