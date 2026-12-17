import type { AskMessage } from './askPresentationTypes';
import { askTurnFate, type AskKeepStanding, type AskTurnFate } from './askTurnFate';
import { ASK_STEP_COPY } from './askStepCopy';

/**
 * A turn as the thread reads it. `via` and `label` say the request was picked from a chip (drawn as that chip, never
 * as typed words); `replaced` says the next request replaced this turn's draft. All three are optional display
 * fields the session may set; a turn without them is a typed request that was not replaced.
 */
export type AskTurnMessage = AskMessage & { readonly via?: 'typed' | 'picked'; readonly label?: string; readonly replaced?: boolean };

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

function toneOf(message: AskTurnMessage, keeps: AskKeepStanding): AskStepTone {
  if (message.role !== 'user') return 'note';
  if (message.discarded) return 'not-kept';
  if (message.replaced) return 'replaced';
  const fate = askTurnFate(message, keeps);
  if (fate === 'kept' || fate === 'draft' || fate === 'undone') return fate;
  // A drafted turn whose Keep History no longer holds, a turn read back from storage (only its words were stored),
  // and a turn about other photos: nothing here can say whether the photo changed, so the row claims nothing.
  if (message.replyDrafted === true || (message.reply && message.replyDrafted === undefined)) return 'earlier';
  if (message.photoIds?.length || message.savedPhotos?.length) return 'earlier';
  return 'no-change';
}

/**
 * One settled turn as one row. The row's state comes from the turn's own fate (its flags and History), never from
 * where it sits in the thread.
 */
export function askTurnSummary(message: AskTurnMessage, keeps: AskKeepStanding): AskStepSummary {
  const tone = toneOf(message, keeps);
  const named = tone === 'kept' || tone === 'draft' || tone === 'undone' || (tone === 'earlier' && message.replyDrafted === true);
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
