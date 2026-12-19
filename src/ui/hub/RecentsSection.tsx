import { useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { HubEmptyState } from './HubEmptyState';
import { useLibraryStore } from '@/state/libraryStore';
import { History, Image as ImageIcon, FolderOpen, PackageCheck, PackageX } from 'lucide-react';

import {
  projectExportReceiptStatus,
  readProjectExportActivity,
  subscribeProjectExportActivity,
  type ProjectExportReceipt,
} from '@/lib/library/projectExportActivity';

import {
  formatRecentRelativeTime,
  recentAssetHasHandle,
  recentLibraryHandle,
  recentLibraryLink,
  recentAssetThumbnail,
} from '@/lib/library/recentAssetView';
import type { LibraryProject, RecentAsset } from '@/lib/library/types';
import { recentFileKindLabel, type RecentFileEntry } from '@/lib/recent/recent';
import { inferGridColumns, nextGridIndex } from '@/lib/shell/gridRoving';
import { warmEditorEntry } from '@/lib/shell/hubOpenTransition';
import { openProjectHub } from '@/lib/shell/projectHub';
import { Tooltip } from '@/ui/primitives';

import { PROJECT_EXPORT_ACTIVITY_COPY as EXPORT_COPY } from './projectExportActivityCopy';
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

const INITIAL_EXPORT_RECEIPT_LIMIT = 6;

function ProjectExportRow({ receipt, projects }: { receipt: ProjectExportReceipt; projects: readonly LibraryProject[] }) {
  const status = projectExportReceiptStatus(receipt);
  const summary = EXPORT_COPY.summary(receipt, status);
  const detail = EXPORT_COPY.detail(receipt, status);
  // A deleted project, or a new one that reused the id, is not the project this attempt exported.
  const project = projects.find(
    entry => entry.id === receipt.projectId && entry.createdAt === receipt.projectCreatedAt && entry.deletedAt === undefined,
  );
  const archived = project?.archivedAt !== undefined;
  const Icon = status === 'complete' ? PackageCheck : PackageX;
  const body = (
    <>
      <Icon aria-hidden="true" className={`h-4 w-4 shrink-0 ${status === 'complete' ? 'text-success' : 'text-warn'}`} />
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-baseline gap-1 text-[12px] font-medium text-primary">
          <span className="truncate">{project ? project.name : EXPORT_COPY.unavailableProject}</span>
          {archived ? <span className="shrink-0 font-normal text-muted">· {EXPORT_COPY.archived}</span> : null}
        </span>
        <span className="block break-words text-[11px] text-secondary" data-export-receipt-summary={status}>{summary}</span>
        {detail ? <span className="block break-words text-[11px] text-secondary">{detail}</span> : null}
      </span>
      <span className="numeric shrink-0 text-[11px] text-muted">{formatRecentRelativeTime(receipt.at)}</span>
    </>
  );
  const row = 'flex w-full min-w-0 items-center gap-2 rounded bg-panel px-2.5 py-2 text-left';
  if (!project) return <li className={`${row} text-secondary`} data-export-receipt={receipt.id}>{body}</li>;
  const accessibleName = archived ? `${project.name} · ${EXPORT_COPY.archived}` : project.name;
  return (
    <li data-export-receipt={receipt.id}>
      <button
        aria-label={EXPORT_COPY.openLabel(accessibleName, detail ? `${summary} · ${detail}` : summary)}
        className={`${row} focus-ring transition-colors duration-150 ease-pro hover:bg-panel-raised`}
        onClick={() => openProjectHub({ section: 'projects', projectId: project.id })}
        type="button"
      >
        {body}
      </button>
    </li>
  );
}

function ProjectExportList({ receipts, projects }: { receipts: readonly ProjectExportReceipt[]; projects: readonly LibraryProject[] }) {
  const [expanded, setExpanded] = useState(false);
  const hasOverflow = receipts.length > INITIAL_EXPORT_RECEIPT_LIMIT;
  const visibleReceipts = expanded || !hasOverflow ? receipts : receipts.slice(0, INITIAL_EXPORT_RECEIPT_LIMIT);

  return (
    <section aria-labelledby="recents-project-exports" className="mb-4">
      <div className="text-[11px] font-medium uppercase tracking-normal text-muted" id="recents-project-exports">{EXPORT_COPY.heading}</div>
      <div className="mt-0.5 text-[11px] text-secondary">{EXPORT_COPY.description}</div>
      <ul className="mt-2 grid gap-1.5 lg:grid-cols-2">
        {visibleReceipts.map(receipt => <ProjectExportRow key={receipt.id} projects={projects} receipt={receipt} />)}
      </ul>
      {hasOverflow ? (
        <button
          aria-expanded={expanded}
          className="btn btn-ghost focus-ring mo-press mt-2 min-h-7 rounded px-2 text-[11px] font-medium text-accent-hover hover:bg-button-fill [@media(pointer:coarse)]:min-h-11"
          data-export-receipts-toggle
          onClick={() => setExpanded((current) => !current)}
          type="button"
        >
          {expanded ? EXPORT_COPY.showFewer : EXPORT_COPY.showAll(receipts.length)}
        </button>
      ) : null}
    </section>
  );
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
  const exports = useSyncExternalStore(subscribeProjectExportActivity, readProjectExportActivity);
  const [activeRecentId, setActiveRecentId] = useState<string | null>(null);
  const recentButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const rovingRecentId = recentPreview.some((entry) => entry.id === activeRecentId)
    ? activeRecentId
    : recentPreview[0]?.id ?? null;

  const handleRecentKeyDown = (index: number, event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) {
      return;
    }
    const columns = inferGridColumns(recentPreview.map((entry) => recentButtonRefs.current.get(entry.id)), 4);
    const nextIndex = nextGridIndex(event.key, index, recentPreview.length, columns);
    if (nextIndex === null) return;
    event.preventDefault();
    const nextEntry = recentPreview[nextIndex];
    if (!nextEntry) return;
    setActiveRecentId(nextEntry.id);
    recentButtonRefs.current.get(nextEntry.id)?.focus();
  };

  const exportList = exports.length > 0 ? <ProjectExportList projects={projects} receipts={exports} /> : null;
  if (recentPreview.length === 0) {
    return (
      <div className={exportList ? 'min-h-0 flex-1 overflow-y-auto p-4' : 'h-full'}>
        {exportList}
        <div className={exportList ? 'mt-6 h-[280px]' : 'h-full'}>
          <HubEmptyState
            description={RECENTS_SECTION_COPY.emptyDescription}
            icon={History}
            primary={{ 'data-recents-open': 'true', icon: FolderOpen, label: RECENTS_SECTION_COPY.startAction, onClick: onOpenFilePicker }}
            title={RECENTS_SECTION_COPY.emptyTitle}
            wrapperProps={{ 'data-recents-empty': 'true' }}
          />
        </div>
      </div>
    );
  }

  const activityDescription = RECENTS_SECTION_COPY.activityDescription;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4">
      {/* The hub header's Open File sits directly above, so this pane does not repeat it. */}
      {exportList}
      <div>
        <div className="text-[11px] font-medium uppercase tracking-normal text-muted">{RECENTS_SECTION_COPY.activityHeading}</div>
        {activityDescription ? <div className="mt-0.5 text-[11px] text-secondary">{activityDescription}</div> : null}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 min-[420px]:grid-cols-3 lg:grid-cols-4" data-recents-grid="true">
        {recentPreview.map((entry, index) => {
          const thumbnail = recentAssetThumbnail(recentAssets, entry);
          const hasHandle = recentAssetHasHandle(recentAssets, entry) || !!recentLibraryHandle(entry, projects) || !!recentLibraryLink(entry, projects);
          const action = hasHandle ? RECENTS_SECTION_COPY.reopenLabel(entry.name) : RECENTS_SECTION_COPY.pickAgainLabel(entry.name);

          return (
            <Tooltip content={action} key={entry.id} side="top">
              <button
                aria-label={action}
                className="group focus-ring overflow-hidden rounded-floating bg-panel text-left transition-colors duration-150 ease-pro hover:bg-panel-raised"
                onClick={() => onOpenRecent(entry)}
                onFocus={() => { setActiveRecentId(entry.id); warmEditorEntry(); }}
                onKeyDown={(event) => handleRecentKeyDown(index, event)}
                onPointerDown={warmEditorEntry}
                onPointerEnter={warmEditorEntry}
                ref={(node) => {
                  if (node) recentButtonRefs.current.set(entry.id, node);
                  else recentButtonRefs.current.delete(entry.id);
                }}
                tabIndex={entry.id === rovingRecentId ? 0 : -1}
                type="button"
              >
                <span className="block aspect-[4/3] w-full overflow-hidden bg-inset">
                  {thumbnail ? (
                    <img alt="" className="h-full w-full object-contain" draggable={false} src={thumbnail} />
                  ) : (
                    <span className="grid h-full w-full place-items-center text-muted">
                      <ImageIcon aria-hidden="true" className="h-6 w-6" />
                    </span>
                  )}
                </span>
                <span className="block p-2">
                  <span className="block truncate text-[12px] font-medium text-primary">{entry.name}</span>
                  <span className="mt-0.5 flex items-center justify-between gap-2 text-[11px] uppercase tracking-normal text-muted">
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
