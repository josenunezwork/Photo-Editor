import type { Document } from '@/model/Document';
import type { HistoryState, Command } from '@/state/history';
import type { PlaceLinkedDocumentHistoryWitness } from '@/lib/automation/agent/execution/placeLinkedDocument';

/**
 * Local session identity is deliberately independent of `revision`: undo can
 * return to a prior revision/object shape (ABA), but it must never revive an
 * old review.  This module has no persistence or provider surface.
 */
const documentPublication = new Map<string, { document: Document; generation: number }>();
const commandIds = new WeakMap<Command, string>();
let nextGeneration = 0;
let nextCommand = 0;

export function agentRunDocumentGeneration(document: Document): number {
  const current = documentPublication.get(document.id);
  if (current?.document === document) return current.generation;
  // A previously seen object becoming current after undo is intentionally a
  // new publication (ABA), rather than reusing its old WeakMap value.
  const generation = current ? current.generation + 1 : nextGeneration++;
  documentPublication.set(document.id, { document, generation });
  return generation;
}

/**
 * Mints a stable local id for one native history command. The map is a
 * WeakMap, so it is empty after a page reload and no restored command can be
 * matched — a fail-closed property IMP18 lane D's persisted rewind ledger
 * depends on. The id is local and opaque; command *labels* are never used, as
 * they are user-facing copy that can carry a document or snapshot name.
 */
export function agentRunHistoryCommandId(command: Command): string {
  return commandId(command);
}

function commandId(command: Command): string {
  const known = commandIds.get(command);
  if (known) return known;
  const id = `agent-history-${++nextCommand}`;
  commandIds.set(command, id);
  return id;
}

/** Read immediately after Canvas reports a successful embedded-copy commit. */
export function adjacentPlaceDocumentCompositeWitness(
  before: Readonly<{ document: Document; generation: number; revision: number }>,
  after: Readonly<{ document: Document; generation: number; revision: number }>,
  history: HistoryState,
): PlaceLinkedDocumentHistoryWitness | null {
  const command = history.undoStack[history.undoStack.length - 1];
  if (!command || command.label !== 'Place document composite') return null;
  if (after.document.id !== before.document.id || after.revision !== before.revision + 1) return null;
  if (after.generation !== before.generation + 1) return null;
  return Object.freeze({
    documentId: before.document.id,
    generationBefore: before.generation,
    generationAfter: after.generation,
    historyEntryId: commandId(command),
    revisionBefore: before.revision,
    revisionAfter: after.revision,
  });
}
