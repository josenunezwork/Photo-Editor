import { useEffect, useRef, useState, useSyncExternalStore, type ComponentType } from 'react';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { generalImageSessionSetup } from './generalImageSessionSetup';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';

interface HostProps {
  readonly initialGoal: string;
  readonly express?: boolean;
  readonly projectId: string | null;
  readonly projects: readonly Readonly<{ id: string; name: string }>[];
  readonly actions: CanvasActions | null;
  readonly onClose: () => void;
}

type TaskHost = ComponentType<HostProps>;

const dollars = (micros: number): string => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(micros / 1_000_000);

/** A gesture owns the optional import, preserving Ask if the task code cannot load. */
export function GeneralImageTaskEntry({ initialGoal, actions, projectId, projects, onOpenChange, expressRequest = null }: Omit<HostProps, 'onClose' | 'express'> & Readonly<{ onOpenChange?: (open: boolean) => void;
  /** A first request sent from Ask's own box while a setup is remembered; a new `id` is a new request. */
  expressRequest?: Readonly<{ id: number; goal: string }> | null }>) {
  const setup = useSyncExternalStore(generalImageSessionSetup.subscribe, generalImageSessionSetup.get, generalImageSessionSetup.get);
  const offered = useSyncExternalStore(generalImageSessionSetup.subscribe, generalImageSessionSetup.getOffer, generalImageSessionSetup.getOffer);
  const [express, setExpress] = useState<Readonly<{ id: number; goal: string }> | null>(null);
  const servedRequest = useRef<number | null>(null);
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
  useEffect(() => {
    if (!expressRequest || servedRequest.current === expressRequest.id) return;
    servedRequest.current = expressRequest.id;
    open(expressRequest);
  // The request id is the trigger; `open` reads only refs and setters.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expressRequest]);
  function open(request: Readonly<{ id: number; goal: string }> | null = null) {
    if (opening.current || Host) return;
    setExpress(request);
    opening.current = true;
    void import('./GeneralImageTaskHost').then(module => { opening.current = false; setHost(() => module.GeneralImageTaskHost); onOpenChange?.(true); }, () => { opening.current = false; setFailed(true); });
  }
  if (Host) return <div ref={task} className="flex h-full min-h-0 flex-1 flex-col"><Host key={express?.id ?? 'manual'} initialGoal={express?.goal ?? initialGoal} express={express !== null} actions={actions} projectId={projectId} projects={projects} onClose={() => { restoreFocus.current = true; onOpenChange?.(false); setHost(null); setExpress(null); }} /></div>;
  return <section className="grid gap-1 border-b border-border pb-3" aria-label={COPY.launch}>
    <p className="text-[12px] leading-5 text-secondary" data-general-image-engine={setup ? 'ready' : offered ? 'offered' : 'none'}>{setup ? COPY.engineReady : offered ? COPY.engineOffered : COPY.launchMeaning}</p>
    {/* The limits a person agreed to at setup, said before they send: the honest answer to how long and how much. */}
    {setup ? <p className="text-[11px] leading-4 text-secondary" data-general-image-engine-bounds="true">{COPY.engineBounds(Math.round(GENERAL_IMAGE_LIMITS.taskTimeoutMs / 60_000), dollars(setup.maxModelCostMicros), setup.allowImageServices ? dollars(setup.maxImageCostMicros) : null)}</p> : null}
    {failed ? <p role="status" className="text-[12px] leading-5 text-secondary">{COPY.unavailable}</p> : null}
    <div className="flex flex-wrap gap-2">
      <button ref={launch} type="button" className={`${ASK_CONTROL_CLASS} w-fit`} onClick={() => open()}>{setup ? COPY.engineOptions : COPY.launch}</button>
      {setup ? <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} onClick={() => generalImageSessionSetup.clear()}>{COPY.engineDisconnect}</button> : null}
    </div>
  </section>;
}
