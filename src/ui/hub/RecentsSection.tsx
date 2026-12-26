import { lazy, Suspense, useId, useMemo, useState, useSyncExternalStore } from 'react';
import { HubEmptyState } from './HubEmptyState';
import { useLibraryStore } from '@/state/libraryStore';
import { FolderOpen, Image as OriginalIcon, PackageCheck, PackageX } from 'lucide-react';

import {
  projectExportReceiptStatus,
  readProjectExportActivity,
  subscribeProjectExportActivity,
  type ProjectExportReceipt,
} from '@/lib/library/projectExportActivity';

import { formatRecentExactTime, formatRecentWhen } from '@/lib/library/recentAssetView';
import type { LibraryProject, RecentAsset } from '@/lib/library/types';
import type { RecentFileEntry } from '@/lib/recent/recentFiles';
import { warmEditorEntry } from '@/lib/shell/hubOpenTransition';
import { openProjectHub } from '@/lib/shell/projectHub';
import { calendarDaysBetween } from '@/lib/shell/timeFormat';
import { DoorMark } from '@/ui/primitives/DoorMark';
import { IconButton } from '@/ui/primitives/IconButton';
import { Tooltip } from '@/ui/primitives/Tooltip';

import { PROJECT_EXPORT_ACTIVITY_COPY as EXPORT_COPY } from './projectExportActivityCopy';
import { moveHubCardFocus } from './hubCardKeys';
import { isSavedUnder, type RecentUnder, type RecentWork } from '@/ui/dialogs/recent/recentWork';
import { recentWorkFace, type RecentWorkFace } from '@/ui/dialogs/recent/recentWorkFace';
import type { StoredPicture as LoadedPicture } from './StoredPicture';
import { RECENT_WORK_COPY as COPY } from '@/ui/dialogs/recent/recentWorkCopy';
import { useOpenRecentWork, type OpenRecentWorkProps } from '@/ui/dialogs/recent/useOpenRecentWork';
import { TEXT_LINK } from '@/ui/projects/projectButtonStyles';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';

