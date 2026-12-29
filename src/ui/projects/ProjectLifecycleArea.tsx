import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { projectsInView, type ProjectLifecycleView } from '@/lib/library/projectLifecycle';
import { formatRecentRelativeTime } from '@/lib/library/recentAssetView';
import { foldSearchText } from '@/lib/library/searchFold';
import { countNoun, countText } from '@/lib/shell/copyFormat';
import { exactTimeTitle } from '@/lib/shell/timeFormat';
import { useLibraryStore } from '@/state/libraryStore';
import { useEditorStore } from '@/state/editorStore';
import { FolderKanban, Search, X } from 'lucide-react';
import { Trash2 } from '@/ui/icons/startupIcons';
import { ConfirmDialog, Tooltip } from '@/ui/primitives';
import { HubEmptyState } from '@/ui/hub/HubEmptyState';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { isFolderBeingRead, photosArriving, type PhotosArriving } from '@/lib/library/photosArriving';
import type { NotificationPolicy, ShowNotification } from '@/lib/platform/notifications';
import { inProjectTurn, newestLibraryChange, projectChangeUndone, useNewestLibraryChange } from '@/state/projectUndoStack';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { BUTTON_SEGMENT, SEGMENT_TRACK } from '@/ui/primitives/buttonStyles';
import { Spot } from '@/ui/primitives/Spot';
import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { formatBytes } from '@/lib/document/documentStats';
import { PROJECT_PERMANENT_DELETE_FACTS } from './projectDeleteCopy';
import { PROJECT_DOCUMENT_SELECTION_COPY, projectSizeText } from './projectDetailCopy';
import { UNDO_CARD, undoCard, undoProjectGridChange } from './projectGridUndo';
import { PROJECT_LIFECYCLE_COPY as COPY } from './projectLifecycleCopy';
import { FindFieldKeyCap, PAGE_FIND_FIELD } from './findField';
import { DANGER_GHOST, ICON_GHOST, SECONDARY } from './projectButtonStyles';
import { linkedPhotoCount, pickCoverThumbnails, projectLocalStorageBytes } from './browserModel';
import { PROJECT_COLOR_HEX } from './projectColor';
import { useLibraryThumbnailSource } from './useLibraryThumbnailSource';

/**
 * ⌘Z of the project list: the newest change to a project itself, whichever project. While that is an Archive or a move
 * to Recently deleted, a bar names it, with Undo. On the Hub it floats over the foot of the list, so archiving one
 * project never moves the next one under the pointer.
 */
export function ProjectLifecycleNotice({ floating = false }: { floating?: boolean }) {
  const actions = useCanvasActions();
  const newest = useNewestLibraryChange();
  const kind = newest?.field === 'deletedAt' ? 'deleted' : newest?.field === 'archivedAt' ? 'archived' : null;
  const project = useLibraryStore(state => state.projects.find(item => item.id === newest?.projectId));
  // A set archived together has a notice of its own. Nothing to say once the project came back or moved on some other way, or when the step was bringing it back.
  const shown = kind !== null && !newest!.kept && project?.[newest!.field as 'archivedAt' | 'deletedAt'] !== undefined && (kind === 'deleted' || project.deletedAt === undefined);
  const undo = useLibraryUndo((message, policy = UNDO_CARD, failed = false) => actions?.showToast(message, failed ? 'error' : 'info', undefined, undefined, policy), actions?.showToast);
  if (!shown || !newest) return null;
  return <LifecycleUndoBar key={`${kind}:${project!.id}`} floating={floating} kind={kind!} project={project!} undo={() => undo(newest)} />;
}

