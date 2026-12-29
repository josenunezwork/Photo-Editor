import { ChevronRight } from 'lucide-react';
import type { StoredAskSavedPhoto } from '@/lib/library/askPhotoConversations';
import { ASK_SET_REVIEW_THREAD_COPY as ASK_SET_REVIEW_COPY } from './askSetCopy';
import { useLibraryStore } from '@/state/libraryStore';
import { ASK_PROJECT_COPY } from './host/askProjectCopy';
import type { CreativeAssignmentClauseV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentInputV1 } from '@/lib/automation/agent/creativePartner/assignmentEvents';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1, productEditNeedsFlatPhotoV1 } from '@/lib/automation/agent/creativePartner/replyLine';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { creativeAssignmentFollowUpV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { readSteeringFollowUpPhraseV1 } from '@/lib/automation/agent/creativePartner/steeringPhrases';
import { readWhyQuestionV1 } from '@/lib/automation/agent/creativePartner/whyQuestion';
import type { AskMessage } from './askPresentationTypes';
import { useAskTurnInputsLine } from './askTurnInputs';
import { ASK_ENGINE_TURN_COPY } from './askEngineTurnCopy';
import { ASK_CHIP_CLASS, ASK_QUIET_ACTION_CLASS, ASK_REQUEST_BUBBLE_CLASS } from './askConversationStyle';
import { AskStepTrack } from './AskStepTrack';
import { AskStepStack, type AskStepHistory } from './AskStepRow';
import { AskSetKeepAllUndoAction } from './AskSetKeepAllUndoAction';
import { AskTurnAgain, AskTurnCopy, canCopyAskTurn } from './AskTurnActions';
import { AskWaitingRow } from './AskWaitingRow';
import { ASK_STEP_COPY } from './askStepCopy';
import { askTurnWords, formatAskReplySentence, type AskTurnMessage } from './askTurnSummary';
import { isAskRestoredTurn } from './host/askDocumentConversations';
import { AskGlyph } from '@/ui/primitives/askGlyphs';
import { AskProjectEarlierLine } from './AskProjectEarlierLine';
import { AskTurnGlyph, AskTurnMark, useAskKeepStanding } from './AskTurnGlyph';
import { askTurnFate } from './askTurnFate';
import { AskChangeList } from './AskChangeList';
import { wordingsOfLatest } from './askRequestParts';
import { useAskRestoredKeeps } from './useAskRestoredKeeps';
import { useAskProjectEarlierChoices } from './useAskProjectEarlierChoices';
import { ASK_WORKING_CLOCK_AFTER_MS, ASK_WORKING_STEPS, askWorkingElapsed } from './askWorkingCopy';
import { AskOutcomeSeat, askOutcomeKind, useAskOutcomeRetry } from './AskOutcomeMark';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { playEnergyDrain } from '@/ui/automation/agentRun/creative/partner/askEnergyEffects';
import { EnergyMark } from '@/ui/primitives/energyMark';
import { energyView } from '@/ui/primitives/energy';
import { MOTION_EASE, MOTION_MS, motionStill, playMotion, usePresence } from '@/ui/primitives/motion';
import { ASK_CONTROL_CLASS, ASK_MENU_ROW_CLASS, ASK_COPY, ASK_SUPPORT_COPY, ASK_THREAD_COPY, askRequestLabel, askUseRequestLabel, askReviewRequestReplacementLabel } from './askCopy';

function normalizeUnmetWording(text: string): string {
  return text.trim().toLowerCase().replace(/[.!?]+$/u, '').replace(/\s+/gu, ' ');
}

/** A request's words and a clause's wording on one footing: the clause drops "please" and the like. */
const askOpenWords = (text: string) => normalizeUnmetWording(stripConversationalEdgesV1(text));

/**
 * The clauses this assignment has not served. Steering words and served requests are never unmet items,
 * and only the runtime decides whether a result is Partial.
 */
export function askUnmetClauses(view: CreativeAssignmentViewV1, messages: readonly AskMessage[] = []): readonly CreativeAssignmentClauseV1[] {
  const servedWordings = new Set(
    messages
      .filter(message => message.role === 'user' && message.replyDrafted === true && !message.discarded)
      .map(message => normalizeUnmetWording(message.text)),
  );
  // “Start over” drops what was asked before it, so none of that is still waiting.
  const requests = messages.filter(message => message.role === 'user').map(message => message.text);
  const reset = requests.map(text => creativeAssignmentFollowUpV1(text)?.kind).lastIndexOf('reset');
  const since = requests.slice(reset + 1);
  return view.brief?.clauses.filter(clause => {
    if (reset >= 0 && !since.some(text => wordingsOfLatest([clause.wording], text).length > 0)) return false;
    const unmetState = clause.support === 'unsupported' || clause.support === 'guided'
      || clause.support === 'needs-target' || clause.support === 'needs-clarification'
      || clause.assessment === 'contradicted' || clause.assessment === 'unserved';
    if (!unmetState) return false;
    // A question is answered, and a limit Ask could not keep was given up with the press that went on without it.
    if (readWhyQuestionV1(clause.wording) || clause.clauseId.endsWith('-protection') && !wordingsOfLatest([clause.wording], requests.at(-1) ?? '').length) return false;
    if (readSteeringFollowUpPhraseV1(clause.wording) !== null || creativeAssignmentFollowUpV1(clause.wording) !== null) {
      return false;
    }
    const normalized = normalizeUnmetWording(clause.wording);
    if (normalized.length > 0 && servedWordings.has(normalized)) return false;
    return true;
  }) ?? [];
}

/**
 * CP1 §5: only a clause this workflow never made can be withdrawn. A clause whose support is
 * executable owns an operation in the graph and may already be kept — removing that from the brief
 * would strand the node and rewrite work a person has. History undoes work; withdrawal does not.
 */
function askWithdrawableClause(clause: CreativeAssignmentClauseV1): boolean {
  return clause.support === 'unsupported' || clause.support === 'guided'
    || clause.support === 'needs-target' || clause.support === 'needs-clarification';
}

/** The app's ease (`--ease-out`). */
const ASK_SPOKEN_EASE = MOTION_EASE.out;
/** Each word adds this to the sweep; the whole reveal stays inside the 120-320 ms band. */
const ASK_SPOKEN_WORD_MS = 16;
const ASK_SPOKEN_MIN_MS = 120;
const ASK_SPOKEN_MAX_MS = 320;

/** How long a line takes to be "said": a 120 ms base plus 16 ms a word, held inside 120-320 ms. */
export function askSpokenDurationMs(text: string): number {
  const words = text.trim().split(/\s+/u).filter(Boolean).length;
  return Math.min(ASK_SPOKEN_MAX_MS, Math.max(ASK_SPOKEN_MIN_MS, ASK_SPOKEN_MIN_MS + words * ASK_SPOKEN_WORD_MS));
}

/**
 * A calm "spoken" reveal for one line: a soft-edged mask sweeps the whole line left to right while it rises a few pixels
 * and fades up, so the words arrive in reading order. The line's DOM is untouched (one text node, so screen readers and
 * `textContent` keep the full sentence). Nothing moves under reduced motion or where Web Animations is absent.
 */
function playAskSpoken(line: HTMLElement | null, text: string): void {
  if (!line || motionStill() || typeof line.animate !== 'function') return;
  const mask = 'linear-gradient(90deg, #000 0%, #000 33%, transparent 66%, transparent 100%)';
  line.animate([
    { opacity: 0.25, transform: 'translateY(3px)', maskImage: mask, maskSize: '300% 100%', maskRepeat: 'no-repeat', maskPosition: '100% 0' },
    { opacity: 1, transform: 'translateY(0)', maskImage: mask, maskSize: '300% 100%', maskRepeat: 'no-repeat', maskPosition: '0% 0' },
  ], { duration: askSpokenDurationMs(text), easing: ASK_SPOKEN_EASE });
}

/** The row around the line (the action beside it) fades up once, with no travel, so it does not pop in beside a line that is arriving. */
function playAskRowFade(row: HTMLElement | null): void {
  if (!row || motionStill() || typeof row.animate !== 'function') return;
  row.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ASK_SPOKEN_MIN_MS, easing: ASK_SPOKEN_EASE });
}

