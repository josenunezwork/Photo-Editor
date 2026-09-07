import { useState } from 'react';
import { tasteFramesMatchQuestionV1 } from '@/lib/automation/agent/creativePartner/taste/tasteComparisonProjection';
import type { TasteAnswerV1 } from '@/lib/automation/agent/creativePartner/taste/tasteDecision';
import type { TasteDecisionCardProps } from './tastePresentationTypes';
import { TasteComparisonViews } from './TasteComparisonViews';
import { TASTE_BUTTON, TASTE_COPY as copy } from './tasteCopy';

/** Controlled decision content only. Viewing, answering and Done cannot publish. */
export function TasteDecisionCard(props: TasteDecisionCardProps) {
  const { decision, previews, status, answeredQuestions } = props;
  const key = JSON.stringify([decision.decisionId, previews?.map(item => [item.frame.frameId, item.imageUrl])]);
  const [loaded, setLoaded] = useState<{ key: string; branches: readonly string[] }>({ key: '', branches: [] });
  const [submitted, setSubmitted] = useState<string | null>(null);
  const valid = previews !== null && tasteFramesMatchQuestionV1(decision, previews.map(item => item.frame))
    && previews[0].width > 0 && previews[0].height > 0
    && previews[0].width === previews[1].width && previews[0].height === previews[1].height;
  const ready = valid && status === 'ready' && answeredQuestions >= 0 && answeredQuestions < 3
    && submitted !== key && loaded.key === key && previews.every(item => loaded.branches.includes(item.frame.branchId));
  function answer(value: TasteAnswerV1) {
    if (!ready) return;
    setSubmitted(key);
    props.onAnswer(decision.decisionId, value);
  }
  const message = status === 'finished' || answeredQuestions >= 3 ? copy.finished : status === 'preparing' ? copy.preparing
    : status === 'no-difference' ? copy.noDifference : !valid || status === 'unavailable' ? copy.unavailable : copy.description;
  return <section className="grid min-w-0 gap-2" aria-label={props.axis === 'temperature' ? copy.warmth : copy.light} data-taste-decision={decision.decisionId}>
    <p role="status" className="text-[12px] leading-5 text-secondary">{message}</p>
    {valid && previews && <TasteComparisonViews previews={previews} axis={props.axis} compact={props.compact}
      viewedBranchId={props.viewedBranchId} viewport={props.viewport} onView={props.onView}
      onReady={(branchId, success) => setLoaded(previous => ({ key,
        branches: [...new Set([...(previous.key === key ? previous.branches.filter(item => item !== branchId) : []), ...(success ? [branchId] : [])])] }))} />}
    <div className="flex flex-wrap gap-2">{([
      ['prefer-a', copy.preferA], ['prefer-b', copy.preferB], ['neither', copy.neither], ['too-similar', copy.similar],
    ] as const).map(([value, label]) => <button key={value} type="button" className={TASTE_BUTTON} disabled={!ready} onClick={() => answer(value)}>{label}</button>)}</div>
    <p className="text-[11px] text-secondary">{copy.answered(Math.max(0, Math.min(3, answeredQuestions)))}</p>
    <div className="flex flex-wrap gap-2"><button type="button" className={TASTE_BUTTON} onClick={props.onDone}>{copy.done}</button>
      {status === 'preparing' && <button type="button" className={TASTE_BUTTON} onClick={props.onStop}>{copy.stop}</button>}</div>
  </section>;
}
