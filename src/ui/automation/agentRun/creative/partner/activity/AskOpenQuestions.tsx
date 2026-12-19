import { useId, useState } from 'react';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { OPEN_QUESTIONS_COPY as COPY } from './openQuestionsCopy';
import type { AskOpenQuestion, AskOpenQuestionsView, OpenQuestionRefusal } from './openQuestionTypes';

/** Questions remain separate from assignment and saved-job outcomes. */
export function AskOpenQuestions({ view, onOpen }: Readonly<{
  view: AskOpenQuestionsView;
  onOpen: (question: AskOpenQuestion | null, owner: HTMLButtonElement) => OpenQuestionRefusal | null;
}>) {
  const id = useId();
  const [failure, setFailure] = useState<OpenQuestionRefusal | null>(null);
  const open = (question: AskOpenQuestion | null, owner: HTMLButtonElement) => {
    try { setFailure(onOpen(question, owner)); }
    catch { setFailure('unavailable'); }
  };
  return <section aria-labelledby={`${id}-title`} className="grid min-w-0 gap-3 rounded bg-panel-raised p-3">
    <div className="space-y-1">
      <h4 id={`${id}-title`} className="text-[13px] font-medium text-primary">{COPY.title}</h4>
      {view.project && <p className="break-words text-[12px] text-primary">{view.project.name}</p>}
      <p className="text-[12px] leading-5 text-secondary">{COPY.meaning}</p>
    </div>
    {view.status === 'no-project' ? <>
      <p className="text-[12px] leading-5 text-secondary">{COPY.noProject}</p>
      <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} onClick={event => open(null, event.currentTarget)}>{COPY.chooseProject}</button>
    </> : view.status !== 'ready' ? <p role="status" className="p-6 text-center text-[12px] leading-5 text-secondary">
      {view.status === 'loading' ? COPY.loading : COPY.unavailable}
    </p> : view.questions.length === 0 ? <p className="p-6 text-center text-[12px] leading-5 text-secondary">{COPY.empty}</p> : <>
      <p className="text-[11px] tabular-nums text-secondary">{COPY.count(view.questions.length)}</p>
      <ul className="grid gap-2">
        {view.questions.map((question, index) => <li key={question.recordId} className="grid min-w-0 gap-2 rounded bg-panel p-3">
          <p id={`${id}-question-${index}`} className="whitespace-pre-wrap break-words text-[12px] leading-5 text-primary">{question.text}</p>
          <p className="text-[11px] text-secondary">{COPY.saved}</p>
          <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} disabled={view.blocked !== null}
            aria-describedby={`${id}-question-${index} ${id}-meaning${view.blocked !== null ? ` ${id}-blocked` : ''}`}
            onClick={event => open(question, event.currentTarget)}>{COPY.review}</button>
        </li>)}
      </ul>
      <p id={`${id}-meaning`} className="text-[12px] leading-5 text-secondary">{COPY.reviewMeaning}</p>
    </>}
    {view.blocked !== null && <p id={`${id}-blocked`} className="text-[12px] leading-5 text-secondary">{COPY.refusal[view.blocked]}</p>}
    {failure !== null && <p role="status" className="text-[12px] leading-5 text-secondary">{COPY.refusal[failure]}</p>}
  </section>;
}
