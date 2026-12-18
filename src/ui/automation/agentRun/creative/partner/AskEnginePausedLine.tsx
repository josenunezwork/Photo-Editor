import { useLayoutEffect, useRef, useState } from 'react';
import { ENGINE_FAIL_FAST_COPY } from '@/ui/automation/agentRun/generalImage/engineFailFastGuard';
import { ENERGY_DRAINED } from '@/ui/primitives/energy';
import { EnergyMark } from '@/ui/primitives/energyEdge';
import { ASK_CONTROL_CLASS, ASK_COPY } from './askCopy';
import { AskAvailableMark, playAskConfirmSwell, playAskSwapFade } from './AskOutcomeMark';
import type { AskExperienceHostProps } from './askPresentationTypes';

type AskEnginePaused = NonNullable<AskExperienceHostProps['enginePaused']>;

/** The held line answers a request the host routed itself, so no earlier draft is shown or kept as its reply. */
export function askEngineHeldReply(paused: AskExperienceHostProps['enginePaused']): string | null {
  if (paused?.ownsReply !== true) return null;
  return paused.available ? ENGINE_FAIL_FAST_COPY.available : ENGINE_FAIL_FAST_COPY.paused;
}

/**
 * A hand-off to the engine held while it keeps failing: the one paused line (or, once the pause lifts, the engine is
 * available again), and Open in engine, which opens the held request in the engine for review. The mark at the start
 * of the line is the drained grey ring while paused and a ring with a tick once available; the tick draws itself and
 * the sentence fades up only when the pause lifts on screen, never for a line that was already available when shown.
 */
export function AskEnginePausedLine({ paused }: Readonly<{ paused: AskEnginePaused }>) {
  const available = paused.available === true;
  const mark = useRef<HTMLSpanElement>(null);
  const sentence = useRef<HTMLSpanElement>(null);
  // Derived during render from the previous value, so the first paint after the pause lifts already knows it lifted here.
  const [seen, setSeen] = useState(available);
  const [lifted, setLifted] = useState(false);
  if (seen !== available) {
    setSeen(available);
    setLifted(available);
  }
  useLayoutEffect(() => {
    if (!lifted) return;
    playAskConfirmSwell(mark.current);
    playAskSwapFade(sentence.current);
  }, [lifted]);
  return <div className="grid gap-2" data-ask-engine-paused="true" data-held-request={paused.id} data-express={String(paused.express)}>
    <p className="flex min-w-0 items-start gap-1.5 text-[12px] leading-5 text-primary">
      <span ref={mark} data-ask-engine-paused-mark={available ? 'available' : 'paused'}
        className={`mt-[3px] inline-flex h-[14px] w-[14px] shrink-0${available ? ' text-success' : ''}`}>
        {available ? <AskAvailableMark draw={lifted} /> : <EnergyMark view={ENERGY_DRAINED} />}
      </span>
      <span ref={sentence} className="min-w-0">{available ? ENGINE_FAIL_FAST_COPY.available : ENGINE_FAIL_FAST_COPY.paused}</span>
    </p>
    <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} onClick={paused.onOpen}>{ASK_COPY.openInEngine}</button>
  </div>;
}
