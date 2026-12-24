/**
 * Searchable File → Open Recent review with explicit access recovery.
 * The local MRU orders entries; the Library side-table supplies thumbnails and
 * captured handles; Library photos linked by handle or folder grant reopen the
 * same way the Hub reopens them. A retained attempt pins its original row/control through
 * search and MRU changes without replacing its exact handle by filename.
 * useRecentFileReopenWorkflow owns retirement and truthful native-open outcomes.
 */

import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';

import { Clock, FileUp, FolderOpen } from 'lucide-react';

import { supportsFileSystemAccess } from '@/lib/platform/fsAccess';
import { recentAssetId } from '@/lib/library/libraryDb';
import { formatRecentExactTime, formatRecentWhen, recentLibraryHandle, recentLibraryLink, recentLibraryPhoto } from '@/lib/library/recentAssetView';
import { type RecentFileEntry, recentFileKindLabel, recentFileProjectLabel, type RecentFilesEmptyState } from '@/lib/recent/recentFiles';
import { filterRecentFiles, recentFilePickAgainMeta, recentFilesEmptyState, recentFilesOverviewMeta } from '@/lib/recent/recentFilesCopy';
import { useLibraryStore } from '@/state/libraryStore';
import { removeRecentFile } from '@/state/removeRecentFile';
import type { OpenFileResult } from '@/ui/canvas/CanvasActionsContext';
import { RECENT_FILE_KIND_ICON } from '@/ui/hub/recentFileKindIcon';
import { Dialog, SearchInput, Tooltip } from '@/ui/primitives';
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
  const searchable = entries.length >= SEARCHABLE_ENTRY_COUNT;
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
  const recentAssets = useLibraryStore((state) => state.recentAssets);
  const projects = useLibraryStore((state) => state.projects);
  const hydrated = useLibraryStore((state) => state.hydrated);
  const hydrateLibrary = useLibraryStore((state) => state.hydrateLibrary);
  const filteredEntries = useMemo(() => filterRecentFiles(entries, recentSearch), [entries, recentSearch]);
  const reviewEntries = useMemo(() => {
    if (!attempt) return filteredEntries;
    const hasRetainedEntry = filteredEntries.some((entry) => entry.id === attempt.entry.id);
    const rows = filteredEntries.map((entry) => entry.id === attempt.entry.id ? attempt.entry : entry);
    return hasRetainedEntry ? rows : [attempt.entry, ...rows];
  }, [attempt, filteredEntries]);
  const retainedOutsideSearch = attempt !== null
    && filterRecentFiles([attempt.entry], recentSearch).length === 0;
  const overview = useMemo(() => recentFilesOverviewMeta(entries), [entries]);
  const fsAccess = useMemo(() => supportsFileSystemAccess(), []);
  const emptyState = reviewEntries.length === 0
    ? recentFilesEmptyState({ hasEntries: entries.length > 0, query: recentSearch })
    : null;
  const subtitle = overview
    ? (overview.kindBreakdown || overview.countLabel)
    : 'No recent files yet';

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

  // The match Enter opens; a retained row outside the search stays on top of the list but is not a match.
  const topMatchId = recentSearch.trim() ? filteredEntries[0]?.id ?? null : null;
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
      footer={footer}
      icon={Clock}
      initialFocusRef={searchable ? searchRef : entries.length > 0 ? newestRowRef : openActionRef}
      onOpenChange={reopenWorkflow.changeOpen}
      open={open}
      subtitle={subtitle}
      surfaceWidthClass={DIALOG_WIDTH_MD}
      title="Open Recent"
      tone="tool"
    >
      <div className="space-y-3">
        {fsAccess || entries.length === 0 ? null : (
          <div className="rounded-floating bg-control-fill px-3 py-2 text-[12px] leading-5 text-secondary">
            This browser needs you to choose a file again to open it.
          </div>
        )}
        {/* The primitive, not a hand-rolled copy of it: it owns the frame, the
            field that fills the frame, the named clear button and the
            coarse-pointer floor, so no height is passed through `className`. */}
        {searchable ? (
          <div className={`${fsAccess ? '-mt-4 ' : ''}sticky -top-4 z-10 -mx-4 bg-elevated px-4 pb-3 pt-4`}>
            <SearchInput
              clearLabel="Clear recent search"
              countLabel={recentSearch.trim() ? `${filteredEntries.length.toString()}/${entries.length.toString()}` : undefined}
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
            {reviewEntries.map((entry, index) => {
              const pickMeta = recentFilePickAgainMeta(entry);
              const asset = recentAssets[recentAssetId(entry.name, entry.kind)];
              const photo = asset?.handle ? undefined : recentLibraryPhoto(entry, projects);
              const thumbnail = asset?.thumbnail ?? photo?.thumbnail;
              const KindIcon = RECENT_FILE_KIND_ICON[entry.kind];
              // Resolved as the Hub's openRecentEntry does: a captured handle,
              // then the Library photo's handle, then its folder link. A handle
              // reopens only where this browser can re-grant permission on it.
              const capturedHandle = asset?.handle ?? recentLibraryHandle(entry, projects);
              const handle = fsAccess ? capturedHandle : undefined;
              const link = capturedHandle ? undefined : recentLibraryLink(entry, projects);
              const retained = attempt?.entry.id === entry.id && attempt.entry.timestamp === entry.timestamp;
              // A file that is gone cannot be reopened from its old place: the row chooses it again.
              const gone = retained && attempt.phase === 'not-found';
              const removalHere = gone && removal?.entry === attempt.entry ? removal : null;
              const retry = retained && !busy && !gone;
              const canReopen = !gone && Boolean(handle || link || retained);
              const relativeTime = formatRecentWhen(entry.timestamp);
              const fullTime = formatRecentExactTime(entry.timestamp);
              const isoTime = fullTime ? new Date(entry.timestamp).toISOString() : undefined;

              const activateRow = () => {
                if (canReopen) {
                  if (retained) reopenWorkflow.retry();
                  else if (handle) void reopenWorkflow.reopen(entry, { handle });
                  else if (link) void reopenWorkflow.reopen(entry, { link });
                  return;
                }
                reopenWorkflow.pickAgain();
              };

              return (
                <li
                  data-recent-entry={entry.kind}
                  key={`${entry.kind}-${entry.name}-${entry.timestamp}`}
                >
                  <button
                    aria-disabled={busy}
                    aria-label={canReopen ? recentFileReopenLabel(entry.name, retry) : pickMeta.ariaLabel}
                    className="group focus-ring focus-visible:-outline-offset-2 flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors duration-150 ease-pro hover:bg-control-fill-hover active:bg-control-fill-hover aria-disabled:cursor-default aria-disabled:text-[var(--button-disabled-text)] aria-disabled:hover:bg-transparent aria-disabled:active:bg-transparent [@media(pointer:coarse)]:min-h-14"
                    data-recent-action={canReopen ? 'reopen' : 'pick'}
                    data-recent-row={entry.id}
                    onClick={activateRow}
                    ref={index === 0 ? newestRowRef : undefined}
                    type="button"
                  >
                    <span
                      aria-hidden="true"
                      className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded bg-inset shadow-[inset_0_0_0_1px_var(--hairline)]"
                    >
                      {thumbnail ? (
                        <img alt="" className="h-full w-full object-contain" src={thumbnail} />
                      ) : (
                        <KindIcon className="h-4 w-4 text-muted" />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium leading-5 text-primary" title={entry.name}>
                        {entry.name}
                      </span>
                      <span className="mt-0.5 flex items-center gap-1.5 text-[11px] leading-4 text-muted">
                        {entry.kind === 'image' ? null : (
                          <>
                            <span className="shrink-0">{recentFileKindLabel(entry.kind)}</span>
                            <span aria-hidden="true">·</span>
                          </>
                        )}
                        {fullTime ? (
                          <Tooltip content={fullTime} side="bottom">
                            <time className="numeric shrink-0" dateTime={isoTime}>{relativeTime}</time>
                          </Tooltip>
                        ) : (
                          <span className="numeric shrink-0">{relativeTime}</span>
                        )}
                        {photo?.projectName ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="min-w-0 truncate" data-recent-project="true">{recentFileProjectLabel(photo.projectName)}</span>
                          </>
                        ) : null}
                      </span>
                    </span>
                    {/* Every row reopens, so that word waits for the pointer or focus; a row that asks for more says so at rest. */}
                    <span
                      className={`inline-flex shrink-0 items-center gap-1.5 px-1 text-[12px] font-medium text-secondary transition-[color,opacity] duration-150 ease-pro group-hover:text-primary ${canReopen && !retained && entry.id !== topMatchId ? 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 [@media(pointer:coarse)]:opacity-100' : ''}`}
                      data-recent-row-action="true"
                    >
                      {canReopen ? (
                        <>
                          <FolderOpen aria-hidden="true" className="h-3.5 w-3.5" />
                          {retry ? recentFileReopenCopy.retry : recentFileReopenCopy.reopen}
                        </>
                      ) : (
                        <>
                          <FileUp aria-hidden="true" className="h-3.5 w-3.5" />
                          {pickMeta.label}
                        </>
                      )}
                    </span>
                  </button>
                  <div
                    className={
                      retained && attempt
                        ? `mx-3 mb-2.5 space-y-2 rounded-floating px-3 py-2 text-[11px] leading-4 ${busy ? 'bg-elevated text-secondary' : 'bg-warn-surface text-primary'}`
                        : 'sr-only'
                    }
                  >
                    <div aria-atomic="true" className="break-words" role="status">
                      {retained && attempt ? (removalHere?.failed ? recentFileRemoveFailedMessage(entry.name) : recentFileReopenMessage(entry.name, attempt.phase)) : null}
                    </div>
                    {retained && attempt ? (
                      <>
                        {retainedOutsideSearch ? <p className="text-secondary">{recentFileReopenCopy.retainedOutsideSearch}</p> : null}
                        {busy ? <p className="text-secondary">{recentFileReopenCopy.pendingLifetime}</p> : (
                          <div className="flex flex-wrap gap-2">
                            <button
                              aria-label={recentFilePickAgainLabel(entry.name)}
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
                                aria-label={recentFileRemoveLabel(entry.name)}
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