/** Listens for ⌘Z on the list and returns the bar's own Undo, which takes back the change it was shown for and throws when it fails. */
function useLibraryUndo(say: (message: string, policy?: NotificationPolicy, failed?: boolean) => void, show?: ShowNotification): (asked: ProjectChange) => Promise<void> {
  const tell = useRef(say);
  tell.current = say;
  const notify = useRef(show);
  notify.current = show;
  // Leaving the Hub (or opening it from the editor) withdraws the offer, like opening a project.
  useEffect(() => useEditorStore.subscribe((state, before) => {
    if (state.hubOpen !== before.hubOpen && useLibraryStore.getState().hubProjectId === null) useLibraryStore.getState().clearLifecycleUndo();
  }), []);
  useEffect(() => {
    // Bubble phase, after every surface's own handler: one that handled Cmd+Z marks it
    // defaultPrevented. Acts only on the hub's project list, never on a surface that owns Undo.
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey || !(event.metaKey || event.ctrlKey)
        || event.key.toLowerCase() !== 'z' || !useEditorStore.getState().hubOpen || useLibraryStore.getState().hubProjectId !== null
        || ownsUndo(event.target) || document.querySelector(OPEN_MODAL)) return;
      event.preventDefault();
      // The import is the last thing the person did, into whichever project: nothing older is passed off for it.
      const arriving = photosArriving();
      if (arriving) { stillAdding(arriving, notify.current, tell.current); return; }
      if (isFolderBeingRead()) { tell.current(PROJECT_DOCUMENT_SELECTION_COPY.stillAdding); return; }
      const newest = newestLibraryChange();
      if (!newest) { tell.current(COPY.nothingToUndo); return; }
      void takeBackInLibrary(newest).then(message => { if (message) tell.current(message, undoCard(newest)); }, () => tell.current(COPY.failure, UNDO_CARD, true));
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, []);
  return async asked => {
    const arriving = photosArriving(asked.projectId);
    if (arriving) { stillAdding(arriving, notify.current, tell.current); return; }
    const message = await takeBackInLibrary(asked);
    if (message) tell.current(message, undoCard(asked));
  };
}

/** Says that photos are still arriving, with a way to stop them. Undo waits: an import is a step only once it ended. */
function stillAdding(arriving: PhotosArriving, show: ShowNotification | undefined, say: (message: string) => void): void {
  const plain = () => say(PROJECT_DOCUMENT_SELECTION_COPY.stillAdding);
  if (show) void import('./stillAddingPhotos').then(({ tellStillAdding }) => tellStillAdding(arriving, show), plain); else plain();
}

/** Null when another press took it back first. The name tells which project it was: the list shows many. */
export function takeBackInLibrary(change: ProjectChange): Promise<string | null> {
  return inProjectTurn(change.projectId, async () => {
    if (projectChangeUndone(change)) return null;
    if (photosArriving(change.projectId)) return PROJECT_DOCUMENT_SELECTION_COPY.stillAdding;
    const message = await undoProjectGridChange(change, true);
    const name = useLibraryStore.getState().projects.find(project => project.id === change.projectId)?.name;
    return name === undefined || change.kept ? message : COPY.undoneIn(name, message);
  });
}

/** Kept for existing importers: the delete bar is now the lifecycle bar. */
export const ProjectDeletionNotice = ProjectLifecycleNotice;

/** Surfaces with their own Undo or text editing: the lifecycle Cmd+Z never acts inside them. */
const OWNS_UNDO = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], canvas, '
  + '[role="grid"], [role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"], '
  + '[data-project-doc-grid], [data-project-families-grid]';
const OPEN_MODAL = '[role="dialog"][aria-modal="true"], [role="alertdialog"], [role="dialog"][data-state="open"]';
function ownsUndo(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable || target.closest(OWNS_UNDO) !== null);
}
/** After a failed action: return focus to its control only when focus was lost (on body or nowhere), never when the person moved it. */
function refocusIfLost(control: HTMLElement | null | undefined) {
  if (document.activeElement === null || document.activeElement === document.body) control?.focus();
}

