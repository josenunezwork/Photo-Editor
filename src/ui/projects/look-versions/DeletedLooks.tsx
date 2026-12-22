import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, X } from 'lucide-react';
import { subscribeLibraryChanges } from '@/lib/library/libraryNotifications';
import { exactTimeTitle, whenText } from '@/lib/shell/timeFormat';
import { Trash2 } from '@/ui/icons/startupIcons';
import { ConfirmDialog } from '@/ui/primitives/ConfirmDialog';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { DANGER_GHOST, GHOST, ICON_GHOST, SECONDARY } from '@/ui/projects/projectButtonStyles';
import { deleteLookPermanently, MAX_DELETED_LOOKS, readDeletedLooks, restoreDeletedLook, type DeletedLook } from './lookTrash';
import { DELETED_LOOKS_COPY as COPY } from './lookVersionCopy';

const heading = () => document.getElementById('project-methods-saved');

/** The Looks dialog's saved looks (`children`) with the last deletion's Undo above them and Recently deleted below. */
export function DeletedLooks({ children, offered, onRestored, onUndoDone, projectId, savedLook, undoDeletion }: {
  readonly children: ReactNode;
  /** False where the list only offers Apply (a chosen selection, new photos): there nothing can be deleted either. */
  readonly offered: boolean;
  /** Resolves once the list shows the restored look. */
  readonly onRestored: () => Promise<void>;
  readonly onUndoDone: () => void;
  readonly projectId: string;
  /** The restored look's control in the list, where focus goes. */
  readonly savedLook: (methodId: string) => HTMLElement | null;
  readonly undoDeletion: string | null;
}) {
  const [looks, setLooks] = useState<readonly DeletedLook[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ readonly text: string; readonly refused: boolean } | null>(null);
  const [target, setTarget] = useState<DeletedLook | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const live = useRef(true);
  const rowId = useId();
  const reads = useRef(0);
  const read = useCallback(async () => {
    const mine = ++reads.current;
    const next = await readDeletedLooks(projectId);
    // An unreadable library keeps the rows on screen; the list above already says it could not be read.
    if (next && live.current && mine === reads.current) setLooks(next.map(look => look.name ? look : { ...look, name: COPY.unnamed }));
  }, [projectId]);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    void read();
    return subscribeLibraryChanges(change => { if (!change || change.kind === 'looks-changed' && change.projectId === projectId) void read(); });
  }, [projectId, read]);
  // A new deletion replaces what was said about an earlier one.
  useEffect(() => { if (undoDeletion) { setSaid(null); void read(); } }, [read, undoDeletion]);

  if (!offered) return children;
  const undo = looks.find(look => look.deletionId === undoDeletion);
  const restore = async (look: DeletedLook) => {
    if (busy) return;
    setBusy(true);
    setSaid(null);
    const result = await restoreDeletedLook(projectId, look);
    if (result === 'restored') await onRestored();
    await read();
    if (!live.current) return;
    setBusy(false);
    if (result !== 'restored') {
      const refused = COPY.refused[result];
      setSaid({ refused: true, text: typeof refused === 'string' ? refused : result === 'conflict' ? look.unreadable ? COPY.refused.unreadableConflict : COPY.refused.conflict(look.name) : COPY.refused.full(MAX_DELETED_LOOKS) });
      return;
    }
    setSaid({ refused: false, text: COPY.restored(look.name) });
    onUndoDone();
    // The pressed button went with its row, which leaves focus on nothing or, by the focus trap, on the dialog itself.
    // Focus the person moved meanwhile stays where it is.
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (!active || active === document.body || active.matches('[role="dialog"]')) (savedLook(look.methodId) ?? heading())?.focus();
    });
  };
  return <>
    {undo ? <div className="flex flex-wrap items-center gap-2 rounded bg-panel-raised py-1.5 pl-3 pr-1.5" data-deleted-look-undo="true">
      <p className="min-w-0 max-w-full truncate text-[12px] text-primary" role="status" title={undo.name}>{COPY.moved(undo.name)}</p>
      <button aria-disabled={busy} className={SECONDARY} onClick={() => void restore(undo)} type="button">{COPY.undo}</button>
      <Tooltip content={COPY.dismiss} side="bottom">
        <button aria-label={COPY.dismiss} className={`${ICON_GHOST} ml-auto`} onClick={() => { onUndoDone(); heading()?.focus(); }} type="button">
          <X aria-hidden="true" className="h-3.5 w-3.5" /></button>
      </Tooltip>
    </div> : null}
    {said ? <p className={`text-[12px] ${said.refused ? 'text-primary' : 'text-secondary'}`} data-deleted-look-said="true" role={said.refused ? 'alert' : 'status'}>{said.text}</p> : null}
    {children}
    {looks.length ? <div className="grid gap-2" data-deleted-looks="true">
      <button aria-expanded={open} className={`${GHOST} justify-self-start`} onClick={() => setOpen(!open)} ref={toggle} type="button">
        <ChevronRight aria-hidden="true" className={`h-3.5 w-3.5 transition-transform duration-150 ease-pro motion-reduce:transition-none ${open ? 'rotate-90' : ''}`} />
        {COPY.toggle(looks.length)}</button>
      {open ? <>
        <p className="text-[12px] text-secondary">{COPY.retained}</p>
        <ul aria-label={COPY.title} className="grid gap-2">{looks.map(look => <li className="flex flex-wrap items-center gap-3 rounded bg-panel-raised p-3" data-deleted-look={look.deletionId} key={look.deletionId}>
          <div className="min-w-[12rem] flex-1">
            <p className="truncate text-[13px] font-medium text-primary" id={`${rowId}-${look.deletionId}`} title={look.name}>{look.name}</p>
            <p className="numeric text-[11px] text-secondary" title={exactTimeTitle(look.deletedAt)}>{COPY.meta(look.versions, whenText(look.deletedAt))}</p>
          </div>
          <button aria-describedby={`${rowId}-${look.deletionId}`} aria-disabled={busy} className={SECONDARY} onClick={() => void restore(look)} type="button">{COPY.restore}</button>
          <button aria-describedby={`${rowId}-${look.deletionId}`} aria-disabled={busy} className={DANGER_GHOST} onClick={() => { if (!busy) setTarget(look); }} type="button">{COPY.permanent}</button>
        </li>)}</ul>
      </> : null}
    </div> : null}
    <ConfirmDialog body={!target ? '' : target.unreadable ? COPY.unreadablePermanentBody(target.name) : COPY.permanentBody(target.name, target.versions)} confirmLabel={COPY.permanentConfirm}
      facts={target?.unreadable ? COPY.unreadablePermanentFacts : COPY.permanentFacts(target?.versions ?? 1)} failureMessage={COPY.permanentFailed} icon={Trash2}
      onConfirm={async () => {
        if (!target) return;
        if (!await deleteLookPermanently(projectId, target)) throw new Error('The deleted look could not be removed.');
        setSaid(null);
        await read();
      }}
      onOpenChange={next => { if (!next) setTarget(null); }} open={target !== null}
      returnFocusFallback={() => toggle.current ?? heading()} subtitle={target?.name} title={COPY.permanentTitle} tone="danger" />
  </>;
}
