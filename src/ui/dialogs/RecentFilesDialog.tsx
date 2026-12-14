/**
 * Searchable File → Open Recent review with explicit access recovery.
 * The local MRU orders entries; the Library side-table supplies thumbnails and
 * captured handles; Library photos linked by handle or folder grant reopen the
 * same way the Hub reopens them. A retained attempt pins its original row/control through
 * search and MRU changes without replacing its exact handle by filename.
 * useRecentFileReopenWorkflow owns retirement and truthful native-open outcomes.
 */

import { useEffect, useMemo, useRef, useState } from 'react';

import { Box, FileUp, RotateCcw, Search } from 'lucide-react';

import { supportsFileSystemAccess } from '@/lib/platform/fsAccess';
import { recentAssetId } from '@/lib/library/libraryDb';
import { recentLibraryHandle, recentLibraryLink } from '@/lib/library/recentAssetView';
import {
  filterRecentFiles,
  recentFileKindLabel,
  recentFilePickAgainMeta,
  recentFilesEmptyState,
  recentFilesOverviewMeta,
  type RecentFileEntry,
  type RecentFilesEmptyState,
} from '@/lib/recent/recent';
import { useLibraryStore } from '@/state/libraryStore';
import type { OpenFileResult } from '@/ui/canvas/CanvasActionsContext';
import { Dialog, SearchInput, Tooltip } from '@/ui/primitives';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS, DIALOG_SPLIT_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';

