import { generalImageDeliveryGateNoteCopy } from '@/lib/automation/generalImage/deliveryGateCopy';
import { durationText, runningClockText } from '@/lib/shell/timeFormat';
import type { GeneralImageCandidate, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { generalImagePlainNote } from './generalImagePlainNotes';
import { GENERAL_IMAGE_RESULT_LINE_COPY as COPY } from './generalImageResultLineCopy';

/** At most one line sits above an engine result bar; additional doubts are counted on that line. */
export const GENERAL_IMAGE_WHAT_TO_CHECK_LIMIT = 1;

export type GeneralImageResultLineKind = 'blocked' | 'improving' | 'partial' | 'doubt' | 'advice';

export interface GeneralImageResultRequirement {
  readonly id?: string;
  readonly text: string;
  readonly status: 'open' | 'met' | 'kept' | 'declined';
}

export interface GeneralImageResultDoubt {
  readonly id?: string;
  readonly note: string;
  /** The engine's suggested fix label, carried for accessible names or tooltips. */
  readonly fixLabel?: string;
  /** False when the doubt has no direct repair action (for example a grounded-mark target). Defaults to true. */
  readonly repairable?: boolean;
}

export interface GeneralImageResultLineInput {
  /** The person paid and sees a free result: the line says so, after whatever else it has to say. */
  readonly paidPutAway?: boolean;
  /** Engine results may receive a first-result session duration note; device results never do. */
  readonly source?: 'engine' | 'device';
  /** Reason Keep is currently blocked; takes precedence over every other status line. */
  readonly keepBlockedReason?: string | null;
  /** True while a keepable draft is shown on the photo and the engine is still improving it. */
  readonly stillImproving?: boolean;
  /** With `stillImproving`: the picture on the photo is finished, and what is being made is one more beside it. */
  readonly makingAnother?: boolean;
  /** Elapsed milliseconds for the active improvement run. */
  readonly elapsedMs?: number | null;
  /** Structured requirements for the selected result. */
  readonly requirements?: readonly GeneralImageResultRequirement[];
  /** Unmet requirement text when no structured requirement list exists. */
  readonly unmet?: readonly string[];
  /** Why the open part is not done, when the draft's own measurement says; read in place of the request's words. */
  readonly openReason?: string | null;
  /** Structured doubts for the selected result, in priority order. */
  readonly doubts?: readonly GeneralImageResultDoubt[];
  /** Fallback critic warning string when no structured doubts exist. */
  readonly criticWarning?: string | null;
  /** Secondary review, gate, or verification advice. */
  readonly advice?: string | null;
  /** Additional secondary advice candidates; at most one line is ever emitted. */
  readonly adviceLines?: readonly (string | null | undefined)[];
  /** True when the preview pixels are smaller than the full-size document. */
  readonly isDownscaledDraft?: boolean;
  /** Current viewport zoom (1 = 100%). The draft-resolution tooltip appears only at zoom >= 1. */
  readonly zoom?: number | null;
  /** True only for the first engine result of the current session. */
  readonly isFirstEngineResult?: boolean;
  /** Total elapsed milliseconds the engine took for this result, for the first-result thread note. */
  readonly durationMs?: number | null;
}

export interface GeneralImageResultChip {
  readonly id: string;
  readonly kind: 'try' | 'fix';
  readonly label: string;
  /** For 'try': the open requirement's words. For 'fix': the cleaned doubt phrase being repaired. */
  readonly words: string;
  /** Optional suggested fix action label for accessible naming. */
  readonly fixLabel?: string;
  /** For 'fix': total number of doubts represented by this chip (1, or more when counted). */
  readonly doubtCount?: number;
  /** For 'fix': index of the primary doubt in `input.doubts`, when derived from structured doubts. */
  readonly doubtIndex?: number;
}

export interface GeneralImageResultLine {
  readonly kind: GeneralImageResultLineKind;
  readonly text: string;
  readonly chips: readonly GeneralImageResultChip[];
  readonly stop?: true;
  readonly keepTooltip?: string | null;
  readonly threadNote?: string | null;
  readonly keptRowText?: string | null;
}

export interface GeneralImageResultPresentation {
  /** The single line above the result bar, or null when everything requested is done. */
  readonly line: GeneralImageResultLine | null;
  /** Draft-resolution note for Keep's tooltip at zoom >= 100%, never shown as a check line. */
  readonly keepTooltip: string | null;
  /** One-time session duration note for the thread, never shown for device results. */
  readonly threadNote: string | null;
  /** Kept-row summary for a partial result ("Kept · 2 of 3"), or null when complete. */
  readonly keptRowText: string | null;
}

export interface GeneralImageResultViewContext {
  /** See {@link generalImagePaidPutAway}. */
  readonly paidPutAway?: boolean;
  readonly now?: number;
  readonly zoom?: number | null;
  readonly isDownscaledDraft?: boolean;
  readonly keepBlockedReason?: string | null;
  readonly criticWarning?: string | null;
  readonly advice?: string | null;
  readonly adviceLines?: readonly (string | null | undefined)[];
  readonly isFirstEngineResult?: boolean;
  readonly durationMs?: number | null;
}

const WORKING_PHASES = new Set<GeneralImageTaskView['phase']>(['planning', 'experimenting', 'reviewing']);
const TERMINAL_NO_CRITIC_PHASES = new Set<GeneralImageTaskView['phase']>(['published', 'stopped', 'expired', 'failed']);

// Strip legacy prefixes and retired phrases so callers passing older strings never reintroduce them.
const RETIRED_PREFIX = /^(?:the engine is not satisfied(?: with this result)?|partial draft|still to address|checked)\s*[:—–-]\s*/iu;
const RETIRED_INLINE = /\b(?:partial draft|keep supported changes|supported changes|still to address|the engine is not satisfied(?: with this result)?)\b\s*[:—–-]?\s*/giu;
const LEADING_CHECK = /^check\s+/iu;
const TRAILING_PART_PUNCTUATION = /[.!;]+$/u;
const TERMINAL_PUNCTUATION = /[.!?…]$/u;

function collapseSpaces(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}

function stripRetiredCopy(raw: string): string {
  let text = collapseSpaces(raw);
  let previous = '';
  while (text !== previous) {
    previous = text;
    text = text.replace(RETIRED_PREFIX, '').replace(RETIRED_INLINE, ' ');
    text = collapseSpaces(text).replace(/^[:—–-]\s*/u, '');
  }
  return text;
}

function cleanPlainLine(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const plain = generalImagePlainNote(raw);
  if (!plain) return null;
  const stripped = stripRetiredCopy(plain);
  return stripped || null;
}

function cleanPartText(raw: string): string {
  return stripRetiredCopy(raw).replace(TRAILING_PART_PUNCTUATION, '').trim();
}

function ensureSentence(text: string): string {
  if (!text) return text;
  const trimmed = collapseSpaces(text);
  const capitalized = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return TERMINAL_PUNCTUATION.test(capitalized) ? capitalized : `${capitalized}.`;
}

function stripTrailingDot(text: string): string {
  return collapseSpaces(text).replace(/[.!]+$/u, '');
}

function fixPhraseFromNote(note: string): string {
  const withoutDot = stripTrailingDot(note);
  const withoutCheck = withoutDot.replace(LEADING_CHECK, '').trim();
  return withoutCheck || withoutDot;
}

function cleanDoubts(doubts: readonly GeneralImageResultDoubt[] | undefined): readonly Readonly<{
  id: string;
  note: string;
  fixLabel?: string;
  repairable: boolean;
  index: number;
}>[] {
  if (!doubts?.length) return [];
  const seen = new Set<string>();
  const out: {
    id: string;
    note: string;
    fixLabel?: string;
    repairable: boolean;
    index: number;
  }[] = [];
  doubts.forEach((doubt, index) => {
    const note = cleanPlainLine(doubt.note);
    if (!note) return;
    const key = stripTrailingDot(note).toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const cleanedFixLabel = doubt.fixLabel ? stripRetiredCopy(doubt.fixLabel) : '';
    out.push({
      id: doubt.id?.trim() || `fix:${String(index)}`,
      note,
      ...(cleanedFixLabel ? { fixLabel: cleanedFixLabel } : {}),
      repairable: doubt.repairable !== false,
      index,
    });
  });
  return out;
}

function buildFixChip(
  doubts: ReturnType<typeof cleanDoubts>,
): GeneralImageResultChip | null {
  const primary = doubts.find(doubt => doubt.repairable);
  if (!primary) return null;
  const phrase = fixPhraseFromNote(primary.note);
  return {
    id: primary.id,
    kind: 'fix',
    label: COPY.fixChip(phrase),
    words: phrase,
    ...(primary.fixLabel ? { fixLabel: primary.fixLabel } : {}),
    doubtCount: doubts.length,
    doubtIndex: primary.index,
  };
}

function collectPartialParts(input: GeneralImageResultLineInput): Readonly<{
  done: readonly string[];
  open: readonly Readonly<{ id: string; text: string; words: string }>[];
  totalRequirements: number;
}> {
  const requirements = input.requirements ?? [];
  if (requirements.length > 0) {
    const done: string[] = [];
    const open: { id: string; text: string; words: string }[] = [];
    const seenOpen = new Set<string>();
    requirements.forEach((requirement, index) => {
      const partText = cleanPartText(requirement.text);
      if (!partText) return;
      if (requirement.status === 'met' || requirement.status === 'kept') {
        done.push(partText);
        return;
      }
      const key = partText.toLowerCase();
      if (seenOpen.has(key)) return;
      seenOpen.add(key);
      const words = stripRetiredCopy(requirement.text) || partText;
      open.push({
        id: requirement.id?.trim() || `try:${String(index)}`,
        text: partText,
        words,
      });
    });
    return { done, open, totalRequirements: done.length + open.length };
  }

  const unmet = input.unmet ?? [];
  const open: { id: string; text: string; words: string }[] = [];
  const seenOpen = new Set<string>();
  unmet.forEach((entry, index) => {
    const partText = cleanPartText(entry);
    if (!partText) return;
    const key = partText.toLowerCase();
    if (seenOpen.has(key)) return;
    seenOpen.add(key);
    const words = stripRetiredCopy(entry) || partText;
    open.push({ id: `try:${String(index)}`, text: partText, words });
  });
  return { done: [], open, totalRequirements: 0 };
}

/** Keep's draft-resolution tooltip: shown only at zoom >= 100% on a downscaled preview, never as a check line. */
export function generalImageKeepTooltip(
  input: Pick<GeneralImageResultLineInput, 'isDownscaledDraft' | 'zoom'>,
): string | null {
  if (!input.isDownscaledDraft) return null;
  if (typeof input.zoom !== 'number' || !Number.isFinite(input.zoom) || input.zoom < 1) return null;
  return COPY.keepTooltipDraftResolution;
}

/** First engine result of a session gets a one-time thread duration note; device results never get a time. */
export function generalImageSessionThreadNote(
  input: Pick<GeneralImageResultLineInput, 'source' | 'isFirstEngineResult' | 'durationMs'>,
): string | null {
  if (input.source === 'device' || !input.isFirstEngineResult) return null;
  if (typeof input.durationMs !== 'number' || !Number.isFinite(input.durationMs) || input.durationMs < 0) return null;
  return COPY.madeByEngineIn(durationText(input.durationMs));
}

/** Kept-row summary for a partial result ("Kept · 2 of 3"), or null when all requirements were met. */
export function generalImageKeptRowText(metCount: number, totalCount: number): string | null {
  if (!Number.isFinite(metCount) || !Number.isFinite(totalCount) || totalCount <= 0 || metCount < 0 || metCount >= totalCount) {
    return null;
  }
  return COPY.keptOfTotal(Math.floor(metCount), Math.floor(totalCount));
}

function firstAdviceLine(input: GeneralImageResultLineInput): string | null {
  const candidates: (string | null | undefined)[] = [input.advice, ...(input.adviceLines ?? [])];
  const draftResolutionLower = COPY.keepTooltipDraftResolution.toLowerCase();
  for (const candidate of candidates) {
    const clean = cleanPlainLine(candidate);
    if (!clean) continue;
    // The draft-resolution note belongs exclusively in Keep's tooltip, never as a check line.
    if (clean.toLowerCase() === draftResolutionLower) continue;
    return ensureSentence(clean);
  }
  return null;
}

/**
 * Computes the single check line and companion metadata (tooltip, thread note, kept-row tally)
 * for an engine result under one grammar. At most GENERAL_IMAGE_WHAT_TO_CHECK_LIMIT (1) line is emitted.
 */
export function generalImageResultPresentation(input: GeneralImageResultLineInput): GeneralImageResultPresentation {
  const shown = checkedResultPresentation(input);
  const { line, ...companion } = shown;
  if (!input.paidPutAway || line?.kind === 'blocked' || line?.kind === 'improving') return shown;
  return { ...companion, line: line ? { ...line, text: `${line.text} ${COPY.paidPutAway}` }
    : { kind: 'advice', text: COPY.paidPutAway, chips: [], ...companion } };
}

function checkedResultPresentation(input: GeneralImageResultLineInput): GeneralImageResultPresentation {
  const keepTooltip = generalImageKeepTooltip(input);
  const threadNote = generalImageSessionThreadNote(input);
  const partial = collectPartialParts(input);
  const keptRowText = partial.open.length > 0 && partial.totalRequirements > 0
    ? generalImageKeptRowText(partial.done.length, partial.totalRequirements)
    : null;

  const companion = { keepTooltip, threadNote, keptRowText };

  // 1. Keep-blocked always comes first when several conditions apply.
  if (input.keepBlockedReason && input.keepBlockedReason.trim().length > 0) {
    const blocked = cleanPlainLine(input.keepBlockedReason);
    const plain = generalImagePlainNote(input.keepBlockedReason);
    const text = blocked ? ensureSentence(blocked) : plain ? COPY.checkFailed : null;
    if (text) {
      return {
        ...companion,
        line: {
          kind: 'blocked',
          text,
          chips: [],
          ...companion,
        },
      };
    }
  }

  // 2. While the engine is still improving a keepable draft, show the live clock with Stop.
  if (input.stillImproving) {
    const hasElapsed = typeof input.elapsedMs === 'number' && Number.isFinite(input.elapsedMs);
    const text = hasElapsed
      ? (input.makingAnother ? COPY.makingAnotherWithClock : COPY.stillImprovingWithClock)(runningClockText(input.elapsedMs))
      : input.makingAnother ? COPY.makingAnother : COPY.stillImproving;
    return {
      ...companion,
      line: {
        kind: 'improving',
        text,
        chips: [],
        stop: true,
        ...companion,
      },
    };
  }

  // 3. Partial result: Done / Not done in one line and one "Try:" chip per open part.
  // Asking again draws the same measured draft, so a stated reason comes without the chip.
  const openReason = partial.open.length > 0 && partial.done.length === 0 ? cleanPlainLine(input.openReason) : null;
  if (openReason) return { ...companion, line: { kind: 'partial', text: ensureSentence(openReason), chips: [], ...companion } };
  if (partial.open.length > 0) {
    const notDoneList = partial.open.map(part => part.text).join(', ');
    const text = partial.done.length > 0
      ? COPY.doneAndNotDone(partial.done.join(', '), notDoneList)
      : COPY.notDoneOnly(notDoneList);
    const chips: GeneralImageResultChip[] = partial.open.map(part => ({
      id: part.id,
      kind: 'try',
      label: COPY.tryChip(part.text),
      words: part.words,
    }));
    return {
      ...companion,
      line: {
        kind: 'partial',
        text,
        chips,
        ...companion,
      },
    };
  }

  // 4. Structured doubts: one sentence (counting extra doubts as "and N more") with the fix as the first chip.
  const doubts = cleanDoubts(input.doubts);
  if (doubts.length > 0) {
    const first = doubts[0]!;
    const moreCount = doubts.length - GENERAL_IMAGE_WHAT_TO_CHECK_LIMIT;
    const text = moreCount > 0
      ? COPY.doubtWithMore(stripTrailingDot(first.note), moreCount)
      : ensureSentence(first.note);
    const fixChip = buildFixChip(doubts);
    return {
      ...companion,
      line: {
        kind: 'doubt',
        text,
        chips: fixChip ? [fixChip] : [],
        ...companion,
      },
    };
  }

  // 5. Fallback critic warning when no structured doubts are attached.
  if (input.criticWarning && input.criticWarning.trim().length > 0) {
    const warning = cleanPlainLine(input.criticWarning);
    const plain = generalImagePlainNote(input.criticWarning);
    // If a non-empty critic warning consisted solely of retired words (not internal jargon), keep a plain check line.
    const text = warning ? ensureSentence(warning) : plain ? COPY.genericCheck : null;
    if (text) {
      return {
        ...companion,
        line: {
          kind: 'doubt',
          text,
          chips: [],
          ...companion,
        },
      };
    }
  }

  // 6. Secondary advice (gate/verification notes, product concerns, local fallback).
  const advice = firstAdviceLine(input);
  if (advice) {
    return {
      ...companion,
      line: {
        kind: 'advice',
        text: advice,
        chips: [],
        ...companion,
      },
    };
  }

  // 7. All done: the photo is the answer.
  return { ...companion, line: null };
}

/**
 * Pure engine result line builder: maps a plain result input to `{ kind, text, chips } | null`.
 * Returns `null` when all requested changes are done and nothing requires a check.
 */
export function generalImageResultLine(input: GeneralImageResultLineInput): GeneralImageResultLine | null {
  return generalImageResultPresentation(input).line;
}

/**
 * The newest try sent for a picture, no draft of that try holds one, and a free draft of it is in front: the reply was
 * empty or broken. A picture paid for in an earlier try stays among the versions and says nothing about this one. A paid
 * print or clean plate that went into the draft is no picture of its own, and was used all the same.
 */
export function generalImagePaidPutAway(view: GeneralImageTaskView, selected: GeneralImageCandidate, settledMicros: number): boolean {
  const newest = (candidate: GeneralImageCandidate) => candidate.reviewRevision === view.intentRevision;
  return settledMicros > 0 && view.imageAskedRevision === view.intentRevision && view.imagePartRevision !== view.intentRevision
    && selected.layerProgram === true && newest(selected)
    && !view.candidates.some(candidate => candidate.paidPicture && newest(candidate));
}

/** Adapts the live engine task view and selected candidate into the plain input for `generalImageResultLine`. */
export function generalImageResultLineInputFromView(
  view: GeneralImageTaskView | null,
  selected: GeneralImageCandidate | null,
  context: GeneralImageResultViewContext = {},
): GeneralImageResultLineInput {
  const stillImproving = Boolean(view && selected && WORKING_PHASES.has(view.phase));
  const keepBlockedReason = context.keepBlockedReason !== undefined
    ? context.keepBlockedReason
    : view?.selectedKeepCheck === 'pending'
      ? COPY.checkingKeep
      : view?.selectedKeepCheck === 'failed'
        ? COPY.checkFailed
        : selected?.hardChecks === 'failed'
          ? (selected.reviewSummary || COPY.checkFailed)
          : null;

  const elapsedMs = stillImproving && view?.startedAt !== null && view?.startedAt !== undefined && context.now !== undefined
    ? Math.max(0, context.now - view.startedAt)
    : null;

  const requirements: GeneralImageResultRequirement[] = (view?.requirements ?? []).map(requirement => {
    const done = requirement.status === 'met'
      || requirement.status === 'kept'
      || (selected?.metRequirementIds.includes(requirement.id) ?? false);
    return {
      id: requirement.id,
      text: requirement.text,
      status: done ? 'met' : requirement.status,
    };
  });

  const verdict = view?.layerProgramVerdict ?? null;
  const doubts: GeneralImageResultDoubt[] = view?.layerProgram && !stillImproving && verdict
    && (verdict.state === 'look' || verdict.state === 'partial')
    ? verdict.doubts.map((doubt, index) => ({
        id: doubt.findingId ?? `${doubt.layerId}:${doubt.primitive}:${String(index)}`,
        note: doubt.note,
        ...(doubt.suggestedFix?.label ? { fixLabel: doubt.suggestedFix.label } : {}),
        repairable: doubt.groundedMarkTargetId === undefined && doubt.actionable !== false,
      }))
    : [];

  const criticRejected = selected !== null && (selected.review === 'revise' || selected.review === 'rejected');
  const criticWarning = context.criticWarning !== undefined
    ? context.criticWarning
    : !stillImproving && criticRejected && view && !TERMINAL_NO_CRITIC_PHASES.has(view.phase)
      ? (selected.reviewSummary || selected.summary || null)
      : null;

  const rawGateNotes = ((view?.delivery?.candidateId === selected?.id ? view?.delivery?.notes : undefined)
    ?? selected?.deliveryGateNotes
    ?? [])
    .filter(note => !(view?.terminalReason === 'people-unchecked' && note.trim().toLowerCase() === 'people could not be checked'))
    .map(generalImageDeliveryGateNoteCopy);
  const adviceLines: (string | null | undefined)[] = [
    ...(context.adviceLines ?? []),
    ...(verdict?.productConcerns ?? []),
    ...rawGateNotes,
    ...(selected?.verificationNotes ?? []),
    selected?.localFallback && view && !['ready', 'partial'].includes(view.phase) ? COPY.localFallback : null,
  ];

  const taskSummary = view?.taskId ? view.tasks.find(task => task.taskId === view.taskId) ?? null : null;
  const derivedDurationMs = taskSummary
    ? Math.max(0, taskSummary.endedAt - taskSummary.startedAt)
    : view?.startedAt !== null && view?.startedAt !== undefined && context.now !== undefined
      ? Math.max(0, context.now - view.startedAt)
      : null;

  return {
    source: 'engine',
    keepBlockedReason,
    stillImproving,
    makingAnother: view?.directPicture !== undefined,
    elapsedMs,
    requirements,
    unmet: view?.unmet ?? [],
    paidPutAway: context.paidPutAway === true && !stillImproving,
    openReason: selected?.verificationNotes?.[0] ?? null,
    doubts,
    criticWarning,
    advice: context.advice ?? null,
    adviceLines,
    isDownscaledDraft: context.isDownscaledDraft ?? false,
    zoom: context.zoom ?? null,
    isFirstEngineResult: context.isFirstEngineResult ?? false,
    durationMs: context.durationMs !== undefined ? context.durationMs : derivedDurationMs,
  };
}

/** Convenience entry point mapping a live engine view and candidate directly to its single result line. */
export function generalImageResultLineFromView(
  view: GeneralImageTaskView | null,
  selected: GeneralImageCandidate | null,
  context: GeneralImageResultViewContext = {},
): GeneralImageResultLine | null {
  return generalImageResultLine(generalImageResultLineInputFromView(view, selected, context));
}

/** Convenience entry point mapping a live engine view and candidate to its line plus tooltip/thread/kept-row notes. */
export function generalImageResultPresentationFromView(
  view: GeneralImageTaskView | null,
  selected: GeneralImageCandidate | null,
  context: GeneralImageResultViewContext = {},
): GeneralImageResultPresentation {
  return generalImageResultPresentation(generalImageResultLineInputFromView(view, selected, context));
}
