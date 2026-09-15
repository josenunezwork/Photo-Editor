// The File ▸ Open Recent dialog, extracted verbatim from MenuBar.tsx (IMP5 had
// deferred this extraction) and then enriched for the IMP6 Home & Library layer.
// MenuBar keeps only the open-state + the picker/open/clear wiring; everything
// visual (search, overview, empty state, rows) lives here.
//
// Two enrichments over the original inline version:
//   1. Rows now show a thumbnail and, when a re-grantable FileSystemFileHandle
//      was captured for that recent (Chromium open/drop), a one-click "Reopen"
//      that re-requests read permission and hands the File straight to the
//      editor — no picker round-trip. Entries without a handle keep the original
//      "Pick again" fallback with its recentFilePickAgainMeta copy intact.
//   2. The "browsers require you to re-pick…" banner is now conditional on
//      supportsFileSystemAccess(): it only applies to fallback browsers, where
//      no handle is ever captured, so it is hidden where Reopen is available.
//
// Thumbnails/handles come from useLibraryStore.recentAssets (the IndexedDB
// side-table keyed by recentAssetId); the localStorage MRU stays the ordered
// source of truth for the entries prop.

import { useEffect, useMemo, useRef, useState, type Ref } from 'react';

import { Box, FileUp, RotateCcw, Search, X } from 'lucide-react';

