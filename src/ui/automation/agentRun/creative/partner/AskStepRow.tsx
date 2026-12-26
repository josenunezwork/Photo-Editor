import { useId, useState, type ReactNode, type Ref } from 'react';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { useHeldAfterSwap } from '@/ui/primitives/startHeldAfterStop';
import type { AskMessage } from './askPresentationTypes';
import { AskTurnAgain, AskTurnCopy, AskTurnReuse, canCopyAskTurn } from './AskTurnActions';
import { AskTurnMark, showHistoryPanel } from './AskTurnGlyph';
import { askKeepDropped, askTurnKey, type AskKeepStanding } from './askTurnFate';
import { ASK_REFINE_TURN_WORDS, ASK_STEP_COPY } from './askStepCopy';
import { ASK_QUIET_ACTION_CLASS } from './askConversationStyle';
import { askFoldSteps, askTurnSummary, askTurnWords, formatAskReplySentence, type AskStepSummary, type AskStepTone, type AskTurnMessage } from './askTurnSummary';
import { isAskRestoredTurn } from './host/askDocumentConversations';

/** Reuse of an opened row's words: More Options' Put in Box path (or its review path), with that path's refusals. */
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

const TOGGLE_CLASS = 'focus-ring grid min-h-6 min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-start gap-2 rounded px-1 text-left transition-colors duration-150 ease-pro hover:bg-button-fill';

/** Ask's own sentences wrap whole within this; longer words a person typed keep one line until the row is opened. */
const WRAPPED_WORDS = 80;

/** Closed it points right; open it points down. The step row and the fold line share it. */
function StepChevron({ open, className = '' }: Readonly<{ open: boolean; className?: string }>) {
  return <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.25 * 16 / 12} strokeLinecap="round" strokeLinejoin="round"
    aria-hidden="true" focusable="false" className={`transition duration-150 ease-pro motion-reduce:transition-none ${open ? 'rotate-90' : ''} ${className}`}><path d="M6.25 4.25L10 8L6.25 11.75" /></svg>;
}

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
  /** An older kept step: its opened state offers Show in History, which opens the History panel. */
  readonly showInHistory?: boolean;
  /** The latest request's row in a reopened thread, where More Options' Latest Request goes. */
  readonly rowRef?: Ref<HTMLLIElement> | undefined;
}

/**
 * One settled turn as one row: its mark, what it reads as, and one state word. Click or Enter opens it in
 * place to the person's exact words, Ask's whole reply and Ask Again; nothing in it is ever cut short once open.
 */
