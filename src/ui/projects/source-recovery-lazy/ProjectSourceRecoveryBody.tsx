import { useState, useSyncExternalStore } from 'react';
import { Checkbox } from '@/ui/primitives';
import { SOURCE_RECOVERY_COPY as COPY } from './sourceRecoveryCopy';
import type { SourceRecoveryController } from './sourceRecoveryCoordinator';

export { createSourceRecoveryController } from './sourceRecoveryCoordinator';
const buttonClass = 'focus-ring min-h-8 rounded border border-border bg-input px-3 text-[12px] text-primary hover:bg-hover disabled:opacity-40';
const PAGE_SIZE = 64;

export function ProjectSourceRecoveryBody({ controller }: { controller: SourceRecoveryController }) {
  const view = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const [page, setPage] = useState(0);
  const lastPage = Math.max(0, Math.ceil(view.rows.length / PAGE_SIZE) - 1);
  const shownPage = Math.min(page, lastPage);
  const start = shownPage * PAGE_SIZE;
  const selected = view.rows.filter(row => row.selected && row.status === 'ready').length;
  return <div className="space-y-3 py-3">
    <p className="text-[12px] text-secondary">{COPY.description}</p>
    <p className="text-[12px] text-secondary">{COPY.stopHelp}</p>
    <p className="text-[12px] text-primary" role="status">{view.message}</p>
    <ul className="max-h-72 space-y-2 overflow-auto">
      {view.rows.slice(start, start + PAGE_SIZE).map(row => <li key={row.target.id} className="rounded border border-border p-2 text-[12px] text-primary">
        <div className="flex items-start gap-2">
          {row.status === 'ready' ? <Checkbox checked={row.selected} label=""
            aria-label={COPY.choose(row.target.title)} onChange={() => controller.toggle(view, row.target.id)} /> : null}
          <div className="min-w-0 flex-1">
            <p className="break-words">{row.target.title}</p>
            <p className="text-secondary">{COPY.status[row.status]}</p>
            {row.message ? <p className="break-words text-secondary">{row.message}</p> : null}
          </div>
        </div>
        {row.status === 'confirmed' ? <button className={buttonClass + ' mt-2'} disabled={view.phase === 'running'}
          onClick={() => controller.open(view, row.target.id)} type="button">{COPY.open}</button> : null}
      </li>)}
    </ul>
    {view.rows.length > 0 ? <div className="flex flex-wrap items-center gap-2">
      <button className={buttonClass} disabled={shownPage === 0} onClick={() => setPage(shownPage - 1)} type="button">{COPY.previous}</button>
      <span className="text-[12px] text-secondary">{COPY.page(start + 1, Math.min(start + PAGE_SIZE, view.rows.length), view.rows.length)}</span>
      <button className={buttonClass} disabled={shownPage === lastPage} onClick={() => setPage(shownPage + 1)} type="button">{COPY.next}</button>
    </div> : null}
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-[12px] text-secondary">{view.phase === 'review' ? COPY.selected(selected) : null}</span>
      <button className={buttonClass + ' aria-disabled:opacity-40'}
        aria-disabled={view.phase === 'review' ? !selected : view.phase === 'running' && view.stopping}
        onClick={() => {
          if (view.phase === 'review') { if (selected) void controller.run(view); }
          else if (view.phase === 'running') { if (!view.stopping) controller.stop(); }
          else { setPage(0); controller.review(); }
        }} type="button">{view.phase === 'review' ? COPY.start : view.phase === 'running' ? COPY.stop : COPY.review}</button>
    </div>
  </div>;
}
