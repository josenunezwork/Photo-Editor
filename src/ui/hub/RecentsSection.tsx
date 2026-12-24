import { useId, useMemo, useState, useSyncExternalStore } from 'react';
import { HubEmptyState } from './HubEmptyState';
import { useLibraryStore } from '@/state/libraryStore';
import { FolderOpen, PackageCheck, PackageX } from 'lucide-react';

import {
  projectExportReceiptStatus,
  readProjectExportActivity,
  subscribeProjectExportActivity,
  type ProjectExportReceipt,
} from '@/lib/library/projectExportActivity';

import {
  formatRecentExactTime,
  formatRecentWhen,
  recentAssetHasHandle,
  recentLibraryHandle,
  recentLibraryLink,
  recentLibraryPhoto,
  recentAssetThumbnail,
} from '@/lib/library/recentAssetView';
import type { LibraryProject, RecentAsset } from '@/lib/library/types';
import { recentFileKindLabel, recentFileProjectLabel, type RecentFileEntry } from '@/lib/recent/recentFiles';
import { warmEditorEntry } from '@/lib/shell/hubOpenTransition';
import { openProjectHub } from '@/lib/shell/projectHub';
import { Tooltip } from '@/ui/primitives/Tooltip';

import { PROJECT_EXPORT_ACTIVITY_COPY as EXPORT_COPY } from './projectExportActivityCopy';
import { moveHubCardFocus } from './hubCardKeys';
import { RECENT_FILE_KIND_ICON } from './recentFileKindIcon';
import { RECENTS_SECTION_COPY } from './recentsSectionCopy';
import { TEXT_LINK } from '@/ui/projects/projectButtonStyles';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';

