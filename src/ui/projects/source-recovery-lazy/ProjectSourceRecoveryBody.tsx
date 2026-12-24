import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ExternalLink } from 'lucide-react';
import { Checkbox } from '@/ui/primitives';
import { DIALOG_SECTION_LABEL_CLASS, DialogDetails, DialogEmptyState } from '@/ui/primitives/dialogParts';
import { useStartHeldAfterStop } from '@/ui/primitives/startHeldAfterStop';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { SOURCE_RECOVERY_COPY as COPY } from './sourceRecoveryCopy';
import type { SourceRecoveryController } from './sourceRecoveryCoordinator';

export { createSourceRecoveryController } from './sourceRecoveryCoordinator';
/** Quiet secondary action: no border, text only until hovered. */
const RECOVERY_QUIET_BUTTON_CLASS = 'btn btn-ghost focus-ring mo-press min-h-8 rounded px-3 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary';
/** Quiet secondary action: a soft fill, no border. */
const RECOVERY_SECONDARY_BUTTON_CLASS = 'btn btn-quiet focus-ring mo-press inline-flex min-h-8 items-center gap-1.5 rounded bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover';
/** The one filled action of the body: a plain row, since the Dialog's own pinned footer is the one tinted band. */
const RECOVERY_PRIMARY_BUTTON_CLASS = DIALOG_SUBMIT_BUTTON_CLASS;
const buttonClass = RECOVERY_QUIET_BUTTON_CLASS;
const PAGE_SIZE = 64;

export function ProjectSourceRecoveryBody({ controller }: { controller: SourceRecoveryController }) {
  const view = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const [page, setPage] = useState(0);
  const lastPage = Math.max(0, Math.ceil(view.rows.length / PAGE_SIZE) - 1);
  const shownPage = Math.min(page, lastPage);
  const start = shownPage * PAGE_SIZE;
  const running = view.phase === 'running';
  const held = useStartHeldAfterStop(running);
  const stopButton = useRef<HTMLButtonElement>(null);
  const startButton = useRef<HTMLButtonElement>(null);
  const wasRunning = useRef(running);
  // Start and Stop are separate buttons, so the focus the swap drops goes to the one that arrived.
  useLayoutEffect(() => {
    if (wasRunning.current !== running && document.activeElement === document.body) (running ? stopButton : startButton).current?.focus();
    wasRunning.current = running;
  }, [running]);
  const selected = view.rows.filter(row => row.selected && row.status === 'ready').length;
  return <div className="space-y-3">
    <DialogDetails summary={COPY.aboutRecovery}>
      <div className="space-y-2">
        <p>{COPY.description}</p>
        <p>{COPY.stopHelp}</p>
      </div>
    </DialogDetails>
    {view.rows.length > 0 ? <p className="text-[12px] text-primary" role="status">{view.message}</p>
      : <div className="rounded-floating bg-control-fill" role="status"><DialogEmptyState spot="projectFolder" message={view.message} /></div>}
    {view.rows.length > 0 ? <p className={DIALOG_SECTION_LABEL_CLASS}>{COPY.sourcesLabel}</p> : null}
    <ul className="max-h-72 space-y-2 overflow-auto pb-2">
      {view.rows.slice(start, start + PAGE_SIZE).map(row => <li key={row.target.id} className="rounded-floating bg-control-fill p-3 text-[12px] text-primary">
        <div className="flex items-start gap-2">
          {row.status === 'ready' ? <Checkbox checked={row.selected} label=""
            aria-label={COPY.choose(row.target.title)} onChange={() => controller.toggle(view, row.target.id)} /> : null}
          <div className="min-w-0 flex-1">
            <p className="break-words">{row.target.title}</p>
            <p className="text-secondary">{COPY.status[row.status]}</p>
            {row.message ? <p className="break-words text-secondary">{row.message}</p> : null}
          </div>
        </div>
        {row.status === 'confirmed' ? <button className={RECOVERY_SECONDARY_BUTTON_CLASS + ' mt-2'} disabled={view.phase === 'running'}
          onClick={() => controller.open(view, row.target.id)} type="button"><ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />{COPY.open}</button> : null}
      </li>)}
    </ul>
    {view.rows.length > 0 ? <div className="flex flex-wrap items-center gap-2">
      <button className={buttonClass} disabled={shownPage === 0} onClick={() => setPage(shownPage - 1)} type="button">{COPY.previous}</button>
      <span className="text-[12px] tabular-nums text-secondary">{COPY.page(start + 1, Math.min(start + PAGE_SIZE, view.rows.length), view.rows.length)}</span>
      <button className={buttonClass} disabled={shownPage === lastPage} onClick={() => setPage(shownPage + 1)} type="button">{COPY.next}</button>
    </div> : null}
    <div className="flex items-center justify-between gap-2 pt-2" data-testid="source-recovery-footer">
      {/* Stop is at the left, never where Start and Review Again are: a late press on it must not read the files again. */}
      {running ? <button className={DIALOG_CANCEL_BUTTON_CLASS} aria-disabled={view.stopping} key="stop" ref={stopButton}
        onClick={() => { if (!view.stopping) controller.stop(); }} type="button">{COPY.stop}</button>
        : <span className="self-center text-[12px] tabular-nums text-secondary">{view.phase === 'review' ? COPY.selected(selected) : null}</span>}
      {running ? null : <button className={RECOVERY_PRIMARY_BUTTON_CLASS} aria-disabled={held || (view.phase === 'review' && !selected)} key="start" ref={startButton}
        onClick={() => {
          if (held) return;
          if (view.phase === 'review') { if (selected) void controller.run(view); }
          else { setPage(0); controller.review(); }
        }} type="button">{view.phase === 'review' ? COPY.start : COPY.review}</button>}
    </div>
  </div>;
}
