import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { inProjectTurn, projectChangeUndone } from '@/state/projectUndoStack';
import { ShopReady } from '@/ui/icons/glyphs/place';
import { Dialog } from '@/ui/primitives';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { PhotoArches } from '@/ui/primitives/PhotoArches';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { photosByReason } from '@/ui/projects/photosByReason';
import { ProgressStatus } from '@/ui/projects/ProgressStatus';
import { GHOST, GHOST_TOGGLE, PRIMARY, TINTED } from '@/ui/projects/projectButtonStyles';
import { undoProjectGridChange } from '@/ui/projects/projectGridUndo';
import { clearProjectGoThrough } from '@/ui/projects/projectGoThrough';

import { PROJECT_SHOP_READY_COPY as COPY } from './projectShopReadyCopy';
import type { ProjectShopReadyOutcome, ProjectShopReadyProgress } from './projectShopReadyRun';
import {
  dismissProjectShopReady,
  readProjectShopReady,
  SHOP_READY_RUNNING_REFUSAL,
  stopProjectShopReady,
  subscribeProjectShopReady,
} from './shopReadyRunState';
import { beginProjectShopReady, markProjectShopReadyDialogOpen } from './startProjectShopReady';

/** Focus goes to the dialog's primary action when the run ends; a function made anew at each render would pull it back every time. */
const focusOnce = (button: HTMLButtonElement | null) => button?.focus({ preventScroll: true });
/** The app puts the focus on these; after a click the browser would draw the keyboard's ring there all the same. */
const QUIET = '[html:not([data-mo-keys])_&:focus-visible]:!shadow-none [html:not([data-mo-keys])_&:focus-visible]:!outline-transparent';
const HELD_ROW = 'flex w-full min-w-0 items-center gap-3 rounded p-1.5 text-left';
const HELD_ROW_BUTTON = `${HELD_ROW} focus-ring mo-press transition-colors duration-150 ease-pro hover:bg-control-fill-hover`;
/** As many beside each other as leave the last row fullest: eight stand four and four. */
const COLUMNS = { 4: 'sm:grid-cols-4', 5: 'sm:grid-cols-5', 6: 'sm:grid-cols-6' } as const;
function columnsFor(photos: number): string {
  const gap = (columns: number) => (columns - photos % columns) % columns;
  return COLUMNS[([6, 5, 4] as const).reduce((best, columns) => (gap(columns) < gap(best) ? columns : best))];
}
const NOTHING_YET: ProjectShopReadyProgress = { finished: 0, made: [], held: [] };
const EMPTY_OUTCOME: ProjectShopReadyOutcome = { change: null, stopped: null };

/** A snapshot with more than one layer was already edited; Make Shop-Ready leaves it alone. */
export function isAlreadyEditedForShopReady(ref: LibraryDocumentRef): boolean {
  return ref.source.kind === 'snapshot' && ref.layerCount > 1;
}

/** Splits the chosen project photos into those to run and those already edited. */
export function splitShopReadyPhotos(documents: readonly LibraryDocumentRef[], refIds: readonly string[]): {
  readonly todo: readonly LibraryDocumentRef[];
  readonly alreadyEdited: readonly LibraryDocumentRef[];
} {
  const wanted = new Set(refIds);
  const chosen = wanted.size ? documents.filter(({ id }) => wanted.has(id)) : documents;
  const todo: LibraryDocumentRef[] = [];
  const alreadyEdited: LibraryDocumentRef[] = [];
  for (const ref of chosen) (isAlreadyEditedForShopReady(ref) ? alreadyEdited : todo).push(ref);
  return { todo, alreadyEdited };
}

export interface ProjectShopReadyDialogProps {
  readonly project: LibraryProject;
  /** The photos to make; none means the whole project. */
  readonly refIds: readonly string[];
  /** Starts a new run when none is running; false opens the window onto an existing run. */
  readonly startNew?: boolean;
  readonly onClose: () => void;
  readonly onGoThrough?: (ref: LibraryDocumentRef, all: readonly LibraryDocumentRef[]) => void | Promise<boolean>;
  readonly notify?: (message: string, tone: 'error' | 'success' | 'info') => void;
}

