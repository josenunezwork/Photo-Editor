import { useRef, useState } from 'react';
import type { LibraryProject } from '@/lib/library/types';
import { GHOST, PRIMARY, SECONDARY } from '@/ui/projects/projectButtonStyles';
import { answerReshot, answerReshots, undoLastReplace, useReshotOutcome, useReshots } from './reshot';
import { RESHOT_COPY as COPY } from './reshotCopy';

export interface ReshotQuestionProps {
  readonly project: Pick<LibraryProject, 'id' | 'documents'>;
  /** Asks the watched folder to look again, so it acts on the answer now. */
  readonly recheck: () => void;
  /** Takes focus once the last question is answered and this band is gone (the page focuses its own band). */
  readonly onSettled?: () => void;
}

/**
 * The band's question about files that came back under a photo's name with new contents. Every answer is the
 * person's own click: there is no default and no timeout, and until they answer the folder leaves the file alone.
 */
export function ReshotQuestion({ project, recheck, onSettled }: ReshotQuestionProps) {
  const questions = useReshots(project);
  const outcome = useReshotOutcome(project.id);
  const [open, setOpen] = useState(false);
  const band = useRef<HTMLDivElement>(null);
  // After an answer the row or the button that was pressed is gone, so focus would fall to the page. While a question
  // is left the band keeps it; after the last one the band is gone and the page takes it.
  const answered = (run: () => void) => () => {
    run();
    queueMicrotask(() => { if (band.current?.isConnected) band.current.focus(); else onSettled?.(); });
  };
  const answer = (key: string, choice: 'replace' | 'add') => answered(() => answerReshot(project.id, key, choice, recheck));

  const refused = outcome?.kind === 'refused' ? (outcome.whileOpen ? COPY.refusedOpen(outcome.title) : COPY.refused(outcome.title))
    : outcome?.kind === 'undo-refused' ? COPY.undoRefused(outcome.title) : null;
  const replaced = outcome?.kind === 'replaced' && questions.length === 0 ? outcome : null;
  if (!questions.length && !replaced && !refused) return null;

  return <div aria-label={COPY.region} className="flex flex-col gap-1 px-3 py-1 text-[12px] text-secondary outline-none" data-reshot-question=""
    ref={band} role="region" tabIndex={-1}>
    {refused ? <p className="text-primary" role="status">{refused}</p> : null}
    {replaced ? <p className="flex items-center gap-2" role="status">
      <span>{COPY.replaced(replaced.title)}</span>
      <button className={GHOST} data-reshot-control="undo" onClick={answered(() => { void undoLastReplace(project); })} type="button">{COPY.undo}</button>
    </p> : null}
    {questions.length === 1 ? <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <div className="min-w-0">
        <p className="text-primary">{COPY.one(questions[0]!.title)}</p>
        <p>{COPY.detail}</p>
      </div>
      <span className="flex shrink-0 items-center gap-1">
        <button className={PRIMARY} data-reshot-control="replace" onClick={answer(questions[0]!.key, 'replace')} type="button">{COPY.replace}</button>
        <button className={SECONDARY} data-reshot-control="add" onClick={answer(questions[0]!.key, 'add')} type="button">{COPY.addNew}</button>
      </span>
    </div> : null}
    {questions.length > 1 ? <>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className="text-primary">{COPY.several(questions.length)}</p>
        <span className="flex shrink-0 items-center gap-1">
          <button aria-expanded={open} className={SECONDARY} data-reshot-control="look" onClick={() => setOpen(value => !value)} type="button">{COPY.lookAtThem}</button>
          <button className={PRIMARY} data-reshot-control="replace-all"
            onClick={answered(() => answerReshots(project.id, questions.map(question => question.key), 'replace', recheck))} type="button">
            {COPY.replaceAll(questions.length)}
          </button>
        </span>
      </div>
      {open ? <>
        <p>{COPY.detail}</p>
        <ul aria-label={COPY.list} className="flex flex-col gap-1">
          {questions.map(question => <li className="flex items-center justify-between gap-3" key={question.key}>
            <span className="min-w-0 truncate text-primary">{question.title}</span>
            <span className="flex shrink-0 items-center gap-1">
              <button aria-label={COPY.named(COPY.replace, question.title)} className={SECONDARY} onClick={answer(question.key, 'replace')} type="button">{COPY.replace}</button>
              <button aria-label={COPY.named(COPY.addNew, question.title)} className={GHOST} onClick={answer(question.key, 'add')} type="button">{COPY.addNew}</button>
            </span>
          </li>)}
        </ul>
      </> : null}
    </> : null}
  </div>;
}

export default ReshotQuestion;
