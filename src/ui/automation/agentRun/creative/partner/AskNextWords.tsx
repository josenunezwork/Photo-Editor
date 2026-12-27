import { useLayoutEffect, useRef } from 'react';
import { REDUCED_MOTION_QUERY } from '@/ui/hooks/usePrefersReducedMotion';
import { AskGlyph } from '@/ui/primitives/askGlyphs';
import { AskReturnArrow } from './AskProjectArrival';
import { BUTTON_FILL } from '@/ui/primitives/buttonStyles';
import { ASK_COPY, ASK_PRIMARY_CLASS } from './askCopy';
import { ASK_CHIP_CLASS, ASK_QUIET_ACTION_CLASS } from './askConversationStyle';
import { askKeptStep, type AskKeptControl, type AskKeptOffer, type AskKeptOffers } from './askKeptStep';
import { askNextWords } from './askNextWordsChoice';
import { ASK_NEXT_WORDS_COPY } from './askNextWordsCopy';
import type { AskSuggestionStack } from './askSuggestionFilter';
import { MOTION_EASE, MOTION_MS } from '@/ui/primitives/motion';

const MO = { swap: MOTION_MS.swap, stagger: MOTION_MS.stagger, staggerSteps: 5, rise: 4, easeOut: MOTION_EASE.out } as const;

/** Export as the row's one filled chip: the chip's box (24 px, round, 12 px) with Ask's coral fill. */
const ASK_FILLED_CHIP_CLASS = `btn focus-ring inline-flex h-6 items-center justify-center rounded-full border px-2.5 text-[12px] font-medium transition-colors duration-150 mo-press ease-pro [@media(pointer:coarse)]:min-h-11 ${BUTTON_FILL.ask}`;

const NO_OFFERS: AskKeptOffers = Object.freeze({});

/** Maximum edit suggestion chips in the single Next row after Keep: one, so the two that finish the job lead. */
export const ASK_KEPT_NEXT_EDIT_LIMIT = 1;

/**
 * The turn that showed "Kept in this tab." this page load, or null before the first one. Module scope, not state, so the
 * sentence appears once per session across remounts and Ask sessions; storing it would add a saved key, so it stays in memory.
 */
let keptInTabTurn: string | null = null;

/** Tests only: forget which turn showed the kept-in-this-tab sentence. */
export function resetAskKeptInTabNoteForTests(): void {
  keptInTabTurn = null;
}

export type AskNextWordsProps = Readonly<{
  /** The turn these steps answer. The entrance plays when it changes, never on an ordinary re-render. */
  turnId: string;
  /** The newest result's graph; its kinds of change choose the steps (`askNextWords`). */
  graph: Parameters<typeof askNextWords>[0]['graph'];
  /** Thread history (kept, draft, discarded, refused) used to drop repeated or turned-down steps. */
  stack?: AskSuggestionStack | null;
  /** A discarded turn's words: the row offers Try Again and Edit Words instead. */
  discardedWords?: string | null;
  /** What else a vague request ("fix this") may have meant on this photo. After Keep the row has none: the photo has changed. */
  readings?: Parameters<typeof askNextWords>[0]['readings'];
  /** At most this many edit chips (after Keep, capped at `ASK_KEPT_NEXT_EDIT_LIMIT`). */
  limit?: number;
  /**
   * "kept" renders the single Next row; "discarded" offers retry or filtered alternatives; "answered" offers only
   * `readings`, under the answer to a vague request, its open draft included; "draft" renders nothing.
   */
  moment: 'draft' | 'kept' | 'discarded' | 'answered';
  disabled: boolean;
  describedBy?: string;
  onSend: (text: string) => void;
  onEdit: (text: string) => void;
  /** Optional handler for "Same on other photos…" in the kept Next row; omitted hides the chip. */
  onSameOnOtherPhotos?: () => void;
  /** Optional handler for "Export…" in the kept Next row; omitted hides the chip. */
  onExport?: () => void;
  /** True while Export is unavailable; keeps the chip focusable with `aria-disabled` instead of native `disabled`. */
  exportDisabled?: boolean;
  /** True when the kept result is a transparent cutout whose Export opens on PNG. */
  exportsPng?: boolean;
  /** True on a project photo: Export keeps the quiet chip so the save row's button is the one filled step. */
  exportQuiet?: boolean;
  /** What the project's save line and next step handed to this row (`askKeptStep`); after Keep the row draws them. */
  offers?: AskKeptOffers;
  /** Where the kept turn ran ("On this device · nothing sent"): it leads the row's one quiet line, and is said even with no row. */
  routeLine?: string | null;
}>;