/**
 * Plays the spoken reveal when `line` is shown or changes while mounted. `reveal` is false for a line that was already on
 * screen when the thread opened: reopening Ask on an old reply does not replay it.
 */
function useAskSpoken<L extends HTMLElement, R extends HTMLElement>(line: string | null, reveal: boolean) {
  const lineRef = useRef<L>(null);
  const rowRef = useRef<R>(null);
  const revealedAtMount = useRef(reveal);
  useLayoutEffect(() => { if (revealedAtMount.current) playAskRowFade(rowRef.current); }, []);
  useLayoutEffect(() => { if (reveal && line) playAskSpoken(lineRef.current, line); }, [line, reveal]);
  return { lineRef, rowRef };
}

/**
 * MAGIC1 A1 — Ask's one line after the person's words. ONE prop for the words: MAGIC1 A2 fills it from the language
 * lane's reply line (`view.reply`), and from the kept and undone receipts. `action` sits beside it (Undo after Keep).
 */
export function AskReply({ line, kind = 'reply', detail = null, action = null, reveal = true }: Readonly<{ line: string | null; kind?: 'reply' | 'hint' | 'kept' | 'undone';
  /** After Keep: what the kept change did, in Ask's own description (CP1 §11's meaningful change summary). */
  detail?: string | null; action?: ReactNode;
  /** False for a line already on screen when the thread opened: it is shown at once, not said again. */
  reveal?: boolean }>) {
  const { lineRef, rowRef } = useAskSpoken<HTMLParagraphElement, HTMLDivElement>(line, reveal);
  const marked = kind === 'kept' || kind === 'undone';
  const keptNamed = kind === 'kept' && Boolean(detail);
  return line || action ? <div ref={rowRef} data-ask-thread-row="reply" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-1">
    {/* Keep and Undo arrive with their mark; it draws only when the line itself was said (`reveal`). The mark is a
        sibling of the line (not a wrapper) because the scroll-into-view reads the line's parent as the row; its
        negative margin plus the row gap leaves 6 px, and the line gives up those 20 px so the two never wrap apart. */}
    {line && marked ? <AskTurnGlyph key={kind} kind={kind} size={14} drawn={reveal} className="-mr-1.5" /> : null}
    {/* After Keep with a named change the row reads "✓ Warmer +26%  Undo": the change's name is the visible line and
        "Kept." stays for screen readers only, because the photo's pill already says Kept beside its own Undo. */}
    {keptNamed ? <p data-ask-kept-summary="true" className="min-w-0 max-w-[calc(100%-20px)] break-words text-[13px] leading-5 text-primary">{detail}</p> : null}
    {line ? <p ref={lineRef} data-ask-reply="true" data-ask-reply-kind={kind} data-ask-kept-receipt={kind === 'kept' ? 'true' : undefined}
      className={keptNamed ? 'sr-only' : `min-w-0 ${marked ? 'max-w-[calc(100%-20px)]' : 'max-w-full'} break-words text-[13px] leading-5 text-primary`}>{line}</p> : null}
    {detail && !keptNamed ? <p data-ask-kept-summary="true" className="min-w-0 break-words text-[12px] leading-5 text-secondary">{detail}</p> : null}
    {action}
  </div> : null;
}

export { formatAskDraftName, formatAskReplySentence } from './askTurnSummary';

/**
 * What Ask says after the latest request: the view's own reply line (a description of the draft, or a hint when the
 * request changed nothing), formatted as a complete sentence. Kept and undone have their own lines; nothing while the
 * photo changed or a Keep settles.
 */
export function askReplyLineV1(view: CreativeAssignmentViewV1): string | null {
  if (view.publication === 'committing' || view.publication === 'committed' || view.publication === 'uncertain') return null;
  if (view.sourceStatus !== 'current') return null;
  return formatAskReplySentence(view.reply?.text);
}

export interface AskConversationProps {
  readonly onReviewSavedPhoto?: (photo: StoredAskSavedPhoto) => void;
  /**
   * Where the turn named by `requestId` ran (`askTurnRouteLine`), said under its working row and its result. Drawn only
   * while that request is the latest and no engine turn holds the seat: the engine's seat says its own.
   */
  readonly turnRoute?: Readonly<{ requestId: string; line: string }> | null;
  readonly view: CreativeAssignmentViewV1;
  readonly messages?: readonly AskMessage[];
  /** The wordings a tap on the photo is being asked for: those are not listed as left out. */
  readonly asked?: readonly string[] | undefined;
  /** Absent where no runtime is bound; the control is then not rendered rather than inert. */
  readonly onWithdrawClause?: (input: Extract<CreativeAssignmentInputV1, { type: 'withdraw-clause' }>) => void;
  readonly latestRequestRef?: Ref<HTMLLIElement>;
  /** Ask's line after the latest request; see `AskReply`. */
  readonly reply?: string | null;
  readonly replyKind?: 'reply' | 'hint' | 'kept' | 'undone';
  readonly replyDetail?: string | null;
  /** Beside Ask's line: the panel's compact Keep while the bar shows a draft; Undo after Keep. */
  readonly replyAction?: ReactNode;
  /**
   * MAGIC1 A2: the chips for the likely next words (A bit more, A bit less, Undo that). They send through the box's own
   * path; this component only places them, directly after Ask's line.
   */
  readonly followUps?: ReactNode;
  /** The search for the thing a wish names; it goes on beside the line that asks for a click. */
  readonly areaSearch?: ReactNode;
  readonly showDraftDetails?: boolean;
  /**
   * E1-3: a question from Ask about the latest request, said as Ask's line in the conversation (after the request,
   * directly above the composer) with its answers as chips under it. The live region announces the same words, so
   * this visible copy is not read a second time.
   */
  readonly question?: string | null;
  readonly questionActions?: ReactNode;
  /**
   * ASKTOUR: while the latest request runs, what Ask is doing now, said where its reply will land (directly under the
   * person's words) with a moving mark and the control that stops it. Null when nothing is running.
   */
  readonly working?: Readonly<{ line: string; action: ReactNode }> | null;
  /**
   * ASKTOUR2: a request that ended without a draft (Stopped, a failure, a refusal), said where the working line stood.
   * The live region announces the same words, so this visible copy is not read a second time. `action` sits under it.
   * `retry` is true when `action` is the caller's own retry chip (Try Again or Edit Words); the latest request's
   * Ask Again then steps aside so one failure offers one way to run the words again. Copy stays.
   */
  readonly outcome?: Readonly<{ line: string; action: ReactNode; retry: boolean }> | null;
  /** A sent request not yet in `messages`: listed last, as the latest request, and nothing else reads it. */
  readonly acknowledged?: Readonly<{ id: string; text: string }> | null;
  /** More Options' Put in Box path; when present, an opened step row offers Ask Again. */
  readonly onUseRequestAsDraft?: (messageId: string, owner: HTMLButtonElement) => void;
  /** More Options' Review Replacement path, present while the box holds unsent words; Ask Again takes it then. */
  readonly onReviewRequestReplacement?: (messageId: string, owner: HTMLButtonElement) => void;
  /** The turn whose Send card closed unsent: its Ask Again stays visible and shows that card again, sending nothing. */
  readonly unsentEngineTurn?: Readonly<{ messageId: string; onReopen: () => void }> | null;
  readonly requestDraftDisabledReason?: string | null;
  readonly requestDraftReasonId?: string;
  /** Puts an open part's words in the box, with Put in Box's guards; when present, open rows can be clicked. */
  readonly onUseWordsAsDraft?: (words: string, owner: HTMLButtonElement) => void;
  /** Why words cannot go in the box right now (unsent words, composing); the open rows are then disabled. */
  readonly wordsDraftDisabledReason?: string | null;
  /**
   * Takes the reply's seat in the turn in progress (the working line, the outcome and Ask's line step aside): the
   * image engine's live line, or the reply that says a request needs the engine.
   */
  readonly nowReply?: ReactNode;
  /**
   * The image engine's turn, drawn as the last row of the turn in progress (inside `[data-ask-now]`, under the person's
   * words): its Send card before the run, its live steps and queued words during it, its result after. Like
   * `nowReply`, it takes the reply's seat, so Ask's own line, working line and outcome step aside.
   */
  readonly nowTurn?: ReactNode;
  /** The engine's turn is one picture, whose first line says where the photo went, so the row that points at the engine steps aside. */
  readonly onePicture?: boolean;
  /** A row directly under the reply's seat of the turn in progress (offer chips). */
  readonly nowBelow?: ReactNode;
  /**
   * The request waits for the person to point at the photo: a prompt row with Cancel stands in the reply's seat, and
   * nothing is offered under it. It is a prompt, not a reply, and is never recorded as one.
   */
  readonly waiting?: Readonly<{ sentence: string; onCancel: () => void }> | null;
  /** A caller's own control at the right edge of a step row; where it gives none, the row's Undo or Redo stands there. */
  readonly rowAction?: (turn: AskMessage) => ReactNode;
  /** The host's Keep Undo (and its Redo twin) for the step rows: the newest kept row carries Undo, the undone one Redo. */
  readonly stepHistory?: AskStepHistory | null;
  /** The open photo's name while several are open; the steps' heading then says whose they are. */
  readonly photoName?: string | null;
  /** Clears these settled turns; absent, the steps offer no Clear. */
  readonly onClearEarlier?: ((messageIds: readonly string[]) => void) | undefined;
  /** What was just cleared, said where it stood with Undo beside it. */
  readonly cleared?: Readonly<{ line: string; onUndo: () => void }> | null;
}

