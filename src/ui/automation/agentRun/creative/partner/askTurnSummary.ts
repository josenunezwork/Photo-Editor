import type { AskMessage } from './askPresentationTypes';
import type { AskTurnSteps, MadeStep } from '@/lib/command/commandFollowUp';
import { nameSteps } from '@/lib/command/steps/namedTakeBack';
import { askTurnFate, askTurnKey, type AskKeepStanding, type AskTurnFate } from './askTurnFate';
import { ASK_STEP_COPY } from './askStepCopy';

/** A turn as the thread reads it: the session's own message, whose `via`, `label` and `replaced` it draws. */
export type AskTurnMessage = AskMessage;

export type AskStepTone = 'kept' | 'draft' | 'not-kept' | 'replaced' | 'undone' | 'no-change' | 'earlier' | 'note';

/** One settled turn as one row: what it reads as, its state word, and the mark that goes with it. */
export interface AskStepSummary {
  readonly id: string;
  readonly tone: AskStepTone;
  /** The change's name for a step on the photo (as the bar and History name it); the person's words otherwise. */
  readonly primary: string;
  /** The state word at the row's right; empty where nothing can be claimed. */
  readonly meta: string;
  /** Left nothing on the photo: drawn quietly, and folds with muted neighbours. */
  readonly muted: boolean;
  readonly glyph: AskTurnFate;
  readonly message: AskTurnMessage;
}

export type AskStepItem =
  | Readonly<{ kind: 'row'; step: AskStepSummary }>
  | Readonly<{ kind: 'fold'; id: string; label: string; steps: readonly AskStepSummary[] }>;

export function formatAskReplySentence(text: string | null | undefined): string | null {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed) return null;
  return /[.!?…]$/u.test(trimmed) ? trimmed : `${trimmed}.`;
}

/**
 * A settled turn's one-line draft name ("Blurred, 7.2 px") reads as the bar, the kept line and History name it, with no
 * closing period; the live reply line stays a sentence, and a reply of more than one sentence stays one.
 */
export function formatAskDraftName(text: string | null | undefined): string | null {
  const sentence = formatAskReplySentence(text);
  return sentence && !/[.!?…]\s/u.test(sentence) ? sentence.replace(/(?<!\.\.)\.$/u, '') : sentence;
}

/** What the person asked, as the thread shows it: a picked chip's label, or their own words. */
export function askTurnWords(message: AskTurnMessage): string {
  return message.via === 'picked' && message.label ? message.label : message.text;
}

const GLYPH: Readonly<Record<AskStepTone, AskTurnFate>> = {
  kept: 'kept', draft: 'draft', 'not-kept': 'discarded', replaced: 'discarded', undone: 'undone', 'no-change': 'said', earlier: 'said', note: 'said',
};

function toneOf(message: AskTurnMessage, keeps: AskKeepStanding, steps: AskTurnSteps | undefined): AskStepTone {
  if (message.role !== 'user') return 'note';
  if (steps && steps.standing.length > 0 && !message.unkept) return 'kept';
  if (message.discarded) return 'not-kept';
  if (message.replaced) return 'replaced';
  const fate = askTurnFate(message, keeps);
  if (fate === 'kept' || fate === 'draft' || fate === 'undone') return fate;
  if (message.restored || steps?.unknown) return 'earlier';
  // A drafted turn whose Keep History no longer holds, a turn read back from storage (only its words were stored),
  // a completed take-back / tone-down, and a turn about other photos: none of these left "no change".
  if (message.takeBack === 'changed' || message.takeBack === 'dropped-draft') return 'earlier';
  if (message.replyDrafted === true || (message.reply && message.replyDrafted === undefined)) return 'earlier';
  if (message.photoIds?.length || message.savedPhotos?.length) return 'earlier';
  return 'no-change';
}

/** A turn a button, a window or a click has worked on: it reads as History names its steps, beside what a draft of it kept. */
function madeSummary(message: AskTurnMessage, tone: AskStepTone, steps: AskTurnSteps, made: readonly MadeStep[], keeps: AskKeepStanding): AskStepSummary {
  const drafted = message.replyDrafted === true, keepStands = drafted && keeps.standing.has(askTurnKey(message));
  const names = [...(drafted && (tone === 'undone' || keepStands) ? [formatAskDraftName(message.reply) ?? ''] : []), ...nameSteps(made).map(name => name.charAt(0).toUpperCase() + name.slice(1))];
  const done = steps.done + (keepStands ? 1 : 0), wishes = steps.wishes + (drafted ? 1 : 0);
  return { id: message.id, tone, primary: [...new Set(names)].filter(Boolean).join(', ') || askTurnWords(message),
    meta: tone === 'undone' ? ASK_STEP_COPY.state.undone : done < wishes ? ASK_STEP_COPY.partlyDone(done, wishes) : ASK_STEP_COPY.done, muted: false, glyph: GLYPH[tone], message };
}

/**
 * One settled turn as one row. The row's state comes from the turn's own fate (its flags and History), never from
 * where it sits in the thread.
 */
export function askTurnSummary(message: AskTurnMessage, keeps: AskKeepStanding): AskStepSummary {
  const steps = keeps.steps?.get(askTurnKey(message)), tone = toneOf(message, keeps, steps);
  const made = tone === 'kept' ? steps?.standing : tone === 'undone' ? steps?.undone : undefined;
  if (made && made.length > 0) return madeSummary(message, tone, steps!, made, keeps);
  // An earlier session's row reads as the person's own words: they are what can be asked again.
  const named = !message.restored && (tone === 'kept' || tone === 'draft' || tone === 'undone' || (tone === 'earlier' && (message.replyDrafted === true || message.takeBack === 'changed' || message.takeBack === 'dropped-draft')));
  const primary = (named ? formatAskDraftName(message.reply) : null) ?? askTurnWords(message);
  return { id: message.id, tone, primary, meta: ASK_STEP_COPY.state[tone], muted: tone === 'not-kept' || tone === 'replaced' || tone === 'no-change',
    glyph: GLYPH[tone], message };
}

function foldLabel(steps: readonly AskStepSummary[]): string {
  const every = (tone: AskStepTone) => steps.every(step => step.tone === tone);
  return every('not-kept') ? ASK_STEP_COPY.foldNotKept(steps.length)
    : every('replaced') ? ASK_STEP_COPY.foldReplaced(steps.length)
    : every('no-change') ? ASK_STEP_COPY.foldNoChange(steps.length)
    : ASK_STEP_COPY.foldMixed(steps.length);
}

/** The stack as drawn: two or more neighbouring muted rows become one fold; every other row stands alone. */
export function askFoldSteps(steps: readonly AskStepSummary[]): readonly AskStepItem[] {
  const items: AskStepItem[] = [];
  let run: AskStepSummary[] = [];
  const flush = () => {
    if (run.length >= 2) items.push({ kind: 'fold', id: `fold:${run[0]!.id}`, label: foldLabel(run), steps: run });
    else for (const step of run) items.push({ kind: 'row', step });
    run = [];
  };
  for (const step of steps) {
    if (step.muted) { run.push(step); continue; }
    flush();
    items.push({ kind: 'row', step });
  }
  flush();
  return items;
}
