/**
 * File ▸ Open Recent: the same pieces of work as the hub's Recents, in the same words, opened the same way.
 * A plain file opens from here, because its access can be refused and tried again: a retained attempt pins its
 * original row through search and list changes without replacing its exact handle by filename, and
 * useRecentFileReopenWorkflow owns retirement and truthful native-open outcomes. Anything else closes the
 * dialog first and says what went wrong in a notice, as in Recents.
 */

import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from 'react';

import { Clock, FileUp, FolderOpen, Image as OriginalIcon, X } from 'lucide-react';

import { supportsFileSystemAccess } from '@/lib/platform/fsAccess';
import { canOpenFileAgain, openFileAgain } from '@/lib/platform/openedFilesAgain';
import { recentAssetId } from '@/lib/library/libraryDb';
import { formatRecentExactTime, recentLibraryHandle, recentLibraryLink } from '@/lib/library/recentAssetView';
import { getHiddenRecentWorkSnapshot, subscribeHiddenRecentWork } from '@/lib/recent/hiddenRecentWork';
import type { RecentFileEntry, RecentFilesEmptyState } from '@/lib/recent/recentFiles';
import { recentFilesEmptyState } from '@/lib/recent/recentFilesCopy';
import { useLibraryStore } from '@/state/libraryStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { removeRecentFile } from '@/state/removeRecentFile';
import { useOptionalCanvasActions, type OpenFileResult } from '@/ui/canvas/CanvasActionsContext';
import { useWaitingRecovery } from '@/ui/canvas/hooks/useRecoveryCheckpointsWaiting';
import { RECENT_WORK_COPY } from './recent/recentWorkCopy';
import { canRemoveRecentWork, filterRecentWork, isSavedUnder, recentWork, type RecentWork } from './recent/recentWork';
import { recentWorkFace } from './recent/recentWorkFace';
import { recentWorkHubParts, type StoredPictureComponent } from './recent/recentWorkHubParts';
import { RecentRemoveConfirm } from './recent/RecentRemoveConfirm';
import { REMOVE_RECENT_COPY } from './recent/removeRecentWorkCopy';
import { removeRecentWork } from './recent/removeRecentWork';
import { recentFileTabId, useOpenRecentWork } from './recent/useOpenRecentWork';
import { Dialog, SearchInput, Tooltip } from '@/ui/primitives';
import { DoorMark } from '@/ui/primitives/DoorMark';
import { IconButton } from '@/ui/primitives/IconButton';
import {
  DIALOG_ACTION_HEIGHT_CLASS,
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
  DIALOG_WIDTH_MD,
} from '@/ui/primitives/dialogLayout';
import { DialogEmptyState } from '@/ui/primitives/dialogParts';

import { recentFilePickAgainLabel, recentFileRemoveFailedMessage, recentFileRemoveLabel, recentFileReopenLabel, recentFileReopenCopy, recentFileReopenMessage } from './recentFileReopenCopy';
import { useRecentFileReopenWorkflow } from './useRecentFileReopenWorkflow';

/** Below this the whole list is in view at once, and a search field only stands between the person and the newest file. */
const SEARCHABLE_ENTRY_COUNT = 5;
const NO_TABS = [] as const;
// Without its picture a row still opens, so a failed load leaves the frame empty.
const StoredPicture = lazy<StoredPictureComponent>(() => recentWorkHubParts().loadStoredPicture()
  .then((module) => ({ default: module.StoredPicture }), () => ({ default: () => null })));
const ROW_IMAGE = 'h-full w-full object-contain';
const fileOf = (work: RecentWork): RecentFileEntry | null => work.kind === 'file' ? work.entry : null;