/** A turn's fold, with Ask's own chevron in place of the browser's triangle. */
function AskDetailsSummary({ children }: Readonly<{ children: ReactNode }>) {
  return <summary className="focus-ring -mx-1 flex w-fit min-h-6 cursor-pointer list-none items-center gap-1 rounded px-1 transition-colors duration-150 hover:bg-button-fill hover:text-primary [&::-webkit-details-marker]:hidden">
    <ChevronRight aria-hidden="true" size={12} strokeWidth={1.5} absoluteStrokeWidth className="shrink-0 transition-transform duration-150 group-open/details:rotate-90 motion-reduce:transition-none" />
    <span className="min-w-0">{children}</span>
  </summary>;
}

/** Where cleared steps stood. When Clear was pressed here, focus goes on to Undo, which reads the line out. */
function AskClearedRow({ line, onUndo, focusUndo }: Readonly<{ line: string; onUndo: () => void; focusUndo: boolean }>) {
  const lineId = useId();
  const undo = useRef<HTMLButtonElement>(null);
  const focusAtMount = useRef(focusUndo);
  useEffect(() => { if (focusAtMount.current) undo.current?.focus({ preventScroll: true }); }, []);
  return <div data-ask-cleared="true" className="flex h-6 min-w-0 items-center gap-1 px-1">
    <p id={lineId} className="min-w-0 truncate text-[12px] leading-5 text-secondary">{line}</p>
    <button ref={undo} type="button" data-ask-cleared-undo="true" aria-describedby={lineId} className={ASK_QUIET_ACTION_CLASS} onClick={onUndo}>{ASK_STEP_COPY.undo}</button>
  </div>;
}

const ASK_WORKING_ENERGY = energyView('working');

/**
 * Seconds since the working line mounted, or null for the first `ASK_WORKING_CLOCK_AFTER_MS`. The line stays mounted
 * across stage changes, so the count is the whole request's. Elapsed time is read from the clock on each tick, so a
 * throttled timer never makes it drift.
 */
function useAskWorkingClock(): number | null {
  const start = useRef(performance.now());
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setElapsed(performance.now() - start.current), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return elapsed >= ASK_WORKING_CLOCK_AFTER_MS ? Math.floor(elapsed / 1000) : null;
}

/**
 * How far the request is, at the row's right edge, on the same track as the engine's live line. It follows the step the
 * sentence names; a sentence that is not one of the four draws none.
 */
function AskWorkingSteps({ line }: Readonly<{ line: string }>) {
  const current = ASK_WORKING_STEPS.indexOf(line);
  if (current < 0) return null;
  // The track is the first to go when the row is short of room: it wraps onto a second line, which is cut off.
  return <span className="ml-auto flex h-5 min-w-0 flex-1 flex-wrap items-center justify-end overflow-hidden"><span aria-hidden="true" className="h-5 w-px" />
    <span className="inline-flex h-5 animate-fade-in items-center motion-reduce:animate-none"><AskStepTrack count={ASK_WORKING_STEPS.length} current={current} /></span></span>;
}

/**
 * Ask's line while a request runs: the stage, a mark that moves (still under reduced motion), and Stop beside it. A long
 * request also says, quietly, how long it has run; the clock is hidden from screen readers so they are not told each second.
 */
export function AskWorking({ line, action, leaving = null }: Readonly<{ line: string; action: ReactNode;
  /**
   * Set while the reply takes the working line's place: the row stays over that place (`top`, in the thread's own
   * coordinates), inert and hidden from screen readers, and fades out while the reply is said underneath it.
   */
  leaving?: Readonly<{ top: number }> | null }>) {
  const seconds = useAskWorkingClock();
  const row = useRef<HTMLDivElement>(null);
  const isLeaving = leaving !== null;
  useLayoutEffect(() => {
    const element = row.current;
    if (!element) return undefined;
    element.toggleAttribute('inert', isLeaving);
    if (!isLeaving || typeof element.animate !== 'function') return undefined;
    // Cancelled if work starts again inside the swap, so the row it becomes again is not left faded out.
    const fade = element.animate([{ opacity: 1 }, { opacity: 0 }], { duration: MOTION_MS.exit, easing: MOTION_EASE.in, fill: 'forwards' });
    return () => { fade.cancel(); };
  }, [isLeaving]);
  const sentence = useRef<HTMLSpanElement>(null);
  const previous = useRef(line);
  // A new sentence fades in while the one it replaces fades out from the same place; the first one is simply there.
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = line;
    const now = sentence.current;
    const holder = now?.parentElement;
    if (!now || !holder || before === line || motionStill() || typeof now.animate !== 'function') return undefined;
    now.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION_MS.swap, easing: ASK_SPOKEN_EASE });
    const ghost = document.createElement('span');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.setAttribute('data-ask-working-leaving', 'true');
    ghost.className = 'pointer-events-none absolute left-0 top-0 w-full';
    ghost.textContent = before;
    holder.appendChild(ghost);
    const gone = () => { ghost.remove(); };
    const fade = typeof ghost.animate === 'function' ? ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: MOTION_MS.swap, easing: ASK_SPOKEN_EASE }) : null;
    if (fade) fade.onfinish = gone; else gone();
    return gone;
  }, [line]);
  return <div ref={row} data-ask-working="true" data-ask-thread-row="working" aria-hidden={isLeaving ? 'true' : undefined}
    style={leaving ? { top: leaving.top } : undefined}
    className={`flex min-w-0 items-center gap-x-3 px-1 ${leaving ? 'pointer-events-none absolute inset-x-0' : 'animate-slide-up-fade'}`}>
    <p className="flex min-w-0 items-center gap-1.5 whitespace-nowrap text-[13px] leading-5 text-primary">
      <span data-ask-working-mark="true" className="inline-flex shrink-0"><EnergyMark view={ASK_WORKING_ENERGY} /></span>
      <span className="relative min-w-0 truncate" title={line}><span ref={sentence}>{line}</span></span>
      {seconds === null ? null : <span data-ask-working-clock="true" aria-hidden="true" className="numeric shrink-0 text-secondary">{`·\u00a0${askWorkingElapsed(seconds)}`}</span>}
    </p>
    {action ? <span className="flex shrink-0 items-center gap-x-3">{action}</span> : null}
    <AskWorkingSteps line={line} />
  </div>;
}

