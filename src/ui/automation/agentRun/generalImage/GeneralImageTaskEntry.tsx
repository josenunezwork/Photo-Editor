import { useEffect, useRef, useState, type ComponentType } from 'react';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';

interface HostProps {
  readonly initialGoal: string;
  readonly projectId: string | null;
  readonly projects: readonly Readonly<{ id: string; name: string }>[];
  readonly actions: CanvasActions | null;
  readonly onClose: () => void;
}

type TaskHost = ComponentType<HostProps>;

/** A gesture owns the optional import, preserving Ask if the task code cannot load. */
export function GeneralImageTaskEntry({ initialGoal, actions, projectId, projects, onOpenChange }: Omit<HostProps, 'onClose'> & Readonly<{ onOpenChange?: (open: boolean) => void }>) {
  const [Host, setHost] = useState<TaskHost | null>(null);
  const [failed, setFailed] = useState(false);
  const opening = useRef(false);
  const launch = useRef<HTMLButtonElement>(null);
  const task = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (Host) task.current?.querySelector<HTMLTextAreaElement>('textarea')?.focus();
    else if (restoreFocus.current) { launch.current?.focus(); restoreFocus.current = false; }
  }, [Host]);
  function open() {
    if (opening.current || Host) return;
    opening.current = true;
    void import('./GeneralImageTaskHost').then(module => { opening.current = false; setHost(() => module.GeneralImageTaskHost); onOpenChange?.(true); }, () => { opening.current = false; setFailed(true); });
  }
  if (Host) return <div ref={task} className="flex h-full min-h-0 flex-1 flex-col"><Host initialGoal={initialGoal} actions={actions} projectId={projectId} projects={projects} onClose={() => { restoreFocus.current = true; onOpenChange?.(false); setHost(null); }} /></div>;
  return <section className="grid gap-1 border-b border-border pb-3" aria-label={COPY.launch}>
    <p className="text-[12px] leading-5 text-secondary">{COPY.launchMeaning}</p>
    {failed ? <p role="status" className="text-[12px] leading-5 text-secondary">{COPY.unavailable}</p> : null}
    <button ref={launch} type="button" className={`${ASK_CONTROL_CLASS} w-fit`} onClick={open}>{COPY.launch}</button>
  </section>;
}