export function RecentFilesDialog({
  entries,
  onClear,
  onOpenChange,
  onOpenFile,
  onPickFile,
  open,
}: {
  entries: RecentFileEntry[];
  onClear: () => void;
  onOpenChange: (open: boolean) => void;
  /** Reopen a losslessly re-read File in a tab; the handle is absent for a folder-linked photo. */
  onOpenFile: (file: File, handle?: FileSystemFileHandle) => Promise<OpenFileResult>;
  /** Fallback: reopen the generic picker so the user re-selects the file. */
  onPickFile: () => void;
  open: boolean;
}) {
  const [searchText, setRecentSearch] = useState('');
  const recentAssets = useLibraryStore((state) => state.recentAssets);
  const projects = useLibraryStore((state) => state.projects);
  const hydrated = useLibraryStore((state) => state.hydrated);
  // Until the projects are read the list would show originals that their saved work is about to replace.
  const libraryRead = useLibraryStore((state) => state.hydrationStatus !== 'loading');
  const hydrateLibrary = useLibraryStore((state) => state.hydrateLibrary);
  const actions = useOptionalCanvasActions();
  const tabs = actions?.documentTabs ?? NO_TABS;
  const { copies } = useWaitingRecovery(open && actions?.reviewRecoveryCheckpoints !== undefined, tabs);
  const hiddenRecentWork = useSyncExternalStore(subscribeHiddenRecentWork, getHiddenRecentWorkSnapshot);
  // Nothing is read while the dialog is closed; it leaves the screen still showing the rows it had.
  const lastWorksRef = useRef<readonly RecentWork[]>([]);
  const works = useMemo(() => {
    if (open) lastWorksRef.current = libraryRead ? recentWork(entries, projects, copies, tabs, hiddenRecentWork) : [];
    return lastWorksRef.current;
  }, [copies, entries, hiddenRecentWork, libraryRead, open, projects, tabs]);
  const searchable = works.length >= SEARCHABLE_ENTRY_COUNT;
  // A list that shrinks below the limit loses its field, so the words in it stop filtering too.
  const recentSearch = searchable ? searchText : '';
  const reopenWorkflow = useRecentFileReopenWorkflow({ open, onOpenChange, onOpenFile, onPickFile });
  const { attempt, busy } = reopenWorkflow;
  // Whichever the dialog is actually offering: the search field of a long list,
  // the newest file of a short one, and with none the footer's Open…. Radix
  // otherwise autofocuses the header's close button — the one control that
  // throws away the reason the dialog was opened.
  const searchRef = useRef<HTMLInputElement>(null);
  const newestRowRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const openActionRef = useRef<HTMLButtonElement>(null);
  const filteredWorks = useMemo(() => filterRecentWork(works, recentSearch), [works, recentSearch]);
  const reviewWorks = useMemo((): readonly RecentWork[] => {
    if (!attempt) return filteredWorks;
    const { entry } = attempt;
    if (filteredWorks.some((work) => fileOf(work)?.id === entry.id)) return filteredWorks;
    return [{ kind: 'file', id: entry.id, name: entry.name, at: entry.timestamp, entry }, ...filteredWorks];
  }, [attempt, filteredWorks]);
  const retainedOutsideSearch = attempt !== null && recentSearch.trim() !== ''
    && !filteredWorks.some((work) => fileOf(work)?.id === attempt.entry.id);
  const fsAccess = useMemo(() => supportsFileSystemAccess(), []);
  const emptyState = libraryRead && reviewWorks.length === 0
    ? recentFilesEmptyState({ hasEntries: works.length > 0, query: recentSearch })
    : null;
  const subtitle = works.length > 0 ? recentFileReopenCopy.subtitle : undefined;

  const { openWork, openUnder } = useOpenRecentWork({
    recentAssets,
    // An original with no handle of its own can only be chosen again.
    onOpenRecent: onPickFile,
    onRestoreUnsaved: actions?.reviewRecoveryCheckpoints,
    onShowTab: (tabId) => {
      void actions?.switchDocumentTab(tabId).then(() => {
        if (useDocumentTabsStore.getState().activeTabId === tabId) useEditorStore.getState().setHubOpen(false);
      });
    },
  });
  const closeThen = (go: () => void): void => {
    if (reopenWorkflow.isPending()) return;
    reopenWorkflow.changeOpen(false);
    go();
  };

  // Pull the thumbnail/handle side-table on first mount so rows can show
  // previews + Reopen even in Essentials, where the (Pro-only) ProjectPanel
  // that otherwise hydrates the library may never mount. Idempotent.
  useEffect(() => {
    if (!hydrated) {
      void hydrateLibrary();
    }
  }, [hydrated, hydrateLibrary]);

  useEffect(() => {
    if (!open) {
      setRecentSearch('');
      setPendingWorkRemove(null);
      setRemovingWorkId(null);
      pendingRowFocusRef.current = null;
    }
  }, [open]);

  // The list was actually cleared: retire any reopen failure with it, and hand
  // focus from the unmounted Clear Recent to the action that remains.
  const entryCountRef = useRef(entries.length);
  const { clearPresentation } = reopenWorkflow;
  useEffect(() => {
    const previous = entryCountRef.current;
    entryCountRef.current = entries.length;
    if (previous > 0 && entries.length === 0) {
      clearPresentation();
      openActionRef.current?.focus();
    }
  }, [entries.length, clearPresentation]);

  // Matched to the attempt by identity, so a failure never shows on a later attempt.
  const [removal, setRemoval] = useState<{ entry: RecentFileEntry; failed: boolean } | null>(null);
  const [pendingWorkRemove, setPendingWorkRemove] = useState<{ id: string; failed: boolean } | null>(null);
  const [removingWorkId, setRemovingWorkId] = useState<string | null>(null);
  const pendingRowFocusRef = useRef<{ readonly removedId: string; readonly nextTargetId: string | null } | null>(null);

  const cancelRowRemove = (workId: string) => {
    if (removingWorkId !== null) return;
    setPendingWorkRemove(null);
    const target = rowButtons().find((button) => button.dataset.recentRow === workId);
    target?.focus({ preventScroll: true });
  };

  // While a row confirmation is open, Escape cancels it instead of closing the whole dialog.
  useEffect(() => {
    if (!open || pendingWorkRemove === null) return;
    const workId = pendingWorkRemove.id;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (removingWorkId !== null) return;
      setPendingWorkRemove(null);
      rowButtons().find((button) => button.dataset.recentRow === workId)?.focus({ preventScroll: true });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => { window.removeEventListener('keydown', onKeyDown); };
  }, [open, pendingWorkRemove, removingWorkId]);

  // Move focus once a removed row actually leaves the list, and clear stale prompts when search/external updates hide the row.
  useLayoutEffect(() => {
    const plan = pendingRowFocusRef.current;
    if (plan && !reviewWorks.some((work) => work.id === plan.removedId)) {
      pendingRowFocusRef.current = null;
      setPendingWorkRemove((current) => current?.id === plan.removedId ? null : current);
      setRemovingWorkId((current) => current === plan.removedId ? null : current);
      const buttons = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('[data-recent-row]') ?? []);
      const next = plan.nextTargetId ? buttons.find((button) => button.dataset.recentRow === plan.nextTargetId) : undefined;
      (next ?? buttons[0] ?? openActionRef.current)?.focus({ preventScroll: true });
      return;
    }
    if (pendingWorkRemove !== null && !reviewWorks.some((work) => work.id === pendingWorkRemove.id)) {
      setPendingWorkRemove(null);
      setRemovingWorkId((current) => current === pendingWorkRemove.id ? null : current);
    }
  }, [pendingWorkRemove, reviewWorks]);

  const confirmRowRemove = async (work: RecentWork): Promise<void> => {
    if (removingWorkId !== null) return;
    const rows = rowButtons();
    const index = rows.findIndex((button) => button.dataset.recentRow === work.id);
    const nextTargetId = rows[index + 1]?.dataset.recentRow ?? rows[index - 1]?.dataset.recentRow ?? null;
    pendingRowFocusRef.current = { removedId: work.id, nextTargetId };
    setRemovingWorkId(work.id);
    let ok = false;
    try {
      ok = await removeRecentWork(work);
    } catch {
      ok = false;
    }
    if (!ok) {
      pendingRowFocusRef.current = null;
      setRemovingWorkId(null);
      setPendingWorkRemove({ id: work.id, failed: true });
      return;
    }
    if (work.kind === 'file') reopenWorkflow.retireEntry(work.entry);
    // Keep pendingWorkRemove/removingWorkId until the row leaves `reviewWorks` so it never flashes back.
  };

  const removeFromList = async (entry: RecentFileEntry): Promise<void> => {
    if (removal?.entry === entry && !removal.failed) return;
    setRemoval({ entry, failed: false });
    if (!(await removeRecentFile(entry.id))) {
      setRemoval((current) => current?.entry === entry ? { entry, failed: true } : current);
      return;
    }
    // The row leaves with its notice, and focus with it unless the person has moved on.
    const rows = rowButtons();
    const index = rows.findIndex((button) => button.dataset.recentRow === entry.id);
    const hadFocus = rows[index]?.closest('li')?.contains(document.activeElement) ?? false;
    if (reopenWorkflow.retireEntry(entry) && hadFocus) {
      (rows[index + 1] ?? rows[index - 1] ?? openActionRef.current)?.focus();
    }
  };

  // The projects and the unsaved copies are read after the dialog opens, and their rows replace the one that had focus.
  const hadWorksRef = useRef(false);
  useLayoutEffect(() => {
    const active = document.activeElement;
    const waited = !hadWorksRef.current && active === openActionRef.current;
    hadWorksRef.current = open && works.length > 0;
    if (!open || works.length === 0 || (active !== document.body && !waited)) return;
    (searchRef.current ?? newestRowRef.current)?.focus({ preventScroll: true });
  }, [open, works]);

  // The match Enter opens; a retained row outside the search stays on top of the list but is not a match.
  const topMatchId = recentSearch.trim() ? filteredWorks[0]?.id ?? null : null;
  const rowButtons = (): HTMLButtonElement[] =>
    Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('[data-recent-row]') ?? []);

  const plainKey = (event: ReactKeyboardEvent): boolean =>
    !event.defaultPrevented && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.nativeEvent.isComposing;

  const handleSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (!plainKey(event)) return;
    const row = event.key === 'ArrowDown' ? rowButtons()[0]
      : event.key === 'Enter' && topMatchId !== null ? rowButtons().find((button) => button.dataset.recentRow === topMatchId)
      : undefined;
    if (!row) return;
    event.preventDefault();
    if (event.key === 'Enter') row.click();
    else row.focus();
  };

  const handleListKeyDown = (event: ReactKeyboardEvent<HTMLUListElement>): void => {
    if (!plainKey(event)) return;
    const rows = rowButtons();
    const index = rows.findIndex((button) => button === event.target);
    if (index < 0) return;
    if ((event.key === 'Delete' || event.key === 'Backspace') && !busy && removingWorkId === null) {
      const rowId = rows[index]?.dataset.recentRow;
      const work = rowId ? reviewWorks.find((item) => item.id === rowId) : undefined;
      const isGone = work !== undefined && attempt !== null && attempt.phase === 'not-found' && fileOf(work)?.id === attempt.entry.id;
      if (work && !isGone && canRemoveRecentWork(work)) {
        event.preventDefault();
        setPendingWorkRemove({ id: work.id, failed: false });
      }
      return;
    }
    const next = event.key === 'ArrowDown' ? rows[index + 1]
      : event.key === 'ArrowUp' ? rows[index - 1] ?? searchRef.current
      : event.key === 'Home' ? rows[0]
      : event.key === 'End' ? rows[rows.length - 1]
      : undefined;
    if (!next) return;
    event.preventDefault();
    next.focus();
  };

  // Clear Recent shows only when there is something to clear.
  const footer = (
    <>
      {entries.length > 0 ? (
        <button
          aria-disabled={busy}
          className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} mr-auto shrink-0 whitespace-nowrap rounded px-2 text-[12px] font-medium text-ai-error-raised transition-colors duration-150 ease-pro hover:bg-danger-surface hover:underline aria-disabled:cursor-default aria-disabled:text-[var(--button-disabled-text)] aria-disabled:hover:bg-transparent aria-disabled:hover:no-underline`}
          onClick={() => {
            if (reopenWorkflow.isPending()) return;
            // Only asks: the caller may confirm first, and a cancelled
            // confirm must leave the failure and focus where they were.
            onClear();
          }}
          type="button"
        >
          Clear Recent
        </button>
      ) : null}
      <button
        className={DIALOG_CANCEL_BUTTON_CLASS}
        onClick={() => reopenWorkflow.changeOpen(false)}
        type="button"
      >
        Close
      </button>
      <button
        aria-disabled={busy}
        className={`${DIALOG_SUBMIT_BUTTON_CLASS} aria-disabled:cursor-default aria-disabled:hover:bg-action aria-disabled:hover:ring-0 aria-disabled:active:scale-100`}
        onClick={reopenWorkflow.pickAgain}
        ref={openActionRef}
        type="button"
      >
        Open…
      </button>
    </>
  );

  return (
    <Dialog
      escapeDismissable={pendingWorkRemove === null}
      footer={footer}
      icon={Clock}
      initialFocusRef={searchable ? searchRef : works.length > 0 ? newestRowRef : openActionRef}
      onOpenChange={reopenWorkflow.changeOpen}
      open={open}
      subtitle={subtitle}
      surfaceWidthClass={DIALOG_WIDTH_MD}
      title="Open Recent"
      tone="tool"
    >
      <div className="space-y-3">
        {fsAccess || !works.some((work) => fileOf(work) && !recentFileTabId(work, recentAssets)) ? null : (
          <div className="rounded-floating bg-control-fill px-3 py-2 text-[12px] leading-5 text-secondary">
            This browser needs you to choose a file on this computer again to open it.
          </div>
        )}
        {/* The primitive, not a hand-rolled copy of it: it owns the frame, the
            field that fills the frame, the named clear button and the
            coarse-pointer floor, so no height is passed through `className`. */}
        {searchable ? (
          <div className={`${fsAccess ? '-mt-4 ' : ''}sticky -top-4 z-10 -mx-4 bg-elevated px-4 pb-3 pt-4`}>
            <SearchInput
              clearLabel="Clear recent search"
              countLabel={recentSearch.trim() ? `${filteredWorks.length.toString()}/${works.length.toString()}` : undefined}
              countTooltip="Recent files matching your search"
              inputRef={searchRef}
              label="Search recent files"
              onChange={setRecentSearch}
              onClear={() => setRecentSearch('')}
              onKeyDown={handleSearchKeyDown}
              placeholder="Search recent files"
              value={recentSearch}
            />
          </div>
        ) : null}
        {emptyState ? (
          <RecentFilesEmptyStateView
            onAction={() => {
              if (emptyState.kind === 'clear-search') {
                // This button unmounts once the list returns; move focus to
                // the field first so typing continues there.
                searchRef.current?.focus({ preventScroll: true });
                setRecentSearch('');
                return;
              }

              reopenWorkflow.pickAgain();
            }}
            state={emptyState}
          />
        ) : (
          <ul
            className="divide-y divide-hairline rounded-floating bg-control-fill"
            data-recent-files-list="true"
            onKeyDown={handleListKeyDown}
            ref={listRef}
          >
            {reviewWorks.map((work, index) => {
              const retained = attempt !== null && fileOf(work)?.id === attempt.entry.id;
              const entry = retained ? attempt.entry : fileOf(work);
              const face = recentWorkFace(work, recentAssets, projects);
              // A file reopens as the Hub's openRecentEntry does it: a captured handle, then the Library photo's
              // handle, then its folder link. A handle reopens only where this browser can re-grant permission on it.
              const capturedHandle = entry ? recentAssets[recentAssetId(entry.name, entry.kind)]?.handle ?? recentLibraryHandle(entry, projects) : undefined;
              const handle = fsAccess ? capturedHandle : undefined;
              const link = entry && !capturedHandle ? recentLibraryLink(entry, projects) : undefined;
              const tabId = recentFileTabId(work, recentAssets);
              // A file that is gone cannot be reopened from its old place: the row chooses it again.
              const gone = retained && attempt.phase === 'not-found';
              const removalHere = gone && removal?.entry === attempt.entry ? removal : null;
              const retry = retained && !busy && !gone;
              const again = entry && !retained && !handle && !link && canOpenFileAgain(entry.name) ? entry.name : null;
              const canReopen = !gone && (!entry || Boolean(handle || link || retained || tabId || again));
              const exactTime = formatRecentExactTime(work.at);
              const picture = face.live ?? face.thumbnail;
              // A stored thumbnail is a reference to be read; every other picture is one an `<img>` can show.
              const stored = !face.live && picture && !picture.startsWith('data:') ? picture : null;
              const noPicture = <face.icon className="h-4 w-4 text-muted" />;
              const under = work.kind === 'project' ? undefined : work.under;
              const underIsSaved = under !== undefined && isSavedUnder(under);
              const underLabel = underIsSaved ? RECENT_WORK_COPY.openSaved : RECENT_WORK_COPY.openOriginal;

              const activateRow = () => {
                if (!entry || tabId) closeThen(() => openWork(work));
                else if (again) closeThen(() => { void openFileAgain(again).then((opening) => { if (!opening) onPickFile(); }); });
                else if (canReopen) {
                  if (retained) reopenWorkflow.retry();
                  else if (handle) void reopenWorkflow.reopen(entry, { handle });
                  else if (link) void reopenWorkflow.reopen(entry, { link });
                } else reopenWorkflow.pickAgain();
              };

              const confirmingRowRemove = pendingWorkRemove?.id === work.id;
              const removable = canRemoveRecentWork(work);

              return (
                <li className="group/row" data-recent-entry={entry?.kind ?? work.kind} key={work.id}>
                  <div className={`flex items-center transition-colors duration-150 ease-pro ${busy ? '' : 'hover:bg-control-fill-hover'}`}>
                    <button
                      aria-disabled={busy}
                      aria-label={retry ? recentFileReopenLabel(work.name, true) : gone ? recentFilePickAgainLabel(work.name) : face.label}
                      className="group focus-ring focus-visible:-outline-offset-2 flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5 text-left transition-colors duration-150 ease-pro active:bg-control-fill-hover aria-disabled:cursor-default aria-disabled:text-[var(--button-disabled-text)] aria-disabled:active:bg-transparent [@media(pointer:coarse)]:min-h-14"
                      data-recent-action={canReopen ? 'reopen' : 'pick'}
                      data-recent-row={work.id}
                      onClick={activateRow}
                      ref={index === 0 ? newestRowRef : undefined}
                      type="button"
                    >
                      <span
                        aria-hidden="true"
                        className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded bg-inset shadow-[inset_0_0_0_1px_var(--hairline)]"
                      >
                        {stored ? (
                          <Suspense fallback={null}>
                            <StoredPicture className={ROW_IMAGE} none={noPicture} reference={stored} />
                          </Suspense>
                        ) : picture ? <img alt="" className={ROW_IMAGE} src={picture} /> : noPicture}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex min-w-0 items-center gap-1.5 text-[13px] font-medium leading-5 text-primary">
                          {work.kind === 'unsaved' ? <DoorMark className="shrink-0" /> : null}
                          <span className="min-w-0 truncate" title={work.name}>{work.name}</span>
                        </span>
                        <Tooltip content={exactTime} side="bottom">
                          <span className="numeric mt-0.5 block truncate text-[11px] leading-4 text-muted">{face.meta}</span>
                        </Tooltip>
                      </span>
                      {/* Every row opens, so that word waits for the pointer or focus; a row that asks for more says so at rest. */}
                      <span
                        className={`inline-flex shrink-0 items-center gap-1.5 px-1 text-[12px] font-medium text-secondary transition-[color,opacity] duration-150 ease-pro group-hover:text-primary ${canReopen && !retained && work.id !== topMatchId ? 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 [@media(pointer:coarse)]:opacity-100' : ''}`}
                        data-recent-row-action="true"
                      >
                        {canReopen ? <FolderOpen aria-hidden="true" className="h-3.5 w-3.5" /> : <FileUp aria-hidden="true" className="h-3.5 w-3.5" />}
                        {retry ? recentFileReopenCopy.retry : gone ? RECENT_WORK_COPY.pickAgain : face.action}
                      </span>
                    </button>
                    {under ? (
                      <Tooltip content={underLabel} side="top">
                        <IconButton className="mr-1" data-recent-under={under.kind} label={`${underLabel}: ${work.name}`}
                          onClick={() => closeThen(() => openUnder(under))} size="sm">
                          {underIsSaved ? <FolderOpen aria-hidden="true" className="h-4 w-4" /> : <OriginalIcon aria-hidden="true" className="h-4 w-4" />}
                        </IconButton>
                      </Tooltip>
                    ) : null}
                    {!busy && !gone && removable ? (
                      <Tooltip content={REMOVE_RECENT_COPY.action} side="top">
                        <IconButton
                          aria-hidden={confirmingRowRemove || undefined}
                          className={`mr-2 transition-opacity duration-[var(--mo-hover)] ease-pro ${confirmingRowRemove ? 'invisible pointer-events-none' : 'opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 focus-visible:opacity-100 [@media(pointer:coarse)]:opacity-100'}`}
                          data-recent-remove={work.id}
                          disabled={removingWorkId !== null || confirmingRowRemove}
                          label={REMOVE_RECENT_COPY.buttonLabel(work.name)}
                          onClick={() => { if (removingWorkId === null) setPendingWorkRemove({ id: work.id, failed: false }); }}
                          size="sm"
                          tabIndex={confirmingRowRemove ? -1 : undefined}
                        >
                          <X aria-hidden="true" className="h-3.5 w-3.5" />
                        </IconButton>
                      </Tooltip>
                    ) : null}
                  </div>
                  {confirmingRowRemove ? (
                    <RecentRemoveConfirm
                      failed={Boolean(pendingWorkRemove?.failed)}
                      layout="row"
                      onCancel={() => cancelRowRemove(work.id)}
                      onConfirm={() => { void confirmRowRemove(work); }}
                      projects={projects}
                      recentAssets={recentAssets}
                      removing={removingWorkId === work.id}
                      work={work}
                    />
                  ) : null}
                  <div
                    className={
                      retained && attempt
                        ? `mx-3 mb-2.5 space-y-2 rounded-floating px-3 py-2 text-[11px] leading-4 ${busy ? 'bg-elevated text-secondary' : 'bg-warn-surface text-primary'}`
                        : 'sr-only'
                    }
                  >
                    <div aria-atomic="true" className="break-words" role="status">
                      {retained && attempt ? (removalHere?.failed ? recentFileRemoveFailedMessage(work.name) : recentFileReopenMessage(work.name, attempt.phase)) : null}
                    </div>
                    {retained && attempt ? (
                      <>
                        {retainedOutsideSearch ? <p className="text-secondary">{recentFileReopenCopy.retainedOutsideSearch}</p> : null}
                        {busy ? <p className="text-secondary">{recentFileReopenCopy.pendingLifetime}</p> : (
                          <div className="flex flex-wrap gap-2">
                            <button
                              aria-label={recentFilePickAgainLabel(work.name)}
                              className={`btn btn-quiet focus-ring mo-press ${DIALOG_ACTION_HEIGHT_CLASS} inline-flex items-center gap-1.5 rounded bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover`}
                              data-recent-action="pick-again"
                              onClick={reopenWorkflow.pickAgain}
                              type="button"
                            >
                              <FileUp aria-hidden="true" className="h-3.5 w-3.5" />
                              {recentFileReopenCopy.pickAgain}
                            </button>
                            {gone ? (
                              <button
                                aria-disabled={removalHere !== null && !removalHere.failed}
                                aria-label={recentFileRemoveLabel(work.name)}
                                className={`btn btn-quiet focus-ring mo-press ${DIALOG_ACTION_HEIGHT_CLASS} inline-flex items-center rounded px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover`}
                                data-recent-action="remove"
                                onClick={() => void removeFromList(attempt.entry)}
                                type="button"
                              >
                                {recentFileReopenCopy.removeFromList}
                              </button>
                            ) : null}
                          </div>
                        )}
                      </>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Dialog>
  );
}

function RecentFilesEmptyStateView({
  onAction,
  state,
}: {
  onAction: () => void;
  state: RecentFilesEmptyState;
}) {
  return (
    <DialogEmptyState
      action={
        state.actionLabel ? (
          <button
            className={`btn btn-quiet focus-ring mo-press ${DIALOG_ACTION_HEIGHT_CLASS} rounded bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover`}
            onClick={onAction}
            type="button"
          >
            {state.actionLabel}
          </button>
        ) : undefined
      }
      spot={state.kind === 'clear-search' ? 'searchMiss' : 'recents'}
      message={state.body}
    />
  );
}