/** A request that ended without a draft, said where the working line stood. Its words are announced by the live region, so this copy is hidden from screen readers. */
function AskOutcome({ line, action, reveal }: Readonly<{ line: string; action: ReactNode; reveal: boolean }>) {
  const { lineRef, rowRef } = useAskSpoken<HTMLSpanElement, HTMLDivElement>(line, reveal);
  // The mark sits in the working mark's seat, outside the sentence's reveal, so the words do not shift when working becomes outcome.
  const retry = useAskOutcomeRetry(line);
  return <div ref={rowRef} data-ask-outcome="true" data-ask-thread-row="outcome" className="grid min-w-0 gap-2 px-1" onClickCapture={retry.onClickCapture}>
    <p aria-hidden="true" className="flex min-w-0 items-start gap-1.5 text-[13px] leading-5 text-primary">
      <AskOutcomeSeat kind={askOutcomeKind(line)} reveal={reveal} phase={retry.phase} onTurned={retry.onTurned} working={<EnergyMark view={ASK_WORKING_ENERGY} />} />
      <span ref={lineRef} className="min-w-0 break-words">{line}</span>
    </p>
    {action}
  </div>;
}

/** A question from Ask, said like its replies, with its answers under it. The live region announces the same words, so this copy is hidden from screen readers. */
function AskQuestion({ question, actions, reveal }: Readonly<{ question: string; actions: ReactNode; reveal: boolean }>) {
  const { lineRef, rowRef } = useAskSpoken<HTMLParagraphElement, HTMLDivElement>(question, reveal);
  return <div ref={rowRef} data-ask-question="true" className="grid min-w-0 gap-2 px-1">
    <p ref={lineRef} aria-hidden="true" className="min-w-0 break-words text-[13px] leading-5 text-primary">{question}</p>
    {actions}
  </div>;
}

/** How long a working line stays before the next one replaces it. */
const ASK_WORKING_LINE_HOLD_MS = 400;
/** A request that answers faster than this never shows a working line: one that came and went would read as a glitch. Edits made on the device answer in under 400 ms. */
const ASK_WORKING_LINE_DELAY_MS = 400;

/**
 * The working line as shown. A run that starts while Ask is open shows it only after `ASK_WORKING_LINE_DELAY_MS`, then each sentence
 * stays at least `ASK_WORKING_LINE_HOLD_MS` before the next, so a fast run shows nothing and a slow one reads as calm
 * steps instead of a flicker. The end of the run is not held: the reply waits for this line to leave.
 */
export function useAskWorkingLine(line: string | null): string | null {
  // Work already running when Ask opens is said at once: only a run started while watching waits to show its line.
  const [shown, setShown] = useState<string | null>(line);
  const since = useRef(line === null ? 0 : performance.now());
  const latest = useRef(line);
  latest.current = line;
  useEffect(() => {
    if (line === shown) return undefined;
    const settle = () => { since.current = performance.now(); setShown(latest.current); };
    const wait = line === null ? 0 : shown === null ? ASK_WORKING_LINE_DELAY_MS : since.current + ASK_WORKING_LINE_HOLD_MS - performance.now();
    if (wait <= 0) { settle(); return undefined; }
    const timer = window.setTimeout(settle, wait);
    return () => window.clearTimeout(timer);
  }, [line, shown]);
  return shown;
}

/**
 * What sits under Ask's refusal so it always has something to click: Point when the request names its object by
 * pointing, the Healing Brush (then the engine, when there is one) for a removal, then the starting points.
 */
export function AskRefusalChips({ point, removal, heal, getCommands, engine, starters }: Readonly<{ point: (() => void) | null; heal: PaletteCommand | null;
  /** A named removal: the engine chip sits under it, so the sentence that offers the engine always has its control, Healing Brush or not. */
  removal: boolean;
  getCommands?: (() => readonly PaletteCommand[]) | undefined; engine: Readonly<{ label: string; open: () => void }> | null; starters: readonly ReactNode[] }>) {
  return <div role="group" aria-label={ASK_COPY.starters} data-ask-refusal-starters="true" className="flex flex-wrap gap-2">
    {point ? <button type="button" className={ASK_CHIP_CLASS} data-ask-refusal-point="true" onClick={point}>{ASK_THREAD_COPY.point}</button> : null}
    {heal ? <button type="button" className={ASK_CHIP_CLASS} data-ask-refusal-tool={heal.id} onClick={() => {
      const live = getCommands?.().find(command => command.id === heal.id) ?? heal;
      if (live.enabled) void live.run();
    }}>{ASK_THREAD_COPY.healingBrush}</button> : null}
    {removal && engine ? <button type="button" className={ASK_CHIP_CLASS} data-ask-refusal-engine="true" onClick={engine.open}>{engine.label}</button> : null}
    {starters}
  </div>;
}

/**
 * FLIP for the bottom-anchored thread: each row's place is measured in the scroll content after every commit and every
 * resize of the thread or its scroll area (the composer growing moves the thread too), and a row that moved plays the
 * move back from where it was seen, so a reply arriving under a request lifts the thread smoothly instead of jumping it.
 * A move that starts while an earlier glide runs starts from where the row is seen, not from its old resting place.
 * Places are taken in scroll-content coordinates, so scrolling alone never animates.
 */