export function ProjectShopReadyDialog({ notify, onClose, onGoThrough, project, refIds, startNew = true }: ProjectShopReadyDialogProps) {
  const liveRun = useSyncExternalStore(
    subscribeProjectShopReady,
    useCallback(() => readProjectShopReady(project.id), [project.id]),
  );
  // Snapshot what the dialog would start if asked; an already-running pass is shown as-is and never replaced.
  const [start] = useState<{ readonly project: LibraryProject; readonly refs: readonly LibraryDocumentRef[]; readonly skipped: number }>(() => {
    const { todo, alreadyEdited } = splitShopReadyPhotos(project.documents, refIds);
    return { project, refs: todo, skipped: alreadyEdited.length };
  });
  // A prior finished run still waiting on the page must not flash for a frame before the effect replaces it.
  const [staleRun] = useState(() => (startNew && liveRun?.outcome !== null ? liveRun : null));
  const currentRun = liveRun && liveRun !== staleRun ? liveRun : null;
  const [openingTarget, setOpeningTarget] = useState<'all' | string | null>(null);
  const [before, setBefore] = useState(false);
  const opening = openingTarget !== null;
  const openingRef = useRef(false);
  const beganRef = useRef(false);
  const hadLiveRunRef = useRef(currentRun !== null);
  const closing = useRef({ notify, onClose });
  useEffect(() => { closing.current = { notify, onClose }; });

  useEffect(() => {
    markProjectShopReadyDialogOpen(project.id, true);
    return () => { markProjectShopReadyDialogOpen(project.id, false); };
  }, [project.id]);

  useEffect(() => {
    if (beganRef.current) return;
    beganRef.current = true;
    const existing = readProjectShopReady(project.id);
    if (!startNew) {
      if (!existing) closing.current.onClose();
      return;
    }
    if (existing && existing.outcome === null) return;
    if (!start.refs.length) {
      clearProjectGoThrough();
      dismissProjectShopReady(project.id);
      return;
    }
    const started = beginProjectShopReady(start.project, start.refs, {
      skipped: start.skipped,
      notify: closing.current.notify,
    });
    if (!started) {
      closing.current.notify?.(SHOP_READY_RUNNING_REFUSAL, 'info');
      closing.current.onClose();
    }
  }, [project.id, start, startNew]);

  // If a running pass is stopped and undone while this window is open, close once the photos are put back.
  useEffect(() => {
    if (currentRun !== null) {
      hadLiveRunRef.current = true;
      return;
    }
    if (hadLiveRunRef.current && (startNew ? start.refs.length > 0 : true)) {
      closing.current.onClose();
    }
  }, [currentRun, start.refs.length, startNew]);

  if (!startNew && !currentRun) return null;

  const runRefs = currentRun?.refs ?? start.refs;
  const skipped = currentRun?.skipped ?? start.skipped;
  const progress = currentRun?.progress ?? NOTHING_YET;
  const outcome = currentRun ? currentRun.outcome : (start.refs.length ? null : EMPTY_OUTCOME);
  const stopping = currentRun?.stopping ?? false;

  const total = runRefs.length;
  const { finished, held, made } = progress;
  const liveById = new Map(project.documents.map((item) => [item.id, item]));
  const titleOf = (photo: { readonly id: string; readonly title: string }) => liveById.get(photo.id)?.title ?? photo.title;
  const change = outcome?.change ?? null;
  const canUndo = Boolean(change) && !projectChangeUndone(change!);
  const liveHeld = held.flatMap(({ id }) => { const item = liveById.get(id); return item ? [item] : []; });
  const canGoThrough = outcome !== null && liveHeld.length > 0 && Boolean(onGoThrough);
  const closeDialog = () => {
    if (outcome !== null) dismissProjectShopReady(project.id);
    onClose();
  };
  const goThrough = (refId: string, source: 'all' | string) => {
    if (!outcome || !onGoThrough || openingRef.current) return;
    const target = liveHeld.find(({ id }) => id === refId);
    if (!target) return;
    const pending = onGoThrough(target, liveHeld);
    if (pending && typeof (pending as PromiseLike<unknown>).then === 'function') {
      openingRef.current = true;
      setOpeningTarget(source);
      void Promise.resolve(pending).finally(() => {
        openingRef.current = false;
        setOpeningTarget(null);
      });
    }
  };
  const undo = async () => {
    if (!change) return;
    try {
      if (!projectChangeUndone(change)) notify?.(await inProjectTurn(project.id, () => undoProjectGridChange(change)), 'success');
      dismissProjectShopReady(project.id);
      onClose();
    } catch { notify?.(COPY.undoFailed, 'error'); }
  };
  const cancel = () => {
    if (stopping) return;
    stopProjectShopReady(project.id);
  };

  return <Dialog open icon={ShopReady} title={COPY.title} subtitle={COPY.subtitle(project.name.trim(), total)} dismissable={!opening} escapeDismissable showCloseButton={!opening}
    onOpenChange={(open) => { if (!open) { if (opening) return; closeDialog(); } }} surfaceWidthClass={total === 0 ? 'w-[min(440px,calc(100vw-2rem))]' : 'w-[min(920px,calc(100vw-2rem))]'}
    footer={<div className="flex w-full items-center justify-between gap-4">
      {made.length ? <button type="button" className={GHOST_TOGGLE} aria-pressed={before} data-project-shop-ready-before="true"
        onClick={() => setBefore(!before)}>{COPY.before}</button> : <span />}
      {outcome ? <div className="flex gap-2">
        {canUndo ? <button type="button" className={TINTED} disabled={opening} data-project-shop-ready-undo="true" onClick={() => { void undo(); }}>{COPY.undo}</button> : null}
        <button type="button" className={`${canGoThrough ? TINTED : PRIMARY} ${QUIET}`} disabled={opening} ref={canGoThrough ? undefined : focusOnce} onClick={closeDialog}>{COPY.done}</button>
      </div> : <div className="flex gap-2">
        <button type="button" className={`${GHOST} ${QUIET}`} aria-disabled={stopping} data-project-shop-ready-cancel="true" onClick={cancel}>{COPY.cancel}</button>
        <button type="button" className={`${PRIMARY} ${QUIET}`} ref={focusOnce} data-project-shop-ready-keep-working="true" onClick={closeDialog}>{COPY.keepWorking}</button>
      </div>}
    </div>}>
    <div className="grid gap-5" data-project-shop-ready={outcome ? 'done' : 'running'}>
      {outcome ? <div className="grid gap-1">
        <p className="text-[15px] font-semibold text-primary" role="status">
          {total === 0 && skipped > 0 ? COPY.allAlreadyEdited : before && made.length ? COPY.showingBefore(made.length) : COPY.made(made.length)}
        </p>
        {total > 0 && skipped > 0 ? <p className="text-[12px] text-secondary" data-project-shop-ready-skipped={skipped}>{COPY.alreadyEdited(skipped)}</p> : null}
        {outcome.stopped ? <p className="text-[12px] text-secondary" role="alert">{outcome.stopped}</p> : null}
        {photosByReason(made.flatMap((photo) => photo.notes.map((reason) => ({ title: titleOf(photo), reason })))).map((line) => <p key={line} className="text-[12px] text-secondary">{line}</p>)}
      </div> : <div className="grid gap-2">
        <ProgressStatus className="text-[13px] tabular-nums text-primary" phase={stopping ? null : 'making'} done={finished} total={total}
          text={stopping ? COPY.cancelling : COPY.progress(finished, total)} />
        <PhotoArches done={finished} failed={held.length} total={total} />
        <p className="text-[12px] text-secondary">{COPY.about}</p>
        {skipped > 0 ? <p className="text-[12px] text-secondary" data-project-shop-ready-skipped={skipped}>{COPY.alreadyEdited(skipped)}</p> : null}
      </div>}
      {made.length ? <ul className={`grid grid-cols-3 gap-3 ${columnsFor(outcome ? made.length : total)}`} data-project-shop-ready-made={made.length}>
        {made.map((photo) => {
          const title = titleOf(photo);
          return <li key={photo.id} className="min-w-0">
            <LibraryThumbnailImage value={before ? photo.before : photo.after} alt={COPY.photo(title, before)} fallback={null}
              wrapperClassName={`block aspect-square overflow-hidden rounded ${before ? '' : 'bg-white ring-1 ring-hairline'}`} className="h-full w-full object-contain" />
            <p className="mt-1 truncate text-[11px] text-secondary" title={title}>{title}</p>
          </li>;
        })}
      </ul> : null}
      {held.length ? <section className="grid gap-2" data-project-shop-ready-held={held.length}>
        <div className="grid justify-items-start gap-2">
          <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.held(held.length)}</h3>
          {canGoThrough ? (
            <button type="button" className={`${PRIMARY} ${QUIET}`} disabled={opening} aria-busy={openingTarget === 'all' || undefined} ref={focusOnce} data-project-shop-ready-go-through="true"
              onClick={() => { goThrough(liveHeld[0]!.id, 'all'); }}>{openingTarget === 'all' ? <BusyMark size={14} onFill /> : null}{COPY.goThrough(liveHeld.length)}</button>
          ) : null}
        </div>
        <ul className="-mx-1.5 grid gap-x-2 gap-y-1 sm:grid-cols-2">
          {held.map((photo) => {
            const title = titleOf(photo);
            const content = <>
              <LibraryThumbnailImage value={photo.before} alt="" fallback={null}
                wrapperClassName="block h-12 w-12 shrink-0 overflow-hidden rounded bg-inset" className="h-full w-full object-contain" />
              <span className="min-w-0">
                <span className="block truncate text-[12px] text-primary" title={title}>{title}</span>
                <span className="block text-[12px] text-secondary">{photo.reason}</span>
              </span>
              {openingTarget === photo.id ? <span className="ml-auto shrink-0"><BusyMark size={14} /></span> : null}
            </>;
            return <li key={photo.id} className="min-w-0">
              {canGoThrough && liveById.has(photo.id) ? (
                <button type="button" className={HELD_ROW_BUTTON} disabled={opening} aria-busy={openingTarget === photo.id || undefined} data-project-shop-ready-held-item={photo.id}
                  onClick={() => { goThrough(photo.id, photo.id); }}>{content}</button>
              ) : (
                <div className={HELD_ROW}>{content}</div>
              )}
            </li>;
          })}
        </ul>
      </section> : null}
    </div>
  </Dialog>;
}
