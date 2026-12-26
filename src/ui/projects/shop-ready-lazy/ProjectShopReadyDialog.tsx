import { useEffect, useRef, useState } from 'react';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { inProjectTurn, projectChangeUndone } from '@/state/projectUndoStack';
import { ShopReady } from '@/ui/icons/glyphs/place';
import { Dialog } from '@/ui/primitives';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { PhotoArches } from '@/ui/primitives/PhotoArches';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { photosByReason } from '@/ui/projects/photosByReason';
import { ProgressStatus } from '@/ui/projects/ProgressStatus';
import { GHOST, GHOST_TOGGLE, PRIMARY, TINTED } from '@/ui/projects/projectButtonStyles';
import { undoProjectGridChange } from '@/ui/projects/projectGridUndo';

import { PROJECT_SHOP_READY_COPY as COPY } from './projectShopReadyCopy';
import { runProjectShopReady, type ProjectShopReadyOutcome, type ProjectShopReadyProgress } from './projectShopReadyRun';

/** Focus goes to Done when it takes Cancel's place; a function made anew at each render would pull it back every time. */
const focusOnce = (done: HTMLButtonElement | null) => done?.focus();
/** The app puts the focus on these; after a click the browser would draw the keyboard's ring there all the same. */
const QUIET = '[html:not([data-mo-keys])_&:focus-visible]:!shadow-none [html:not([data-mo-keys])_&:focus-visible]:!outline-transparent';
/** As many beside each other as leave the last row fullest: eight stand four and four. */
const COLUMNS = { 4: 'sm:grid-cols-4', 5: 'sm:grid-cols-5', 6: 'sm:grid-cols-6' } as const;
function columnsFor(photos: number): string {
  const gap = (columns: number) => (columns - photos % columns) % columns;
  return COLUMNS[([6, 5, 4] as const).reduce((best, columns) => (gap(columns) < gap(best) ? columns : best))];
}
const NOTHING_YET: ProjectShopReadyProgress = { finished: 0, made: [], held: [] };

export interface ProjectShopReadyDialogProps {
  readonly project: LibraryProject;
  /** The photos to make; none means the whole project. */
  readonly refIds: readonly string[];
  readonly onClose: () => void;
  readonly notify?: (message: string, tone: 'error' | 'success') => void;
}

export function ProjectShopReadyDialog({ notify, onClose, project, refIds }: ProjectShopReadyDialogProps) {
  // The run belongs to the photos as they were when it was asked for; the project changes with every photo it saves.
  const [start] = useState<{ readonly project: LibraryProject; readonly refs: readonly LibraryDocumentRef[] }>(() => {
    const wanted = new Set(refIds);
    return { project, refs: wanted.size ? project.documents.filter(({ id }) => wanted.has(id)) : project.documents };
  });
  const [progress, setProgress] = useState(NOTHING_YET);
  const [outcome, setOutcome] = useState<ProjectShopReadyOutcome | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [before, setBefore] = useState(false);
  const run = useRef<AbortController | null>(null);
  const closing = useRef({ notify, onClose });
  useEffect(() => { closing.current = { notify, onClose }; });

  useEffect(() => {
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

  return <Dialog open icon={ShopReady} title={COPY.title} subtitle={COPY.subtitle(start.project.name.trim(), total)} dismissable={outcome !== null} escapeDismissable showCloseButton={outcome !== null}
    onOpenChange={(open) => { if (!open) { if (outcome) onClose(); else cancel(); } }} surfaceWidthClass="w-[min(920px,calc(100vw-2rem))]"
    footer={<div className="flex w-full items-center justify-between gap-4">
      {made.length ? <button type="button" className={GHOST_TOGGLE} aria-pressed={before} data-project-shop-ready-before="true"
        onClick={() => setBefore(!before)}>{COPY.before}</button> : <span />}
      {outcome ? <div className="flex gap-2">
        {change ? <button type="button" className={TINTED} data-project-shop-ready-undo="true" onClick={() => { void undo(); }}>{COPY.undo}</button> : null}
        <button type="button" className={`${PRIMARY} ${QUIET}`} ref={focusOnce} onClick={onClose}>{COPY.done}</button>
      </div> : <button type="button" className={`${GHOST} ${QUIET}`} aria-disabled={cancelling} data-project-shop-ready-cancel="true" onClick={cancel}>{COPY.cancel}</button>}
    </div>}>
    <div className="grid gap-5" data-project-shop-ready={outcome ? 'done' : 'running'}>
      {outcome ? <div className="grid gap-1">
        <p className="text-[15px] font-semibold text-primary" role="status">{before && made.length ? COPY.showingBefore(made.length) : COPY.made(made.length)}</p>
        {outcome.stopped ? <p className="text-[12px] text-secondary" role="alert">{outcome.stopped}</p> : null}
        {photosByReason(made.flatMap(({ notes, title }) => notes.map((reason) => ({ title, reason })))).map((line) => <p key={line} className="text-[12px] text-secondary">{line}</p>)}
      </div> : <div className="grid gap-2">
        <ProgressStatus className="text-[13px] tabular-nums text-primary" phase={cancelling ? null : 'making'} done={finished} total={total}
          text={cancelling ? COPY.cancelling : COPY.progress(finished, total)} />
        <PhotoArches done={finished} failed={held.length} total={total} />
        <p className="text-[12px] text-secondary">{COPY.about}</p>
      </div>}
      {made.length ? <ul className={`grid grid-cols-3 gap-3 ${columnsFor(outcome ? made.length : total)}`} data-project-shop-ready-made={made.length}>
        {made.map((photo) => <li key={photo.id} className="min-w-0">
          <LibraryThumbnailImage value={before ? photo.before : photo.after} alt={COPY.photo(photo.title, before)} fallback={null}
            wrapperClassName={`block aspect-square overflow-hidden rounded ${before ? '' : 'bg-white ring-1 ring-hairline'}`} className="h-full w-full object-contain" />
          <p className="mt-1 truncate text-[11px] text-secondary" title={photo.title}>{photo.title}</p>
        </li>)}
      </ul> : null}
      {held.length ? <section className="grid gap-2" data-project-shop-ready-held={held.length}>
        <div>
          <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.held(held.length)}</h3>
          <p className="mt-0.5 text-[12px] text-secondary">{COPY.heldHint}</p>
        </div>
        <ul className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
          {held.map((photo) => <li key={photo.id} className="flex min-w-0 items-center gap-3">
            <LibraryThumbnailImage value={photo.before} alt="" fallback={null}
              wrapperClassName="block h-12 w-12 shrink-0 overflow-hidden rounded bg-inset" className="h-full w-full object-contain" />
            <div className="min-w-0">
              <p className="truncate text-[12px] text-primary" title={photo.title}>{photo.title}</p>
              <p className="text-[12px] text-secondary">{photo.reason}</p>
            </div>
          </li>)}
        </ul>
      </section> : null}
    </div>
  </Dialog>;
}