type AskGlidePlace = Readonly<{ place: number; height: number; from: number; glide: Animation | null; clip: Animation | null }>;
function useAskThreadGlide(root: { readonly current: HTMLElement | null }): void {
  const places = useRef(new Map<string, AskGlidePlace>());
  const measure = useRef<() => void>(() => undefined);
  measure.current = () => {
    const element = root.current;
    if (!element) return;
    const rows = element.querySelectorAll<HTMLElement>('[data-ask-row-id], [data-ask-glide]');
    // Every edit to the photo commits here, and reading a place makes the browser lay the page out: with no rows there
    // is none to read. The old places go too, so a row that comes later stands where it is and does not glide.
    if (rows.length === 0) { places.current = new Map(); return; }
    const scroller = element.closest<HTMLElement>('[data-ask-conversation-scroll]');
    const origin = scroller ? scroller.getBoundingClientRect().top - scroller.scrollTop : 0;
    const still = motionStill();
    const next = new Map<string, AskGlidePlace>();
    for (const row of rows) {
      // The engine's rows under a request glide with it, so the request never slides across the result it brought.
      const id = row.dataset.askRowId ?? row.dataset.askGlide!;
      const previous = places.current.get(id);
      // The offset a running glide still adds, so the row's resting place and where it is seen can both be known.
      const progress = previous?.glide?.playState === 'running' ? previous.glide.effect?.getComputedTiming().progress ?? 1 : 1;
      const offset = previous ? previous.from * (1 - progress) : 0;
      const box = row.getBoundingClientRect();
      const place = box.top - origin - offset;
      const seenAt = previous ? previous.place + offset : place;
      if (previous && Math.abs(previous.place - place) < 1) { next.set(id, { ...previous, height: box.height }); continue; }
      if (still || !previous || Math.abs(seenAt - place) < 1 || typeof row.animate !== 'function') {
        next.set(id, { place, height: box.height, from: 0, glide: null, clip: null });
        continue;
      }
      previous.glide?.cancel();
      previous.clip?.cancel();
      const from = seenAt - place;
      const timing = { duration: MOTION_MS.enter, easing: MOTION_EASE.settle };
      const glide = row.animate([{ transform: `translateY(${from.toFixed(1)}px)` }, { transform: 'translateY(0)' }],
        // Added on top of a row's own slide-up entrance, so a new row that also moves does not lose either motion.
        { ...timing, composite: 'add' });
      // A row that opened (grew) in this commit replays from below its resting place, already full height: what hangs
      // past its resting bottom is clipped, so it grows downward in place and never draws over the rows under it.
      const clip = from > 0 && box.height - previous.height >= 1
        ? row.animate([{ clipPath: `inset(0 0 ${from.toFixed(1)}px 0)` }, { clipPath: 'inset(0 0 0 0)' }], timing) : null;
      next.set(id, { place, height: box.height, from, glide, clip });
    }
    places.current = next;
  };
  useLayoutEffect(() => { measure.current(); });
  useEffect(() => {
    const element = root.current;
    const scroller = element?.closest<HTMLElement>('[data-ask-conversation-scroll]');
    if (!element || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => { measure.current(); });
    // The block the thread sits in also holds the notes and tools under it; their changes move the thread too.
    for (const target of new Set([element, element.parentElement, scroller])) if (target) observer.observe(target);
    return () => observer.disconnect();
  }, [root]);
}

/** After Undo: the History button is lit once where it stands (the landing half of `playEnergyDrain`, with no flight). */
function lightAskHistoryOnce(target: Element | null): void {
  const box = target?.getBoundingClientRect();
  if (!box || !(box.width > 0 && box.height > 0)) return;
  const light = document.createElement('span');
  light.className = 'energy-landing';
  light.setAttribute('aria-hidden', 'true');
  const px = (value: number) => `${String(Math.round(value))}px`;
  Object.assign(light.style, { left: px(box.left), top: px(box.top), width: px(box.width), height: px(box.height) });
  const remove = () => { light.remove(); };
  light.addEventListener('animationend', remove);
  light.addEventListener('animationcancel', remove);
  window.setTimeout(remove, 4000);
  document.body.append(light);
}

const ASK_REVEALED_CHIPS = '[data-ask-follow-up], [data-ask-refusal-starters] button, [data-ask-clarification-actions] button';

/**
 * Follow-up chips, the answers under a question and the chips under a refusal arrive one after another (*reveal*, staggered), but only those that
 * were not there on the previous commit: chips on screen when the thread opened, or still there after a re-render, stay
 * still. The next-step row (`AskNextWords`) staggers its own chips and is not touched here.
 */
function useAskChipsReveal(root: { readonly current: HTMLElement | null }): void {
  const seen = useRef<ReadonlySet<Element> | null>(null);
  useLayoutEffect(() => {
    const chips = [...root.current?.querySelectorAll(ASK_REVEALED_CHIPS) ?? []].filter(chip => !chip.closest('[inert]'));
    const before = seen.current;
    seen.current = new Set(chips);
    if (!before) return;
    chips.filter(chip => !before.has(chip)).forEach((chip, index) => {
      // Let go of the end frame once it has played, so the chip's own press scale is not held at `none`.
      const reveal = playMotion(chip, 'reveal', { index });
      // A stand-in `Element.animate` may hand back something that is not an Animation: then there is no end frame to let go.
      if (typeof reveal?.addEventListener === 'function') reveal.addEventListener('finish', () => { reveal.cancel(); });
    });
  });
}

/** Under the person's words: the area and image that really went with them; nothing when only words did. */
function AskTurnInputsLine({ inputsKey }: Readonly<{ inputsKey: number | undefined }>) {
  const line = useAskTurnInputsLine(inputsKey);
  return line === null ? null
    : <p data-ask-turn-inputs="true" className="min-w-0 max-w-[85%] break-words px-1 text-right text-[11px] leading-4 text-muted">{line}</p>;
}

/** Ask's own row between the person's words and the engine's panel: where the request went, and the way to it. */
function AskEngineTurnRoute({ on, reveal }: Readonly<{ on: 'engine' | 'device'; reveal: boolean }>) {
  const show = (button: HTMLButtonElement) => {
    const turn = button.closest('[data-ask-now]')?.querySelector<HTMLElement>('[data-ask-now-turn="engine"]');
    turn?.scrollIntoView?.({ block: 'start', behavior: motionStill() ? 'auto' : 'smooth' });
    turn?.focus({ preventScroll: true });
  };
  return <AskReply line={ASK_ENGINE_TURN_COPY.line[on]} reveal={reveal} action={<button type="button" data-ask-engine-route-link="true"
    className={ASK_CONTROL_CLASS} aria-label={ASK_ENGINE_TURN_COPY.showName[on]} onClick={event => show(event.currentTarget)}>{ASK_ENGINE_TURN_COPY.show}</button>} />;
}