export interface RecentsSectionProps {
  /** The pieces of work to list, from `recentWork`. */
  works: readonly RecentWork[];
  /** Library side-table (thumbnails + re-grantable handles), keyed by entry id. */
  recentAssets: Record<string, RecentAsset>;
  /** Reopen a recent entry — losslessly from its handle when captured, else the picker. */
  onOpenRecent: (entry: RecentFileEntry) => void;
  /** Shows an open tab and leaves the hub. */
  onShowTab: (tabId: string) => void;
  /** Restores the one waiting copy, or opens the review of several. */
  onRestoreUnsaved?: () => void;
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

const COVER_IMAGE = 'block h-full w-full object-cover';
// Without its picture a card still opens, so a failed load leaves the frame empty.
const StoredPicture = lazy<typeof LoadedPicture>(() => import('./StoredPicture')
  .then(module => ({ default: module.StoredPicture }), () => ({ default: () => null })));
const UNDER_BUTTON = 'absolute right-2 top-2 !bg-panel-raised opacity-0 shadow-floating transition-[opacity,transform] duration-[var(--mo-hover)] ease-pro group-hover:opacity-100 focus-visible:opacity-100 motion-safe:group-hover:-translate-y-1 [@media(pointer:coarse)]:opacity-100';

/** One piece of work: its picture as it is now, its name, when, and where it lives. */
function RecentCard({ work, face, id, onOpen, onOpenUnder, onFocus, tabIndex }: {
  work: RecentWork;
  face: RecentWorkFace;
  /** Prefix for the ids that describe the button. */
  id: string;
  onOpen: (work: RecentWork) => void;
  onOpenUnder: (under: RecentUnder) => void;
  onFocus: () => void;
  tabIndex: number;
}) {
  const { icon: KindIcon } = face;
  const picture = face.live ?? face.thumbnail;
  // A stored thumbnail is a reference to be read; every other picture is one an `<img>` can show.
  const stored = !face.live && picture && !picture.startsWith('data:') ? picture : null;
  const noPicture = (
    <span className="grid h-full w-full place-items-center text-muted">
      <KindIcon aria-hidden="true" className="h-8 w-8" />
    </span>
  );
  const exactTime = formatRecentExactTime(work.at);
  const under = work.kind === 'project' ? undefined : work.under;
  const underIsSaved = under !== undefined && isSavedUnder(under);
  const underLabel = underIsSaved ? COPY.openSaved : COPY.openOriginal;

  return (
    <div className="group relative min-w-0" data-recent-card-wrap={work.id} role="listitem">
      <Tooltip
        content={(
          <span className="block max-w-[320px]">
            <span className="block break-words">{work.name}</span>
            {exactTime ? <span className="numeric block text-secondary">{exactTime}</span> : null}
          </span>
        )}
        side="top"
      >
        <button
          aria-describedby={`${id}-when`}
          aria-label={face.label}
          className="focus-ring focus-visible:!outline-offset-2 flex w-full flex-col rounded-floating text-left"
          data-hub-card=""
          data-recent-card={work.id}
          data-recent-kind={work.kind}
          onClick={() => onOpen(work)}
          onFocus={() => { warmEditorEntry(); onFocus(); }}
          onPointerDown={warmEditorEntry}
          onPointerEnter={warmEditorEntry}
          tabIndex={tabIndex}
          type="button"
        >
          <span className={`${HUB_CARD_COVER} block aspect-[4/3]`} data-recent-card-cover-frame="">
            {stored ? (
              <Suspense fallback={null}>
                <StoredPicture className={COVER_IMAGE} none={noPicture} onLoad={event => fitCover(event.currentTarget)} reference={stored} />
              </Suspense>
            ) : picture ? (
              <img alt="" className={COVER_IMAGE} draggable={false} onLoad={event => fitCover(event.currentTarget)} src={picture} />
            ) : noPicture}
          </span>
          <span className="flex w-full min-w-0 flex-col gap-0.5 px-1 pb-1 pt-2.5">
            <span className="flex min-w-0 items-center gap-1.5 text-[13px] font-medium text-primary">
              {work.kind === 'unsaved' ? <DoorMark className="shrink-0" /> : null}
              <span className="min-w-0 truncate">{work.name}</span>
            </span>
            <span className="numeric min-w-0 truncate text-[11px] text-secondary" data-recent-card-meta={work.id} id={`${id}-when`}>
              {face.meta}
            </span>
          </span>
        </button>
      </Tooltip>
      {under ? (
        <Tooltip content={underLabel} side="top">
          <IconButton className={UNDER_BUTTON} data-recent-under={under.kind} label={`${underLabel}: ${work.name}`} onClick={() => onOpenUnder(under)}
            onFocus={onFocus} size="sm" tabIndex={tabIndex}>
            {underIsSaved ? <FolderOpen aria-hidden="true" className="h-4 w-4" /> : <OriginalIcon aria-hidden="true" className="h-4 w-4" />}
          </IconButton>
        </Tooltip>
      ) : null}
    </div>
  );
}

/** Recent work as one grid and one Tab stop; the page's `moveHubCardFocus` moves between the cards. */
function RecentCards({ works, labelledBy, grid = CARD_GRID, ...open }: OpenRecentWorkProps & {
  grid?: string;
  works: readonly RecentWork[];
  labelledBy: string;
}) {
  const projects = useLibraryStore(state => state.projects);
  const { recentAssets } = open;
  // Focus re-renders the grid; a catalogue-sized library is searched only when it changes.
  const faces = useMemo(() => works.map(work => recentWorkFace(work, recentAssets, projects)), [works, recentAssets, projects]);
  const { openWork, openUnder } = useOpenRecentWork(open);
  const id = useId();
  const [activeId, setActiveId] = useState<string | null>(null);
  const stopId = works.some(work => work.id === activeId) ? activeId : works[0]?.id;
  return (
    <div aria-labelledby={labelledBy} className={`${grid} ${HUB_CARDS_ARRIVE}`} data-recents-grid="true" role="list">
      {works.map((work, index) => (
        <RecentCard face={faces[index]!} id={`${id}-${index.toString()}`} key={work.id} onFocus={() => setActiveId(work.id)} onOpen={openWork}
          onOpenUnder={openUnder} tabIndex={work.id === stopId ? 0 : -1} work={work} />
      ))}
    </div>
  );
}

/** Start's own recent work: the newest as the same cards Recents shows, with a way to the rest. */
export function StartRecentRow({ works, count, onShowAll, ...open }: OpenRecentWorkProps & {
  works: readonly RecentWork[];
  /** How many to show: two rows, or one when the person's projects follow. */
  count: number;
  onShowAll: () => void;
}) {
  const headingId = useId();
  const shown = useMemo(() => works.slice(0, count), [count, works]);
  return (
    <section aria-labelledby={headingId} data-start-recent-row="true">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className={DIALOG_SECTION_LABEL_CLASS} id={headingId}>{COPY.startHeading}</h3>
        {works.length > count ? (
          <button aria-label={COPY.showAllLabel} className={TEXT_LINK} data-start-recent-all="true" onClick={onShowAll} type="button">
            {COPY.showAll}
          </button>
        ) : null}
      </div>
      <RecentCards {...open} grid={START_CARD_GRID} labelledBy={headingId} works={shown} />
    </section>
  );
}

/**
 * Where a person finds what they worked on last: every piece of work once, newest first, as it looks now. The empty
 * state opens the same photo picker as Start.
 */
type RecentDayBucket = 'today' | 'yesterday' | 'week' | 'earlier';

const RECENT_DAY_LABELS: Readonly<Record<RecentDayBucket, string>> = {
  today: 'Today',
  yesterday: 'Yesterday',
  week: 'This week',
  earlier: 'Earlier',
};

export function recentDayBucket(timestamp: number, now: Date): RecentDayBucket {
  const days = calendarDaysBetween(timestamp, now.getTime());
  if (!Number.isFinite(days)) return 'earlier';
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return 'week';
  return 'earlier';
}

function groupRecentWorksByDay(works: readonly RecentWork[]): readonly { readonly id: RecentDayBucket; readonly label: string; readonly works: readonly RecentWork[] }[] {
  const now = new Date();
  const order: RecentDayBucket[] = ['today', 'yesterday', 'week', 'earlier'];
  const buckets = new Map<RecentDayBucket, RecentWork[]>();
  for (const work of works) {
    const bucket = recentDayBucket(work.at, now);
    const list = buckets.get(bucket);
    if (list) list.push(work);
    else buckets.set(bucket, [work]);
  }
  return order
    .filter((id) => buckets.has(id))
    .map((id) => ({ id, label: RECENT_DAY_LABELS[id], works: buckets.get(id)! }));
}

export function RecentsSection({
  works,
  recentAssets,
  onRestoreUnsaved,
  onShowTab,
  onOpenRecent,
  onOpenFilePicker,
  onOpenProjects,
}: RecentsSectionProps) {
  const projects = useLibraryStore(state => state.projects);
  const libraryRead = useLibraryStore(state => state.hydrationStatus !== 'loading');
  const exports = useSyncExternalStore(subscribeProjectExportActivity, readProjectExportActivity);
  const dayGroups = useMemo(() => groupRecentWorksByDay(works), [works]);

  // Until the projects are read the list would show originals that their saved work is about to replace.
  if (!libraryRead) return null;
  const exportList = exports.length > 0 ? <ProjectExportList projects={projects} receipts={exports} /> : null;
  if (works.length === 0) {
    return (
      <div className={exportList ? 'min-h-0 flex-1 overflow-y-auto p-4' : 'h-full'} data-activity-clearance={exportList ? 'true' : undefined}>
        <div className={exportList ? 'h-[280px]' : 'h-full'}>
          <HubEmptyState
            description={COPY.emptyDescription}
            ghost={onOpenProjects && projects.some(project => project.archivedAt === undefined && project.deletedAt === undefined)
              ? { 'data-recents-projects': 'true', label: COPY.projectsAction, onClick: onOpenProjects } : undefined}
            spot="recents"
            primary={{ 'data-recents-open': 'true', icon: FolderOpen, label: COPY.startAction, onClick: onOpenFilePicker }}
            title={COPY.emptyTitle}
            wrapperProps={{ 'data-recents-empty': 'true' }}
          />
        </div>
        {exportList}
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4" data-activity-clearance="true" onKeyDown={moveHubCardFocus}>
      {dayGroups.length > 1 || dayGroups[0]?.id === 'yesterday' ? (
        <div className="space-y-6">
          {dayGroups.map((group) => {
            const headingId = `recents-files-${group.id}`;
            return (
              <section aria-labelledby={headingId} key={group.id}>
                <h2 className={DIALOG_SECTION_LABEL_CLASS} id={headingId}>{group.label}</h2>
                <div className="mt-3">
                  <RecentCards labelledBy={headingId} onOpenRecent={onOpenRecent} onRestoreUnsaved={onRestoreUnsaved} onShowTab={onShowTab} recentAssets={recentAssets} works={group.works} />
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <>
          <h2 className={DIALOG_SECTION_LABEL_CLASS} id="recents-files">{dayGroups[0]?.label ?? COPY.activityHeading}</h2>
          <div className="mt-3">
            <RecentCards labelledBy="recents-files" onOpenRecent={onOpenRecent} onRestoreUnsaved={onRestoreUnsaved} onShowTab={onShowTab} recentAssets={recentAssets} works={works} />
          </div>
        </>
      )}
      {exportList}
    </div>
  );
}