import { ensureReadPermission, supportsFileSystemAccess } from '@/lib/platform/fsAccess';
import { recentAssetId } from '@/lib/library/libraryDb';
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
import { Dialog, Tooltip } from '@/ui/primitives';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SPLIT_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';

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
  /** Reopen a losslessly re-read File (from a re-grantable handle) in a tab. */
  onOpenFile: (file: File) => void | Promise<void>;
  /** Fallback: reopen the generic picker so the user re-selects the file. */
  onPickFile: () => void;
  open: boolean;
}) {
  const [recentSearch, setRecentSearch] = useState('');
  // Whichever of the two the dialog is actually offering: with recents it is
  // the search field, and with none it is the empty state's "Open File". Radix
  // otherwise autofocuses the header's close button — the one control that
  // throws away the reason the dialog was opened.
  const searchRef = useRef<HTMLInputElement>(null);
  const emptyActionRef = useRef<HTMLButtonElement>(null);
  const recentAssets = useLibraryStore((state) => state.recentAssets);
  const hydrated = useLibraryStore((state) => state.hydrated);
  const hydrateLibrary = useLibraryStore((state) => state.hydrateLibrary);
  const filteredEntries = useMemo(() => filterRecentFiles(entries, recentSearch), [entries, recentSearch]);
  const overview = useMemo(() => recentFilesOverviewMeta(entries), [entries]);
  const fsAccess = useMemo(() => supportsFileSystemAccess(), []);
  const searching = recentSearch.trim().length > 0;
  const emptyState = entries.length === 0 || filteredEntries.length === 0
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

  // Re-request read permission for a persisted handle and, when granted, hand
  // the freshly-read File to the editor. Any failure (denied permission, moved
  // file) degrades gracefully to the picker so the user is never stuck.
  const reopenFromHandle = async (handle: FileSystemFileHandle): Promise<void> => {
    try {
      const granted = await ensureReadPermission(handle);

      if (!granted) {
        onPickFile();
        return;
      }

      const file = await handle.getFile();
      await onOpenFile(file);
    } catch {
      onPickFile();
    }
  };

  return (
    <Dialog initialFocusRef={entries.length > 0 ? searchRef : emptyActionRef} open={open} onOpenChange={onOpenChange} title="Open Recent">
      <div className="space-y-4">
        {fsAccess ? null : (
          <div className="rounded border border-border bg-input px-3 py-2 text-[12px] leading-5 text-secondary">
            Browsers require you to re-pick local files before an offline web app can read them again.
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
        {entries.length > 0 ? (
          <div className="flex h-8 items-center gap-2 rounded border border-border bg-input px-2 text-secondary [@media(pointer:coarse)]:h-11">
            <Search aria-hidden="true" className="h-3.5 w-3.5 text-muted" />
            <input
              aria-label="Search recent files"
              className="focus-ring h-6 min-w-0 flex-1 rounded bg-transparent px-1 text-[12px] text-primary placeholder:text-muted [@media(pointer:coarse)]:h-9"
              onChange={(event) => setRecentSearch(event.currentTarget.value)}
              placeholder="Search recent files"
              ref={searchRef}
              type="search"
              value={recentSearch}
            />
            <span className="numeric shrink-0 text-[10px] text-muted">
              {filteredEntries.length}/{entries.length}
            </span>
            {searching ? (
              <button
                aria-label="Clear recent search"
                className="focus-ring grid h-5 w-5 place-items-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                onClick={() => setRecentSearch('')}
                type="button"
              >
                <X aria-hidden="true" className="h-3 w-3" />
              </button>
            ) : null}
          </div>
        ) : null}
        {emptyState ? (
          <RecentFilesEmptyStateView
            actionRef={emptyActionRef}
            onAction={() => {
              if (emptyState.kind === 'clear-search') {
                setRecentSearch('');
                return;
              }

              onPickFile();
            }}
            state={emptyState}
          />
        ) : (
          <div className="max-h-[260px] overflow-y-auto rounded border border-border bg-input" data-recent-files-list="true">
            {filteredEntries.map((entry) => {
              const pickMeta = recentFilePickAgainMeta(entry);
              const asset = recentAssets[recentAssetId(entry.name, entry.kind)];
              const thumbnail = asset?.thumbnail;
              // Reopen is only offered when a handle was captured AND this
              // browser can re-grant permission on it; otherwise fall back.
              const handle = fsAccess ? asset?.handle : undefined;

              return (
                <div
                  className="grid grid-cols-[auto_1fr_auto_auto] items-center gap-3 border-b border-border px-3 py-2 last:border-b-0"
                  data-recent-entry={entry.kind}
                  key={`${entry.kind}-${entry.name}-${entry.timestamp}`}
                >
                  <div className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded border border-border bg-panel">
                    {thumbnail ? (
                      <img alt="" aria-hidden="true" className="h-full w-full object-cover" src={thumbnail} />
                    ) : (
                      <Box aria-hidden="true" className="h-4 w-4 text-muted" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-[12px] text-primary">{entry.name}</div>
                    <div className="mt-0.5 text-[10px] uppercase tracking-normal text-muted">{recentFileKindLabel(entry.kind)}</div>
                  </div>
                  <div className="numeric text-right text-[11px] text-muted">{formatRecentTime(entry.timestamp)}</div>
                  {handle ? (
                    <Tooltip content={`Reopen ${entry.name} without re-picking it.`} side="left">
                      <button
                        aria-label={`Reopen ${entry.name}`}
                        className="focus-ring inline-flex h-7 items-center gap-1 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                        data-recent-action="reopen"
                        onClick={() => void reopenFromHandle(handle)}
                        type="button"
                      >
                        <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
                        Reopen
                      </button>
                    </Tooltip>
                  ) : (
                    <Tooltip content={pickMeta.tooltip} side="left">
                      <button
                        aria-label={pickMeta.ariaLabel}
                        className="focus-ring inline-flex h-7 items-center gap-1 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                        data-recent-action="pick"
                        onClick={onPickFile}
                        type="button"
                      >
                        <FileUp aria-hidden="true" className="h-3.5 w-3.5" />
                        {pickMeta.label}
                      </button>
                    </Tooltip>
                  )}
                </div>
              );
            })}
          </div>
        )}
        <div className={DIALOG_SPLIT_FOOTER_CLASS}>
          <button
            className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40`}
            disabled={entries.length === 0}
            onClick={onClear}
            type="button"
          >
            Clear Recent
          </button>
          <div className="flex gap-2">
            <button
              className={DIALOG_CANCEL_BUTTON_CLASS}
              onClick={() => onOpenChange(false)}
              type="button"
            >
              Close
            </button>
            <button
              className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-accent-muted bg-accent-muted px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-action hover:ring-1 hover:ring-inset hover:ring-action-border hover:text-white`}
              onClick={onPickFile}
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
  actionRef,
  onAction,
  state,
}: {
  /** Lands initial focus here when the dialog has no recents to search. */
  actionRef?: Ref<HTMLButtonElement>;
  onAction: () => void;
  state: RecentFilesEmptyState;
}) {
  const Icon = state.kind === 'clear-search' ? Search : Box;

  return (
    <div className="rounded border border-dashed border-border bg-input px-3 py-6 text-center">
      <Icon aria-hidden="true" className="mx-auto mb-2 h-5 w-5 text-muted" />
      <div className="text-[12px] font-medium text-secondary">{state.title}</div>
      <div className="mx-auto mt-1 max-w-[300px] text-[11px] leading-4 text-muted">{state.body}</div>
      <button
        className={`focus-ring mt-3 ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-border bg-panel px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary`}
        onClick={onAction}
        ref={actionRef}
        type="button"
      >
        {state.actionLabel}
      </button>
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