export function AskStepRow({ step, open, onToggle, action = null, again = null, details = null, showInHistory = false, rowRef }: AskStepRowProps) {
  const panelId = useId();
  const { message } = step;
  const asked = message.role === 'user';
  const showCopy = asked && canCopyAskTurn();
  const reply = asked ? formatAskReplySentence(message.reply) : null;
  return <li ref={rowRef} tabIndex={rowRef ? -1 : undefined} data-ask-row-id={step.id} data-ask-step={step.tone} data-ask-request={asked ? 'true' : undefined} className={rowRef ? 'focus-ring min-w-0 rounded' : 'min-w-0'}>
    <div className="group/step flex min-h-6 min-w-0 items-start gap-1">
      {/* The mark sits outside the row's button: a kept step's mark is itself the way to its History entry. */}
      <span className="flex h-6 shrink-0 items-center"><AskTurnMark fate={step.glyph} inHistory={!isAskRestoredTurn(message)} /></span>
      <button type="button" data-ask-step-toggle="true" aria-expanded={open} aria-controls={open ? panelId : undefined} title={step.primary}
        onClick={onToggle} className={`group/step ${TOGGLE_CLASS}`}>
        <span data-ask-step-primary="true" className={`min-w-0 py-0.5 text-[13px] leading-5 ${step.primary.length > WRAPPED_WORDS ? 'truncate' : 'break-words'} ${TEXT_TONE[step.tone]}`}>{step.primary}</span>
        {/* The chevron keeps its seat and shows on hover, on focus and while open, so a still list stays plain text. */}
        <span className="flex h-6 shrink-0 items-center gap-1 text-muted">
          {step.meta ? <span data-ask-step-state="true" className="shrink-0 text-[11px] leading-6 text-muted">{step.meta}</span> : null}
          <StepChevron open={open} className={`shrink-0 ${open ? '' : 'opacity-0 group-hover/step:opacity-100 group-focus-visible/step:opacity-100'}`} />
        </span>
      </button>
      {/* Opened, the row says Ask Again in words instead. */}
      {asked && again && !open ? <AskTurnReuse messageId={message.id} words={askTurnWords(message)} onUseRequestAsDraft={again.onAgain}
        label={again.review ? ASK_STEP_COPY.askAgainReview : undefined} disabledReason={again.disabledReason} reasonId={again.reasonId} /> : null}
      {action}
    </div>
    {open ? <div id={panelId} data-ask-step-open="true" className="grid min-w-0 gap-1 pb-2 pl-6 pr-1 pt-1">
      <p data-ask-step-words="true" className="min-w-0 whitespace-pre-wrap break-words text-[12px] leading-5 text-secondary">{asked ? `“${message.text}”` : message.text}</p>
      {reply ? <p data-ask-step-reply="true" className="min-w-0 whitespace-pre-wrap break-words text-[12px] leading-5 text-primary">{reply}</p> : null}
      {details}
      {(asked && (again || showCopy)) || showInHistory ? <div className="flex min-w-0 flex-wrap items-center gap-x-2">
        {asked && again ? <AskTurnAgain messageId={message.id} onUseRequestAsDraft={again.onAgain} label={again.review ? ASK_STEP_COPY.askAgainReview : undefined}
          disabledReason={again.disabledReason} reasonId={again.reasonId} /> : null}
        {showCopy ? <AskTurnCopy text={message.text} /> : null}
        {showInHistory ? <button type="button" data-ask-step-show-history="true" className={ASK_QUIET_ACTION_CLASS} onClick={showHistoryPanel}>{ASK_STEP_COPY.showInHistory}</button> : null}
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
        <StepChevron open={open} />
      </span>
      <button type="button" data-ask-step-toggle="true" aria-expanded={open} aria-controls={open ? listId : undefined} onClick={onToggle} className={TOGGLE_CLASS}>
        <span className="min-w-0 truncate text-[13px] leading-6 text-muted">{label}</span>
      </button>
    </div>
    {open ? <ol id={listId} data-ask-step-open="true" className="grid min-w-0 grid-cols-1">{children}</ol> : null}
  </li>;
}

/**
 * Undo and Redo of the Keeps the stack's rows name: the host's existing expected-command History calls, with their
 * own refusals. The stack only decides which row carries them.
 */
export interface AskStepHistory {
  readonly onUndo: () => void;
  /** False while the host's Keep Undo is not offered (the existing `keptUndo` guard); Undo is then not drawn. */
  readonly undoAvailable?: boolean;
  /** Absent until the host binds Redo of the same History step; no Redo is drawn without it. */
  readonly onRedo?: (() => void) | null;
}

export interface AskStepStackProps {
  /** Every turn before the latest request, oldest first. */
  readonly turns: readonly AskMessage[];
  readonly keeps: AskKeepStanding;
  /** A caller's own control at a row's right edge; where it gives none, the row's Undo or Redo stands there. */
  readonly rowAction?: ((turn: AskMessage) => ReactNode) | undefined;
  readonly again?: AskStepAgain | null;
  readonly details?: ((turn: AskMessage) => ReactNode) | undefined;
  readonly history?: AskStepHistory | null;
  /** The turn in progress, after `turns`: a refine of the newest step folds that step into it. */
  readonly next?: AskMessage | null;
  /** The photo's name while several are open, so the heading says whose steps these are. */
  readonly photoName?: string | null;
  /** Takes these settled turns out of the thread; the host keeps them for its Undo. */
  readonly onClear?: ((messageIds: readonly string[]) => void) | undefined;
  /** Set where the newest row is also the latest request (a reopened thread). */
  readonly latestRef?: Ref<HTMLLIElement> | undefined;
}

/** An earlier session longer than this shows its newest steps and folds the rest into one line. */
const ASK_RESTORED_ROWS = 6;

/** Less or More from the refine row: the same change at another amount, not a change of its own. */
function isAskRefineTurn(turn: AskMessage): boolean {
  const words = turn.text.trim();
  return turn.role === 'user' && (words === ASK_REFINE_TURN_WORDS.more || words === ASK_REFINE_TURN_WORDS.less);
}

/**
 * A step a refine then took to another amount is not a step of its own: the refine's row (or the turn in progress)
 * carries the amount that was kept, drafted or discarded. The step stays its own row only when it was settled apart
 * from the refine (kept by one Keep, the refine then discarded or kept by another).
 */
function askStepRefined(step: AskStepSummary, refine: AskStepSummary, keeps: AskKeepStanding): boolean {
  if (step.tone === 'no-change' || step.tone === 'earlier') return true;
  if (step.tone !== refine.tone) return false;
  if (step.tone !== 'kept' && step.tone !== 'undone') return true;
  const keep = keeps.keepOf?.get(askTurnKey(step.message));
  return keep !== undefined && keep === keeps.keepOf?.get(askTurnKey(refine.message));
}

/**
 * "A bit more" from an earlier session, after the step it refined: its words mean nothing alone and its History is
 * gone, so the step's own words stand for both.
 */
function askRestoredRefine(step: AskStepSummary, before: AskStepSummary | undefined): boolean {
  return isAskRestoredTurn(step.message) && isAskRefineTurn(step.message) && before?.message.role === 'user'
    && !(step.tone === 'kept' && before.tone !== 'kept');
}

/** A turn's row, with one correction `askTurnSummary` cannot see: a Keep undone and then cleared from Redo changed nothing. */
function askStepSummary(turn: AskTurnMessage, keeps: AskKeepStanding): AskStepSummary {
  const step = askTurnSummary(turn, keeps);
  return step.tone === 'earlier' && askKeepDropped(turn, keeps)
    ? { ...step, tone: 'no-change', meta: ASK_STEP_COPY.state['no-change'], muted: true, glyph: 'said', primary: askTurnWords(turn) } : step;
}

/** A row's Undo or Redo. One component for both, so it sees the swap: the second click of a double click must not reverse the first. */
function AskStepHistoryButton({ kind, onPress }: { readonly kind: 'undo' | 'redo'; readonly onPress: () => void }) {
  const held = useHeldAfterSwap(kind);
  return <button type="button" {...(kind === 'undo' ? { 'data-ask-step-undo': 'true' } : { 'data-ask-step-redo': 'true' })} className={ASK_QUIET_ACTION_CLASS}
    {...busyRefusal(held, onPress)}>{ASK_STEP_COPY[kind]}</button>;
}

/** The newest row whose key is in `keys`: one Keep can settle several turns, and only its newest carries the action. */
function newestIn(steps: readonly AskStepSummary[], tone: AskStepTone, keys: ReadonlySet<string> | undefined): string | null {
  if (!keys?.size) return null;
  for (let index = steps.length - 1; index >= 0; index--) {
    const step = steps[index]!;
    if (step.tone === tone && keys.has(askTurnKey(step.message))) return step.id;
  }
  return null;
}

/**
 * The record above the turn in progress: what is on the photo, one line a step, oldest first. One row is open at a
 * time. Each row's state is read from its own turn (`askTurnSummary`), so the list is the same whatever follows it.
 * The newest kept row carries Undo while its Keep is the top of History; an undone row carries Redo while its Keep
 * is the top of Redo; every other kept row offers Show in History when opened.
 */
export function AskStepStack({ turns, keeps, rowAction, again = null, details, history = null, next = null, photoName = null, onClear, latestRef }: AskStepStackProps) {
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [openFold, setOpenFold] = useState<string | null>(null);
  const [openOlder, setOpenOlder] = useState(false);
  if (turns.length === 0) return null;
  const summaries = turns.map(turn => askStepSummary(turn, keeps));
  const following = next ? askStepSummary(next, keeps) : null;
  const refinedAway = new Set<string>();
  summaries.reduce<AskStepSummary | undefined>((before, step) => {
    if (!askRestoredRefine(step, before)) return step;
    refinedAway.add(step.id);
    return before;
  }, undefined);
  const steps = summaries.filter(step => !refinedAway.has(step.id)).filter((step, index, shown) => {
    const after = index + 1 < shown.length ? shown[index + 1]! : following;
    return !(after && isAskRefineTurn(after.message) && step.message.role === 'user' && askStepRefined(step, after, keeps));
  });
  if (steps.length === 0) return null;
  const undoRow = history && history.undoAvailable !== false ? newestIn(steps, 'kept', keeps.top) : null;
  const redoRow = history?.onRedo ? newestIn(steps, 'undone', keeps.redoTop) : null;
  const restored = steps.filter(step => isAskRestoredTurn(step.message));
  const reopened = restored.length === steps.length;
  const kept = steps.some(step => step.tone === 'kept');
  const heading = reopened ? photoName ? ASK_STEP_COPY.earlierSessionOn(photoName) : ASK_STEP_COPY.earlierSession
    : kept ? photoName ? ASK_STEP_COPY.headingOn(photoName) : ASK_STEP_COPY.heading
    : photoName ? ASK_STEP_COPY.earlierOn(photoName) : ASK_STEP_COPY.earlier;
  // Restored turns always come first, so the folded ones are the start of the list. One more row costs what the fold does.
  const older = restored.length > ASK_RESTORED_ROWS + 1 ? steps.slice(0, restored.length - ASK_RESTORED_ROWS) : [];
  const clearable = turns.filter(turn => !turn.unkept).map(turn => turn.id);
  const historyAction = (step: AskStepSummary): ReactNode => step.id === undoRow && history
    ? <AskStepHistoryButton kind="undo" onPress={history.onUndo} />
    : step.id === redoRow && history?.onRedo ? <AskStepHistoryButton kind="redo" onPress={history.onRedo} /> : null;
  const row = (step: AskStepSummary) => <AskStepRow key={step.id} step={step} open={openRow === step.id}
    onToggle={() => setOpenRow(current => current === step.id ? null : step.id)}
    action={rowAction?.(step.message) ?? historyAction(step)} again={again} details={details?.(step.message)}
    showInHistory={step.tone === 'kept' && step.id !== undoRow && !isAskRestoredTurn(step.message)}
    rowRef={latestRef && step === steps[steps.length - 1] ? latestRef : undefined} />;
  return <section data-ask-step-stack="true" aria-label={heading} className="grid min-w-0 grid-cols-1">
    {kept || reopened || photoName || onClear ? <div data-ask-glide="step-heading" className="flex h-6 min-w-0 items-center gap-1">
      <h3 data-ask-step-heading="true" data-ask-step-earlier={reopened ? 'true' : undefined} title={photoName ? heading : undefined}
        className="min-w-0 flex-1 truncate px-1 text-[11px] font-medium leading-4 text-secondary">{heading}</h3>
      {onClear && clearable.length > 0 ? <button type="button" data-ask-step-clear="true" aria-label={ASK_STEP_COPY.clearName} title={ASK_STEP_COPY.clearName}
        className={ASK_QUIET_ACTION_CLASS} onClick={() => onClear(clearable)}>{ASK_STEP_COPY.clear}</button> : null}
    </div> : null}
    {restored.length > 0 && !reopened ? <p data-ask-step-earlier="true" data-ask-glide="step-earlier" className="px-1 pb-1 text-[11px] leading-4 text-muted">{ASK_STEP_COPY.earlierSession}</p> : null}
    <ol className="grid min-w-0 grid-cols-1">
      {older.length > 0 ? <AskStepFold id="fold:older" label={ASK_STEP_COPY.older(older.length)} open={openOlder} onToggle={() => setOpenOlder(open => !open)}>{older.map(row)}</AskStepFold> : null}
      {askFoldSteps(steps.slice(older.length)).map(item => item.kind === 'row' ? row(item.step)
      : <AskStepFold key={item.id} id={item.id} label={item.label} open={openFold === item.id}
        onToggle={() => setOpenFold(current => current === item.id ? null : item.id)}>{item.steps.map(row)}</AskStepFold>)}</ol>
  </section>;
}
