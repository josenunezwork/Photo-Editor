import type { ContextOutcomeKind } from '@/lib/automation/project/context/contextTypes';
import type { GeneralImageJournalEntry, GeneralImageTaskPhase } from '@/lib/automation/generalImage/types';

/**
 * Ask turn memory: what became of the earlier Ask turns on the same photo, so a planner asked again does not repeat
 * a plan the person just threw away. In memory only, never stored or saved with a Look; keyed by document identity
 * so a goal from one document never reaches another. Off unless the controller's `askTurnMemory` option is set: with
 * it on, the earlier goals (text the person typed) are sent to the planner provider again, which is the owner's call.
 */
export type AskTurnOutcome = Extract<ContextOutcomeKind, 'kept' | 'discarded' | 'undone'> | 'stopped' | 'failed';

export interface AskTurn {
  readonly taskId: string;
  /** The goal exactly as the planner of that turn received it. */
  readonly goal: string;
  readonly outcome: AskTurnOutcome;
  readonly at: number;
}

export const ASK_TURN_MEMORY_LIMITS = Object.freeze({ turnsPerDocument: 8, documents: 20 });
/** The protocol's journal summary limit (`journal()` in protocol.ts reads `text(summary, 8000)`). */
export const ASK_TURN_SUMMARY_LIMIT = 8000;

/** The fixed words of a journal summary; nothing else from the turn is sent. */
const OUTCOME_WORDS: Readonly<Record<AskTurnOutcome, string>> = Object.freeze({
  kept: 'kept', discarded: 'discarded', undone: 'undone', stopped: 'stopped', failed: 'failed',
});
const SUMMARY_PREFIX = 'Earlier request on this photo: ';
const SUMMARY_JOINER = '\nOutcome: ';

export interface AskTurnMemory {
  /** Records (or updates, by task) the outcome of a turn on a document. */
  record(documentId: string, turn: AskTurn): void;
  /** The document's turns, oldest first, without the one named by `excludeTaskId`. */
  turns(documentId: string, excludeTaskId?: string | null): readonly AskTurn[];
  clear(): void;
}

export function createAskTurnMemory(): AskTurnMemory {
  // Map insertion order is the recency order: a touched document moves to the end, the first one is dropped.
  const documents = new Map<string, AskTurn[]>();
  return {
    record(documentId, turn) {
      if (!documentId || !turn.taskId) return;
      const turns = documents.get(documentId) ?? [];
      documents.delete(documentId);
      const at = turns.findIndex(entry => entry.taskId === turn.taskId);
      const entry = Object.freeze({ taskId: turn.taskId, goal: turn.goal, outcome: turn.outcome, at: turn.at });
      if (at >= 0) turns.splice(at, 1);
      turns.push(entry);
      while (turns.length > ASK_TURN_MEMORY_LIMITS.turnsPerDocument) turns.shift();
      documents.set(documentId, turns);
      while (documents.size > ASK_TURN_MEMORY_LIMITS.documents) {
        const oldest = documents.keys().next().value;
        if (oldest === undefined) break;
        documents.delete(oldest);
      }
    },
    turns(documentId, excludeTaskId = null) {
      const turns = documents.get(documentId);
      if (!turns) return [];
      return Object.freeze(turns.filter(turn => turn.taskId !== excludeTaskId));
    },
    clear() { documents.clear(); },
  };
}

/** The page's one memory; it lives as long as the page and is never written anywhere. */
export const sharedAskTurnMemory: AskTurnMemory = createAskTurnMemory();

/**
 * What a task's recorded phase says about the turn, or null while it says nothing yet. A draft left on screen
 * (ready, or partial with a draft) counts as discarded until a Keep of the same task replaces it: the memory is read
 * only by a later turn, which the person started instead of keeping it.
 */
export function askTurnOutcomeOfPhase(phase: GeneralImageTaskPhase, hasDraft: boolean): AskTurnOutcome | null {
  switch (phase) {
    case 'published': return 'kept';
    case 'stopped': return 'stopped';
    case 'ready': return 'discarded';
    case 'partial': return hasDraft ? 'discarded' : 'failed';
    case 'failed': case 'unsupported': case 'expired': return 'failed';
    default: return null;
  }
}

/** One summary: the earlier goal plus a fixed outcome word, cut (never rejected) at the protocol's summary limit. */
export function askTurnSummary(turn: Pick<AskTurn, 'goal' | 'outcome'>): string {
  const tail = `${SUMMARY_JOINER}${OUTCOME_WORDS[turn.outcome]}.`;
  const room = ASK_TURN_SUMMARY_LIMIT - SUMMARY_PREFIX.length - tail.length;
  const goal = turn.goal.length > room ? turn.goal.slice(0, room) : turn.goal;
  return `${SUMMARY_PREFIX}${goal}${tail}`;
}

/** The planner journal for earlier turns: one `review` entry per turn, oldest first. Empty when there are none. */
export function askTurnJournal(turns: readonly Pick<AskTurn, 'goal' | 'outcome'>[]): GeneralImageJournalEntry[] {
  return turns
    .filter(turn => turn.goal.trim().length > 0)
    .slice(-ASK_TURN_MEMORY_LIMITS.turnsPerDocument)
    .map((turn, index) => ({ sequence: index + 1, stage: 'review' as const, summary: askTurnSummary(turn) }));
}
