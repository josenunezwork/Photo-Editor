import type { AskTurnSteps } from '@/lib/command/commandFollowUp';
import type { AskMessage } from './askPresentationTypes';

export type AskTurnFate = 'kept' | 'undone' | 'draft' | 'discarded' | 'said';

/** One turn's identity in a Keep's receipt: its id, with its words so a reused id in a cleared thread does not match. */
export function askTurnKey(message: Pick<AskMessage, 'id' | 'text'>): string {
  return `${message.id}\n${message.text}`;
}

/**
 * The turn keys (`askTurnKey`) each Ask Keep in the photo's History settled, read from its receipt: `standing` for
 * Keeps still in the Undo stack, `undone` for Keeps waiting in Redo. A Keep that left History both ways (Redo
 * cleared, or the oldest steps dropped) is in neither, and nothing can say whether it stands.
 */
export interface AskKeepStanding {
  readonly standing: ReadonlySet<string>;
  readonly undone: ReadonlySet<string>;
  /** The turns the Keep at the top of Undo settled: the only Keep a row's Undo may take back. */
  readonly top?: ReadonlySet<string>;
  /** The turns the Keep at the top of Redo settled: the only Keep a row's Redo may put back. */
  readonly redoTop?: ReadonlySet<string>;
  /** Turns whose Keep was last seen waiting in Redo and has since left History (Redo cleared): none of it is on the photo. */
  readonly dropped?: ReadonlySet<string>;
  /** Which Keep settled each turn (its place in History), so two turns can be told apart as one Keep or two. */
  readonly keepOf?: ReadonlyMap<string, number>;
  /** What the buttons, windows and clicks under each turn made, which no Keep of Ask's settled. */
  readonly steps?: ReadonlyMap<string, AskTurnSteps>;
}

/** Where each turn's Keep was last seen, so a Keep that leaves Redo reads as gone rather than unknown. */
export type AskKeepSightings = Map<string, 'standing' | 'undone'>;

/**
 * Reads the turns each Ask Keep in History settled, from the receipt each Keep command carries
 * (`AskKeptUndoReceipt.turns`, a list of `askTurnKey`). `sightings` carries what was seen on earlier reads: a turn
 * last seen in Redo and now in neither stack had its Redo cleared, so it is `dropped`. A turn last seen standing that
 * left History was trimmed off the oldest end and may still be on the photo, so it is in no set.
 */
export function readAskKeepStanding<C>(undoStack: readonly C[], redoStack: readonly C[], turnsOf: (command: C) => readonly string[] | undefined,
  sightings: AskKeepSightings = new Map()): AskKeepStanding {
  const words = (stack: readonly C[]) => new Set(stack.flatMap(command => turnsOf(command) ?? []));
  const at = (command: C | undefined) => new Set(command === undefined ? [] : turnsOf(command) ?? []);
  const standing = words(undoStack), undone = words(redoStack);
  const dropped = new Set<string>();
  for (const key of standing) sightings.set(key, 'standing');
  for (const key of undone) sightings.set(key, 'undone');
  for (const [key, seen] of sightings) if (seen === 'undone' && !standing.has(key) && !undone.has(key)) dropped.add(key);
  const keepOf = new Map<string, number>();
  undoStack.forEach((command, index) => { for (const key of turnsOf(command) ?? []) keepOf.set(key, index); });
  redoStack.forEach((command, index) => { for (const key of turnsOf(command) ?? []) keepOf.set(key, -1 - index); });
  return { standing, undone, top: at(undoStack.at(-1)), redoTop: at(redoStack.at(-1)), dropped, keepOf };
}

/** True when this turn's Keep was undone and its Redo then cleared: the row claims no change. */
export function askKeepDropped(message: Pick<AskMessage, 'id' | 'text'>, keeps: AskKeepStanding): boolean {
  return keeps.dropped?.has(askTurnKey(message)) === true;
}

/**
 * What became of one request, read from the flags the session already sets: a reply that drafted is `unkept` until
 * Keep clears it or Discard marks it `discarded`. A thread read back from storage keeps only the words
 * (`replyDrafted` is absent), so its turns read as `said` unless the photo itself still carries their Keep.
 *
 * A Keep undone without its draft coming back leaves the turn's flags as kept, so a kept turn is checked against
 * History too: it reads `kept` only while its Keep stands, `undone` while that Keep waits in Redo, and `said`
 * when History no longer holds it, because then whether it stands cannot be known.
 *
 * A wish can also be done by a button, a window or a click under it. Those steps are read as Keeps are.
 */
export function askTurnFate(message: Pick<AskMessage, 'id' | 'text' | 'reply' | 'replyDrafted' | 'discarded' | 'unkept' | 'restored'>, keeps: AskKeepStanding): AskTurnFate | null {
  const key = askTurnKey(message), steps = keeps.steps?.get(key);
  if (message.unkept && !message.discarded && message.reply) return 'draft';
  if (steps && steps.standing.length > 0) return 'kept';
  if (message.discarded) return 'discarded';
  if (steps && steps.undone.length > 0 && !keeps.standing.has(key)) return 'undone';
  if (!message.reply) return null;
  // Its Keep left with an earlier session's History; `withAskRestoredKeeps` lists it only while the photo carries it.
  if (message.restored) return keeps.standing.has(key) ? 'kept' : 'said';
  if (message.replyDrafted !== true) return 'said';
  return keeps.standing.has(key) ? 'kept' : keeps.undone.has(key) ? 'undone' : 'said';
}
