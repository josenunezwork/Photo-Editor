import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react';
import { ENGINE_FAILURE_COPY } from '@/ui/automation/agentRun/generalImage/engineProblemFixCopy';
import { ENERGY_DRAINED } from '@/ui/primitives/energy';
import { EnergyMark } from '@/ui/primitives/energyEdge';
import { AskAvailableMark, playAskConfirmSwell, playAskSwapFade } from './AskOutcomeMark';
import type { AskExperienceHostProps } from './askPresentationTypes';

type AskEnginePaused = NonNullable<AskExperienceHostProps['enginePaused']>;

/**
 * The card lives with the image task (agent-image-task); it shows only after the engine has failed three times, so it
 * loads then instead of putting the whole image task in Ask's static closure.
 */
const EngineFailureCard = lazy(() => import('@/ui/automation/agentRun/generalImage/EngineProblemFixRow').then(module => ({ default: module.EngineFailureCard })));

/** The held card answers a request the host routed itself, so no earlier draft is shown or kept as its reply; the same words as the card. */
export function askEngineHeldReply(paused: AskExperienceHostProps['enginePaused']): string | null {
  if (paused?.ownsReply !== true) return null;
  return paused.available ? ENGINE_FAILURE_COPY.back : ENGINE_FAILURE_COPY.paused;
}

/**
 * A hand-off to the engine held while it keeps failing, as the one failure card: "The image engine has failed three
 * times, so Ask paused it." with Engine… (the door), and once the pause lifts "The image engine is back." with Send
 * Again, which sends the held request the ordinary way and only on a click. The mark at the start of the line is the
 * drained grey ring while paused and a ring with a tick once available; the tick draws itself and the sentence fades up
 * only when the pause lifts on screen, never for a line that was already available when shown.
 */
export function AskEnginePausedLine({ paused, onOpenEngineDoor }: Readonly<{ paused: AskEnginePaused; onOpenEngineDoor?: () => void }>) {
  const available = paused.available === true;
  const mark = useRef<HTMLSpanElement>(null);
  const card = useRef<HTMLDivElement>(null);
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
    playAskSwapFade(card.current?.querySelector<HTMLElement>('[data-engine-failure-sentence]') ?? null);
  }, [lifted]);
  return <div ref={card} data-ask-engine-paused="true" data-held-request={paused.id} data-express={String(paused.express)}>
    <Suspense fallback={null}>
      <EngineFailureCard failure={{ kind: 'paused', available }} onSendAgain={paused.onOpen} onOpenEngineDoor={onOpenEngineDoor ?? paused.onOpen}
        mark={<span ref={mark} data-ask-engine-paused-mark={available ? 'available' : 'paused'}
          className={`inline-flex h-[14px] w-[14px] shrink-0${available ? ' text-success' : ''}`}>
          {available ? <AskAvailableMark draw={lifted} /> : <EnergyMark view={ENERGY_DRAINED} />}
        </span>} />
    </Suspense>
  </div>;
}