export function AskConversation({ onReviewSavedPhoto, view, messages = [], onWithdrawClause, asked, latestRequestRef, reply = null, replyKind = 'reply', replyDetail = null, replyAction = null, followUps = null, areaSearch = null, showDraftDetails = true, question = null, questionActions = null, working = null, outcome = null, acknowledged = null, onUseRequestAsDraft, onReviewRequestReplacement, unsentEngineTurn = null, requestDraftDisabledReason = null, requestDraftReasonId, onUseWordsAsDraft, wordsDraftDisabledReason = null, nowReply = null, nowTurn = null, onePicture = false, nowBelow = null, waiting = null, rowAction, stepHistory = null, turnRoute = null, photoName = null, onClearEarlier, cleared = null }: AskConversationProps) {
  // After a Keep seen from here, the light leaves the photo for the History button: that is where Undo lives.
  // After an Undo, the History button is lit once, with no flight: nothing on the photo moves for it.
  // Only a change of kind while mounted plays either; reopening Ask on an old receipt does not.
  const previousKind = useRef(replyKind);
  useEffect(() => {
    const history = () => document.querySelector('[data-ask-panel-rail-button="history"]');
    if (replyKind === 'kept' && previousKind.current !== 'kept') {
      const photo = document.getElementById('canvas-workspace')?.getBoundingClientRect();
      if (photo && photo.width > 0) playEnergyDrain({ x: photo.left + photo.width / 2, y: photo.top + photo.height / 2 }, history());
    }
    if (replyKind === 'undone' && previousKind.current !== 'undone') lightAskHistoryOnce(history());
    previousKind.current = replyKind;
  }, [replyKind]);
  // Focus goes to Undo only from the press that cleared: the row coming back later must not take it from the box.
  const clearPressed = useRef(false);
  const clearedShown = cleared !== null;
  useEffect(() => { if (clearedShown) clearPressed.current = false; }, [clearedShown]);
  const threadRef = useRef<HTMLDivElement>(null);
  // A turn keeps its row id when the next request is sent, so the glide carries it from the turn in progress down
  // into the stack and the person sees where it went. Under reduced motion it is simply there.
  useAskThreadGlide(threadRef);
  useAskChipsReveal(threadRef);
  // What stands in the reply's seat instead of Ask's own line: a question, the prompt that waits on the person, or a
  // reply a caller supplies. The working line, the outcome and the reply step aside for it.
  const seatTaken = !!question || waiting !== null || (nowReply !== null && nowReply !== undefined) || (nowTurn !== null && nowTurn !== undefined);
  const engineTurnRow = nowTurn !== null && nowTurn !== undefined ? <li data-ask-now-turn="engine" data-ask-glide="engine-turn" tabIndex={-1} className="focus-ring min-w-0 rounded">{nowTurn}</li> : null;
  // The working line hands off to the reply in place: for one swap it stays over its place, fading, while the reply
  // or outcome is said underneath. Not under reduced motion or without Web Animations (nothing would fade).
  const workingNow = working && !seatTaken ? working : null;
  const lastWorking = useRef(workingNow);
  if (workingNow) lastWorking.current = workingNow;
  const workingTop = useRef(0);
  const workingPresence = usePresence(workingNow !== null, MOTION_MS.swap);
  const workingLeaving = workingPresence.leaving && !seatTaken && lastWorking.current !== null && !motionStill()
    && typeof HTMLElement !== 'undefined' && typeof HTMLElement.prototype.animate === 'function';
  useLayoutEffect(() => {
    const row = workingNow ? threadRef.current?.querySelector<HTMLElement>('[data-ask-working]:not([inert])') : null;
    if (row) workingTop.current = row.offsetTop;
  });
  // A reply, question or outcome already on screen when the thread opened is shown at once; later ones are said.
  const spoken0 = useRef({ reply, question, waiting: waiting?.sentence ?? null, outcome: outcome?.line ?? null });
  // Rows on screen when the thread opened stay still; rows added after slide up into place.
  const mountedRows = useRef<ReadonlySet<string> | null>(null);
  mountedRows.current ??= new Set([...messages.map(message => message.id), ...(acknowledged ? [acknowledged.id] : [])]);
  const projects = useLibraryStore(state => state.projects);
  const photoNames = new Map(projects.flatMap(project => project.documents.map(ref => [ref.id, ref.title] as const)));
  // Unmet clauses belong to the live unkept draft only and clear on Keep, Discard, and photo switch.
  const latestMessage = [...messages].reverse().find(message => message.role === 'user');
  // A Keep leaves its graph as `currentDraft` with the photo showing the document; a later request moves publication
  // off `committed` without a new draft, so open parts are listed only while the photo presents a draft.
  const draftPresented = view.presentation !== 'live-document';
  const unmet = showDraftDetails && draftPresented && (latestMessage?.replyDrafted !== false || view.decision?.kind === 'partial' && view.reply?.kind === 'draft') && view.reply?.kind !== 'hint' && view.currentDraft !== null && view.publication !== 'committed' ? askUnmetClauses(view, messages).filter(({ wording }) => !asked?.includes(wording)) : [];
  const context = view.inputContext;
  const withdrawable = onWithdrawClause !== undefined && context !== null;
  const listed: readonly AskTurnMessage[] = acknowledged && !messages.some(message => message.id === acknowledged.id) ? [...messages, { id: acknowledged.id, role: 'user', text: acknowledged.text }] : messages;
  let latestRequestAt = -1;
  listed.forEach((message, index) => { if (message.role === 'user') latestRequestAt = index; });
  const latestRequestWords = latestRequestAt >= 0 ? listed[latestRequestAt]!.text : null;
  const latestRequestId = latestRequestAt >= 0 ? listed[latestRequestAt]!.id : null;
  // While the engine's panel holds the reply's seat, the row above it says the request went there. Once the panel closes
  // the turn's own reply says so in the usual place.
  const engineRoute = engineTurnRow !== null && !onePicture && latestRequestId === latestMessage?.id && listed[listed.length - 1]?.id === latestRequestId ? latestMessage?.engine ?? null : null;
  const latestDiscarded = latestRequestAt >= 0 && listed[latestRequestAt]!.discarded === true;
  const hasLaterOutcome = listed.length > 0 && listed[listed.length - 1]!.id !== latestRequestId;
  // The record: every turn before the latest request, one line each. The turn in progress: the latest request and
  // whatever followed it, in full. A thread with no request yet has no record. Turns read back from storage are all
  // record: nothing of theirs is still going on, so a reopened thread is its rows and the box.
  const restoredCount = listed.filter(isAskRestoredTurn).length;
  const settledCount = Math.max(latestRequestAt, restoredCount, 0);
  const settled = listed.slice(0, settledCount);
  const inProgress = listed.slice(settledCount);
  const latestInRecord = latestRequestAt >= 0 && latestRequestAt < settledCount;
  // An earlier request Ask refused is still open on the next draft, so Not Done lists it with its reason and its
  // Withdraw. While it does, the record leaves out that request's own row; the row is back once the list lets it go.
  const openWords = new Set(unmet.map(clause => askOpenWords(clause.wording)));
  const stackTurns = openWords.size === 0 ? settled : settled.filter(message => !(message.role === 'user' && message.replyDrafted === false
    && !message.discarded && !message.photoIds?.length && !message.savedPhotos?.length && openWords.has(askOpenWords(message.text))));
  let requestOrdinal = 0;
  const ordinals = new Map<string, number>();
  for (const message of listed) {
    if (message.role !== 'user') continue;
    requestOrdinal = message.requestOrdinal ?? requestOrdinal + 1;
    ordinals.set(message.id, requestOrdinal);
  }
  // What the project chose before for photos held like this one: read only once Ask has replied in this thread.
  const askReplied = reply !== null || messages.some(message => message.role === 'assistant' || !!message.reply);
  const earlierLine = useAskProjectEarlierChoices(askReplied);
  // A kept turn says Kept only while its Keep stands in History; one undone without its draft coming back does not.
  const keepStanding = useAskRestoredKeeps(useAskKeepStanding(), messages);
  /** The photos a turn touched and the versions it saved, for the turn in progress and for an opened step row. */
  const turnDetails = (message: AskMessage): ReactNode => <>
    {message.photoIds?.length ? <details className="group/details text-[11px] text-secondary"><AskDetailsSummary>{ASK_PROJECT_COPY.affected(message.photoIds.length)}</AskDetailsSummary><ul>{message.photoIds.map(id => <li key={id}>{photoNames.get(id) ?? ASK_PROJECT_COPY.photoUnavailable}</li>)}</ul></details> : null}
    {message.savedPhotos?.length && onReviewSavedPhoto ? <details className="group/details text-[11px] text-secondary">
      <AskDetailsSummary>{ASK_SET_REVIEW_COPY.savedPhotos(message.savedPhotos.length)}</AskDetailsSummary>
      <p>{ASK_SET_REVIEW_COPY.savedPhotosMeaning}</p>
      <ul className="grid gap-1">{message.savedPhotos.map(photo => {
        const ref = projects.find(project => project.id === photo.projectId)?.documents.find(ref => ref.id === photo.photoId);
        return <li key={`${photo.projectId}:${photo.photoId}`}><button type="button" className={ASK_CONTROL_CLASS}
          disabled={ref?.source.kind !== 'snapshot'} onClick={() => onReviewSavedPhoto(photo)}>
          {ref ? ASK_SET_REVIEW_COPY.savedPhotoVersions(ref.title) : ASK_SET_REVIEW_COPY.savedPhotoUnavailable}</button></li>;
      })}</ul>
    </details> : null}
  </>;
  const reuse = onReviewRequestReplacement ?? onUseRequestAsDraft;
  // Offer Ask Again and Copy on the latest user turn once it has settled; active drafts already show refine/discard controls.
  const latestIsActiveDraft = Boolean(latestMessage?.unkept)
    || (draftPresented && view.currentDraft !== null && view.publication !== 'committed'
      && outcome === null && !latestMessage?.discarded && latestMessage?.replyDrafted !== false);
  const latestInFlight = working !== null
    || seatTaken
    || (acknowledged !== null && acknowledged.id === latestRequestId)
    || (view.execution !== 'idle' && view.execution !== 'stopped' && view.execution !== 'paused' && view.execution !== 'awaiting-choice')
    || view.publication === 'committing'
    || view.publication === 'preparing-review';
  const latestHasSettlement = latestMessage !== undefined && (
    latestMessage.reply !== undefined
    || latestMessage.discarded === true
    || outcome !== null
    || reply !== null
    || hasLaterOutcome
    || isAskRestoredTurn(latestMessage)
    || view.publication === 'committed'
  );
  const latestSettled = latestRequestId !== null && !latestInFlight && !latestIsActiveDraft && latestHasSettlement;
  const canCopy = canCopyAskTurn();
  // E1-3: the thread reads top to bottom, oldest to newest; the frame anchors it to the bottom of the scroll area so
  // the turn in progress sits directly above the composer.
  return <div ref={threadRef} data-ask-conversation="true" className="relative grid min-w-0 grid-cols-1 gap-3 text-[13px] leading-5 text-primary">
    {/* Before a first request this renders nothing: the first screen is the box, and the primer
        (including that nothing changes until Keep) lives in Ask's More Options disclosure. */}
    {cleared ? <AskClearedRow line={cleared.line} focusUndo={clearPressed.current} onUndo={cleared.onUndo} /> : null}
    <AskStepStack turns={stackTurns} photoName={photoName} latestRef={latestInRecord ? latestRequestRef : undefined}
      onClear={onClearEarlier ? ids => { clearPressed.current = true; onClearEarlier(ids); } : undefined} keeps={keepStanding} rowAction={turn => rowAction?.(turn) ?? (turn.role === 'assistant' ? <AskSetKeepAllUndoAction messageId={turn.id} /> : null)} history={stepHistory} details={turnDetails} next={inProgress.find(message => message.role === 'user') ?? null}
      again={reuse ? { onAgain: reuse, review: onReviewRequestReplacement !== undefined, disabledReason: requestDraftDisabledReason, reasonId: requestDraftReasonId } : null} />
    {/* The turn in progress: the person's words, whole, then Ask's reply under them. The request's number stays the
        item's name for assistive technology and Latest Request. */}
    {inProgress.length || engineTurnRow ? <ol data-ask-now="true" className="grid min-w-0 grid-cols-1 gap-2">{inProgress.map(message => {
      const ordinal = ordinals.get(message.id) ?? null;
      const fate = askTurnFate(message, keepStanding);
      const unsent = message.id === latestRequestId && working === null && !seatTaken && unsentEngineTurn?.messageId === message.id ? unsentEngineTurn : null;
      const showLatestActions = unsent !== null || message.id === latestRequestId && latestSettled && (reuse !== undefined || canCopy);
      return <li key={message.id} data-ask-row-id={message.id} tabIndex={ordinal !== null ? -1 : undefined}
      ref={message.id === latestRequestId ? latestRequestRef : undefined}
      aria-label={ordinal !== null ? askRequestLabel(ordinal) : undefined}
      data-ask-request={ordinal !== null ? 'true' : undefined}
      className={`${ordinal !== null ? 'group focus-ring grid min-w-0 justify-items-end gap-1 rounded' : 'focus-ring min-w-0 px-1 text-secondary'}${mountedRows.current?.has(message.id) ? '' : ' animate-slide-up-fade'}`}>
      {ordinal === null ? <p className="sr-only text-[11px] font-medium text-secondary">{ASK_COPY.assistant}</p> : null}
      {/* A request picked from a chip is drawn as that chip; only typed words look typed. */}
      {ordinal === null ? <div className="flex min-w-0 items-baseline justify-between gap-2"><p className="min-w-0 flex-1 whitespace-pre-wrap break-words">{message.text}</p><AskSetKeepAllUndoAction messageId={message.id} /></div>
        : message.via === 'picked' ? <p data-ask-turn-pill="true" className="ml-auto inline-flex min-h-6 w-fit min-w-0 max-w-[85%] items-center gap-1.5 rounded-full bg-button-fill px-2.5 py-0.5 text-[12px] font-medium leading-5 text-primary">
          <AskGlyph name="spark" size={12} className="shrink-0" /><span className="min-w-0 break-words">{askTurnWords(message)}</span></p>
        : <p data-ask-turn-bubble="true" className={`${ASK_REQUEST_BUBBLE_CLASS} whitespace-pre-wrap break-words`}>{message.text}</p>}
      {ordinal === null ? null : <AskTurnInputsLine inputsKey={message.inputsKey} />}
      {/* Ask Again and Copy keep their height but show only on hover or focus, so the kept line is the first thing read.
          They stay in view once a Send card closed unsent: Ask Again is then the way back to it. */}
      {showLatestActions ? <div data-ask-latest-actions="true" className={`flex min-w-0 flex-wrap items-center justify-end gap-x-2${unsent ? '' : ' opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'}`}>
        {unsent ? <AskTurnAgain messageId={message.id} onUseRequestAsDraft={unsent.onReopen} />
          : reuse && !outcome?.retry ? <AskTurnAgain messageId={message.id} onUseRequestAsDraft={reuse} label={onReviewRequestReplacement !== undefined ? ASK_STEP_COPY.askAgainReview : undefined}
          disabledReason={requestDraftDisabledReason} reasonId={requestDraftReasonId} /> : null}
        {canCopy ? <AskTurnCopy text={message.text} /> : null}
      </div> : null}
      {turnDetails(message)}
      {/* Once something followed the request, its reply is Ask's words under it, whole, at the left. */}
      {/* The latest discarded request carries its Bring Back (`nowBelow`) at the right edge of this same line. */}
      {message.discarded ? <div data-ask-turn-fate="discarded" className="flex min-w-0 items-center gap-1 justify-self-stretch">
          <AskTurnMark fate="discarded" /><p className="min-w-0 flex-1 px-1 text-[11px] leading-5 text-muted">{ASK_STEP_COPY.state['not-kept']}</p>
          {message.id === latestRequestId && !waiting ? nowBelow : null}</div>
        : hasLaterOutcome && message.reply ? <div data-ask-turn-fate={fate ?? undefined} className="flex min-w-0 items-start gap-1 justify-self-stretch">
          {fate ? <AskTurnMark fate={fate} /> : null}
          <p className={`min-w-0 flex-1 whitespace-pre-wrap break-words px-1 text-left text-[13px] leading-5 ${fate === 'kept' ? 'text-primary' : 'text-secondary'}`}>{formatAskReplySentence(message.reply) ?? message.reply}</p></div> : null}
    </li>; })}{engineRoute && latestRequestId ? <li data-ask-engine-route={engineRoute.on} data-ask-glide="engine-route" className="min-w-0"><AskEngineTurnRoute on={engineRoute.on} reveal={!mountedRows.current.has(latestRequestId)} /></li> : null}{engineTurnRow}</ol> : view.brief ? <p className={`${ASK_REQUEST_BUBBLE_CLASS} whitespace-pre-wrap break-words`}>{view.brief.originalText}</p> : null}
    {question ? <AskQuestion question={question} actions={questionActions} reveal={question !== spoken0.current.question} />
      : waiting ? <AskWaitingRow sentence={waiting.sentence} onCancel={waiting.onCancel} reveal={waiting.sentence !== spoken0.current.waiting} />
      : nowReply !== null && nowReply !== undefined ? <div data-ask-now-reply="true" data-ask-thread-row="reply" className="grid min-w-0 gap-2 px-1">{nowReply}</div> : null}
    {/* Keep beside Ask's line stays put (disabled while the work runs) so the row does not jump when the work ends. */}
    {workingNow ? <AskWorking line={workingNow.line} action={replyAction ? <>{workingNow.action}{replyAction}</> : workingNow.action} />
      : workingLeaving ? <AskWorking line={lastWorking.current!.line} action={lastWorking.current!.action} leaving={{ top: workingTop.current }} /> : null}
    {working || seatTaken ? null
      : outcome ? <AskOutcome line={outcome.line} action={outcome.action} reveal={outcome.line !== spoken0.current.outcome} />
      : messages.length || view.brief ? <AskReply line={hasLaterOutcome || latestInRecord && replyKind !== 'kept' && replyKind !== 'undone' || messages.find(message => message.id === latestRequestId)?.discarded ? null : reply} kind={replyKind} detail={replyDetail} action={replyAction} reveal={reply !== spoken0.current.reply} /> : null}
    {turnRoute && turnRoute.requestId === latestRequestId && nowTurn == null && nowReply == null
      ? <p key={turnRoute.requestId} data-ask-turn-route="true" className="min-w-0 break-words px-1 text-[11px] leading-4 text-secondary animate-fade-in motion-reduce:animate-none">{turnRoute.line}</p> : null}
    {askReplied && !working && !question ? <AskProjectEarlierLine line={earlierLine} /> : null}
    {waiting || latestDiscarded ? null : nowBelow}
    <AskChangeList withdrawEnabled={view.actions['withdraw-clause'].enabled}
      onAnswer={onUseWordsAsDraft} answerDisabledReason={wordsDraftDisabledReason} open={unmet.map(clause => ({ id: clause.clauseId, wording: clause.wording, note: clause.support === 'guided' && view.currentDraft && (clause.operation?.kind === 'frame-subject' || clause.operation?.kind === 'floor-shadow')
        ? CREATIVE_ASSIGNMENT_REPLY_COPY_V1.productEditNext(productEditNeedsFlatPhotoV1(view.currentDraft.graph, view.photoNeedsFlattening)) : ASK_SUPPORT_COPY[clause.support],
        earlier: latestRequestWords !== null && wordingsOfLatest([clause.wording], latestRequestWords).length === 0,
        onWithdraw: withdrawable && askWithdrawableClause(clause) ? () => { onWithdrawClause({ type: 'withdraw-clause', clauseId: clause.clauseId, context }); } : null }))} />
    {waiting ? null : followUps}{areaSearch}
    {/* Here before its words are, so they are heard: focus goes to the box, past the button they name. */}
    <p aria-live="polite" data-ask-unsent-status="true" className="sr-only">{unsentEngineTurn && unsentEngineTurn.messageId === latestRequestId && working === null && !seatTaken ? ASK_STEP_COPY.askAgainCard : null}</p>
  </div>;
}

