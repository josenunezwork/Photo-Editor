import { useEffect, useState } from 'react';

import { SIGN_IN_COPY } from '@/lib/automation/askWay/signIn';
import { useLibraryStore } from '@/state/libraryStore';
import { energyView } from '@/ui/primitives/energy';
import { EnergyMark } from '@/ui/primitives/energyMark';

import type { Lacks } from '@/lib/shell/askLacks';
import { giveToEarlierAsk } from '@/ui/canvas/ask-face-lazy/askPanelBox';
import { isEngineOff, keepSpare, lacksModel } from '@/ui/canvas/ask-face-lazy/cutterHere';

import { atOnceHere } from './atOnceHere';
import { LACKS_HANDS, setNeeds } from './fetchLacks';
import { askParts } from './setRunAskParts';
import { mostCentsFor, SET_RUN_COPY as COPY, titleOf } from './setRunCopy';
import { closeSetRun, useSetRunDesk } from './setRunDesk';
import type { SetRunJob } from './setRunJob';

const WORKING = energyView('working'), LINE = 'break-words text-[13px] leading-5 text-primary', NOTE = 'break-words text-[12px] leading-4 text-secondary';

/** Under the person's sentence: how many photos, what goes to Claude and what it costs; then how far it is. The results are on the grid. */
export function SetRunCard({ job }: { readonly job: SetRunJob }) {
  const { looks } = askParts(), pays = useSetRunDesk(state => state.pays), byKey = pays === 'key';
  const { end, isAtLimit, isUnderWay, replaces, show, step, trouble, usd } = job.useView(), project = useLibraryStore(({ projects }) => projects.find(({ id }) => id === job.projectId)?.name ?? ''), [seconds, setSeconds] = useState(0), [boxFull, setBoxFull] = useState<string | null>(null), /** Null while it is looked up: Send waits for it. */ [lacks, setLacks] = useState<Lacks | null>(null), needs = lacks && setNeeds(lacks), waits = show === 'card' || show === 'stopped';
  useEffect(() => {
    if (show !== 'working') return undefined;
    const from = Date.now(), timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - from) / 1000)), 1000);
    setSeconds(0);
    return () => window.clearInterval(timer);
  }, [show]);
  useEffect(() => {
    if (!waits) return undefined;
    let isHere = true;
    setLacks(null);
    void Promise.all([lacksModel(true), isEngineOff()]).then(([model, engine]) => { if (isHere) setLacks({ ...model, engine: engine && !byKey }); });
    return () => { isHere = false; };
  }, [byKey, trouble, waits]);
  const drop = (): void => closeSetRun(job), send = (click: { readonly type: string }): void => { if (lacks) void job.send(needs ? (onStep, signal) => LACKS_HANDS.bring(lacks, click, onStep, signal) : undefined); }, sendWithout = (click: { readonly type: string }): void => {
    if (!lacks) return;
    keepSpare(!trouble);
    void job.send(lacks.engine ? (onStep, signal) => LACKS_HANDS.bring({ model: false, engine: true }, click, onStep, signal) : undefined);
  }, without = needs?.without ? <button type="button" data-set-run-without="true" className={`${looks.quiet} justify-self-center`} onClick={sendWithout}>{needs.without}</button> : null, said = trouble || boxFull ? <p role="alert" className={LINE}>{[trouble, boxFull].filter(Boolean).join(' ')}</p> : null;
  /** What was made stays on the grid until it is kept or discarded; only a card that nobody sent goes. */
  const toEarlier = (): void => { const full = giveToEarlierAsk(job.words); setBoxFull(full); if (full === null && show === 'card') drop(); }, earlier = <button type="button" data-set-run-earlier="true" className={`${looks.quiet} justify-self-center`} onClick={toEarlier}>{COPY.earlier}</button>;
  return <section aria-label={COPY.region} aria-busy={show === 'working'} data-set-run-card={show} className="grid min-w-0 grid-cols-1 gap-3 rounded-panel bg-panel-raised p-3 animate-pop-in">
    {show === 'card' ? <>
      <p data-set-run-title="true" className={`${LINE} font-medium`}>{titleOf(job.work)(job.photos.length, project)}</p>
      <p className={LINE}>{(job.work === 'once' ? COPY.once.goes : COPY.goes)(byKey)}</p>
      <p data-set-run-price="true" className={LINE}>{isUnderWay ? `${COPY.again} ` : ''}{pays === null ? '' : isUnderWay && pays === 'plan' ? SIGN_IN_COPY.pastPlan : job.work === 'once' ? COPY.once.price(job.photos.length, pays) : COPY.price(job.photos.length, atOnceHere(), pays)}</p>
      {replaces === null ? null : <p data-set-run-replaces="true" className={LINE}>{COPY.replaces(replaces)}</p>}
      {job.leftOut > 0 ? <p className={NOTE}>{COPY.leftOut(job.leftOut)}</p> : null}
      {needs ? <p data-set-run-needs="true" className={LINE}>{needs.words}</p> : null}
      {said}
      <div data-ask-pill-avoid="true" className="grid gap-1">
        <button type="button" data-set-run-send="true" className={`${looks.primary} w-full`} disabled={!lacks || !pays} onClick={send}>{needs?.send ?? (isUnderWay ? COPY.goOn : COPY.send)}</button>
        {without}
        <button type="button" className={`${looks.quiet} justify-self-center`} onClick={drop}>{COPY.back}</button>
        {earlier}
      </div>
    </> : show === 'working' ? <>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span role="status" className={`inline-flex items-center gap-1.5 ${NOTE}`}><span aria-hidden="true" className="inline-flex shrink-0"><EnergyMark view={WORKING} ask /></span>{step}</span>
        <span className={`${NOTE} tabular-nums`}>{seconds} s</span>
        <button type="button" data-set-run-stop="true" className={looks.control} onClick={job.stop}>{COPY.stop}</button>
      </div>
      {said}
    </> : <>
      <p role="status" className={LINE}>{show === 'ended' && end ? end.say : COPY.stopped}</p>
      {show === 'ended' && end?.rows.some(({ state }) => state !== 'good') ? <p className={NOTE}>{COPY.onGrid}</p> : null}
      {said}
      <p className={NOTE}>{COPY.spent(usd)}</p>
      {show === 'stopped' && needs && !isAtLimit ? <p data-set-run-needs="true" className={LINE}>{needs.words}</p> : null}
      {show === 'stopped' && byKey && !isAtLimit ? <p data-set-run-left="true" className={NOTE}>{COPY.left(Math.max(0, mostCentsFor(job.photos.length, job.work) / 100 - usd))}</p> : null}
      {show === 'stopped' ? <div data-ask-pill-avoid="true" className="flex flex-wrap items-center gap-2">
        {isAtLimit ? null : <button type="button" data-set-run-send="true" className={looks.primary} disabled={!lacks} onClick={send}>{needs?.send ?? COPY.goOn}</button>}
        {isAtLimit ? null : without}
        <button type="button" className={looks.control} onClick={drop}>{COPY.drop}</button>
      </div> : null}
      {earlier}
    </>}
  </section>;
}
