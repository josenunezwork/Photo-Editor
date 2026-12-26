import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { HubEmptyState } from './HubEmptyState';
import { useLibraryStore } from '@/state/libraryStore';
import { FolderOpen, Image as OriginalIcon, PackageCheck, PackageX, X } from 'lucide-react';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';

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

/** Fills the frame for ordinary landscape and portrait photos; only extreme panoramas or tall strips stay whole. */
function fitCover(image: HTMLImageElement) {
  const shape = (image.naturalWidth / image.naturalHeight) / (4 / 3);
  image.style.objectFit = Math.min(shape, 1 / shape) < 0.45 ? 'contain' : 'cover';
}

const COVER_IMAGE = 'block h-full w-full object-cover';
// Without its picture a card still opens, so a failed load leaves the frame empty.
const StoredPicture = lazy<typeof LoadedPicture>(() => import('./StoredPicture')
  .then(module => ({ default: module.StoredPicture }), () => ({ default: () => null })));
const CARD_ACTIONS = 'absolute right-2 top-2 flex items-center gap-1 opacity-0 transition-[opacity,transform] duration-[var(--mo-hover)] ease-pro group-hover:opacity-100 focus-within:opacity-100 motion-safe:group-hover:-translate-y-1 [@media(pointer:coarse)]:opacity-100';
const CARD_ACTION_BUTTON = '!bg-panel-raised shadow-floating aria-disabled:cursor-default aria-disabled:opacity-dim';