/**
 * Next steps after Keep or Discard: after Keep one row holds `Export…` (filled unless `exportQuiet`), then either
 * `Apply to Other Photos…` or at most one filtered edit chip, so the row fits one line at 360 px. An unkept draft gets only
 * a vague request's other readings, because corrections live on the photo.
 */
export function AskNextWords({
  turnId,
  graph,
  stack = null,
  discardedWords = null,
  readings,
  limit,
  moment,
  disabled,
  describedBy,
  onSend,
  onEdit,
  onSameOnOtherPhotos,
  onExport,
  exportDisabled = false,
  exportsPng = false,
  exportQuiet = false,
  offers = NO_OFFERS,
  routeLine = null,
}: AskNextWordsProps) {
  const kept = moment === 'kept';
  const discarded = moment === 'discarded';
  const editLimit = kept
    ? Math.min(limit ?? ASK_KEPT_NEXT_EDIT_LIMIT, ASK_KEPT_NEXT_EDIT_LIMIT)
    : limit;
  // After Keep a project's handed offers lead: one filled control, at most one quiet one, one sentence (askKeptStep).
  // A run with nothing to repeat keeps today's row (Export, Same on Other Photos, the edit chip), its sentence and way back.
  const project = kept && Boolean(offers.save || offers.run?.repeat);
  const runOnly = kept && !project ? offers.run ?? null : null;
  const step = project ? askKeptStep({ offers, exportOffered: Boolean(onExport), applyOffered: false, editOffered: false }) : null;
  const drawn = (kind: AskKeptControl['kind']) => step === null || step.primary?.kind === kind || step.secondary?.kind === kind;
  const showSameOnOtherPhotos = kept && Boolean(onSameOnOtherPhotos) && step === null;
  const chips = moment === 'draft' || showSameOnOtherPhotos || step !== null
    ? []
    : askNextWords({
      graph,
      kept,
      discarded,
      discardedWords: discarded ? discardedWords : null,
      readings,
      stack,
      limit: editLimit,
    });
  const showExport = kept && Boolean(onExport) && drawn('export');
  const hasKeptItems = chips.length > 0 || showSameOnOtherPhotos || showExport || step !== null || runOnly !== null;
  const hasContent = moment !== 'draft' && hasKeptItems;
  // A photo with no project keeps only in this tab: say so once, above the row whose Export saves the file.
  const keptInTabNote = showExport && !exportQuiet && step === null && runOnly === null
    && (keptInTabTurn === null || keptInTabTurn === turnId);
  useLayoutEffect(() => {
    if (keptInTabNote && keptInTabTurn === null) keptInTabTurn = turnId;
  }, [keptInTabNote, turnId]);

  const row = useRef<HTMLDivElement | null>(null);
  const playedFor = useRef<string | null>(null);
  const playKey = `${turnId}:${moment}`;
  useLayoutEffect(() => {
    if (!hasContent || playedFor.current === playKey) return;
    const buttons = row.current ? [...row.current.querySelectorAll<HTMLElement>('[data-ask-next-word], [data-ask-next-action]')] : [];
    if (buttons.length === 0) return;
    playedFor.current = playKey;
    // Reduced motion and a hidden tab get the end state: the chips are simply there.
    if (typeof document !== 'undefined' && document.hidden) return;
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION_QUERY).matches) return;
    buttons.forEach((button, index) => {
      if (typeof button.animate !== 'function') return;
      button.animate([
        { opacity: 0, transform: `translateY(${MO.rise}px)` },
        { opacity: 1, transform: 'translateY(0)' },
      ], { duration: MO.swap, delay: Math.min(index, MO.staggerSteps - 1) * MO.stagger, easing: MO.easeOut, fill: 'backwards' });
    });
  }, [hasContent, playKey]);

  // After Keep one quiet line stands above the row: where the turn ran, then what became of the kept edit.
  const quietNote = (note: string | null, kind: 'data-ask-kept-in-tab' | 'data-ask-kept-step-note', inset: string) => note === null && routeLine === null ? null
    : <p {...(note === null ? {} : { [kind]: 'true' })} className={`${inset}min-w-0 break-words text-[11px] leading-4 text-muted`}>
      {routeLine === null ? note : <><span data-ask-turn-route="true" className="text-secondary">{routeLine}</span>{note === null ? null : ` · ${note}`}</>}</p>;
  if (!hasContent) return quietNote(null, 'data-ask-kept-step-note', 'px-1 ');
  const offerButton = (control: AskKeptControl | null, filled: boolean) => control && 'offer' in control ? <button type="button" key={control.kind}
    className={`${filled ? ASK_PRIMARY_CLASS : ASK_QUIET_ACTION_CLASS} w-fit`} data-ask-next-action={control.kind} data-ask-kept-step={filled ? 'primary' : 'secondary'}
    aria-disabled={control.offer.busy || undefined} aria-label={control.offer.ariaLabel} title={control.offer.title} {...control.offer.data}
    onClick={control.offer.onPress}>{control.offer.label}</button> : null;
  // Export is filled only where it leads: alone after Keep, or as the step's primary.
  const exportFilled = step ? step.primary?.kind === 'export' : !exportQuiet;
  const exportButton = showExport ? <button type="button" key="export"
      className={exportFilled ? ASK_FILLED_CHIP_CLASS : step ? ASK_QUIET_ACTION_CLASS : ASK_CHIP_CLASS}
      data-ask-next-action="export" data-ask-export="true" data-ask-export-png={exportsPng ? 'true' : undefined}
      aria-disabled={exportDisabled || undefined}
      onClick={() => { if (!exportDisabled) onExport?.(); }}>
      {exportsPng ? ASK_NEXT_WORDS_COPY.exportPng : ASK_NEXT_WORDS_COPY.exportPhoto}
    </button> : null;
  const backLine = (back: AskKeptOffer) => <div className="flex w-full">
    <button type="button" className={`${ASK_QUIET_ACTION_CLASS} ml-auto gap-1`} data-ask-kept-back="true" onClick={back.onPress}>
      <AskReturnArrow size={14} />{back.label}
    </button>
  </div>;
  if (step) {
    const back = offers.run?.back;
    return <div ref={row} data-ask-kept-step-row="true" className="grid min-w-0 gap-1 px-1">
      {quietNote(step.note, 'data-ask-kept-step-note', '')}
      <div role="group" aria-label={ASK_NEXT_WORDS_COPY.group} data-ask-next-words={moment} className="flex flex-wrap items-center gap-2">
        {step.primary?.kind === 'export' ? exportButton : offerButton(step.primary, true)}
        {step.secondary?.kind === 'export' ? exportButton : offerButton(step.secondary, false)}
      </div>
      {back ? backLine(back) : null}
    </div>;
  }
  const nextRow = <div ref={runOnly ? undefined : row} role="group" aria-label={ASK_NEXT_WORDS_COPY.group} data-ask-next-words={moment} className="flex flex-wrap items-center gap-2 px-1">
    {exportButton}
    {showSameOnOtherPhotos ? <button type="button" className={ASK_CHIP_CLASS}
      data-ask-next-action="same-on-other-photos" data-ask-apply-to-others="true"
      onClick={onSameOnOtherPhotos}>
      {ASK_NEXT_WORDS_COPY.sameOnOtherPhotos}
    </button> : null}
    {chips.map(chip => <button type="button" key={chip.id} className={`${ASK_CHIP_CLASS} gap-1.5`} data-ask-next-word={chip.id}
      disabled={chip.id === 'edit-words' ? false : disabled} aria-describedby={chip.id === 'edit-words' ? undefined : describedBy}
      onClick={() => (chip.id === 'edit-words' ? onEdit : onSend)(chip.text)}>
      {/* No drawing, no seat: a dot is Ask's mark for a question, never a bullet. */}
      {chip.glyph ? <span aria-hidden="true" data-ask-next-glyph={chip.glyph} className="inline-flex size-3 shrink-0 items-center justify-center"><AskGlyph name={chip.glyph} size={12} /></span> : null}
      {chip.label}
    </button>)}
  </div>;
  if (!runOnly) return keptInTabNote || routeLine !== null ? <div className="grid min-w-0 gap-1">
    {quietNote(keptInTabNote ? routeLine === null ? ASK_COPY.keptInThisTab : ASK_NEXT_WORDS_COPY.keptInThisTabShort : null, 'data-ask-kept-in-tab', 'px-1 ')}
    {nextRow}
  </div> : nextRow;
  return <div ref={row} data-ask-kept-step-row="true" className="grid min-w-0 gap-1">
    {quietNote(runOnly.sentence, 'data-ask-kept-step-note', 'px-1 ')}
    {chips.length > 0 || showSameOnOtherPhotos || showExport ? nextRow : null}
    <div className="px-1">{backLine(runOnly.back)}</div>
  </div>;
}