import { recentFilePickAgainLabel, recentFileReopenAction, recentFileReopenCopy, recentFileReopenMessage } from './recentFileReopenCopy';
import { useRecentFileReopenWorkflow } from './useRecentFileReopenWorkflow';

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
  const [recentSearch, setRecentSearch] = useState('');
  const reopenWorkflow = useRecentFileReopenWorkflow({ open, onOpenChange, onOpenFile, onPickFile });
  const { attempt, busy } = reopenWorkflow;
  // Whichever the dialog is actually offering: with recents it is the search
  // field, and with none it is the footer's Open…, the one action left. Radix
  // otherwise autofocuses the header's close button — the one control that
  // throws away the reason the dialog was opened.
  const searchRef = useRef<HTMLInputElement>(null);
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

  return (
    <Dialog initialFocusRef={entries.length > 0 ? searchRef : openActionRef} open={open} onOpenChange={reopenWorkflow.changeOpen} title="Open Recent">
      <div className="space-y-4">
        {fsAccess ? null : (
          <div className="rounded border border-border bg-input px-3 py-2 text-[12px] leading-5 text-secondary">
            Your browser asks you to choose a file again before the editor can read it.
          </div>
        )}
        {overview ? (
          <Tooltip content={overview.tooltip} side="bottom">
            {/* The StatusBar pattern: a roleless div is role=generic, where ARIA 1.2
                prohibits naming, so the overview sentence used to be dropped. The
                abbreviated readout is hidden and the sentence sits beside it as
                content, which no role prohibits. Visible text is unchanged. */}
            <div className="grid gap-2 rounded border border-border bg-panel px-3 py-2 text-[11px] text-secondary sm:grid-cols-[auto_1fr]">
              <span className="sr-only">{overview.ariaLabel}</span>
              <div aria-hidden="true" className="numeric rounded border border-border bg-input px-2 py-1 text-primary">{overview.countLabel}</div>
              <div aria-hidden="true" className="min-w-0 space-y-0.5">
                <div className="truncate">{overview.kindBreakdown}</div>
                <div className="truncate text-muted">{overview.newestLabel}</div>
              </div>
            </div>
          </Tooltip>
        ) : null}
        {/* The primitive, not a hand-rolled copy of it: it owns the frame, the
            field that fills the frame, the named clear button and the
            coarse-pointer floor, so no height is passed through `className`. */}
        {entries.length > 0 || attempt ? (
          <SearchInput
            clearLabel="Clear recent search"
            countLabel={filteredEntries.length.toString() + '/' + entries.length.toString()}
            countTooltip="Recent files matching your search"
            inputRef={searchRef}
            label="Search recent files"
            onChange={setRecentSearch}
            onClear={() => setRecentSearch('')}
            placeholder="Search recent files"
            value={recentSearch}
          />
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
          <div className="max-h-[260px] overflow-y-auto rounded border border-border bg-input" data-recent-files-list="true">
            {reviewEntries.map((entry) => {
              const pickMeta = recentFilePickAgainMeta(entry);
              const asset = recentAssets[recentAssetId(entry.name, entry.kind)];
              const thumbnail = asset?.thumbnail;
              // Resolved as the Hub's openRecentEntry does: a captured handle,
              // then the Library photo's handle, then its folder link. A handle
              // reopens only where this browser can re-grant permission on it.
              const capturedHandle = asset?.handle ?? recentLibraryHandle(entry, projects);
              const handle = fsAccess ? capturedHandle : undefined;
              const link = capturedHandle ? undefined : recentLibraryLink(entry, projects);
              const retained = attempt?.entry.id === entry.id && attempt.entry.timestamp === entry.timestamp;
              const retry = retained && !busy;
              const reopenMeta = recentFileReopenAction(entry.name, retry);

              return (
                <div
                  className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 border-b border-border px-3 py-2 last:border-b-0 sm:grid-cols-[auto_minmax(0,1fr)_auto_auto] sm:gap-3"
                  data-recent-entry={entry.kind}
                  key={`${entry.kind}-${entry.name}-${entry.timestamp}`}
                >
                  <div className="row-span-2 grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded border border-border bg-panel sm:row-span-1">
                    {thumbnail ? (
                      <img alt="" aria-hidden="true" className="h-full w-full object-cover" src={thumbnail} />
                    ) : (
                      <Box aria-hidden="true" className="h-4 w-4 text-muted" />
                    )}
                  </div>
                  <div className="col-start-2 row-start-1 min-w-0 sm:col-auto sm:row-auto">
                    <div className="truncate text-[12px] text-primary">{entry.name}</div>
                    <div className="mt-0.5 text-[10px] uppercase tracking-normal text-muted">{recentFileKindLabel(entry.kind)}</div>
                  </div>
                  <div className="numeric col-start-2 row-start-2 min-w-0 truncate text-[11px] text-muted sm:col-auto sm:row-auto sm:text-right">{formatRecentTime(entry.timestamp)}</div>
                  {handle || link || retained ? (
                    <Tooltip content={reopenMeta.tooltip} side="left">
                      <button
                        aria-disabled={busy}
                        aria-label={reopenMeta.ariaLabel}
                        className="focus-ring col-start-3 row-span-2 row-start-1 inline-flex h-7 items-center gap-1 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-60 sm:col-auto sm:row-auto sm:row-span-1 [@media(pointer:coarse)]:h-11"
                        data-recent-action="reopen"
                        onClick={() => {
                          if (retained) reopenWorkflow.retry();
                          else if (handle) void reopenWorkflow.reopen(entry, { handle });
                          else if (link) void reopenWorkflow.reopen(entry, { link });
                        }}
                        type="button"
                      >
                        <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
                        {retry ? recentFileReopenCopy.retry : recentFileReopenCopy.reopen}
                      </button>
                    </Tooltip>
                  ) : (
                    <Tooltip content={pickMeta.tooltip} side="left">
                      <button
                        aria-disabled={busy}
                        aria-label={pickMeta.ariaLabel}
                        className="focus-ring col-start-3 row-span-2 row-start-1 inline-flex h-7 items-center gap-1 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-60 sm:col-auto sm:row-auto sm:row-span-1"
                        data-recent-action="pick"
                        onClick={reopenWorkflow.pickAgain}
                        type="button"
                      >
                        <FileUp aria-hidden="true" className="h-3.5 w-3.5" />
                        {pickMeta.label}
                      </button>
                    </Tooltip>
                  )}
                  <div className={retained && attempt ? 'col-span-full min-w-0 space-y-2 rounded border border-border bg-panel px-3 py-2 text-[11px] leading-4 text-secondary' : 'sr-only'}>
                    <div aria-atomic="true" role="status" className="break-words">{retained && attempt ? recentFileReopenMessage(entry.name, attempt.phase) : null}</div>
                    {retained && attempt ? (
                      <>
                        {retainedOutsideSearch ? <p>{recentFileReopenCopy.retainedOutsideSearch}</p> : null}
                        {busy ? <p>{recentFileReopenCopy.pendingLifetime}</p> : (
                          <button
                            aria-label={recentFilePickAgainLabel(entry.name)}
                            className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} inline-flex items-center gap-1 rounded border border-border bg-input px-3 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary`}
                            data-recent-action="pick-again"
                            onClick={reopenWorkflow.pickAgain}
                            type="button"
                          >
                            <FileUp aria-hidden="true" className="h-3.5 w-3.5" />
                            {recentFileReopenCopy.pickAgain}
                          </button>
                        )}
                      </>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {/* Clear Recent shows only when there is something to clear. */}
        <div className={entries.length > 0 ? DIALOG_SPLIT_FOOTER_CLASS : DIALOG_FOOTER_CLASS}>
          {entries.length > 0 ? (
            <button
              aria-disabled={busy}
              className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-60`}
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
          <div className="flex gap-2">
            <button
              className={DIALOG_CANCEL_BUTTON_CLASS}
              onClick={() => reopenWorkflow.changeOpen(false)}
              type="button"
            >
              Close
            </button>
            <button
              aria-disabled={busy}
              className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-accent-muted bg-accent-muted px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-action hover:ring-1 hover:ring-inset hover:ring-action-border hover:text-white aria-disabled:cursor-not-allowed aria-disabled:opacity-60`}
              onClick={reopenWorkflow.pickAgain}
              ref={openActionRef}
              type="button"
            >
              Open…
            </button>
          </div>
        </div>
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
  const Icon = state.kind === 'clear-search' ? Search : Box;

  return (
    <div className="rounded border border-dashed border-border bg-input px-3 py-6 text-center">
      <Icon aria-hidden="true" className="mx-auto mb-2 h-5 w-5 text-muted" />
      <div className="text-[12px] font-medium text-secondary">{state.title}</div>
      <div className="mx-auto mt-1 max-w-[300px] text-[11px] leading-4 text-muted">{state.body}</div>
      {state.actionLabel ? (
        <button
          className={`focus-ring mt-3 ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-border bg-panel px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary`}
          onClick={onAction}
          type="button"
        >
          {state.actionLabel}
        </button>
      ) : null}
    </div>
  );
}

function formatRecentTime(timestamp: number): string {
  if (!Number.isFinite(timestamp)) {
    return '-';
  }

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(timestamp));
}
