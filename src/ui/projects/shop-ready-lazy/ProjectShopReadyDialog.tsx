import { useEffect, useRef, useState } from 'react';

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
import { clearProjectGoThrough } from '@/ui/projects/projectShownOrder';

import { PROJECT_SHOP_READY_COPY as COPY } from './projectShopReadyCopy';
import { runProjectShopReady, type ProjectShopReadyOutcome, type ProjectShopReadyProgress } from './projectShopReadyRun';

/** Focus goes to the dialog's primary action when the run ends; a function made anew at each render would pull it back every time. */
const focusOnce = (button: HTMLButtonElement | null) => button?.focus({ preventScroll: true });
/** The app puts the focus on these; after a click the browser would draw the keyboard's ring there all the same. */
const QUIET = '[html:not([data-mo-keys])_&:focus-visible]:!shadow-none [html:not([data-mo-keys])_&:focus-visible]:!outline-transparent';
const HELD_ROW = 'flex w-full min-w-0 items-center gap-3 rounded-md p-1.5 text-left';
const HELD_ROW_BUTTON = `${HELD_ROW} focus-ring mo-press transition-colors duration-150 ease-pro hover:bg-control-fill-hover`;
/** As many beside each other as leave the last row fullest: eight stand four and four. */
const COLUMNS = { 4: 'sm:grid-cols-4', 5: 'sm:grid-cols-5', 6: 'sm:grid-cols-6' } as const;
function columnsFor(photos: number): string {
  const gap = (columns: number) => (columns - photos % columns) % columns;
  return COLUMNS[([6, 5, 4] as const).reduce((best, columns) => (gap(columns) < gap(best) ? columns : best))];
}
const NOTHING_YET: ProjectShopReadyProgress = { finished: 0, made: [], held: [] };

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
  readonly onClose: () => void;
  readonly onGoThrough?: (ref: LibraryDocumentRef, all: readonly LibraryDocumentRef[]) => void | Promise<boolean>;
  readonly notify?: (message: string, tone: 'error' | 'success') => void;
}