function LifecycleUndoBar({ floating, kind, project, undo: takeBack }: { floating: boolean; kind: 'archived' | 'deleted'; project: LibraryProject; undo: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const undoButton = useRef<HTMLButtonElement>(null);
  const undo = async () => {
    if (busy) return;
    setBusy(true); setError(false);
    try { await takeBack(); }
    catch { setError(true); refocusIfLost(undoButton.current); }
    finally { setBusy(false); }
  };
  // Withdraws the offer only; the project is still in Archived or Recently deleted. Focus moves on to the list.
  const dismiss = (control: HTMLElement) => {
    if (busy) return;
    const ownerDocument = control.ownerDocument;
    const held = ownerDocument.activeElement === control;
    useLibraryStore.getState().clearLifecycleUndo();
    if (held) requestAnimationFrame(() => {
      if (ownerDocument.activeElement !== ownerDocument.body) return;
      ownerDocument.querySelector<HTMLElement>('button[data-project-card][tabindex="0"], [data-project-scope] button[aria-current="page"], [data-project-create]')?.focus();
    });
  };
  const bar = <div className={`flex flex-wrap items-center gap-2 ${floating
    ? 'floating-material pointer-events-auto min-w-0 max-w-full rounded-floating py-1.5 pl-4 pr-1.5 shadow-floating animate-fade-in' : 'border-b border-border bg-panel-raised px-4 py-2'}`}
    data-project-deleted-notice={kind === 'deleted' ? true : undefined} data-project-lifecycle-notice={kind}>
    <p className="min-w-0 max-w-full truncate text-[12px] text-primary" role="status" title={project.name}>
      {kind === 'deleted' ? COPY.deletedNotice(project.name) : COPY.archivedNotice(project.name)}</p>
    <button aria-disabled={busy} className={SECONDARY} onClick={() => void undo()} ref={undoButton} type="button">{COPY.undo}</button>
    <Tooltip content={COPY.dismissUndo} side="bottom">
      <button aria-disabled={busy} aria-label={COPY.dismissUndo} className={`${ICON_GHOST} ml-auto`} data-project-lifecycle-dismiss
        onClick={event => dismiss(event.currentTarget)} type="button"><X aria-hidden="true" className="h-3.5 w-3.5" /></button>
    </Tooltip>
    {error ? <p className="text-[12px] text-primary" role="alert">{COPY.failure}</p> : null}
  </div>;
  return floating
    ? <div className="pointer-events-none absolute inset-x-4 bottom-[max(1rem,var(--hub-notice-lift,0px))] z-[25] flex justify-center" data-project-lifecycle-float="true">{bar}</div>
    : bar;
}

/** More rows than fit a 1280 by 720 window: from here a list gets its own search field. */
const FIND_FROM_ROWS = 8;

/** The scope switch: one segmented control, the current view marked with `aria-current`. */
export function ProjectLifecycleNavigation({ view, onChange, counts }: {
  view: ProjectLifecycleView;
  onChange: (view: ProjectLifecycleView) => void;
  counts: Record<Exclude<ProjectLifecycleView, 'active'>, number>;
}) {
  return <nav aria-label={COPY.views} className={SEGMENT_TRACK} data-project-scope>
    {(['active', 'archived', 'deleted'] as const).map(value => {
      const count = value === 'active' ? 0 : counts[value];
      return <button aria-current={value === view ? 'page' : undefined} aria-description={count > 0 ? countNoun(count, 'project') : undefined}
        className={BUTTON_SEGMENT} key={value} onClick={() => onChange(value)} type="button">
        {COPY[value]}{count > 0 ? <span aria-hidden="true" className="numeric ml-1 text-[11px] text-muted">{countText(count)}</span> : null}
      </button>;
    })}
  </nav>;
}

export function ProjectLifecycleList({ view, searchHitId, onNavigateView }: {
  view: Exclude<ProjectLifecycleView, 'active'>;
  searchHitId?: string;
  onNavigateView?: (view: ProjectLifecycleView) => void;
}) {
  const projects = useLibraryStore(state => state.projects);
  const [target, setTarget] = useState<LibraryProject | null>(null);
  // Restores run one after another; pressing another row's Restore meanwhile waits its turn instead of doing nothing.
  const pending = useRef<ReadonlySet<string>>(new Set());
  const [pendingIds, setPendingIds] = useState(pending.current);
  const lastRestore = useRef(Promise.resolve());
  const [error, setError] = useState(false);
  // The one just archived or deleted is the one a person comes here for.
  const inView = useMemo(() => projectsInView(projects, view).sort((a, b) => sortTime(b, view) - sortTime(a, view)), [projects, view]);
  const [find, setFind] = useState('');
  const findField = useRef<HTMLInputElement>(null);
  // A field on a handful of rows only adds noise; it stays while it narrows the list, even as rows leave.
  const findOffered = inView.length > FIND_FROM_ROWS || (find !== '' && inView.length > 0);
  const shown = useMemo(() => {
    const words = foldSearchText(find).split(' ').filter(Boolean);
    // A project the Hub's search led here shows whatever was typed before.
    return words.length === 0 ? inView : inView.filter(project => project.id === searchHitId
      || words.every(word => foldSearchText(project.name).includes(word)));
  }, [find, inView, searchHitId]);
  // Every row's buttons share their words, so each is described by its project's name.
  const rowId = useId();
  const searchHit = useRef<HTMLLIElement>(null);
  const [restored, setRestored] = useState<{ name: string; view: 'archived' | 'deleted'; toArchived: boolean } | null>(null);
  const section = useRef<HTMLElement>(null);
  const notice = useRef<HTMLParagraphElement>(null);
  const focusAfter = useRef<{ id: string | null } | null>(null);
  const deleteNeighbour = useRef<string | null>(null);
  const viewEpoch = useRef(0);
  // Leaving counts too: the hub unmounts this list on a view change, and a Restore still waiting its turn must not run then.
  useEffect(() => { setRestored(null); return () => { viewEpoch.current += 1; }; }, [view]);
  useLayoutEffect(() => {
    const want = focusAfter.current;
    if (!want || !restored) return;
    focusAfter.current = null;
    const row = want.id === null ? null : Array.from(section.current?.querySelectorAll<HTMLElement>('[data-project-row]') ?? []).find(el => el.dataset.projectRow === want.id);
    (row?.querySelector<HTMLElement>('button') ?? notice.current)?.focus();
  }, [restored]);
  useLayoutEffect(() => {
    searchHit.current?.focus({ preventScroll: true });
    searchHit.current?.scrollIntoView?.({ block: 'nearest' });
  }, [searchHitId]);
  const markPending = (id: string, waiting: boolean) => {
    const next = new Set(pending.current);
    if (waiting) next.add(id); else next.delete(id);
    pending.current = next;
    setPendingIds(next);
  };
  const restore = async (id: string) => {
    if (pending.current.has(id)) return;
    // A failure or notice from the restore this one waits for stays until a fresh start.
    if (pending.current.size === 0) { setError(false); setRestored(null); }
    markPending(id, true);
    const epoch = viewEpoch.current;
    const index = shown.findIndex(item => item.id === id);
    const pressed = shown[index];
    const name = pressed?.name ?? '';
    const toArchived = view === 'deleted' && pressed?.archivedAt !== undefined;
    const row = Array.from(section.current?.querySelectorAll<HTMLElement>('[data-project-row]') ?? []).find(el => el.dataset.projectRow === id);
    const focusInside = !!row && row.contains(document.activeElement);
    const neighbour = (shown[index + 1] ?? shown[index - 1])?.id ?? null;
    const before = lastRestore.current;
    let settle!: () => void;
    lastRestore.current = new Promise<void>(resolve => { settle = resolve; });
    try {
      if (pending.current.size > 1) {
        await before;
        if (viewEpoch.current !== epoch) return;
        // Only the archive or deletion the person pressed on: not a row since gone, or archived or deleted again.
        const now = projectsInView(useLibraryStore.getState().projects, view).find(item => item.id === id);
        if (!pressed || now?.createdAt !== pressed.createdAt || lifecycleTime(now, view) !== lifecycleTime(pressed, view)) return;
      }
      const result = view === 'deleted'
        ? await useLibraryStore.getState().restoreDeletedProject(id)
        : await useLibraryStore.getState().archiveProject(id, false);
      if (viewEpoch.current === epoch) {
        // Done here or already done by another tab: say so. Gone or moved elsewhere: say it could not be updated.
        const done = result === undefined || result.status === 'changed' || (result.status === 'no-op'
          && result.project.deletedAt === undefined && (view === 'deleted' || result.project.archivedAt === undefined));
        if (done) {
          const active = document.activeElement;
          // Not when the person has since moved on, for example to the next row's Restore.
          const focusStill = active === null || active === document.body || !!row?.contains(active);
          focusAfter.current = focusInside && focusStill ? { id: neighbour } : null;
          setRestored({ name, view, toArchived });
        } else {
          setError(true);
        }
      }
    } catch {
      setError(true);
      refocusIfLost(Array.from(section.current?.querySelectorAll<HTMLElement>('[data-project-row]') ?? []).find(el => el.dataset.projectRow === id)?.querySelector<HTMLElement>('button'));
    }
    finally { markPending(id, false); settle(); }
  };
  const permanentDeleteFocusFallback = () => {
    const neighbourId = deleteNeighbour.current;
    deleteNeighbour.current = null;
    const rows = Array.from(section.current?.querySelectorAll<HTMLElement>('[data-project-row]') ?? []);
    const neighbour = neighbourId === null ? null : rows.find(el => el.dataset.projectRow === neighbourId) ?? null;
    return (neighbour ?? rows[0])?.querySelector<HTMLElement>('button')
      ?? document.querySelector<HTMLElement>('[data-project-scope] button[aria-current="page"]')
      ?? document.querySelector<HTMLElement>('[data-project-scope] button');
  };
  return <section className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 pt-2" aria-busy={pendingIds.size > 0} aria-label={COPY[view]} data-activity-clearance="true" ref={section}>
    {restored ? <div className="mb-2 mt-1 flex flex-wrap items-center gap-2">
      <p className="text-[12px] font-medium text-primary outline-none" data-project-lifecycle-restored ref={notice} role="status" tabIndex={-1}>
        {restored.toArchived ? COPY.restoredArchivedNotice(restored.name) : restored.view === 'deleted' ? COPY.restoredNotice(restored.name) : COPY.unarchivedNotice(restored.name)}</p>
      {onNavigateView ? <button className={SECONDARY} onClick={() => onNavigateView(restored.toArchived ? 'archived' : 'active')} type="button">
        {restored.toArchived ? COPY.goToArchived : COPY.goToActive}
      </button> : null}
    </div> : null}
    {inView.length > 0 ? <p className="max-w-3xl text-[12px] text-secondary">{view === 'deleted' ? COPY.retained : COPY.archivedDescription}</p> : null}
    {error ? <p role="alert" className="mt-3 text-[12px] text-primary">{COPY.failure}</p> : null}
    {findOffered ? <div className="mt-4 flex items-center gap-3">
      <label className="relative w-[240px]">
        <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
        <input {...PAGE_FIND_FIELD} aria-keyshortcuts="/" aria-label={COPY.find(view)} autoComplete="off"
          className={TEXT_FIELD_CLASS.panel + ' peer pl-8 pr-2 placeholder-shown:pr-7'}
          data-lifecycle-find={view} onChange={event => setFind(event.currentTarget.value)}
          onKeyDown={event => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
            event.preventDefault();
            if (find) setFind(''); else event.currentTarget.blur();
          }}
          placeholder={COPY.findPlaceholder} ref={findField} type="text" value={find} />
        {find ? null : <FindFieldKeyCap />}
      </label>
      <p aria-atomic="true" aria-live="polite" className={shown.length < inView.length ? 'numeric text-[11px] text-secondary' : 'sr-only'} data-lifecycle-find-count>
        {shown.length < inView.length ? COPY.findCount(shown.length, inView.length) : ''}</p>
    </div> : null}
    {inView.length > 0 && shown.length === 0 ? <div className="flex max-w-3xl flex-col items-center px-6 py-16 text-center text-[13px] text-secondary" data-lifecycle-find-empty>
      <Spot className="mb-4 text-secondary" name="searchMiss" size={120} />
      <p className="max-w-md break-words">{COPY.findEmpty(view, find.trim())}</p>
      <button className={`${SECONDARY} mt-4`} onClick={() => { findField.current?.focus(); setFind(''); }} type="button">{COPY.findClear}</button>
    </div> : shown.length === 0 ? <HubEmptyState description={view === 'deleted' ? COPY.emptyDeletedDescription : COPY.emptyArchivedDescription}
      spot={view === 'deleted' ? 'deleted' : 'archive'} title={view === 'deleted' ? COPY.emptyDeleted : COPY.emptyArchived}
      wrapperProps={{ 'data-lifecycle-empty': view }} /> :
      <ul className="mt-5 max-w-3xl space-y-3">{shown.map(project => <li className="focus-ring flex flex-wrap items-center gap-3 rounded-floating bg-panel-raised p-3"
        data-project-archive-search-hit={project.id === searchHitId ? true : undefined}
        data-project-row={project.id}
        key={project.id} ref={project.id === searchHitId ? searchHit : undefined} tabIndex={project.id === searchHitId ? -1 : undefined}>
        <LifecycleRowThumbnail project={project} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            {project.colorTag ? (
              <span
                aria-label={`Color label ${project.colorTag}`}
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                data-project-row-color={project.colorTag}
                role="img"
                style={{ backgroundColor: PROJECT_COLOR_HEX[project.colorTag] }}
              />
            ) : null}
            <p className="min-w-0 break-words text-[13px] font-medium text-primary" id={`${rowId}-${project.id}`}>{project.name}</p>
          </div>
          <p className="numeric text-[12px] text-secondary" data-project-row-meta={project.id} title={exactTimeTitle(lifecycleTime(project, view))}>{lifecycleRowMeta(project, view)}</p>
        </div>
        <button aria-describedby={`${rowId}-${project.id}`} aria-disabled={pendingIds.has(project.id)} className={SECONDARY} onClick={() => void restore(project.id)} type="button">{view === 'deleted' ? COPY.restore : COPY.unarchive}</button>
        {view === 'deleted' ? <button aria-describedby={`${rowId}-${project.id}`} aria-disabled={pendingIds.has(project.id)} className={DANGER_GHOST} onClick={() => {
          if (pendingIds.has(project.id)) return;
          const index = shown.findIndex(item => item.id === project.id);
          deleteNeighbour.current = (shown[index + 1] ?? shown[index - 1])?.id ?? null;
          setTarget(project);
        }} type="button">{COPY.permanent}</button> : null}
      </li>)}</ul>}
    <ConfirmDialog body={target ? COPY.permanentBody(target.name) : ''} confirmLabel={COPY.permanentConfirm}
      facts={PROJECT_PERMANENT_DELETE_FACTS(target?.documents.length ?? 0)} failureMessage={COPY.failure} icon={Trash2}
      returnFocusFallback={permanentDeleteFocusFallback} subtitle={target?.name} tone="danger"
      onConfirm={async () => {
        if (!target) return;
        const index = shown.findIndex(item => item.id === target.id);
        deleteNeighbour.current = (shown[index + 1] ?? shown[index - 1])?.id ?? null;
        await useLibraryStore.getState().permanentlyDeleteProject(target.id, target.deletedAt);
        setTarget(null);
      }}
      onOpenChange={open => { if (!open) setTarget(null); }} open={target !== null} title={COPY.permanentTitle} />
  </section>;
}

