import { useRef, useState, type ComponentType } from 'react';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';

interface HostProps {
  readonly initialGoal: string;
  readonly actions: CanvasActions | null;
  readonly onClose: () => void;
}

type TaskHost = ComponentType<HostProps>;

/** A gesture owns the optional import, preserving Ask if the task code cannot load. */
export function GeneralImageTaskEntry({ initialGoal, actions }: Omit<HostProps, 'onClose'>) {
  const [Host, setHost] = useState<TaskHost | null>(null);
  const [failed, setFailed] = useState(false);
  const opening = useRef(false);
  function open() {
    if (opening.current || Host) return;
    opening.current = true;
    void import('./GeneralImageTaskHost').then(module => { opening.current = false; setHost(() => module.GeneralImageTaskHost); }, () => { opening.current = false; setFailed(true); });
  }
  if (Host) return <Host initialGoal={initialGoal} actions={actions} onClose={() => setHost(null)} />;
  return <section className="grid gap-1 border-b border-border pb-3" aria-label={COPY.launch}>
    <p className="text-[12px] leading-5 text-secondary">{COPY.launchMeaning}</p>
    {failed ? <p role="status" className="text-[12px] leading-5 text-secondary">{COPY.unavailable}</p> : null}
    <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} onClick={open}>{COPY.launch}</button>
  </section>;
}