export function ProjectShopReadyDialog({ notify, onClose, onGoThrough, project, refIds }: ProjectShopReadyDialogProps) {
  // The run belongs to the photos as they were when it was asked for; the project changes with every photo it saves.
  const [start] = useState<{ readonly project: LibraryProject; readonly refs: readonly LibraryDocumentRef[]; readonly skipped: number }>(() => {
    const { todo, alreadyEdited } = splitShopReadyPhotos(project.documents, refIds);
    return { project, refs: todo, skipped: alreadyEdited.length };
  });
  const [progress, setProgress] = useState(NOTHING_YET);
  const [outcome, setOutcome] = useState<ProjectShopReadyOutcome | null>(() => (start.refs.length ? null : { change: null, stopped: null }));
  const [cancelling, setCancelling] = useState(false);
  const [openingTarget, setOpeningTarget] = useState<'all' | string | null>(null);
  const [before, setBefore] = useState(false);
  const opening = openingTarget !== null;
  const openingRef = useRef(false);
  const run = useRef<AbortController | null>(null);
  const closing = useRef({ notify, onClose });
  useEffect(() => { closing.current = { notify, onClose }; });

  useEffect(() => {
    clearProjectGoThrough();
    if (!start.refs.length) return;
    const stop = new AbortController();
    run.current = stop;
    // A mount that is taken away at once never starts.
    const timer = window.setTimeout(() => {
      runProjectShopReady(start.project, start.refs, stop.signal, setProgress).then((ended) => {
        if (!stop.signal.aborted) { setOutcome(ended); return; }
        if (ended.stopped) closing.current.notify?.(ended.stopped, 'error');
        closing.current.onClose();
      }, () => {
        if (stop.signal.aborted) { closing.current.notify?.(COPY.undoFailed, 'error'); closing.current.onClose(); }
        else setOutcome({ change: null, stopped: COPY.reasons.failed });
      });
    });
    return () => { window.clearTimeout(timer); stop.abort(); };
  }, [start]);

  const total = start.refs.length;
  const { finished, held, made } = progress;
  const change = outcome?.change;
  const canGoThrough = outcome !== null && held.length > 0 && Boolean(onGoThrough);
  const goThrough = (refId: string, source: 'all' | string) => {
    if (!outcome || !onGoThrough || openingRef.current) return;
    const byId = new Map(project.documents.map((item) => [item.id, item]));
    const startById = new Map(start.refs.map((item) => [item.id, item]));
    const all = held.flatMap(({ id }) => {
      const item = byId.get(id) ?? startById.get(id);
      return item ? [item] : [];
    });
    const target = all.find(({ id }) => id === refId);
    if (!target) return;
    const pending = onGoThrough(target, all);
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
      onClose();
    } catch { notify?.(COPY.undoFailed, 'error'); }
  };
  const cancel = () => {
    if (cancelling) return;
    setCancelling(true); run.current?.abort();
  };

  return <Dialog open icon={ShopReady} title={COPY.title} subtitle={COPY.subtitle(start.project.name.trim(), total)} dismissable={outcome !== null && !opening} escapeDismissable showCloseButton={outcome !== null && !opening}
    onOpenChange={(open) => { if (!open) { if (opening) return; if (outcome) onClose(); else cancel(); } }} surfaceWidthClass={total === 0 ? 'w-[min(440px,calc(100vw-2rem))]' : 'w-[min(920px,calc(100vw-2rem))]'}
    footer={<div className="flex w-full items-center justify-between gap-4">
      {made.length ? <button type="button" className={GHOST_TOGGLE} aria-pressed={before} data-project-shop-ready-before="true"
        onClick={() => setBefore(!before)}>{COPY.before}</button> : <span />}
      {outcome ? <div className="flex gap-2">
        {change ? <button type="button" className={TINTED} disabled={opening} data-project-shop-ready-undo="true" onClick={() => { void undo(); }}>{COPY.undo}</button> : null}
        <button type="button" className={`${canGoThrough ? TINTED : PRIMARY} ${QUIET}`} disabled={opening} ref={canGoThrough ? undefined : focusOnce} onClick={onClose}>{COPY.done}</button>
      </div> : <button type="button" className={`${GHOST} ${QUIET}`} aria-disabled={cancelling} data-project-shop-ready-cancel="true" onClick={cancel}>{COPY.cancel}</button>}
    </div>}>
    <div className="grid gap-5" data-project-shop-ready={outcome ? 'done' : 'running'}>
      {outcome ? <div className="grid gap-1">
        <p className="text-[15px] font-semibold text-primary" role="status">
          {total === 0 && start.skipped > 0 ? COPY.allAlreadyEdited : before && made.length ? COPY.showingBefore(made.length) : COPY.made(made.length)}
        </p>
        {total > 0 && start.skipped > 0 ? <p className="text-[12px] text-secondary" data-project-shop-ready-skipped={start.skipped}>{COPY.alreadyEdited(start.skipped)}</p> : null}
        {outcome.stopped ? <p className="text-[12px] text-secondary" role="alert">{outcome.stopped}</p> : null}
        {photosByReason(made.flatMap(({ notes, title }) => notes.map((reason) => ({ title, reason })))).map((line) => <p key={line} className="text-[12px] text-secondary">{line}</p>)}
      </div> : <div className="grid gap-2">
        <ProgressStatus className="text-[13px] tabular-nums text-primary" phase={cancelling ? null : 'making'} done={finished} total={total}
          text={cancelling ? COPY.cancelling : COPY.progress(finished, total)} />
        <PhotoArches done={finished} failed={held.length} total={total} />
        <p className="text-[12px] text-secondary">{COPY.about}</p>
        {start.skipped > 0 ? <p className="text-[12px] text-secondary" data-project-shop-ready-skipped={start.skipped}>{COPY.alreadyEdited(start.skipped)}</p> : null}
      </div>}
      {made.length ? <ul className={`grid grid-cols-3 gap-3 ${columnsFor(outcome ? made.length : total)}`} data-project-shop-ready-made={made.length}>
        {made.map((photo) => <li key={photo.id} className="min-w-0">
          <LibraryThumbnailImage value={before ? photo.before : photo.after} alt={COPY.photo(photo.title, before)} fallback={null}
            wrapperClassName={`block aspect-square overflow-hidden rounded ${before ? '' : 'bg-white ring-1 ring-hairline'}`} className="h-full w-full object-contain" />
          <p className="mt-1 truncate text-[11px] text-secondary" title={photo.title}>{photo.title}</p>
        </li>)}
      </ul> : null}
      {held.length ? <section className="grid gap-2" data-project-shop-ready-held={held.length}>
        <div className="grid justify-items-start gap-2">
          <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.held(held.length)}</h3>
          {canGoThrough ? (
            <button type="button" className={`${PRIMARY} ${QUIET}`} disabled={opening} aria-busy={openingTarget === 'all' || undefined} ref={focusOnce} data-project-shop-ready-go-through="true"
              onClick={() => { goThrough(held[0]!.id, 'all'); }}>{openingTarget === 'all' ? <BusyMark size={14} onFill /> : null}{COPY.goThrough(held.length)}</button>
          ) : null}
        </div>
        <ul className="-mx-1.5 grid gap-x-2 gap-y-1 sm:grid-cols-2">
          {held.map((photo) => {
            const content = <>
              <LibraryThumbnailImage value={photo.before} alt="" fallback={null}
                wrapperClassName="block h-12 w-12 shrink-0 overflow-hidden rounded bg-inset" className="h-full w-full object-contain" />
              <span className="min-w-0">
                <span className="block truncate text-[12px] text-primary" title={photo.title}>{photo.title}</span>
                <span className="block text-[12px] text-secondary">{photo.reason}</span>
              </span>
              {openingTarget === photo.id ? <span className="ml-auto shrink-0"><BusyMark size={14} /></span> : null}
            </>;
            return <li key={photo.id} className="min-w-0">
              {canGoThrough ? (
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
