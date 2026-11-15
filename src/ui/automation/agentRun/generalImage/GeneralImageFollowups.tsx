import { generalImageModelMoney } from './generalImageSetupCopy';
import { useState } from 'react';
import type { GeneralImageFollowups as Followups } from '@/automationRuntime/generalImage/generalImageFollowupController';
import { GENERAL_IMAGE_FOLLOWUP_COPY as COPY } from '@/automationRuntime/generalImage/generalImageFollowupCopy';
import { classifyGeneralImageFollowup } from '@/automationRuntime/generalImage/generalImageFollowup';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';

export function GeneralImageFollowups({ session }: Readonly<{ session: Followups }>) {
  const state = session.snapshot();
  const [words, setWords] = useState('');
  const [composing, setComposing] = useState(false);
  if (!state.count) return null;
  const contextual = /red|colo[u]?r|tint/iu.test(state.goal) ? COPY.red : /move|left|right|position/iu.test(state.goal) ? COPY.left : COPY.smaller;
  const chips = [contextual, COPY.less, COPY.retry, COPY.undo];
  return <section data-general-image-followups="true" aria-label={COPY.followup} className="grid gap-2 border-t border-border pt-2">
    <div role="group" aria-label={COPY.steps} className="flex items-center gap-1 overflow-x-auto pb-1">
      {Array.from({ length: state.count + 1 }, (_, index) => <span key={index} className="flex shrink-0 items-center gap-1">
        {index > 0 ? <span aria-hidden="true" className="text-secondary">{COPY.stepArrow}</span> : null}
        <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11 ${state.selected === index ? 'border-action-border bg-accent-surface' : ''}`} aria-pressed={state.selected === index} disabled={state.busy} onClick={() => session.select(index)}>{index === 0 ? COPY.original : COPY.step(index)}</button>
      </span>)}
    </div>
    <label className="grid gap-1 text-[12px] text-primary">{COPY.strength}
      <input type="range" min={0} max={100} step={1} value={Math.round(state.strength * 100)} disabled={state.busy || state.selected === 0} onChange={event => session.strength(Number(event.target.value) / 100)} />
    </label>
    <div className="flex flex-wrap gap-1">
      {chips.map(text => <button key={text} type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} disabled={state.busy} onClick={() => void session.send(text)}>
        <span className="grid gap-0.5 text-left"><span>{text}</span>{['refine', 'retry'].includes(classifyGeneralImageFollowup(text).kind) ? <span className="block max-w-40 text-[10px] font-normal leading-4 text-secondary">{COPY.cost(generalImageModelMoney(state.remainingCostMicros))}</span> : null}</span>
      </button>)}
    </div>
    <form className="flex gap-1" onSubmit={event => { event.preventDefault(); if (!composing && words.trim()) { void session.send(words); setWords(''); } }}>
      <input aria-label={COPY.followup} placeholder={COPY.placeholder} value={words} maxLength={4000} disabled={state.busy} onChange={event => setWords(event.target.value)} onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)} className="focus-ring min-h-11 min-w-0 flex-1 rounded border border-control bg-input px-2 text-[12px] text-primary" />
      <button type="submit" disabled={state.busy || composing || !words.trim()} className={`${ASK_PRIMARY_CLASS} min-h-11`}>{COPY.send}</button>
    </form>
    {words.trim() && ['refine', 'retry'].includes(classifyGeneralImageFollowup(words).kind) ? <p className="text-[11px] text-secondary">{COPY.cost(generalImageModelMoney(state.remainingCostMicros))}</p> : null}
    {state.notice ? <p role="status" className="text-[12px] leading-5 text-primary">{state.notice}</p> : null}
  </section>;
}
