import { askedForStep } from '@/lib/command/commandFollowUp';
import { readTakeBackFollowUp } from '@/lib/command/steps/takeBackFollowUp';
import { findNamedStep, readNamedTakeBack, type NameableStep, type NamedTakeBack } from '@/lib/command/steps/namedTakeBack';
import { useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';
import { askKeepReceipt } from './host/askDocumentConversations';

export interface AskNamedStep {
  readonly named: NamedTakeBack;
  /** The oldest step to take back: several clicks for one thing go together. */
  readonly from: Command;
  /** Every step that goes with it, newest first, and those of them that nobody named. */
  readonly all: readonly Command[];
  readonly others: readonly Command[];
  /** The step that must stay, where the words name one. */
  readonly stays: Command | null;
}

const nameable = (step: Command): NameableStep => {
  const asked = askedForStep(step);
  return { label: step.label, words: asked ? [asked.words] : askKeepReceipt(step)?.requests ?? [], thing: asked?.thing };
};

/** The step on the photo that "put the stranger back" or "undo the flip" names, by the words it was asked for with or by its name in History. */
export function findAskedStep(sentence: string): AskNamedStep | null {
  const named = readNamedTakeBack(sentence);
  if (!named) return null;
  const { undoStack } = useEditorStore.getState().history;
  const steps = undoStack.map(nameable), at = findNamedStep(named, steps);
  const kept = named.keeps ? findNamedStep({ said: named.keeps, brings: false }, steps) : null;
  // What must stay is no step ("but keep the cake brighter"): then these words ask for more than History can do.
  if (at < 0 || kept === -1 || kept === at) return null;
  const asked = askedForStep(undoStack[at]!);
  const isSameThing = (step: Command) => { const other = askedForStep(step); return other?.thing !== undefined && other.thing === asked?.thing && other.turnKey === asked.turnKey; };
  const together = undoStack.filter((step, index) => index === at || isSameThing(step));
  const from = together[0]!, all = undoStack.slice(undoStack.indexOf(from)).reverse();
  return { named, from, all, others: all.filter(step => !together.includes(step)), stays: kept === null ? null : undoStack[kept]! };
}

/** "Undo that", "too much", "put the stranger back": Ask answers it from History, on the device and at once. */
export const isWayBack = (sentence: string): boolean => readTakeBackFollowUp(sentence) !== null || findAskedStep(sentence) !== null;
