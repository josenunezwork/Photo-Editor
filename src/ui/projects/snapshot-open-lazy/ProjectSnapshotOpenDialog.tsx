import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { PROJECT_SNAPSHOT_OPEN_COPY as COPY } from '@/ui/projects/projectSnapshotOpenCopy';
import type { SnapshotOpenBodyProps } from './snapshotOpenModel';

const BUTTON = 'focus-ring min-h-9 rounded border border-border bg-input px-3 py-2 text-[12px] text-primary hover:bg-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-50';

/** The resident dialog owns focus; loading this body never remounts its shell. */
export function ProjectSnapshotOpenDialog({ view, start, stop, continueEditing }: SnapshotOpenBodyProps) {
  const tabCount = useDocumentTabsStore.getState().tabs.length;
  return <div className="min-w-0 space-y-3">
    <p className="break-words text-[12px] text-primary">{view.projectName}</p>
    <p className="text-[12px] text-secondary">{COPY.scope(view.count, view.hidden)}</p>
    <p className="text-[12px] text-secondary">{COPY.capacity(tabCount)}</p>
    <p className="text-[12px] text-secondary">{COPY.memory}</p>
    <ol className="max-h-[45vh] space-y-2 overflow-y-auto rounded border border-border p-2">
      {view.rows.map((row, index) => <li key={`${index}:${row.target.id}`} className="min-w-0 space-y-1 border-b border-border pb-2 last:border-0">
        <p className="break-words text-[12px] text-primary">{index + 1}. {row.target.title}</p>
        <p className="text-[11px] text-secondary">{row.target.kind === 'handle' ? COPY.linked
          : row.target.kind !== 'snapshot' ? COPY.missing
            : (row.fidelity ?? row.target.fidelity) === 'editable' ? COPY.editable
              : (row.fidelity ?? row.target.fidelity) === 'flattened' ? COPY.flattened : COPY.unknownFidelity}</p>
        <p className="text-[12px] text-primary">{row.status === 'opened' ? COPY.opened : row.status === 'opening' ? COPY.opening
          : row.status === 'refused' ? COPY.refusedLabel : row.status === 'unconfirmed' ? COPY.unconfirmedLabel : COPY.notStarted}</p>
        {row.reason ? <p className="break-words text-[12px] text-secondary">{row.reason}</p> : null}
      </li>)}
    </ol>
    <div className="flex flex-wrap gap-2">
      <button aria-disabled={view.phase !== 'review'} className={BUTTON}
        onClick={() => { if (view.phase === 'review') start(); }} type="button">{COPY.open}</button>
      <button aria-disabled={view.phase !== 'running' || view.stopped} className={BUTTON}
        onClick={() => { if (view.phase === 'running' && !view.stopped) stop(); }} type="button">{COPY.stop}</button>
      {view.phase === 'settled' && view.rows.some(row => row.status === 'opened' || row.status === 'unconfirmed')
        ? <button className={BUTTON} onClick={continueEditing} type="button">{COPY.continue}</button> : null}
    </div>
  </div>;
}
