import { useId, useRef, useState, type RefObject } from 'react';

import { useSizeQuestions, type SizeAnswers, type SizeQuestion } from '@/lib/shell/anotherSizeState';
import { UpdateSizes } from '@/ui/icons/glyphs/file';
import { useDialogVisit } from '@/ui/dialogs/useDialogVisit';
import { Dialog } from '@/ui/primitives';
import { choiceCardLabel } from '@/ui/primitives/choiceCard';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';

import { SIZE_NEWS_COPY as COPY } from './copy';

function Version({ name, version: { picture, words } }: { name: string; version: SizeQuestion['versions'][number] }) {
  if (picture) return <img alt={words || name} className="checkerboard block max-h-36 max-w-full rounded-[2px] object-contain shadow-[0_0_0_1px_var(--control-edge)]" draggable={false} src={picture} />;
  if (words === null) return <span className="text-[13px] leading-5 text-secondary">{COPY.takenOut}</span>;
  return <span className="max-h-36 w-full overflow-y-auto whitespace-pre-wrap break-words text-[13px] leading-5 text-primary">{words}</span>;
}

/** One layer: what it is in each size that changed it, side by side. */
function Question({ chosen, firstRef, onChoose, question }: { chosen: string | null; firstRef?: RefObject<HTMLInputElement>; onChoose: (tabId: string | null) => void; question: SizeQuestion }) {
  const group = useId(), { name, versions } = question, isWords = versions.every(({ picture, words }) => !picture && words !== null);
  return (
    <fieldset className="min-w-0">
      <legend className={isWords ? 'sr-only' : 'mb-2 max-w-full truncate text-[12px] font-medium leading-4 text-primary'}>{name}</legend>
      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${Math.min(versions.length, 3).toString()}, minmax(0, 1fr))` }}>
        {versions.map((version, index) => (
          <label className={'flex min-w-0 cursor-pointer flex-col justify-between gap-2 rounded-floating p-3 ' + choiceCardLabel(chosen === version.tabId)} key={version.tabId}>
            <input checked={chosen === version.tabId} className="sr-only" name={group} onChange={() => onChoose(version.tabId)} ref={index === 0 ? firstRef : undefined} type="radio" />
            <span className="grid min-h-0 flex-1 place-items-center"><Version name={name} version={version} /></span>
            <span className="truncate text-[11px] leading-4 text-secondary">{COPY.sizes(version.sizes)}</span>
          </label>
        ))}
      </div>
      <label className={'mt-2 flex cursor-pointer items-center justify-center rounded-floating px-3 py-1.5 text-[12px] leading-4 text-primary ' + choiceCardLabel(chosen === null)}>
        <input checked={chosen === null} className="sr-only" name={group} onChange={() => onChoose(null)} type="radio" />
        {COPY.each}
      </label>
    </fieldset>
  );
}

function Questions({ asked, firstRef, formId, onAnswer }: { asked: readonly SizeQuestion[]; firstRef: RefObject<HTMLInputElement>; formId: string; onAnswer: (answers: SizeAnswers) => void }) {
  // The size the change comes from stands first, and is what the person was about to bring over.
  const [answers, setAnswers] = useState<SizeAnswers>(() => new Map(asked.map(({ key, versions }) => [key, versions[0]!.tabId])));
  return (
    <form className="space-y-5" id={formId} onSubmit={(event) => { event.preventDefault(); onAnswer(answers); }}>
      <p className="text-[12px] leading-4 text-secondary">{COPY.hint}</p>
      {asked.map((question, index) => (
        <Question chosen={answers.get(question.key) ?? null} firstRef={index === 0 ? firstRef : undefined} key={question.key} question={question}
          onChoose={(tabId) => setAnswers((now) => new Map([...now, [question.key, tabId]]))} />
      ))}
    </form>
  );
}

/** Asked once for all sizes, when something was changed in more than one of them. */
export function SizeQuestionsDialog() {
  const { answer, asked } = useSizeQuestions();
  const formId = useId(), open = answer !== null, visit = useDialogVisit(open);
  const firstRef = useRef<HTMLInputElement>(null);
  return (
    <Dialog
      footer={(
        <>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => answer?.(null)} type="button">Cancel</button>
          <button className={DIALOG_SUBMIT_BUTTON_CLASS} form={formId} type="submit">{COPY.title}</button>
        </>
      )}
      icon={UpdateSizes}
      initialFocusRef={firstRef as RefObject<HTMLElement>}
      onOpenChange={(next) => { if (!next) answer?.(null); }}
      open={open}
      surfaceWidthClass="w-[min(520px,calc(100vw-24px))]"
      title={COPY.title}
      tone="tool"
    >
      <Questions asked={asked} firstRef={firstRef} formId={formId} key={visit} onAnswer={(answers) => answer?.(answers)} />
    </Dialog>
  );
}
