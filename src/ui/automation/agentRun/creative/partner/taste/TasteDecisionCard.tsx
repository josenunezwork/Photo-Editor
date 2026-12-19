import { useState } from 'react';
import { tasteFramesMatchQuestionV1 } from '@/lib/automation/agent/creativePartner/taste/tasteComparisonProjection';
import type { TasteAnswerV1 } from '@/lib/automation/agent/creativePartner/taste/tasteDecision';
import type { TasteDecisionCardProps } from './tastePresentationTypes';
import { TasteComparisonViews } from './TasteComparisonViews';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { TASTE_COPY as copy } from './tasteCopy';

/** Controlled decision content only. Viewing, answering and Done cannot publish. */
export function TasteDecisionCard(props: TasteDecisionCardProps) {
  const { decision, previews, status, answeredQuestions } = props;
  const key = JSON.stringify([decision.decisionId, previews?.map(item => [item.frame.frameId, item.imageUrl])]);
  const [loaded, setLoaded] = useState<{ key: string; branches: readonly [boolean | null, boolean | null] }>({ key, branches: [null, null] });
  const [submitted, setSubmitted] = useState<string | null>(null);
  // Retire readiness before replacement assets can report; older callbacks cannot adopt a new question.
  if (loaded.key !== key) setLoaded({ key, branches: [null, null] });
  const valid = previews !== null && tasteFramesMatchQuestionV1(decision, previews.map(item => item.frame))
    && previews[0].width > 0 && previews[0].height > 0
    && previews[0].width === previews[1].width && previews[0].height === previews[1].height;
  const failed = valid && (previews.some(item => !item.imageUrl.startsWith('blob:') && !item.imageUrl.startsWith('data:image/png;base64,'))
    || loaded.key === key && loaded.branches.some(success => success === false));
  const imagesReady = valid && !failed && loaded.key === key && loaded.branches.every(success => success === true);
  const ready = imagesReady && status === 'ready' && answeredQuestions >= 0 && answeredQuestions < 3 && submitted !== key;
  function answer(value: TasteAnswerV1) {
    if (!ready) return;
    setSubmitted(key);
    props.onAnswer(decision.decisionId, value);
  }
  const message = status === 'finished' || answeredQuestions >= 3 ? copy.finished
    : status === 'no-difference' ? copy.noDifference : !valid || status === 'unavailable' ? copy.unavailable
      : failed ? copy.previewUnavailable : status === 'preparing' ? imagesReady ? copy.viewing : copy.preparing : copy.description;
  return <section className="grid min-w-0 gap-2" aria-label={props.axis === 'temperature' ? copy.warmth : copy.light} data-taste-decision={decision.decisionId}>
    <p role="status" className="text-[12px] leading-5 text-secondary">{message}</p>
    {valid && !failed && <p className="text-[11px] leading-5 text-secondary">{copy.viewMeaning}</p>}
    {valid && previews && <TasteComparisonViews key={key} previews={previews} axis={props.axis} compact={props.compact}
      viewedBranchId={props.viewedBranchId} viewport={props.viewport} onView={props.onView}
      ready={ready} branchReadiness={loaded.branches}
      onReady={(branchId, success) => {
        const index = previews.findIndex(item => item.frame.branchId === branchId);
        if (index !== 0 && index !== 1) return;
        setLoaded(previous => previous.key !== key || previous.branches[index] === success ? previous
          : { key, branches: index === 0 ? [success, previous.branches[1]] : [previous.branches[0], success] });
      }} />}
    <div className="flex flex-wrap gap-2">{([
      ['prefer-a', copy.preferA], ['prefer-b', copy.preferB], ['neither', copy.neither], ['too-similar', copy.similar],
    ] as const).map(([value, label]) => <button key={value} type="button" className={ASK_CONTROL_CLASS} disabled={!ready} onClick={() => answer(value)}>{label}</button>)}</div>
    <p className="numeric text-[11px] text-secondary">{copy.answered(Math.max(0, Math.min(3, answeredQuestions)))}</p>
    <div className="flex flex-wrap gap-2"><button type="button" className={ASK_CONTROL_CLASS} aria-disabled={status === 'preparing'}
      onClick={() => { if (status !== 'preparing') props.onDone(); }}>{copy.done}</button>
      {status === 'preparing' && <button type="button" className={ASK_CONTROL_CLASS} onClick={props.onStop}>{copy.stop}</button>}</div>
  </section>;
}
