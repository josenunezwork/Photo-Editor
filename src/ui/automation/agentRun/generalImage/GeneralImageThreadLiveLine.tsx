import { useSyncExternalStore } from 'react';

import { AskEngineTaskLiveLine, type AskEngineTaskLiveLineProps } from '@/ui/automation/agentRun/creative/partner/AskEngineLiveLine';

/** The row's props plus the where-it-runs line drawn under it (`askTurnRouteLine`); none when the run says nothing. */
export type GeneralImageThreadLiveLineProps = AskEngineTaskLiveLineProps & { readonly routeLine?: string | null };

/**
 * The latest props of the panel's live line, written by the panel on each render and read by the one row Ask's host
 * draws in the thread. The host is handed a single element per run and never re-renders for a tick of the task: only
 * the row does, through this source.
 */
export interface GeneralImageThreadLiveLineSource {
  readonly read: () => GeneralImageThreadLiveLineProps | null;
  readonly write: (props: GeneralImageThreadLiveLineProps | null) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

export function createGeneralImageThreadLiveLineSource(): GeneralImageThreadLiveLineSource {
  let current: GeneralImageThreadLiveLineProps | null = null;
  const listeners = new Set<() => void>();
  return {
    read: () => current,
    write: next => {
      if (next === current) return;
      current = next;
      for (const listener of listeners) listener();
    },
    subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}

/** The engine turn's one row in Ask's thread (`AskEngineTaskLiveLine`), fed by the panel that owns the task. */
export function GeneralImageThreadLiveLine({ source }: Readonly<{ source: GeneralImageThreadLiveLineSource }>) {
  const props = useSyncExternalStore(source.subscribe, source.read, source.read);
  if (!props) return null;
  const { routeLine = null, ...row } = props;
  return <>
    <AskEngineTaskLiveLine {...row} />
    {/* pl-6 is the row's px-1 plus its pl-5: the route line starts on the row's words, like the small lines above it. */}
    {routeLine ? <p data-ask-turn-route="engine" className="min-w-0 break-words pl-6 pr-1 text-[11px] leading-4 text-secondary">{routeLine}</p> : null}
  </>;
}
