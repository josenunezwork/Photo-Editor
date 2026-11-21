import { useLibraryStore } from '@/state/libraryStore';
import { History, Image as ImageIcon, FolderOpen } from 'lucide-react';

import {
  formatRecentRelativeTime,
  recentAssetHasHandle,
  recentLibraryHandle,
  recentAssetThumbnail,
} from '@/lib/library/recentAssetView';
import type { RecentAsset } from '@/lib/library/types';
import { recentFileKindLabel, type RecentFileEntry } from '@/lib/recent/recent';
import { warmEditorEntry } from '@/lib/shell/hubOpenTransition';
import { Tooltip } from '@/ui/primitives';

import { RECENTS_SECTION_COPY } from './recentsSectionCopy';

export interface RecentsSectionProps {
  /** Recent-file entries to show, newest first (cap enforced by the caller). */
  recentPreview: RecentFileEntry[];
  /** Library side-table (thumbnails + re-grantable handles), keyed by entry id. */
  recentAssets: Record<string, RecentAsset>;
  /** Reopen a recent entry — losslessly from its handle when captured, else the picker. */
  onOpenRecent: (entry: RecentFileEntry) => void;
  /** Open the shared photo picker from the empty state. */
  onOpenFilePicker: () => void;
}

/**
 * The Project Hub's recent-activity grid pairs each entry with its thumbnail,
 * kind, and relative time. Its accessible action distinguishes a stored handle
 * from a file that needs picking again. The empty state opens the same photo picker as Start.
 */
export function RecentsSection({
  recentPreview,
  recentAssets,
  onOpenRecent,
  onOpenFilePicker,
}: RecentsSectionProps) {
  const projects = useLibraryStore(state => state.projects);
  if (recentPreview.length === 0) {
    return (
      <div className="grid h-full place-items-center p-4">
        <div
          className="max-w-sm rounded border border-border bg-panel-raised p-6 text-center"
          data-recents-empty="true"
        >
          <History aria-hidden="true" className="mx-auto h-8 w-8 text-muted" />
          <p className="mt-3 text-[13px] font-medium text-primary">{RECENTS_SECTION_COPY.emptyTitle}</p>
          <p className="mt-1 text-[12px] text-secondary">
            {RECENTS_SECTION_COPY.emptyDescription}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <button
              className="focus-ring inline-flex h-8 items-center gap-1.5 rounded border border-action bg-action px-3 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-action hover:ring-1 hover:ring-inset hover:ring-action-border hover:text-white"
              onClick={onOpenFilePicker}
              type="button"
            >
              <FolderOpen aria-hidden="true" className="h-3.5 w-3.5" />
              {RECENTS_SECTION_COPY.startAction}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4">
      {/* The hub header's Open File sits directly above, so this pane does not repeat it. */}
      <div>
        <div className="text-[11px] font-medium uppercase tracking-normal text-muted">{RECENTS_SECTION_COPY.activityHeading}</div>
        <div className="mt-0.5 text-[11px] text-secondary">{RECENTS_SECTION_COPY.activityDescription}</div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 min-[420px]:grid-cols-3 lg:grid-cols-4">
        {recentPreview.map((entry) => {
          const thumbnail = recentAssetThumbnail(recentAssets, entry);
          const hasHandle = recentAssetHasHandle(recentAssets, entry) || !!recentLibraryHandle(entry, projects);
          const action = hasHandle ? RECENTS_SECTION_COPY.reopenLabel(entry.name) : RECENTS_SECTION_COPY.pickAgainLabel(entry.name);

          return (
            <Tooltip content={action} key={entry.id} side="top">
              <button
                aria-label={action}
                className="group focus-ring overflow-hidden rounded border border-border bg-input text-left transition-colors duration-150 ease-pro hover:border-accent-muted hover:bg-hover"
                onClick={() => onOpenRecent(entry)}
                onFocus={warmEditorEntry}
                onPointerDown={warmEditorEntry}
                onPointerEnter={warmEditorEntry}
                type="button"
              >
                <span className="block aspect-[4/3] w-full overflow-hidden border-b border-border bg-inset">
                  {thumbnail ? (
                    <img alt="" className="h-full w-full object-contain" draggable={false} src={thumbnail} />
                  ) : (
                    <span className="grid h-full w-full place-items-center text-muted">
                      <ImageIcon aria-hidden="true" className="h-6 w-6" />
                    </span>
                  )}
                </span>
                <span className="block px-2 py-1.5">
                  <span className="block truncate text-[11px] font-medium text-primary">{entry.name}</span>
                  <span className="mt-0.5 flex items-center justify-between gap-2 text-[9px] uppercase tracking-normal text-muted">
                    <span>{recentFileKindLabel(entry.kind)}</span>
                    <span className="numeric normal-case">{formatRecentRelativeTime(entry.timestamp)}</span>
                  </span>
                  <span className="mt-1 block text-[11px] text-secondary">{hasHandle ? RECENTS_SECTION_COPY.reopenAction : RECENTS_SECTION_COPY.pickAgainAction}</span>
                </span>
              </button>
            </Tooltip>
          );
        })}
      </div>
    </div>
  );
}