export interface AskRequestOptionsProps {
  readonly view: CreativeAssignmentViewV1;
  readonly messages?: readonly AskMessage[];
  readonly onUseRequestAsDraft?: (messageId: string, owner: HTMLButtonElement) => void;
  readonly onReviewRequestReplacement?: (messageId: string, owner: HTMLButtonElement) => void;
  readonly requestDraftDisabledReason?: string | null;
  readonly requestDraftReasonId?: string;
}

/**
 * MAGIC1 A1 — the per-request tools, inside More Options: reuse an earlier request as a draft (or review replacing
 * unsent words with it), and What I Understood. The same controls, names and guards the conversation carried before.
 */
export function AskRequestOptions({ view, messages = [], onUseRequestAsDraft, onReviewRequestReplacement,
  requestDraftDisabledReason = null, requestDraftReasonId }: AskRequestOptionsProps) {
  const understoodId = useId();
  const [understoodOpen, setUnderstoodOpen] = useState(false);
  let requestOrdinal = 0;
  const requests = messages.flatMap(message => {
    if (message.role !== 'user') return [];
    const ordinal = message.requestOrdinal ?? ++requestOrdinal;
    requestOrdinal = ordinal;
    return [{ message, ordinal }];
  });
  const reuse = requests.length > 0 && (onReviewRequestReplacement || onUseRequestAsDraft);
  if (!reuse && !view.brief?.clauses.length) return null;
  return <div data-ask-request-options="true" className="grid gap-1 text-[12px] leading-5 text-primary">
    {reuse && (onReviewRequestReplacement || requestDraftDisabledReason) ? <p id={requestDraftReasonId} className="text-[12px] text-secondary">
      {requestDraftDisabledReason ?? ASK_COPY.reviewReplacementMeaning}</p> : null}
    {reuse ? <ul className="grid grid-cols-[minmax(0,1fr)] gap-1">{requests.map(({ message, ordinal }) => <li key={message.id} className="flex items-center gap-2 px-2">
      <p className="min-w-0 flex-1 truncate text-secondary">{`“${message.text}”`}</p>
      {onReviewRequestReplacement
      ? <button type="button" className={`${ASK_CONTROL_CLASS} shrink-0`}
        aria-label={askReviewRequestReplacementLabel(ordinal)} disabled={requestDraftDisabledReason !== null}
        aria-describedby={requestDraftReasonId}
        onClick={event => onReviewRequestReplacement(message.id, event.currentTarget)}>{ASK_COPY.reviewReplacement}</button>
      : onUseRequestAsDraft ? <button type="button" className={`${ASK_CONTROL_CLASS} shrink-0`}
        aria-label={askUseRequestLabel(ordinal)} disabled={requestDraftDisabledReason !== null}
        aria-describedby={requestDraftDisabledReason !== null ? requestDraftReasonId : undefined}
        onClick={event => onUseRequestAsDraft(message.id, event.currentTarget)}>{ASK_COPY.useAsDraft}</button> : null}</li>)}</ul> : null}
    {/* A disclosure button, not a nested <details>: More Options is itself the one <details> Ask has. */}
    {view.brief?.clauses.length ? <div className="grid gap-1">
      <button type="button" aria-expanded={understoodOpen} aria-controls={understoodId} onClick={() => setUnderstoodOpen(open => !open)}
        className={ASK_MENU_ROW_CLASS}>{ASK_COPY.interpretation}</button>
      <ul id={understoodId} hidden={!understoodOpen} className={`${understoodOpen ? 'grid' : 'hidden'} gap-2 rounded bg-panel-raised p-3`}>{view.brief.clauses.map(clause => <li key={clause.clauseId}>
        <p className="break-words">{clause.wording}</p><p className="text-[11px] text-secondary">{ASK_SUPPORT_COPY[clause.support]}</p>
      </li>)}</ul>
    </div> : null}
  </div>;
}
