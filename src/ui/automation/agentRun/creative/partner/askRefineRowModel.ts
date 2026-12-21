import { ASK_REFINE_ROW_COPY as COPY } from './askRefineRowCopy';

/** Hard ceiling for the refine row: up to two result-specific chips plus the four standing ones. */
export const ASK_REFINE_MAX_CHIPS = 6;
export const ASK_REFINE_MAX_SPECIFIC_CHIPS = 2;
/** Quarter-step reported to the strength slider when Less or More is clicked on a scalable device draft. */
export const ASK_REFINE_NUDGE_STEP = 0.25;

/** Engine correction reasons kept in the refine row; Too strong, Too subtle and Changed too much are dropped. */
export type AskRefineReasonId = 'edges' | 'colour';

/** The image engine's own doubt on the current result, offered first and filled in Ask's hue. */
export interface AskRefineDoubt {
  readonly note: string;
  /** Optional fuller action label carried in the button's accessible name. */
  readonly label?: string;
  /** Total repairable doubts when more than one exists. */
  readonly count?: number;
  readonly disabled?: boolean;
  readonly paid?: boolean;
}

/** A not-done part passed in as plain data (compatible with `generalImageResultLine`'s `chips`). */
export interface AskRefineNotDoneChip {
  readonly id?: string;
  readonly label?: string;
  readonly text: string;
  readonly paid?: boolean;
}

/** Pure input describing the unkept result currently on the photo. */
export interface AskRefineRowView {
  readonly kind: 'device' | 'engine';
  /** True when the photo already carries a mark, so "Only here" applies immediately. */
  readonly hasMark?: boolean;
  /** True on a device draft whose strength slider agrees with Less/More via a quarter-step nudge. */
  readonly scalable?: boolean;
  /** True when the result bar under the row holds its own amount control; Less and More are then left out. */
  readonly amountOnBar?: boolean;
  /** True on a subject-and-background device draft; puts "Wrong subject? Click it" first. */
  readonly subjectBackground?: boolean;
  /** Engine result doubt, shown first and filled in Ask's hue. */
  readonly doubt?: AskRefineDoubt | null;
  /** Open parts from the result line, each offered as "Try: {part}". */
  readonly notDoneParts?: readonly AskRefineNotDoneChip[] | null;
  /** Applicable correction reasons (`'edges'`, `'colour'`); retired reason ids are ignored. */
  readonly reasons?: readonly string[] | null;
  /** True when a correction or new try on this engine result may spend on the paid image service. */
  readonly maySpend?: boolean;
  /**
   * False when the caller has no way to re-scope this result to a mark: "Only here" is then left out rather than drawn
   * as a chip that can only ever show its hint. Defaults to true.
   */
  readonly scopable?: boolean;
  /** False when one more try could only give the same result (an on-device draft already at its asked amount). Defaults to true. */
  readonly retryable?: boolean;
}

interface AskRefineChipBase {
  readonly id: string;
  readonly label: string;
  readonly ariaLabel?: string;
  readonly emphasis: 'quiet' | 'ask';
  readonly paid: boolean;
  readonly disabled?: boolean;
}

export type AskRefineChip =
  | (AskRefineChipBase & Readonly<{ kind: 'wrong-subject'; action: 'pick-subject' }>)
  | (AskRefineChipBase & Readonly<{ kind: 'repair'; action: 'repair' }>)
  | (AskRefineChipBase & Readonly<{ kind: 'not-done'; action: 'send'; text: string }>)
  | (AskRefineChipBase & Readonly<{ kind: 'reason'; action: 'send'; text: string; reasonId: AskRefineReasonId }>)
  | (AskRefineChipBase & Readonly<{ kind: 'less'; action: 'send'; text: string; nudge?: -0.25 }>)
  | (AskRefineChipBase & Readonly<{ kind: 'more'; action: 'send'; text: string; nudge?: 0.25 }>)
  | (AskRefineChipBase & Readonly<{ kind: 'only-here'; action: 'scope'; ready: boolean }>)
  | (AskRefineChipBase & Readonly<{ kind: 'try-again'; action: 'try-again' }>);

function isAskRefineReasonId(value: string): value is AskRefineReasonId {
  return value === 'edges' || value === 'colour';
}

function buildDoubtChip(doubt: AskRefineDoubt, engineMaySpend: boolean): AskRefineChip | null {
  const trimmedNote = doubt.note.trim();
  const count = doubt.count !== undefined && Number.isFinite(doubt.count) ? Math.max(0, Math.floor(doubt.count)) : 1;
  if (!trimmedNote && count <= 1) return null;
  const label = trimmedNote ? COPY.fixOne(trimmedNote) : COPY.fixMany(count);
  const ariaLabel = doubt.label?.trim() || count > 1
    ? COPY.fixAccessibleName(trimmedNote, doubt.label, count)
    : undefined;
  return {
    id: 'repair',
    kind: 'repair',
    label,
    ...(ariaLabel ? { ariaLabel } : {}),
    emphasis: 'ask',
    paid: Boolean(doubt.paid ?? engineMaySpend),
    ...(doubt.disabled ? { disabled: true } : {}),
    action: 'repair',
  };
}

