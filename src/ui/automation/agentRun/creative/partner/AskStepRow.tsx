import { useId, useState, type ReactNode } from 'react';
import type { AskMessage } from './askPresentationTypes';
import { AskTurnAgain } from './AskTurnActions';
import { AskTurnMark } from './AskTurnGlyph';
import type { AskKeepStanding } from './askTurnFate';
import { ASK_STEP_COPY } from './askStepCopy';
import { askFoldSteps, askTurnSummary, formatAskReplySentence, type AskStepSummary, type AskStepTone } from './askTurnSummary';

/** Reuse of an opened row's words: More Options' Use as Draft path (or its review path), with that path's refusals. */
export interface AskStepAgain {
  readonly onAgain: (messageId: string, owner: HTMLButtonElement) => void;
  /** True while the box holds unsent words: the control then opens the review of replacing them. */
  readonly review: boolean;
  readonly disabledReason: string | null;
  readonly reasonId?: string | undefined;
}

const TEXT_TONE: Readonly<Record<AskStepTone, string>> = {
  kept: 'text-primary', draft: 'text-primary', undone: 'text-secondary', earlier: 'text-secondary', note: 'text-secondary',
  'not-kept': 'text-muted', replaced: 'text-muted', 'no-change': 'text-muted',
};

const TOGGLE_CLASS = 'focus-ring grid h-6 min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded px-1 text-left transition-colors duration-150 ease-pro hover:bg-hover';

export interface AskStepRowProps {
  readonly step: AskStepSummary;
  readonly open: boolean;
  readonly onToggle: () => void;
  /** At the row's right edge, outside the row's own button (Undo on the newest kept step, Redo on an undone one). */
  readonly action?: ReactNode;
  /** Null where no reuse path is bound, and for a turn Ask has not finished with. */
  readonly again?: AskStepAgain | null;
  /** Extra lines of the opened row (the photos a turn touched, its saved versions). */
  readonly details?: ReactNode;
}

/**
 * One settled turn as one 24 px line: its mark, what it reads as, and one state word. Click or Enter opens it in
 * place to the person's exact words, Ask's whole reply and Ask Again; nothing in it is ever cut short once open.
 */
export function AskStepRow({ step, open, onToggle, action = null, again = null, details = null }: AskStepRowProps) {
  const panelId = useId();
  const { message } = step;
  const asked = message.role === 'user';
  const reply = asked ? formatAskReplySentence(message.reply) : null;
  return <li data-ask-row-id={step.id} data-ask-step={step.tone} data-ask-request={asked ? 'true' : undefined} className="min-w-0">
    <div className="flex h-6 min-w-0 items-center gap-1">
      {/* The mark sits outside the row's button: a kept step's mark is itself the way to its History entry. */}
      <span className="-mt-0.5 flex shrink-0"><AskTurnMark fate={step.glyph} /></span>
      <button type="button" data-ask-step-toggle="true" aria-expanded={open} aria-controls={open ? panelId : undefined} title={step.primary}
        onClick={onToggle} className={TOGGLE_CLASS}>
        <span data-ask-step-primary="true" className={`min-w-0 truncate text-[13px] leading-6 ${TEXT_TONE[step.tone]}`}>{step.primary}</span>
        {step.meta ? <span data-ask-step-state="true" className="shrink-0 text-[11px] leading-6 text-muted">{step.meta}</span> : null}
      </button>
      {action}
    </div>
    {open ? <div id={panelId} data-ask-step-open="true" className="grid min-w-0 gap-1 pb-2 pl-6 pr-1 pt-1">
      <p data-ask-step-words="true" className="min-w-0 whitespace-pre-wrap break-words text-[12px] leading-5 text-secondary">{asked ? `“${message.text}”` : message.text}</p>
      {reply ? <p data-ask-step-reply="true" className="min-w-0 whitespace-pre-wrap break-words text-[12px] leading-5 text-primary">{reply}</p> : null}
      {details}
      {asked && again ? <div className="flex min-w-0 flex-wrap items-center gap-x-2">
        <AskTurnAgain messageId={message.id} onUseRequestAsDraft={again.onAgain} label={again.review ? ASK_STEP_COPY.askAgainReview : undefined}
          disabledReason={again.disabledReason} reasonId={again.reasonId} />
      </div> : null}
    </div> : null}
  </li>;
}

/** Neighbouring tries that left nothing on the photo, as one line that opens in place to its rows. */
function AskStepFold({ id, label, open, onToggle, children }: Readonly<{ id: string; label: string; open: boolean; onToggle: () => void; children: ReactNode }>) {
  const listId = useId();
  return <li data-ask-row-id={id} data-ask-step-fold="true" className="min-w-0">
    <div className="flex h-6 min-w-0 items-center gap-1">
      <span className="grid h-4 w-4 shrink-0 place-items-center text-muted">
        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.25 * 16 / 12} strokeLinecap="round" strokeLinejoin="round"
          aria-hidden="true" focusable="false" className={`transition-transform duration-150 ease-pro motion-reduce:transition-none ${open ? 'rotate-90' : ''}`}><path d="M6.25 4.25L10 8L6.25 11.75" /></svg>
      </span>
      <button type="button" data-ask-step-toggle="true" aria-expanded={open} aria-controls={open ? listId : undefined} onClick={onToggle} className={TOGGLE_CLASS}>
        <span className="min-w-0 truncate text-[13px] leading-6 text-muted">{label}</span>
      </button>
    </div>
    {open ? <ol id={listId} data-ask-step-open="true" className="grid min-w-0 grid-cols-1">{children}</ol> : null}
  </li>;
}

export interface AskStepStackProps {
  /** Every turn before the latest request, oldest first. */
  readonly turns: readonly AskMessage[];
  readonly keeps: AskKeepStanding;
  readonly rowAction?: ((turn: AskMessage) => ReactNode) | undefined;
  readonly again?: AskStepAgain | null;
  readonly details?: ((turn: AskMessage) => ReactNode) | undefined;
}

/**
 * The record above the turn in progress: what is on the photo, one line a step, oldest first. One row is open at a
 * time. Each row's state is read from its own turn (`askTurnSummary`), so the list is the same whatever follows it.
 */
export function AskStepStack({ turns, keeps, rowAction, again = null, details }: AskStepStackProps) {
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [openFold, setOpenFold] = useState<string | null>(null);
  if (turns.length === 0) return null;
  const steps = turns.map(turn => askTurnSummary(turn, keeps));
  const row = (step: AskStepSummary) => <AskStepRow key={step.id} step={step} open={openRow === step.id}
    onToggle={() => setOpenRow(current => current === step.id ? null : step.id)}
    action={rowAction?.(step.message)} again={again} details={details?.(step.message)} />;
  return <section data-ask-step-stack="true" aria-label={ASK_STEP_COPY.heading} className="grid min-w-0 grid-cols-1">
    {steps.some(step => step.tone === 'kept') ? <h3 data-ask-step-heading="true" className="flex h-6 items-center px-1 text-[11px] font-medium leading-4 text-secondary">{ASK_STEP_COPY.heading}</h3> : null}
    <ol className="grid min-w-0 grid-cols-1">{askFoldSteps(steps).map(item => item.kind === 'row' ? row(item.step)
      : <AskStepFold key={item.id} id={item.id} label={item.label} open={openFold === item.id}
        onToggle={() => setOpenFold(current => current === item.id ? null : item.id)}>{item.steps.map(row)}</AskStepFold>)}</ol>
  </section>;
}
