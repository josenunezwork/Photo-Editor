import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { readProjectMethods, unreadableProjectLooks, type UnreadableProjectLook } from '@/lib/automation/generalImage/methodLibrary';
import { subscribeLibraryChanges } from '@/lib/library/libraryNotifications';
import type { LibraryProject } from '@/lib/library/types';
import { Trash2 } from '@/ui/icons/startupIcons';
import { ConfirmDialog } from '@/ui/primitives/ConfirmDialog';
import { ConfirmDialogRefusal } from '@/ui/primitives/confirmDialogCopy';
import { DANGER_GHOST } from '@/ui/projects/projectButtonStyles';
import { deleteUnreadableLook, MAX_DELETED_LOOKS } from './lookTrash';
import { DELETE_LOOK_COPY, lookDeleteText, UNREADABLE_LOOKS_COPY as COPY } from './lookVersionCopy';
import { readWholeLookUse } from './wholeLookUse';

/** The saved looks this build cannot read, each with the one thing that can be done to it here: Remove…. */
export function UnreadableLooks({ project, onRemoved }: {
  readonly project: LibraryProject;
  /** The deletion to offer Undo for; null when another tab removed the look first. */
  readonly onRemoved: (deletionId: string | null) => void;
}) {
  const projectId = project.id;
  const [looks, setLooks] = useState<readonly UnreadableProjectLook[]>([]);
  const [target, setTarget] = useState<UnreadableProjectLook | null>(null);
  const live = useRef(true);
  const reads = useRef(0);
  const rowId = useId();
  const read = useCallback(async () => {
    const mine = ++reads.current;
    const list = await readProjectMethods(projectId);
    // A library this device failed to read says nothing about any one look, so nothing is offered for removal then.
    if (live.current && mine === reads.current) setLooks(list.status === 'ready' ? unreadableProjectLooks(list) : []);
  }, [projectId]);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    void read();
    return subscribeLibraryChanges(change => { if (!change || change.kind === 'looks-changed' && change.projectId === projectId) void read(); });
  }, [projectId, read]);

  const remove = async () => {
    if (!target) return;
    const use = await readWholeLookUse(project, target.methodId);
    if (use?.running) throw new ConfirmDialogRefusal(lookDeleteText(target.name ?? COPY.title, 1, use, { unattended: false }).text);
    const result = await deleteUnreadableLook(projectId, target.methodId);
    if (result.status !== 'deleted' && result.status !== 'gone') {
      throw new ConfirmDialogRefusal(result.status === 'full' ? DELETE_LOOK_COPY.full(MAX_DELETED_LOOKS) : COPY.refused[result.status]);
    }
    onRemoved(result.status === 'deleted' ? result.deletionId : null);
    await read();
  };
  return <>
    {looks.length ? <ul aria-label={COPY.listLabel} className="grid gap-2" data-unreadable-looks="true">
      {looks.map(look => <li className="flex flex-wrap items-center gap-3 rounded bg-panel-raised p-3" data-unreadable-look={look.methodId} key={look.methodId}>
        <div className="min-w-[12rem] flex-1">
          <p className="truncate text-[13px] font-medium text-primary" id={`${rowId}-${look.methodId}`}>{COPY.title}</p>
          <p className="numeric truncate text-[11px] text-secondary" title={look.name ?? undefined}>{COPY.meta(look.name, look.rowIds.length, look.readableVersions)}</p>
        </div>
        <button aria-describedby={`${rowId}-${look.methodId}`} className={DANGER_GHOST} data-unreadable-look-remove="true" onClick={() => setTarget(look)} type="button">{COPY.remove}</button>
      </li>)}
    </ul> : null}
    <ConfirmDialog body={target ? COPY.removeBody(target.name, target.readableVersions) : ''} confirmLabel={COPY.removeConfirm}
      failureMessage={COPY.refused.failed} icon={Trash2} onConfirm={remove} onOpenChange={open => { if (!open) setTarget(null); }} open={target !== null}
      returnFocusFallback={() => document.getElementById('project-methods-saved')} subtitle={target?.name ?? undefined} title={COPY.removeTitle} tone="danger" />
  </>;
}