function lifecycleTime(project: LibraryProject, view: Exclude<ProjectLifecycleView, 'active'>): number | undefined {
  return view === 'deleted' ? project.deletedAt : project.archivedAt;
}

/** A missing or damaged time sorts last. */
function sortTime(project: LibraryProject, view: Exclude<ProjectLifecycleView, 'active'>): number {
  const at = lifecycleTime(project, view);
  return at !== undefined && Number.isFinite(at) ? at : 0;
}

function lifecycleRowMeta(project: LibraryProject, view: Exclude<ProjectLifecycleView, 'active'>): string {
  const count = project.documents.length;
  const timestamp = lifecycleTime(project, view);
  if (timestamp === undefined || !Number.isFinite(timestamp)) return COPY.photos(count);
  const when = formatRecentRelativeTime(timestamp);
  // The hub's Stored size measure; a legacy photo whose size was never recorded leaves the figure out.
  const bytes = count > 0 ? projectLocalStorageBytes(project) : null;
  const size = bytes === null ? null : projectSizeText(formatBytes(bytes), linkedPhotoCount(project.documents), count);
  return view === 'deleted' ? COPY.deletedMeta(count, when, size) : COPY.archivedMeta(count, when, size);
}

/** The newest photo with a stored thumbnail, else the card's folder glyph, so every name starts at the same place. */
function LifecycleRowThumbnail({ project }: { project: LibraryProject }) {
  const cover = pickCoverThumbnails(project.documents)[0];
  const source = useLibraryThumbnailSource(cover?.thumbnail);
  if (!cover) {
    return <div aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded bg-inset text-muted" data-project-row-thumbnail-empty={project.id}>
      <FolderKanban className="h-4 w-4" />
    </div>;
  }
  return <div aria-hidden="true" className="h-10 w-10 shrink-0 overflow-hidden rounded bg-inset" data-project-row-thumbnail={project.id}>
    {source ? <img alt="" className="block h-full w-full object-cover" decoding="async" src={source} /> : null}
  </div>;
}
