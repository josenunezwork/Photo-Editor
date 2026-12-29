import { useEffect, useMemo, useRef } from 'react';
import { Check } from 'lucide-react';

import type { AskLiveNow, AskLivePicture } from '@/lib/automation/askLive/askLiveEvents';
import { programPlan } from '@/lib/automation/askLive/programSteps';
import { BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { energyView, ENERGY_REST } from '@/ui/primitives/energy';
import { EnergyMark } from '@/ui/primitives/energyMark';

import { AskLivePictureView } from './AskLivePictureView';
import { AskLivePlaces } from './AskLivePlaces';
import { useSteadyLine } from './useAskLive';

const COPY = {
  doubts: 'Please look at this before you keep it',
  stop: 'Stop', plan: 'What it is going to do', before: 'So far', program: 'Show the Program', files: 'Your files', more: (count: number) => `and ${String(count)} more`,
  tile: { waiting: 'waiting', read: 'in hand', made: 'done' }, goTo: (words: string) => `Show “${words}”`,
} as const;
const SMALL = 'text-[12px] leading-4', MOST_TILES = 40, MOST_PLANNED = 6;

/**
 * Ask at work: the photo is the stage (`AskLivePlaces`), here stand one line, the plan, the files and the steps behind it.
 * It shows `now` and adds nothing of its own. `sources`: the files as they were given, for their small pictures.
 */
export function AskLive({ documentId, now, onShow, onStop, sources }: Readonly<{ now: AskLiveNow; /** The open photo it works on; null for files. */ documentId: string | null; onStop: () => void; sources?: ReadonlyMap<string, AskLivePicture>; /** Goes back to a state, where there are states. */ onShow?: (state: number) => void }>) {
  const { beside, line } = useSteadyLine(now), plan = useMemo(() => programPlan(now.text).steps, [now.text]);
  const isOver = now.end !== null, steps = now.steps.filter(({ words }) => words !== line), tiles = now.tiles.slice(0, MOST_TILES);
  const stopRef = useRef<HTMLButtonElement>(null);
  // The button that began it is hidden now; who works by keyboard goes on at Stop.
  useEffect(() => { if (!isOver && !(document.activeElement !== document.body && document.activeElement?.checkVisibility())) stopRef.current?.focus({ preventScroll: true }); }, [isOver]);
  return (
    <section className="flex flex-col gap-3" data-ask-live={now.end ?? 'working'}>
      <AskLivePlaces documentId={documentId} isOver={isOver} places={now.places} />
      {now.doubts.length > 0 ? (
        <div className="rounded-floating bg-panel-raised p-3" data-ask-live-doubts="true" role="alert">
          <p className="mb-1 text-[13px] leading-[18px] text-primary">{COPY.doubts}</p>
          <ul className={`${SMALL} flex max-h-56 flex-col gap-2 overflow-y-auto text-primary`}>
            {now.doubts.map(({ name, picture, why }, index) => (
              <li className="flex flex-col gap-1" key={index}>
                <span className="[overflow-wrap:anywhere]">{name === undefined ? why : `${name}: ${why}`}</span>
                {picture ? <AskLivePictureView className="max-h-32 w-full rounded bg-inset object-contain" label="" load={picture} /> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="flex min-h-7 items-center gap-2">
        <EnergyMark view={isOver ? ENERGY_REST : energyView('working')} />
        <p className="min-w-0 flex-1 text-[13px] leading-[18px] text-primary [overflow-wrap:anywhere]" role="status"><span className="mo-light block" key={line}>{line}</span></p>
        {beside === '' ? null : <span className={`numeric ${SMALL} shrink-0 text-secondary`}>{beside}</span>}
        {isOver ? null : <button className={BUTTON_SECONDARY} onClick={onStop} onKeyDown={(event) => { if (event.repeat) event.preventDefault(); }} ref={stopRef} type="button">{COPY.stop}</button>}
      </div>
      {tiles.length > 0 ? (
        <ul aria-label={COPY.files} className="grid max-h-64 shrink-0 grid-cols-6 content-start gap-1.5 overflow-y-auto">
          {tiles.map(({ is, name, picture }) => {
            const load = picture ?? sources?.get(name);
            return (
              <li aria-label={`${name}, ${COPY.tile[is]}`} className="relative aspect-square min-w-0 overflow-hidden rounded bg-inset" data-ask-live-tile={is} key={name} title={name}>
                {load ? <AskLivePictureView className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-150 motion-reduce:transition-none ${is === 'waiting' ? 'opacity-35' : ''}`} key={picture ? 'made' : 'given'} label="" load={load} /> : <span className={`block p-1 text-[11px] leading-[14px] [overflow-wrap:anywhere] ${is === 'waiting' ? 'text-muted' : 'text-primary'}`}>{name}</span>}
                {is === 'made' ? <span className="mo-light absolute bottom-1 right-1 grid h-4 w-4 place-items-center rounded-full bg-black text-white"><Check aria-hidden="true" className="h-2.5 w-2.5" strokeWidth={3} /></span> : null}
              </li>
            );
          })}
          {now.tiles.length > MOST_TILES ? <li className={`${SMALL} grid place-items-center text-center text-secondary`}>{COPY.more(now.tiles.length - MOST_TILES)}</li> : null}
        </ul>
      ) : null}
      {!isOver && plan.length > 0 ? (
        <div className={`${SMALL} text-secondary`}>
          <p className="mb-1">{COPY.plan}</p>
          <ul className="flex flex-col gap-1 text-primary">
            {plan.slice(0, MOST_PLANNED).map(words => <li className="mo-light flex gap-2" key={words}><span aria-hidden="true" className="mt-[7px] h-[3px] w-[3px] shrink-0 rounded-full bg-current" />{words}</li>)}
            {plan.length > MOST_PLANNED ? <li className="pl-[11px] text-secondary">{COPY.more(plan.length - MOST_PLANNED)}</li> : null}
          </ul>
        </div>
      ) : null}
      {steps.length > 0 && (!isOver || steps.some(({ picture }) => picture)) ? (
        <div className={`${SMALL} text-secondary`}>
        <p className="mb-1">{COPY.before}</p>
        <ol className="flex max-h-56 flex-col gap-1.5 overflow-y-auto" reversed>
          {/* The last one right under the line: that is the one a person looks for. */}
          {steps.map(({ picture, state, words }, index) => {
            const inside = <>{picture ? <AskLivePictureView className="h-10 w-10 shrink-0 rounded bg-inset object-cover" label="" load={picture} /> : null}<span className="min-w-0 [overflow-wrap:anywhere]">{words}</span></>;
            return <li key={`${String(index)} ${words}`}>{onShow && state !== undefined
              ? <button aria-label={COPY.goTo(words)} className="focus-ring flex w-full items-center gap-2 rounded text-left hover:text-primary" onClick={() => onShow(state)} type="button">{inside}</button>
              : <span className="flex items-center gap-2">{inside}</span>}</li>;
          }).reverse()}
        </ol>
        </div>
      ) : null}
      {!isOver && now.text !== '' ? (
        <details className={`${SMALL} text-secondary`}>
          <summary className="focus-ring cursor-pointer rounded hover:text-primary">{COPY.program}</summary>
          <pre className="mt-2 flex max-h-44 flex-col-reverse overflow-auto whitespace-pre-wrap rounded bg-inset p-2 font-mono text-[11px] [overflow-wrap:anywhere]"><code>{now.text}</code></pre>
        </details>
      ) : null}
    </section>
  );
}