export interface RecentsSectionProps {
  /** Recent-file entries to show, newest first (cap enforced by the caller). */
  recentPreview: RecentFileEntry[];
  /** Library side-table (thumbnails + re-grantable handles), keyed by entry id. */
  recentAssets: Record<string, RecentAsset>;
  /** Reopen a recent entry — losslessly from its handle when captured, else the picker. */
  onOpenRecent: (entry: RecentFileEntry) => void;
  /** Open the shared photo picker from the empty state. */
  onOpenFilePicker: () => void;
  /** When given and there are projects, the empty state also leads to them. */
  onOpenProjects?: () => void;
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
          <span className="truncate" title={project?.name}>{project ? project.name : EXPORT_COPY.unavailableProject}</span>
          {archived ? <span className="shrink-0 font-normal text-muted">· {EXPORT_COPY.archived}</span> : null}
        </span>
        <span className="block break-words text-[11px] text-secondary" data-export-receipt-summary={status}>{summary}</span>
        {detail ? <span className="block break-words text-[11px] text-secondary">{detail}</span> : null}
      </span>
      <span className="numeric shrink-0 text-[11px] text-muted" title={formatRecentExactTime(receipt.at) ?? undefined}>{formatRecentWhen(receipt.at)}</span>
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
    <section aria-labelledby="recents-project-exports" className="mt-8">
      <h2 className={DIALOG_SECTION_LABEL_CLASS} id="recents-project-exports">{EXPORT_COPY.heading}</h2>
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

interface RecentCardSource {
  readonly canReopen: boolean;
  readonly projectName?: string;
  readonly thumbnail?: string;
}

function useRecentCardSources(
  entries: readonly RecentFileEntry[],
  recentAssets: Record<string, RecentAsset>,
  projects: readonly LibraryProject[],
): ReadonlyMap<string, RecentCardSource> {
  // Focus and expansion re-render the grid; a catalogue-sized library is searched only when it changes.
  return useMemo(() => new Map(entries.map((entry) => {
    const ownHandle = recentAssetHasHandle(recentAssets, entry);
    const photo = ownHandle ? undefined : recentLibraryPhoto(entry, projects);
    return [entry.id, {
      canReopen: ownHandle || !!recentLibraryHandle(entry, projects) || !!recentLibraryLink(entry, projects),
      projectName: photo?.projectName,
      thumbnail: recentAssetThumbnail(recentAssets, entry) ?? photo?.thumbnail,
    }] as const;
  })), [entries, recentAssets, projects]);
}

/** A picture card's cover: it lifts under the pointer and settles under the press. Only `transform` moves. */
export const HUB_CARD_COVER = 'relative w-full overflow-hidden rounded-floating bg-panel transition-transform duration-[var(--mo-hover)] ease-pro group-hover:shadow-floating motion-safe:group-hover:-translate-y-1 motion-safe:group-active:translate-y-0';
/** The cards of one row or grid arrive together. */
export const HUB_CARDS_ARRIVE = 'animate-slide-up-fade';
const CARD_GRID = 'grid grid-cols-[repeat(auto-fill,minmax(208px,1fr))] gap-x-5 gap-y-6';
/** Start shows whole rows of four large cards. Its recent files, its projects and their seat share it, so the columns line up. */
export const START_CARD_GRID = 'grid grid-cols-2 gap-x-5 gap-y-6 md:grid-cols-4';

/** Fills the frame when that hides little of the picture; a tall or very wide one is shown whole. */
function fitCover(image: HTMLImageElement) {
  const shape = (image.naturalWidth / image.naturalHeight) / (4 / 3);
  image.style.objectFit = Math.min(shape, 1 / shape) < 0.74 ? 'contain' : 'cover';
}

/** One recent file: its picture, name and time. The whole card reopens it, or asks for the file again. */
function RecentCard({ entry, source, id, onOpen, onFocus, tabIndex }: {
  entry: RecentFileEntry;
  source: RecentCardSource;
  /** Prefix for the ids that describe the button. */
  id: string;
  onOpen: (entry: RecentFileEntry) => void;
  onFocus: () => void;
  tabIndex: number;
}) {
  const { canReopen: hasHandle, projectName, thumbnail } = source;
  const action = hasHandle ? RECENTS_SECTION_COPY.reopenLabel(entry.name) : RECENTS_SECTION_COPY.pickAgainLabel(entry.name);
  const KindIcon = RECENT_FILE_KIND_ICON[entry.kind];
  const exactTime = formatRecentExactTime(entry.timestamp);
  const when = formatRecentWhen(entry.timestamp);
  // Most cards are photos and show it; only a project file or an export needs its kind named.
  const metaLine = entry.kind === 'image' ? when : `${recentFileKindLabel(entry.kind)} · ${when}`;
  const note = hasHandle ? projectName && recentFileProjectLabel(projectName) : RECENTS_SECTION_COPY.pickAgainNote;

  return (
    <div className="group min-w-0" data-recent-card-wrap={entry.id} role="listitem">
      <Tooltip
        content={(
          <span className="block max-w-[320px]">
            <span className="block break-words">{entry.name}</span>
            {exactTime ? <span className="numeric block text-secondary">{exactTime}</span> : null}
          </span>
        )}
        side="top"
      >
        <button
          aria-describedby={`${id}-when`}
          aria-label={action}
          className="focus-ring focus-visible:!outline-offset-2 flex w-full flex-col rounded-floating text-left"
          data-hub-card=""
          data-recent-card={entry.id}
          onClick={() => onOpen(entry)}
          onFocus={() => { warmEditorEntry(); onFocus(); }}
          onPointerDown={warmEditorEntry}
          onPointerEnter={warmEditorEntry}
          tabIndex={tabIndex}
          type="button"
        >
          <span className={`${HUB_CARD_COVER} block aspect-[4/3]`} data-recent-card-cover-frame="">
            {thumbnail ? (
              <img alt="" className="block h-full w-full object-cover" draggable={false} onLoad={event => fitCover(event.currentTarget)} src={thumbnail} />
            ) : (
              <span className="grid h-full w-full place-items-center text-muted">
                <KindIcon aria-hidden="true" className="h-8 w-8" />
              </span>
            )}
          </span>
          <span className="flex w-full min-w-0 flex-col gap-0.5 px-1 pb-1 pt-2.5">
            <span className="min-w-0 truncate text-[13px] font-medium text-primary">
              {entry.name}
            </span>
            <span className="numeric min-w-0 truncate text-[11px] text-secondary" data-recent-card-meta={entry.id} id={`${id}-when`}>
              {metaLine}{note ? ` · ${note}` : null}
            </span>
          </span>
        </button>
      </Tooltip>
    </div>
  );
}

/** Recent files as one grid and one Tab stop; the page's `moveHubCardFocus` moves between the cards. */
function RecentCards({ entries, recentAssets, onOpenRecent, labelledBy, grid = CARD_GRID }: {
  grid?: string;
  entries: readonly RecentFileEntry[];
  recentAssets: Record<string, RecentAsset>;
  onOpenRecent: (entry: RecentFileEntry) => void;
  labelledBy: string;
}) {
  const projects = useLibraryStore(state => state.projects);
  const cardSources = useRecentCardSources(entries, recentAssets, projects);
  const id = useId();
  const [activeId, setActiveId] = useState<string | null>(null);
  const stopId = entries.some(entry => entry.id === activeId) ? activeId : entries[0]?.id;
  return (
    <div aria-labelledby={labelledBy} className={`${grid} ${HUB_CARDS_ARRIVE}`} data-recents-grid="true" role="list">
      {entries.map((entry, index) => (
        <RecentCard entry={entry} id={`${id}-${index.toString()}`} key={entry.id} onFocus={() => setActiveId(entry.id)} onOpen={onOpenRecent}
          source={cardSources.get(entry.id)!} tabIndex={entry.id === stopId ? 0 : -1} />
      ))}
    </div>
  );
}

/** Start's own recent files: the newest as the same cards Recents shows, with a way to the rest. */
export function StartRecentRow({ entries, recentAssets, count, onOpenRecent, onShowAll }: {
  entries: readonly RecentFileEntry[];
  recentAssets: Record<string, RecentAsset>;
  /** How many to show: two rows, or one when the person's projects follow. */
  count: number;
  onOpenRecent: (entry: RecentFileEntry) => void;
  onShowAll: () => void;
}) {
  const headingId = useId();
  const shown = useMemo(() => entries.slice(0, count), [count, entries]);
  return (
    <section aria-labelledby={headingId} data-start-recent-row="true">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className={DIALOG_SECTION_LABEL_CLASS} id={headingId}>{RECENTS_SECTION_COPY.startHeading}</h3>
        {entries.length > count ? (
          <button aria-label={RECENTS_SECTION_COPY.showAllLabel} className={TEXT_LINK} data-start-recent-all="true" onClick={onShowAll} type="button">
            {RECENTS_SECTION_COPY.showAll}
          </button>
        ) : null}
      </div>
      <RecentCards entries={shown} grid={START_CARD_GRID} labelledBy={headingId} onOpenRecent={onOpenRecent} recentAssets={recentAssets} />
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
  onOpenProjects,
}: RecentsSectionProps) {
  const projects = useLibraryStore(state => state.projects);
  const exports = useSyncExternalStore(subscribeProjectExportActivity, readProjectExportActivity);

  const exportList = exports.length > 0 ? <ProjectExportList projects={projects} receipts={exports} /> : null;
  if (recentPreview.length === 0) {
    return (
      <div className={exportList ? 'min-h-0 flex-1 overflow-y-auto p-4' : 'h-full'} data-activity-clearance={exportList ? 'true' : undefined}>
        <div className={exportList ? 'h-[280px]' : 'h-full'}>
          <HubEmptyState
            description={RECENTS_SECTION_COPY.emptyDescription}
            ghost={onOpenProjects && projects.some(project => project.archivedAt === undefined && project.deletedAt === undefined)
              ? { 'data-recents-projects': 'true', label: RECENTS_SECTION_COPY.projectsAction, onClick: onOpenProjects } : undefined}
            spot="recents"
            primary={{ 'data-recents-open': 'true', icon: FolderOpen, label: RECENTS_SECTION_COPY.startAction, onClick: onOpenFilePicker }}
            title={RECENTS_SECTION_COPY.emptyTitle}
            wrapperProps={{ 'data-recents-empty': 'true' }}
          />
        </div>
        {exportList}
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4" data-activity-clearance="true" onKeyDown={moveHubCardFocus}>
      <h2 className={DIALOG_SECTION_LABEL_CLASS} id="recents-files">{RECENTS_SECTION_COPY.activityHeading}</h2>
      <div className="mt-3">
        <RecentCards entries={recentPreview} labelledBy="recents-files" onOpenRecent={onOpenRecent} recentAssets={recentAssets} />
      </div>
      {exportList}
    </div>
  );
}
