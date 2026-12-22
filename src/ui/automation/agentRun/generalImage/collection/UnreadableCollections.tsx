import { useCallback, useEffect, useRef, useState } from 'react';
import { deleteUnreadableCollection, readUnreadableCollections } from '@/lib/automation/generalImage/collection/collectionUnreadable';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ConfirmDialog } from '@/ui/primitives/ConfirmDialog';
import { ConfirmDialogRefusal } from '@/ui/primitives/confirmDialogCopy';
import { COLLECTION_COPY as COPY } from './collectionCopy';

/** Saved collections this build cannot read. Each still holds one of the project's two places, so each can be removed. */
export function UnreadableCollections({ projectId, disabled, revision }: {
  readonly projectId: string;
  readonly disabled: boolean;
  /** Changes when the saved collections were read again. */
  readonly revision: unknown;
}) {
  const [ids, setIds] = useState<readonly string[]>([]);
  const [target, setTarget] = useState<string | null>(null);
  const reads = useRef(0);
  const read = useCallback(async () => {
    const mine = ++reads.current;
    const next = await readUnreadableCollections(projectId).catch(() => []);
    if (mine === reads.current) setIds(next);
  }, [projectId]);
  useEffect(() => { void read(); return () => { reads.current += 1; }; }, [read, revision]);
  return <>
    {ids.length ? <p className="text-secondary" role="status">{COPY.unreadableMeaning(ids.length)}</p> : null}
    {ids.map(id => <div className="flex flex-wrap items-center gap-2" data-unreadable-collection={id} key={id}>
      <span>{COPY.unreadable}</span>
      <button className={ASK_CONTROL_CLASS} disabled={disabled} onClick={() => setTarget(id)} type="button">{COPY.removeUnreadable}</button>
    </div>)}
    <ConfirmDialog body={COPY.removeUnreadableBody} confirmLabel={COPY.removeUnreadableConfirm} failureMessage={COPY.removeUnreadableFailed}
      onConfirm={async () => {
        if (!target) return;
        if (await deleteUnreadableCollection(projectId, target) === 'busy') throw new ConfirmDialogRefusal(COPY.removeUnreadableBusy);
        await read();
      }}
      onOpenChange={open => { if (!open) setTarget(null); }} open={target !== null} title={COPY.removeUnreadableTitle} tone="danger" />
  </>;
}