/**
 * Projects an unkept photo result (device or engine) into the ordered chips for the refine row.
 * At most two result-specific chips sit before the four standing chips (Less, More, Only here, Try again),
 * so the row never exceeds six chips.
 */
export function askRefineRow(view: AskRefineRowView): readonly AskRefineChip[] {
  const isEngine = view.kind === 'engine';
  const engineMaySpend = isEngine && Boolean(view.maySpend);
  const hasMark = Boolean(view.hasMark);
  const scalableDevice = view.kind === 'device' && Boolean(view.scalable);

  const specific: AskRefineChip[] = [];

  if (view.kind === 'device' && view.subjectBackground) {
    specific.push({
      id: 'wrong-subject',
      kind: 'wrong-subject',
      label: COPY.wrongSubject,
      emphasis: 'quiet',
      paid: false,
      action: 'pick-subject',
    });
  }

  if (isEngine && view.doubt) {
    const doubtChip = buildDoubtChip(view.doubt, engineMaySpend);
    if (doubtChip) specific.push(doubtChip);
  }

  if (view.notDoneParts) {
    let partIndex = 0;
    for (const part of view.notDoneParts) {
      if (specific.length >= ASK_REFINE_MAX_SPECIFIC_CHIPS) break;
      const text = part.text.trim();
      if (!text) continue;
      const label = COPY.tryPart(part.label?.trim() || text);
      if (!label) continue;
      specific.push({
        id: part.id?.trim() || `try-${String(partIndex)}`,
        kind: 'not-done',
        label,
        emphasis: 'quiet',
        paid: Boolean(part.paid ?? engineMaySpend),
        action: 'send',
        text,
      });
      partIndex += 1;
    }
  }

  if (isEngine && view.reasons) {
    const seen = new Set<AskRefineReasonId>();
    for (const raw of view.reasons) {
      if (specific.length >= ASK_REFINE_MAX_SPECIFIC_CHIPS) break;
      if (!isAskRefineReasonId(raw) || seen.has(raw)) continue;
      seen.add(raw);
      const reason = COPY.reasons[raw];
      specific.push({
        id: `reason-${raw}`,
        kind: 'reason',
        reasonId: raw,
        label: reason.label,
        emphasis: 'quiet',
        paid: engineMaySpend,
        action: 'send',
        text: reason.text,
      });
    }
  }

  const base: AskRefineChip[] = [
    ...(view.amountOnBar ? [] : [{
      id: 'less',
      kind: 'less',
      label: COPY.less,
      emphasis: 'quiet',
      paid: engineMaySpend,
      action: 'send',
      text: COPY.lessText,
      ...(scalableDevice ? { nudge: -ASK_REFINE_NUDGE_STEP as -0.25 } : {}),
    }, {
      id: 'more',
      kind: 'more',
      label: COPY.more,
      emphasis: 'quiet',
      paid: engineMaySpend,
      action: 'send',
      text: COPY.moreText,
      ...(scalableDevice ? { nudge: ASK_REFINE_NUDGE_STEP as 0.25 } : {}),
    }] satisfies AskRefineChip[]),
    ...(view.scopable === false ? [] : [{
      id: 'only-here',
      kind: 'only-here' as const,
      label: COPY.onlyHere,
      emphasis: 'quiet' as const,
      // Without a mark, "Only here" only shows the hint and sends nothing, so it cannot spend.
      paid: engineMaySpend && hasMark,
      action: 'scope' as const,
      ready: hasMark,
    }]),
    ...(view.retryable === false ? [] : [{
      id: 'try-again',
      kind: 'try-again' as const,
      label: COPY.tryAgain,
      emphasis: 'quiet' as const,
      paid: engineMaySpend,
      action: 'try-again' as const,
    }]),
  ];

  return [...specific.slice(0, ASK_REFINE_MAX_SPECIFIC_CHIPS), ...base].slice(0, ASK_REFINE_MAX_CHIPS);
}

/** The chips the row shows, and the rest, which sit behind one "Refine…" chip with the same handlers. */
export interface AskRefineRowSplit {
  readonly shown: readonly AskRefineChip[];
  readonly more: readonly AskRefineChip[];
}

/**
 * At most three chips stay in the row, in this order: the first Fix/Try chip, Only here, Try again. Everything else
 * (Edges, Colour, Wrong subject, a second Try, and Less/More when the bar has no amount of its own) moves to More….
 */
export function askRefineRowSplit(chips: readonly AskRefineChip[]): AskRefineRowSplit {
  const lead = chips.find(chip => chip.kind === 'repair' || chip.kind === 'not-done');
  const onlyHere = chips.find(chip => chip.kind === 'only-here');
  const tryAgain = chips.find(chip => chip.kind === 'try-again');
  const picked: readonly (AskRefineChip | undefined)[] = [lead, onlyHere, tryAgain];
  const shown = picked.filter((chip): chip is AskRefineChip => chip !== undefined);
  return { shown, more: chips.filter(chip => !shown.includes(chip)) };
}
