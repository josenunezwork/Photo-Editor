import { History, Image as ImageIcon, Sparkles } from 'lucide-react';

import {
  formatRecentRelativeTime,
  recentAssetHasHandle,
  recentAssetThumbnail,
} from '@/lib/library/recentAssetView';
import type { RecentAsset } from '@/lib/library/types';
import type { RecentFileEntry } from '@/lib/recent/recent';
import { Tooltip } from '@/ui/primitives';

function recentKindLabel(kind: RecentFileEntry['kind']): string {
  if (kind === 'project') {
    return 'Project';
  }

  if (kind === 'export') {
    return 'Export';
  }

  return 'Image';
}

export interface RecentsSectionProps {
  /** Recent-file entries to show, newest first (cap enforced by the caller). */
  recentPreview: RecentFileEntry[];
  /** Library side-table (thumbnails + re-grantable handles), keyed by entry id. */
  recentAssets: Record<string, RecentAsset>;
  /** Reopen a recent entry — losslessly from its handle when captured, else the picker. */
  onOpenRecent: (entry: RecentFileEntry) => void;
  /** Open the file picker (the "Pick File…" quick action in the populated header). */
  onOpenFilePicker: () => void;
  /** Jump the hub to the Start section — the empty-state CTA (nothing to reopen yet). */
  onJumpToStart: () => void;
}

/**
 * Recents pane of the Project Hub: the recent-activity grid ported verbatim from
 * the old HomeDashboard (composite thumbnails, kind + relative-time captions,
 * lossless-reopen vs re-pick accessible names). Standalone as its own hub section
 * now, so it owns an empty state following the house icon + heading + CTA pattern.
 */
export function RecentsSection({
  recentPreview,
  recentAssets,
  onOpenRecent,
  onOpenFilePicker,
  onJumpToStart,
}: RecentsSectionProps) {
  if (recentPreview.length === 0) {
    return (
      <div className="grid h-full place-items-center p-4">
        <div
          className="max-w-sm rounded border border-border bg-panel-raised p-6 text-center"
          data-recents-empty="true"
        >
          <History aria-hidden="true" className="mx-auto h-8 w-8 text-muted" />
          <p className="mt-3 text-[13px] font-medium text-primary">No recent files yet</p>
          <p className="mt-1 text-[12px] text-secondary">
            Files you open or export show up here so you can jump back into them.
          </p>
          <button
            className="focus-ring mt-4 inline-flex h-8 items-center gap-1.5 rounded border border-accent-muted bg-accent-muted px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-action hover:ring-1 hover:ring-inset hover:ring-action-border hover:text-white"
            onClick={onJumpToStart}
            type="button"
          >
            <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
            Start a document
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-[11px] font-medium uppercase tracking-normal text-muted">Recent activity</div>
          <div className="mt-0.5 text-[11px] text-secondary">Reopen a recent file, or pick a new one.</div>
        </div>
        <button
          className="focus-ring h-7 shrink-0 rounded border border-border bg-input px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          onClick={onOpenFilePicker}
          type="button"
        >
          Pick File…
        </button>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 min-[420px]:grid-cols-3 lg:grid-cols-4">
        {recentPreview.map((entry) => {
          const thumbnail = recentAssetThumbnail(recentAssets, entry);
          const hasHandle = recentAssetHasHandle(recentAssets, entry);

          return (
            <Tooltip content={hasHandle ? `Reopen ${entry.name}` : `Pick ${entry.name} again`} key={entry.id} side="top">
              <button
                aria-label={hasHandle ? `Reopen ${entry.name}` : `Pick ${entry.name} again`}
                className="group focus-ring overflow-hidden rounded border border-border bg-input text-left transition-colors duration-150 ease-pro hover:border-accent-muted hover:bg-hover"
                onClick={() => onOpenRecent(entry)}
                type="button"
              >
                <span className="block aspect-[4/3] w-full overflow-hidden border-b border-border bg-canvas">
                  {thumbnail ? (
                    <img alt="" className="h-full w-full object-cover" draggable={false} src={thumbnail} />
                  ) : (
                    <span className="grid h-full w-full place-items-center text-muted">
                      <ImageIcon aria-hidden="true" className="h-6 w-6" />
                    </span>
                  )}
                </span>
                <span className="block px-2 py-1.5">
                  <span className="block truncate text-[11px] font-medium text-primary">{entry.name}</span>
                  <span className="mt-0.5 flex items-center justify-between gap-2 text-[9px] uppercase tracking-normal text-muted">
                    <span>{recentKindLabel(entry.kind)}</span>
                    <span className="numeric normal-case">{formatRecentRelativeTime(entry.timestamp)}</span>
                  </span>
                </span>
              </button>
            </Tooltip>
          );
        })}
      </div>
    </div>
  );
}