/** One piece of work: its picture as it is now, its name, when, and where it lives. */
function RecentCard({ work, face, id, onOpen, onOpenUnder, onRemove, removing = false, onFocus, tabIndex }: {
  work: RecentWork;
  face: RecentWorkFace;
  /** Prefix for the ids that describe the button. */
  id: string;
  onOpen: (work: RecentWork) => void;
  onOpenUnder: (under: RecentUnder) => void;
  onRemove?: (entry: RecentFileEntry, trigger: HTMLElement) => void;
  removing?: boolean;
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
      {under || (work.kind === 'file' && onRemove) ? (
        <div className={CARD_ACTIONS}>
          {under ? (
            <Tooltip content={underLabel} side="top">
              <IconButton className={CARD_ACTION_BUTTON} data-recent-under={under.kind} label={`${underLabel}: ${work.name}`} onClick={() => onOpenUnder(under)}
                onFocus={onFocus} size="sm" tabIndex={tabIndex}>
                {underIsSaved ? <FolderOpen aria-hidden="true" className="h-4 w-4" /> : <OriginalIcon aria-hidden="true" className="h-4 w-4" />}
              </IconButton>
            </Tooltip>
          ) : null}
          {work.kind === 'file' && onRemove ? (
            <Tooltip content={COPY.removeFromRecents} side="top">
              <IconButton aria-disabled={removing || undefined} className={CARD_ACTION_BUTTON} data-recent-remove={work.entry.id} label={COPY.removeLabel(work.name)}
                onClick={(event) => onRemove(work.entry, event.currentTarget)} onFocus={onFocus} size="sm" tabIndex={tabIndex}>
                <X aria-hidden="true" className="h-3.5 w-3.5" />
              </IconButton>
            </Tooltip>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Recent work as one grid and one Tab stop; the page's `moveHubCardFocus` moves between the cards. */
function RecentCards({ works, labelledBy, grid = CARD_GRID, onRemoveLastFocused, ...open }: OpenRecentWorkProps & {
  grid?: string;
  works: readonly RecentWork[];
  labelledBy: string;
  onRemoveLastFocused?: () => void;
}) {
  const projects = useLibraryStore(state => state.projects);
  const actions = useOptionalCanvasActions();
  const { recentAssets } = open;
  // Focus re-renders the grid; a catalogue-sized library is searched only when it changes.
  const faces = useMemo(() => works.map(work => recentWorkFace(work, recentAssets, projects)), [works, recentAssets, projects]);
  const { openWork, openUnder } = useOpenRecentWork(open);
  const gridRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(true);
  const removingRef = useRef<Set<string>>(new Set());
  const [removingIds, setRemovingIds] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const removeWork = async (entry: RecentFileEntry, trigger: HTMLElement) => {
    if (removingRef.current.has(entry.id)) return;
    removingRef.current.add(entry.id);
    setRemovingIds(new Set(removingRef.current));
    const wrap = trigger.closest<HTMLElement>('[data-recent-card-wrap]');
    const hadFocus = wrap !== null && wrap.contains(document.activeElement);
    const page = trigger.closest<HTMLElement>('[data-activity-clearance]') ?? gridRef.current;
    const cards = page ? Array.from(page.querySelectorAll<HTMLElement>('[data-hub-card]:not([data-hub-card="door"])')) : [];
    const cardButton = wrap?.querySelector<HTMLElement>('[data-hub-card]') ?? null;
    const index = cardButton ? cards.indexOf(cardButton) : -1;
    const nextCard = index >= 0 ? (cards[index + 1] ?? cards[index - 1] ?? null) : null;
    const door = page?.querySelector<HTMLElement>('[data-hub-card="door"]') ?? null;
    try {
      const { removeRecentFile } = await import('@/state/removeRecentFile');
      const removed = await removeRecentFile(entry.id);
      if (!removed) {
        actions?.showToast(COPY.removeFailed(entry.name), 'error');
        return;
      }
      // Move focus off the unmounting card to its neighbour, unless the person already moved focus elsewhere.
      const active = document.activeElement;
      const focusStillHere = hadFocus && ((wrap !== null && wrap.contains(active)) || active === document.body);
      if (focusStillHere) {
        if (nextCard?.isConnected) {
          if (nextCard.dataset.recentCard && mountedRef.current) setActiveId(nextCard.dataset.recentCard);
          nextCard.focus();
        } else if (door?.isConnected) {
          door.focus();
        } else {
          onRemoveLastFocused?.();
        }
      }
    } catch {
      actions?.showToast(COPY.removeFailed(entry.name), 'error');
    } finally {
      removingRef.current.delete(entry.id);
      if (mountedRef.current) setRemovingIds(new Set(removingRef.current));
    }
  };
  const id = useId();
  const [activeId, setActiveId] = useState<string | null>(null);
  const stopId = works.some(work => work.id === activeId) ? activeId : works[0]?.id;
  return (
    <div aria-labelledby={labelledBy} className={`${grid} ${HUB_CARDS_ARRIVE}`} data-recents-grid="true" ref={gridRef} role="list">
      {works.map((work, index) => (
        <RecentCard face={faces[index]!} id={`${id}-${index.toString()}`} key={work.id} onFocus={() => setActiveId(work.id)} onOpen={openWork}
          onOpenUnder={openUnder} onRemove={(entry, trigger) => { void removeWork(entry, trigger); }}
          removing={work.kind === 'file' && removingIds.has(work.entry.id)} tabIndex={work.id === stopId ? 0 : -1} work={work} />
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

/** The list cut where its heading changes: the unsaved work it starts with, then the days, newest first. */
function worksUnderHeadings(works: readonly RecentWork[]) {
  const now = Date.now(), words = COPY.headings;
  const parts: { heading: string; works: RecentWork[] }[] = [];
  for (const work of works) {
    const days = calendarDaysBetween(work.at, now);
    const heading = work.kind === 'unsaved' ? COPY.unsaved : days < 1 ? words.today : days < 2 ? words.yesterday : days < 7 ? words.week : words.earlier;
    const last = parts.at(-1);
    if (last?.heading === heading) last.works.push(work);
    else parts.push({ heading, works: [work] });
  }
  return parts;
}

/**
 * Where a person finds what they worked on last: every piece of work once, newest first, as it looks now. The empty
 * state opens the same photo picker as Start.
 */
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
  const parts = useMemo(() => worksUnderHeadings(works), [works]);
  const emptyWrapRef = useRef<HTMLDivElement>(null);
  const restoreEmptyFocusRef = useRef(false);

  useEffect(() => {
    if (works.length === 0 && restoreEmptyFocusRef.current) {
      restoreEmptyFocusRef.current = false;
      emptyWrapRef.current?.querySelector<HTMLElement>('[data-recents-open="true"]')?.focus();
    }
  }, [works.length]);

  const focusEmptyAction = () => {
    const button = emptyWrapRef.current?.querySelector<HTMLElement>('[data-recents-open="true"]');
    if (button) button.focus();
    else restoreEmptyFocusRef.current = true;
  };

  // Until the projects are read the list would show originals that their saved work is about to replace.
  if (!libraryRead) return null;
  const exportList = exports.length > 0 ? <ProjectExportList projects={projects} receipts={exports} /> : null;
  if (works.length === 0) {
    return (
      <div className={exportList ? 'min-h-0 flex-1 overflow-y-auto p-4' : 'h-full'} data-activity-clearance={exportList ? 'true' : undefined} ref={emptyWrapRef}>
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
    <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-4" data-activity-clearance="true" onKeyDown={moveHubCardFocus}>
      {parts.map((part, index) => {
        const headingId = 'recents-files-' + index.toString();
        return (
          <section aria-labelledby={headingId} className="mb-6 last:mb-0" key={headingId}>
            <h2 className={DIALOG_SECTION_LABEL_CLASS} id={headingId}>{part.heading}</h2>
            <div className="mt-3">
              <RecentCards labelledBy={headingId} onOpenRecent={onOpenRecent} onRemoveLastFocused={focusEmptyAction} onRestoreUnsaved={onRestoreUnsaved} onShowTab={onShowTab} recentAssets={recentAssets} works={part.works} />
            </div>
          </section>
        );
      })}
      {exportList}
    </div>
  );
}
