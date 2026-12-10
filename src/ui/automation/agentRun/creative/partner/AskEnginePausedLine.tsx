import { ENGINE_FAIL_FAST_COPY } from '@/ui/automation/agentRun/generalImage/engineFailFastGuard';
import { ASK_CONTROL_CLASS, ASK_COPY } from './askCopy';
import type { AskExperienceHostProps } from './askPresentationTypes';

type AskEnginePaused = NonNullable<AskExperienceHostProps['enginePaused']>;

/** The held line answers a request the host routed itself, so no earlier draft is shown or kept as its reply. */
export function askEngineHeldReply(paused: AskExperienceHostProps['enginePaused']): string | null {
  if (paused?.ownsReply !== true) return null;
  return paused.available ? ENGINE_FAIL_FAST_COPY.available : ENGINE_FAIL_FAST_COPY.paused;
}

/**
 * A hand-off to the engine held while it keeps failing: the one paused line (or, once the pause lifts, the engine is
 * available again), and Open in engine, which opens the held request in the engine for review.
 */
export function AskEnginePausedLine({ paused }: Readonly<{ paused: AskEnginePaused }>) {
  return <div className="grid gap-2" data-ask-engine-paused="true" data-held-request={paused.id} data-express={String(paused.express)}>
    <p className="text-[12px] leading-5 text-primary">{paused.available ? ENGINE_FAIL_FAST_COPY.available : ENGINE_FAIL_FAST_COPY.paused}</p>
    <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} onClick={paused.onOpen}>{ASK_COPY.openInEngine}</button>
  </div>;
}
