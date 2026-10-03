import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { ContextDependencyV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { AskRequestDraftResult } from '@/ui/automation/agentRun/creative/partner/askPresentationTypes';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import type { ProjectContextController } from './projectContextController';
import { CONTEXT_COPY as COPY } from './contextCopy';

interface SavedContextDraftActionProps {
  readonly controller: ProjectContextController;
  readonly projectId: string;
  readonly projectRevision: number;
  readonly dependency: ContextDependencyV1;
  readonly text: string;
  readonly disabledReason: string | null;
  readonly onStage: (text: string, owner: HTMLButtonElement) => AskRequestDraftResult;
}

/** Reads the inspected snapshot synchronously; only exact words cross the host bridge. */
export function SavedContextDraftAction(props: SavedContextDraftActionProps) {
  const id = useId();
  const currentOwner = useRef<SavedContextDraftActionProps | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  useLayoutEffect(() => {
    currentOwner.current = props;
    return () => { if (currentOwner.current === props) currentOwner.current = null; };
  }, [props]);
  const stage = (button: HTMLButtonElement) => {
    if (currentOwner.current !== props || props.disabledReason !== null || !button.isConnected || button.disabled
      || button.ownerDocument.hidden || button.closest('[hidden], [inert], [aria-hidden="true"]')) return;
    const { controller, projectId, projectRevision, dependency, text, onStage } = props;
    const snapshot = controller.getSnapshot();
    const inventory = snapshot.inventory;
    const currentDependency = snapshot.dependencies[dependency.id];
    const record = inventory?.code === 'ready' ? inventory.records.find(item => item.id === dependency.id) : null;
    if (controller.getProjectId() !== projectId || snapshot.project?.id !== projectId
      || inventory?.code !== 'ready' || inventory.projectId !== projectId || inventory.projectRevision !== projectRevision
      || snapshot.busy || snapshot.inspectedRecordId !== dependency.id
      || !currentDependency || currentDependency.kind !== dependency.kind || currentDependency.id !== dependency.id
      || currentDependency.revision !== dependency.revision || currentDependency.digest !== dependency.digest
      || !record || record.projectId !== projectId || record.revision !== dependency.revision
      || record.payload.kind !== dependency.kind
      || !(record.payload.kind === 'unresolved-choice' || record.payload.kind === 'veto' && record.payload.origin === 'written')
      || record.payload.text !== text) {
      setFailure(COPY.savedDraftChanged);
      return;
    }
    try {
      const result = onStage(text, button);
      setFailure(result.code === 'refused' ? COPY.savedDraftRefusal[result.reason] : null);
    } catch { setFailure(COPY.savedDraftFailed); }
  };
  return <div className="space-y-2">
    <p id={`${id}-words`} className="whitespace-pre-wrap break-words text-[12px] leading-5 text-primary">{props.text}</p>
    <button type="button" className={ASK_CONTROL_CLASS} disabled={props.disabledReason !== null}
      aria-describedby={`${id}-words ${id}-meaning${props.disabledReason !== null ? ` ${id}-reason` : ''}`}
      onClick={event => stage(event.currentTarget)}>{COPY.useAsDraft}</button>
    <p id={`${id}-meaning`} className="text-[12px] leading-5 text-secondary">{COPY.savedDraftMeaning}</p>
    {props.disabledReason !== null && <p id={`${id}-reason`} className="text-[12px] leading-5 text-secondary">{props.disabledReason}</p>}
    {failure && <p role="status" className="text-[12px] leading-5 text-secondary">{failure}</p>}
  </div>;
}
